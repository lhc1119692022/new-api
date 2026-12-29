package relay

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relay/requestplugin"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"

	"github.com/gin-gonic/gin"
)

// outboundImageCounter is an image adaptor whose upstream body carries the
// image count in a member other than n. OutboundImageCount reads the count
// from that body, nil when the member is absent.
type outboundImageCounter interface {
	OutboundImageCount(body []byte) (*uint, error)
}

// Use raw fields so unrelated image protocols can keep their own formats.
// Only a bounded tier identifier, never the request body, goes to the cost log.
type outboundImageFields struct {
	helper.ImageBatch
	Resolution common.RawMessage `json:"resolution"`
	Size       common.RawMessage `json:"size"`
	ImageSize  common.RawMessage `json:"image_size"`
	Aspect     common.RawMessage `json:"aspect_ratio"`
	Enhance    common.RawMessage `json:"prompt_enhance"`
}

func isGeminiNanoBanana3Model(target string) bool {
	name := strings.ToLower(strings.TrimSpace(target))
	name = strings.TrimPrefix(name, "models/")
	return name == "gemini-nano-banana-3" || name == "nano-banana-3"
}

func normalizeNanoBanana3ImageTier(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "1k", "2k", "4k", "8k":
		return strings.ToLower(strings.TrimSpace(raw))
	default:
		return ""
	}
}

var nanoBanana3ImageSizePaths = []string{
	"generationConfig.imageConfig.imageSize",
	"generationConfig.imageConfig.image_size",
	"generation_config.image_config.image_size",
	"generation_config.image_config.imageSize",
	"generationConfig.responseFormat.image.imageSize",
	"generationConfig.responseFormat.image.image_size",
	"generation_config.response_format.image.image_size",
	"generation_config.response_format.image.imageSize",
	"response_format.image_size",
	"responseFormat.imageSize",
	"extra_body.google.image_config.image_size",
	"imageConfig.imageSize",
	"resolution",
	"size",
}

var nanoBanana3TaskPaths = []string{
	"generationConfig.imageConfig.task",
	"generation_config.image_config.task",
	"extra_body.google.image_config.task",
	"imageConfig.task",
}

func nanoBanana3TierFromRawPaths(raw []byte, sizePaths, taskPaths []string) (tier string, decided bool) {
	if len(raw) == 0 {
		return "", false
	}
	for _, path := range sizePaths {
		res := ojson.GetBytes(raw, path)
		if !res.Exists() || res.Type == ojson.Null {
			continue
		}
		if res.Type != ojson.String {
			return "", true
		}
		val := strings.TrimSpace(res.String())
		if val == "" {
			continue
		}
		if path == "size" && (strings.EqualFold(val, "auto") || strings.Contains(val, ":")) {
			continue
		}
		return normalizeNanoBanana3ImageTier(val), true
	}
	for _, path := range taskPaths {
		res := ojson.GetBytes(raw, path)
		if res.Exists() && res.Type == ojson.String && strings.EqualFold(strings.TrimSpace(res.String()), "UPSCALE") {
			return "", true
		}
	}
	return "", false
}

func geminiImagePurchaseTierFromJSON(target string, body []byte) string {
	if !isGeminiNanoBanana3Model(target) || len(body) == 0 {
		return ""
	}
	if tier, decided := nanoBanana3TierFromRawPaths(body, nanoBanana3ImageSizePaths, nanoBanana3TaskPaths); decided {
		return tier
	}
	return "1k"
}

func geminiImagePurchaseTierFromGeminiRequest(target string, req *dto.GeminiChatRequest) string {
	if !isGeminiNanoBanana3Model(target) || req == nil {
		return ""
	}
	if tier, decided := nanoBanana3TierFromRawPaths(req.GenerationConfig.ImageConfig, []string{"imageSize", "image_size"}, nil); decided {
		return tier
	}
	if tier, decided := nanoBanana3TierFromRawPaths(req.GenerationConfig.ResponseFormat, []string{"image.imageSize", "image.image_size", "imageSize", "image_size"}, nil); decided {
		return tier
	}
	if tier, decided := nanoBanana3TierFromRawPaths(req.Extra["response_format"], []string{"image_size", "imageSize"}, nil); decided {
		return tier
	}
	if _, decided := nanoBanana3TierFromRawPaths(req.GenerationConfig.ImageConfig, nil, []string{"task"}); decided {
		return ""
	}
	return "1k"
}

func geminiImagePurchaseTierFromOpenAIRequest(target string, req *dto.GeneralOpenAIRequest) string {
	if !isGeminiNanoBanana3Model(target) || req == nil {
		return ""
	}
	if tier, decided := nanoBanana3TierFromRawPaths(req.ExtraBody, []string{"google.image_config.image_size", "google.response_format.image.image_size"}, nil); decided {
		return tier
	}
	if tier, decided := nanoBanana3TierFromRawPaths(req.ImageConfig, []string{"imageSize", "image_size"}, nil); decided {
		return tier
	}
	if _, decided := nanoBanana3TierFromRawPaths(req.ExtraBody, nil, []string{"google.image_config.task"}); decided {
		return ""
	}
	if _, decided := nanoBanana3TierFromRawPaths(req.ImageConfig, nil, []string{"task"}); decided {
		return ""
	}
	return "1k"
}

// ImagePurchaseTierFromJSON lets probes price the final outbound payload
// using the same tier rules as the full image relay.
func ImagePurchaseTierFromJSON(target string, body []byte, nativeGemini bool) string {
	if nativeGemini {
		return geminiImagePurchaseTierFromJSON(target, body)
	}
	var fields outboundImageFields
	if common.Unmarshal(body, &fields) != nil {
		return ""
	}
	return fields.purchaseTier(target)
}

func (fields outboundImageFields) purchaseTier(target string) string {
	var size string
	if len(fields.Size) > 0 && common.Unmarshal(fields.Size, &size) != nil {
		return ""
	}
	if len(fields.Resolution) > 0 {
		if tier := model.TransferImageTier(target, ojson.ParseBytes(fields.Resolution).String()); tier != "" {
			return tier
		}
	}
	if isGeminiNanoBanana3Model(target) {
		var resolution string
		if len(fields.Resolution) > 0 && string(fields.Resolution) != "null" && common.Unmarshal(fields.Resolution, &resolution) != nil {
			return ""
		}
		resolution = strings.TrimSpace(resolution)
		if resolution != "" {
			return normalizeNanoBanana3ImageTier(resolution)
		}
		trimmedSize := strings.TrimSpace(size)
		if trimmedSize != "" && !strings.EqualFold(trimmedSize, "auto") && !strings.Contains(trimmedSize, ":") {
			return normalizeNanoBanana3ImageTier(trimmedSize)
		}
		return "1k"
	}
	switch target {
	case "moss-image-sft-1.0":
		w, h, ok := strings.Cut(strings.ToLower(size), "x")
		width, errW := strconv.Atoi(w)
		height, errH := strconv.Atoi(h)
		if !ok || errW != nil || errH != nil || width < 256 || height < 256 || width > 2048 || height > 2048 || width*height > 2097152 || width%16 != 0 || height%16 != 0 {
			return ""
		}
		tier := "std"
		if width*height > 1048576 {
			tier = "hd"
		}
		if string(fields.Enhance) == "true" {
			tier += "_enhance"
		}
		return tier
	case "seedream-5-5", "seedream-5.5", "seedream-5.5-高速":
		var resolution string
		if target == "seedream-5.5-高速" && string(fields.Resolution) == "768" {
			return "768"
		}
		if len(fields.Resolution) > 0 && common.Unmarshal(fields.Resolution, &resolution) != nil {
			return ""
		}
		resolution = strings.ToLower(strings.TrimSpace(resolution))
		if target == "seedream-5.5-高速" && resolution == "768" {
			return "768"
		}
		if resolution == "" {
			resolution = strings.ToLower(strings.TrimSpace(size))
			// These are the exact 1K, 1.5K and 2K presets sent by Image Studio's
			// SEEDREAM_5_PIXEL_TABLE. A custom pixel size is not a tier.
			switch resolution {
			case "1024x1024", "1152x864", "864x1152", "1424x800", "800x1424", "1248x832", "832x1248", "1568x672",
				"1536x1536", "1792x1344", "1344x1792", "2048x1152", "1152x2048", "1872x1248", "1248x1872", "2352x1008",
				"2048x2048", "2368x1776", "1776x2368", "2816x1584", "1584x2816", "2496x1664", "1664x2496", "3136x1344":
				return "standard"
			}
		}
		switch resolution {
		case "1k", "1.5k", "2k":
			return "standard"
		case "4k":
			return "4k"
		}
	case "flux-3-image":
		var resolution string
		if string(fields.Resolution) == "768" {
			resolution = "768"
		} else if len(fields.Resolution) > 0 && common.Unmarshal(fields.Resolution, &resolution) != nil {
			return ""
		}
		resolution = strings.ToLower(strings.TrimSpace(resolution))
		if resolution == "" {
			// An explicit pixel size may select a different upstream tier.
			if size != "" && size != "auto" && !strings.Contains(size, ":") {
				return ""
			}
			resolution = "1k"
		}
		switch resolution {
		case "768", "1k", "2k", "4k":
			return resolution
		}
	}
	return ""
}

func ImageHelper(c *gin.Context, info *relaycommon.RelayInfo) *types.NewAPIError {
	return ImageHelperWithDelivery(c, info, nil)
}

// ImageHelperWithDelivery lets an asynchronous consumer validate and store
// the response before the billing session is irreversibly settled. An empty
// result must use the same refund path as a failed upstream request.
func ImageHelperWithDelivery(c *gin.Context, info *relaycommon.RelayInfo, deliver func() (int, error)) (newAPIError *types.NewAPIError) {
	info.InitChannelMeta(c)
	info.BillingImageCount = nil
	info.ImageRequestCount = 0
	info.ImageLayerTask = false
	info.ImageCostTier = ""

	imageReq, ok := info.Request.(*dto.ImageRequest)
	if !ok {
		return types.NewErrorWithStatusCode(fmt.Errorf("invalid request type, expected dto.ImageRequest, got %T", info.Request), types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
	}

	request, err := common.DeepCopy(imageReq)
	if err != nil {
		return types.NewError(fmt.Errorf("failed to copy request to ImageRequest: %w", err), types.ErrorCodeInvalidRequest, types.ErrOptionWithSkipRetry())
	}

	err = helper.ModelMappedHelper(c, info, request)
	if err != nil {
		return types.NewError(err, types.ErrorCodeChannelModelMappedError, types.ErrOptionWithSkipRetry())
	}

	adaptor := GetAdaptor(info.ApiType)
	if adaptor == nil {
		return types.NewError(fmt.Errorf("invalid api type: %d", info.ApiType), types.ErrorCodeInvalidApiType, types.ErrOptionWithSkipRetry())
	}
	adaptor.Init(info)
	selected, verified := common.GetContextKeyType[*model.ModelContractVariant](c, model.ContractImageVariantKey)
	// A normalized size or batch must go through conversion: the raw body
	// may still contain auto, a provider count alias, or no top-level n.
	if verified && (selected.EditSize != "" || selected.EditRatio != "" || selected.RequestedOutputs > 1) && info.PassThroughBody() {
		info.RequireBodyRewrite()
	}
	product := helper.ImageContractProduct(c, info.OriginModelName)
	transfer := model.ImageSizeField(info.OriginModelName, info.UpstreamModelName) != ""
	if limits, ok := model.SplitProductLimits(product); transfer != (ok && limits.ReferenceImagePrice > 0) {
		return types.NewErrorWithStatusCode(errors.New("image route changed after authorization"), types.ErrorCodeInvalidRequest, http.StatusConflict, types.ErrOptionWithSkipRetry())
	}
	imageCount, layered, err := helper.RequestImageBatch(request).Quantity(product, request)
	if err != nil {
		return types.NewErrorWithStatusCode(err, types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
	}

	var requestBody io.Reader
	var jsonData []byte
	var outbound outboundImageFields
	validateQuantity := false

	// Preserve the original multipart boundary across retries: a non-passthrough
	// attempt or a stream-stripping rebuild overwrites Content-Type with a new
	// boundary, which would corrupt a subsequent passthrough attempt.
	if strings.Contains(strings.ToLower(c.Request.Header.Get("Content-Type")), "multipart/form-data") {
		if saved, ok := c.Get("_original_multipart_ct"); !ok {
			c.Set("_original_multipart_ct", c.Request.Header.Get("Content-Type"))
		} else if savedCT, ok := saved.(string); ok && savedCT != "" {
			c.Request.Header.Set("Content-Type", savedCT)
		}
	}

	if info.PassThroughBody() {
		storage, err := common.GetBodyStorage(c)
		if err != nil {
			return types.NewErrorWithStatusCode(err, types.ErrorCodeReadRequestBodyFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		}
		if newAPIError = requestplugin.PassThrough(c, info, storage); newAPIError != nil {
			return newAPIError
		}
		if strings.Contains(strings.ToLower(c.Request.Header.Get("Content-Type")), "multipart/form-data") {
			omitFields := []string{"async"}
			if info.ChannelSetting.DisableImageStream {
				omitFields = append(omitFields, "stream", "partial_images")
			}
			mf := c.Request.MultipartForm
			needRebuild := info.ChannelSetting.DisableImageStream || (mf != nil && len(mf.Value["async"]) > 0)
			if needRebuild {
				if mf == nil {
					form, parseErr := common.ParseMultipartFormReusable(c)
					if parseErr != nil {
						return types.NewErrorWithStatusCode(fmt.Errorf("failed to parse multipart form: %w", parseErr), types.ErrorCodeReadRequestBodyFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
					}
					c.Request.MultipartForm = form
					c.Request.PostForm = url.Values(form.Value)
					mf = form
				}
				rebuiltBody, contentType, rebuildErr := relaycommon.RebuildMultipartBodyExcludingFields(mf, omitFields...)
				if rebuildErr != nil {
					return types.NewError(rebuildErr, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
				}
				c.Request.Header.Set("Content-Type", contentType)
				requestBody = bytes.NewReader(rebuiltBody)
			} else {
				if saved, ok := c.Get("_original_multipart_ct"); ok {
					if savedCT, ok := saved.(string); ok && savedCT != "" {
						c.Request.Header.Set("Content-Type", savedCT)
					}
				}
				requestBody = common.NewReplayableBodyReader(storage)
			}
		} else {
			stripKeys := []string{"async"}
			if info.ChannelSetting.DisableImageStream {
				stripKeys = append(stripKeys, "stream", "partial_images")
			}
			shouldStrip := false
			if fields, fieldErr := common.ReadBodyJSONFields(storage, stripKeys...); fieldErr == nil {
				for _, field := range fields {
					if field.Exists() {
						shouldStrip = true
						break
					}
				}
			}
			if shouldStrip {
				raw, readErr := storage.Bytes()
				if readErr != nil {
					return types.NewErrorWithStatusCode(readErr, types.ErrorCodeReadRequestBodyFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
				}
				stripped, _, stripErr := relaycommon.StripTopLevelJSONFields(raw, stripKeys...)
				if stripErr != nil {
					return types.NewError(stripErr, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
				}
				jsonData = stripped
			} else {
				counter, countsOwnMember := adaptor.(outboundImageCounter)
				switch {
				case countsOwnMember:
					// The adaptor sends the count in its own member, which only
					// it can read, so it reads the whole body.
					var raw []byte
					raw, err = storage.Bytes()
					if err == nil {
						err = common.Unmarshal(raw, &outbound)
					}
					if err == nil {
						outbound.N, err = counter.OutboundImageCount(raw)
					}
				case storage.IsDisk():
					reader, readErr := storage.NewReader()
					if readErr != nil {
						return types.NewErrorWithStatusCode(readErr, types.ErrorCodeReadRequestBodyFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
					}
					err = common.DecodeJsonBody(reader, &outbound)
					_ = reader.Close()
				default:
					var raw []byte
					raw, err = storage.Bytes()
					if err == nil {
						err = common.Unmarshal(raw, &outbound)
					}
				}
				if err != nil {
					return types.NewErrorWithStatusCode(fmt.Errorf("invalid image billing parameters: %w", err), types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
				}
				validateQuantity = true
				if common.DebugEnabled {
					if raw, readErr := storage.Bytes(); readErr == nil {
						logger.LogDebug(c, "image request body: %s", raw)
					}
				}
				requestBody = common.NewReplayableBodyReader(storage)
			}
		}
	} else {
		if info.ChannelSetting.DisableImageStream {
			request.Stream = nil
			request.PartialImages = nil
		}
		delete(request.Extra, "async")
		convertedRequest, err := adaptor.ConvertImageRequest(c, info, *request)
		if err != nil {
			// An adaptor that already classified its rejection (status code
			// and retry policy) keeps that classification instead of being
			// downgraded to a retryable conversion failure.
			var apiErr *types.NewAPIError
			if errors.As(err, &apiErr) {
				return apiErr
			}
			return newConvertRequestFailedError(c, info, err)
		}
		relaycommon.AppendRequestConversionFromRequest(info, convertedRequest)

		switch convertedRequest.(type) {
		case *bytes.Buffer:
			if newAPIError = requestplugin.PassThrough(c, info, nil); newAPIError != nil {
				return newAPIError
			}
			requestBody = convertedRequest.(io.Reader)
		default:
			jsonData, err = common.Marshal(convertedRequest)
			if err != nil {
				return types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
			}

			if jsonData, newAPIError = requestplugin.Outbound(c, info, jsonData); newAPIError != nil {
				return newAPIError
			}
			// apply param override
			if len(info.ParamOverride) > 0 {
				jsonData, err = relaycommon.ApplyParamOverrideWithRelayInfo(jsonData, info)
				if err != nil {
					return newAPIErrorFromParamOverride(err)
				}
			}
			if newAPIError = requestplugin.Egress(c, info, jsonData); newAPIError != nil {
				return newAPIError
			}

		}
	}
	// Mapped aliases, passthrough and channel overrides must obey the same
	// image contract as a direct request before leaving the gateway.
	if helper.IsFlux3ImageModel(info.UpstreamModelName) {
		fluxRequest, err := helper.DecodeFlux3ImageRequest(c, info.RelayMode, jsonData)
		if err != nil {
			return types.NewErrorWithStatusCode(err, types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		}
		jsonData, err = common.Marshal(fluxRequest)
		if err != nil {
			return types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
		}
	}
	if jsonData != nil {
		// This is a different trust boundary from ingress: channel overrides
		// and request plugins can change the quantity actually submitted, in
		// n or in the member the adaptor sends it in.
		err := common.Unmarshal(jsonData, &outbound)
		if counter, ok := adaptor.(outboundImageCounter); ok && err == nil {
			outbound.N, err = counter.OutboundImageCount(jsonData)
		}
		if err != nil {
			return types.NewErrorWithStatusCode(fmt.Errorf("invalid image billing parameters: %w", err), types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		}
		validateQuantity = true
	}
	if validateQuantity {
		// Use the last decoded JSON value, not the pre-override DTO. Only
		// provider-specific bodies need an additional nested member lookup.
		size := relaycommon.ImageSizeScalar(outbound.Size, outbound.ImageSize, outbound.Resolution, outbound.Aspect)
		if size == "" && len(jsonData) > 0 {
			size = relaycommon.ImageSizeFromJSON(jsonData, "parameters.imageSize", "parameters.size", "parameters.aspectRatio", "input.aspect_ratio")
			if size == "" && (info.ApiType == constant.APITypeReplicate || info.ApiType == constant.APITypeJimeng) {
				prefix := ""
				if info.ApiType == constant.APITypeReplicate {
					prefix = "input."
				}
				width, height := ojson.GetBytesNoCopy(jsonData, prefix+"width"), ojson.GetBytesNoCopy(jsonData, prefix+"height")
				if width.Type == ojson.Number && height.Type == ojson.Number && len(width.Raw) <= 6 && len(height.Raw) <= 6 {
					size = relaycommon.SafeImageSize(width.Raw + "x" + height.Raw)
				}
			}
		}
		info.ObserveImageRequest(c, size)
		info.ImageCostTier = outbound.purchaseTier(info.UpstreamModelName)
		// Legacy adapters can encode n elsewhere. On the transfer wire an
		// omitted n means one, even when the original request reserved more.
		if outbound.N == nil && !transfer && (imageCount == 1 || layered || string(request.Extra["sequential_image_generation"]) == `"auto"`) {
			outbound.N = request.N
		}
		reserved, wasLayered := imageCount, layered
		imageCount, layered, err = outbound.Quantity(product, request)
		if !transfer && !wasLayered && (verified || request.N != nil && *request.N > 1) && imageCount != reserved {
			return types.NewErrorWithStatusCode(errors.New("image count changed after authorization"), types.ErrorCodeInvalidRequest, http.StatusConflict, types.ErrOptionWithSkipRetry())
		}
		if verified && selected.EditRatio != "" && ojson.ParseBytes(outbound.Aspect).String() != selected.EditRatio {
			return types.NewErrorWithStatusCode(errors.New("image aspect ratio changed after authorization"), types.ErrorCodeInvalidRequest, http.StatusConflict, types.ErrOptionWithSkipRetry())
		}
		if verified && !transfer && (selected.UsesImageSizeTiers() || selected.EditSize != "" || strings.Contains(request.Size, "x")) && size != request.Size {
			return types.NewErrorWithStatusCode(errors.New("image size changed after authorization"), types.ErrorCodeInvalidRequest, http.StatusConflict, types.ErrOptionWithSkipRetry())
		}
		if transfer {
			// A stale channel override must not turn a quoted edit or layer
			// request into a different paid product after authorization.
			var final dto.ImageRequest
			if len(jsonData) == 0 || common.UnmarshalNoCopy(jsonData, &final) != nil || final.Model != info.UpstreamModelName || info.ImageCostTier == "" || final.Size != "" || size != request.Size || imageCount != reserved || layered != wasLayered {
				return types.NewErrorWithStatusCode(errors.New("transfer parameters changed after authorization"), types.ErrorCodeInvalidRequest, http.StatusConflict, types.ErrOptionWithSkipRetry())
			}
			refs, parseErr := helper.ImageReferences(&final)
			if parseErr != nil || info.BillingRequestInput == nil || info.BillingRequestInput.ReferenceImageCount == nil || *info.BillingRequestInput.ReferenceImageCount != len(refs) {
				return types.NewErrorWithStatusCode(errors.New("transfer input pricing changed after authorization"), types.ErrorCodeInvalidRequest, http.StatusConflict, types.ErrOptionWithSkipRetry())
			}
		}
		if err == nil && info.UpstreamModelName != info.OriginModelName && !strings.HasPrefix(info.OriginModelName, "seedream-") {
			// A mapped single-output model must not silently accept a batch.
			_, _, err = outbound.Quantity(info.UpstreamModelName, request)
		}
		if err != nil {
			return types.NewErrorWithStatusCode(err, types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		}
	}
	if !validateQuantity && strings.Contains(strings.ToLower(c.Request.Header.Get("Content-Type")), "multipart/form-data") {
		// The multipart paths copy size unchanged and do not run JSON overrides.
		size := relaycommon.ImageSizeFromRequest(imageReq)
		if form := c.Request.MultipartForm; form != nil && len(form.Value["size"]) > 1 {
			size = ""
		} else if form != nil {
			outbound.Size, _ = common.Marshal(imageReq.Size)
			outbound.Resolution = imageReq.Extra["resolution"]
			outbound.Enhance = imageReq.Extra["prompt_enhance"]
			info.ImageCostTier = outbound.purchaseTier(info.UpstreamModelName)
		}
		info.ObserveImageRequest(c, size)
	}
	if jsonData != nil {
		logger.LogDebug(c, "image request body: %s", jsonData)
		body, closer, err := relaycommon.NewOutboundJSONBody(jsonData)
		if err != nil {
			return types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
		}
		defer closer.Close()
		requestBody = body
	}

	info.ImageLayerTask = layered
	if billingErr := service.PrepareImageBillingForRequest(c, info, imageCount); billingErr != nil {
		return billingErr
	}

	statusCodeMappingStr := c.GetString("status_code_mapping")

	resp, err := adaptor.DoRequest(c, info, requestBody)
	if err != nil {
		return types.NewOpenAIError(err, types.ErrorCodeDoRequestFailed, http.StatusInternalServerError)
	}
	var httpResp *http.Response
	if resp != nil {
		httpResp = resp.(*http.Response)
		info.IsStream = info.IsStream || strings.HasPrefix(httpResp.Header.Get("Content-Type"), "text/event-stream")
		if httpResp, newAPIError = service.FollowUpstreamImageTask(c, info, httpResp); newAPIError != nil {
			return newAPIError
		}
		if httpResp.StatusCode != http.StatusOK {
			if httpResp.StatusCode == http.StatusCreated && info.ApiType == constant.APITypeReplicate {
				// replicate channel returns 201 Created when using Prefer: wait, treat it as success.
				httpResp.StatusCode = http.StatusOK
			} else {
				newAPIError = service.RelayErrorHandler(c.Request.Context(), httpResp, false)
				// reset status code 重置状态码
				service.ResetStatusCode(newAPIError, statusCodeMappingStr)
				return newAPIError
			}
		}
	}

	usage, newAPIError := adaptor.DoResponse(c, httpResp, info)
	if newAPIError != nil {
		// reset status code 重置状态码
		service.ResetStatusCode(newAPIError, statusCodeMappingStr)
		return newAPIError
	}

	if deliver != nil {
		available, err := deliver()
		if err != nil || available <= 0 {
			return types.NewErrorWithStatusCode(errors.New("no image could be saved for delivery"), types.ErrorCodeBadResponseBody, http.StatusBadGateway, types.ErrOptionWithSkipRetry())
		}
		// Stored artifacts can include two representations of one image or
		// several layers. Storage can reduce, never inflate, the provider count.
		if available < info.DeliveredImageCount || info.PriceData.UsePrice && float64(available) < info.PriceData.OtherRatios()["n"] {
			info.UpdateImageCount(int64(available))
		}
	}

	// The log content shows the settled count: the count the handler derived
	// from the upstream response when it did, otherwise the reserved quantity.
	imageN := info.RequestedImageCount()
	if info.DeliveredImageCount > 0 {
		imageN = info.DeliveredImageCount
	} else if count, ok := info.PriceData.OtherRatios()["n"]; ok && info.PriceData.UsePrice && count >= 1 && count <= dto.MaxImageN {
		imageN = common.QuotaRound(count)
	}

	if usage.(*dto.Usage).TotalTokens == 0 {
		usage.(*dto.Usage).TotalTokens = 1
	}
	if usage.(*dto.Usage).PromptTokens == 0 {
		usage.(*dto.Usage).PromptTokens = 1
	}

	quality := request.Quality
	if quality == "" {
		quality = "standard"
	}

	var logContent []*common.Message

	if size := info.ImageSizes.Requested; size != "" {
		logContent = append(logContent, common.NewMessage("Size {{size}}", map[string]any{"size": size}))
	}
	if len(quality) > 0 {
		logContent = append(logContent, common.NewMessage("Quality {{quality}}", map[string]any{"quality": quality}))
	}
	if imageN > 0 {
		logContent = append(logContent, common.NewMessage("Image count {{count}}", map[string]any{"count": imageN}))
	}

	service.PostTextConsumeQuota(c, info, usage.(*dto.Usage), logContent)
	return nil
}
