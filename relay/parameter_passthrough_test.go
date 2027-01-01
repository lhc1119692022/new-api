package relay

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/relayconvert"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/model_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

// Capture the actual HTTP payload. The upstream deliberately rejects it so the
// handler exits before charging, and a hidden retry would appear as a second hit.
func TestUserParameterPassthroughWire(t *testing.T) {
	service.InitHttpClient()
	global := model_setting.GetGlobalSettings()
	before := *global
	t.Cleanup(func() { *global = before })
	const chat = "/v1/chat/completions"
	const messages = "/v1/messages"
	const responses = "/v1/responses"
	const embeddings = "/v1/embeddings"
	const rerank = "/v1/rerank"
	const geminiBatch = "/v1beta/models/alias:batchEmbedContents"
	const gemini = "/v1beta/models/gemini-2.5-flash:generateContent"
	const geminiBody = `{"contents":[{"role":"user","parts":[{"text":"hello"}]}],"cachedContent":"cachedContents/sample"}`
	const cacheChat = `{"model":"gpt-6.3-astra","messages":[{"role":"user","content":"hello"}],"max_tokens":64}`
	const cacheMessages = `{"model":"gpt-6.3-astra","messages":[{"role":"user","content":[{"type":"text","text":"hello","cache_control":{"type":"ephemeral"}}]}],"max_tokens":64,"cache_control":{"type":"ephemeral","ttl":"1h"}}`
	const cacheFields = `,"prompt_cache_key":" client-key ","prompt_cache_retention":"24h","prompt_cache_options":{"enabled":false,"size":0}}`
	deleteKey := map[string]any{"operations": []any{map[string]any{"mode": "delete", "path": "prompt_cache_key"}}}
	var generatedKey string
	const vector = `{"model":"alias","input":"hello","extension":false}`
	const vectorMapping = `{"alias":"gemini-embedding-001"}`
	const gpt = `{"model":"gpt-6.3-astra","input":"hello","stream":true,"reasoning":{"effort":"high"},"service_tier":"ultrafast","stream_options":{"include_obfuscation":false},"safety_identifier":"private","store":true,"extension":{"n":0,"on":false}}`
	const mini = `{"model":"minimax-m3","messages":[{"role":"user","content":"hello"}],"temperature":0,"service_tier":"fast","safety_identifier":"private"}`
	const claude = `{"model":"claude-haiku-5-5","max_tokens":16,"messages":[{"role":"user","content":"hello"}],"service_tier":"auto","speed":"fast","inference_geo":"us"}`
	const input = `{"model":"gemini-2.5-flash","input":"hello"}`
	const mappedMini = `{"minimax-m3":"middle","middle":"MiniMax-M3"}`
	const mappedClaude = `{"claude-haiku-5-5":"claude-haiku-5.5"}`
	open := dto.ChannelOtherSettings{AllowServiceTier: true, AllowIncludeObfuscation: true, DisableStore: true}
	anthropic := dto.ChannelOtherSettings{AllowServiceTier: true, AllowSpeed: true, AllowInferenceGeo: true}
	for _, tc := range []struct {
		name, path, body, mapping, wantPath string
		channel                             int
		fields                              dto.ChannelOtherSettings
		raw, globalRaw, viaResponses        bool
		prompt                              string
		override                            map[string]any
		want                                map[string]string
		absent                              []string
		verbatim                            bool
		cache, generate                     bool
		rejectCachedResource                bool
		debug                               bool
	}{
		{name: "cache chat", path: chat, body: cacheChat, channel: constant.ChannelTypeOpenAI, cache: true, generate: true},
		{name: "cache chat disabled", path: chat, body: cacheChat, channel: constant.ChannelTypeOpenAI, absent: []string{"prompt_cache_key"}},
		{name: "cache debug disabled fill", path: chat, body: strings.TrimSuffix(cacheChat, "}") + cacheFields, channel: constant.ChannelTypeOpenAI, debug: true, want: map[string]string{"prompt_cache_key": " client-key "}},
		{name: "cache debug raw", path: chat, body: strings.TrimSuffix(cacheChat, "}") + cacheFields, channel: constant.ChannelTypeOpenAI, debug: true, raw: true, verbatim: true},
		{name: "cache debug responses", path: responses, body: strings.TrimSuffix(gpt, "}") + cacheFields, channel: constant.ChannelTypeOpenAI, debug: true, want: map[string]string{"prompt_cache_key": " client-key "}},
		{name: "cache debug gemini", path: gemini, body: geminiBody, channel: constant.ChannelTypeGemini, debug: true, want: map[string]string{"cachedContent": "cachedContents/sample"}},
		{name: "cache chat raw", path: chat, body: cacheChat, channel: constant.ChannelTypeOpenAI, cache: true, raw: true, verbatim: true},
		{name: "cache chat client fields", path: chat, body: strings.TrimSuffix(cacheChat, "}") + cacheFields, channel: constant.ChannelTypeOpenAI, cache: true, want: map[string]string{"prompt_cache_key": " client-key ", "prompt_cache_retention": "24h", "prompt_cache_options.enabled": "false", "prompt_cache_options.size": "0"}},
		{name: "cache chat to responses", path: chat, body: cacheChat, channel: constant.ChannelTypeOpenAI, cache: true, viaResponses: true, generate: true, wantPath: responses},
		{name: "cache chat to responses client fields", path: chat, body: strings.TrimSuffix(cacheChat, "}") + cacheFields, channel: constant.ChannelTypeOpenAI, cache: true, viaResponses: true, wantPath: responses, want: map[string]string{"prompt_cache_key": " client-key ", "prompt_cache_retention": "24h", "prompt_cache_options.enabled": "false", "prompt_cache_options.size": "0"}},
		{name: "cache chat to responses deletion wins", path: chat, body: cacheChat, channel: constant.ChannelTypeOpenAI, cache: true, viaResponses: true, override: deleteKey, wantPath: responses, absent: []string{"prompt_cache_key"}},
		{name: "cache chat to responses replacement wins", path: chat, body: cacheChat, channel: constant.ChannelTypeOpenAI, cache: true, viaResponses: true, override: map[string]any{"prompt_cache_key": "replacement"}, wantPath: responses, want: map[string]string{"prompt_cache_key": "replacement"}},
		{name: "cache chat to responses global raw", path: chat, body: cacheChat, channel: constant.ChannelTypeOpenAI, cache: true, viaResponses: true, globalRaw: true, wantPath: responses, absent: []string{"prompt_cache_key"}},
		{name: "cache responses to chat", path: responses, body: gpt, channel: constant.ChannelTypeAdvancedCustom, cache: true, fields: dto.ChannelOtherSettings{AdvancedCustom: &dto.AdvancedCustomConfig{Routes: []dto.AdvancedCustomRoute{{IncomingPath: responses, UpstreamPath: chat, Converter: relayconvert.ConverterOpenAIResponsesToOpenAIChat}}}}, wantPath: chat, generate: true},
		{name: "cache messages to chat", path: messages, body: cacheMessages, channel: constant.ChannelTypeOpenAI, cache: true, wantPath: chat, generate: true, absent: []string{"cache_control"}},
		{name: "cache messages to responses", path: messages, body: cacheMessages, channel: constant.ChannelTypeOpenAI, cache: true, viaResponses: true, wantPath: responses, generate: true, absent: []string{"cache_control"}},
		{name: "cache messages native", path: messages, body: cacheMessages, channel: constant.ChannelTypeAnthropic, cache: true, want: map[string]string{"cache_control.type": "ephemeral", "cache_control.ttl": "1h", "messages.0.content.0.cache_control.type": "ephemeral"}, absent: []string{"prompt_cache_key"}},
		{name: "cache gemini native", path: gemini, body: geminiBody, channel: constant.ChannelTypeGemini, cache: true, want: map[string]string{"cachedContent": "cachedContents/sample"}, absent: []string{"prompt_cache_key"}},
		{name: "cache gemini snake case", path: gemini, body: strings.Replace(geminiBody, "cachedContent\"", "cached_content\"", 1), channel: constant.ChannelTypeGemini, cache: true, want: map[string]string{"cachedContent": "cachedContents/sample"}, absent: []string{"prompt_cache_key"}},
		{name: "cache gemini resource cannot cross to chat", path: gemini, body: geminiBody, channel: constant.ChannelTypeOpenAI, cache: true, rejectCachedResource: true},
		{name: "cache gemini without resource to chat", path: gemini, body: `{"contents":[{"role":"user","parts":[{"text":"hello"}]}]}`, channel: constant.ChannelTypeOpenAI, cache: true, generate: true, wantPath: chat},
		{name: "cache legacy completion", path: "/v1/completions", body: `{"model":"gpt-6.3-astra","prompt":"hello"}`, channel: constant.ChannelTypeOpenAI, cache: true, absent: []string{"prompt_cache_key"}},
		{name: "cache embeddings", path: embeddings, body: vector, channel: constant.ChannelTypeOpenAI, cache: true, absent: []string{"prompt_cache_key"}},
		{name: "cache chat to messages", path: chat, body: cacheChat, channel: constant.ChannelTypeAdvancedCustom, cache: true, fields: dto.ChannelOtherSettings{AdvancedCustom: &dto.AdvancedCustomConfig{Routes: []dto.AdvancedCustomRoute{{IncomingPath: chat, UpstreamPath: messages, Converter: relayconvert.ConverterOpenAIChatToClaudeMessages}}}}, wantPath: messages, absent: []string{"prompt_cache_key"}},
		{name: "cache responses to Gemini", path: responses, body: input, channel: constant.ChannelTypeGemini, cache: true, wantPath: "/models/gemini-2.5-flash:generateContent", absent: []string{"prompt_cache_key"}},
		{name: "responses off", channel: constant.ChannelTypeOpenAI, path: responses, body: gpt, absent: []string{"service_tier", "safety_identifier", "stream_options.include_obfuscation"}, want: map[string]string{"store": "true"}},
		{name: "responses on", channel: constant.ChannelTypeOpenAI, path: responses, body: gpt, fields: open, absent: []string{"store", "safety_identifier"}, want: map[string]string{"service_tier": "ultrafast", "reasoning.effort": "high", "stream_options.include_obfuscation": "false", "extension.n": "0", "extension.on": "false"}},
		{name: "raw embedding without mapping", channel: constant.ChannelTypeOpenAI, path: embeddings, body: vector, raw: true, verbatim: true},
		{name: "mapped embedding", channel: constant.ChannelTypeOpenAI, path: embeddings, body: vector, mapping: vectorMapping, raw: true, want: map[string]string{"model": "gemini-embedding-001", "extension": "false"}},
		{name: "mapped rerank", channel: constant.ChannelTypeOpenAI, path: rerank, body: `{"model":"alias","query":"a","documents":["b"]}`, mapping: `{"alias":"rank-upstream"}`, globalRaw: true, want: map[string]string{"model": "rank-upstream"}},
		{name: "mapped Gemini batch embeddings", channel: constant.ChannelTypeGemini, path: geminiBatch, body: `{"requests":[{"model":"models/alias","content":{"parts":[{"text":"hello"}]}}]}`, mapping: vectorMapping, globalRaw: true, wantPath: "/models/gemini-embedding-001:batchEmbedContents", want: map[string]string{"requests.0.model": "models/gemini-embedding-001"}},
		{name: "no injection", channel: constant.ChannelTypeOpenAI, path: responses, body: `{"model":"gpt-6.3-astra","input":"hello"}`, fields: open, absent: []string{"service_tier", "speed", "inference_geo", "stream_options.include_obfuscation"}},
		{name: "mapped chat", channel: constant.ChannelTypeOpenAI, path: chat, body: mini, mapping: mappedMini, fields: open, want: map[string]string{"model": "MiniMax-M3", "service_tier": "fast", "temperature": "0"}, absent: []string{"safety_identifier"}},
		{name: "global raw cannot bypass mapping or privacy", channel: constant.ChannelTypeOpenAI, path: chat, body: mini, mapping: mappedMini, fields: open, globalRaw: true, want: map[string]string{"model": "MiniMax-M3", "service_tier": "fast"}, absent: []string{"safety_identifier"}},
		{name: "mapped responses", channel: constant.ChannelTypeOpenAI, path: responses, body: `{"model":"deepseek-v4.1-flash","input":"hello","service_tier":"fast"}`, mapping: `{"deepseek-v4.1-flash":"DeepSeek-V4.1-Flash"}`, fields: open, raw: true, want: map[string]string{"model": "DeepSeek-V4.1-Flash", "service_tier": "fast"}},
		{name: "claude off", channel: constant.ChannelTypeAnthropic, path: messages, body: claude, mapping: mappedClaude, want: map[string]string{"model": "claude-haiku-5.5"}, absent: []string{"speed", "service_tier", "inference_geo"}},
		{name: "claude on", channel: constant.ChannelTypeAnthropic, path: messages, body: claude, mapping: mappedClaude, raw: true, fields: anthropic, want: map[string]string{"model": "claude-haiku-5.5", "speed": "fast", "service_tier": "auto", "inference_geo": "us"}},
		{name: "raw native unchanged", channel: constant.ChannelTypeAnthropic, path: messages, body: claude, raw: true, verbatim: true},
		{name: "raw cannot bypass prompt", channel: constant.ChannelTypeAnthropic, path: messages, body: claude, raw: true, prompt: "instruction", want: map[string]string{"system": "instruction"}},
		{name: "existing override wins", channel: constant.ChannelTypeOpenAI, path: chat, body: mini, raw: true, fields: open, override: map[string]any{"operations": []any{map[string]any{"mode": "delete", "path": "service_tier"}}}, absent: []string{"service_tier"}},
		{name: "responses to Gemini", channel: constant.ChannelTypeGemini, path: responses, body: input, raw: true, wantPath: "/models/gemini-2.5-flash:generateContent", want: map[string]string{"contents.0.parts.0.text": "hello"}, absent: []string{"input", "model"}},
		{name: "raw custom route cannot bypass converter", channel: constant.ChannelTypeAdvancedCustom, path: chat, body: mini, globalRaw: true, wantPath: messages, fields: dto.ChannelOtherSettings{AdvancedCustom: &dto.AdvancedCustomConfig{Routes: []dto.AdvancedCustomRoute{
			{IncomingPath: chat, UpstreamPath: messages, Converter: relayconvert.ConverterOpenAIChatToClaudeMessages},
		}}}, want: map[string]string{"model": "minimax-m3", "messages.0.role": "user"}, absent: []string{"service_tier"}},
		{name: "mapped raw route on gateway", channel: constant.ChannelTypeNewAPI, path: chat, body: mini, mapping: mappedMini, raw: true, fields: open, want: map[string]string{"model": "MiniMax-M3", "service_tier": "fast"}, absent: []string{"safety_identifier"}},
		{name: "independent privacy opt in", channel: constant.ChannelTypeOpenAI, path: responses, body: gpt, fields: dto.ChannelOtherSettings{AllowSafetyIdentifier: true}, want: map[string]string{"store": "true", "safety_identifier": "private"}, absent: []string{"service_tier", "stream_options.include_obfuscation"}},
		{name: "Claude to chat", channel: constant.ChannelTypeOpenAI, path: messages, body: claude, globalRaw: true, wantPath: chat, want: map[string]string{"messages.0.role": "user"}},
		{name: "chat upgrade policy", channel: constant.ChannelTypeOpenAI, path: chat, body: mini, viaResponses: true, raw: true, wantPath: responses, want: map[string]string{"input.0.role": "user"}, absent: []string{"messages", "safety_identifier"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var debugLog strings.Builder
			if tc.debug {
				previousDebug, previousWriter := common.DebugEnabled, gin.DefaultErrorWriter
				common.DebugEnabled, gin.DefaultErrorWriter = true, &debugLog
				t.Cleanup(func() {
					common.DebugEnabled, gin.DefaultErrorWriter = previousDebug, previousWriter
				})
			}
			global.PassThroughRequestEnabled = tc.globalRaw
			global.ChatCompletionsToResponsesPolicy = model_setting.ChatCompletionsToResponsesPolicy{Enabled: tc.viaResponses, AllChannels: true, ModelPatterns: []string{".*"}}
			type outbound struct{ path, body string }
			var hits []outbound
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				body, err := io.ReadAll(r.Body)
				if err != nil {
					t.Error(err)
				}
				hits = append(hits, outbound{r.URL.Path, string(body)})
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusBadRequest)
				_, _ = io.WriteString(w, `{"error":{"message":"captured","type":"invalid_request_error"}}`)
			}))
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, tc.path, strings.NewReader(tc.body))
			c.Request.Header.Set("Content-Type", "application/json")
			t.Cleanup(func() { common.CleanupBodyStorage(c) })
			common.SetContextKey(c, constant.ContextKeyOriginalModel, gjson.Get(tc.body, "model").String())
			common.SetContextKey(c, constant.ContextKeyChannelType, tc.channel)
			common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, upstream.URL)
			common.SetContextKey(c, constant.ContextKeyChannelKey, "test")
			c.Request.Header.Set("X-Session-Id", "wire-session")
			common.SetContextKey(c, constant.ContextKeyUserId, 7)
			common.SetContextKey(c, constant.ContextKeyTokenId, 11)
			common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{PassThroughBodyEnabled: tc.raw, SystemPrompt: tc.prompt, ResponsesCacheKeyEnabled: tc.cache})
			common.SetContextKey(c, constant.ContextKeyChannelOtherSetting, tc.fields)
			common.SetContextKey(c, constant.ContextKeyChannelParamOverride, tc.override)
			c.Set("model_mapping", tc.mapping)
			var apiErr *types.NewAPIError
			switch tc.path {
			case embeddings:
				var req dto.EmbeddingRequest
				require.NoError(t, common.UnmarshalJsonStr(tc.body, &req))
				apiErr = EmbeddingHelper(c, relaycommon.GenRelayInfoEmbedding(c, &req))
			case rerank:
				var req dto.RerankRequest
				require.NoError(t, common.UnmarshalJsonStr(tc.body, &req))
				apiErr = RerankHelper(c, relaycommon.GenRelayInfoRerank(c, &req))
			case gemini:
				common.SetContextKey(c, constant.ContextKeyOriginalModel, "gemini-2.5-flash")
				var req dto.GeminiChatRequest
				require.NoError(t, common.UnmarshalJsonStr(tc.body, &req))
				apiErr = GeminiHelper(c, relaycommon.GenRelayInfoGemini(c, &req))
			case geminiBatch:
				common.SetContextKey(c, constant.ContextKeyOriginalModel, "alias")
				apiErr = GeminiEmbeddingHandler(c, relaycommon.GenRelayInfoGemini(c, &dto.GeminiBatchEmbeddingRequest{}))
			case responses:
				var req dto.OpenAIResponsesRequest
				require.NoError(t, common.UnmarshalJsonStr(tc.body, &req))
				apiErr = ResponsesHelper(c, relaycommon.GenRelayInfoResponses(c, &req))
			case messages:
				var req dto.ClaudeRequest
				require.NoError(t, common.UnmarshalJsonStr(tc.body, &req))
				apiErr = ClaudeHelper(c, relaycommon.GenRelayInfoClaude(c, &req))
			case chat, "/v1/completions":
				var req dto.GeneralOpenAIRequest
				require.NoError(t, common.UnmarshalJsonStr(tc.body, &req))
				apiErr = TextHelper(c, relaycommon.GenRelayInfoOpenAI(c, &req))
			}
			upstream.Close()
			if tc.rejectCachedResource {
				require.Empty(t, hits)
				require.NotNil(t, apiErr)
				require.Equal(t, http.StatusBadRequest, apiErr.StatusCode)
				require.True(t, types.IsSkipRetryError(apiErr))
				require.NotContains(t, apiErr.Error(), "cachedContents/sample")
				return
			}
			require.Len(t, hits, 1, "handler error: %v", apiErr)
			require.NotNil(t, apiErr)
			require.Equal(t, http.StatusBadRequest, apiErr.StatusCode)
			if tc.wantPath == "" {
				tc.wantPath = tc.path
			}
			require.True(t, strings.HasSuffix(hits[0].path, tc.wantPath), hits[0].path)
			wire := hits[0].body
			if tc.debug {
				require.Contains(t, debugLog.String(), "[DEBUG]")
				require.NotContains(t, debugLog.String(), "client-key")
				require.NotContains(t, debugLog.String(), "cachedContents/sample")
			}
			if tc.generate {
				key := gjson.Get(wire, "prompt_cache_key").String()
				require.Regexp(t, `^[0-9a-f]{64}$`, key)
				require.Equal(t, 1, strings.Count(wire, `"prompt_cache_key"`))
				if generatedKey == "" {
					generatedKey = key
				}
				if tc.path == gemini {
					require.NotEqual(t, generatedKey, key, "a different public model must be isolated")
				} else {
					require.Equal(t, generatedKey, key, "same model and session must keep the same key across protocols")
				}
			}
			if tc.verbatim {
				require.Equal(t, tc.body, wire)
			}
			for key, expected := range tc.want {
				require.Equal(t, expected, gjson.Get(wire, key).String(), "%s in %s", key, wire)
			}
			for _, key := range tc.absent {
				require.False(t, gjson.Get(wire, key).Exists(), "%s in %s", key, wire)
			}
		})
	}
}
