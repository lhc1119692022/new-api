package openai

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestCacheReadAvailabilityForCompatibleChannels(t *testing.T) {
	for _, tc := range []struct {
		name     string
		channel  int
		body     string
		tokens   int
		reported bool
	}{
		{"deepseek", constant.ChannelTypeDeepSeek, `{"usage":{"prompt_cache_hit_tokens":0}}`, 0, true},
		{"deepseek missing", constant.ChannelTypeDeepSeek, `{"usage":{"prompt_tokens":16000}}`, 0, false},
		{"deepseek positive", constant.ChannelTypeDeepSeek, `{"usage":{"prompt_cache_hit_tokens":100}}`, 100, true},
		{"zhipu", constant.ChannelTypeZhipu_v4, `{"usage":{"cached_tokens":0}}`, 0, true},
		{"zhipu input", constant.ChannelTypeZhipu_v4, `{"usage":{"input_tokens_details":{"cached_tokens":0}}}`, 0, true},
		{"zhipu null", constant.ChannelTypeZhipu_v4, `{"usage":{"cached_tokens":null}}`, 0, false},
		{"zhipu zero before positive", constant.ChannelTypeZhipu_v4, `{"usage":{"prompt_tokens_details":{"cached_tokens":0},"cached_tokens":500,"prompt_cache_hit_tokens":300}}`, 500, true},
		{"moonshot two zeros before hit", constant.ChannelTypeMoonshot, `{"usage":{"prompt_tokens_details":{"cached_tokens":0},"cached_tokens":0,"prompt_cache_hit_tokens":300}}`, 300, true},
		{"moonshot standard positive wins", constant.ChannelTypeMoonshot, `{"usage":{"prompt_tokens_details":{"cached_tokens":500},"cached_tokens":100}}`, 500, true},
		{"moonshot", constant.ChannelTypeMoonshot, `{"choices":[{"usage":{"cached_tokens":0}}]}`, 0, true},
		{"moonshot missing", constant.ChannelTypeMoonshot, `{"choices":[{"usage":{}}]}`, 0, false},
		{"moonshot subsequent choice", constant.ChannelTypeMoonshot, `{"choices":[{"usage":{"cached_tokens":0}},{"usage":{"cached_tokens":100}}]}`, 100, true},
		{"moonshot fallback", constant.ChannelTypeMoonshot, `{"choices":[{"usage":{"cached_tokens":0}}],"usage":{"cached_tokens":100}}`, 100, true},
		{"chat input details", constant.ChannelTypeOpenAI, `{"usage":{"input_tokens_details":{"cached_tokens":1}}}`, 1, true},
		{"chat input zero", constant.ChannelTypeOpenAI, `{"usage":{"input_tokens_details":{"cached_tokens":0}}}`, 0, true},
		{"chat hit alias", constant.ChannelTypeOpenAI, `{"usage":{"prompt_cache_hit_tokens":150}}`, 150, true},
		{"chat hit zero", constant.ChannelTypeOpenAI, `{"usage":{"prompt_cache_hit_tokens":0}}`, 0, true},
		{"chat cached alias", constant.ChannelTypeOpenAI, `{"usage":{"cached_tokens":150}}`, 150, true},
		{"chat missing", constant.ChannelTypeOpenAI, `{"usage":{"cached_tokens":null}}`, 0, false},
		{"chat precedence", constant.ChannelTypeOpenAI, `{"usage":{"prompt_tokens_details":{"cached_tokens":1},"cached_tokens":500,"prompt_cache_hit_tokens":300}}`, 1, true},
		{"chat hit negative", constant.ChannelTypeOpenAI, `{"usage":{"prompt_cache_hit_tokens":-3}}`, 0, false},
		{"llama", constant.ChannelTypeOpenAI, `{"timings":{"cache_n":0}}`, 0, true},
		{"llama absent", constant.ChannelTypeOpenAI, `{"timings":{}}`, 0, false},
		{"standard wins", constant.ChannelTypeOpenAI, `{"timings":{"cache_n":0},"usage":{"prompt_tokens_details":{"cached_tokens":100}}}`, 100, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var response struct {
				Usage dto.Usage `json:"usage"`
			}
			require.NoError(t, common.UnmarshalJsonStr(tc.body, &response))
			info := &relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{ChannelType: tc.channel}}
			applyUsagePostProcessing(info, &response.Usage, []byte(tc.body))
			details := response.Usage.PromptTokensDetails
			assert.Equal(t, tc.tokens, details.CachedTokens)
			assert.Equal(t, tc.reported, details.CacheReadZeroReported || details.CachedTokens > 0)
		})
	}
}
