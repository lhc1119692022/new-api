package service

import (
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	channelrouting "github.com/QuantumNous/new-api/pkg/channel_routing"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

type channelNotifyCooldownKey struct {
	db        any
	channelId int
}

var (
	channelNotifyCooldownMu sync.Mutex
	channelNotifyLastSent   = make(map[channelNotifyCooldownKey]time.Time)
	channelNotifyNow        = time.Now
)

var criticalChannelDisableKeywords = []string{
	strings.ToLower(model.ChannelStatusReasonAllKeysDisabled),
	"all_keys_disabled",
	strings.ToLower(model.ChannelStatusReasonPluginNeedsLogin),
	strings.ToLower(model.ChannelStatusReasonPluginLoginRequired),
	"plugin_needs_login",
	"insufficient balance",
	"invalid_api_key",
	"invalid api key",
	"unauthorized",
	"authentication",
	"forbidden",
	"permission",
	"account_deactivated",
	"account_disabled",
	"billing",
	"quota",
	"balance",
	"credit",
	"revoked",
	"expired",
	"suspended",
	"banned",
	"status code: 401",
	"status code: 403",
	"http 401",
	"http 403",
	"code 401",
	"code 403",
	"(401)",
	"(403)",
}

func ResetChannelNotifyCooldownForTest() {
	channelNotifyCooldownMu.Lock()
	defer channelNotifyCooldownMu.Unlock()
	channelNotifyLastSent = make(map[channelNotifyCooldownKey]time.Time)
}

func consumeChannelNotifyCooldown(channelId int, cooldownMinutes int) bool {
	if channelId <= 0 {
		return true
	}
	now := channelNotifyNow()
	window := time.Duration(cooldownMinutes) * time.Minute
	key := channelNotifyCooldownKey{db: model.DB, channelId: channelId}

	channelNotifyCooldownMu.Lock()
	defer channelNotifyCooldownMu.Unlock()

	if lastSent, ok := channelNotifyLastSent[key]; ok {
		if cooldownMinutes <= 0 {
			return false
		}
		elapsed := now.Sub(lastSent)
		if elapsed >= 0 && elapsed < window {
			return false
		}
	}
	channelNotifyLastSent[key] = now
	return true
}

func ClearChannelNotifyCooldown(channelId int) {
	channelNotifyCooldownMu.Lock()
	delete(channelNotifyLastSent, channelNotifyCooldownKey{db: model.DB, channelId: channelId})
	channelNotifyCooldownMu.Unlock()
}

func ClearAllChannelNotifyCooldown() {
	channelNotifyCooldownMu.Lock()
	for key := range channelNotifyLastSent {
		if key.db == model.DB {
			delete(channelNotifyLastSent, key)
		}
	}
	channelNotifyCooldownMu.Unlock()
}

func isChannelOutageAlreadyNotified(channel *model.Channel) bool {
	if channel == nil {
		return false
	}
	info := channel.GetOtherInfo()
	lastNotified := extractOtherInfoUnix(info, channelOtherInfoAlertNotifiedAt)
	if lastNotified <= 0 {
		return false
	}
	disabledAt := extractOtherInfoUnix(info, "status_time")
	return disabledAt <= 0 || lastNotified >= disabledAt
}

func isCriticalChannelDisableReason(reason string) bool {
	lowerReason := strings.ToLower(strings.TrimSpace(reason))
	if lowerReason == "" {
		return false
	}
	for _, keyword := range criticalChannelDisableKeywords {
		if keyword != "" && strings.Contains(lowerReason, keyword) {
			return true
		}
	}
	matched, _ := AcSearch(lowerReason, operation_setting.AutomaticDisableKeywords, true)
	return matched
}

func shouldNotifyChannelDisabled(channel *model.Channel, reason string) bool {
	monitorSetting := operation_setting.GetMonitorSetting()
	if !monitorSetting.ChannelNotifyOnlyCritical {
		return true
	}
	if isCriticalChannelDisableReason(reason) {
		return true
	}
	if channel != nil && channel.ChannelInfo.IsMultiKey && channel.Status == common.ChannelStatusAutoDisabled {
		if storedReason, ok := channel.GetOtherInfo()["status_reason"].(string); ok && isCriticalChannelDisableReason(storedReason) {
			return true
		}
	}
	if channel != nil {
		uncovered := model.FindGroupModelsWithoutEnabledChannel(channel.GetGroups(), channel.GetModels(), channel.Id, 1)
		if len(uncovered) > 0 {
			return true
		}
	}
	return false
}

func formatNotifyType(channelId int, status int) string {
	return fmt.Sprintf("%s_%d_%d", dto.NotifyTypeChannelUpdate, channelId, status)
}

func shouldCloseActiveWebSocketsAfterDisable(channelId int) (bool, *model.Channel) {
	channel, err := model.GetChannelById(channelId, true)
	if err != nil {
		common.SysLog(common.LogText("failed to check channel status before closing active websockets: channel_id=%d, error=%v", channelId, err))
		return true, nil
	}
	return channel.Status != common.ChannelStatusEnabled, channel
}

// disable & notify
func DisableChannel(channelError types.ChannelError, reason string) {
	common.SysLog(common.LogText("channel %q (#%d) failed, disabling it, reason: %s", channelError.ChannelName, channelError.ChannelId, common.LocalLogPreview(reason)))

	// 检查是否启用自动禁用功能
	if !channelError.AutoBan {
		common.SysLog(common.LogText("channel %q (#%d) has automatic disabling turned off, skipping", channelError.ChannelName, channelError.ChannelId))
		return
	}

	resetKey := ""
	if channelError.IsMultiKey {
		resetKey = channelError.UsingKey
	}
	ResetChannelFailureCount(channelError.ChannelId, resetKey)

	var success bool
	if reason == model.ChannelStatusReasonUpstreamBalance {
		var err error
		success, err = model.DisableForUpstreamBalance(channelError.ChannelId, channelError.UsingKey, channelError.IsMultiKey)
		if err != nil {
			common.SysError(common.LogText("failed to reconcile upstream balance: channel_id=%d, error=%v", channelError.ChannelId, err))
		}
		if !channelError.IsMultiKey {
			ClearChannelPendingDisable(channelError.ChannelId)
		}
	} else {
		success = model.UpdateChannelStatus(channelError.ChannelId, channelError.UsingKey, common.ChannelStatusAutoDisabled, reason)
	}
	if success {
		closeWebSockets, channel := shouldCloseActiveWebSocketsAfterDisable(channelError.ChannelId)
		if closeWebSockets {
			CloseActiveWebSocketsForChannel(channelError.ChannelId, ChannelDisabledCloseReason)
		}
		if channelError.IsMultiKey && channel != nil && channel.Status == common.ChannelStatusEnabled && reason != model.ChannelStatusReasonPluginNeedsLogin {
			common.SysLog(common.LogText("channel %q (#%d) single key disabled while channel remains enabled, skipping disabled notification", channelError.ChannelName, channelError.ChannelId))
		} else if channelHasBackupCoverage(channel) {
			var groups []string
			if channel != nil {
				groups = channel.GetGroups()
			}
			RecordBackedUpChannelEvent(ChannelDailySummaryEvent{
				ChannelID:   channelError.ChannelId,
				ChannelName: channelError.ChannelName,
				Groups:      groups,
				Action:      "auto_disabled",
				Reason:      reason,
				OccurredAt:  channelNotifyNow().Unix(),
			})
			common.SysLog(common.LogText("channel %q (#%d) disabled with active backup channels, queued for daily 14:00 summary", channelError.ChannelName, channelError.ChannelId))
		} else if !shouldNotifyChannelDisabled(channel, reason) {
			common.SysLog(common.LogText("channel %q (#%d) disabled transiently with active backup channels, skipping disabled notification", channelError.ChannelName, channelError.ChannelId))
		} else if monitorSetting := operation_setting.GetMonitorSetting(); monitorSetting.ChannelNotifyGraceMinutes > 0 {
			common.SysLog(common.LogText("channel %q (#%d) disabled notification deferred to digest (%d min grace)", channelError.ChannelName, channelError.ChannelId, monitorSetting.ChannelNotifyGraceMinutes))
		} else if monitorSetting.ChannelNotifyCooldownMinutes <= 0 && isChannelOutageAlreadyNotified(channel) {
			common.SysLog(common.LogText("channel %q (#%d) disabled notification already sent for current outage", channelError.ChannelName, channelError.ChannelId))
		} else if !consumeChannelNotifyCooldown(channelError.ChannelId, operation_setting.GetMonitorSetting().ChannelNotifyCooldownMinutes) {
			common.SysLog(common.LogText("channel %q (#%d) disabled notification suppressed by cooldown", channelError.ChannelName, channelError.ChannelId))
		} else {
			now := channelNotifyNow()
			item := ChannelAlertDigestItem{
				ChannelID:   channelError.ChannelId,
				ChannelName: channelError.ChannelName,
				Reason:      reason,
				DisabledAt:  now.Unix(),
			}
			if channel != nil {
				item.Groups = channel.GetGroups()
				item.UncoveredModels = model.FindGroupModelsWithoutEnabledChannel(channel.GetGroups(), channel.GetModels(), channel.Id, 4)
			}
			sentAdmins := NotifyChannelWatchersRich(formatNotifyType(channelError.ChannelId, common.ChannelStatusAutoDisabled), func(lang string) (string, string, string) {
				return RenderChannelDisabledEmail(lang, item, now)
			})
			if sentAdmins > 0 {
				markChannelsDigestNotified([]int{channelError.ChannelId}, now)
			}
		}
		if common.IsMasterNode && channel != nil {
			scheduledPlugins.disabled(channel, channelError.UsingKey, time.Now())
		}
	}
}

func EnableChannel(channelId int, usingKey string, channelName string) {
	ResetChannelFailureCount(channelId, usingKey)
	ClearChannelPendingDisable(channelId)
	channelrouting.ClearSoftDemotion(channelId)
	success := model.UpdateChannelStatus(channelId, usingKey, common.ChannelStatusEnabled, "")
	if success {
		monitorSetting := operation_setting.GetMonitorSetting()
		channelRecovered := false
		var recoveredChannel *model.Channel
		if channel, err := model.GetChannelById(channelId, true); err == nil && channel != nil && channel.Status == common.ChannelStatusEnabled {
			channelRecovered = true
			recoveredChannel = channel
		}
		if monitorSetting.ChannelNotifyCooldownMinutes <= 0 && channelRecovered {
			ClearChannelNotifyCooldown(channelId)
		}
		if channelHasBackupCoverage(recoveredChannel) {
			var groups []string
			if recoveredChannel != nil {
				groups = recoveredChannel.GetGroups()
			}
			RecordBackedUpChannelEvent(ChannelDailySummaryEvent{
				ChannelID:   channelId,
				ChannelName: channelName,
				Groups:      groups,
				Action:      "auto_enabled",
				OccurredAt:  channelNotifyNow().Unix(),
			})
			common.SysLog(common.LogText("channel %q (#%d) re-enabled with active backup channels, queued for daily 14:00 summary", channelName, channelId))
			return
		}
		if !monitorSetting.ChannelNotifyOnEnable {
			common.SysLog(common.LogText("channel %q (#%d) re-enabled, skipping recovery notification", channelName, channelId))
			return
		}
		if !consumeChannelNotifyCooldown(channelId, monitorSetting.ChannelNotifyCooldownMinutes) {
			common.SysLog(common.LogText("channel %q (#%d) recovery notification suppressed by cooldown", channelName, channelId))
			return
		}
		NotifyChannelWatchersRich(formatNotifyType(channelId, common.ChannelStatusEnabled), func(lang string) (string, string, string) {
			return RenderChannelEnabledEmail(lang, channelName, channelId, channelNotifyNow())
		})
		if monitorSetting.ChannelNotifyCooldownMinutes <= 0 && channelRecovered {
			ClearChannelNotifyCooldown(channelId)
		}
	}
}

func ShouldDisableChannel(err *types.NewAPIError) bool {
	if !common.AutomaticDisableChannelEnabled {
		return false
	}
	return matchesChannelDisableRule(err)
}

// An HTTP status alone is ambiguous. Only upstream billing codes or a
// standalone balance rejection count, never text echoed from a bad prompt.
func upstreamBalanceExhausted(err *types.NewAPIError) bool {
	if err == nil || RelayErrorSource(err) != "upstream" {
		return false
	}
	// Some OpenAI-compatible providers send only error.type, omitting code.
	detail, _ := err.RelayError.(types.OpenAIError)
	for _, label := range []string{string(err.GetErrorCode()), detail.Type} {
		switch strings.ToLower(strings.TrimSpace(label)) {
		case "insufficient_balance", "insufficient_quota", "billing_hard_limit_reached", "balance_exhausted", "insufficient_credits":
			return true
		}
	}
	switch strings.TrimRight(strings.ToLower(strings.TrimSpace(err.Error())), ".。!！") {
	case "insufficient balance", "insufficient account balance", "account balance exhausted", "your credit balance is too low", "余额不足", "账户余额不足", "账号余额不足", "上游账户余额不足", "上游余额不足":
		return true
	}
	return false
}

// matchesChannelDisableRule reports whether err matches a channel-level failure
// status code or disable keyword regardless of whether automatic channel
// disabling is currently enabled.
func matchesChannelDisableRule(err *types.NewAPIError) bool {
	if err == nil {
		return false
	}
	// Channel key and config errors fail for every request, so they disable.
	// Errors new-api raised itself never do: the request may not have reached
	// the upstream, and their message can carry client input that would
	// otherwise match a disable keyword.
	switch RelayErrorSource(err) {
	case "channel":
		return true
	case "local":
		return false
	}
	if upstreamBalanceExhausted(err) {
		return true
	}
	if types.IsSkipRetryError(err) {
		return false
	}
	if operation_setting.ShouldDisableByStatusCode(err.StatusCode) {
		return true
	}

	lowerMessage := strings.ToLower(err.Error())
	search, _ := AcSearch(lowerMessage, operation_setting.AutomaticDisableKeywords, true)
	return search
}

func ShouldEnableChannel(newAPIError *types.NewAPIError, status int) bool {
	if !common.AutomaticEnableChannelEnabled {
		return false
	}
	if newAPIError != nil {
		return false
	}
	if status != common.ChannelStatusAutoDisabled {
		return false
	}
	return true
}
