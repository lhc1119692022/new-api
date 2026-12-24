package model

import (
	"math"
	"slices"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// A legacy scalar alone cannot identify the original payer or the price.
// Require one matching submission, with no possible recalibration or price
// change since submission. Legacy free/grant purchases did not debit cash.
func legacyManualCharge(t *Task, ch *Channel) (*manualTaskCharge, error) {
	if t.SubmitTime <= 0 || t.TaskID == "" {
		return nil, nil
	}
	var logs []Log
	err := LOG_DB.Where("user_id = ? AND channel_id = ? AND created_at >= ? AND type IN ?", t.UserId, ch.Id, t.SubmitTime, []int{LogTypeConsume, LogTypeRefund}).
		Where("other LIKE ?", "%"+t.TaskID+"%").Limit(2).Find(&logs).Error
	if err != nil || len(logs) != 1 || logs[0].Type != LogTypeConsume {
		return nil, err
	}
	log := logs[0]
	var meta struct {
		procurementLog
		IsTask bool `json:"is_task"`
	}
	if common.UnmarshalJsonStr(log.Other, &meta) != nil || !meta.IsTask || meta.TaskID != t.TaskID || meta.adjustment() || log.Quota != t.Quota {
		return nil, nil
	}
	var changes int64
	err = LOG_DB.Model(&AuditLog{}).Where("success = ? AND created_at >= ? AND action IN ?", true, t.SubmitTime, []string{
		"option.upstream_balance_update", "option.profit_analytics_update", "option.profit_price_sync", "option.update", "channel.update",
	}).Count(&changes).Error
	if err != nil || changes != 0 {
		return nil, err
	}
	charge := &manualTaskCharge{Source: "procurement", keySuffix: manualTaskSuffix(ch.Id, t.TaskID)}
	cost, known := calculateUpstreamCost(ch, UpstreamCostEvent{
		ChannelID: ch.Id, ModelName: log.ModelName, UseGroup: log.Group, Quota: log.Quota,
		OtherJSON: log.Other, PromptTokens: log.PromptTokens, CompletionTokens: log.CompletionTokens,
	}, nil, charge)
	if !known || !(cost > 0 && cost <= operation_setting.MaxUpstreamCNYThreshold) {
		return nil, nil
	}
	charge.Amount = int64(math.Round(cost * microsPerCNY))
	return charge, nil
}

// MigrateManualTaskReceipts attaches outstanding debits without spending again.
// The marker and receipts commit together: a later boot must never resurrect
// a receipt that was consumed or invalidated by a new calibration.
func MigrateManualTaskReceipts() error {
	marker := Option{Key: manualSpentPrefix + "legacy-task-receipts-v1", Value: "1"}
	var done int64
	if err := DB.Model(&Option{}).Where(&Option{Key: marker.Key}).Count(&done).Error; err != nil || done != 0 {
		return err
	}
	var tasks []Task
	if err := DB.Select("id", "user_id", "channel_id", "submit_time", "task_id", "quota").
		Where("status NOT IN ? AND (platform IS NULL OR platform <> ?)", []string{TaskStatusFailure, TaskStatusSuccess}, constant.TaskPlatformOpenAIImage).
		Order("id").Find(&tasks).Error; err != nil {
		return err
	}
	type candidate struct {
		id     int64
		charge *manualTaskCharge
	}
	byScope := make(map[string][]candidate)
	var keys []string
	for i := range tasks {
		t := &tasks[i]
		var ch Channel
		result := DB.Where("id = ?", t.ChannelId).Limit(1).Find(&ch)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			continue
		}
		budgets := manualBudgets(ch.UpstreamSiteKey(), ch.Id)
		if budgets[0].key == "" && budgets[1].key == "" {
			continue
		}
		charge, err := legacyManualCharge(t, &ch)
		if err != nil {
			return err
		}
		if charge == nil || charge.Amount == 0 {
			common.SysError(common.LogText("legacy upstream debit needs manual reconciliation: task_row=%d, channel_id=%d", t.ID, ch.Id))
			continue
		}
		for _, b := range budgets {
			if b.key != "" {
				if byScope[b.key] == nil {
					keys = append(keys, b.key)
				}
				byScope[b.key] = append(byScope[b.key], candidate{t.ID, charge})
			}
		}
	}
	slices.Sort(keys)
	return DB.Transaction(func(tx *gorm.DB) error {
		created := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&marker)
		if created.Error != nil || created.RowsAffected == 0 {
			return created.Error
		}
		for _, key := range keys {
			var rows []Option
			if err := lockForUpdate(tx).Where(clause.IN{Column: clause.Column{Name: "key"}, Values: []any{key, key + historySuffix}}).Find(&rows).Error; err != nil {
				return err
			}
			if len(rows) != 1 || rows[0].Key != key {
				continue
			}
			remaining, err := readManualSpent(rows[0])
			if err != nil {
				return err
			}
			seen := make(map[string]bool)
			for _, c := range byScope[key] {
				if seen[c.charge.keySuffix] || c.charge.Amount > remaining {
					remaining = -1
					break
				}
				seen[c.charge.keySuffix] = true
				remaining -= c.charge.Amount
			}
			if remaining < 0 {
				common.SysError(common.LogText("inconsistent legacy upstream debit total; manual reconciliation required: task_row=%d", byScope[key][0].id))
				continue
			}
			for _, c := range byScope[key] {
				var task Task
				if err := lockForUpdate(tx).Select("status").Where("id = ?", c.id).Take(&task).Error; err != nil {
					return err
				}
				if task.Status == TaskStatusSuccess || task.Status == TaskStatusFailure {
					continue
				}
				if _, _, err := c.charge.apply(tx, key, nil, &ManualBalanceEvent{Source: c.charge.Source}, c.charge.Amount); err != nil {
					return err
				}
			}
		}
		return nil
	})
}
