package service

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/bytedance/gopkg/util/gopool"
	"github.com/gin-gonic/gin"
)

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
	if ShouldSkipRetryAfterChannelAffinityFailure(c) {
		source := RequestPolicy(c).SessionModeSource
		if source == "" {
			source = "session_rule"
		}
		return PolicyDecision{Action: "stop", Reason: "strict_session", Source: source}
	}
	if GetChannelConstraints(c).SuppressesRetry() {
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
// common.RelayRetryMaxElapsed. limited is false when the budget is disabled.
func RemainingRetryTimeBudget(c *gin.Context) (time.Duration, bool) {
	if common.RelayRetryMaxElapsed <= 0 {
		return 0, false
	}
	return time.Duration(common.RelayRetryMaxElapsed)*time.Second - relayRequestElapsed(c), true
}

// IsRetryTimeBudgetExceeded reports whether the request has already spent at
// least common.RelayRetryMaxElapsed seconds, preventing slow upstream failures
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
		gopool.Go(func() {
			DisableChannel(channelError, reason)
		})
		return true
	}
	threshold := operation_setting.GetMonitorSetting().ConsecutiveFailureDisableThreshold
	if threshold > 0 && isConsecutiveDisableEligibleErrorForContext(c, err) {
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

// RecordRelayErrorLog writes the error log of a failed relay request when
// error logs are on. channelId is 0 for a request that reached no channel.
func RecordRelayErrorLog(c *gin.Context, channelId int, err *types.NewAPIError, relayInfo *relaycommon.RelayInfo) {
	if !constant.ErrorLogEnabled || !types.IsRecordErrorLog(err) {
		return
	}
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
	AppendRelayLogAdminInfo(c, relayInfo, other)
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
