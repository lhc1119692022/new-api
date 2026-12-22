package model

import (
	"context"
	"slices"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
)

// Reasons are also ownership markers. A balance refresh must never undo a
// manual disable, a credential failure or an unrelated health decision.
const (
	ChannelStatusReasonSiteBudget      = "Upstream site balance exhausted (manual budget)"
	ChannelStatusReasonChannelBudget   = "Upstream channel balance exhausted (manual budget)"
	ChannelStatusReasonUpstreamBalance = "Upstream balance exhausted"
	ChannelStatusReasonEmptyBalance    = "Insufficient balance"
)

// DisabledForBalance distinguishes channels that need balance evidence from
// outages for which a successful connectivity probe is sufficient.
func (ch *Channel) DisabledForBalance() bool {
	if ch.Status != common.ChannelStatusAutoDisabled {
		return false
	}
	switch ch.GetOtherInfo()["status_reason"] {
	case ChannelStatusReasonSiteBudget, ChannelStatusReasonChannelBudget, ChannelStatusReasonUpstreamBalance, ChannelStatusReasonEmptyBalance:
		return true
	}
	return false
}

// The channel may still be enabled or have the aggregate all-keys reason.
// A successful probe of a different key cannot clear a billing rejection.
func (ch *Channel) balanceBlocksRecovery(index int) bool {
	if ch.DisabledForBalance() {
		return true
	}
	if !ch.ChannelInfo.IsMultiKey {
		return false
	}
	for i, reason := range ch.ChannelInfo.MultiKeyDisabledReason {
		if index >= 0 && index != i || ch.ChannelInfo.MultiKeyStatusList[i] != common.ChannelStatusAutoDisabled {
			continue
		}
		if reason == ChannelStatusReasonUpstreamBalance || reason == ChannelStatusReasonEmptyBalance {
			return true
		}
	}
	return false
}

// ReconcileManualBalances covers pre-existing stopped routes even when no
// requests arrive and remote polling is turned off.
func ReconcileManualBalances() {
	reconcileManualBalances("", 0)
}

func reconcileManualBalances(site string, id int) {
	if !common.AutomaticDisableChannelEnabled && !common.AutomaticEnableChannelEnabled {
		return
	}
	cfg := operation_setting.GetUpstreamBalanceSettingSnapshot()
	if len(cfg.Sites) == 0 && len(cfg.Channels) == 0 {
		return
	}
	siteUsage, channelUsage, err := ApplyManualBudgetUsage(&cfg)
	if err != nil {
		common.SysError(common.LogText("failed to reconcile upstream balance: channel_id=%d, error=%v", id, err))
		return
	}
	if len(siteUsage) == 0 && len(channelUsage) == 0 {
		return
	}
	var channels []Channel
	query := DB.Select("id", "type", "base_url", "status", "auto_ban", "other_info").
		Where("auto_ban = ? AND status IN ?", 1, []int{common.ChannelStatusEnabled, common.ChannelStatusAutoDisabled})
	if id > 0 {
		query = query.Where("id = ?", id)
	}
	if err := query.Find(&channels).Error; err != nil {
		common.SysError(common.LogText("failed to reconcile upstream balance: channel_id=%d, error=%v", id, err))
		return
	}
	for i := range channels {
		ch := &channels[i]
		if site != "" && site != ch.UpstreamSiteKey() {
			continue
		}
		// Hints only reduce the number of locks. A transition always reads
		// both active counters again from the database under the row lock.
		if ch.Status == common.ChannelStatusEnabled {
			if !common.AutomaticDisableChannelEnabled || !manualBudgetBlocked(ch) {
				continue
			}
		} else {
			reason := ch.GetOtherInfo()["status_reason"]
			if !common.AutomaticEnableChannelEnabled || (reason != ChannelStatusReasonSiteBudget && reason != ChannelStatusReasonChannelBudget) || manualBudgetBlocked(ch) {
				continue
			}
		}
		if err := ReconcileChannelBalance(context.Background(), ch, nil); err != nil {
			common.SysError(common.LogText("failed to reconcile upstream balance: channel_id=%d, error=%v", ch.Id, err))
		}
	}
}

// DisableForUpstreamBalance applies a relay rejection to the credential that
// actually failed. A late response must not disable a replacement key or an
// entire pool when the failed key is unknown.
func DisableForUpstreamBalance(id int, usingKey string, multi bool) (bool, error) {
	changed := false
	_, err := updateChannelStateLocked(context.Background(), id, func(_ *gorm.DB, ch *Channel) error {
		if !common.AutomaticDisableChannelEnabled || !ch.GetAutoBan() || ch.Status != common.ChannelStatusEnabled || ch.ChannelInfo.IsMultiKey != multi {
			return nil
		}
		index := 0
		if multi {
			if usingKey == "" {
				return nil
			}
			index = slices.Index(ch.GetKeys(), usingKey)
		} else if usingKey != "" && ch.Key != usingKey {
			return nil
		}
		changed = SetScheduledChannelKeyStatus(ch, index, common.ChannelStatusAutoDisabled, ChannelStatusReasonUpstreamBalance)
		if changed && ch.Status == common.ChannelStatusAutoDisabled {
			info := ch.GetOtherInfo()
			ClearChannelRecoveryBackoffInfo(info)
			ch.SetOtherInfo(info)
		}
		return nil
	})
	return changed && err == nil, err
}

// ReconcileChannelBalance accepts only a fresh, unrounded single-key balance
// result. With nil evidence it reconciles manual budgets alone. A site budget
// covers the entire channel, without changing individual key status lists.
func ReconcileChannelBalance(ctx context.Context, observed *Channel, available *bool) error {
	var changed bool
	var reason string
	stored, err := updateChannelStateLocked(ctx, observed.Id, func(tx *gorm.DB, ch *Channel) error {
		if !ch.GetAutoBan() || ch.Status != observed.Status || ch.UpstreamSiteKey() != observed.UpstreamSiteKey() {
			return nil
		}
		if available != nil && (ch.ChannelInfo.IsMultiKey || ch.Key != observed.Key || ch.Type != observed.Type) {
			return nil
		}
		budgets := manualBudgets(ch.UpstreamSiteKey(), ch.Id)
		blockedBy, err := manualBudgetStatus(tx, budgets, true)
		if err != nil && blockedBy == "" {
			return err
		}
		info := ch.GetOtherInfo()
		switch ch.Status {
		case common.ChannelStatusEnabled:
			if !common.AutomaticDisableChannelEnabled {
				return nil
			}
			reason = blockedBy
			if available != nil && !*available {
				reason = ChannelStatusReasonUpstreamBalance
			}
			if reason == "" {
				return nil
			}
			ch.Status = common.ChannelStatusAutoDisabled
		case common.ChannelStatusAutoDisabled:
			if !common.AutomaticEnableChannelEnabled || blockedBy != "" || (available != nil && !*available) {
				return nil
			}
			// Removing a setting or losing access to the upstream is not
			// evidence that the exhausted account has been replenished.
			switch info["status_reason"] {
			case ChannelStatusReasonSiteBudget:
				if budgets[0].key == "" {
					return nil
				}
			case ChannelStatusReasonChannelBudget:
				if budgets[1].key == "" {
					return nil
				}
			case ChannelStatusReasonUpstreamBalance, ChannelStatusReasonEmptyBalance:
				if available == nil {
					return nil
				}
			default:
				return nil
			}
			if ch.ChannelInfo.IsMultiKey && !hasEnabledMultiKey(len(ch.GetKeys()), ch.ChannelInfo.MultiKeyStatusList) {
				return nil
			}
			ch.Status = common.ChannelStatusEnabled
			ClearChannelAlertNotifiedInfo(info)
		default:
			return nil
		}
		ClearChannelRecoveryBackoffInfo(info)
		info["status_reason"], info["status_time"] = reason, common.GetTimestamp()
		ch.SetOtherInfo(info)
		changed = true
		return nil
	})
	if err == nil && changed {
		common.SysLog(common.LogText("upstream balance status changed: channel_id=%d, status=%d, reason=%s", stored.Id, stored.Status, reason))
	}
	return err
}
