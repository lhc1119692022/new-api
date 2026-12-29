package helper

import (
	"bytes"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestFlux3ImageGenerationContract(t *testing.T) {
	for _, tc := range []struct {
		name, fields, resolution, ratio string
	}{
		{"default", `"prompt":"ink drawing"`, "1k", "1:1"},
		{"square", `"prompt":"cat","resolution":"1k","aspect_ratio":"1:1","n":1`, "1k", "1:1"},
		{"landscape", `"prompt":"cat","resolution":"2k","aspectRatio":"16:9"`, "2k", "16:9"},
		{"portrait", `"prompt":"cat","resolution":"4K","ratio":"9:16"`, "4k", "9:16"},
		{"legacy url", `"prompt":"cat","aspect_ratio":"4:3","response_format":"url"`, "1k", "4:3"},
		{"maximum prompt", `"prompt":"` + strings.Repeat("画", 3500) + `","aspect_ratio":"3:4","async":true`, "1k", "3:4"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(`{"model":"flux-3-image",`+tc.fields+`}`))
			c.Request.Header.Set("Content-Type", "application/json")
			req, err := GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesGenerations)
			require.NoError(t, err)
			body, err := common.Marshal(req)
			require.NoError(t, err)
			assert.JSONEq(t, fmt.Sprintf(`{"model":"flux-3-image","prompt":%q,"resolution":%q,"aspect_ratio":%q,"n":1}`, req.Prompt, tc.resolution, tc.ratio), string(body))
		})
	}

	for _, fields := range []string{
		`"prompt":""`, `"prompt":"  "`, `"prompt":"` + strings.Repeat("画", 3501) + `"`,
		`"prompt":"test","resolution":768`, `"prompt":"test","resolution":"768"`,
		`"prompt":"test","resolution":"4k "`, `"prompt":"test","resolution":null`,
		`"prompt":"test","resolution":"high 1k"`, `"prompt":"test","quality":"high"`,
		`"prompt":"test","size":"1024x1024"`, `"prompt":"test","aspect_ratio":"2:1"`,
		`"prompt":"test","aspect_ratio":"1:1","ratio":"4:3"`, `"prompt":"test","ratio":1`,
		`"prompt":"test","image":"ref"`, `"prompt":"test","images":["ref"]`,
		`"prompt":"test","n":0`, `"prompt":"test","n":2`, `"prompt":"test","parameters":{"n":2}`,
		`"prompt":"test","metadata":{"resolution":"768"}`, `"prompt":"test","response_format":"b64_json"`,
	} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(`{"model":"flux-3-image",`+fields+`}`))
		c.Request.Header.Set("Content-Type", "application/json")
		_, err := GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesGenerations)
		assert.Error(t, err, "invalid request: %.100s", fields)
	}

	var form bytes.Buffer
	writer := multipart.NewWriter(&form)
	require.NoError(t, writer.WriteField("model", "flux-3-image"))
	require.NoError(t, writer.WriteField("prompt", "a cat"))
	require.NoError(t, writer.Close())
	for contentType, body := range map[string]string{
		"application/json":           `{"model":"flux-3-image","prompt":"a cat"}`,
		writer.FormDataContentType(): form.String(),
	} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", strings.NewReader(body))
		c.Request.Header.Set("Content-Type", contentType)
		_, err := GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesEdits)
		require.ErrorContains(t, err, "/v1/images/generations")
	}
}

func TestLegacyDalleValidationAndPricesRemainCompatible(t *testing.T) {
	for _, tc := range []struct {
		body, size, quality string
		ratio               float64
		invalid             bool
	}{
		{body: `{"model":"dall-e-2"}`, size: "1024x1024", ratio: 1},
		{body: `{"model":"dall-e"}`, size: "1024x1024", ratio: 1},
		{body: `{"model":"dall-e-3"}`, size: "1024x1024", quality: "standard", ratio: 1},
		{body: `{"model":"dall-e-2","size":"256x256"}`, size: "256x256", ratio: 0.4},
		{body: `{"model":"dall-e-2","size":"512x512","quality":"hd"}`, size: "512x512", quality: "hd", ratio: 0.45},
		{body: `{"model":"dall-e-3","quality":"hd"}`, size: "1024x1024", quality: "hd", ratio: 2},
		{body: `{"model":"dall-e-3","size":"1024x1792","quality":"hd"}`, size: "1024x1792", quality: "hd", ratio: 3},
		{body: `{"model":"dall-e-3","size":"1792x1024"}`, size: "1792x1024", quality: "standard", ratio: 2},
		{body: `{"model":"dall-e-3","size":"256x256"}`, invalid: true},
		{body: `{"model":"dall-e-2","size":"1024x1792"}`, invalid: true},
	} {
		t.Run(tc.body, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", bytes.NewBufferString(tc.body))
			c.Request.Header.Set("Content-Type", "application/json")
			request, err := GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesGenerations)
			if tc.invalid {
				require.Error(t, err)
				return
			}
			require.NoError(t, err)
			assert.Equal(t, tc.size, request.Size)
			assert.Equal(t, tc.quality, request.Quality)
			assert.Equal(t, tc.ratio, request.GetTokenCountMeta().ImagePriceRatio)
		})
	}
}

// TestGetAndValidOpenAIImageRequestMultipartStream verifies multipart image
// edit parsing: the stream field is parsed and validated, and the request body
// stays replayable for the upstream request.
func TestGetAndValidOpenAIImageRequestMultipartStream(t *testing.T) {
	gin.SetMode(gin.TestMode)

	newContext := func(t *testing.T, streamValue string, withImage bool) (*gin.Context, string) {
		var body bytes.Buffer
		writer := multipart.NewWriter(&body)
		require.NoError(t, writer.WriteField("model", "gpt-image-1"))
		require.NoError(t, writer.WriteField("prompt", "edit this image"))
		require.NoError(t, writer.WriteField("stream", streamValue))
		require.NoError(t, writer.WriteField("response_format", "url"))
		if withImage {
			part, err := writer.CreateFormFile("image", "input.png")
			require.NoError(t, err)
			_, err = part.Write([]byte("fake image"))
			require.NoError(t, err)
		}
		require.NoError(t, writer.Close())
		originalBody := body.String()

		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", &body)
		c.Request.Header.Set("Content-Type", writer.FormDataContentType())
		return c, originalBody
	}

	t.Run("valid stream value keeps body replayable", func(t *testing.T) {
		c, originalBody := newContext(t, "true", true)

		req, err := GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesEdits)
		require.NoError(t, err)
		require.NotNil(t, req.Stream)
		require.True(t, *req.Stream)
		require.True(t, req.IsStream(c.Request))
		require.Equal(t, "url", req.ResponseFormat)

		bodyAfterValidation, err := io.ReadAll(c.Request.Body)
		require.NoError(t, err)
		require.Equal(t, originalBody, string(bodyAfterValidation))

		form, err := common.ParseMultipartFormReusable(c)
		require.NoError(t, err)
		require.Equal(t, "true", url.Values(form.Value).Get("stream"))
		require.Len(t, form.File["image"], 1)
		billing, err := ResolveImageBillingRequestInput(c, &relaycommon.RelayInfo{Request: req}, billingexpr.RequestInput{})
		require.NoError(t, err)
		require.Equal(t, 1, *billing.ImageCount)
		require.NotContains(t, string(billing.Body), "fake image")
		require.NotContains(t, string(billing.Body), "edit this image")
	})

	t.Run("invalid stream value is rejected", func(t *testing.T) {
		c, _ := newContext(t, "notabool", false)

		_, err := GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesEdits)
		require.Error(t, err)
		require.Contains(t, err.Error(), "invalid stream value")
	})
}

// Provider `parameters.n` is still bounded at ingress so a malformed multiplier
// is a client error, but the billing quantity always follows the top-level n:
// Ali image requests are served by the alibaba task plugin, which owns the
// DashScope parameters.n semantics.
func TestImageBatchSplitProducts(t *testing.T) {
	n := uint(2)
	for _, name := range []string{"midjourney-v8.2-特惠", "gpt-image-2.5-flare-受限", "gpt-image-2.6-flare-受限"} {
		if _, _, err := (ImageBatch{N: &n}).Quantity(name, nil); err == nil {
			t.Errorf("%s: public ID must not bypass the single-output limit", name)
		}
	}
}

func TestImageTransferQuantityAndInputCharge(t *testing.T) {
	const ref = `"https://cdn.example/reference.png"`
	for _, tc := range []struct {
		fields string
		units  int
		fee    float64
	}{
		{`"n":16,"size":"1.5K","images":[` + ref + `,` + ref + `]`, 16, 0.08},
		{`"n":1,"size":"2048x2048","image":` + ref + `,"layer_decomposition":true,"layer_decomposition_options":{"max_images":6}`, 6, 0.04},
		{`"image":` + ref + `,"layer_decomposition":true`, 30, 0.04},
		{`"n":17`, 0, 0}, {`"n":0`, 0, 0}, {`"size":"1024x1024","resolution":"2K"`, 0, 0}, {`"size":"4096x4096"`, 0, 0},
		{`"image":` + ref + `,"images":[` + ref + `]`, 0, 0}, {`"image":""`, 0, 0}, {`"image_url":` + ref, 0, 0},
		{`"image":` + ref + `,"provider_options":{"layer":true}`, 0, 0}, {`"mask":` + ref, 0, 0},
		{`"layer_decomposition":true`, 0, 0}, {`"image":` + ref + `,"layer_decomposition":true,"n":2`, 0, 0},
		{`"image":` + ref + `,"layer_decomposition":true,"layer_decomposition_options":{"max_images":31}`, 0, 0},
		{`"sequential_image_generation":"auto"`, 0, 0}, {`"images":[` + strings.Repeat(ref+`,`, 14) + ref + `]`, 0, 0},
	} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(`{"model":"seedream-5-5-官转","prompt":"lamp",`+tc.fields+`}`))
		c.Request.Header.Set("Content-Type", "application/json")
		request, err := GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesGenerations)
		common.CleanupBodyStorage(c)
		if tc.units == 0 {
			assert.Error(t, err, tc.fields)
			continue
		}
		if !assert.NoError(t, err, tc.fields) {
			continue
		}
		in, err := ResolveImageBillingRequestInput(c, &relaycommon.RelayInfo{Request: request}, billingexpr.RequestInput{})
		require.NoError(t, err)
		assert.Equal(t, tc.units, *in.ImageCount)
		assert.NotContains(t, string(in.Body), "cdn.example")
		cost, _, err := billingexpr.RunExprWithRequest(`tier("2k", fixed(0.165)) * image_count`, billingexpr.TokenParams{}, in)
		require.NoError(t, err)
		assert.InDelta(t, (float64(tc.units)*0.165+tc.fee)*1e6, cost, 1e-6)
		in.ImageCount = common.GetPointer(1)
		cost, _, err = billingexpr.RunExprWithRequest(`tier("2k", fixed(0.165)) * image_count`, billingexpr.TokenParams{}, in)
		require.NoError(t, err)
		assert.InDelta(t, (0.165+tc.fee)*1e6, cost, 1e-6)
	}
}

func TestImageBillingRequestValidatesProviderCountWithoutOverriding(t *testing.T) {
	for _, tc := range []struct {
		body    string
		count   int
		invalid bool
	}{
		{`{"model":"z-image","n":2,"parameters":{"n":3,"prompt_extend":true}}`, 2, false},
		{`{"model":"gpt-image-2","n":2,"parameters":{"n":3}}`, 2, false},
		{`{"model":"gpt-image-2.6-flare-web","n":4}`, 4, false},
		{`{"model":"gpt-image-2.6-flare","output_format":"svg","n":2}`, 0, true},
		{`{"model":"grok-imagine-image-2.0","n":10}`, 10, false},
		{`{"model":"grok-imagine-image-2.0","n":11}`, 0, true},
		{`{"model":"midjourney-v9","n":4}`, 0, true},
		{`{"model":"flux-2-pro","n":4}`, 0, true},
		{`{"model":"seedream-5-5","n":2}`, 0, true},
		{`{"model":"seedream-5.0-pro","sequential_image_generation":"auto","sequential_image_generation_options":{"max_images":4}}`, 4, false},
		{`{"model":"seedream-5.0-pro","image":["a","b"],"sequential_image_generation":"auto"}`, 13, false},
		{`{"model":"seedream-5.0-pro","sequential_image_generation":"auto","sequential_image_generation_options":{"max_images":16}}`, 0, true},
		{`{"model":"seedream-5.0-pro","sequential_image_generation":"auto","layer_decomposition":true}`, 0, true},
		{`{"model":"seedream-5-5","layer_decomposition":true,"layer_decomposition_options":{"max_images":12}}`, 1, false},
		{`{"model":"z-image","n":2,"parameters":{"n":129}}`, 0, true},
		{`{"model":"z-image","parameters":{"n":-1}}`, 0, true},
		{`{"model":"z-image","n":2,"parameters":{}}`, 2, false},
		{`{"model":"z-image","n":2,"parameters":{"n":null}}`, 2, false},
		{`{"model":"z-image","n":2,"parameters":{"n":0}}`, 2, false},
		{`{"model":"z-image","parameters":{"n":1.5}}`, 0, true},
		{`{"model":"z-image","parameters":{"n":18446744073686646784}}`, 0, true},
		{`{"model":"z-image","parameters":{"n":128}}`, 1, false},
		{`{"model":"z-image","n":0}`, 1, false},
		{`{"model":"gpt-image-2","n":2,"parameters":{"n":0}}`, 2, false},
	} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", bytes.NewBufferString(tc.body))
		c.Request.Header.Set("Content-Type", "application/json")
		common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeOpenAI)
		request, err := GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesGenerations)
		if tc.invalid {
			require.Error(t, err, tc.body)
			continue
		}
		require.NoError(t, err, tc.body)
		input, err := ResolveImageBillingRequestInput(c, &relaycommon.RelayInfo{Request: request}, billingexpr.RequestInput{})
		require.NoError(t, err)
		require.Equal(t, tc.count, *input.ImageCount, tc.body)
		cost, _, err := billingexpr.RunExprWithRequest(`tier("image", fixed(0.04)) * image_count`, billingexpr.TokenParams{}, input)
		require.NoError(t, err)
		require.Equal(t, float64(tc.count)*40000, cost)
	}
}

// TestGetAndValidOpenAIImageRequestNBounds guards the billing invariant that
// the image generation count can never reach quota calculation with a value
// large enough to overflow int64 into a negative charge.
func TestGetAndValidOpenAIImageRequestNBounds(t *testing.T) {
	gin.SetMode(gin.TestMode)

	newJSONContext := func(t *testing.T, body string) *gin.Context {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", bytes.NewBufferString(body))
		c.Request.Header.Set("Content-Type", "application/json")
		return c
	}

	boundErr := fmt.Sprintf("n must be an integer between 1 and %d", dto.MaxImageN)

	tests := []struct {
		name    string
		body    string
		wantErr string
		wantN   uint
	}{
		{
			name:    "overflowed uint64 n is rejected",
			body:    `{"model":"gpt-image-1","prompt":"a cat","n":18446744073686646784}`,
			wantErr: boundErr,
		},
		{
			name:    "n above max is rejected",
			body:    fmt.Sprintf(`{"model":"gpt-image-1","prompt":"a cat","n":%d}`, dto.MaxImageN+1),
			wantErr: boundErr,
		},
		{
			name:  "n at max is accepted",
			body:  fmt.Sprintf(`{"model":"gpt-image-1","prompt":"a cat","n":%d}`, dto.MaxImageN),
			wantN: dto.MaxImageN,
		},
		{
			name:  "explicit n is accepted",
			body:  `{"model":"gpt-image-1","prompt":"a cat","n":3}`,
			wantN: 3,
		},
		{
			name:  "zero n defaults to 1",
			body:  `{"model":"gpt-image-1","prompt":"a cat","n":0}`,
			wantN: 1,
		},
		{
			name:  "absent n defaults to 1",
			body:  `{"model":"gpt-image-1","prompt":"a cat"}`,
			wantN: 1,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			c := newJSONContext(t, tt.body)
			req, err := GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesGenerations)
			if tt.wantErr != "" {
				require.Error(t, err)
				require.Contains(t, err.Error(), tt.wantErr)
				return
			}
			require.NoError(t, err)
			require.NotNil(t, req.N)
			require.Equal(t, tt.wantN, *req.N)
			require.Equal(t, float64(tt.wantN), req.GetTokenCountMeta().BillingRatios["n"])
		})
	}

	t.Run("negative multipart n is rejected", func(t *testing.T) {
		var body bytes.Buffer
		writer := multipart.NewWriter(&body)
		require.NoError(t, writer.WriteField("model", "gpt-image-1"))
		require.NoError(t, writer.WriteField("prompt", "edit this image"))
		require.NoError(t, writer.WriteField("n", "-22904832"))
		require.NoError(t, writer.Close())

		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", &body)
		c.Request.Header.Set("Content-Type", writer.FormDataContentType())

		_, err := GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesEdits)
		require.Error(t, err)
		require.Contains(t, err.Error(), boundErr)
	})
}
