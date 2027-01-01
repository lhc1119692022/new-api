package service

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/bytedance/gopkg/util/gopool"
	"github.com/gin-gonic/gin"
)

var errMidjourneyUnconfirmed = errors.New("Midjourney four-image delivery was not confirmed; do not resubmit")

// IsUnconfirmedMidjourneyDelivery checks the host marker, not a code supplied by a provider.
func IsUnconfirmedMidjourneyDelivery(err error) bool {
	return errors.Is(err, errMidjourneyUnconfirmed)
}

// UnconfirmedMidjourneyDelivery distinguishes a lost synchronous receipt from
// a rejected request. Keep the upstream status for monitoring and the cause
// for diagnostics, without telling the client to retry a potentially paid job.
func UnconfirmedMidjourneyDelivery(status int, cause error) *types.NewAPIError {
	if errors.Is(cause, context.DeadlineExceeded) {
		status = http.StatusGatewayTimeout
	} else if status < 500 || status > 599 {
		status = http.StatusBadGateway
	}
	err := errMidjourneyUnconfirmed
	if cause != nil {
		err = fmt.Errorf("%w: %w", err, cause)
	}
	return types.NewErrorWithStatusCode(err, types.ErrorCodeBadResponse, status, types.ErrOptionWithSkipRetry())
}

// DecideRelayRetry is the single retry decision for relay attempts. The reason
// is recorded in the request policy decision events of the log details.
func DecideRelayRetry(c *gin.Context, err *types.NewAPIError, retryTimes int) PolicyDecision {
	if err == nil {
		return PolicyDecision{Action: "stop", Reason: "request_completed", Source: "system"}
	}
	if c != nil && c.Request != nil {
		if ctxErr := c.Request.Context().Err(); ctxErr != nil {
			if errors.Is(ctxErr, context.Canceled) {
				return PolicyDecision{Action: "stop", Reason: "client_disconnected", Source: "client"}
			}
			return PolicyDecision{Action: "stop", Reason: "request_timeout", Source: "system"}
		}
	}
	// A body read failure happens after a reply has started. Image generation
	// can be billable even when the client never receives the complete image.
	if c != nil && (RequestPolicy(c).imageRetryBlocked ||
		err.GetErrorCode() == types.ErrorCodeReadResponseBodyFailed && IsImageGenerationRequest(c)) {
		return PolicyDecision{Action: "stop", Reason: "image_retry_blocked", Source: "upstream"}
	}
	if ShouldSkipRetryAfterChannelAffinityFailure(c) {
		source := RequestPolicy(c).SessionModeSource
		if source == "" {
			source = "session_rule"
		}
		return PolicyDecision{Action: "stop", Reason: "strict_session", Source: source}
	}
	if constraints := GetChannelConstraints(c); constraints.SuppressesRetry() {
		if constraints.SingleAttempt {
			return PolicyDecision{Action: "stop", Reason: "attempt_budget_exhausted", Source: "channel_constraint"}
		}
		return PolicyDecision{Action: "stop", Reason: "pinned_channel", Source: "channel_constraint"}
	}
	if types.IsChannelError(err) {
		if IsRetryTimeBudgetExceeded(c) {
			return PolicyDecision{Action: "stop", Reason: "retry_time_budget_exhausted", Source: "global"}
		}
		return PolicyDecision{Action: "retry", Reason: "channel_error", Source: "system"}
	}
	if types.IsSkipRetryError(err) {
		return PolicyDecision{Action: "stop", Reason: "non_retryable_error", Source: "system"}
	}
	if retryTimes <= 0 {
		return PolicyDecision{Action: "stop", Reason: "attempt_budget_exhausted", Source: "global"}
	}
	code := err.StatusCode
	if code >= 200 && code < 300 {
		return PolicyDecision{Action: "stop", Reason: "system_retry_exclusion", Source: "system"}
	}
	if code < 100 || code > 599 {
		if IsRetryTimeBudgetExceeded(c) {
			return PolicyDecision{Action: "stop", Reason: "retry_time_budget_exhausted", Source: "global"}
		}
		return PolicyDecision{Action: "retry", Reason: "unrecognized_status", Source: "system"}
	}
	if IsImageGenerationRequest(c) && upstreamBalanceExhausted(err) {
		if IsRetryTimeBudgetExceeded(c) {
			return PolicyDecision{Action: "stop", Reason: "retry_time_budget_exhausted", Source: "global"}
		}
		return PolicyDecision{Action: "retry", Reason: "upstream_budget_exhausted", Source: "upstream"}
	}
	if code == http.StatusBadRequest && IsImageGenerationRequest(c) && RelayErrorSource(err) == "upstream" && !IsContentPolicyRejection(err) {
		// Every image upstream checks sizes and reference images by rules of
		// its own, so one refusal does not mean the others would refuse too.
		if IsRetryTimeBudgetExceeded(c) {
			return PolicyDecision{Action: "stop", Reason: "retry_time_budget_exhausted", Source: "global"}
		}
		return PolicyDecision{Action: "retry", Reason: "image_request_refused", Source: "system"}
	}
	if (code == http.StatusGatewayTimeout || code == 524) && IsImageGenerationRequest(c) {
		if source := RelayErrorSource(err); source == "upstream" || source == "transport" {
			if IsRetryTimeBudgetExceeded(c) {
				return PolicyDecision{Action: "stop", Reason: "retry_time_budget_exhausted", Source: "global"}
			}
			return PolicyDecision{Action: "retry", Reason: "image_upstream_timeout", Source: "system"}
		}
	}
	if operation_setting.IsAlwaysSkipRetryCode(err.GetErrorCode()) || operation_setting.IsAlwaysSkipRetryStatusCode(code) {
		return PolicyDecision{Action: "stop", Reason: "system_retry_exclusion", Source: "system"}
	}
	if operation_setting.ShouldRetryByStatusCode(code) {
		if IsRetryTimeBudgetExceeded(c) {
			return PolicyDecision{Action: "stop", Reason: "retry_time_budget_exhausted", Source: "global"}
		}
		return PolicyDecision{Action: "retry", Reason: "retry_status_matched", Source: "global"}
	}
	return PolicyDecision{Action: "stop", Reason: "status_not_retryable", Source: "global"}
}

func IsImageGenerationRequest(c *gin.Context) bool {
	if c == nil {
		return false
	}
	if c.Request != nil {
		switch relayconstant.Path2RelayMode(c.Request.URL.Path) {
		case relayconstant.RelayModeImagesGenerations, relayconstant.RelayModeImagesEdits:
			return true
		}
	}
	return common.IsGeminiNativeImageModel(c.GetString("original_model"))
}

// RepeatsChannelRejection reports whether a retry came back to a channel that
// has already refused this request, because no other channel is left. The same
// request would be refused again; a channel with several keys may still accept
// it with another key. Gateway timeouts (504/524) are never retried on the same
// channel even when it has multiple keys.
func RepeatsChannelRejection(c *gin.Context, channel *model.Channel) bool {
	if c == nil || channel == nil {
		return false
	}
	for _, event := range slices.Backward(RequestPolicy(c).Events()) {
		if event.ChannelID != channel.Id || event.Decision.Action != "failure" {
			continue
		}
		if event.Decision.Reason == "upstream_budget_exhausted" {
			return !channel.ChannelInfo.IsMultiKey
		}
		switch event.Status {
		case http.StatusGatewayTimeout, 524:
			return true
		case http.StatusBadRequest, http.StatusUnauthorized, http.StatusPaymentRequired, http.StatusForbidden, http.StatusNotFound:
			return !channel.ChannelInfo.IsMultiKey
		}
		return false
	}
	return false
}

func relayRequestElapsed(c *gin.Context) time.Duration {
	if c == nil {
		return 0
	}
	if startTime := common.GetContextKeyTime(c, constant.ContextKeyRequestStartTime); !startTime.IsZero() {
		return time.Since(startTime)
	}
	if value, ok := c.Get(requestPolicyContextKey); ok {
		if state, ok := value.(*RequestPolicyState); ok && state != nil && !state.StartedAt.IsZero() {
			return time.Since(state.StartedAt)
		}
	}
	return 0
}

// RemainingRetryTimeBudget reports how much retry time budget remains under
// common.RelayRetryMaxElapsed, or common.RelayImageRetryMaxElapsed for image
// generation. limited is false when the budget is disabled.
func RemainingRetryTimeBudget(c *gin.Context) (time.Duration, bool) {
	if common.RelayRetryMaxElapsed <= 0 {
		return 0, false
	}
	limit := common.RelayRetryMaxElapsed
	if IsImageGenerationRequest(c) {
		limit = max(limit, common.RelayImageRetryMaxElapsed)
	}
	return time.Duration(limit)*time.Second - relayRequestElapsed(c), true
}

// IsRetryTimeBudgetExceeded reports whether the request has already spent its
// retry time budget, preventing slow upstream failures
// from cascading into multi-minute retry loops.
func IsRetryTimeBudgetExceeded(c *gin.Context) bool {
	remaining, limited := RemainingRetryTimeBudget(c)
	return limited && remaining <= 0
}

func ShouldRetryRelayError(c *gin.Context, openaiErr *types.NewAPIError, retryTimes int) bool {
	return DecideRelayRetry(c, openaiErr, retryTimes).Action == "retry"
}

// HandleChannelError logs the upstream failure on the server and triggers
// channel auto-disable when applicable, without writing a user-visible DB log.
func HandleChannelError(c *gin.Context, channelError types.ChannelError, err *types.NewAPIError) {
	HandleChannelErrorAndReportDisable(c, channelError, err)
}

// HandleChannelErrorAndReportDisable performs HandleChannelError and reports
// whether the failure triggered an asynchronous channel auto-disable.
func HandleChannelErrorAndReportDisable(c *gin.Context, channelError types.ChannelError, err *types.NewAPIError) bool {
	if err == nil {
		return false
	}
	upstreamURLs := common.UpstreamAddresses(c)
	logger.LogError(c, common.LogText("channel error (channel #%d, status code: %d): %s", channelError.ChannelId, err.StatusCode, common.LocalLogPreview(err.MaskSensitiveErrorWithStatusCode(upstreamURLs...))))
	if !channelError.AutoBan || !common.AutomaticDisableChannelEnabled {
		return false
	}
	if isClientRequestCanceled(c, err) {
		return false
	}
	if ShouldDisableChannel(err) {
		resetKey := ""
		if channelError.IsMultiKey {
			resetKey = channelError.UsingKey
		}
		ResetChannelFailureCount(channelError.ChannelId, resetKey)
		if !channelError.IsMultiKey {
			MarkChannelPendingDisable(channelError.ChannelId)
		}
		reason := err.MaskSensitiveErrorWithStatusCode(upstreamURLs...)
		if upstreamBalanceExhausted(err) {
			reason = model.ChannelStatusReasonUpstreamBalance
		}
		gopool.Go(func() {
			DisableChannel(channelError, reason)
		})
		return true
	}
	threshold := operation_setting.GetMonitorSetting().ConsecutiveFailureDisableThreshold
	if threshold > 0 && isConsecutiveDisableEligibleErrorForContext(c, err) {
		if c != nil {
			if value, ok := c.Get(requestPolicyContextKey); ok {
				if state, ok := value.(*RequestPolicyState); ok && state != nil && state.Attempts > 0 &&
					!state.markConsecutiveFailureCounted(channelError.ChannelId, channelError.IsMultiKey, channelError.UsingKey) {
					return false
				}
			}
		}
		count := RecordChannelFailure(channelError.ChannelId, channelError.IsMultiKey, channelError.UsingKey)
		if count >= threshold {
			resetKey := ""
			if channelError.IsMultiKey {
				resetKey = channelError.UsingKey
			}
			ResetChannelFailureCount(channelError.ChannelId, resetKey)
			if !channelError.IsMultiKey {
				MarkChannelPendingDisable(channelError.ChannelId)
			}
			reason := fmt.Sprintf("consecutive upstream failures (%d/%d): %s", count, threshold, err.MaskSensitiveErrorWithStatusCode(upstreamURLs...))
			gopool.Go(func() {
				DisableChannel(channelError, reason)
			})
			return true
		}
	}
	return false
}

func ProcessChannelError(c *gin.Context, channelError types.ChannelError, err *types.NewAPIError, relayInfo *relaycommon.RelayInfo) {
	ProcessChannelErrorAndReportDisable(c, channelError, err, relayInfo)
}

func ProcessChannelErrorAndReportDisable(c *gin.Context, channelError types.ChannelError, err *types.NewAPIError, relayInfo *relaycommon.RelayInfo) bool {
	if err == nil {
		return false
	}
	disabled := HandleChannelErrorAndReportDisable(c, channelError, err)
	RecordRelayErrorLog(c, channelError.ChannelId, err, relayInfo)
	return disabled
}

// ClientLeftLogContent is the log text of a request whose client has gone while
// the upstream is still working on it.
const ClientLeftLogContent = "The client disconnected while the upstream was still processing. The final result is logged separately when it arrives."

var clientLeftLogDelay = 10 * time.Second

// WatchClientDisconnect logs a non-streaming request whose client has left
// while its upstream request keeps running. The consume or error log is only
// written once the upstream answers, which can take many minutes, and until
// then the request would be nowhere to be seen. The caller ends the watch with
// the returned function when the request is done.
func WatchClientDisconnect(c *gin.Context) func() {
	if !constant.ErrorLogEnabled || c == nil || c.Request == nil {
		return func() {}
	}
	// Relaying may replace c.Request at any time; the copy keeps the client's.
	record := c.Copy()
	done, finished := make(chan struct{}), make(chan struct{})
	unwatch := context.AfterFunc(c.Request.Context(), func() {
		defer close(finished)
		timer := time.NewTimer(clientLeftLogDelay)
		defer timer.Stop()
		select {
		case <-done:
			return
		case <-timer.C:
		}
		// The relay goroutine keeps changing its RelayInfo, so everything here
		// comes from the values of the request context, which are locked.
		group := common.GetContextKeyString(c, constant.ContextKeyAutoGroup)
		if group == "" {
			group = common.GetContextKeyString(c, constant.ContextKeyUsingGroup)
		}
		other := model.NewLogOther()
		other.SetPublic("content_parts", []*common.Message{common.NewMessage(ClientLeftLogContent)})
		other.SetPublic("request_path", record.Request.URL.Path)
		other.SetPublic("error_type", string(types.ErrorTypeNewAPIError))
		other.SetPublic("error_code", string(types.ErrorCodeClientDisconnected))
		other.SetPublic("status_code", 499)
		if taskID := showImageRequestTask(c, nil); taskID != "" {
			other.SetPublic("image_task_id", taskID)
		}
		other.SetAdmin("use_channel", c.GetStringSlice("use_channel"))
		other.SetAdmin("request_policy", RequestPolicy(c).Events())
		record.Set(common.UpstreamRequestIdKey, c.GetString(common.UpstreamRequestIdKey))
		model.RecordErrorLog(record, c.GetInt("id"), c.GetInt("channel_id"), c.GetString("original_model"), c.GetString("token_name"),
			ClientLeftLogContent, c.GetInt("token_id"), int(relayRequestElapsed(c).Seconds()), false, group, other)
	})
	return func() {
		close(done)
		if !unwatch() {
			<-finished
		}
	}
}

// RecordRelayErrorLog writes the error log of a failed relay request when
// error logs are on. channelId is 0 for a request that reached no channel.
func RecordRelayErrorLog(c *gin.Context, channelId int, err *types.NewAPIError, relayInfo *relaycommon.RelayInfo) {
	if !constant.ErrorLogEnabled || !types.IsRecordErrorLog(err) || c == nil {
		return
	}
	if common.GetContextKeyBool(c, constant.ContextKeyErrorLogRecorded) {
		return
	}
	common.SetContextKey(c, constant.ContextKeyErrorLogRecorded, true)
	userId := c.GetInt("id")
	tokenName := c.GetString("token_name")
	modelName := c.GetString("original_model")
	tokenId := c.GetInt("token_id")
	userGroup := ""
	if relayInfo != nil && relayInfo.UsingGroup != "" {
		userGroup = relayInfo.UsingGroup
	}
	if userGroup == "" {
		userGroup = common.GetContextKeyString(c, constant.ContextKeyAutoGroup)
	}
	if userGroup == "" {
		userGroup = c.GetString("group")
	}
	other := model.NewLogOther()
	if tokenId == 0 && tokenName == model.ChannelTestTokenName {
		other.SetAdmin("probe_log_only", true)
		other.SetPublic("duration_ms", relayRequestElapsed(c).Milliseconds())
	}
	if c.Request != nil && c.Request.URL != nil {
		other.SetPublic("request_path", c.Request.URL.Path)
	}
	upstreamURLs := common.UpstreamAddresses(c)
	publicErrorType, publicErrorCode := SanitizeClientErrorPublicMeta(err, upstreamURLs...)
	other.SetPublic("error_type", publicErrorType)
	other.SetPublic("error_code", publicErrorCode)
	other.SetPublic("status_code", err.StatusCode)
	sanitizedContent := SanitizeClientErrorWithStatusCode(err, upstreamURLs...)
	rawMaskedContent := err.MaskSensitiveErrorWithStatusCode(upstreamURLs...)
	if rawMaskedContent != "" && rawMaskedContent != sanitizedContent {
		other.SetAdmin("upstream_error", rawMaskedContent)
	}
	if publicErrorType != string(err.GetErrorType()) || publicErrorCode != string(err.GetErrorCode()) {
		other.SetAdmin("upstream_error_type", string(err.GetErrorType()))
		other.SetAdmin("upstream_error_code", string(err.GetErrorCode()))
	}
	if summary := common.GetContextKeyString(c, constant.ContextKeyRejectedRequest); summary != "" {
		other.SetAdmin("upstream_request", summary)
	}
	AppendRelayLogAdminInfo(c, relayInfo, other)
	if usage, ok := common.GetContextKeyType[*dto.Usage](c, undeliveredUsageKey); ok {
		appendUsageBillingPathForLog(other, false, usage)
		other.SetAdmin("upstream_prompt_tokens", usage.PromptTokens)
		other.SetAdmin("upstream_completion_tokens", usage.CompletionTokens)
	}
	appendRequestPluginRecord(relayInfo, other)
	AppendResponseModelLogInfo(relayInfo, other)
	AppendTaskPluginContextAuditInfo(c, other)
	startTime := common.GetContextKeyTime(c, constant.ContextKeyRequestStartTime)
	if startTime.IsZero() {
		startTime = time.Now()
	}
	useTimeSeconds := int(time.Since(startTime).Seconds())
	model.RecordErrorLog(c, userId, channelId, modelName, tokenName, sanitizedContent, tokenId, useTimeSeconds, common.GetContextKeyBool(c, constant.ContextKeyIsStream), userGroup, other)
}

// RecordMiddlewareErrorLog persists authenticated middleware rejections (404
// model not found, 503 no available channel, 403 group/model/IP forbidden,
// 400/413/429) so they remain visible in Usage Logs. Unauthenticated requests
// (userId <= 0) are skipped to avoid polluting the log table with scanner noise.
func RecordMiddlewareErrorLog(c *gin.Context, statusCode int, code types.ErrorCode, message string) {
	if !constant.ErrorLogEnabled || model.LOG_DB == nil || c == nil {
		return
	}
	userId := c.GetInt("id")
	if userId <= 0 || common.GetContextKeyBool(c, constant.ContextKeyErrorLogRecorded) {
		return
	}
	common.SetContextKey(c, constant.ContextKeyErrorLogRecorded, true)
	userGroup := common.GetContextKeyString(c, constant.ContextKeyAutoGroup)
	if userGroup == "" {
		userGroup = common.GetContextKeyString(c, constant.ContextKeyUsingGroup)
	}
	if userGroup == "" {
		userGroup = common.GetContextKeyString(c, constant.ContextKeyTokenGroup)
	}
	if userGroup == "" {
		userGroup = c.GetString("group")
	}
	errorCode := string(code)
	if errorCode == "" {
		errorCode = "request_rejected"
	}
	other := model.NewLogOther()
	if c.Request != nil && c.Request.URL != nil {
		other.SetPublic("request_path", c.Request.URL.Path)
	}
	other.SetPublic("error_type", string(types.ErrorTypeNewAPIError))
	other.SetPublic("error_code", errorCode)
	other.SetPublic("status_code", statusCode)
	if events := RequestPolicy(c).Events(); len(events) > 0 {
		other.SetAdmin("request_policy", events)
	}
	useTimeSeconds := 0
	if startTime := common.GetContextKeyTime(c, constant.ContextKeyRequestStartTime); !startTime.IsZero() {
		useTimeSeconds = int(time.Since(startTime).Seconds())
	}
	content := fmt.Sprintf("status_code=%d, %s", statusCode, message)
	model.RecordErrorLog(c, userId, 0, c.GetString("original_model"), c.GetString("token_name"), content, c.GetInt("token_id"), useTimeSeconds, common.GetContextKeyBool(c, constant.ContextKeyIsStream), userGroup, other)
}
