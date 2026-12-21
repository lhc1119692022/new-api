package helper

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
)

// ImageBatch holds only the controls that affect the number of independent
// outputs. The wire value of n stays unchanged for provider-specific batches.
type ImageBatch struct {
	N          *uint           `json:"n"`
	Format     json.RawMessage `json:"output_format"`
	Sequential json.RawMessage `json:"sequential_image_generation"`
	Options    json.RawMessage `json:"sequential_image_generation_options"`
	Layers     json.RawMessage `json:"layer_decomposition"`
}

func RequestImageBatch(req *dto.ImageRequest) ImageBatch {
	return ImageBatch{
		N: req.N, Format: req.OutputFormat, Sequential: req.Extra["sequential_image_generation"],
		Options: req.Extra["sequential_image_generation_options"], Layers: req.Extra["layer_decomposition"],
	}
}

// Quantity validates both the public request and the final outbound attempt.
// Seedream's sequence is a ceiling, not a guarantee of how many images arrive.
func (batch ImageBatch) Quantity(model string, req *dto.ImageRequest) (count int, layered bool, err error) {
	n, err := (&dto.ImageRequest{N: batch.N}).ImageCount(false)
	if err != nil {
		return 0, false, err
	}
	name := strings.ToLower(strings.TrimSpace(model))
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
