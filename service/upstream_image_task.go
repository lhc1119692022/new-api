package service

import (
	"bytes"
	"cmp"
	"context"
	"encoding/base64"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	hosttypes "github.com/QuantumNous/new-api/types"

	"github.com/gin-gonic/gin"
)

const (
	upstreamImageWaitLimit      = 10 * time.Minute
	maxUpstreamImageResultBytes = 32 << 20
	maxUpstreamPollRedirects    = 2
	maxRetryAfterDelay          = 30 * time.Second
	minRetryAfterDelay          = time.Second
)

var errUpstreamRedirectCrossOrigin = errors.New("upstream redirect target crosses origin")

const (
	upstreamTaskOutputOpenAIImage  = "openai_image"
	upstreamTaskOutputGeminiNative = "gemini_native"
	upstreamTaskOutputOpenAIChat   = "openai_chat"
)

// UpstreamImagePollInterval is a variable so that tests need not wait.
var UpstreamImagePollInterval = 5 * time.Second

// upstreamImageTask is one answer of an upstream about an image it makes as a
// task. There is no common format, so the usual names are looked up both at the
// top level and in the usual envelopes.
type upstreamImageTask struct {
	id              string
	link            string
	status          string
	reason          string
	errorCode       string
	errorType       string
	explicitFailure bool
	progress        string
	unsafeToRetry   bool
	unconfirmed     bool
	// result is the finished answer in the format the caller's handler reads.
	result []byte
}

func resolveUpstreamTaskOutputFormat(info *relaycommon.RelayInfo) string {
	if info == nil {
		return upstreamTaskOutputOpenAIImage
	}
	if info.RelayFormat == types.RelayFormatGemini {
		return upstreamTaskOutputGeminiNative
	}
	switch info.RelayMode {
	case relayconstant.RelayModeImagesGenerations, relayconstant.RelayModeImagesEdits:
		return upstreamTaskOutputOpenAIImage
	default:
		return upstreamTaskOutputOpenAIChat
	}
}

func normalizeUpstreamTaskStatus(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "queued", "pending", "processing", "in_progress", "in-progress", "in_queue", "in-queue",
		"running", "submitted", "accepted", "created", "starting", "waiting", "generating",
		"reconciling", "not_start", "not_started", "initializing", "initialized", "preparing",
		"scheduled", "enqueued", "working", "retrying", "hold", "on_hold", "open", "active", "rendering":
		return "running"
	case "completed", "complete", "succeeded", "succeed", "success", "finished", "done", "ready", "delivered":
		return "finished"
	case "failed", "failure", "fail", "error", "errored", "cancelled", "canceled", "expired",
		"rejected", "timeout", "timed_out", "aborted", "blocked", "denied":
		return "failed"
	default:
		return ""
	}
}

func normalizeUpstreamTaskProgress(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	trimmed = strings.TrimSuffix(trimmed, "%")
	val, err := strconv.ParseFloat(strings.TrimSpace(trimmed), 64)
	if err != nil {
		return ""
	}
	if val > 0 && val < 1 {
		val *= 100
	}
	pct := int(val)
	if pct <= 0 {
		return ""
	}
	if pct >= 100 {
		pct = 99
	}
	return strconv.Itoa(pct) + "%"
}

func isLikelyOperationOrTaskName(raw string) bool {
	lower := strings.ToLower(strings.TrimSpace(raw))
	return strings.Contains(lower, "operations/") ||
		strings.Contains(lower, "/tasks/") ||
		strings.Contains(lower, "tasks/") ||
		strings.Contains(lower, "/jobs/") ||
		strings.Contains(lower, "jobs/")
}

// Provider labels are diagnostics, not gateway directives (e.g. channel:*).
func imageErrorLabel(value string) string {
	if len(value) > 96 {
		return ""
	}
	for _, r := range value {
		if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '_' || r == '-' || r == '.') {
			return ""
		}
	}
	return value
}

// Task references can be signed URLs. Persist only the stable identifier,
// never the credentials used for the live query.
func imageTaskLogID(raw string) string {
	id, _, _ := strings.Cut(raw, "?")
	id, _, _ = strings.Cut(id, "#")
	if len(id) > 512 || strings.ContainsAny(id, "\r\n\t@") {
		return ""
	}
	return id
}

func imageErrorDetail(raw string, upstreamURLs ...string) string {
	// Never copy image bytes or a raw error document into the routing trail.
	if len(raw) > 2048 || strings.Contains(strings.ToLower(raw), "base64,") || strings.HasPrefix(strings.TrimSpace(raw), "{") {
		return ""
	}
	clean := scrubUpstreamErrorText(raw, upstreamURLs...)
	return strings.Join(strings.Fields(clean), " ")
}

// ImageProbeError keeps the provider's status and a bounded diagnostic for the
// operator, without copying signed URLs, embedded payloads or trace metadata.
func ImageProbeError(err *types.NewAPIError, upstreamURLs ...string) *types.NewAPIError {
	message := extractRawUpstreamMessage(err)
	if len(message) <= 2048 && strings.HasPrefix(message, "{") {
		var wrapped dto.GeneralErrorResponse
		if common.UnmarshalJsonStr(message, &wrapped) == nil {
			if detail := wrapped.TryToOpenAIError(); detail != nil {
				message = detail.Message
			}
		}
	}
	message = cmp.Or(imageErrorDetail(message, upstreamURLs...), http.StatusText(err.StatusCode), "Image probe failed")
	return types.WithOpenAIError(types.OpenAIError{
		Message: message,
		Code:    cmp.Or(imageErrorLabel(string(err.GetErrorCode())), string(types.ErrorCodeBadResponse)),
		Type:    imageErrorLabel(err.ToOpenAIError().Type),
	}, err.StatusCode)
}

func (task upstreamImageTask) failure(noRetry bool) *types.NewAPIError {
	detail := types.OpenAIError{
		Message: cmp.Or(task.reason, "upstream image task failed"),
		Code:    cmp.Or(task.errorCode, string(types.ErrorCodeBadResponseStatusCode)),
		Type:    cmp.Or(task.errorType, "upstream_error"),
	}
	apiErr := types.WithOpenAIError(detail, http.StatusBadGateway)
	if IsContentPolicyRejection(apiErr) {
		return types.WithOpenAIError(detail, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
	}
	if noRetry {
		return types.WithOpenAIError(detail, http.StatusBadGateway, types.ErrOptionWithSkipRetry())
	}
	return apiErr
}

func readUpstreamImageTask(body []byte, outputFormat string) upstreamImageTask {
	var task upstreamImageTask
	if !ojson.ValidBytes(body) {
		return task
	}
	root := ojson.ParseBytes(body)
	if !root.IsObject() {
		return task
	}
	// The innermost object describes the task; an outer status is often only
	// that of the call.
	var scopes []ojson.Result
	batch := outputFormat == upstreamTaskOutputOpenAIImage && root.Get("data.1").Exists()
	for _, path := range []string{"data.result", "result", "response", "data.0", "data", "output"} {
		// A singleton can wrap a task, but the first output of a batch
		// describes only itself, not the state of all the other images.
		if batch && path == "data.0" {
			continue
		}
		if scope := root.Get(path); scope.IsObject() {
			scopes = append(scopes, scope)
		}
	}
	scopes = append(scopes, root)
	first := func(paths ...string) string {
		for _, scope := range scopes {
			for _, path := range paths {
				if value := scope.Get(path); value.Type == ojson.String || value.Type == ojson.Number {
					if text := strings.TrimSpace(value.String()); text != "" {
						return text
					}
				}
			}
		}
		return ""
	}

	// Check explicit non-retryable and reconciliation markers across all scopes.
	observeRetry := func(scope ojson.Result) {
		if safe := scope.Get("safe_to_retry"); safe.Type == ojson.False {
			task.unsafeToRetry = true
		}
		if strings.EqualFold(strings.TrimSpace(scope.Get("reconciliation.outcome").String()), "hold") {
			task.unconfirmed = true
		}
		if strings.EqualFold(strings.TrimSpace(scope.Get("gateway_media.delivery").String()), "unconfirmed") {
			task.unconfirmed = true
		}
	}
	for _, scope := range scopes {
		observeRetry(scope)
	}
	if batch {
		root.Get("data").ForEach(func(_, entry ojson.Result) bool {
			observeRetry(entry)
			return true
		})
	}

	task.status = normalizeUpstreamTaskStatus(first("status", "task_status", "taskState", "job_status", "state", "phase", "stage"))
	task.id = first("task_id", "taskId", "job_id", "jobId", "operation_id", "operationId", "prediction_id", "predictionId")
	task.progress = normalizeUpstreamTaskProgress(first("progress", "percent", "percentage", "completion"))
	task.link = first(
		"status_url", "statusUrl", "poll_url", "pollUrl", "polling_url", "query_url", "queryUrl",
		"result_url", "resultUrl", "fetch_url", "check_url", "response_url", "task_url", "operation_url",
		"urls.get", "href", "links.self", "links.status", "links.poll", "_links.self.href", "_links.status.href",
	)
	task.reason = cmp.Or(first("error.message", "error.detail", "fail_reason", "error_message", "failure_reason", "error"), first("message", "detail", "reason"))
	task.errorCode = imageErrorLabel(first("error.code", "error_code", "errorCode"))
	// Only local violation checks may assign a fee-bearing code.
	if IsViolationFeeCode(types.ErrorCode(task.errorCode)) {
		task.errorCode = ""
	}
	task.errorType = imageErrorLabel(first("error.type", "error.status", "error_type", "errorType"))

	// Google Long-Running Operation (LRO) support: {"name": "operations/...", "done": false|true, "response": {...}}
	lroName := first("name")
	doneField := root.Get("done")
	if doneField.Type == ojson.False {
		task.status = "running"
		if task.id == "" && lroName != "" {
			task.id = lroName
		}
	} else if doneField.Type == ojson.True {
		if root.Get("error.message").Str != "" || root.Get("error.code").Exists() {
			task.status = "failed"
		} else if task.status == "" {
			task.status = "finished"
		}
		if task.id == "" && lroName != "" {
			task.id = lroName
		}
	} else if task.id == "" && isLikelyOperationOrTaskName(lroName) {
		task.id = lroName
	}

	// A query failure is not proof the paid generation failed. Keep the
	// explicit terminal signal separate from an error on the HTTP envelope.
	task.explicitFailure = task.status == "failed"
	if task.status == "" && (root.Get("error.message").Str != "" || root.Get("error").Str != "" ||
		root.Get("data.error.message").Str != "" || root.Get("result.error.message").Str != "") {
		task.status = "failed"
	}
	if task.status == "" && (task.unconfirmed || task.unsafeToRetry) {
		task.status = "running"
	}
	if task.id == "" && task.status == "running" {
		task.id = first("id", "request_id", "uuid")
	}

	// A preview or stale artifact cannot override the task's state.
	if task.status == "failed" || task.status == "running" {
		return task
	}
	// Keep a complete payload in its original protocol when possible.
	switch outputFormat {
	case upstreamTaskOutputGeminiNative:
		for _, scope := range scopes {
			if scope.Get("candidates.0").Exists() {
				task.result = []byte(scope.Raw)
				return task
			}
		}
	case upstreamTaskOutputOpenAIChat:
		for _, scope := range scopes {
			if scope.Get("choices.0").Exists() {
				task.result = []byte(scope.Raw)
				return task
			}
		}
	default:
		if data := root.Get("data"); hasImagePayload(data) {
			task.result = body
			if batch {
				// Keep provider indices, metadata and usage, but never pass a
				// failed item's stale URL to the client or bill it as a result.
				var kept []ojson.Result
				var discarded, running, delivered bool
				data.ForEach(func(_, entry ojson.Result) bool {
					state := normalizeUpstreamTaskStatus(entry.Get("status").Str)
					if state == "failed" || state == "running" {
						discarded = true
						running = running || state == "running"
					} else {
						kept = append(kept, entry)
						delivered = delivered || hasImagePayload(entry)
					}
					return true
				})
				if discarded && !delivered {
					task.result = nil
					if running {
						task.status = "running"
					} else {
						task.status, task.explicitFailure = "failed", true
					}
					return task
				}
				if discarded {
					items := make([]common.RawMessage, 0, len(kept))
					for _, entry := range kept {
						items = append(items, common.RawMessage(entry.Raw))
					}
					filtered, err := common.Marshal(items)
					if err == nil {
						task.result, err = ojson.SetRawBytes(body, "data", filtered)
					}
					if err != nil {
						task.result, task.status, task.unsafeToRetry = nil, "failed", true
					}
				}
			}
			return task
		}
		if respData := root.Get("response.data"); hasImagePayload(respData) {
			task.result = []byte(root.Get("response").Raw)
			return task
		}
	}

	if task.status != "finished" && (outputFormat != upstreamTaskOutputOpenAIImage || task.id != "" || task.link != "" || !root.Get("data").Exists() || task.errorCode != "") {
		return task
	}
	images := collectTaskImages(root)
	if len(images) == 0 {
		return task
	}
	task.result = formatCollectedTaskImages(images, outputFormat, scopes)
	return task
}

func formatCollectedTaskImages(images []dto.ImageData, outputFormat string, scopes []ojson.Result) []byte {
	var answer map[string]any
	usagePath := "usage"
	switch outputFormat {
	case upstreamTaskOutputGeminiNative:
		answer = map[string]any{"candidates": []any{map[string]any{
			"finishReason": "STOP",
			"content":      map[string]any{"role": "model", "parts": nativeImageParts(images)},
		}}}
		usagePath = "usageMetadata"
	case upstreamTaskOutputOpenAIChat:
		var content strings.Builder
		for idx, image := range images {
			if idx > 0 {
				content.WriteByte('\n')
			}
			if image.B64Json != "" {
				raw, hint, err := decodeBase64ImagePayload(image.B64Json)
				mimeType := "image/png"
				if err == nil {
					_, mimeType = imageExtAndMime(raw, hint)
				}
				content.WriteString("![image](data:")
				content.WriteString(mimeType)
				content.WriteString(";base64,")
				content.WriteString(image.B64Json)
				content.WriteByte(')')
			} else if image.Url != "" {
				content.WriteString("![image](")
				content.WriteString(image.Url)
				content.WriteByte(')')
			}
		}
		answer = map[string]any{
			"id":      "img_task_" + common.GetUUID(),
			"object":  "chat.completion",
			"created": time.Now().Unix(),
			"choices": []any{map[string]any{
				"index":         0,
				"finish_reason": "stop",
				"message":       map[string]any{"role": "assistant", "content": content.String()},
			}},
		}
	default:
		answer = map[string]any{"created": time.Now().Unix(), "data": images}
	}
	for _, scope := range scopes {
		if usage := scope.Get(usagePath); usage.IsObject() {
			answer[usagePath] = common.RawMessage(usage.Raw)
			break
		}
	}
	encoded, _ := common.Marshal(answer)
	return encoded
}

func formatBinaryPollImage(raw []byte, contentType, outputFormat string) []byte {
	if len(raw) == 0 || len(raw) > maxLocalImageArtifactBytes {
		return nil
	}
	hintMime, _, _ := mime.ParseMediaType(contentType)
	_, safeMime := imageExtAndMime(raw, hintMime)
	encoded := base64.StdEncoding.EncodeToString(raw)
	switch outputFormat {
	case upstreamTaskOutputGeminiNative:
		answer := map[string]any{"candidates": []any{map[string]any{
			"finishReason": "STOP",
			"content": map[string]any{
				"role":  "model",
				"parts": []dto.GeminiPart{{InlineData: &dto.GeminiInlineData{MimeType: safeMime, Data: encoded}}},
			},
		}}}
		out, _ := common.Marshal(answer)
		return out
	case upstreamTaskOutputOpenAIChat:
		return formatCollectedTaskImages([]dto.ImageData{{B64Json: encoded}}, outputFormat, nil)
	default:
		out, _ := common.Marshal(map[string]any{
			"created": time.Now().Unix(),
			"data":    []dto.ImageData{{B64Json: encoded}},
		})
		return out
	}
}

func hasImagePayload(item ojson.Result) bool {
	if item.IsArray() {
		found := false
		item.ForEach(func(_, entry ojson.Result) bool {
			found = entry.IsObject() && hasImagePayload(entry)
			return !found
		})
		return found
	}
	return item.IsObject() && (strings.TrimSpace(item.Get("url").Str) != "" || strings.TrimSpace(item.Get("b64_json").Str) != "")
}

// collectTaskImages finds the images of a finished task that does not answer in
// the OpenAI format.
func collectTaskImages(value ojson.Result) []dto.ImageData {
	var images []dto.ImageData
	switch {
	case value.Type == ojson.String:
		if inline, ok := strings.CutPrefix(value.Str, "data:image/"); ok {
			if _, encoded, ok := strings.Cut(inline, "base64,"); ok && strings.TrimSpace(encoded) != "" {
				images = append(images, dto.ImageData{B64Json: encoded})
			}
		} else if strings.HasPrefix(value.Str, "https://") || strings.HasPrefix(value.Str, "http://") {
			images = append(images, dto.ImageData{Url: value.Str})
		}
	case value.IsArray():
		for _, item := range value.Array() {
			images = append(images, collectTaskImages(item)...)
		}
	case value.IsObject():
		revised := strings.TrimSpace(value.Get("revised_prompt").Str)
		for _, b64Key := range []string{"b64_json", "b64", "base64", "image_base64", "imageBase64", "bytesBase64Encoded"} {
			if encoded := strings.TrimSpace(value.Get(b64Key).Str); encoded != "" {
				return []dto.ImageData{{B64Json: encoded, RevisedPrompt: revised}}
			}
		}
		for _, inlineKey := range []string{"inlineData", "inline_data"} {
			if inline := value.Get(inlineKey); inline.IsObject() {
				if encoded := strings.TrimSpace(inline.Get("data").Str); encoded != "" {
					return []dto.ImageData{{B64Json: encoded, RevisedPrompt: revised}}
				}
			}
		}
		for _, fileKey := range []string{"fileData", "file_data"} {
			if file := value.Get(fileKey); file.IsObject() {
				for _, uriKey := range []string{"fileUri", "file_uri"} {
					if uri := strings.TrimSpace(file.Get(uriKey).Str); strings.HasPrefix(uri, "https://") || strings.HasPrefix(uri, "http://") {
						return []dto.ImageData{{Url: uri, RevisedPrompt: revised}}
					}
				}
			}
		}
		for _, key := range []string{
			"images", "data", "result", "results", "response", "output", "outputs",
			"artifacts", "files", "media", "predictions", "image_urls", "image_url",
			"imageUrl", "img_url", "output_url", "file_url", "download_url", "image", "url",
		} {
			if images = collectTaskImages(value.Get(key)); len(images) > 0 {
				if revised != "" && len(images) == 1 && images[0].RevisedPrompt == "" {
					images[0].RevisedPrompt = revised
				}
				break
			}
		}
	}
	return images
}

func nativeImageParts(images []dto.ImageData) []dto.GeminiPart {
	parts := make([]dto.GeminiPart, 0, len(images))
	for _, image := range images {
		if image.B64Json == "" {
			parts = append(parts, dto.GeminiPart{FileData: &dto.GeminiFileData{MimeType: inferImageMimeFromURL(image.Url), FileUri: image.Url}})
			continue
		}
		raw, hint, err := decodeBase64ImagePayload(image.B64Json)
		if err != nil {
			continue
		}
		_, mimeType := imageExtAndMime(raw, hint)
		parts = append(parts, dto.GeminiPart{InlineData: &dto.GeminiInlineData{MimeType: mimeType, Data: image.B64Json}})
	}
	return parts
}

func extractTaskLinkFromHeader(header http.Header) string {
	if link := cmp.Or(
		strings.TrimSpace(header.Get("Operation-Location")),
		strings.TrimSpace(header.Get("Location")),
		strings.TrimSpace(header.Get("Content-Location")),
	); link != "" {
		return link
	}
	for _, rawLink := range header.Values("Link") {
		for _, entry := range strings.Split(rawLink, ",") {
			lower := strings.ToLower(entry)
			if !strings.Contains(lower, `rel="status"`) && !strings.Contains(lower, "rel=status") &&
				!strings.Contains(lower, `rel="monitor"`) && !strings.Contains(lower, "rel=monitor") {
				continue
			}
			if start := strings.IndexByte(entry, '<'); start >= 0 {
				if end := strings.IndexByte(entry[start+1:], '>'); end > 0 {
					if candidate := strings.TrimSpace(entry[start+1 : start+1+end]); candidate != "" {
						return candidate
					}
				}
			}
		}
	}
	return ""
}

func extractTaskIDFromHeader(header http.Header) string {
	return cmp.Or(
		strings.TrimSpace(header.Get("X-Task-Id")),
		strings.TrimSpace(header.Get("X-Request-Task-Id")),
		strings.TrimSpace(header.Get("X-Async-Task-Id")),
	)
}

func parseRetryAfterHeader(raw string) time.Duration {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return 0
	}
	if secs, err := strconv.Atoi(trimmed); err == nil {
		if secs <= 0 {
			return 0
		}
		return min(max(time.Duration(secs)*time.Second, minRetryAfterDelay), maxRetryAfterDelay)
	}
	if when, err := http.ParseTime(trimmed); err == nil {
		if delay := time.Until(when); delay > 0 {
			return min(max(delay, minRetryAfterDelay), maxRetryAfterDelay)
		}
	}
	return 0
}

// queryURLs lists where the task can be asked for. The channel key goes there,
// so a link must be on the host the request was sent to. Without a usable link
// the paths image gateways commonly serve tasks on are tried in turn.
func (task upstreamImageTask) queryURLs(c *gin.Context, sent *http.Request) (urls []string, guessed bool) {
	origin, err := url.Parse(common.GetContextKeyString(c, constant.ContextKeyUpstreamRequestOrigin))
	if err != nil || origin.Host == "" {
		return nil, false
	}
	if task.link != "" {
		// Gateways behind a TLS proxy tend to hand out http links.
		if link, err := origin.Parse(task.link); err == nil && link.Host == origin.Host {
			link.Scheme = origin.Scheme
			return []string{link.String()}, false
		}
	}
	if task.id == "" || sent == nil || sent.URL == nil {
		return nil, false
	}
	seen := make(map[string]struct{}, 8)
	add := func(candidate string) {
		if _, exists := seen[candidate]; exists {
			return
		}
		seen[candidate] = struct{}{}
		urls = append(urls, candidate)
	}
	if isLikelyOperationOrTaskName(task.id) {
		cleanID := strings.TrimPrefix(task.id, "/")
		if strings.HasPrefix(cleanID, "operations/") {
			add(origin.JoinPath("/v1beta", cleanID).String())
			add(origin.JoinPath("/v1", cleanID).String())
		} else {
			add(origin.JoinPath("/", cleanID).String())
		}
	}
	escapedID := url.PathEscape(task.id)
	if prefix, _, hasV1Beta := strings.Cut(sent.URL.Path, "/v1beta"); hasV1Beta {
		for _, path := range []string{"/v1beta/operations/", "/v1beta/tasks/", "/v1beta/images/tasks/"} {
			add(origin.JoinPath(prefix, path, escapedID).String())
		}
		for _, path := range []string{"/v1/media/tasks/", "/v1/images/tasks/", "/v1/tasks/"} {
			add(origin.JoinPath(prefix, path, escapedID).String())
		}
		return urls, true
	}
	if prefix, _, versioned := strings.Cut(sent.URL.Path, "/v1"); versioned {
		for _, path := range []string{
			"/v1/images/tasks/",
			"/v1/media/tasks/",
			"/v1/tasks/",
			"/v1/images/generations/",
			"/v1/images/edits/",
			"/v1/async/tasks/",
		} {
			add(origin.JoinPath(prefix, path, escapedID).String())
		}
		return urls, true
	}
	return nil, false
}

// answersInImageFormat reports whether the channel's successful answer is an
// OpenAI image response, a native Gemini one, or an image-capable gateway reply.
func answersInImageFormat(info *relaycommon.RelayInfo) bool {
	if info == nil {
		return false
	}
	switch info.ApiType {
	case constant.APITypeOpenAI, constant.APITypeOpenRouter, constant.APITypeXinference, constant.APITypeSiliconFlow,
		constant.APITypeVolcEngine, constant.APITypeXai, constant.APITypeAdvancedCustom, constant.APITypeSub2API,
		constant.APITypeNewAPI, constant.APITypeGemini, constant.APITypeVertexAi, constant.APITypeProviderPlugin,
		constant.APITypeAli, constant.APITypeZhipu, constant.APITypeZhipuV4,
		constant.APITypeReplicate:
		return true
	}
	return false
}

func doPollRequestWithSameOriginRedirects(client *http.Client, origin *url.URL, targetURL string, header http.Header, ctx context.Context) (*http.Response, error) {
	current := targetURL
	for range maxUpstreamPollRedirects + 1 {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, current, nil)
		if err != nil {
			return nil, err
		}
		req.Header = header.Clone()
		resp, err := client.Do(req)
		if err != nil {
			return nil, err
		}
		if resp.StatusCode != http.StatusMovedPermanently &&
			resp.StatusCode != http.StatusFound &&
			resp.StatusCode != http.StatusSeeOther &&
			resp.StatusCode != http.StatusTemporaryRedirect &&
			resp.StatusCode != http.StatusPermanentRedirect {
			return resp, nil
		}
		location := strings.TrimSpace(resp.Header.Get("Location"))
		CloseResponseBodyGracefully(resp)
		if location == "" || origin == nil {
			return nil, errors.New("upstream redirect missing location")
		}
		nextURL, parseErr := origin.Parse(location)
		if parseErr != nil || nextURL.Host != origin.Host {
			return nil, errUpstreamRedirectCrossOrigin
		}
		nextURL.Scheme = origin.Scheme
		current = nextURL.String()
	}
	return nil, errors.New("upstream exceeded redirect limit")
}

// UpstreamVideoPoller exposes the host's poll and artifact hooks, not submission.
type UpstreamVideoPoller interface {
	TaskPollingAdaptor
	ListArtifacts(*model.Task) ([]hosttypes.TaskArtifact, error)
}

// UpstreamTaskProbe selects strict delivery checks. For an image, pass the
// original HTTP response and read ImageSize on success. For a video, pass no
// response and supply the existing in-memory task and its dedicated adaptor.
// VideoArtifactKey is for BuildContentRequest, not a public or signed URL.
type UpstreamTaskProbe struct {
	VideoTask        *model.Task
	VideoAdaptor     UpstreamVideoPoller
	VideoArtifactKey string
	ImageSize        string
}

func upstreamProbeError(status int, reason string) *types.NewAPIError {
	return types.NewOpenAIError(errors.New(reason), types.ErrorCodeBadResponseStatusCode, status, types.ErrOptionWithSkipRetry())
}

// FollowUpstreamGeneration consumes a single previously submitted order without
// a gateway request, database or billing lifecycle. A successful video poll only
// resolves the artifact; use the same adaptor's BuildContentRequest and verify
// the downloaded video before recording a successful generation test.
func FollowUpstreamGeneration(ctx context.Context, info *relaycommon.RelayInfo, resp *http.Response, probe *UpstreamTaskProbe) *types.NewAPIError {
	c := &gin.Context{Request: (&http.Request{}).WithContext(ctx)}
	result, apiErr := FollowUpstreamImageTask(c, info, resp, probe)
	CloseResponseBodyGracefully(result)
	return apiErr
}

// FollowUpstreamImageTask waits for the image when the upstream answered with a
// task instead. That image is being made and will be charged, so the task is
// followed to its result rather than ordering the same image again on another
// channel. Without a probe every other answer is returned unread. A video probe
// updates its in-memory task instead of returning an image response.
func FollowUpstreamImageTask(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response, probes ...*UpstreamTaskProbe) (*http.Response, *types.NewAPIError) {
	if len(probes) == 0 {
		return followUpstreamImageTask(c, info, resp, false)
	}
	if len(probes) == 1 && probes[0] != nil {
		probes[0].ImageSize, probes[0].VideoArtifactKey = "", ""
	}
	if len(probes) != 1 || probes[0] == nil || c == nil || c.Request == nil || info == nil || info.ChannelMeta == nil ||
		info.ChannelId <= 0 || strings.TrimSpace(info.OriginModelName) == "" {
		CloseResponseBodyGracefully(resp)
		return nil, upstreamProbeError(http.StatusBadRequest, "missing generation probe target")
	}
	probe := probes[0]
	base, err := url.Parse(info.ChannelBaseUrl)
	if err != nil || base.Hostname() == "" || base.User != nil || (base.Scheme != "https" && base.Scheme != "http") {
		CloseResponseBodyGracefully(resp)
		return nil, upstreamProbeError(http.StatusBadRequest, "invalid generation probe origin")
	}
	if probe.VideoTask != nil || probe.VideoAdaptor != nil {
		if resp != nil || probe.VideoTask == nil || probe.VideoAdaptor == nil || probe.VideoTask.ChannelId != info.ChannelId ||
			probe.VideoTask.Properties.OriginModelName != info.OriginModelName || strings.TrimSpace(probe.VideoTask.TaskID) == "" ||
			info.TaskRelayInfo != nil && info.PublicTaskID != "" && info.PublicTaskID != probe.VideoTask.TaskID ||
			info.UpstreamModelName != "" && info.UpstreamModelName != cmp.Or(probe.VideoTask.Properties.UpstreamModelName, info.OriginModelName) ||
			probe.VideoTask.Status != "" && !isNonTerminalPollStatus(probe.VideoTask.Status) {
			CloseResponseBodyGracefully(resp)
			return nil, upstreamProbeError(http.StatusBadRequest, "invalid video probe task")
		}
		return nil, followUpstreamProbeVideo(c.Request.Context(), info, probe)
	}
	if resp == nil || resp.Body == nil || resp.Request != nil && (resp.Request.URL == nil || resp.Request.URL.Host != base.Host || resp.Request.URL.Scheme != base.Scheme) {
		CloseResponseBodyGracefully(resp)
		return nil, upstreamProbeError(http.StatusBadRequest, "invalid image probe response or origin")
	}
	common.SetContextKey(c, constant.ContextKeyUpstreamRequestOrigin, base.Scheme+"://"+base.Host)
	result, apiErr := followUpstreamImageTask(c, info, resp, true)
	if apiErr != nil {
		return nil, upstreamProbeError(apiErr.StatusCode, "upstream image probe failed")
	}
	size, verifyErr := verifyUpstreamProbeImage(c.Request.Context(), result)
	if verifyErr != nil {
		return nil, verifyErr
	}
	probe.ImageSize = size
	return result, nil
}

func verifyUpstreamProbeImage(ctx context.Context, resp *http.Response) (string, *types.NewAPIError) {
	invalid := upstreamProbeError(http.StatusBadGateway, "upstream image probe did not deliver a valid raster")
	if resp.StatusCode != http.StatusOK {
		CloseResponseBodyGracefully(resp)
		return "", invalid
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxUpstreamImageResultBytes+1))
	CloseResponseBodyGracefully(resp)
	if err != nil || len(body) > maxUpstreamImageResultBytes {
		return "", invalid
	}
	raw := body
	if !strings.HasPrefix(strings.ToLower(resp.Header.Get("Content-Type")), "image/") {
		if !ojson.ValidBytes(body) {
			return "", invalid
		}
		root := ojson.ParseBytes(body)
		images := collectTaskImages(root.Get("data"))
		if len(images) == 0 {
			images = collectTaskImages(root.Get("candidates.0.content.parts"))
		}
		if len(images) == 0 || probeResponseHasError(root) {
			return "", invalid
		}
		if images[0].B64Json != "" {
			raw, _, err = decodeBase64ImagePayload(images[0].B64Json)
			if err != nil {
				return "", invalid
			}
		} else {
			var reason string
			raw, _, reason = DownloadOpenAIImage(ctx, images[0].Url, maxLocalImageArtifactBytes)
			if reason != "" {
				return "", invalid
			}
		}
	}
	size, reason := VerifyImageRaster(raw, 16<<20)
	if reason != "" {
		return "", invalid
	}
	resp.Body = io.NopCloser(bytes.NewReader(body))
	return size, nil
}

func conflictingProbeImage(task upstreamImageTask, info *relaycommon.RelayInfo, body []byte) bool {
	root := ojson.ParseBytes(body)
	name := strings.TrimSpace(root.Get("model").Str)
	state := normalizeUpstreamTaskStatus(root.Get("status").Str)
	return task.unconfirmed || task.errorCode != "" || probeResponseHasError(root) || state == "failed" || state == "running" ||
		name != "" && name != info.OriginModelName && name != info.UpstreamModelName
}

func probeResponseHasError(root ojson.Result) bool {
	issue := root.Get("error")
	return root.Get("success").Type == ojson.False || issue.Type != ojson.Null && issue.Type != ojson.False && issue.String() != ""
}

// Keep receipt-to-remote-ID transitions in the plugin. Its success signal may
// require an authenticated content probe and need not carry any public URL.
func followUpstreamProbeVideo(parent context.Context, info *relaycommon.RelayInfo, probe *UpstreamTaskProbe) *types.NewAPIError {
	task, adaptor := probe.VideoTask, probe.VideoAdaptor
	ctx, cancel := context.WithTimeout(parent, upstreamImageWaitLimit)
	defer cancel()
	// Identity was checked against the original channel above. Standalone
	// probes supply their own connection settings: a nonzero channel ID in
	// the plugin hook would trigger a second lookup in the gateway database.
	direct, channel := *info, *info.ChannelMeta
	channel.ChannelId = 0
	direct.ChannelMeta = &channel
	adaptor.Init(&direct)
	for delay := time.Duration(0); ; {
		if delay > 0 {
			timer := time.NewTimer(delay)
			select {
			case <-ctx.Done():
				timer.Stop()
			case <-timer.C:
			}
		}
		if ctx.Err() != nil {
			return upstreamProbeError(http.StatusGatewayTimeout, "video probe stopped before delivery")
		}
		resp, err := adaptor.FetchTask(info.ChannelBaseUrl, info.ApiKey, task, info.ChannelSetting.Proxy)
		if err != nil || resp == nil || resp.Body == nil {
			CloseResponseBodyGracefully(resp)
			return upstreamProbeError(http.StatusBadGateway, "could not query existing video task")
		}
		delay = cmp.Or(parseRetryAfterHeader(resp.Header.Get("Retry-After")), UpstreamImagePollInterval)
		if resp.StatusCode == http.StatusAccepted || resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500 {
			CloseResponseBodyGracefully(resp)
			continue
		}
		if resp.StatusCode != http.StatusOK {
			CloseResponseBodyGracefully(resp)
			return upstreamProbeError(http.StatusBadGateway, "upstream rejected video task query")
		}
		body, err := io.ReadAll(io.LimitReader(resp.Body, maxUpstreamImageResultBytes+1))
		CloseResponseBodyGracefully(resp)
		if err != nil || len(body) > maxUpstreamImageResultBytes || !ojson.ValidBytes(body) {
			return upstreamProbeError(http.StatusBadGateway, "invalid video task response")
		}
		result, err := adaptor.ParseTaskResult(task, resp, body)
		if err != nil || result == nil || result.TaskID != "" && result.TaskID != task.GetUpstreamTaskID() {
			return upstreamProbeError(http.StatusBadGateway, "unrecognized video task result")
		}
		if ctx.Err() != nil {
			return upstreamProbeError(http.StatusGatewayTimeout, "video probe stopped before delivery")
		}
		status := model.TaskStatus(result.Status)
		if status == model.TaskStatusFailure {
			task.Status = status
			return upstreamProbeError(http.StatusBadGateway, "upstream video task failed")
		}
		if !isNonTerminalPollStatus(status) && status != model.TaskStatusSuccess {
			return upstreamProbeError(http.StatusBadGateway, "unknown video task state")
		}
		next := *task
		next.Status, next.Progress = status, result.Progress
		if len(result.PluginState) != 0 {
			next.PrivateData.PluginState = result.PluginState
		}
		if status == model.TaskStatusSuccess {
			if result.Code != 0 || result.Reason != "" || probeResponseHasError(ojson.ParseBytes(body)) {
				return upstreamProbeError(http.StatusBadGateway, "conflicting video task result")
			}
			artifacts, err := adaptor.ListArtifacts(&next)
			if err == nil {
				for _, artifact := range artifacts {
					if artifact.Type == "video" && artifact.Key != "" {
						*task = next
						probe.VideoArtifactKey = artifact.Key
						return nil
					}
				}
			}
			return upstreamProbeError(http.StatusBadGateway, "no video artifact was delivered")
		}
		*task = next
	}
}

func followUpstreamImageTask(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response, probe bool) (result *http.Response, apiErr *types.NewAPIError) {
	if resp == nil {
		return nil, nil
	}
	accepted := resp.StatusCode == http.StatusAccepted
	hasHeaderTask := extractTaskLinkFromHeader(resp.Header) != "" || extractTaskIDFromHeader(resp.Header) != ""
	if !accepted && (resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusCreated ||
		!probe && !hasHeaderTask && (!answersInImageFormat(info) || !strings.Contains(strings.ToLower(resp.Header.Get("Content-Type")), "json"))) {
		return resp, nil
	}
	failedNoRetry := func(statusCode int, reason string) *types.NewAPIError {
		return types.NewOpenAIError(errors.New(reason), types.ErrorCodeBadResponseStatusCode, statusCode, types.ErrOptionWithSkipRetry())
	}
	// An initial JSON response may already carry a full-size result or a
	// preview. Inspect it under the same limit as the corresponding poll.
	body, readErr := io.ReadAll(io.LimitReader(resp.Body, maxUpstreamImageResultBytes+1))
	if readErr != nil && !hasHeaderTask {
		CloseResponseBodyGracefully(resp)
		return nil, failedNoRetry(http.StatusBadGateway, "upstream image receipt was interrupted")
	}
	outputFormat := resolveUpstreamTaskOutputFormat(info)
	native := outputFormat == upstreamTaskOutputGeminiNative
	if probe && !native {
		// A standalone probe may have no inbound relay mode or API type.
		outputFormat = upstreamTaskOutputOpenAIImage
	}
	// Never parse a partial receipt, even if the bytes happen to form valid
	// JSON. Header targets still go through the original same-origin checks.
	task := upstreamImageTask{unconfirmed: readErr != nil}
	if readErr == nil && len(body) <= maxUpstreamImageResultBytes {
		task = readUpstreamImageTask(body, outputFormat)
		if probe && accepted {
			// HTTP 202 can contain a preview, never proof of delivery.
			task.result = nil
		}
		if probe && task.result != nil && conflictingProbeImage(task, info, body) {
			CloseResponseBodyGracefully(resp)
			return nil, failedNoRetry(http.StatusBadGateway, "conflicting image probe result")
		}
	}
	if readErr == nil && accepted && task.id == "" && task.result == nil && len(body) <= maxUpstreamImageResultBytes {
		if id := ojson.GetBytes(body, "id"); id.Type == ojson.String || id.Type == ojson.Number {
			task.id = strings.TrimSpace(id.String())
		}
	}
	if readErr != nil || accepted || resp.StatusCode == http.StatusCreated || task.status == "running" || extractTaskIDFromHeader(resp.Header) != "" || resp.Header.Get("Operation-Location") != "" {
		task.link = cmp.Or(task.link, extractTaskLinkFromHeader(resp.Header))
		task.id = cmp.Or(task.id, extractTaskIDFromHeader(resp.Header))
	}
	if task.unsafeToRetry || task.unconfirmed {
		RequestPolicy(c).BlockImageRetry()
	}
	if task.result != nil {
		CloseResponseBodyGracefully(resp)
		resp.Body = io.NopCloser(bytes.NewReader(task.result))
		if !bytes.Equal(task.result, body) {
			resp.Header.Del("Content-Length")
			resp.ContentLength = int64(len(task.result))
		}
		resp.StatusCode = http.StatusOK
		return resp, nil
	}
	if !accepted && task.id == "" && task.link == "" && !task.unsafeToRetry && !task.unconfirmed && task.status != "running" {
		if task.status == "failed" {
			CloseResponseBodyGracefully(resp)
			return nil, task.failure(false)
		}
		resp.Body = struct {
			io.Reader
			io.Closer
		}{io.MultiReader(bytes.NewReader(body), resp.Body), resp.Body}
		return resp, nil
	}
	defer CloseResponseBodyGracefully(resp)
	// A success that comes with no image is that of placing the order.
	if task.status == "finished" && task.result == nil {
		task.status = "running"
	}
	// An accepted order can include a warning in the error envelope.
	// Never resubmit it on that alone; wait for its explicit terminal state.
	if accepted && task.status == "" || task.status == "failed" && !task.explicitFailure {
		task.status = "running"
	}

	everUnsafeToRetry := task.unsafeToRetry || task.unconfirmed
	// Keep the provider's identifier separate from the fallback display URL.
	// Only an actual identifier can be compared with later poll results.
	expectedID := task.id
	upstreamTaskID := imageTaskLogID(cmp.Or(expectedID, task.link))
	common.SetContextKey(c, constant.ContextKeyUpstreamAsync, true)
	common.SetContextKey(c, constant.ContextKeyUpstreamImageTaskId, upstreamTaskID)
	progress := cmp.Or(task.progress, "30%")
	updateUpstreamImageTaskState(c, info, upstreamTaskID, progress)

	origin, _ := url.Parse(common.GetContextKeyString(c, constant.ContextKeyUpstreamRequestOrigin))
	targets, guessed := task.queryURLs(c, resp.Request)
	var proxy string
	var channelSetting dto.ChannelSettings
	var apiKey string
	var channelID int
	if info != nil && info.ChannelMeta != nil {
		proxy = info.ChannelSetting.Proxy
		channelSetting = info.ChannelSetting
		apiKey = info.ApiKey
		channelID = info.ChannelId
	}
	shared, err := GetHttpClientWithProxySettings(proxy, channelSetting)
	if err != nil {
		return nil, types.NewError(err, types.ErrorCodeDoRequestFailed, types.ErrOptionWithSkipRetry())
	}
	client := *shared
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	header := make(http.Header)
	if resp.Request != nil && resp.Request.Header != nil {
		header = resp.Request.Header.Clone()
		header.Del("Content-Type")
		header.Del("Accept-Encoding")
		header.Del("Content-Length")
	}
	if header.Get("Authorization") == "" && !native && apiKey != "" {
		header.Set("Authorization", "Bearer "+apiKey)
	}
	header.Set("Accept", "application/json, image/*")

	parent := context.Background()
	if c != nil && c.Request != nil {
		parent = c.Request.Context()
	}
	if common.GetContextKeyBool(c, constant.ContextKeyUpstreamDetached) && (info == nil || !info.IsChannelTest) {
		parent = context.WithoutCancel(parent)
	}
	ctx, cancel := context.WithTimeout(parent, upstreamImageWaitLimit)
	defer cancel()

	initialRetryAfter := parseRetryAfterHeader(resp.Header.Get("Retry-After"))
	pollCount := 0
	policy := RequestPolicy(c)
	record := func(action, reason string, status int, detail upstreamImageTask) {
		policy.AddEvent(PolicyEvent{
			ChannelID: channelID, Status: status, UpstreamTaskID: upstreamTaskID, Poll: pollCount, Progress: progress,
			ErrorCode: detail.errorCode, ErrorType: detail.errorType, ErrorDetail: imageErrorDetail(detail.reason, common.UpstreamAddresses(c)...),
			Decision: PolicyDecision{Action: action, Reason: reason, Source: "upstream"},
		})
	}
	record("image_task", "accepted", resp.StatusCode, upstreamImageTask{})
	// Keep the HTTP status that carried the provider's final state separate
	// from the gateway status used by the retry decision and client response.
	terminalHTTP := 0
	if task.explicitFailure {
		terminalHTTP = resp.StatusCode
	}
	defer func() {
		if apiErr != nil {
			record("image_task", "failed", cmp.Or(terminalHTTP, apiErr.StatusCode), upstreamImageTask{errorCode: string(apiErr.GetErrorCode()), errorType: apiErr.ToOpenAIError().Type, reason: apiErr.Error()})
		} else {
			progress = "100%"
			record("image_task", "completed", cmp.Or(terminalHTTP, http.StatusOK), upstreamImageTask{})
		}
	}()
	// Collapse repeated failures of the same kind while the accepted job is
	// unavailable. A recovered poll starts a new incident.
	lastIssue := ""
	pollIssue := func(reason string, status int, detail upstreamImageTask) {
		key := reason + ":" + strconv.Itoa(status) + ":" + detail.errorCode
		if lastIssue == key {
			return
		}
		lastIssue = key
		record("poll_retry", reason, status, detail)
		logger.LogWarn(c, common.LogText("image poll retry: channel=%d poll=%d status=%d reason=%s code=%s type=%s", channelID, pollCount, status, reason, detail.errorCode, detail.errorType))
	}
	nextPollDelay := func(retryAfter time.Duration) time.Duration {
		base := UpstreamImagePollInterval
		if base >= time.Second {
			if retryAfter > 0 {
				return retryAfter
			}
			switch pollCount {
			case 0:
				return min(2*time.Second, base)
			case 1:
				return min(3*time.Second, base)
			default:
				return base
			}
		}
		return base
	}

	pendingRetryAfter := initialRetryAfter
	for announced := false; ; {
		switch {
		case task.result != nil:
			return &http.Response{
				StatusCode: http.StatusOK,
				Header:     http.Header{"Content-Type": {"application/json"}},
				Body:       io.NopCloser(bytes.NewReader(task.result)),
				Request:    resp.Request,
			}, nil
		case task.status == "failed":
			return nil, task.failure(everUnsafeToRetry)
		case task.status == "finished":
			return nil, failedNoRetry(http.StatusBadGateway, "upstream finished the image task without an image")
		case len(targets) == 0:
			logger.LogError(c, common.LogText("channel #%d accepted an image request without a usable status URL", channelID))
			return nil, failedNoRetry(http.StatusBadGateway, "upstream accepted the image request but returned no image")
		case !announced:
			logger.LogInfo(c, common.LogText("channel #%d is still generating the image, following its task %s", channelID, common.LocalLogPreview(common.MaskSensitiveInfo(upstreamTaskID))))
			announced = true
		}

		delay := nextPollDelay(pendingRetryAfter)
		pendingRetryAfter = 0
		timer := time.NewTimer(delay)
		select {
		case <-ctx.Done():
			timer.Stop()
			if errors.Is(ctx.Err(), context.Canceled) {
				return nil, types.NewErrorWithStatusCode(ctx.Err(), types.ErrorCodeClientDisconnected, 499, types.ErrOptionWithSkipRetry())
			}
			return nil, failedNoRetry(http.StatusGatewayTimeout, "upstream did not finish the accepted image in time")
		case <-timer.C:
		}
		pollCount++

		answer, err := doPollRequestWithSameOriginRedirects(&client, origin, targets[0], header, ctx)
		if err != nil {
			if errors.Is(err, errUpstreamRedirectCrossOrigin) {
				if len(targets) == 1 || !guessed {
					return nil, failedNoRetry(http.StatusBadGateway, err.Error())
				}
				targets = targets[1:]
			}
			if ctx.Err() == nil {
				pollIssue("transport_error", 0, upstreamImageTask{})
			}
			continue
		}
		polled, readErr := io.ReadAll(io.LimitReader(answer.Body, maxUpstreamImageResultBytes+1))
		pollCT := strings.ToLower(answer.Header.Get("Content-Type"))
		pendingRetryAfter = parseRetryAfterHeader(answer.Header.Get("Retry-After"))
		CloseResponseBodyGracefully(answer)
		if readErr != nil {
			pollIssue("read_error", answer.StatusCode, upstreamImageTask{})
			continue
		}
		if len(polled) > maxUpstreamImageResultBytes {
			return nil, failedNoRetry(http.StatusBadGateway, "upstream image task result exceeds size limit")
		}
		if answer.StatusCode == http.StatusOK && strings.HasPrefix(pollCT, "image/") {
			if formatted := formatBinaryPollImage(polled, pollCT, outputFormat); formatted != nil {
				return &http.Response{
					StatusCode: http.StatusOK,
					Header:     http.Header{"Content-Type": {"application/json"}},
					Body:       io.NopCloser(bytes.NewReader(formatted)),
					Request:    resp.Request,
				}, nil
			}
		}
		if answer.StatusCode == http.StatusAccepted && (probe || len(bytes.TrimSpace(polled)) == 0) {
			targets = targets[:1]
			guessed = false
			continue
		}
		next := readUpstreamImageTask(polled, outputFormat)
		if next.id == "" && (next.status != "" || probe && next.result != nil) {
			// A plain id on the task envelope is not a per-image output id.
			if id := ojson.GetBytesNoCopy(polled, "id"); id.Type == ojson.String || id.Type == ojson.Number {
				next.id = strings.TrimSpace(id.String())
			}
		}
		if next.id != "" && expectedID != "" && next.id != expectedID {
			// Neither an image nor an error from a different job belongs here.
			pollIssue("task_id_mismatch", answer.StatusCode, upstreamImageTask{})
			continue
		}
		if probe && next.result != nil && conflictingProbeImage(next, info, polled) {
			return nil, failedNoRetry(http.StatusBadGateway, "conflicting image probe result")
		}
		if next.unsafeToRetry || next.unconfirmed {
			everUnsafeToRetry = true
			policy.BlockImageRetry()
		}
		// A failed query is not proof the paid generation failed. On a
		// non-2xx response require both a terminal state and a matching ID.
		if answer.StatusCode >= http.StatusMultipleChoices {
			if next.explicitFailure && next.id != "" && next.id == expectedID {
				terminalHTTP = answer.StatusCode
				return nil, next.failure(everUnsafeToRetry)
			}
			if answer.StatusCode == http.StatusRequestTimeout || answer.StatusCode == http.StatusTooEarly ||
				answer.StatusCode == http.StatusTooManyRequests || answer.StatusCode >= http.StatusInternalServerError {
				pollIssue("query_unavailable", answer.StatusCode, next)
				continue
			}
		}
		if answer.StatusCode < http.StatusMultipleChoices && next.status == "failed" && !next.explicitFailure {
			pollIssue("query_unavailable", answer.StatusCode, next)
			continue
		}
		if answer.StatusCode == http.StatusAccepted && next.status == "" && next.result == nil {
			targets = targets[:1]
			guessed = false
			continue
		}
		if answer.StatusCode >= http.StatusMultipleChoices || (guessed && next.status == "" && next.result == nil) {
			if len(targets) == 1 {
				terminalHTTP = answer.StatusCode
				const reason = "upstream image task could not be queried"
				if guessed {
					return nil, failedNoRetry(http.StatusBadGateway, reason)
				}
				return nil, types.WithOpenAIError(types.OpenAIError{
					Message: cmp.Or(imageErrorDetail(next.reason, common.UpstreamAddresses(c)...), reason),
					Code:    cmp.Or(next.errorCode, string(types.ErrorCodeBadResponseStatusCode)),
					Type:    cmp.Or(next.errorType, "upstream_error"),
				}, http.StatusBadGateway, types.ErrOptionWithSkipRetry())
			}
			targets = targets[1:]
			continue
		}
		if next.status == "" && next.result == nil {
			pollIssue("unrecognized_response", answer.StatusCode, next)
			continue
		}
		if lastIssue != "" {
			record("image_task", "query_recovered", answer.StatusCode, upstreamImageTask{})
			lastIssue = ""
		}
		if next.progress != "" && next.progress != progress || next.id != "" && expectedID == "" {
			progress = cmp.Or(next.progress, progress)
			if expectedID == "" && next.id != "" {
				expectedID = next.id
				upstreamTaskID = imageTaskLogID(expectedID)
			}
			common.SetContextKey(c, constant.ContextKeyUpstreamImageTaskId, upstreamTaskID)
			updateUpstreamImageTaskState(c, info, upstreamTaskID, progress)
			record("image_task", "progress", answer.StatusCode, upstreamImageTask{})
		}
		if next.explicitFailure || next.result != nil || next.status == "finished" {
			terminalHTTP = answer.StatusCode
		}
		targets, guessed, task = targets[:1], false, next
	}
}
