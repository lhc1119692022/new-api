package helper

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/gin-gonic/gin"
	"github.com/samber/lo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestResolveIncomingBillingExprRequestInput(t *testing.T) {
	gin.SetMode(gin.TestMode)
	body := []byte(`{"service_tier":"fast"}`)
	for _, tc := range []struct {
		name      string
		frozen    *billingexpr.RequestInput
		readsBody bool
		wantBody  []byte
	}{
		{name: "param expression reads the body", readsBody: true, wantBody: body},
		{name: "expression without param leaves the body unread"},
		{name: "later param expression reads a body the snapshot skipped", frozen: &billingexpr.RequestInput{}, readsBody: true, wantBody: body},
		{name: "frozen body is kept", frozen: &billingexpr.RequestInput{Body: []byte(`{"service_tier":"flex"}`)}, readsBody: true, wantBody: []byte(`{"service_tier":"flex"}`)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", bytes.NewReader(body))
			ctx.Request.Header.Set("Content-Type", "application/json")
			t.Cleanup(func() { common.CleanupBodyStorage(ctx) })
			info := &relaycommon.RelayInfo{
				RequestHeaders:      map[string]string{"Content-Type": "application/json"},
				BillingRequestInput: tc.frozen,
			}

			input, err := ResolveIncomingBillingExprRequestInput(ctx, info, tc.readsBody)
			require.NoError(t, err)
			assert.Equal(t, tc.wantBody, input.Body)
			assert.Equal(t, "application/json", input.Headers["Content-Type"])
		})
	}
}

func TestBuildBillingExprRequestInputFromRequest(t *testing.T) {
	request := &dto.GeneralOpenAIRequest{
		Model:  "gemini-3.1-pro-preview",
		Stream: lo.ToPtr(true),
		Messages: []dto.Message{
			{
				Role:    "user",
				Content: "hi",
			},
		},
		MaxTokens: lo.ToPtr(uint(3000)),
	}

	input, err := BuildBillingExprRequestInputFromRequest(request, map[string]string{
		"Content-Type": "application/json",
		"X-Test":       "1",
	})
	require.NoError(t, err)
	require.Equal(t, "application/json", input.Headers["Content-Type"])
	require.Equal(t, "1", input.Headers["X-Test"])
	require.True(t, ojson.GetBytes(input.Body, "stream").Bool())
	require.Equal(t, "user", ojson.GetBytes(input.Body, "messages.0.role").String())
	require.Equal(t, float64(3000), ojson.GetBytes(input.Body, "max_tokens").Float())
}

func TestResolveVideoBillingRequestInput(t *testing.T) {
	for _, tc := range []struct {
		name    string
		body    string
		want    *float64
		wantErr bool
	}{
		{name: "numeric seconds", body: `{"model":"magi-2","seconds":5}`, want: lo.ToPtr(5.0)},
		{name: "string seconds", body: `{"model":"magi-2","seconds":"8"}`, want: lo.ToPtr(8.0)},
		{name: "duration field", body: `{"model":"magi-2","duration":10}`, want: lo.ToPtr(10.0)},
		{name: "nested parameters duration", body: `{"model":"magi-2","parameters":{"duration":4.5}}`, want: lo.ToPtr(4.5)},
		{name: "nested metadata seconds", body: `{"model":"seedance-2.5","metadata":{"seconds":7}}`, want: lo.ToPtr(7.0)},
		{name: "smart duration minus one defaults to nil", body: `{"model":"seedance-2.5","seconds":-1}`},
		{name: "smart duration field minus one defaults to nil", body: `{"model":"wan-3.0","duration":-1}`},
		{name: "omitted defaults to nil", body: `{"model":"magi-2"}`},
		{name: "rejects zero", body: `{"seconds":0}`, wantErr: true},
		{name: "rejects negative", body: `{"duration":-2}`, wantErr: true},
		{name: "rejects oversized", body: `{"seconds":3601}`, wantErr: true},
		{name: "rejects non-numeric string", body: `{"seconds":"abc"}`, wantErr: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/videos", bytes.NewReader([]byte(tc.body)))
			ctx.Request.Header.Set("Content-Type", "application/json")
			t.Cleanup(func() { common.CleanupBodyStorage(ctx) })

			input, err := ResolveVideoBillingRequestInput(ctx, &relaycommon.RelayInfo{}, billingexpr.RequestInput{})
			if tc.wantErr {
				require.Error(t, err)
				return
			}
			require.NoError(t, err)
			if tc.want == nil {
				assert.Nil(t, input.VideoSeconds)
			} else {
				require.NotNil(t, input.VideoSeconds)
				assert.InDelta(t, *tc.want, *input.VideoSeconds, 1e-9)
			}
		})
	}
}

func TestCompactTaskBillingRequestBodyStripsLargeFields(t *testing.T) {
	raw := []byte(`{"model":"seedance-2.5","prompt":"very long prompt","resolution":"1080p","image":"data:image/png;base64,AAAA","metadata":{"resolution":"1080p","ratio":"16:9","generate_audio":true,"content":[{"type":"image_url"}]}}`)
	compacted := CompactTaskBillingRequestBody(raw)
	require.NotEmpty(t, compacted)
	assert.Equal(t, "1080p", ojson.GetBytes(compacted, "resolution").String())
	assert.Equal(t, "1080p", ojson.GetBytes(compacted, "metadata.resolution").String())
	assert.False(t, ojson.GetBytes(compacted, "prompt").Exists())
	assert.False(t, ojson.GetBytes(compacted, "image").Exists())
	assert.False(t, ojson.GetBytes(compacted, "metadata.content").Exists())
}

func TestBillingExprReadsPlusJSONAndCanonicalizesDuplicateKeys(t *testing.T) {
	gin.SetMode(gin.TestMode)

	t.Run("accepts plus-json content type", func(t *testing.T) {
		body := []byte(`{"model":"sora-2","seconds":12,"resolution":"1080p"}`)
		ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
		ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/videos", bytes.NewReader(body))
		ctx.Request.Header.Set("Content-Type", "application/problem+json")
		t.Cleanup(func() { common.CleanupBodyStorage(ctx) })

		input, err := ResolveIncomingBillingExprRequestInput(ctx, &relaycommon.RelayInfo{}, true)
		require.NoError(t, err)
		assert.Equal(t, "1080p", ojson.GetBytes(input.Body, "resolution").String())

		videoInput, err := ResolveVideoBillingRequestInput(ctx, &relaycommon.RelayInfo{}, input)
		require.NoError(t, err)
		require.NotNil(t, videoInput.VideoSeconds)
		assert.InDelta(t, 12.0, *videoInput.VideoSeconds, 1e-9)
	})

	t.Run("duplicate keys use last key matching upstream json decode", func(t *testing.T) {
		body := []byte(`{"model":"sora-2","seconds":1,"seconds":15,"resolution":"480p","resolution":"1080p"}`)
		ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
		ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/videos", bytes.NewReader(body))
		ctx.Request.Header.Set("Content-Type", "application/json")
		t.Cleanup(func() { common.CleanupBodyStorage(ctx) })

		input, err := ResolveIncomingBillingExprRequestInput(ctx, &relaycommon.RelayInfo{}, true)
		require.NoError(t, err)
		assert.Equal(t, "1080p", ojson.GetBytes(input.Body, "resolution").String())

		videoInput, err := ResolveVideoBillingRequestInput(ctx, &relaycommon.RelayInfo{}, input)
		require.NoError(t, err)
		require.NotNil(t, videoInput.VideoSeconds)
		assert.InDelta(t, 15.0, *videoInput.VideoSeconds, 1e-9)
	})
}

func TestNativeImageRequestRejectsUnsupportedBatchBeforeReservation(t *testing.T) {
	for _, body := range []string{`{"n":4}`, `{"generationConfig":{"candidateCount":4}}`, `{"generation_config":{"candidate_count":2}}`} {
		var request dto.GeminiChatRequest
		require.NoError(t, common.UnmarshalJsonStr(body, &request))
		_, err := ResolveImageBillingRequestInput(nil, &relaycommon.RelayInfo{Request: &request, OriginModelName: "gemini-nano-banana-3"}, billingexpr.RequestInput{})
		require.Error(t, err, body)
	}
}

func TestResolveGeminiNativeImageBillingRequestPreservesBody(t *testing.T) {
	gin.SetMode(gin.TestMode)

	const expr = `(tier("image", fixed(0.1)) * image_count) * (param("generationConfig.imageConfig.imageSize") == "8K" || param("generationConfig.imageConfig.imageSize") == "8k" || param("generation_config.image_config.image_size") == "8K" || param("generation_config.image_config.image_size") == "8k" || param("response_format.image_size") == "8K" || param("response_format.image_size") == "8k" || param("size") == "8K" || param("size") == "8k" || param("resolution") == "8K" || param("resolution") == "8k" ? 2.5 : 1)`

	tests := []struct {
		name    string
		body    string
		wantUSD float64
	}{
		{
			name:    "camelCase 8K preserved for GeminiChatRequest",
			body:    `{"contents":[{"role":"user","parts":[{"text":"render a poster"}]}],"generationConfig":{"imageConfig":{"imageSize":"8K"}}}`,
			wantUSD: 0.25,
		},
		{
			name:    "snake_case 8k preserved for GeminiChatRequest",
			body:    `{"contents":[{"role":"user","parts":[{"text":"render a poster"}]}],"generation_config":{"image_config":{"image_size":"8k"}}}`,
			wantUSD: 0.25,
		},
		{
			name:    "standard 4K preserved for GeminiChatRequest",
			body:    `{"contents":[{"role":"user","parts":[{"text":"render a poster"}]}],"generationConfig":{"imageConfig":{"imageSize":"4K"}}}`,
			wantUSD: 0.1,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			ctx.Request = httptest.NewRequest(http.MethodPost, "/v1beta/models/gemini-nano-banana-3:generateContent", bytes.NewReader([]byte(tc.body)))
			ctx.Request.Header.Set("Content-Type", "application/json")
			t.Cleanup(func() { common.CleanupBodyStorage(ctx) })

			info := &relaycommon.RelayInfo{
				Request:        &dto.GeminiChatRequest{},
				RequestHeaders: map[string]string{"Content-Type": "application/json"},
			}

			input, err := ResolveIncomingBillingExprRequestInput(ctx, info, true)
			require.NoError(t, err)
			input, err = ResolveImageBillingRequestInput(ctx, info, input)
			require.NoError(t, err)

			assert.JSONEq(t, tc.body, string(input.Body))
			assert.Nil(t, input.ImageCount)

			rawCost, trace, err := billingexpr.RunExprWithRequest(expr, billingexpr.TokenParams{}, input)
			require.NoError(t, err)
			assert.InDelta(t, tc.wantUSD*1_000_000, rawCost, 1e-6)
			assert.Equal(t, billingexpr.BillingUnitRequest, trace.BillingUnit)
			require.NotNil(t, trace.ImageCount)
			assert.Equal(t, 1, *trace.ImageCount)
		})
	}
}

func TestResolveImageBillingRequestInputPreservesScalarResolutionAndExcludesMedia(t *testing.T) {
	const expr = `(tier("image", fixed(0.1)) * image_count) * (param("resolution") == "8k" || param("resolution") == "8K" ? 2.5 : 1)`

	req := &dto.ImageRequest{
		Model:  "gemini-nano-banana-3",
		Prompt: "huge prompt that must stay excluded",
		N:      lo.ToPtr(uint(2)),
		Image:  []byte(`"data:image/png;base64,AAAA"`),
		Extra: map[string]json.RawMessage{
			"resolution":     []byte(`"8k"`),
			"prompt_enhance": []byte(`true`),
		},
	}
	info := &relaycommon.RelayInfo{Request: req, OriginModelName: req.Model}
	input, err := ResolveImageBillingRequestInput(nil, info, billingexpr.RequestInput{})
	require.NoError(t, err)
	assert.Equal(t, "8k", ojson.GetBytes(input.Body, "resolution").String())
	assert.True(t, ojson.GetBytes(input.Body, "prompt_enhance").Bool())
	assert.False(t, ojson.GetBytes(input.Body, "prompt").Exists())
	assert.False(t, ojson.GetBytes(input.Body, "image").Exists())
	require.NotNil(t, input.ImageCount)
	assert.Equal(t, 2, *input.ImageCount)

	rawCost, trace, err := billingexpr.RunExprWithRequest(expr, billingexpr.TokenParams{}, input)
	require.NoError(t, err)
	assert.InDelta(t, 0.5*1_000_000, rawCost, 1e-6)
	assert.Equal(t, billingexpr.BillingUnitRequest, trace.BillingUnit)
	require.NotNil(t, trace.ImageCount)
	assert.Equal(t, 2, *trace.ImageCount)
}
