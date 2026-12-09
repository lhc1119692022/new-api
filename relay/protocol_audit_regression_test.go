package relay

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	relaychannel "github.com/QuantumNous/new-api/relay/channel"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGeminiNanoBanana3PreservesPartImageMetadataAndResponseFormatEndToEnd(t *testing.T) {
	gin.SetMode(gin.TestMode)

	var capturedPath string
	var capturedQuery string
	var capturedBody []byte
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		capturedPath = r.URL.Path
		capturedQuery = r.URL.RawQuery
		var err error
		capturedBody, err = io.ReadAll(r.Body)
		require.NoError(t, err)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"candidates":[{"content":{"role":"model","parts":[{"text":"ok"}]}}],"usageMetadata":{"promptTokenCount":5,"candidatesTokenCount":1,"totalTokenCount":6}}`))
	}))
	defer upstream.Close()

	reqJSON := `{
		"contents":[{
			"role":"user",
			"parts":[
				{"text":"edit mask"},
				{"inlineData":{"mimeType":"image/png","data":"iVBORw0KGgo="},"imageMetadata":{"referenceType":"BASE_IMAGE"}},
				{"inlineData":{"mimeType":"image/png","data":"iVBORw0KGgo="},"imageMetadata":{"referenceType":"MASK"}}
			]
		}],
		"generationConfig":{
			"responseModalities":["IMAGE"],
			"imageConfig":{"aspectRatio":"1:1","imageSize":"8K"},
			"responseFormat":{"image":{"mimeType":"IMAGE_PNG"}}
		}
	}`
	var geminiReq dto.GeminiChatRequest
	require.NoError(t, common.Unmarshal([]byte(reqJSON), &geminiReq))

	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1beta/models/gemini-nano-banana-3:generateContent?key=sk-user-secret", strings.NewReader(reqJSON))
	c.Request.Header.Set("Content-Type", "application/json")
	common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeNewAPI)
	common.SetContextKey(c, constant.ContextKeyChannelId, 103)
	common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, upstream.URL)
	common.SetContextKey(c, constant.ContextKeyChannelKey, "sk-upstream-key")
	common.SetContextKey(c, constant.ContextKeyOriginalModel, "gemini-nano-banana-3")
	common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{PassThroughBodyEnabled: false})

	info := relaycommon.GenRelayInfoGemini(c, &geminiReq)
	info.InitChannelMeta(c)
	cloned, err := common.DeepCopy(&geminiReq)
	require.NoError(t, err)
	adaptor := GetAdaptor(info.ApiType)
	require.NotNil(t, adaptor)
	adaptor.Init(info)
	converted, err := adaptor.ConvertGeminiRequest(c, info, cloned)
	require.NoError(t, err)
	wireBytes, err := common.Marshal(converted)
	require.NoError(t, err)

	respAny, err := adaptor.DoRequest(c, info, strings.NewReader(string(wireBytes)))
	require.NoError(t, err)
	httpResp := respAny.(*http.Response)
	_ = httpResp.Body.Close()

	assert.Equal(t, "/v1beta/models/gemini-nano-banana-3:generateContent", capturedPath)
	assert.Empty(t, capturedQuery, "client ?key= must never leak to upstream NewAPI relay")
	var sent map[string]json.RawMessage
	require.NoError(t, common.Unmarshal(capturedBody, &sent))
	assert.Contains(t, string(sent["contents"]), `"imageMetadata":{"referenceType":"BASE_IMAGE"}`)
	assert.Contains(t, string(sent["contents"]), `"imageMetadata":{"referenceType":"MASK"}`)
	assert.Contains(t, string(sent["generationConfig"]), `"responseFormat":{"image":{"mimeType":"IMAGE_PNG"}}`)
}

func TestCountTokensPayloadOmitsEmptyGeminiGenerationConfigAndRewritesWrappedModel(t *testing.T) {
	var plain dto.GeminiChatRequest
	require.NoError(t, common.Unmarshal([]byte(`{"contents":[{"role":"user","parts":[{"text":"hi"}]}]}`), &plain))
	out, err := marshalCountTokensPayload(&plain, "gemini-4-neon")
	require.NoError(t, err)
	assert.NotContains(t, string(out), `"generationConfig"`)

	var wrapped dto.GeminiChatRequest
	require.NoError(t, common.Unmarshal([]byte(`{"generateContentRequest":{"model":"models/alias-model","contents":[{"role":"user","parts":[{"text":"hi"}]}]}}`), &wrapped))
	wrappedOut, err := marshalCountTokensPayload(&wrapped, "gemini-4-neon")
	require.NoError(t, err)
	assert.Contains(t, string(wrappedOut), `"model":"models/gemini-4-neon"`)
}

func TestWildcardHeaderOverrideProtectsContentTypeDisableImageStreamAcceptAndMergesClaudeBeta(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil)
	c.Request.Header.Set("Content-Type", "multipart/form-data; boundary=client-boundary")
	c.Request.Header.Set("Accept", "text/event-stream")
	c.Request.Header.Set("X-Custom-Trace", "trace-1")

	info := &relaycommon.RelayInfo{
		RelayFormat: types.RelayFormatOpenAIImage,
		RelayMode:   relayconstant.RelayModeImagesEdits,
		ChannelMeta: &relaycommon.ChannelMeta{
			HeadersOverride: map[string]any{"*": true},
			ChannelSetting:  dto.ChannelSettings{DisableImageStream: true},
		},
	}
	req := httptest.NewRequest(http.MethodPost, "https://upstream.example.com/v1/images/edits", nil)
	req.Header.Set("Content-Type", "multipart/form-data; boundary=rebuilt-boundary")
	req.Header.Set("Accept", "application/json")

	require.NoError(t, relaychannel.ApplyHeaderOverride(info, c, req))
	assert.Equal(t, "multipart/form-data; boundary=rebuilt-boundary", req.Header.Get("Content-Type"))
	assert.Equal(t, "application/json", req.Header.Get("Accept"))
	assert.Equal(t, "trace-1", req.Header.Get("X-Custom-Trace"))

	claudeCtx, _ := gin.CreateTestContext(httptest.NewRecorder())
	claudeCtx.Request = httptest.NewRequest(http.MethodPost, "/v1/messages", nil)
	claudeInfo := &relaycommon.RelayInfo{
		RelayFormat: types.RelayFormatClaude,
		ChannelMeta: &relaycommon.ChannelMeta{
			HeadersOverride: map[string]any{"Anthropic-Beta": "prompt-caching-2024-07-31,interleaved-thinking-2025-05-14"},
		},
	}
	claudeReq := httptest.NewRequest(http.MethodPost, "https://upstream.example.com/v1/messages", nil)
	claudeReq.Header.Set("anthropic-beta", "model-configured-beta-2026-01-01,prompt-caching-2024-07-31")
	require.NoError(t, relaychannel.ApplyHeaderOverride(claudeInfo, claudeCtx, claudeReq))
	assert.Equal(t, "model-configured-beta-2026-01-01,prompt-caching-2024-07-31,interleaved-thinking-2025-05-14", claudeReq.Header.Get("anthropic-beta"))
}
