package helper

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	catalog "github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

// ImageBatch holds only the controls that affect the number of independent
// outputs. The wire value of n stays unchanged for provider-specific batches.
type ImageBatch struct {
	N               *uint           `json:"n"`
	Format          json.RawMessage `json:"output_format"`
	Sequential      json.RawMessage `json:"sequential_image_generation"`
	Options         json.RawMessage `json:"sequential_image_generation_options"`
	Layers          json.RawMessage `json:"layer_decomposition"`
	LayerOptions    json.RawMessage `json:"layer_decomposition_options"`
	ProviderOptions json.RawMessage `json:"provider_options"`
}

func RequestImageBatch(req *dto.ImageRequest) ImageBatch {
	return ImageBatch{
		N: req.N, Format: req.OutputFormat, Sequential: req.Extra["sequential_image_generation"],
		Options: req.Extra["sequential_image_generation_options"], Layers: req.Extra["layer_decomposition"],
		LayerOptions: req.Extra["layer_decomposition_options"], ProviderOptions: req.Extra["provider_options"],
	}
}

// ImageReferences normalizes the one supported scalar/array pair. Each slot
// counts even when a caller supplies the same image more than once. No URL is fetched.
func ImageReferences(req *dto.ImageRequest) ([]string, error) {
	if len(req.Image) > 0 && len(req.Images) > 0 {
		return nil, errors.New("use only image or images")
	}
	field := req.Image
	if len(req.Images) > 0 {
		field = req.Images
	}
	if len(field) == 0 {
		return nil, nil
	}
	refs := ojson.ParseBytes(field)
	if !refs.IsArray() && (refs.Type != ojson.String || len(req.Images) > 0) {
		return nil, errors.New("invalid image reference format")
	}
	var values []string
	for _, ref := range refs.Array() {
		if ref.Type != ojson.String || ref.Str == "" {
			return nil, errors.New("expected a reference URL or inline image")
		}
		value := ref.Str
		if strings.HasPrefix(value, "data:image/") {
			prefix, _, ok := strings.Cut(value, ",")
			if !ok || !strings.HasSuffix(prefix, ";base64") || !service.ValidImageBase64(value) {
				return nil, errors.New("invalid inline image")
			}
		} else {
			u, err := url.Parse(value)
			policy := common.SSRFProtection{DomainList: []string{"localhost", "*.localhost", "*.local", "*.internal"}, AllowedPorts: []int{443}}
			if err != nil || u.Scheme != "https" || u.User != nil || !strings.Contains(u.Hostname(), ".") || policy.ValidateURL(value) != nil {
				return nil, errors.New("expected a public HTTPS image URL")
			}
		}
		values = append(values, value)
	}
	if len(values) == 0 {
		return nil, errors.New("empty image references")
	}
	return values, nil
}

// ImageContractProduct is used only for validation and metering. The public ID
// remains the permission, group-price, receipt and model-mapping identity.
func ImageContractProduct(c *gin.Context, name string) string {
	if c != nil {
		if selected, ok := common.GetContextKeyType[*catalog.ModelContractVariant](c, catalog.ContractImageVariantKey); ok && selected.ImageProduct != "" {
			return selected.ImageProduct
		}
	}
	return name
}

// Quantity validates both the public request and the final outbound attempt.
// Seedream's sequence is a ceiling, not a guarantee of how many images arrive.
func (batch ImageBatch) Quantity(model string, req *dto.ImageRequest, upstream ...string) (count int, layered bool, err error) {
	n, err := (&dto.ImageRequest{N: batch.N}).ImageCount(false)
	if err != nil {
		return 0, false, err
	}
	name := strings.ToLower(strings.TrimSpace(model))
	// The public product limit is checked before any charge, even if a
	// channel would later delete the unsupported fields or force n=1.
	limits, split := catalog.SplitProductLimits(name, upstream...)
	if split && limits.ReferenceImagePrice > 0 {
		if req == nil || n > limits.MaxOutputs || (batch.N != nil && *batch.N == 0) || len(req.Mask) > 0 || (req.Stream != nil && *req.Stream) || req.Watermark != nil && *req.Watermark {
			return 0, false, errors.New("unsupported image count, mask, stream or watermark")
		}
		if len(batch.Format) > 0 && string(batch.Format) != `"png"` {
			return 0, false, errors.New("only PNG output is available")
		}
		if len(batch.Options) > 0 || len(batch.Sequential) > 0 && string(batch.Sequential) != `"disabled"` {
			return 0, false, errors.New("use n for independent outputs, not sequential generation")
		}
		refs, err := ImageReferences(req)
		if err != nil {
			return 0, false, err
		}
		if limits.MaxImages == nil || len(refs) > *limits.MaxImages {
			return 0, false, errors.New("too many image references")
		}
		if len(batch.Layers) > 0 && string(batch.Layers) != "true" && string(batch.Layers) != "false" {
			return 0, false, errors.New("layer_decomposition must be a boolean")
		}
		layered = string(batch.Layers) == "true"
		if !layered && len(batch.LayerOptions) > 0 {
			return 0, false, errors.New("layer options require layer decomposition")
		}
		if len(batch.ProviderOptions) > 0 {
			// Provider-specific controls are emitted by the adapter, never accepted
			// on the public DTO. Read the actual post-override layer limit again.
			var opts struct {
				Layer bool `json:"layer"`
				Max   int  `json:"layer_max_count"`
			}
			if len(req.Extra["provider_options"]) != 0 || len(batch.Layers) > 0 || common.Unmarshal(batch.ProviderOptions, &opts) != nil || !opts.Layer || opts.Max < 2 || limits.MaxLayers == nil || opts.Max > *limits.MaxLayers || len(refs) != 1 || n != 1 {
				return 0, false, errors.New("invalid provider layer options")
			}
			return opts.Max, true, nil
		}
		if !layered {
			return n, false, nil
		}
		if len(refs) != 1 || n != 1 || limits.MaxLayers == nil {
			return 0, false, errors.New("layer decomposition requires one reference and n=1")
		}
		maxLayers := *limits.MaxLayers
		if len(batch.LayerOptions) > 0 {
			var opts map[string]json.RawMessage
			if common.Unmarshal(batch.LayerOptions, &opts) != nil || len(opts) != 1 || common.Unmarshal(opts["max_images"], &maxLayers) != nil || string(opts["max_images"]) == "null" || maxLayers < 2 || maxLayers > *limits.MaxLayers {
				return 0, false, errors.New("invalid maximum layer count")
			}
		}
		return maxLayers, true, nil
	}
	if split && limits.MaxOutputs == 1 {
		if n != 1 || string(batch.Sequential) == `"auto"` || string(batch.Layers) == "true" {
			return 0, false, errors.New("this product supports a single request without layers or sequences")
		}
		return 1, false, nil
	}
	limit := dto.MaxImageN
	switch {
	case strings.HasPrefix(name, "gpt-image-2"), name == "grok-imagine-image-2.0":
		limit = 10
		var format string
		if len(batch.Format) != 0 && common.Unmarshal(batch.Format, &format) == nil && strings.EqualFold(format, "svg") {
			limit = 1
		}
	case name == "midjourney-v8.2", name == "midjourney-v9", name == "midjourney-v9-4k", name == "flux-2-pro", name == "flux-3-image", name == "moss-image-sft-1.0":
		limit = 1
	case name == "seedream-5.0-pro", name == "seedream-5-5", name == "seedream-5.5":
		if n != 1 {
			return 0, false, errors.New("Seedream requires n=1; use sequential_image_generation on models supporting sequences")
		}
		if len(batch.Layers) != 0 && common.Unmarshal(batch.Layers, &layered) != nil {
			return 0, false, errors.New("layer_decomposition must be a boolean")
		}
		var mode string
		if len(batch.Sequential) != 0 && (common.Unmarshal(batch.Sequential, &mode) != nil || mode != "auto" && mode != "disabled") {
			return 0, false, errors.New("sequential_image_generation must be auto or disabled")
		}
		if mode != "auto" {
			return 1, layered, nil
		}
		if layered || name != "seedream-5.0-pro" {
			return 0, false, errors.New("sequential generation requires seedream-5.0-pro without layer decomposition")
		}
		var options struct {
			Max int `json:"max_images"`
		}
		options.Max = 15
		if len(batch.Options) != 0 && (common.Unmarshal(batch.Options, &options) != nil || options.Max < 1 || options.Max > 15) {
			return 0, false, errors.New("sequential_image_generation_options.max_images must be an integer between 1 and 15")
		}
		// The input and generated images share 15 slots. Only count the
		// canonical reference field, never an unrecognized passthrough alias.
		refs := ojson.ParseBytes(req.Image)
		references := 0
		if refs.IsArray() {
			references = len(refs.Array())
		} else if refs.Type == ojson.String && refs.Str != "" {
			references = 1
		}
		if references >= 15 {
			return 0, false, errors.New("at most 14 reference images are allowed for a sequence")
		}
		return min(options.Max, 15-references), false, nil
	}
	if n > limit {
		return 0, false, fmt.Errorf("n must be between 1 and %d for this image model and format", limit)
	}
	return n, false, nil
}
