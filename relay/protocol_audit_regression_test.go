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
	"github.com/QuantumNous/new-api/model"
	relaychannel "github.com/QuantumNous/new-api/relay/channel"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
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

func TestGeminiNanoBanana3HardMaskAndImageCostTierThroughGeminiHelper(t *testing.T) {
	gin.SetMode(gin.TestMode)
	service.InitHttpClient()

	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Channel{}, &model.Log{}, &model.QuotaData{}))

	oldDB := model.DB
	oldLogDB := model.LOG_DB
	oldLogConsume := common.LogConsumeEnabled
	model.DB = db
	model.LOG_DB = db
	common.LogConsumeEnabled = false
	t.Cleanup(func() {
		model.DB = oldDB
		model.LOG_DB = oldLogDB
		common.LogConsumeEnabled = oldLogConsume
	})

	cases := []struct {
		name           string
		channelType    int
		modelMapping   map[string]string
		apiVersion     string
		otherSettings  dto.ChannelOtherSettings
		passThrough    bool
		reqJSON        string
		initialTier    string
		wantPath       string
		wantTier       string
		requestSize    string
		overrideSize   string
		checkCanonical bool
	}{
		{
			name:        "gemini native snake_case mask and 8K",
			channelType: constant.ChannelTypeGemini,
			reqJSON: `{
				"contents":[{"role":"user","parts":[
					{"text":"edit mask"},
					{"inline_data":{"mime_type":"image/png","data":"iVBORw0KGgo="},"image_metadata":{"reference_type":"BASE_IMAGE"}},
					{"inline_data":{"mime_type":"image/png","data":"iVBORw0KGgo="},"image_metadata":{"reference_type":"MASK"}}
				]}],
				"generation_config":{
					"response_modalities":["IMAGE"],
					"image_config":{"aspect_ratio":"1:1","image_size":"8K"},
					"response_format":{"image":{"mime_type":"IMAGE_PNG"}}
				}
			}`,
			initialTier:    "4k",
			wantPath:       "/v1beta/models/gemini-nano-banana-3:generateContent",
			wantTier:       "8k",
			requestSize:    "8K",
			checkCanonical: true,
		},
		{
			name:        "vertex global endpoint camelCase mask and 4K",
			channelType: constant.ChannelTypeVertexAi,
			apiVersion:  `{"default":"global"}`,
			otherSettings: dto.ChannelOtherSettings{
				VertexKeyType:   dto.VertexKeyTypeAPIKey,
				VertexProjectID: "test-project",
			},
			reqJSON: `{
				"contents":[{"role":"user","parts":[
					{"inlineData":{"mimeType":"image/png","data":"iVBORw0KGgo="},"imageMetadata":{"referenceType":"BASE_IMAGE"}},
					{"inlineData":{"mimeType":"image/png","data":"iVBORw0KGgo="},"imageMetadata":{"referenceType":"MASK"}}
				]}],
				"generationConfig":{"imageConfig":{"imageSize":"4K"}}
			}`,
			wantPath:       "/v1/projects/test-project/locations/global/publishers/google/models/gemini-nano-banana-3:generateContent",
			wantTier:       "4k",
			requestSize:    "4K",
			checkCanonical: true,
		},
		{
			name:         "newapi mapped nano-banana-3 default 1k",
			channelType:  constant.ChannelTypeNewAPI,
			modelMapping: map[string]string{"gemini-nano-banana-3": "nano-banana-3"},
			reqJSON: `{
				"contents":[{"role":"user","parts":[{"text":"draw a cat"}]}]
			}`,
			initialTier: "8k",
			wantPath:    "/v1beta/models/nano-banana-3:generateContent",
			wantTier:    "1k",
		},
		{
			name:        "upscale without explicit imageSize leaves tier empty",
			channelType: constant.ChannelTypeGemini,
			reqJSON: `{
				"contents":[{"role":"user","parts":[{"inlineData":{"mimeType":"image/png","data":"iVBORw0KGgo="}}]}],
				"generationConfig":{"imageConfig":{"task":"UPSCALE"}}
			}`,
			initialTier: "8k",
			wantPath:    "/v1beta/models/gemini-nano-banana-3:generateContent",
			wantTier:    "",
		},
		{
			name:        "passthrough body records 8k tier",
			channelType: constant.ChannelTypeGemini,
			passThrough: true,
			reqJSON: `{
				"contents":[{"role":"user","parts":[
					{"inlineData":{"mimeType":"image/png","data":"iVBORw0KGgo="},"imageMetadata":{"referenceType":"BASE_IMAGE"}},
					{"inlineData":{"mimeType":"image/png","data":"iVBORw0KGgo="},"imageMetadata":{"referenceType":"MASK"}}
				]}],
				"generationConfig":{"imageConfig":{"imageSize":"8K"}}
			}`,
			initialTier: "1k",
			wantPath:    "/v1beta/models/gemini-nano-banana-3:generateContent",
			wantTier:    "8k",
			requestSize: "8K",
		},
		{
			name:         "wire imageSize differs after channel override",
			channelType:  constant.ChannelTypeGemini,
			reqJSON:      `{"contents":[{"role":"user","parts":[{"text":"cat"}]}],"generationConfig":{"imageConfig":{"imageSize":"1K"}}}`,
			wantPath:     "/v1beta/models/gemini-nano-banana-3:generateContent",
			wantTier:     "2k",
			requestSize:  "1K",
			overrideSize: "2K",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var capturedPath string
			var capturedBody []byte
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				capturedPath = r.URL.Path
				var readErr error
				capturedBody, readErr = io.ReadAll(r.Body)
				require.NoError(t, readErr)
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(`{"candidates":[{"content":{"role":"model","parts":[{"inlineData":{"mimeType":"image/png","data":"YQ=="}}]}}],"usageMetadata":{"promptTokenCount":5,"candidatesTokenCount":1,"totalTokenCount":6}}`))
			}))
			defer upstream.Close()

			var geminiReq dto.GeminiChatRequest
			require.NoError(t, common.Unmarshal([]byte(tc.reqJSON), &geminiReq))

			rec := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(rec)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1beta/models/gemini-nano-banana-3:generateContent", strings.NewReader(tc.reqJSON))
			c.Request.Header.Set("Content-Type", "application/json")
			common.SetContextKey(c, constant.ContextKeyChannelType, tc.channelType)
			common.SetContextKey(c, constant.ContextKeyChannelId, 225)
			common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, upstream.URL)
			common.SetContextKey(c, constant.ContextKeyChannelKey, "sk-upstream-key")
			common.SetContextKey(c, constant.ContextKeyOriginalModel, "gemini-nano-banana-3")
			if tc.apiVersion != "" {
				c.Set("region", tc.apiVersion)
			}
			if len(tc.modelMapping) > 0 {
				rawMap, marshalErr := common.Marshal(tc.modelMapping)
				require.NoError(t, marshalErr)
				common.SetContextKey(c, constant.ContextKeyChannelModelMapping, string(rawMap))
			}
			if tc.overrideSize != "" {
				common.SetContextKey(c, constant.ContextKeyChannelParamOverride, map[string]any{"operations": []any{map[string]any{"mode": "set", "path": "generationConfig.imageConfig.imageSize", "value": tc.overrideSize}}})
			}
			common.SetContextKey(c, constant.ContextKeyChannelOtherSetting, tc.otherSettings)
			common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{PassThroughBodyEnabled: tc.passThrough})

			info := relaycommon.GenRelayInfoGemini(c, &geminiReq)
			info.ImageCostTier = tc.initialTier
			info.Billing = &imageReservation{limit: 500000}

			apiErr := GeminiHelper(c, info)
			require.Nil(t, apiErr)
			assert.Equal(t, tc.wantPath, capturedPath)
			assert.Equal(t, tc.wantTier, info.ImageCostTier)
			assert.Equal(t, tc.requestSize, info.ImageSizes.Requested)
			sentSize := tc.requestSize
			if tc.overrideSize != "" {
				sentSize = tc.overrideSize
			}
			assert.Equal(t, sentSize, info.ImageSizes.Upstream)
			assert.Equal(t, 1, info.ImageSizes.Unknown)
			assert.Empty(t, info.ImageSizes.Actual)
			if tc.checkCanonical {
				var sent map[string]json.RawMessage
				require.NoError(t, common.Unmarshal(capturedBody, &sent))
				assert.Contains(t, string(sent["contents"]), `"imageMetadata":{"referenceType":"BASE_IMAGE"}`)
				assert.Contains(t, string(sent["contents"]), `"imageMetadata":{"referenceType":"MASK"}`)
				assert.NotContains(t, string(sent["contents"]), `"image_metadata"`)
				assert.NotContains(t, string(sent["contents"]), `"reference_type"`)
			}
		})
	}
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
