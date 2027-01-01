package openai

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
)

func applyUsagePostProcessing(info *relaycommon.RelayInfo, usage *dto.Usage, responseBody []byte) {
	if info == nil || usage == nil || usage.PromptTokensDetails.CachedTokens > 0 {
		return
	}

	details := &usage.PromptTokensDetails
	details.CachedTokens = 0
	if info.ChannelType == constant.ChannelTypeDeepSeek && usage.PromptCacheHitTokens > 0 {
		details.CachedTokens = usage.PromptCacheHitTokens
		return
	}
	if input := usage.InputTokensDetails; input != nil {
		if input.CachedTokens > 0 {
			details.CachedTokens = input.CachedTokens
			return
		}
		details.CacheReadZeroReported = details.CacheReadZeroReported || input.CacheReadZeroReported
	}
	var tokens int
	var reported bool
	switch info.ChannelType {
	case constant.ChannelTypeMoonshot:
		tokens, reported = extractMoonshotCachedTokensFromBody(responseBody)
	case constant.ChannelTypeOpenAI:
		tokens, reported = extractLlamaCachedTokensFromBody(responseBody)
	}
	if reported && tokens > 0 {
		details.CachedTokens = tokens
		return
	}
	// 兼容网关的占位零不能覆盖其他位置已有的正数。
	details.CacheReadZeroReported = details.CacheReadZeroReported || reported && tokens == 0
	if tokens, ok := extractCachedTokensFromBody(responseBody); ok {
		details.CachedTokens = tokens
		details.CacheReadZeroReported = details.CacheReadZeroReported || tokens == 0
	}
	if details.CachedTokens == 0 && usage.PromptCacheHitTokens > 0 {
		details.CachedTokens = usage.PromptCacheHitTokens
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
