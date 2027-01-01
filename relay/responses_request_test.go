package relay

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/requestplugin"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/QuantumNous/new-api/setting/model_setting"
	"github.com/QuantumNous/new-api/setting/request_plugin_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestResponsesPromptCacheKey(t *testing.T) {
	settings := model_setting.GetGlobalSettings()
	previous := settings.PassThroughRequestEnabled
	t.Cleanup(func() { settings.PassThroughRequestEnabled = previous })
	settings.PassThroughRequestEnabled = false
	const session = "private-session-42"
	const modelName = "gpt-6.3-astra"
	const payload = `{"model":"gpt-6.3-astra","input":[{"role":"user","content":"hello"}],"instructions":"keep","reasoning":{"effort":"max"},"prompt_cache_retention":"24h"`
	const client = `,"prompt_cache_key":"  client-value  "`
	for _, tc := range []struct {
		name, extra, header, source, want string
		channel                           int
		disabled, raw, override, remove   bool
		headerRule, globalRaw, compact    bool
	}{
		{name: "session", header: "X-Session-Id", source: "generated"},
		{name: "session alias", header: "Session-Id", source: "generated", channel: constant.ChannelTypeSub2API},
		{name: "thread", header: "Thread-Id", source: "generated", channel: constant.ChannelTypeNewAPI},
		{name: "codex session alias", header: "Session_id", source: "generated"},
		{name: "codex thread alias", header: "Thread_id", source: "generated"},
		{name: "explicit header wins", header: "X-Prompt-Cache-Key", source: "generated"},
		{name: "client wins", extra: client, header: "X-Prompt-Cache-Key", source: "client", want: "  client-value  "},
		{name: "blank", extra: `,"prompt_cache_key":"  "`, header: "X-Session-Id", source: "generated"},
		{name: "null", extra: `,"prompt_cache_key":null`, header: "X-Session-Id", source: "generated"},
		{name: "non string", extra: `,"prompt_cache_key":17`, header: "X-Session-Id", source: "generated"},
		{name: "no reliable header", source: "missing"},
		{name: "disabled", header: "X-Session-Id", disabled: true, source: "missing"},
		{name: "disabled client", extra: client, disabled: true, source: "client", want: "  client-value  "},
		{name: "disabled raw", header: "X-Session-Id", raw: true, disabled: true, source: "missing"},
		{name: "disabled raw client", extra: client, raw: true, disabled: true, source: "client", want: "  client-value  "},
		{name: "disabled override", disabled: true, override: true, source: "override", want: "channel-choice"},
		{name: "disabled removal", extra: client, disabled: true, remove: true, source: "missing"},
		{name: "raw", header: "X-Session-Id", raw: true, source: "missing"},
		{name: "raw with client key", extra: client, raw: true, source: "client", want: "  client-value  "},
		{name: "channel override", header: "X-Session-Id", override: true, source: "override", want: "channel-choice"},
		{name: "override only changes whitespace", extra: `,"prompt_cache_key":" channel-choice "`, override: true, source: "override", want: "channel-choice"},
		{name: "channel deletion", header: "X-Session-Id", remove: true, source: "missing"},
		{name: "affinity template", header: "X-Session-Id", headerRule: true, source: "generated"},
		{name: "affinity with raw channel", header: "X-Session-Id", headerRule: true, raw: true, source: "missing"},
		{name: "affinity with global raw", header: "X-Session-Id", headerRule: true, globalRaw: true, source: "missing"},
		{name: "unsupported channel", channel: constant.ChannelTypeAzure, header: "X-Session-Id"},
		{name: "compact", compact: true, header: "X-Session-Id", source: "generated"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			settings.PassThroughRequestEnabled = tc.globalRaw
			raw := payload + tc.extra + `}`
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader(raw))
			c.Request.Header.Set("Content-Type", "application/json")
			c.Request.Header.Set("X-Request-Id", "per-call")
			c.Request.Header.Set("X-Session-Id", "   ")
			if tc.header == "X-Prompt-Cache-Key" {
				c.Request.Header.Set("X-Session-Id", "ignored")
			}
			if tc.header != "" {
				c.Request.Header.Set(tc.header, session)
			}
			t.Cleanup(func() { common.CleanupBodyStorage(c) })
			_, err := common.GetBodyStorage(c)
			require.NoError(t, err)
			channel := tc.channel
			if channel == 0 {
				channel = constant.ChannelTypeOpenAI
			}
			common.SetContextKey(c, constant.ContextKeyUserId, 24)
			common.SetContextKey(c, constant.ContextKeyTokenId, 32)
			common.SetContextKey(c, constant.ContextKeyOriginalModel, modelName)
			common.SetContextKey(c, constant.ContextKeyChannelType, channel)
			common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{ResponsesCacheKeyEnabled: !tc.disabled, PassThroughBodyEnabled: tc.raw})
			if tc.headerRule {
				passHeaders := map[string]any{"mode": "pass_headers", "keep_origin": true, "value": []any{"X-Session-Id"}}
				common.SetContextKey(c, constant.ContextKeyChannelParamOverride, map[string]any{"operations": []any{passHeaders}})
			}
			if tc.override {
				oldDebug := common.DebugEnabled
				common.DebugEnabled = true
				t.Cleanup(func() { common.DebugEnabled = oldDebug })
				common.SetContextKey(c, constant.ContextKeyChannelParamOverride, map[string]any{"prompt_cache_key": "channel-choice"})
			}
			if tc.remove {
				common.SetContextKey(c, constant.ContextKeyChannelParamOverride, map[string]any{"operations": []any{map[string]any{"mode": "delete", "path": "prompt_cache_key"}}})
			}
			var req dto.OpenAIResponsesRequest
			require.NoError(t, common.Unmarshal([]byte(raw), &req))
			info := relaycommon.GenRelayInfoResponses(c, &req)
			if tc.compact {
				c.Request.URL.Path = "/v1/responses/compact"
				info = relaycommon.GenRelayInfoResponsesCompaction(c, &dto.OpenAIResponsesCompactionRequest{Model: modelName, Input: req.Input})
			}
			_, body, closer, apiErr := PrepareResponsesRequest(c, info, &req)
			require.Nil(t, apiErr)
			wire, err := io.ReadAll(body)
			require.NoError(t, err)
			require.NoError(t, closer.Close())
			if tc.raw && !tc.headerRule {
				assert.Equal(t, raw, string(wire))
			}
			for _, field := range []string{"input", "instructions", "reasoning.effort", "prompt_cache_retention"} {
				assert.Equal(t, gjson.Get(raw, field).Raw, gjson.GetBytes(wire, field).Raw)
			}
			key := gjson.GetBytes(wire, "prompt_cache_key")
			if tc.source == "generated" {
				require.Regexp(t, `^[0-9a-f]{64}$`, key.String())
			} else {
				assert.Equal(t, tc.want, key.String())
				assert.Equal(t, tc.want != "", key.Exists())
			}
			other := model.NewLogOther()
			service.AppendRelayLogAdminInfo(c, info, other)
			log := other.JSONString()
			diagnostic := gjson.Get(log, "admin_info.prompt_cache")
			assert.Equal(t, tc.source, diagnostic.Get("source").String())
			assert.Equal(t, tc.source != "", diagnostic.Exists())
			if tc.source != "" {
				assert.Equal(t, !tc.disabled, diagnostic.Get("enabled").Value())
				changed := tc.source == "generated" || tc.override || (tc.remove && tc.extra != "")
				assert.Equal(t, changed, diagnostic.Get(`changed_fields.#(=="prompt_cache_key")`).Exists())
				assert.NotContains(t, diagnostic.Raw, "hello")
				assert.NotContains(t, diagnostic.Raw, "client-value")
			}
			if tc.source == "generated" {
				assert.Equal(t, tc.header, diagnostic.Get("header").String())
			}
			if key.Exists() {
				assert.Regexp(t, `^[0-9a-f]{12}$`, diagnostic.Get("fingerprint").String())
				assert.Equal(t, common.GenerateHMAC("responses-cache-log:v1:" + key.String())[:12], diagnostic.Get("fingerprint").String())
				assert.NotContains(t, log, key.String())
			}
			assert.NotContains(t, log, session)
			assert.NotContains(t, strings.Join(info.ParamOverrideAudit, " "), "channel-choice")
			assert.False(t, gjson.Get(log, "prompt_cache").Exists())
		})
	}
}

func TestResponsesCacheChannelAndProtocolScope(t *testing.T) {
	// This is a policy matrix, not a claim that every channel routes every format.
	formats := []types.RelayFormat{
		types.RelayFormatOpenAI, types.RelayFormatOpenAIResponses, types.RelayFormatOpenAIResponsesCompaction,
		types.RelayFormatClaude, types.RelayFormatGemini, types.RelayFormatOpenAIAlphaSearch,
		types.RelayFormatDeepSeekTools, types.RelayFormatOpenAIAudio, types.RelayFormatOpenAIImage,
		types.RelayFormatOpenAIRealtime, types.RelayFormatRerank, types.RelayFormatEmbedding,
		types.RelayFormatTask, types.RelayFormatMjProxy,
	}
	for channelType, name := range constant.ChannelTypeNames {
		allowed := channelType == constant.ChannelTypeOpenAI || channelType == constant.ChannelTypeNewAPI ||
			channelType == constant.ChannelTypeSub2API || channelType == constant.ChannelTypeAdvancedCustom
		for _, format := range formats {
			t.Run(name+"/"+string(format), func(t *testing.T) {
				info := &relaycommon.RelayInfo{
					ChannelMeta: &relaycommon.ChannelMeta{
						ChannelType:    channelType,
						ChannelSetting: dto.ChannelSettings{ResponsesCacheKeyEnabled: true},
					},
					RelayMode:               relayconstant.RelayModeChatCompletions,
					RelayFormat:             types.RelayFormatOpenAI,
					FinalRequestRelayFormat: format,
					UserId:                  1,
					TokenId:                 2,
					OriginModelName:         "test-model",
					RequestHeaders:          map[string]string{"Session-Id": "thread"},
				}
				body := []byte(`{"model":"test-model"}`)
				wire, err := info.FillResponsesCacheKey(body)
				require.NoError(t, err)
				if allowed && (format == types.RelayFormatOpenAI || format == types.RelayFormatOpenAIResponses || format == types.RelayFormatOpenAIResponsesCompaction) {
					require.Regexp(t, `^[0-9a-f]{64}$`, gjson.GetBytes(wire, "prompt_cache_key").Str)
					require.NotNil(t, info.PromptCache)
				} else {
					assert.Equal(t, body, wire)
					assert.Nil(t, info.PromptCache)
				}
			})
		}
	}
}

func TestResponsesCacheIsolationAndRetry(t *testing.T) {
	const raw = `{"model":"gpt-6.3-astra","input":"first"}`
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader(raw))
	c.Request.Header.Set("X-Session-Id", "thread-one")
	t.Cleanup(func() { common.CleanupBodyStorage(c) })
	var req dto.OpenAIResponsesRequest
	require.NoError(t, common.Unmarshal([]byte(raw), &req))
	info := relaycommon.GenRelayInfoResponses(c, &req)
	common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{ResponsesCacheKeyEnabled: true})
	common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeOpenAI)
	key := func(user, token int, name string) string {
		common.SetContextKey(c, constant.ContextKeyOriginalModel, name)
		info.UserId, info.TokenId, info.OriginModelName, req.Model = user, token, name, name
		_, body, closer, apiErr := PrepareResponsesRequest(c, info, &req)
		require.Nil(t, apiErr)
		wire, err := io.ReadAll(body)
		require.NoError(t, err)
		require.NoError(t, closer.Close())
		assert.Empty(t, req.PromptCacheKey)
		return gjson.GetBytes(wire, "prompt_cache_key").String()
	}
	const name = "gpt-6.3-astra"
	first := key(1, 2, name)
	require.NotEmpty(t, first)
	info.RetryIndex++
	req.Input = []byte(`"replacement summary"`)
	assert.Equal(t, first, key(1, 2, name))
	assert.NotEqual(t, first, key(2, 2, name))
	assert.NotEqual(t, first, key(1, 3, name))
	assert.NotEqual(t, first, key(1, 2, "gpt-6.2-astra"))
	assert.Empty(t, key(0, 2, name))
	assert.Empty(t, key(1, 0, name))
	info.RequestHeaders["X-Session-Id"] = "thread-two"
	second := key(1, 2, name)
	assert.NotEmpty(t, second)
	assert.NotEqual(t, first, second)
	ws, apiErr := buildResponsesWSCreatePayload(c, info, req, nil, "")
	require.Nil(t, apiErr)
	assert.Equal(t, second, gjson.GetBytes(ws, "prompt_cache_key").String())
	common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{})
	assert.Empty(t, key(1, 2, name))
	other := model.NewLogOther()
	service.AppendRelayLogAdminInfo(c, info, other)
	diagnostic := gjson.Get(other.JSONString(), "admin_info.prompt_cache")
	assert.Equal(t, "missing", diagnostic.Get("source").String())
	assert.Equal(t, false, diagnostic.Get("enabled").Value())
	assert.False(t, diagnostic.Get("fingerprint").Exists())
	assert.False(t, diagnostic.Get("header").Exists())
}

func TestPrepareResponsesRequestDeepSeekEffectiveReasoning(t *testing.T) {
	settings := model_setting.GetGlobalSettings()
	previous := settings.PassThroughRequestEnabled
	t.Cleanup(func() { settings.PassThroughRequestEnabled = previous })
	settings.PassThroughRequestEnabled = false
	const input = `[{"type":"function_call","call_id":"c1","name":"lookup","arguments":"{}"}]`
	for _, tc := range []struct {
		name, effort, override, endpoint         string
		passthrough, replaceInput, wantReasoning bool
		globalPassthrough                        bool
	}{
		{name: "override enables thinking", effort: "none", override: "high", wantReasoning: true},
		{name: "override disables thinking", effort: "high", override: "none"},
		{name: "override replaces history", effort: "high", override: "high", replaceInput: true, wantReasoning: true},
		{name: "no override", effort: "high", wantReasoning: true},
		{name: "thinking disabled", effort: "none"},
		{name: "third party endpoint", effort: "none", override: "high", endpoint: "https://other.example"},
		{name: "override requires normalization even with passthrough", effort: "none", override: "high", passthrough: true, wantReasoning: true},
		{name: "passthrough without overrides preserves raw bytes", effort: "high", passthrough: true},
		{name: "global passthrough bypasses normalization", effort: "high", globalPassthrough: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			settings.PassThroughRequestEnabled = tc.globalPassthrough
			endpoint := tc.endpoint
			if endpoint == "" {
				endpoint = "https://API.DEEPSEEK.COM:443/v1"
			}
			raw := `{"model":"deepseek-flash","reasoning":{"effort":"` + tc.effort + `"},"input":` + input + `}`
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader(raw))
			c.Request.Header.Set("Content-Type", "application/json")
			t.Cleanup(func() { common.CleanupBodyStorage(c) })
			common.SetContextKey(c, constant.ContextKeyOriginalModel, "deepseek-flash")
			common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeDeepSeek)
			common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, endpoint)
			common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{PassThroughBodyEnabled: tc.passthrough})
			if tc.override != "" {
				ops := []any{map[string]any{"path": "reasoning.effort", "mode": "set", "value": tc.override}, map[string]any{"path": "vendor_extension", "mode": "set", "value": "preserved"}}
				if tc.replaceInput {
					var replacement any
					require.NoError(t, common.Unmarshal([]byte(input), &replacement))
					ops = append(ops, map[string]any{"path": "input", "mode": "set", "value": replacement})
				}
				common.SetContextKey(c, constant.ContextKeyChannelParamOverride, map[string]any{"operations": ops})
			}
			var req dto.OpenAIResponsesRequest
			require.NoError(t, common.Unmarshal([]byte(raw), &req))
			info := relaycommon.GenRelayInfoResponses(c, &req)
			_, body, closer, apiErr := PrepareResponsesRequest(c, info, &req)
			require.Nil(t, apiErr)
			t.Cleanup(func() { require.NoError(t, closer.Close()) })
			wire, err := io.ReadAll(body)
			require.NoError(t, err)
			if (tc.passthrough || tc.globalPassthrough) && tc.override == "" {
				assert.Equal(t, raw, string(wire))
				return
			}
			wantEffort := tc.effort
			if tc.override != "" {
				wantEffort = tc.override
				assert.Equal(t, "preserved", gjson.GetBytes(wire, "vendor_extension").String())
			}
			assert.Equal(t, wantEffort, gjson.GetBytes(wire, "reasoning.effort").String())
			if tc.wantReasoning {
				assert.Equal(t, "reasoning", gjson.GetBytes(wire, "input.0.type").String())
				assert.Equal(t, " ", gjson.GetBytes(wire, "input.0.content.0.text").String())
				assert.Equal(t, "function_call", gjson.GetBytes(wire, "input.1.type").String())
			} else {
				assert.JSONEq(t, input, gjson.GetBytes(wire, "input").Raw)
			}
		})
	}
}

// finalizedEgressPlugin rejects a body whose first input item is reasoning,
// which only the DeepSeek finalizer adds to the test request.
const finalizedEgressPlugin = `export const meta = {apiVersion: 1, key: "rp-finalized-egress", name: "Finalized egress", version: "1.0.0", author: {name: "Test"}};
export function egress(ctx, req) {
  const input = req.body && req.body.input;
  if (Array.isArray(input) && input.length && input[0].type === "reasoning") {
    return {action: "reject", code: "finalized.seen", message: "Egress saw the finalized body"};
  }
  return {action: "continue"};
}`

func TestPrepareResponsesRequestEgressReadsTheFinalizedBody(t *testing.T) {
	settings := model_setting.GetGlobalSettings()
	previous := settings.PassThroughRequestEnabled
	t.Cleanup(func() { settings.PassThroughRequestEnabled = previous })
	settings.PassThroughRequestEnabled = false
	require.NoError(t, i18n.Init())
	plugin, err := jsplugin.DefaultRegistry.Register(finalizedEgressPlugin, jsplugin.Options{})
	require.NoError(t, err)
	t.Cleanup(func() { _ = jsplugin.DefaultRegistry.Unregister(plugin.Meta.Key) })
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{request_plugin_setting.InstancesOption: `[{"id":"fe","name":"Finalized","plugin":"rp-finalized-egress","enabled":true,"global":true}]`}))
	t.Cleanup(func() {
		require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{request_plugin_setting.InstancesOption: "[]"}))
	})

	raw := `{"model":"deepseek-flash","reasoning":{"effort":"high"},"input":[{"type":"function_call","call_id":"c1","name":"lookup","arguments":"{}"}]}`
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader(raw))
	c.Request.Header.Set("Content-Type", "application/json")
	t.Cleanup(func() { common.CleanupBodyStorage(c) })
	common.SetContextKey(c, constant.ContextKeyOriginalModel, "deepseek-flash")
	common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeDeepSeek)
	common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, "https://api.deepseek.com")
	common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{})
	_, _, apiErr := requestplugin.Ingress(c, types.RelayFormatOpenAIResponses)
	require.Nil(t, apiErr)
	var req dto.OpenAIResponsesRequest
	require.NoError(t, common.Unmarshal([]byte(raw), &req))
	info := relaycommon.GenRelayInfoResponses(c, &req)
	_, _, closer, apiErr := PrepareResponsesRequest(c, info, &req)
	if closer != nil {
		t.Cleanup(func() { _ = closer.Close() })
	}
	require.NotNil(t, apiErr, "egress must read the reasoning item the finalizer added")
	assert.Equal(t, types.ErrorCodeRequestRejected, apiErr.GetErrorCode())
}
