package openai

import (
	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
)

func applyUsagePostProcessing(info *relaycommon.RelayInfo, usage *dto.Usage, responseBody []byte) {
	if info == nil || usage == nil || usage.PromptTokensDetails.CachedTokens != 0 {
		return
	}

	details := &usage.PromptTokensDetails
	switch info.ChannelType {
	case constant.ChannelTypeDeepSeek:
		details.CachedTokens = usage.PromptCacheHitTokens
		if details.CachedTokens == 0 && ojson.GetBytes(responseBody, "usage.prompt_cache_hit_tokens").Raw == "0" {
			details.CacheReadZeroReported = true
		}
	case constant.ChannelTypeZhipu_v4, constant.ChannelTypeMoonshot:
		if input := usage.InputTokensDetails; input != nil {
			if input.CachedTokens > 0 {
				details.CachedTokens = input.CachedTokens
				return
			}
			details.CacheReadZeroReported = details.CacheReadZeroReported || input.CacheReadZeroReported
		}
		if info.ChannelType == constant.ChannelTypeMoonshot {
			// choice 中的零值是有效读数，但不能阻止后续正数或顶层用量回退。
			if tokens, ok := extractMoonshotCachedTokensFromBody(responseBody); ok {
				if tokens > 0 {
					details.CachedTokens = tokens
					return
				}
				details.CacheReadZeroReported = true
			}
		}
		if tokens, ok := extractCachedTokensFromBody(responseBody); ok {
			details.CachedTokens = tokens
			details.CacheReadZeroReported = details.CacheReadZeroReported || tokens == 0
		}
		if details.CachedTokens == 0 && usage.PromptCacheHitTokens > 0 {
			details.CachedTokens = usage.PromptCacheHitTokens
		}
	case constant.ChannelTypeOpenAI:
		if tokens, ok := extractLlamaCachedTokensFromBody(responseBody); ok {
			details.CachedTokens = tokens
			details.CacheReadZeroReported = details.CacheReadZeroReported || tokens == 0
		}
	}
}

func extractCachedTokensFromBody(body []byte) (int, bool) {
	if len(body) == 0 {
		return 0, false
	}

	var payload struct {
		Usage struct {
			PromptTokensDetails struct {
				CachedTokens *int `json:"cached_tokens"`
			} `json:"prompt_tokens_details"`
			CachedTokens         *int `json:"cached_tokens"`
			PromptCacheHitTokens *int `json:"prompt_cache_hit_tokens"`
		} `json:"usage"`
	}

	if err := common.Unmarshal(body, &payload); err != nil {
		return 0, false
	}

	// 兼容网关可能把未使用的标准字段填零；保留首个正数，全部为零才算零命中。
	zeroReported := false
	for _, tokens := range []*int{payload.Usage.PromptTokensDetails.CachedTokens, payload.Usage.CachedTokens, payload.Usage.PromptCacheHitTokens} {
		if tokens == nil {
			continue
		}
		if *tokens > 0 {
			return *tokens, true
		}
		zeroReported = zeroReported || *tokens == 0
	}
	return 0, zeroReported
}

// extractMoonshotCachedTokensFromBody 从Moonshot的非标准位置提取cached_tokens
// Moonshot的流式响应格式: {"choices":[{"usage":{"cached_tokens":111}}]}
func extractMoonshotCachedTokensFromBody(body []byte) (int, bool) {
	if len(body) == 0 {
		return 0, false
	}

	var payload struct {
		Choices []struct {
			Usage struct {
				CachedTokens *int `json:"cached_tokens"`
			} `json:"usage"`
		} `json:"choices"`
	}

	if err := common.Unmarshal(body, &payload); err != nil {
		return 0, false
	}

	zeroReported := false
	for _, choice := range payload.Choices {
		if tokens := choice.Usage.CachedTokens; tokens != nil {
			if *tokens > 0 {
				return *tokens, true
			}
			zeroReported = zeroReported || *tokens == 0
		}
	}

	return 0, zeroReported
}

// extractLlamaCachedTokensFromBody 从llama.cpp的非标准位置提取cache_n
func extractLlamaCachedTokensFromBody(body []byte) (int, bool) {
	if len(body) == 0 {
		return 0, false
	}

	var payload struct {
		Timings struct {
			CachedTokens *int `json:"cache_n"`
		} `json:"timings"`
	}

	if err := common.Unmarshal(body, &payload); err != nil {
		return 0, false
	}

	if payload.Timings.CachedTokens == nil {
		return 0, false
	}
	return *payload.Timings.CachedTokens, true
}
