package controller

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	channelrouting "github.com/QuantumNous/new-api/pkg/channel_routing"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	"github.com/QuantumNous/new-api/relay"
	relaychannel "github.com/QuantumNous/new-api/relay/channel"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relay/requestplugin"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/bytedance/gopkg/util/gopool"
	"github.com/gin-gonic/gin"
)

const (
	asyncImageTaskTimeout        = 12 * time.Minute
	asyncImageDownloadTimeout    = 30 * time.Second
	maxAsyncImageDownloadBytes   = 32 << 20
	asyncImageShutdownCancelWait = 4 * time.Second
)

var (
	errAsyncImageServerShutdown = errors.New("server shutting down")

	asyncImageTasksMu     sync.Mutex
	asyncImageTaskCancels = make(map[string]context.CancelCauseFunc)
	asyncImageTasksWG     sync.WaitGroup
)

// ShutdownAsyncImageTasks waits for in-flight async OpenAI image workers to
// finish until ctx expires. Any tasks still running after ctx expires are
// cancelled and given a short bounded window to mark failed and trigger refunds.
func ShutdownAsyncImageTasks(ctx context.Context) error {
	if ctx == nil {
		ctx = context.Background()
	}
	done := make(chan struct{})
	go func() {
		asyncImageTasksWG.Wait()
		close(done)
	}()
	select {
	case <-done:
		return nil
	default:
	}

	asyncImageTasksMu.Lock()
	activeCount := len(asyncImageTaskCancels)
	asyncImageTasksMu.Unlock()
	if activeCount > 0 {
		common.SysLog(common.LogText("waiting for %d async image task(s) to finish...", activeCount))
	}

	select {
	case <-done:
		if activeCount > 0 {
			common.SysLog(common.LogText("all async image tasks finished"))
		}
		return nil
	case <-ctx.Done():
	}

	asyncImageTasksMu.Lock()
	cancels := make([]context.CancelCauseFunc, 0, len(asyncImageTaskCancels))
	for _, cancel := range asyncImageTaskCancels {
		cancels = append(cancels, cancel)
	}
	asyncImageTasksMu.Unlock()

	if len(cancels) > 0 {
		common.SysLog(common.LogText("cancelling %d remaining async image task(s) for shutdown...", len(cancels)))
		for _, cancel := range cancels {
			cancel(errAsyncImageServerShutdown)
		}
	}

	timer := time.NewTimer(asyncImageShutdownCancelWait)
	defer timer.Stop()
	select {
	case <-done:
		if len(cancels) == 0 {
			return nil
		}
		return ctx.Err()
	case <-timer.C:
		common.SysError(common.LogText("async image task shutdown timed out with active workers remaining"))
		return ctx.Err()
	}
}

type asyncImageRequestSnapshot struct {
	method  string
	rawURL  string
	headers http.Header
	body    []byte
	keys    map[string]any
}

// IsAsyncImageRequest reports whether the caller opted into asynchronous OpenAI
// Images execution via query (?async=true / ?async=1), header (X-Async: true),
// top-level JSON body field ("async": true), or multipart form field (async=true / 1).
func IsAsyncImageRequest(c *gin.Context) bool {
	if c == nil || c.Request == nil {
		return false
	}
	if isTruthyAsyncFlag(c.Query("async")) {
		return true
	}
	if isTruthyAsyncFlag(c.GetHeader("X-Async")) {
		return true
	}

	contentType := strings.ToLower(c.Request.Header.Get("Content-Type"))
	if strings.Contains(contentType, "multipart/form-data") {
		if mf := c.Request.MultipartForm; mf != nil {
			return isTruthyAsyncFlag(url.Values(mf.Value).Get("async"))
		}
		if !hasReadableAsyncRequestBody(c) {
			return false
		}
		form, err := common.ParseMultipartFormReusable(c)
		if err != nil || form == nil {
			return false
		}
		c.Request.MultipartForm = form
		c.Request.PostForm = url.Values(form.Value)
		return isTruthyAsyncFlag(url.Values(form.Value).Get("async"))
	}

	if !hasReadableAsyncRequestBody(c) {
		return false
	}
	storage, err := common.GetBodyStorage(c)
	if err != nil || storage == nil || storage.Size() == 0 {
		return false
	}
	if _, seekErr := storage.Seek(0, io.SeekStart); seekErr == nil {
		c.Request.Body = io.NopCloser(storage)
	}
	if storage.IsDisk() {
		fields, readErr := common.ReadBodyJSONFields(storage, "async")
		if readErr != nil || len(fields) == 0 {
			return false
		}
		return fields[0].Type == ojson.True
	}
	data, readErr := storage.Bytes()
	if readErr != nil || len(data) == 0 {
		return false
	}
	if !ojson.GetBytesNoCopy(data, "@this").IsObject() {
		return false
	}
	return ojson.GetBytesNoCopy(data, "async").Type == ojson.True
}

func hasReadableAsyncRequestBody(c *gin.Context) bool {
	if storage, ok := c.Get(common.KeyBodyStorage); ok && storage != nil {
		return true
	}
	if cached, ok := c.Get(common.KeyRequestBody); ok && cached != nil {
		return true
	}
	return c.Request.Body != nil && c.Request.Body != http.NoBody
}

func isTruthyAsyncFlag(raw string) bool {
	trimmed := strings.ToLower(strings.TrimSpace(raw))
	return trimmed == "true" || trimmed == "1"
}

func serveOpenAIImageTaskArtifact(c *gin.Context, task *model.Task, artifactKey string) {
	result, err := service.ParseOpenAIImageTaskResult(task)
	if err != nil {
		writeTaskArtifactProjectionError(c, err)
		return
	}
	if result == nil {
		writeTaskArtifactError(c, http.StatusNotFound, "artifact_not_found", "Task or artifact not found")
		return
	}
	for _, img := range result.Images {
		if img.Key != artifactKey {
			continue
		}
		if img.LocalFile != "" {
			if serveErr := service.ServeLocalImageArtifact(c, task.UserId, img.LocalFile, img.MimeType); serveErr != nil {
				if c.Writer.Written() || errors.Is(serveErr, model.ErrMediaDailyTrafficExceeded) {
					writeTaskMediaProxyError(c, serveErr)
					return
				}
				if os.IsNotExist(serveErr) {
					writeTaskArtifactError(c, http.StatusNotFound, "artifact_not_found", "Task or artifact not found")
					return
				}
				writeTaskArtifactError(c, http.StatusInternalServerError, "artifact_internal_error", "Failed to read artifact content")
			}
			return
		}
		if img.URL != "" {
			descriptor := &relaychannel.TaskContentRequest{
				URL:            img.URL,
				Method:         c.Request.Method,
				Credentialless: true,
			}
			if proxyErr := proxyTaskMedia(c, task, descriptor); proxyErr != nil {
				writeTaskMediaProxyError(c, proxyErr)
			}
			return
		}
	}
	writeTaskArtifactError(c, http.StatusNotFound, "artifact_not_found", "Task or artifact not found")
}

func stripAsyncQueryParam(rawURL string) string {
	if !strings.Contains(rawURL, "async") {
		return rawURL
	}
	parsed, err := url.Parse(rawURL)
	if err != nil {
		return rawURL
	}
	query := parsed.Query()
	if !query.Has("async") {
		return rawURL
	}
	query.Del("async")
	parsed.RawQuery = query.Encode()
	return parsed.RequestURI()
}

func snapshotAsyncImageRequest(c *gin.Context, body []byte) (asyncImageRequestSnapshot, error) {
	copiedBody := make([]byte, len(body))
	copy(copiedBody, body)
	headers := c.Request.Header.Clone()

	if strings.Contains(strings.ToLower(headers.Get("Content-Type")), "multipart/form-data") {
		mf := c.Request.MultipartForm
		if mf == nil {
			form, err := common.ParseMultipartFormReusable(c)
			if err != nil {
				return asyncImageRequestSnapshot{}, fmt.Errorf("failed to parse multipart form: %w", err)
			}
			mf = form
		}
		rebuiltBody, contentType, err := relaycommon.RebuildMultipartBodyExcludingFields(mf, "async", "stream", "partial_images")
		if err != nil {
			return asyncImageRequestSnapshot{}, err
		}
		copiedBody = rebuiltBody
		headers.Set("Content-Type", contentType)
		headers.Del("Content-Length")
	} else {
		sanitized, changed, err := relaycommon.StripTopLevelJSONFields(copiedBody, "async", "stream", "partial_images")
		if err != nil {
			return asyncImageRequestSnapshot{}, err
		}
		if changed {
			copiedBody = sanitized
			headers.Del("Content-Length")
		}
	}

	if strings.Contains(strings.ToLower(headers.Get("Accept")), "text/event-stream") {
		headers.Set("Accept", "application/json")
	}
	headers.Del("X-Async")

	copiedKeys := make(map[string]any, len(c.Keys))
	for key, value := range c.Keys {
		switch key {
		case common.KeyBodyStorage, common.KeyRequestBody, "_original_multipart_ct",
			"event_stream_headers_set", "request_policy_state",
			string(constant.ContextKeyFileSourcesToCleanup), string(constant.ContextKeyConsumeLog),
			string(constant.ContextKeyClientDisconnected), string(constant.ContextKeyClientDisconnectErr),
			string(constant.ContextKeyRecoveredTaskId), string(constant.ContextKeyAsyncImageTaskId),
			string(constant.ContextKeyImageRequestTask), string(constant.ContextKeyUpstreamImageTaskId),
			string(constant.ContextKeyUpstreamAsync), string(constant.ContextKeyErrorLogRecorded):
			continue
		}
		copiedKeys[key] = value
	}

	return asyncImageRequestSnapshot{
		method:  c.Request.Method,
		rawURL:  stripAsyncQueryParam(c.Request.URL.RequestURI()),
		headers: headers,
		body:    copiedBody,
		keys:    copiedKeys,
	}, nil
}

func newAsyncImageBackgroundContext(parent context.Context, snap asyncImageRequestSnapshot, taskID string) (*gin.Context, *httptest.ResponseRecorder) {
	recorder := httptest.NewRecorder()
	bgCtx, _ := gin.CreateTestContext(recorder)
	req := httptest.NewRequest(snap.method, snap.rawURL, bytes.NewReader(snap.body)).WithContext(parent)
	req.Header = snap.headers.Clone()
	bgCtx.Request = req
	bgCtx.Keys = make(map[string]any, len(snap.keys)+2)
	maps.Copy(bgCtx.Keys, snap.keys)
	common.SetContextKey(bgCtx, constant.ContextKeyAsyncImageTaskId, taskID)
	return bgCtx, recorder
}

// RelayAsyncImage accepts an OpenAI Images request asynchronously, reserves
// billing upfront, persists a queued task row, runs the upstream relay in the
// background, and immediately returns a task handle compatible with
// GET /v1/images/tasks/:task_id.
func RelayAsyncImage(c *gin.Context) {
	requestId := c.GetString(common.RequestIdKey)
	var (
		newAPIError *types.NewAPIError
		relayInfo   *relaycommon.RelayInfo
		handedOff   bool
	)

	defer func() {
		if newAPIError != nil {
			if !handedOff && relayInfo != nil {
				newAPIError = relay.RefundFailedRequestBilling(c, relayInfo, newAPIError)
			}
			if !handedOff && c.GetInt("id") > 0 {
				service.RecordRelayErrorLog(c, 0, newAPIError, relayInfo)
			}
			logger.LogError(c, common.LogText("async image submit error: %s", common.LocalLogPreview(newAPIError.MaskSensitiveError(common.UpstreamAddresses(c)...))))
			upstreamURLs := common.UpstreamAddresses(c)
			c.Header("Content-Type", "application/json; charset=utf-8")
			c.JSON(newAPIError.StatusCode, gin.H{
				"error": service.SanitizeClientOpenAIError(newAPIError, requestId, upstreamURLs...),
			})
		}
	}()

	ingressSteps, ingressRecord, ingressErr := requestplugin.Ingress(c, types.RelayFormatOpenAIImage)
	if ingressErr != nil {
		ingress := &relaycommon.RelayInfo{}
		ingress.SetRequestPluginIngress(ingressSteps, ingressRecord)
		service.RecordRelayErrorLog(c, 0, ingressErr, ingress)
		newAPIError = ingressErr
		return
	}

	request, err := helper.GetAndValidateRequest(c, types.RelayFormatOpenAIImage)
	if err != nil {
		if common.IsRequestBodyTooLargeError(err) || errors.Is(err, common.ErrRequestBodyTooLarge) {
			newAPIError = types.NewErrorWithStatusCode(err, types.ErrorCodeReadRequestBodyFailed, http.StatusRequestEntityTooLarge, types.ErrOptionWithSkipRetry())
		} else {
			newAPIError = types.NewError(err, types.ErrorCodeInvalidRequest, types.ErrOptionWithStatusCode(http.StatusBadRequest), types.ErrOptionWithSkipRetry())
		}
		return
	}

	imageReq, ok := request.(*dto.ImageRequest)
	if !ok {
		newAPIError = types.NewErrorWithStatusCode(errors.New("invalid image request"), types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		return
	}
	imageReq.Stream = nil
	imageReq.PartialImages = nil
	delete(imageReq.Extra, "async")

	imageCount, _, err := helper.RequestImageBatch(imageReq).Quantity(imageReq.Model, imageReq)
	if err != nil {
		newAPIError = types.NewErrorWithStatusCode(err, types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		return
	}

	relayInfo, err = relaycommon.GenRelayInfo(c, types.RelayFormatOpenAIImage, imageReq, nil)
	if err != nil {
		newAPIError = types.NewError(err, types.ErrorCodeGenRelayInfoFailed, types.ErrOptionWithSkipRetry())
		return
	}
	relayInfo.IsStream = false
	relayInfo.RequestURLPath = stripAsyncQueryParam(relayInfo.RequestURLPath)
	relayInfo.ForcePreConsume = true
	relayInfo.SetRequestPluginIngress(ingressSteps, ingressRecord)
	now := time.Now()
	service.ReconcileUserMediaUploads(c.Request.Context(), relayInfo.UserId, now)
	mediaQuota, err := model.GetUserMediaTrafficQuota(relayInfo.UserId, now)
	if err != nil {
		newAPIError = types.NewErrorWithStatusCode(errors.New("failed to load media storage quota"), types.ErrorCodeQueryDataError, http.StatusServiceUnavailable, types.ErrOptionWithSkipRetry())
		return
	}
	if mediaQuota.StorageUsedBytes >= mediaQuota.StorageLimitBytes {
		newAPIError = types.NewErrorWithStatusCode(model.ErrMediaStorageExceeded, types.ErrorCodeInvalidRequest, http.StatusTooManyRequests, types.ErrOptionWithSkipRetry())
		return
	}

	if newAPIError = relay.PrepareRequestBilling(c, relayInfo); newAPIError != nil {
		return
	}
	if newAPIError = service.PrepareImageBillingForRequest(c, relayInfo, imageCount); newAPIError != nil {
		return
	}

	bodyStorage, bodyErr := common.GetBodyStorage(c)
	if bodyErr != nil {
		if common.IsRequestBodyTooLargeError(bodyErr) || errors.Is(bodyErr, common.ErrRequestBodyTooLarge) {
			newAPIError = types.NewErrorWithStatusCode(bodyErr, types.ErrorCodeReadRequestBodyFailed, http.StatusRequestEntityTooLarge, types.ErrOptionWithSkipRetry())
		} else {
			newAPIError = types.NewErrorWithStatusCode(bodyErr, types.ErrorCodeReadRequestBodyFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		}
		return
	}
	rawBody, readErr := bodyStorage.Bytes()
	if readErr != nil {
		newAPIError = types.NewErrorWithStatusCode(readErr, types.ErrorCodeReadRequestBodyFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		return
	}

	snapshot, snapErr := snapshotAsyncImageRequest(c, rawBody)
	if snapErr != nil {
		newAPIError = types.NewErrorWithStatusCode(snapErr, types.ErrorCodeReadRequestBodyFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		return
	}

	action := constant.TaskActionImageGeneration
	if relayInfo.RelayMode == relayconstant.RelayModeImagesEdits {
		action = constant.TaskActionImageEdit
	}
	taskID := "img_" + strings.ReplaceAll(common.GetUUID(), "-", "")
	nowUnix := time.Now().Unix()

	task := &model.Task{
		TaskID:     taskID,
		Platform:   constant.TaskPlatformOpenAIImage,
		UserId:     relayInfo.UserId,
		Group:      relayInfo.UsingGroup,
		ChannelId:  c.GetInt("channel_id"),
		Quota:      relayInfo.FinalPreConsumedQuota,
		Action:     action,
		Status:     model.TaskStatusQueued,
		Progress:   "0%",
		SubmitTime: nowUnix,
		Properties: model.Properties{
			OriginModelName: relayInfo.OriginModelName,
		},
		PrivateData: model.TaskPrivateData{
			Execution:      service.TaskExecutionSnapshotFromContext(c),
			BillingSource:  relayInfo.BillingSource,
			SubscriptionId: relayInfo.SubscriptionId,
			TokenId:        relayInfo.TokenId,
			NodeName:       common.NodeName,
			BillingContext: &model.TaskBillingContext{
				ModelPrice:      relayInfo.PriceData.ModelPrice,
				GroupRatio:      relayInfo.PriceData.GroupRatioInfo.GroupRatio,
				ModelRatio:      relayInfo.PriceData.ModelRatio,
				OtherRatios:     relayInfo.PriceData.OtherRatios(),
				OriginModelName: relayInfo.OriginModelName,
				PerCallBilling:  relayInfo.PriceData.UsePrice,
				TieredSnapshot:  relayInfo.TieredBillingSnapshot,
			},
		},
	}

	if insertErr := task.InsertWithContext(c.Request.Context()); insertErr != nil {
		newAPIError = types.NewErrorWithStatusCode(errors.New("failed to persist async image task"), types.ErrorCodeUpdateDataError, http.StatusInternalServerError, types.ErrOptionWithSkipRetry())
		return
	}

	handedOff = true

	taskCtx, cancelTask := context.WithCancelCause(context.Background())
	asyncImageTasksMu.Lock()
	asyncImageTaskCancels[task.TaskID] = cancelTask
	asyncImageTasksMu.Unlock()
	asyncImageTasksWG.Add(1)
	gopool.Go(func() {
		defer func() {
			asyncImageTasksMu.Lock()
			delete(asyncImageTaskCancels, task.TaskID)
			asyncImageTasksMu.Unlock()
			cancelTask(nil)
			asyncImageTasksWG.Done()
		}()
		executeAsyncOpenAIImageTask(taskCtx, task, relayInfo, snapshot)
	})

	c.JSON(http.StatusOK, gin.H{
		"id":               task.TaskID,
		"task_id":          task.TaskID,
		"status":           "queued",
		"model":            relayInfo.OriginModelName,
		"created_at":       nowUnix,
		"poll_url":         "/v1/images/tasks/" + task.TaskID,
		"poll_interval_ms": 2000,
	})
}

func executeAsyncOpenAIImageTask(parentCtx context.Context, task *model.Task, relayInfo *relaycommon.RelayInfo, snap asyncImageRequestSnapshot) {
	if parentCtx == nil {
		parentCtx = context.Background()
	}
	ctx, cancel := context.WithTimeout(parentCtx, asyncImageTaskTimeout)
	defer cancel()

	bgCtx, recorder := newAsyncImageBackgroundContext(ctx, snap, task.TaskID)
	defer common.CleanupBodyStorage(bgCtx)

	task.Status = model.TaskStatusInProgress
	task.Progress = "10%"
	task.StartTime = time.Now().Unix()
	if updated, err := task.UpdateWithStatus(model.TaskStatusQueued); err != nil || !updated {
		logger.LogError(bgCtx, common.LogText("failed to persist image task %s status %s: updated=%t err=%v", task.TaskID, task.Status, updated, err))
		return
	}

	var attemptErr *types.NewAPIError
	defer func() {
		if recovered := recover(); recovered != nil {
			attemptErr = types.NewError(fmt.Errorf("async image relay panic: %v", recovered), types.ErrorCodeBadResponse, types.ErrOptionWithSkipRetry())
			failAsyncOpenAIImageTask(bgCtx, task, relayInfo, attemptErr)
		}
	}()

	retryParam := &service.RetryParam{
		Ctx:         bgCtx,
		TokenGroup:  relayInfo.TokenGroup,
		ModelName:   relayInfo.OriginModelName,
		RequestPath: bgCtx.Request.URL.Path,
		Retry:       common.GetPointer(0),
	}
	relayInfo.RetryIndex = 0
	relayInfo.LastError = nil

	lastChannelID := 0
	var rateLimitBackoff rateLimitRetryBackoff
	for ; retryParam.GetRetry() <= common.RetryTimes; retryParam.IncreaseRetry() {
		if bgCtx.Request != nil {
			if reqErr := bgCtx.Request.Context().Err(); reqErr != nil {
				if errors.Is(context.Cause(bgCtx.Request.Context()), errAsyncImageServerShutdown) {
					attemptErr = types.NewErrorWithStatusCode(errAsyncImageServerShutdown, types.ErrorCodeBadResponse, http.StatusServiceUnavailable, types.ErrOptionWithSkipRetry())
					break
				}
				attemptErr = requestContextDoneAPIError(reqErr)
				recordRequestContextStopPolicy(bgCtx, lastChannelID, reqErr, attemptErr)
				break
			}
		}
		recorder.Body.Reset()
		recorder.Code = http.StatusOK
		for headerKey := range recorder.Header() {
			delete(recorder.Header(), headerKey)
		}
		isRetryAttempt := retryParam.GetRetry() > 0 || len(bgCtx.GetStringSlice("use_channel")) > 0
		if isRetryAttempt {
			relayInfo.ResetAttemptTiming()
		}
		relayInfo.RetryIndex = retryParam.GetRetry()

		channel, channelErr := getChannel(bgCtx, relayInfo, retryParam)
		if channelErr != nil {
			if attemptErr == nil || (attemptErr.StatusCode != http.StatusBadRequest && attemptErr.StatusCode != http.StatusGatewayTimeout && attemptErr.StatusCode != 524) {
				attemptErr = channelErr
			}
			break
		}
		channelKey := common.GetContextKeyString(bgCtx, constant.ContextKeyChannelKey)
		if isRetryAttempt {
			if service.RepeatsChannelRejection(bgCtx, channel) {
				recordRetryStopPolicy(bgCtx, channel.Id, attemptErr, service.PolicyDecision{Action: "stop", Reason: "no_other_channel", Source: "routing"})
				break
			}
			retryIndex := max(retryParam.GetRetry(), len(bgCtx.GetStringSlice("use_channel")))
			waited, budgetExceeded, waitErr := rateLimitBackoff.wait(bgCtx, channel.Id, channelKey, retryIndex)
			if waitErr != nil {
				if errors.Is(context.Cause(bgCtx.Request.Context()), errAsyncImageServerShutdown) {
					attemptErr = types.NewErrorWithStatusCode(errAsyncImageServerShutdown, types.ErrorCodeBadResponse, http.StatusServiceUnavailable, types.ErrOptionWithSkipRetry())
				} else {
					attemptErr = requestContextDoneAPIError(waitErr)
					recordRequestContextStopPolicy(bgCtx, channel.Id, waitErr, attemptErr)
				}
				break
			}
			if budgetExceeded {
				recordRetryTimeBudgetExhaustedPolicy(bgCtx, channel.Id, attemptErr)
				break
			}
			if waited {
				relayInfo.ResetAttemptTiming()
			}
		}
		lastChannelID = channel.Id
		service.AppendUsedChannel(bgCtx, channel.Id)
		task.ChannelId, task.Group = channel.Id, relayInfo.UsingGroup
		task.PrivateData.UpstreamTaskID = ""
		if billingErr := relay.PrepareBillingForSelectedGroup(bgCtx, relayInfo); billingErr != nil {
			attemptErr = billingErr
			break
		}
		if isRetryAttempt {
			// The previous upstream may have published progress. A synchronous
			// replacement will not call the poller to clear its predecessor.
			task.Progress = "10%"
			task.Properties.UpstreamModelName = ""
			task.Quota = relayInfo.FinalPreConsumedQuota
			updated, err := task.UpdateWithStatus(model.TaskStatusInProgress)
			if err == nil && !updated {
				// MySQL can report zero changes on a same-channel retry. Make
				// sure a concurrent timeout hasn't already settled this task.
				var current model.Task
				err = model.DB.Select("status").First(&current, task.ID).Error
				if err == nil && current.Status != model.TaskStatusInProgress {
					return
				}
			}
			if err != nil {
				logger.LogError(bgCtx, common.LogText("failed to persist image task %s status %s: updated=%t err=%v", task.TaskID, task.Status, updated, err))
				attemptErr = types.NewErrorWithStatusCode(errors.New("failed to update async image task"), types.ErrorCodeUpdateDataError, http.StatusInternalServerError, types.ErrOptionWithSkipRetry())
				break
			}
		} else if relayInfo.FinalPreConsumedQuota != task.Quota {
			task.Quota = relayInfo.FinalPreConsumedQuota
			_ = task.UpdateQuota()
		}

		bodyStorage, bodyErr := common.GetBodyStorage(bgCtx)
		if bodyErr != nil {
			attemptErr = types.NewErrorWithStatusCode(bodyErr, types.ErrorCodeReadRequestBodyFailed, http.StatusInternalServerError, types.ErrOptionWithSkipRetry())
			break
		}
		bgCtx.Request.Body = io.NopCloser(bodyStorage)
		bgCtx.Request.MultipartForm = nil
		if err := model.CheckUpstreamBudget(common.GetContextKeyString(bgCtx, constant.ContextKeyUpstreamSiteKey), channel.Id); err != nil {
			attemptErr = types.NewErrorWithStatusCode(model.ErrUpstreamBudget, types.ErrorCodeGetChannelFailed, http.StatusServiceUnavailable, types.ErrOptionWithSkipRetry())
			break
		}

		attemptStart := relayInfo.EffectiveAttemptStartTime()
		var result *service.OpenAIImageTaskResult
		func() {
			releaseInFlight := channelrouting.AcquireInFlight(channel.Id, relayInfo.OriginModelName)
			defer releaseInFlight()
			attemptErr = relay.ImageHelperWithDelivery(bgCtx, relayInfo, func() (int, error) {
				images, err := service.ExtractOpenAIImageArtifacts(task.TaskID, recorder.Body.Bytes())
				if err != nil || images == nil {
					return 0, err
				}
				persistOpenAIImageTaskArtifacts(bgCtx.Request.Context(), task, images)
				if err := service.RegisterLocalImageArtifacts(task.UserId, images); err != nil {
					return 0, err
				}
				result = images
				return len(images.Images), nil
			})
		}()

		task.PrivateData.UpstreamTaskID = common.GetContextKeyString(bgCtx, constant.ContextKeyUpstreamImageTaskId)
		if relayInfo.ChannelMeta != nil {
			task.Properties.UpstreamModelName = relayInfo.UpstreamModelName
		}

		if attemptErr != nil && errors.Is(context.Cause(ctx), errAsyncImageServerShutdown) {
			attemptErr = types.NewErrorWithStatusCode(errAsyncImageServerShutdown, types.ErrorCodeBadResponse, http.StatusServiceUnavailable, types.ErrOptionWithSkipRetry())
			break
		}

		outcome := service.ClassifyChannelAttemptWithStream(bgCtx, attemptErr, nil)
		if !outcome.Ignore {
			var latencyMs int64
			if !attemptStart.IsZero() {
				latencyMs = max(int64(0), time.Since(attemptStart).Milliseconds())
			}
			peerMedianMs := channelrouting.PeerMedianTtftMs(model.GetChannelPeerIDs(relayInfo.UsingGroup, relayInfo.OriginModelName))
			channelrouting.RecordAttempt(channel.Id, channelrouting.AttemptSample{
				Model:               relayInfo.OriginModelName,
				LatencyMs:           latencyMs,
				Success:             outcome.Success,
				FailureKind:         outcome.FailureKind,
				PeerMedianMs:        peerMedianMs,
				SkipLatencyDemotion: true,
			})
		}

		if attemptErr == nil {
			service.MarkRequestPolicySuccess(bgCtx, nil)
			perfmetrics.RecordRelayResult(bgCtx.Request.Context(), relayInfo, nil)

			task.ChannelId, task.Group = relayInfo.ChannelId, relayInfo.UsingGroup
			if consumeLog, ok := common.GetContextKeyType[*model.RecordConsumeLogParams](bgCtx, constant.ContextKeyConsumeLog); ok && consumeLog != nil {
				task.Quota = consumeLog.Quota
			}
			task.SetData(result)
			task.Status = model.TaskStatusSuccess
			task.Progress = "100%"
			task.FinishTime = time.Now().Unix()
			if updated, err := task.UpdateWithStatus(model.TaskStatusInProgress); err != nil || !updated {
				logger.LogError(bgCtx, common.LogText("failed to persist image task %s status %s: updated=%t err=%v", task.TaskID, task.Status, updated, err))
			}
			return
		}

		attemptErr = service.NormalizeViolationFeeError(attemptErr)
		relayInfo.LastError = attemptErr
		decision := service.DecideRelayRetry(bgCtx, attemptErr, common.RetryTimes-retryParam.GetRetry())
		service.RecordPolicyFailure(bgCtx, channel.Id, attemptErr, decision)
		channelErrSnapshot := *types.NewChannelError(channel.Id, channel.Type, channel.Name, channel.ChannelInfo.IsMultiKey, channelKey, channel.GetAutoBan())
		if decision.Action == "retry" {
			rateLimitBackoff.record(channel.Id, channelKey, attemptErr.StatusCode)
			service.ClearCurrentChannelAffinityCache(bgCtx)
			service.HandleChannelError(bgCtx, channelErrSnapshot, attemptErr)
			continue
		}
		disabled := processChannelErrorAndReportDisable(bgCtx, channelErrSnapshot, attemptErr, relayInfo)
		if service.ShouldEvictChannelAffinityOnFailure(bgCtx, attemptErr, disabled) {
			service.ClearCurrentChannelAffinityCache(bgCtx)
		}
		break
	}

	failAsyncOpenAIImageTask(bgCtx, task, relayInfo, attemptErr)
}

func failAsyncOpenAIImageTask(bgCtx *gin.Context, task *model.Task, relayInfo *relaycommon.RelayInfo, apiErr *types.NewAPIError) {
	if apiErr == nil {
		apiErr = types.NewErrorWithStatusCode(errors.New("async image generation failed"), types.ErrorCodeBadResponse, http.StatusInternalServerError, types.ErrOptionWithSkipRetry())
	}
	perfmetrics.RecordRelayResult(bgCtx.Request.Context(), relayInfo, apiErr)
	service.RecordRequestPolicyTermination(bgCtx, apiErr)
	// RecordRelayErrorLog also covers panic and pre-attempt termination;
	// its request guard deduplicates the normal channel-error path.
	if bgCtx != nil && bgCtx.GetInt("id") > 0 {
		service.RecordRelayErrorLog(bgCtx, task.ChannelId, apiErr, relayInfo)
	}
	apiErr = relay.RefundFailedRequestBilling(bgCtx, relayInfo, apiErr)

	failReason := service.SanitizeClientOpenAIError(apiErr, bgCtx.GetString(common.RequestIdKey), common.UpstreamAddresses(bgCtx)...).Message
	if bgCtx != nil && bgCtx.Request != nil && errors.Is(context.Cause(bgCtx.Request.Context()), errAsyncImageServerShutdown) {
		failReason = service.AsyncImageInterruptedReason
	}
	if relayInfo == nil || relayInfo.Billing == nil || !relayInfo.Billing.NeedsRefund() {
		task.Quota = 0
	}
	task.Status = model.TaskStatusFailure
	task.Progress = "100%"
	task.FinishTime = time.Now().Unix()
	task.FailReason = failReason
	if updated, err := task.UpdateWithStatus(model.TaskStatusInProgress); err != nil || !updated {
		logger.LogError(bgCtx, common.LogText("failed to persist image task %s status %s: updated=%t err=%v", task.TaskID, task.Status, updated, err))
	}
}

func openAIImageTaskPublicStatus(status model.TaskStatus) string {
	switch status {
	case model.TaskStatusNotStart, model.TaskStatusQueued, model.TaskStatusSubmitted:
		return "queued"
	case model.TaskStatusInProgress:
		return "in_progress"
	case model.TaskStatusSuccess:
		return "completed"
	case model.TaskStatusFailure:
		return "failed"
	default:
		return "unknown"
	}
}

func buildOpenAIImageArtifactURL(taskID, artifactKey string) (string, error) {
	if absoluteURL, err := service.BuildTaskArtifactContentURL(taskID, artifactKey); err == nil {
		return absoluteURL, nil
	}
	access, err := service.IssueTaskArtifactAccess(taskID, artifactKey)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("/v1/tasks/%s/artifacts/%s/content?%s=%s",
		url.PathEscape(taskID),
		url.PathEscape(artifactKey),
		service.TaskArtifactAccessQueryParameter,
		url.QueryEscape(access),
	), nil
}

func downloadOpenAIImage(ctx context.Context, rawURL string) ([]byte, error) {
	if err := service.ValidateSSRFProtectedFetchURL(rawURL); err != nil {
		return nil, err
	}
	fetchCtx, cancel := context.WithTimeout(ctx, asyncImageDownloadTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(fetchCtx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	resp, err := service.GetSSRFProtectedHTTPClient().Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return nil, fmt.Errorf("upstream image download returned HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxAsyncImageDownloadBytes+1))
	if err != nil {
		return nil, err
	}
	if len(data) > maxAsyncImageDownloadBytes {
		return nil, errors.New("image exceeds maximum size")
	}
	return data, nil
}

func reserveImageDownload(ctx *gin.Context, userID int, size int64, startedAt time.Time) bool {
	if err := model.ReserveMediaDownload(userID, size, startedAt); err != nil {
		if errors.Is(err, model.ErrMediaDailyTrafficExceeded) {
			videoProxyError(ctx, http.StatusTooManyRequests, "media_daily_traffic_exceeded", "Daily media download limit exceeded")
		} else {
			videoProxyError(ctx, http.StatusInternalServerError, "server_error", "Failed to reserve media download quota")
		}
		return false
	}
	return true
}

// GetOpenAIImageTask returns the status and completed image payload for an
// asynchronous or disconnect-recovered OpenAI Images task.
func GetOpenAIImageTask(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	taskID := c.Param("task_id")
	task, exists, err := model.GetByTaskId(c.GetInt("id"), taskID)
	if err != nil {
		logger.LogError(c, common.LogText("Failed to query task %s: %s", "openai_image", "database_error"))
		videoProxyError(c, http.StatusInternalServerError, "server_error", "Failed to query image task")
		return
	}
	// Match the exact task (including on case-insensitive databases) and
	// submitting key before exposing its status, model, or a signed URL.
	allowed := exists && task != nil && task.TaskID == taskID && task.Platform == constant.TaskPlatformOpenAIImage &&
		task.ResultRetrievable() && task.UserId > 0 && task.PrivateData.TokenId > 0 && task.PrivateData.TokenId == c.GetInt("token_id")
	if allowed && common.GetContextKeyBool(c, constant.ContextKeyTokenModelLimitEnabled) {
		limits, ok := common.GetContextKeyType[map[string]bool](c, constant.ContextKeyTokenModelLimit)
		name := task.Properties.OriginModelName
		allowed = ok && name != "" && middleware.TokenModelLimitAllows(limits, name)
	}
	if !allowed {
		logger.LogWarn(c, common.LogText("Failed to query task %s: %s", "openai_image", "not_found"))
		videoProxyError(c, http.StatusNotFound, "invalid_request_error", "Image task not found")
		return
	}

	createdAt := task.CreatedAt
	if createdAt == 0 {
		createdAt = task.SubmitTime
	}
	publicStatus := openAIImageTaskPublicStatus(task.Status)
	defer auditImageTaskQuery(c, task, publicStatus)
	response := gin.H{
		"id":         task.TaskID,
		"task_id":    task.TaskID,
		"status":     publicStatus,
		"progress":   task.Progress,
		"model":      task.Properties.OriginModelName,
		"created_at": createdAt,
	}
	if task.FinishTime > 0 {
		response["finished_at"] = task.FinishTime
	}

	switch task.Status {
	case model.TaskStatusFailure:
		message := strings.TrimSpace(task.FailReason)
		if message == "" {
			message = "Image generation failed"
		}
		response["error"] = gin.H{"message": message}
	case model.TaskStatusSuccess:
		result, parseErr := service.ParseOpenAIImageTaskResult(task)
		if parseErr != nil || result == nil || len(result.Images) == 0 {
			videoProxyError(c, http.StatusInternalServerError, "server_error", "Image task result is unavailable")
			return
		}
		wantsB64 := c.Request.Method != http.MethodHead && strings.EqualFold(strings.TrimSpace(c.Query("response_format")), "b64_json")
		artifactStore := service.GetTaskArtifactStore()
		startedAt := time.Now()
		var reserved, unstoredBytes int64
		if wantsB64 {
			for _, image := range result.Images {
				if stored := task.PrivateData.StoredArtifacts[image.Key]; stored != nil {
					if stored.Size <= 0 || stored.Size > maxAsyncImageDownloadBytes {
						videoProxyError(c, http.StatusBadGateway, "upstream_error", "Failed to fetch generated image")
						return
					}
					reserved += stored.Size
				}
			}
			if reserved > 0 && !reserveImageDownload(c, task.UserId, reserved, startedAt) {
				return
			}
			defer func() {
				if reserved > 0 && (c.Writer.Status() != http.StatusOK || c.Writer.Size() <= 0) {
					if err := model.RefundMediaDownload(task.UserId, reserved, startedAt); err != nil {
						logger.LogError(c.Request.Context(), common.LogText("Failed to refund media download quota: %v", err))
					}
				}
			}()
		}
		items := make([]gin.H, 0, len(result.Images))
		for _, img := range result.Images {
			entry := gin.H{}
			if img.RevisedPrompt != "" {
				entry["revised_prompt"] = img.RevisedPrompt
			}
			storedRef, _ := artifactStore.Resolve(task, img.Key)
			if wantsB64 {
				var encoded string
				if task.PrivateData.StoredArtifacts[img.Key] != nil {
					if storedRef == nil {
						videoProxyError(c, http.StatusGone, "artifact_expired", "Image artifact is no longer available")
						return
					}
					raw, _, readErr := service.ReadStoredTaskArtifactBytes(c.Request.Context(), storedRef, maxAsyncImageDownloadBytes)
					if readErr != nil || int64(len(raw)) != storedRef.Size {
						videoProxyError(c, http.StatusBadGateway, "upstream_error", "Failed to fetch generated image")
						return
					}
					encoded = base64.StdEncoding.EncodeToString(raw)
				} else if img.LocalFile != "" {
					raw, readErr := service.ReadLocalImageArtifact(img.LocalFile)
					if readErr != nil {
						videoProxyError(c, http.StatusGone, "artifact_expired", "Image artifact is no longer available")
						return
					}
					unstoredBytes += int64(len(raw))
					encoded = base64.StdEncoding.EncodeToString(raw)
				} else if img.URL != "" {
					downloaded, dlErr := downloadOpenAIImage(c.Request.Context(), img.URL)
					if dlErr != nil {
						videoProxyError(c, http.StatusBadGateway, "upstream_error", "Failed to fetch generated image")
						return
					}
					unstoredBytes += int64(len(downloaded))
					encoded = base64.StdEncoding.EncodeToString(downloaded)
				}
				entry["b64_json"] = encoded
			} else {
				var contentURL string
				if storedRef != nil && strings.TrimSpace(storedRef.PublicURL) != "" {
					contentURL = storedRef.PublicURL
				} else {
					var urlErr error
					contentURL, urlErr = buildOpenAIImageArtifactURL(task.TaskID, img.Key)
					if urlErr != nil {
						videoProxyError(c, http.StatusInternalServerError, "server_error", "Failed to build image artifact URL")
						return
					}
				}
				entry["url"] = contentURL
			}
			items = append(items, entry)
		}
		if unstoredBytes > 0 {
			if !reserveImageDownload(c, task.UserId, unstoredBytes, startedAt) {
				return
			}
			reserved += unstoredBytes
		}
		setImageGroupHeader(c, task.Group)
		response["created"] = result.Created
		response["data"] = items
	}

	c.JSON(http.StatusOK, response)
}
