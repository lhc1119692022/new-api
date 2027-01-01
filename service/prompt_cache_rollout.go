package service

import (
	"errors"
	"strings"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
)

// RolloutPromptCache 为已有文本渠道执行一次显式批量操作，后续启动不会覆盖管理员的选择。
// 空版本只预览。模型目录查询在渠道事务外完成，以免占用锁或重复借用 SQLite 连接。
func RolloutPromptCache(expected string) (*model.PromptCachePlan, error) {
	abilities, err := model.GetAllEnableAbilityWithChannels()
	if err != nil {
		return nil, err
	}
	models := make(map[string]struct{})
	for _, ability := range abilities {
		models[ability.Model] = struct{}{}
	}
	textInferenceModels(models)
	plan, err := model.BatchEnablePromptCache(relaycommon.PromptCacheChannelTypes(), expected, func(ch model.Channel, active []string) (string, error) {
		info := relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{ChannelType: ch.Type}}
		raw := "{}"
		if ch.Setting != nil && strings.TrimSpace(*ch.Setting) != "" {
			raw = *ch.Setting
		}
		// GetSetting 会修复损坏的配置，预览和回滚前都不应有此副作用。
		if !strings.HasPrefix(strings.TrimSpace(raw), "{") || common.UnmarshalJsonStr(raw, &info.ChannelSetting) != nil {
			return "", errors.New("invalid channel settings")
		}
		if ch.Type == constant.ChannelTypeAdvancedCustom && ch.OtherSettings != "" {
			if common.UnmarshalJsonStr(ch.OtherSettings, &info.ChannelOtherSettings) != nil {
				return "", errors.New("invalid custom routes")
			}
		}
		for _, name := range active {
			if _, ok := models[name]; !ok {
				continue
			}
			info.OriginModelName = name
			if !info.CanEnablePromptCache() {
				continue
			}
			doc := ojson.NewDoc([]byte(raw))
			if err := relaycommon.SetJSONMember(doc, "", "responses_cache_key_enabled", true); err != nil {
				return "", errors.New("cannot update prompt cache flag")
			}
			return string(doc.Bytes()), nil
		}
		return "", nil
	})
	if err != nil {
		return nil, err
	}
	if plan.Applied && len(plan.IDs) > 0 {
		model.InitChannelCache()
	}
	return plan, nil
}
