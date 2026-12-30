package service

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/MoeForge/moego/regexp"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
)

const (
	SpeechTaskHeader  = "X-MagiRouter-Speech-Id"
	speechDeliveryKey = "sync_speech_delivery"
	speechRetention   = 24 * time.Hour
	speechTimeout     = 15 * time.Minute
	maxSpeechBytes    = 32 << 20
)

var speechIDPattern = regexp.MustCompile(`^tts_[0-9a-f]{32}$`)

// SpeechResult contains no prompt, credentials, upstream URL or audio data.
// A file is published only by the terminal task CAS, never by its name alone.
type SpeechResult struct {
	UpstreamStatus string `json:"upstream_status"`
	ContentType    string `json:"content_type,omitempty"`
	Size           int    `json:"bytes,omitempty"`
	ExpiresAt      int64  `json:"expires_at,omitempty"`
	BillingSettled bool   `json:"billing_settled,omitempty"`
}

type speechDelivery struct {
	SpeechResult
	Status   string
	task     *model.Task
	reserved bool
	store    bool
	upstream context.Context
	cancel   context.CancelFunc
}

func currentSpeechDelivery(c *gin.Context) *speechDelivery {
	entry, _ := c.Get(speechDeliveryKey)
	d, _ := entry.(*speechDelivery)
	return d
}

func newSpeechTask(c *gin.Context, info *relaycommon.RelayInfo, id string) *model.Task {
	return &model.Task{
		TaskID: id, Platform: constant.TaskPlatformOpenAISpeech, Action: "speech",
		UserId: info.UserId, Group: info.UsingGroup, ChannelId: c.GetInt("channel_id"),
		Status: model.TaskStatusQueued, Progress: "0%", SubmitTime: time.Now().Unix(),
		Properties: model.Properties{OriginModelName: info.OriginModelName},
		PrivateData: model.TaskPrivateData{
			TokenId: info.TokenId, NodeName: common.NodeName, Execution: TaskExecutionSnapshotFromContext(c),
		},
	}
}

// BeginSpeechDelivery claims an optional client-known handle before charging.
// A duplicate never reaches a provider, even if its first response was lost.
func BeginSpeechDelivery(c *gin.Context, info *relaycommon.RelayInfo) *types.NewAPIError {
	ids := c.Request.Header.Values(SpeechTaskHeader)
	c.Request.Header.Del(SpeechTaskHeader)
	delete(info.RequestHeaders, http.CanonicalHeaderKey(SpeechTaskHeader))
	req, _ := info.Request.(*dto.AudioRequest)
	store := true
	if req != nil {
		if value, set := req.Extra["store"]; set {
			store = bytes.Equal(bytes.TrimSpace(value), []byte("true"))
		}
	}
	if len(ids) > 0 && (len(ids) != 1 || !speechIDPattern.MatchString(ids[0]) || info.IsStream || !store) {
		return types.NewErrorWithStatusCode(errors.New("invalid speech recovery request"), types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
	}
	if info.IsStream {
		return nil
	}
	d := &speechDelivery{Status: "pending", store: store, SpeechResult: SpeechResult{UpstreamStatus: "not_sent"}}
	c.Set(speechDeliveryKey, d)
	if len(ids) == 0 {
		return nil
	}
	if info.UserId <= 0 || info.TokenId <= 0 || model.DB == nil {
		return types.NewErrorWithStatusCode(errors.New("speech recovery unavailable"), types.ErrorCodeInvalidRequest, http.StatusForbidden, types.ErrOptionWithSkipRetry())
	}
	task := newSpeechTask(c, info, ids[0])
	if err := model.ClaimSpeechTask(c.Request.Context(), task); err != nil {
		if errors.Is(err, model.ErrSpeechTaskConflict) {
			return types.NewErrorWithStatusCode(err, types.ErrorCodeInvalidRequest, http.StatusConflict, types.ErrOptionWithSkipRetry())
		}
		return types.NewErrorWithStatusCode(errors.New("failed to register speech task"), types.ErrorCodeUpdateDataError, http.StatusServiceUnavailable, types.ErrOptionWithSkipRetry())
	}
	d.task = task
	info.ForcePreConsume = true
	c.Header(SpeechTaskHeader, task.TaskID)
	c.Writer.Header().Add("Access-Control-Expose-Headers", SpeechTaskHeader)
	return nil
}

// PrepareSpeechSubmission transfers the reservation to a timeout-visible row
// just before the only outbound attempt. A queued task has no reserved quota.
func PrepareSpeechSubmission(c *gin.Context, info *relaycommon.RelayInfo) *types.NewAPIError {
	d := currentSpeechDelivery(c)
	if d == nil {
		return nil
	}
	if d.UpstreamStatus != "not_sent" {
		return types.NewErrorWithStatusCode(errors.New("speech submission already attempted"), types.ErrorCodeBadResponse, http.StatusBadGateway, types.ErrOptionWithSkipRetry())
	}
	if d.task != nil {
		quota, err := model.GetUserMediaTrafficQuota(info.UserId, time.Now())
		if err != nil {
			return types.NewErrorWithStatusCode(errors.New("failed to check speech storage"), types.ErrorCodeQueryDataError, http.StatusServiceUnavailable, types.ErrOptionWithSkipRetry())
		}
		if quota.StorageUsedBytes >= quota.StorageLimitBytes || quota.RemainingBytes <= 0 {
			return types.NewErrorWithStatusCode(errors.New("speech recovery quota exhausted"), types.ErrorCodeInvalidRequest, http.StatusTooManyRequests, types.ErrOptionWithSkipRetry())
		}
		row := *d.task
		row.Status, row.Progress, row.StartTime = model.TaskStatusInProgress, "10%", time.Now().Unix()
		row.ChannelId, row.Group = info.ChannelId, info.UsingGroup
		row.Quota = info.FinalPreConsumedQuota
		row.PrivateData.BillingSource, row.PrivateData.SubscriptionId = info.BillingSource, info.SubscriptionId
		if won, err := row.UpdateWithStatus(model.TaskStatusQueued); err != nil || !won {
			return types.NewErrorWithStatusCode(errors.New("failed to reserve speech task"), types.ErrorCodeUpdateDataError, http.StatusServiceUnavailable, types.ErrOptionWithSkipRetry())
		}
		d.task, d.reserved = &row, true
	}
	d.UpstreamStatus = "unknown"
	parent := c.Request.Context()
	if d.store {
		parent = context.WithoutCancel(parent)
	}
	d.upstream, d.cancel = context.WithTimeout(parent, speechTimeout)
	return nil
}

// SpeechUpstreamContext never detaches a request which opted out of storage.
// A detached generation has a server deadline even without RELAY_TIMEOUT.
func SpeechUpstreamContext(c *gin.Context) context.Context {
	if d := currentSpeechDelivery(c); d != nil && d.upstream != nil {
		common.SetContextKey(c, constant.ContextKeyUpstreamDetached, d.store)
		return d.upstream
	}
	return nil
}

// SpeechAttemptFailed distinguishes a supplier rejection from a transport
// interruption where a billable generation cannot be ruled out.
func SpeechAttemptFailed(c *gin.Context, apiErr *types.NewAPIError, responded bool) {
	d := currentSpeechDelivery(c)
	if d == nil {
		return
	}
	d.cancel()
	d.Status = "failed"
	if d.UpstreamStatus == "unknown" && responded && apiErr.StatusCode >= 400 && apiErr.StatusCode < 500 && apiErr.StatusCode != http.StatusRequestTimeout {
		d.UpstreamStatus = "failed"
	}
}

// FailSpeechDelivery returns whether the request still owns the refund. A
// timed-out IN_PROGRESS row is refunded exclusively by the task sweeper.
func FailSpeechDelivery(c *gin.Context) bool {
	d := currentSpeechDelivery(c)
	if d == nil || d.task == nil {
		return true
	}
	row := *d.task
	row.Status, row.Progress, row.FinishTime = model.TaskStatusFailure, "100%", time.Now().Unix()
	row.Quota = 0
	row.SetData(SpeechResult{UpstreamStatus: d.UpstreamStatus})
	won, err := row.UpdateWithStatus(d.task.Status)
	if err != nil {
		common.SysError(common.LogText("failed to finalize speech task %s", row.TaskID))
	}
	return won || !d.reserved
}

// CompleteSpeechBilling only mirrors the existing settlement. It never debits
// the token, wallet, subscription or supplier a second time.
func CompleteSpeechBilling(c *gin.Context) {
	d := currentSpeechDelivery(c)
	if d == nil {
		return
	}
	d.cancel()
	if d.task == nil || d.task.Status != model.TaskStatusSuccess || !d.BillingSettled {
		return
	}
	log, _ := common.GetContextKeyType[*model.RecordConsumeLogParams](c, constant.ContextKeyConsumeLog)
	if log != nil && log.Quota >= 0 {
		d.task.Quota = log.Quota
		d.task.SetData(d.SpeechResult)
		if err := d.task.RecordSpeechSettlement(); err != nil {
			common.SysError(common.LogText("failed to update settled speech quota for task %s", d.task.TaskID))
		}
	}
}

// ReadSpeechResponse bounds both raw audio and hex/base64 provider envelopes.
func ReadSpeechResponse(resp *http.Response, encoded bool) ([]byte, *types.NewAPIError) {
	defer CloseResponseBodyGracefully(resp)
	limit := maxSpeechBytes
	if encoded {
		limit = 2*limit + (1 << 20)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, int64(limit)+1))
	if err != nil || len(body) == 0 || len(body) > limit {
		return nil, types.NewErrorWithStatusCode(errors.New("incomplete or oversized speech response"), types.ErrorCodeReadResponseBodyFailed, http.StatusBadGateway, types.ErrOptionWithSkipRetry())
	}
	return body, nil
}

// A provider can return an HTTP 200 JSON/HTML failure, even under an audio
// content type. Raw PCM has no magic; all other accepted containers must.
func speechMime(body []byte, contentType string, info *relaycommon.RelayInfo) string {
	if len(body) < 2 || len(body) > maxSpeechBytes {
		return ""
	}
	kind, _, _ := strings.Cut(strings.ToLower(contentType), ";")
	kind = strings.TrimSpace(kind)
	if kind != "" && kind != "application/octet-stream" && kind != "application/ogg" && !strings.HasPrefix(kind, "audio/") {
		return ""
	}
	req, _ := info.Request.(*dto.AudioRequest)
	if kind == "audio/pcm" || kind == "audio/l16" || req != nil && req.ResponseFormat == "pcm" && (kind == "application/octet-stream" || kind == "") {
		trimmed := bytes.TrimSpace(body)
		if len(body)%2 == 0 && (len(trimmed) == 0 || !strings.ContainsRune("{[<", rune(trimmed[0]))) {
			return "audio/pcm"
		}
		return ""
	}
	// Never accept a bare signature or a header with no audio payload.
	if len(body) < 16 {
		return ""
	}
	switch {
	case len(body) > 44 && string(body[:4]) == "RIFF" && string(body[8:12]) == "WAVE":
		return "audio/wav"
	case bytes.HasPrefix(body, []byte("OggS")):
		return "audio/ogg"
	case bytes.HasPrefix(body, []byte("fLaC")):
		return "audio/flac"
	case string(body[4:8]) == "ftyp":
		return "audio/mp4"
	case bytes.HasPrefix(body, []byte{0x1a, 0x45, 0xdf, 0xa3}):
		return "audio/webm"
	case bytes.HasPrefix(body, []byte("ID3")) || body[0] == 0xff && body[1]&0xe0 == 0xe0:
		if kind == "audio/aac" || body[0] == 0xff && body[1]&0xf6 == 0xf0 {
			return "audio/aac"
		}
		return "audio/mpeg"
	}
	return ""
}

// DeliverSpeech publishes the original bytes before settling. Explicit handles
// survive even an unobservable proxy timeout; legacy clients retain only when
// a disconnect is actually observed. A write is not an end-user receipt.
func DeliverSpeech(c *gin.Context, info *relaycommon.RelayInfo, usage *dto.Usage, raw []byte, contentType string) *types.NewAPIError {
	mime := speechMime(raw, contentType, info)
	if mime == "" {
		return types.NewErrorWithStatusCode(errors.New("invalid speech response"), types.ErrorCodeBadResponseBody, http.StatusBadGateway, types.ErrOptionWithSkipRetry())
	}
	d := currentSpeechDelivery(c)
	if d == nil {
		writeSpeech(c, raw, mime)
		return nil
	}
	d.UpstreamStatus = "completed"
	requested := d.task != nil
	if !requested {
		writeSpeech(c, raw, mime)
		if _, gone := GetClientDisconnectInfo(c); !gone {
			d.Status = "gateway_written"
			return nil
		}
	}
	if !d.retain(c, info, raw, mime) {
		d.Status = "failed"
		recordUndeliveredSpeechCost(c, info, usage)
		return types.NewErrorWithStatusCode(errors.New("completed speech could not be delivered or saved"), types.ErrorCodeUpdateDataError, http.StatusServiceUnavailable, types.ErrOptionWithSkipRetry())
	}
	if requested {
		writeSpeech(c, raw, mime)
	}
	d.Status = "gateway_written"
	if _, gone := GetClientDisconnectInfo(c); gone {
		d.Status = "recoverable"
		common.SetContextKey(c, constant.ContextKeyRecoveredTaskId, d.task.TaskID)
	}
	return nil
}

// A confirmed supplier result without a deliverable does not generate a user
// consume log. Account for the purchase separately, without a second order.
func recordUndeliveredSpeechCost(c *gin.Context, info *relaycommon.RelayInfo, usage *dto.Usage) {
	other := model.NewLogOther()
	AppendProcurementUsage(other, info, usage, common.GetContextKeyBool(c, constant.ContextKeyLocalCountTokens))
	model.RecordUpstreamManualCostForEvent(model.UpstreamCostEvent{
		ChannelID: info.ChannelId, ModelName: info.GetBillingModelName(), UseGroup: info.UsingGroup,
		PromptTokens: usage.PromptTokens, CompletionTokens: usage.CompletionTokens, OtherJSON: other.JSONString(),
	})
}

func writeSpeech(c *gin.Context, raw []byte, mime string) {
	c.Header("Content-Type", mime)
	c.Header("Cache-Control", "private, no-store")
	c.Header("X-Content-Type-Options", "nosniff")
	IOCopyBytesGracefully(c, nil, raw)
}

// Reuse the local media quota, backup exclusion and expiry sweep. The private
// task primary key prevents two customers choosing the same ID from colliding.
func speechFile(task *model.Task, expires int64) string {
	return fmt.Sprintf("sync.%d.speech-%d-%s.audio", expires, task.ID, task.TaskID)
}

func (d *speechDelivery) retain(c *gin.Context, info *relaycommon.RelayInfo, raw []byte, mime string) bool {
	if !d.store || info.UserId <= 0 || info.TokenId <= 0 || model.DB == nil {
		return false
	}
	if d.task == nil {
		row := newSpeechTask(c, info, "tts_"+common.GetUUID())
		row.Status, row.StartTime = model.TaskStatusInProgress, row.SubmitTime
		if err := row.Insert(); err != nil {
			return false
		}
		d.task = row
	}
	now := time.Now()
	expires := now.Add(speechRetention).Unix()
	name := speechFile(d.task, expires)
	dir := ResolveImageArtifactDir()
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return false
	}
	file, err := os.OpenFile(filepath.Join(dir, name), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return false
	}
	if _, err = file.Write(raw); err == nil {
		err = file.Sync()
	}
	closeErr := file.Close()
	if err != nil || closeErr != nil {
		RemoveLocalImageArtifact(name)
		return false
	}
	object := model.MediaRelayObject{FileName: name, ContentType: mime, SizeBytes: int64(len(raw)), ExpiresAt: expires}
	if err := model.RegisterLocalMediaStorage(info.UserId, []model.MediaRelayObject{object}, now); err != nil {
		RemoveLocalImageArtifact(name)
		return false
	}
	row := *d.task
	result := SpeechResult{UpstreamStatus: "completed", ContentType: mime, Size: len(raw), ExpiresAt: expires}
	row.SetData(result)
	row.Status, row.Progress, row.FinishTime = model.TaskStatusSuccess, "100%", now.Unix()
	if won, err := row.UpdateWithStatus(model.TaskStatusInProgress); err != nil || !won {
		RemoveLocalImageArtifact(name)
		if releaseErr := model.ReleaseLocalMediaStorage(info.UserId, name, now); releaseErr != nil {
			common.SysError(common.LogText("failed to release speech storage for task %s", row.TaskID))
		}
		return false
	}
	d.task, d.SpeechResult = &row, result
	return true
}

// SpeechTaskResult reads metadata only. Never serve a task through a different
// platform, a case-insensitive ID match, or another key of the same account.
func SpeechTaskResult(ctx context.Context, userID, tokenID int, id string) (*model.Task, SpeechResult, error) {
	var result SpeechResult
	if userID <= 0 || tokenID <= 0 || !speechIDPattern.MatchString(id) {
		return nil, result, nil
	}
	row, exists, err := model.GetTaskForProtocolObservation(ctx, userID, constant.TaskPlatformOpenAISpeech, id)
	if err != nil || !exists || row.TaskID != id || row.Platform != constant.TaskPlatformOpenAISpeech || row.PrivateData.TokenId != tokenID || row.PrivateData.ResultDiscarded {
		return nil, result, err
	}
	if len(row.Data) > 0 {
		if err := common.Unmarshal(row.Data, &result); err != nil {
			return nil, result, err
		}
	}
	if row.Status == model.TaskStatusSuccess && (result.Size <= 0 || result.Size > maxSpeechBytes || result.ExpiresAt <= 0 || !strings.HasPrefix(result.ContentType, "audio/")) {
		return nil, result, errors.New("invalid speech result")
	}
	return row, result, nil
}

// OpenSpeechResult checks expiry and exact size before reserving a metered
// download. A rejected request need not read the entire audio into memory.
func OpenSpeechResult(task *model.Task, result SpeechResult) (*os.File, error) {
	if task.Status != model.TaskStatusSuccess || time.Now().Unix() >= result.ExpiresAt || !speechIDPattern.MatchString(task.TaskID) {
		return nil, os.ErrNotExist
	}
	f, err := os.OpenInRoot(ResolveImageArtifactDir(), speechFile(task, result.ExpiresAt))
	if err != nil {
		return nil, err
	}
	stat, err := f.Stat()
	if err != nil || !stat.Mode().IsRegular() || stat.Size() != int64(result.Size) {
		f.Close()
		return nil, os.ErrNotExist
	}
	return f, nil
}
