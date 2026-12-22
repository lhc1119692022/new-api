package openai

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"

	"github.com/MoeForge/moego/ojson"
	"github.com/gin-gonic/gin"
)

// imageBodyError turns an error that arrived with status 200 into a failed
// attempt. A gateway that keeps slow connections open has sent its status
// before it knows the outcome; passing the 200 on would look like a success to
// the client and keep the request from moving to another channel.
func imageBodyError(oaiError types.OpenAIError, statusCode int) *types.NewAPIError {
	apiErr := types.WithOpenAIError(oaiError, statusCode)
	if statusCode >= http.StatusMultipleChoices {
		return apiErr
	}
	apiErr.StatusCode = http.StatusBadGateway
	if service.IsContentPolicyRejection(apiErr) {
		apiErr.StatusCode = http.StatusBadRequest
	}
	return apiErr
}

// OpenaiImageHandler handles non-streaming OpenAI image responses
// (generations/edits), returning the parsed usage for billing.
func OpenaiImageHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	defer service.CloseResponseBodyGracefully(resp)

	responseBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeReadResponseBodyFailed, http.StatusBadGateway)
	}

	var usageResp dto.SimpleResponse
	err = common.Unmarshal(responseBody, &usageResp)
	if err != nil {
		if requiresImagePayload(info) {
			return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponse, http.StatusBadGateway)
		}
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}

	if oaiError := usageResp.GetOpenAIError(); oaiError != nil && oaiError.Type != "" {
		return nil, imageBodyError(*oaiError, resp.StatusCode)
	}

	if err := recordImageDelivery(info, openaiImageResponseCount(responseBody, requiresImagePayload(info), &info.ImageSizes), !hasOpenAIImageDataContentPolicyError(responseBody)); err != nil {
		return nil, err
	}

	// 写入新的 response body
	service.IOCopyBytesGracefully(c, resp, responseBody)
	if _, disconnected := service.GetClientDisconnectInfo(c); disconnected {
		service.SaveRecoveredImageTask(c, info, responseBody)
	}

	normalizeOpenAIUsage(&usageResp.Usage)
	applyUsagePostProcessing(info, &usageResp.Usage, responseBody)
	return &usageResp.Usage, nil
}

// Some custom API routes also use the image adaptor for non-image handles.
// Enforce the payload contract on actual image generation models.
func requiresImagePayload(info *relaycommon.RelayInfo) bool {
	return info != nil && (common.IsImageGenerationModel(info.OriginModelName) || common.IsGeminiNativeImageModel(info.OriginModelName))
}

func hasOpenAIImageDataContentPolicyError(responseBody []byte) bool {
	for _, item := range ojson.GetBytesNoCopy(responseBody, "data").Array() {
		errField := item.Get("error")
		if !errField.Exists() {
			continue
		}
		var message string
		if errField.Type == ojson.String {
			message = errField.Str
		} else if errField.IsObject() {
			message = strings.TrimSpace(strings.Join([]string{
				errField.Get("message").Str,
				errField.Get("code").Str,
				errField.Get("type").Str,
			}, " "))
		}
		if message != "" && service.IsContentPolicyRejection(types.NewOpenAIError(fmt.Errorf("%s", message), types.ErrorCodeBadResponseStatusCode, http.StatusBadRequest)) {
			return true
		}
	}
	return false
}

// A completed, empty response on a per-image route is a failed generation,
// not a successful request for the entire reservation. Other protocols may
// return a task handle instead of image data and keep their original policy.
func recordImageDelivery(info *relaycommon.RelayInfo, count int64, allowRetry bool) *types.NewAPIError {
	if count == 0 && requiresImagePayload(info) && (info.PriceData.UsePrice || info.TieredBillingSnapshot != nil && info.TieredBillingSnapshot.EstimatedImageCount != nil) {
		if allowRetry {
			return types.NewOpenAIError(fmt.Errorf("upstream returned no completed image"), types.ErrorCodeBadResponse, http.StatusBadGateway)
		}
		return types.NewErrorWithStatusCode(fmt.Errorf("upstream returned no completed image"), types.ErrorCodeBadResponseBody, http.StatusBadGateway, types.ErrOptionWithSkipRetry())
	}
	if count > 0 && info != nil && info.ImageLayerTask {
		count = 1
	}
	info.UpdateImageCount(count)
	return nil
}

// Providers may split one image across URL and Base64 entries. A provider
// index identifies the same output across representations and repeated SSE
// events. Without identity, retain the conservative split-image fallback.
type imageOutputCounter struct {
	indexed  [dto.MaxImageN]bool
	measured [dto.MaxImageN]bool
	sizes    *relaycommon.ImageSizes
	unique   int64
	urls     int64
	base64s  int64
	outputs  int64
}

func imagePayloadFields(item ojson.Result, validate bool) (bool, string) {
	url, b64 := item.Get("url"), item.Get("b64_json")
	hasURL := url.Type == ojson.String && strings.TrimSpace(url.Str) != ""
	if b64.Type == ojson.String && b64.Str != "" && (!validate || service.ValidImageBase64(b64.Str)) {
		return hasURL, b64.Str
	}
	return hasURL, ""
}

func (counter *imageOutputCounter) observe(item ojson.Result, validate bool) bool {
	url, b64 := imagePayloadFields(item, validate)
	if !url && b64 == "" {
		return false
	}
	index := item.Get("image_index")
	if index.Type == ojson.Number && index.Float() >= 0 && index.Float() < dto.MaxImageN && index.Float() == float64(index.Int()) {
		i := index.Int()
		if !counter.indexed[i] {
			counter.indexed[i] = true
			counter.unique++
			if counter.sizes != nil {
				counter.measured[i] = service.ObserveImageSize(counter.sizes, b64)
			}
		} else if counter.sizes != nil && !counter.measured[i] && b64 != "" {
			// An indexed URL may be followed by the bytes of that same output.
			counter.sizes.Unknown--
			counter.measured[i] = service.ObserveImageSize(counter.sizes, b64)
		}
		return true
	}
	if counter.sizes != nil {
		service.ObserveImageSize(counter.sizes, b64)
	}
	counter.outputs++
	if url {
		counter.urls++
	}
	if b64 != "" {
		counter.base64s++
	}
	return true
}

// ProbeImagePayload selects one final image from a single-image probe. Prefer
// inline bytes over a second representation that would require a download.
func ProbeImagePayload(body []byte) (encoded, location string) {
	observe := func(item ojson.Result) bool {
		hasURL, b64 := imagePayloadFields(item, true)
		if hasURL && location == "" {
			location = strings.TrimSpace(item.Get("url").Str)
		}
		encoded = b64
		return encoded == ""
	}
	root := ojson.GetBytesNoCopy(body, "@this")
	switch root.Get("type").Str {
	case "image_generation.completed", "image_edit.completed", "image_generation.partial_succeeded":
		if !observe(root) {
			return encoded, location
		}
	case "":
	default:
		return "", ""
	}
	data := root.Get("data")
	if data.IsObject() {
		observe(data)
	} else if data.IsArray() {
		data.ForEach(func(_, item ojson.Result) bool { return observe(item) })
	}
	return encoded, location
}

func openaiImageResponseCount(responseBody []byte, validate bool, sizes *relaycommon.ImageSizes) int64 {
	data := ojson.GetBytesNoCopy(responseBody, "data")
	counter := imageOutputCounter{sizes: sizes}
	if data.IsObject() {
		counter.observe(data, validate)
	} else if data.IsArray() {
		data.ForEach(func(_, item ojson.Result) bool {
			counter.observe(item, validate)
			return true
		})
	}
	// Only accept a provider total that is supported by actual payloads.
	// An unindexed mixed-format response may represent independent images.
	count := counter.unique + max(counter.urls, counter.base64s)
	if possible := counter.unique + counter.outputs; possible > count && possible <= dto.MaxImageN {
		for _, path := range []string{"usage.image_count", "usage.output_image_count", "usage.generated_images"} {
			total := ojson.GetBytesNoCopy(responseBody, path)
			if total.Type == ojson.Number && total.Float() == float64(possible) {
				return possible
			}
		}
	}
	return count
}

// normalizeOpenAIUsage maps the OpenAI Images usage shape (input_tokens /
// output_tokens / input_tokens_details / output_tokens_details) onto the
// canonical prompt/completion fields. It is used only on the OpenAI image
// relay paths (generations/edits, streaming and non-streaming): the image
// API never returns prompt_tokens / completion_tokens, so the overwrite (=)
// semantics here are equivalent to the previous additive (+=) behavior while
// avoiding any future double-counting if both field sets are ever populated.
// Do not reuse this on chat/embedding paths without revisiting the overwrite
// semantics.
func normalizeOpenAIUsage(usage *dto.Usage) {
	if usage == nil {
		return
	}
	if usage.InputTokens != 0 {
		usage.PromptTokens = usage.InputTokens
	}
	if usage.OutputTokens != 0 {
		usage.CompletionTokens = usage.OutputTokens
	}
	if usage.InputTokensDetails != nil {
		usage.PromptTokensDetails = usage.InputTokensDetails.Clone()
	}
	if usage.OutputTokensDetails != nil {
		usage.CompletionTokenDetails = *usage.OutputTokensDetails
	}
	if usage.TotalTokens == 0 {
		usage.TotalTokens = usage.PromptTokens + usage.CompletionTokens
	}
}

func OpenaiImageStreamHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	if resp == nil || resp.Body == nil {
		logger.LogError(c, common.LogText("invalid image stream response"))
		return nil, types.NewOpenAIError(fmt.Errorf("invalid response"), types.ErrorCodeBadResponse, http.StatusInternalServerError)
	}

	contentType := strings.ToLower(resp.Header.Get("Content-Type"))
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return OpenaiImageHandler(c, info, resp)
	}
	if !strings.Contains(contentType, "text/event-stream") {
		return openaiImageJSONAsStreamHandler(c, info, resp)
	}
	// Reuse the shared streaming engine (helper.StreamScannerHandler) so the
	// image streaming path gets the same ping keepalive, streaming-timeout
	// watchdog, client-disconnect detection, panic recovery and goroutine
	// cleanup as every other relay stream. The scanner delivers only the
	// "data:" payload, so the SSE "event:" line is rebuilt from the JSON "type"
	// field (real OpenAI image events keep event == type).
	usage := &dto.Usage{}
	var lastStreamData []byte
	completed := imageOutputCounter{sizes: &relaycommon.ImageSizes{}}
	sequence := imageOutputCounter{sizes: &relaycommon.ImageSizes{}}
	var summarySizes relaycommon.ImageSizes
	var summaryImages int64
	validate := requiresImagePayload(info)

	helper.StreamScannerHandler(c, resp, info, func(data string, sr *helper.StreamResult) {
		raw := common.StringToByteSlice(data)
		lastStreamData = raw
		if isOpenAIImageStreamErrorEvent(raw) {
			// Record the error as a soft error; the scanner drives the final
			// EndReason. HasErrors() flags the failure for logging/handling.
			sr.Error(fmt.Errorf("%s", extractOpenAIImageStreamErrorMessage(raw)))
		}
		var chunk struct {
			Type  string    `json:"type"`
			Usage dto.Usage `json:"usage"`
		}
		if err := common.Unmarshal(raw, &chunk); err == nil {
			normalizeOpenAIUsage(&chunk.Usage)
			if service.ValidUsage(&chunk.Usage) {
				usage = &chunk.Usage
			}
			// Seedream sends one success event per image, followed by a
			// usage-only summary. A progressive preview is never a final image.
			switch chunk.Type {
			case "image_generation.completed", "image_edit.completed", "image_generation.partial_succeeded":
				item := ojson.GetBytesNoCopy(raw, "@this")
				counter := &completed
				if chunk.Type == "image_generation.partial_succeeded" {
					counter = &sequence
				}
				if !counter.observe(item, validate) {
					var sizes relaycommon.ImageSizes
					count := openaiImageResponseCount(raw, validate, &sizes)
					if count > summaryImages || count == summaryImages && len(sizes.Actual) > len(summarySizes.Actual) {
						summaryImages, summarySizes = count, sizes
					}
				}
			}
		}
		if err := writeOpenaiImageStreamChunk(c, raw); err != nil {
			sr.Stop(err)
		}
	})

	// StreamScannerHandler consumes the upstream [DONE]; re-emit it so the
	// client still receives a terminal data: [DONE].
	if info.StreamStatus != nil && info.StreamStatus.EndReason == relaycommon.StreamEndReasonDone {
		helper.Done(c)
	}

	applyUsagePostProcessing(info, usage, lastStreamData)
	// Only trust completedImages when upstream finished the stream (done/eof).
	// On client-side aborts (client_gone, or handler_stop from a failed client
	// write) the counter undercounts what upstream actually generated and
	// charged, so keep the requested n — otherwise a client could pay for one
	// image by disconnecting right after the first completed event. The abort
	// guard only blocks lowering the charge: if completed events already
	// exceed the recorded n, bill the higher actual count regardless.
	if info.StreamStatus != nil {
		// A summary can repeat the sequence. Keep the most complete view,
		// never combine alternative representations into extra images.
		count, sizes := summaryImages, &summarySizes
		for _, counter := range []*imageOutputCounter{&completed, &sequence} {
			if n := counter.unique + counter.outputs; n > count || n == count && len(counter.sizes.Actual) > len(sizes.Actual) {
				count, sizes = n, counter.sizes
			}
		}
		info.ImageSizes.Actual, info.ImageSizes.Unknown = sizes.Actual, sizes.Unknown
		if info.ImageStreamFinished() || count > int64(info.RequestedImageCount()) {
			if err := recordImageDelivery(info, count, false); err != nil {
				return nil, err
			}
		}
	}
	return usage, nil
}

// writeOpenaiImageStreamChunk rebuilds the SSE frame for an image stream chunk:
// it emits an "event:" line derived from the JSON "type" field (when present)
// followed by the verbatim "data:" payload, mirroring helper.ResponseChunkData.
func writeOpenaiImageStreamChunk(c *gin.Context, data []byte) error {
	var payload struct {
		Type string `json:"type"`
	}
	_ = common.Unmarshal(data, &payload)
	if eventName := strings.TrimSpace(payload.Type); eventName != "" {
		return helper.ResponseChunkData(c, dto.ResponsesStreamResponse{Type: eventName}, string(data))
	}
	return helper.StringData(c, string(data))
}

// isOpenAIImageStreamErrorEvent detects upstream error chunks by JSON content
// only ("type" of error/upstream_error, or a non-empty "error" field). The SSE
// "event:" line is not available here: StreamScannerHandler delivers only the
// "data:" payload. A payload carrying just a "message" key is deliberately NOT
// treated as an error to avoid false positives.
func isOpenAIImageStreamErrorEvent(data []byte) bool {
	if !json.Valid(data) {
		return false
	}
	var payload struct {
		Type  string          `json:"type"`
		Error json.RawMessage `json:"error"`
	}
	if err := common.Unmarshal(data, &payload); err != nil {
		return false
	}
	payloadType := strings.ToLower(strings.TrimSpace(payload.Type))
	return payloadType == "error" || payloadType == "upstream_error" || len(payload.Error) > 0
}

func extractOpenAIImageStreamErrorMessage(data []byte) string {
	if len(data) == 0 || !json.Valid(data) {
		return "upstream image stream returned error event"
	}
	var payload struct {
		Message string          `json:"message"`
		Error   json.RawMessage `json:"error"`
	}
	if err := common.Unmarshal(data, &payload); err != nil {
		return "upstream image stream returned error event"
	}
	if msg := strings.TrimSpace(payload.Message); msg != "" {
		return msg
	}
	if len(payload.Error) > 0 {
		var nested struct {
			Message string `json:"message"`
		}
		if err := common.Unmarshal(payload.Error, &nested); err == nil {
			if msg := strings.TrimSpace(nested.Message); msg != "" {
				return msg
			}
		}
		if msg := strings.TrimSpace(common.JsonRawMessageToString(payload.Error)); msg != "" {
			return msg
		}
	}
	return "upstream image stream returned error event"
}

func openaiImageJSONAsStreamHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	defer service.CloseResponseBodyGracefully(resp)

	responseBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeReadResponseBodyFailed, http.StatusBadGateway)
	}

	// Only decode usage/error. Do not Unmarshal data[] into dto.ImageResponse —
	// b64_json values are large and would be copied into Go strings then
	// re-marshaled for each SSE event.
	var usageResp dto.SimpleResponse
	if err := common.Unmarshal(responseBody, &usageResp); err != nil {
		if requiresImagePayload(info) {
			return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponse, http.StatusBadGateway)
		}
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}
	if oaiError := usageResp.GetOpenAIError(); oaiError != nil && oaiError.Type != "" {
		return nil, imageBodyError(*oaiError, resp.StatusCode)
	}
	normalizeOpenAIUsage(&usageResp.Usage)
	applyUsagePostProcessing(info, &usageResp.Usage, responseBody)

	if err := recordImageDelivery(info, openaiImageResponseCount(responseBody, requiresImagePayload(info), &info.ImageSizes), !hasOpenAIImageDataContentPolicyError(responseBody)); err != nil {
		return nil, err
	}

	helper.SetEventStreamHeaders(c)
	if !c.Writer.Written() {
		c.Status(http.StatusOK)
	}

	created := ojson.GetBytes(responseBody, "created").Int()
	if created == 0 {
		created = time.Now().Unix()
	}
	if info != nil {
		info.SetFirstResponseTime()
	}

	validUsage := service.ValidUsage(&usageResp.Usage)
	var usageJSON []byte
	if validUsage {
		usageJSON, err = common.Marshal(usageResp.Usage)
		if err != nil {
			return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
		}
	}

	// ojson.Result.Array returns the element list for an array and a single
	// element for an object-shaped data. The results share memory with
	// responseBody, which stays unchanged here, so the fields are forwarded
	// without copying. Entries without url or b64_json carry no image and are
	// not forwarded.
	emitted := 0
	for _, image := range ojson.GetBytesNoCopy(responseBody, "data").Array() {
		hasURL, b64 := imagePayloadFields(image, requiresImagePayload(info))
		hasB64 := b64 != ""
		if !hasURL && !hasB64 {
			continue
		}
		payload := ojson.NewDocString(`{"type":"image_generation.completed"}`)
		if err := payload.Set("created_at", created); err != nil {
			return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
		}
		if validUsage {
			if err := payload.SetRawBytes("usage", usageJSON); err != nil {
				return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
			}
		}
		// The event keeps its field order with b64_json last. The Doc writes
		// the event once, so the large blob is copied only into the output.
		for _, field := range []string{"url", "revised_prompt", "b64_json"} {
			value := image.Get(field)
			if value.Type != ojson.String || value.Raw == `""` || field == "b64_json" && !hasB64 || field == "url" && !hasURL {
				continue
			}
			if err := payload.SetRaw(field, value.Raw); err != nil {
				return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
			}
		}
		if writeErr := helper.ResponseChunkData(c, dto.ResponsesStreamResponse{Type: "image_generation.completed"}, payload.String()); writeErr != nil {
			if info != nil && info.StreamStatus != nil {
				info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonClientGone, writeErr)
			}
			service.SaveRecoveredImageTask(c, info, responseBody)
			return &usageResp.Usage, nil
		}
		emitted++
	}
	if err := writeOpenaiImageStreamDone(c); err != nil {
		if info != nil && info.StreamStatus != nil {
			info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonClientGone, err)
		}
		service.SaveRecoveredImageTask(c, info, responseBody)
		return &usageResp.Usage, nil
	}
	if _, disconnected := service.GetClientDisconnectInfo(c); disconnected {
		service.SaveRecoveredImageTask(c, info, responseBody)
	}
	if info != nil {
		info.ReceivedResponseCount += emitted
		if info.StreamStatus == nil {
			info.StreamStatus = relaycommon.NewStreamStatus()
		}
		info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonDone, nil)
	}
	return &usageResp.Usage, nil
}

func writeOpenaiImageStreamDone(c *gin.Context) error {
	return helper.StringData(c, "[DONE]")
}
