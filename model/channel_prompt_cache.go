package model

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"slices"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// PromptCachePlan 只输出可复核的变更编号，不返回渠道配置或凭据。
type PromptCachePlan struct {
	Version string `json:"version"`
	IDs     []int  `json:"ids"`
	Applied bool   `json:"applied"`
}

// BatchEnablePromptCache 先预览，写入时锁定同一批渠道并重新检查。只改 setting，
// 不重建能力表，避免重新启用被移除的路由。回调只使用已准备好的模型信息。
func BatchEnablePromptCache(kinds []int, expected string, patch func(Channel, []string) (string, error)) (*PromptCachePlan, error) {
	plan := &PromptCachePlan{IDs: []int{}}
	err := DB.Session(&gorm.Session{Logger: logger.Discard}).Transaction(func(tx *gorm.DB) error {
		read := tx
		if expected != "" {
			read = lockForUpdate(tx)
		}
		var channels []Channel
		if err := channelsByType(read, kinds).Select("id", "type", "models", "group", "setting", "settings").
			Where("status = ?", common.ChannelStatusEnabled).Order("id").Find(&channels).Error; err != nil {
			return err
		}
		abilities, err := enabledAbilitiesWithChannels(tx)
		if err != nil {
			return err
		}
		byChannel := make(map[int][]Ability)
		for _, a := range abilities {
			byChannel[a.ChannelId] = append(byChannel[a.ChannelId], a.Ability)
		}
		digest := sha256.New()
		changes := make(map[int]string)
		for _, ch := range channels {
			models, groups := ch.GetModels(), ch.GetGroups()
			var active []string
			for _, a := range byChannel[ch.Id] {
				if slices.Contains(models, a.Model) && slices.Contains(groups, a.Group) {
					active = append(active, a.Model)
				}
			}
			if len(active) == 0 {
				continue
			}
			slices.Sort(active)
			next, err := patch(ch, slices.Compact(active))
			if err != nil {
				return fmt.Errorf("channel #%d: %w", ch.Id, err)
			}
			if next == "" {
				continue
			}
			plan.IDs = append(plan.IDs, ch.Id)
			changes[ch.Id] = next
			fmt.Fprintf(digest, "%d:%d:%q:%q:%q:%q\n", ch.Id, ch.Type, ch.Models, ch.Group, ch.OtherSettings, next)
		}
		plan.Version = fmt.Sprintf("%x", digest.Sum(nil))
		if expected == "" {
			return nil
		}
		if expected != plan.Version {
			return errors.New("channel selection changed since preview")
		}
		if len(plan.IDs) == 0 {
			return nil
		}
		for _, id := range plan.IDs {
			result := tx.Model(&Channel{}).Where("id = ? AND status = ?", id, common.ChannelStatusEnabled).UpdateColumn("setting", changes[id])
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return fmt.Errorf("channel #%d changed during rollout", id)
			}
		}
		return bumpSyncTopic(tx, SyncTopicChannels)
	})
	if err != nil {
		return nil, err
	}
	plan.Applied = expected != ""
	return plan, nil
}
