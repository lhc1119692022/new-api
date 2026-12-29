package helper

import (
	"bytes"
	"fmt"
	"maps"
	"math"
	"mime"
	"strconv"
	"strings"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/gin-gonic/gin"
)

// ResolveIncomingBillingExprRequestInput freezes the request context a billing
// expression reads. Only expressions that call param() read the body; for the
// others it is not loaded, so a disk-cached body never moves into memory and
// the snapshot does not keep the whole request alive until settlement.
func ResolveIncomingBillingExprRequestInput(c *gin.Context, info *relaycommon.RelayInfo, readsBody bool) (billingexpr.RequestInput, error) {
	if info != nil && info.BillingRequestInput != nil {
		input := cloneRequestInput(*info.BillingRequestInput)
		merged := cloneStringMap(info.RequestHeaders)
		maps.Copy(merged, input.Headers)
		input.Headers = merged
		// A later expression, such as compact repricing, may read a body the
		// first expression did not need.
		if readsBody && input.Body == nil {
			bodyBytes, err := readIncomingBillingExprBody(c)
			if err != nil {
				return billingexpr.RequestInput{}, err
			}
			input.Body = bodyBytes
		}
		return input, nil
	}

	input := billingexpr.RequestInput{}
	if info != nil {
		input.Headers = cloneStringMap(info.RequestHeaders)
	}
	if !readsBody {
		return input, nil
	}

	bodyBytes, err := readIncomingBillingExprBody(c)
	if err != nil {
		return billingexpr.RequestInput{}, err
	}
	input.Body = bodyBytes
	return input, nil
}

// ResolveImageBillingRequestInput freezes only the validated scalar image
// parameters needed by pricing. Image files, prompts and base64 payloads are
// deliberately excluded, including for multipart edits.
func ResolveImageBillingRequestInput(c *gin.Context, info *relaycommon.RelayInfo, input billingexpr.RequestInput) (billingexpr.RequestInput, error) {
	request, ok := info.Request.(*dto.ImageRequest)
	if !ok {
		if native, isGemini := info.Request.(*dto.GeminiChatRequest); isGemini && common.IsGeminiNativeImageModel(info.OriginModelName) {
			// These endpoints expose one native generation, not OpenAI's n.
			if count := native.GenerationConfig.CandidateCount; count != nil && *count != 1 || native.Extra["n"] != nil || len(native.Requests) != 0 {
				return input, fmt.Errorf("use one Gemini image request per generation; n and multiple candidates are not supported")
			}
		}
		return input, nil
	}
	count, err := request.ImageCount(false)
	if err != nil {
		return input, err
	}
	body := map[string]any{"model": request.Model, "n": count, "size": request.Size, "quality": request.Quality}
	product := ImageContractProduct(c, request.Model)
	count, _, err = RequestImageBatch(request).Quantity(product, request)
	if err != nil {
		return input, err
	}
	if limits, split := model.SplitProductLimits(product); split && limits.ReferenceImagePrice > 0 {
		refs, err := ImageReferences(request)
		if err != nil {
			return input, err
		}
		input.ReferenceImageCount = common.GetPointer(len(refs))
		input.ImageInputCharge = float64(max(0, len(refs)-limits.FreeReferenceImages)) * limits.ReferenceImagePrice
	}
	if request.BillingParameters != nil {
		body["parameters"] = request.BillingParameters
	}
	if raw := request.Extra["aspect_ratio"]; len(raw) > 0 && len(raw) <= 48 {
		var aspect string
		if common.Unmarshal(raw, &aspect) == nil {
			body["aspect_ratio"] = aspect
		}
	}
	if raw, exists := request.Extra["resolution"]; exists && len(raw) > 0 && len(raw) <= 32 {
		var str string
		if common.Unmarshal(raw, &str) == nil {
			body["resolution"] = str
		} else {
			var num int
			if common.Unmarshal(raw, &num) == nil {
				body["resolution"] = num
			}
		}
	}
	if raw, exists := request.Extra["prompt_enhance"]; exists && len(raw) > 0 && len(raw) <= 16 {
		var enhance bool
		if common.Unmarshal(raw, &enhance) == nil {
			body["prompt_enhance"] = enhance
		}
	}
	encoded, err := common.Marshal(body)
	if err != nil {
		return input, err
	}
	input.Body = encoded
	input.ImageCount = &count
	return input, nil
}

// ResolveVideoBillingRequestInput extracts and bounds the billable video
// duration in seconds for expressions that reference video_seconds.
func ResolveVideoBillingRequestInput(c *gin.Context, info *relaycommon.RelayInfo, input billingexpr.RequestInput) (billingexpr.RequestInput, error) {
	if input.VideoSeconds != nil {
		if err := validateVideoSeconds(*input.VideoSeconds); err != nil {
			return input, err
		}
		return input, nil
	}

	bodyBytes := input.Body
	if len(bodyBytes) == 0 {
		var err error
		bodyBytes, err = readIncomingBillingExprBody(c)
		if err != nil {
			return input, err
		}
	}
	if len(bodyBytes) > 0 {
		bodyBytes = canonicalizeBillingJSONBody(bodyBytes)
		for _, path := range []string{"seconds", "duration", "parameters.seconds", "parameters.duration", "metadata.seconds", "metadata.duration"} {
			result := ojson.GetBytes(bodyBytes, path)
			if !result.Exists() || result.Type == ojson.Null {
				continue
			}
			var seconds float64
			switch result.Type {
			case ojson.Number:
				seconds = result.Float()
			case ojson.String:
				trimmed := strings.TrimSpace(result.String())
				if trimmed == "" {
					continue
				}
				parsed, err := strconv.ParseFloat(trimmed, 64)
				if err != nil {
					return input, fmt.Errorf("video_seconds must be greater than 0 and at most %d", relaycommon.MaxTaskDurationSeconds)
				}
				seconds = parsed
			default:
				return input, fmt.Errorf("video_seconds must be greater than 0 and at most %d", relaycommon.MaxTaskDurationSeconds)
			}
			if seconds == -1 {
				return input, nil
			}
			if err := validateVideoSeconds(seconds); err != nil {
				return input, err
			}
			input.VideoSeconds = &seconds
			return input, nil
		}
	}

	if c != nil && c.Request != nil {
		form := c.Request.MultipartForm
		var cleanup func()
		if form == nil && isMultipartContentType(c.Request.Header.Get("Content-Type")) {
			if parsedForm, err := common.ParseMultipartFormReusable(c); err == nil {
				form = parsedForm
				cleanup = func() { _ = parsedForm.RemoveAll() }
			}
		}
		if cleanup != nil {
			defer cleanup()
		}
		if form != nil {
			for _, field := range []string{"seconds", "duration"} {
				values := form.Value[field]
				if len(values) == 0 {
					continue
				}
				trimmed := strings.TrimSpace(values[0])
				if trimmed == "" {
					continue
				}
				seconds, err := strconv.ParseFloat(trimmed, 64)
				if err != nil {
					return input, fmt.Errorf("video_seconds must be greater than 0 and at most %d", relaycommon.MaxTaskDurationSeconds)
				}
				if seconds == -1 {
					return input, nil
				}
				if err := validateVideoSeconds(seconds); err != nil {
					return input, err
				}
				input.VideoSeconds = &seconds
				return input, nil
			}
		}
	}

	return input, nil
}

func validateVideoSeconds(seconds float64) error {
	if math.IsNaN(seconds) || math.IsInf(seconds, 0) || seconds <= 0 || seconds > float64(relaycommon.MaxTaskDurationSeconds) {
		return fmt.Errorf("video_seconds must be greater than 0 and at most %d", relaycommon.MaxTaskDurationSeconds)
	}
	return nil
}

func BuildBillingExprRequestInputFromRequest(request dto.Request, headers map[string]string) (billingexpr.RequestInput, error) {
	input := billingexpr.RequestInput{
		Headers: cloneStringMap(headers),
	}
	if request == nil {
		return input, nil
	}

	bodyBytes, err := common.Marshal(request)
	if err != nil {
		return billingexpr.RequestInput{}, err
	}
	input.Body = bodyBytes
	return input, nil
}

func readIncomingBillingExprBody(c *gin.Context) ([]byte, error) {
	if c == nil || c.Request == nil {
		return nil, nil
	}
	contentType := c.Request.Header.Get("Content-Type")
	if isMultipartContentType(contentType) {
		form, err := common.ParseMultipartFormReusable(c)
		if err != nil {
			return nil, err
		}
		defer form.RemoveAll()
		fields := make(map[string]any, len(form.Value))
		for key, values := range form.Value {
			if len(values) == 0 {
				continue
			}
			raw := strings.TrimSpace(values[0])
			if (key == "metadata" || key == "parameters") && strings.HasPrefix(raw, "{") {
				var nested map[string]any
				if common.Unmarshal([]byte(raw), &nested) == nil && nested != nil {
					fields[key] = nested
					continue
				}
			}
			fields[key] = values[0]
		}
		if len(fields) == 0 {
			return nil, nil
		}
		return common.Marshal(fields)
	}
	storage, err := common.GetBodyStorage(c)
	if err != nil {
		return nil, err
	}
	raw, err := storage.Bytes()
	if err != nil {
		return nil, err
	}
	if len(bytes.TrimSpace(raw)) == 0 {
		return nil, nil
	}
	if isJSONContentType(contentType) || bytes.HasPrefix(bytes.TrimSpace(raw), []byte("{")) {
		return canonicalizeBillingJSONBody(raw), nil
	}
	return nil, nil
}

func canonicalizeBillingJSONBody(raw []byte) []byte {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return raw
	}
	var decoded map[string]any
	if err := common.Unmarshal(trimmed, &decoded); err != nil || decoded == nil {
		return raw
	}
	canonical, err := common.Marshal(decoded)
	if err != nil {
		return raw
	}
	return canonical
}

// CompactTaskBillingRequestBody keeps only compact control fields from a
// request body so task billing snapshots can re-evaluate param() rules on
// completion without storing prompts or base64 media payloads.
func CompactTaskBillingRequestBody(body []byte) []byte {
	if len(body) == 0 {
		return nil
	}
	var decoded map[string]any
	if err := common.Unmarshal(body, &decoded); err != nil || len(decoded) == 0 {
		return nil
	}
	compacted := compactBillingMap(decoded, 0)
	if len(compacted) == 0 {
		return nil
	}
	encoded, err := common.Marshal(compacted)
	if err != nil || len(encoded) > 4096 {
		return nil
	}
	return encoded
}

func compactBillingMap(src map[string]any, depth int) map[string]any {
	if depth > 4 || len(src) == 0 {
		return nil
	}
	dst := make(map[string]any, len(src))
	for key, val := range src {
		if key == "prompt" || key == "negative_prompt" || key == "input_reference" || key == "image" || key == "images" || key == "media" || key == "reference_images" || key == "references" || key == "content" {
			continue
		}
		switch typed := val.(type) {
		case string:
			if len(typed) <= 256 && !strings.HasPrefix(typed, "data:") {
				dst[key] = typed
			}
		case float64, bool, nil:
			dst[key] = typed
		case map[string]any:
			if nested := compactBillingMap(typed, depth+1); len(nested) > 0 {
				dst[key] = nested
			}
		}
	}
	return dst
}

func cloneRequestInput(src billingexpr.RequestInput) billingexpr.RequestInput {
	input := billingexpr.RequestInput{
		Headers: cloneStringMap(src.Headers), ImageInputCharge: src.ImageInputCharge,
	}
	if src.ReferenceImageCount != nil {
		input.ReferenceImageCount = common.GetPointer(*src.ReferenceImageCount)
	}
	if src.ImageCount != nil {
		count := *src.ImageCount
		input.ImageCount = &count
	}
	if src.VideoSeconds != nil {
		seconds := *src.VideoSeconds
		input.VideoSeconds = &seconds
	}
	if len(src.Body) > 0 {
		input.Body = append([]byte(nil), src.Body...)
	}
	return input
}

func isJSONContentType(contentType string) bool {
	mediaType, _, err := mime.ParseMediaType(strings.TrimSpace(contentType))
	if err != nil {
		lower := strings.ToLower(strings.TrimSpace(contentType))
		return strings.HasPrefix(lower, "application/json")
	}
	mediaType = strings.ToLower(mediaType)
	return mediaType == "application/json" || strings.HasSuffix(mediaType, "+json")
}

func isMultipartContentType(contentType string) bool {
	contentType = strings.ToLower(strings.TrimSpace(contentType))
	return strings.HasPrefix(contentType, "multipart/form-data")
}
func cloneStringMap(src map[string]string) map[string]string {
	if len(src) == 0 {
		return map[string]string{}
	}
	dst := make(map[string]string, len(src))
	for key, value := range src {
		if strings.TrimSpace(key) == "" {
			continue
		}
		dst[key] = value
	}
	return dst
}
