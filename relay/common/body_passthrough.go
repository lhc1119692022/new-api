package common

import (
	"github.com/QuantumNous/new-api/constant"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/model_setting"
)

// PassThroughBody also supports checking a configured route before an attempt is initialized.
func (info *RelayInfo) PassThroughBody() bool {
	global := model_setting.GetGlobalSettings().PassThroughRequestEnabled
	if !info.HasChannelMeta() {
		return global
	}
	if info.requiresBodyRewrite {
		return false
	}
	if global || info.ChannelSetting.PassThroughBodyEnabled {
		return true
	}
	if constant.IsAdvancedCustomChannel(info.ChannelType) && info.RequestURLPath != "" {
		route, ok := info.ChannelOtherSettings.AdvancedCustom.MatchPathForModel(info.RequestURLPath, info.OriginModelName)
		return ok && route.PassThroughBodyEnabled && route.SupportsPassThroughBody()
	}
	return false
}

// RequireBodyRewrite cannot be undone by the global switch. ChannelMeta is
// rebuilt on retry, so the next channel still gets its own raw-body decision.
func (info *RelayInfo) RequireBodyRewrite() {
	info.requiresBodyRewrite = true
	info.ChannelSetting.PassThroughBodyEnabled = false
	info.ReasoningEffort = reasoningEffortFromRequest(info.Request)
}

func (info *RelayInfo) needsInferenceAdaptation() bool {
	format := info.RelayFormat
	switch format {
	case types.RelayFormatEmbedding, types.RelayFormatRerank:
		return dto.HasParamOverride(info.ParamOverride) || (format == types.RelayFormatEmbedding && info.ApiType == constant.APITypeGemini)
	case types.RelayFormatOpenAI, types.RelayFormatClaude, types.RelayFormatGemini,
		types.RelayFormatOpenAIResponses, types.RelayFormatOpenAIResponsesCompaction:
	default:
		return false
	}
	if info.ChannelSetting.SystemPrompt != "" || dto.HasParamOverride(info.ParamOverride) {
		return true
	}
	// Custom converters are resolved by the actual matched route in InitChannelMeta.
	switch info.ApiType {
	case constant.APITypeAdvancedCustom, constant.APITypeProviderPlugin, constant.APITypeSub2API, constant.APITypeNewAPI:
		return false
	case constant.APITypeGemini:
		return format != types.RelayFormatGemini
	case constant.APITypeAnthropic, constant.APITypeAws:
		return format != types.RelayFormatClaude
	case constant.APITypeVertexAi:
		// The Vertex adaptor selects a provider-specific body by model.
		return true
	case constant.APITypeCodex:
		return format != types.RelayFormatOpenAIResponses && format != types.RelayFormatOpenAIResponsesCompaction
	case constant.APITypeOllama:
		return format == types.RelayFormatGemini || (format == types.RelayFormatOpenAI &&
			(info.RelayMode == relayconstant.RelayModeCompletions || !info.ChannelOtherSettings.OllamaOpenAIChat))
	case constant.APITypeZhipuV4:
		return format == types.RelayFormatOpenAI || format == types.RelayFormatGemini
	case constant.APITypeMoonshot, constant.APITypeDeepSeek, constant.APITypeMiniMax:
		return format == types.RelayFormatGemini
	case constant.APITypeAli, constant.APITypeCloudflare, constant.APITypePerplexity:
		return format != types.RelayFormatOpenAIResponses
	case constant.APITypeBaidu, constant.APITypeZhipu, constant.APITypeTencent, constant.APITypeCohere,
		constant.APITypeDify, constant.APITypeCoze, constant.APITypeMistral:
		return true
	default:
		return format == types.RelayFormatClaude || format == types.RelayFormatGemini
	}
}
