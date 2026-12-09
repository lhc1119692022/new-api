package common

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRemoveDisabledFieldsForFormatStrictlyIsolatesProtocols(t *testing.T) {
	payload := []byte(`{"model":"m","service_tier":"auto","inference_geo":"us","speed":"fast","store":true,"safety_identifier":"u1","stream_options":{"include_usage":true,"include_obfuscation":true}}`)
	settings := dto.ChannelOtherSettings{DisableStore: true}

	claudeOut, err := RemoveDisabledFieldsForFormat(payload, types.RelayFormatClaude, settings, false)
	require.NoError(t, err)
	assert.NotContains(t, string(claudeOut), `"service_tier"`)
	assert.NotContains(t, string(claudeOut), `"inference_geo"`)
	assert.NotContains(t, string(claudeOut), `"speed"`)
	assert.Contains(t, string(claudeOut), `"store":true`)
	assert.Contains(t, string(claudeOut), `"safety_identifier":"u1"`)
	assert.Contains(t, string(claudeOut), `"include_obfuscation":true`)

	oaiChatOut, err := RemoveDisabledFieldsForFormat(payload, types.RelayFormatOpenAI, settings, false)
	require.NoError(t, err)
	assert.NotContains(t, string(oaiChatOut), `"service_tier"`)
	assert.NotContains(t, string(oaiChatOut), `"store"`)
	assert.NotContains(t, string(oaiChatOut), `"safety_identifier"`)
	assert.Contains(t, string(oaiChatOut), `"inference_geo":"us"`)
	assert.Contains(t, string(oaiChatOut), `"speed":"fast"`)
	assert.Contains(t, string(oaiChatOut), `"include_obfuscation":true`)

	oaiRespOut, err := RemoveDisabledFieldsForFormat(payload, types.RelayFormatOpenAIResponses, settings, false)
	require.NoError(t, err)
	assert.NotContains(t, string(oaiRespOut), `"service_tier"`)
	assert.NotContains(t, string(oaiRespOut), `"store"`)
	assert.NotContains(t, string(oaiRespOut), `"safety_identifier"`)
	assert.NotContains(t, string(oaiRespOut), `"include_obfuscation"`)
	assert.Contains(t, string(oaiRespOut), `"inference_geo":"us"`)
	assert.Contains(t, string(oaiRespOut), `"speed":"fast"`)

	geminiOut, err := RemoveDisabledFieldsForFormat(payload, types.RelayFormatGemini, settings, false)
	require.NoError(t, err)
	assert.Equal(t, string(payload), string(geminiOut))
}

func TestInitChannelMetaResetsRuntimeHeadersOverrideAndClonesMultiValueHeaders(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	req := httptest.NewRequest(http.MethodPost, "/v1/messages", nil)
	req.Header.Add("Anthropic-Beta", "prompt-caching-2024-07-31")
	req.Header.Add("Anthropic-Beta", "interleaved-thinking-2025-05-14")
	c.Request = req
	c.Set(string(constant.ContextKeyChannelType), constant.ChannelTypeAnthropic)
	c.Set(string(constant.ContextKeyOriginalModel), "claude-opus-5-5")

	info := GenRelayInfoClaude(c, &dto.ClaudeRequest{Model: "claude-opus-5-5"})
	assert.Equal(t, "prompt-caching-2024-07-31,interleaved-thinking-2025-05-14", info.RequestHeaders["Anthropic-Beta"])

	info.RuntimeHeadersOverride = map[string]any{"X-Attempt-1": "leak"}
	info.UseRuntimeHeadersOverride = true
	info.InitChannelMeta(c)
	assert.False(t, info.UseRuntimeHeadersOverride)
	assert.Nil(t, info.RuntimeHeadersOverride)
}

func TestReasoningEffortFromJSONDetectsClaudeBetweenToolsAndDomesticOpenAIControls(t *testing.T) {
	effort, exists := ReasoningEffortFromJSON(types.RelayFormatClaude, []byte(`{"model":"claude-sonnet-5-5","thinking":{"type":"between_tools"}}`))
	assert.True(t, exists)
	assert.Equal(t, "none", effort)

	effort, exists = ReasoningEffortFromJSON(types.RelayFormatOpenAI, []byte(`{"model":"glm-5.3","thinking":{"type":"disabled"}}`))
	assert.True(t, exists)
	assert.Equal(t, "none", effort)

	effort, exists = ReasoningEffortFromJSON(types.RelayFormatOpenAI, []byte(`{"model":"kimi-k3.1-pro","chat_template_kwargs":{"thinking":false}}`))
	assert.True(t, exists)
	assert.Equal(t, "none", effort)

	effort, exists = ReasoningEffortFromJSON(types.RelayFormatOpenAI, []byte(`{"model":"qwen4-max","enable_thinking":true}`))
	assert.True(t, exists)
	assert.Equal(t, "high", effort)
}
