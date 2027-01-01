package common

import (
	"reflect"
	"slices"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/gin-gonic/gin"
)

// 只记录影响缓存的顶层字段名。大请求跳过字段比较，仍独立观察最终缓存键。
const promptCacheDiffLimit = 2 << 20
const promptCacheIngressKey = "relay_prompt_cache_ingress_fields"

var promptCacheFields = []string{
	"input", "messages", "instructions", "tools", "system", "contents", "system_instruction",
	promptCacheField, "prompt_cache_options", "prompt_cache_retention", "model", "reasoning",
	"previous_response_id", "conversation", "metadata",
}

func changedPromptCacheFields(storage common.BodyStorage, data []byte) []string {
	if storage == nil || storage.Size() > promptCacheDiffLimit || len(data) > promptCacheDiffLimit {
		return nil
	}
	before, err := common.ReadBodyJSONFields(storage, promptCacheFields...)
	if err != nil {
		return nil
	}
	after := ojson.GetManyBytes(data, promptCacheFields...)
	var changed []string
	for i, name := range promptCacheFields {
		left, right := before[i], after[i]
		// 插件和协议转换会重新编码未改动的对象；缺省与显式 null 仍有区别。
		if left.Raw != right.Raw && (left.Exists() != right.Exists() || !reflect.DeepEqual(left.Value(), right.Value())) {
			changed = append(changed, name)
		}
	}
	return changed
}

// RememberPromptCacheIngress 在插件替换并关闭入口存储前仅保留变更字段名，供各次重试共用。
func RememberPromptCacheIngress(c *gin.Context, storage common.BodyStorage, patched []byte) {
	if fields := changedPromptCacheFields(storage, patched); len(fields) != 0 {
		c.Set(promptCacheIngressKey, fields)
	}
}

// ObservePromptCacheFields 合并入口插件与本次转发的变化。透传不重复读取，诊断不触碰请求游标。
func (info *RelayInfo) ObservePromptCacheFields(c *gin.Context, data []byte) {
	if c == nil || !info.HasChannelMeta() || info.PromptCache == nil {
		return
	}
	fields := c.GetStringSlice(promptCacheIngressKey)
	if data != nil {
		stored, _ := c.Get(common.KeyBodyStorage)
		storage, _ := stored.(common.BodyStorage)
		outbound := changedPromptCacheFields(storage, data)
		if len(fields) == 0 {
			fields = outbound
		} else if len(outbound) != 0 {
			fields = slices.Clone(fields)
			for _, name := range outbound {
				if !slices.Contains(fields, name) {
					fields = append(fields, name)
				}
			}
		}
	}
	info.PromptCache.ChangedFields = fields
	if info.PromptCache.Source == "client" && slices.Contains(fields, promptCacheField) {
		info.PromptCache.Source = "override"
	}
}
