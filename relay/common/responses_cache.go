package common

import (
	"fmt"
	"slices"
	"strings"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/relayconvert"
	"github.com/QuantumNous/new-api/relaykit/types"
)

const promptCacheField = "prompt_cache_key"

// PromptCacheDiagnostic is per attempt. Raw session and cache keys must not reach logs.
type PromptCacheDiagnostic struct {
	Enabled       bool     `json:"enabled"`
	Source        string   `json:"source"`
	Header        string   `json:"header,omitempty"`
	Fingerprint   string   `json:"fingerprint,omitempty"`
	ChangedFields []string `json:"changed_fields,omitempty"`
}

// PromptCacheChannelTypes is shared by the rollout and the per-attempt wire guard.
func PromptCacheChannelTypes() []int {
	return []int{constant.ChannelTypeOpenAI, constant.ChannelTypeNewAPI, constant.ChannelTypeSub2API, constant.ChannelTypeAdvancedCustom}
}

// CanEnablePromptCache checks an enabled text model without changing any request.
// A custom route may serve a different protocol from its advertised entry point.
func (info RelayInfo) CanEnablePromptCache() bool {
	if info.PassThroughBody() || !info.HasChannelMeta() || info.ChannelSetting.ResponsesCacheKeyEnabled {
		return false
	}
	if info.ChannelType != constant.ChannelTypeAdvancedCustom {
		info.RelayFormat, info.RelayMode = types.RelayFormatOpenAI, relayconstant.RelayModeChatCompletions
		return info.supportsPromptCache()
	}
	config := info.ChannelOtherSettings.AdvancedCustom
	if config == nil {
		return false
	}
	for _, candidate := range config.Routes {
		info.RequestURLPath = strings.ReplaceAll(candidate.IncomingPath, "{model}", info.OriginModelName)
		route, ok := config.MatchPathForModel(info.RequestURLPath, info.OriginModelName)
		if !ok || info.PassThroughBody() {
			continue
		}
		info.RelayMode = relayconstant.Path2RelayMode(info.RequestURLPath)
		if route.IsNative() {
			switch info.RelayMode {
			case relayconstant.RelayModeChatCompletions:
				info.RelayFormat = types.RelayFormatOpenAI
			case relayconstant.RelayModeResponses, relayconstant.RelayModeResponsesCompact:
				info.RelayFormat = types.RelayFormatOpenAIResponses
			default:
				continue
			}
			info.FinalRequestRelayFormat = info.RelayFormat
		} else if converter, found := relayconvert.LookupRequestConverter(route.Converter); found {
			info.RelayFormat, info.FinalRequestRelayFormat = converter.From, converter.To
		} else {
			continue
		}
		if info.supportsPromptCache() {
			return true
		}
	}
	return false
}

// The persisted opt-in predates Chat support. Only OpenAI text targets accept
// this field, even when other protocols share the same channel or adaptor.
func (info *RelayInfo) supportsPromptCache() bool {
	if !slices.Contains(PromptCacheChannelTypes(), info.GetChannelType()) {
		return false
	}
	switch info.GetFinalRequestRelayFormat() {
	case types.RelayFormatOpenAIResponses, types.RelayFormatOpenAIResponsesCompaction:
		return true
	case types.RelayFormatOpenAI:
		// Legacy completions, moderation and embeddings can share the Chat DTO.
		return info.RelayMode == relayconstant.RelayModeChatCompletions ||
			info.RelayFormat == types.RelayFormatClaude || info.RelayFormat == types.RelayFormatGemini ||
			info.RelayFormat == types.RelayFormatOpenAIResponses
	}
	return false
}

func (info *RelayInfo) recordPromptCache(source, header, key string) {
	enabled := info.ChannelSetting.ResponsesCacheKeyEnabled
	if key == "" {
		info.PromptCache = &PromptCacheDiagnostic{Enabled: enabled, Source: "missing", Header: header}
		return
	}
	fingerprint := common.GenerateHMAC("responses-cache-log:v1:" + key)[:12]
	if info.PromptCache != nil && info.PromptCache.Fingerprint == fingerprint {
		return
	}
	info.PromptCache = &PromptCacheDiagnostic{Enabled: enabled, Source: source, Header: header, Fingerprint: fingerprint}
}

// ObserveRawPromptCache never decodes the full passthrough body or changes its cursor.
func (info *RelayInfo) ObserveRawPromptCache(storage common.BodyStorage) {
	if !info.supportsPromptCache() {
		return
	}
	// A diagnostics-only read failure must not reject a replayable request.
	if key, err := common.ReadBodyJSONString(storage, promptCacheField); err == nil {
		info.recordPromptCache("client", "", key)
	}
}

// FillResponsesCacheKey runs on the outgoing copy only. The original body and
// the affinity key used to select the channel must survive retries unchanged.
func (info *RelayInfo) FillResponsesCacheKey(data []byte) ([]byte, error) {
	if !info.supportsPromptCache() || info.PromptCache != nil {
		return data, nil
	}
	if !info.ChannelSetting.ResponsesCacheKeyEnabled {
		info.recordPromptCache("client", "", common.JSONStringField(ojson.GetBytes(data, promptCacheField)))
		return data, nil
	}
	var header, fallback string
	if !info.passthroughRequested && !info.PassThroughBody() && info.UserId > 0 && info.TokenId > 0 && info.OriginModelName != "" {
		var session string
		header, session = info.promptCacheSession()
		if session != "" {
			// Scope to the public model, not an attempt's upstream alias. Quoting
			// prevents separators in a model or session from changing its scope.
			fallback = common.GenerateHMAC(fmt.Sprintf("responses-cache:v1:%d:%d:%q:%q", info.UserId, info.TokenId, info.OriginModelName, session))
		}
	}
	doc := ojson.NewDoc(data)
	key, inserted, err := setMissingJSONString(doc, promptCacheField, fallback)
	if err != nil {
		return nil, err
	}
	if !inserted {
		info.recordPromptCache("client", "", key)
		return data, nil
	}
	info.recordPromptCache("generated", header, key)
	return doc.Bytes(), nil
}

// ObserveFinalPromptCache reports the key actually left by outbound plugins and
// channel overrides. An explicit deletion must never trigger a second injection.
func (info *RelayInfo) ObserveFinalPromptCache(data []byte) {
	if !info.HasChannelMeta() {
		return
	}
	if !info.supportsPromptCache() {
		info.PromptCache = nil
		return
	}
	source := "override"
	if info.PromptCache == nil {
		source = "client"
	}
	key := common.JSONStringField(ojson.GetBytes(data, promptCacheField))
	info.recordPromptCache(source, "", key)
}
