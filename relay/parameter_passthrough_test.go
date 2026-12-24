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
	}{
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
			common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{PassThroughBodyEnabled: tc.raw, SystemPrompt: tc.prompt})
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
			case chat:
				var req dto.GeneralOpenAIRequest
				require.NoError(t, common.UnmarshalJsonStr(tc.body, &req))
				apiErr = TextHelper(c, relaycommon.GenRelayInfoOpenAI(c, &req))
			}
			upstream.Close()
			require.Len(t, hits, 1, "handler error: %v", apiErr)
			require.NotNil(t, apiErr)
			require.Equal(t, http.StatusBadRequest, apiErr.StatusCode)
			if tc.wantPath == "" {
				tc.wantPath = tc.path
			}
			require.True(t, strings.HasSuffix(hits[0].path, tc.wantPath), hits[0].path)
			wire := hits[0].body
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
