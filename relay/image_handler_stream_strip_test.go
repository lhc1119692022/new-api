package relay

import (
	"bytes"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	hosttypes "github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestImagePurchaseTierUsesOutboundFields(t *testing.T) {
	for _, tc := range []struct{ target, body, tier string }{
		{"moss-image-sft-1.0", `{"size":"1024x1024"}`, "std"},
		{"moss-image-sft-1.0", `{"size":"1024x1040","prompt_enhance":true}`, "hd_enhance"},
		{"moss-image-sft-1.0", `{"size":"256x288","prompt_enhance":false}`, "std"},
		{"moss-image-sft-1.0", `{"size":"9999999999999999x999999999999999"}`, ""},
		{"seedream-5.5-高速", `{"resolution":"4K"}`, "4k"},
		{"seedream-5.5-高速", `{"resolution":"1.5k"}`, "standard"},
		{"seedream-5.5-高速", `{"size":"4096x2048"}`, ""},
		{"flux-3-image", `{"resolution":"4K"}`, "4k"},
		{"flux-3-image", `{"resolution":768}`, "768"},
		{"flux-3-image", `{}`, "1k"},
		{"gemini-nano-banana-3", `{"resolution":"8K"}`, "8k"},
		{"gemini-nano-banana-3", `{"resolution":"4k"}`, "4k"},
		{"gemini-nano-banana-3", `{"resolution":"2k"}`, "2k"},
		{"gemini-nano-banana-3", `{}`, "1k"},
		{"gemini-nano-banana-3", `{"size":"8K"}`, "8k"},
		{"gemini-nano-banana-3", `{"size":"4096x2048"}`, ""},
		{"nano-banana-3", `{"resolution":"8K"}`, "8k"},
		{"other", `{"resolution":"2k"}`, ""},
	} {
		var fields outboundImageFields
		require.NoError(t, common.UnmarshalJsonStr(tc.body, &fields))
		assert.Equal(t, tc.tier, fields.purchaseTier(tc.target), tc.body)
	}
}

func TestImageHelperDisableImageStreamEndToEnd(t *testing.T) {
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

	t.Run("non-passthrough JSON strips stream and partial_images and converts JSON to SSE", func(t *testing.T) {
		var upstreamBody []byte
		var upstreamAccept string
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var err error
			upstreamBody, err = io.ReadAll(r.Body)
			require.NoError(t, err)
			upstreamAccept = r.Header.Get("Accept")
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusOK)
			_, _ = io.WriteString(w, `{"created":1730000100,"data":[{"url":"https://cdn.example/out.png","revised_prompt":"golden cat"}]}`)
		}))
		defer server.Close()

		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		rawReq := `{"model":"gpt-image-1","prompt":"a cat","stream":true,"partial_images":2,"async":false,"quality":"high"}`
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(rawReq))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Request.Header.Set("Accept", "text/event-stream")
		common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeOpenAI)
		common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, server.URL)
		common.SetContextKey(c, constant.ContextKeyChannelKey, "test-key")
		common.SetContextKey(c, constant.ContextKeyOriginalModel, "gpt-image-1")
		common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{
			DisableImageStream: true,
		})

		req, err := helper.GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesGenerations)
		require.NoError(t, err)
		info := &relaycommon.RelayInfo{
			Request:         req,
			OriginModelName: "gpt-image-1",
			RelayMode:       relayconstant.RelayModeImagesGenerations,
			RequestURLPath:  c.Request.URL.Path,
			IsStream:        true,
			DisablePing:     true,
			Billing:         &imageReservation{limit: 500000},
			PriceData:       hosttypes.PriceData{UsePrice: true, ModelPrice: 0.04, GroupRatioInfo: hosttypes.GroupRatioInfo{GroupRatio: 1}},
		}

		apiErr := ImageHelper(c, info)
		require.Nil(t, apiErr)
		assert.True(t, info.IsStream)
		assert.Equal(t, "application/json", upstreamAccept)
		assert.False(t, ojson.GetBytes(upstreamBody, "stream").Exists(), string(upstreamBody))
		assert.False(t, ojson.GetBytes(upstreamBody, "partial_images").Exists(), string(upstreamBody))
		assert.False(t, ojson.GetBytes(upstreamBody, "async").Exists(), string(upstreamBody))
		assert.Equal(t, "high", ojson.GetBytes(upstreamBody, "quality").String())

		assert.Contains(t, rec.Header().Get("Content-Type"), "text/event-stream")
		assert.Contains(t, rec.Body.String(), "event: image_generation.completed")
		assert.Contains(t, rec.Body.String(), `"url":"https://cdn.example/out.png"`)
		assert.Contains(t, rec.Body.String(), "data: [DONE]")
	})

	t.Run("passthrough JSON strips stream, partial_images, async and preserves custom fields", func(t *testing.T) {
		var upstreamBody []byte
		var upstreamAccept string
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var err error
			upstreamBody, err = io.ReadAll(r.Body)
			require.NoError(t, err)
			upstreamAccept = r.Header.Get("Accept")
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusOK)
			_, _ = io.WriteString(w, `{"created":1730000101,"data":[{"url":"https://cdn.example/pt.png"}]}`)
		}))
		defer server.Close()

		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		rawReq := `{"model":"gpt-image-1","prompt":"a cat","custom_keep":"ok","stream":true,"partial_images":3,"async":false,"size":"1024x1024"}`
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(rawReq))
		c.Request.Header.Set("Content-Type", "application/json")
		common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeOpenAI)
		common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, server.URL)
		common.SetContextKey(c, constant.ContextKeyChannelKey, "test-key")
		common.SetContextKey(c, constant.ContextKeyOriginalModel, "gpt-image-1")
		common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{
			PassThroughBodyEnabled: true,
			DisableImageStream:     true,
		})

		req, err := helper.GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesGenerations)
		require.NoError(t, err)
		info := &relaycommon.RelayInfo{
			Request:         req,
			OriginModelName: "gpt-image-1",
			RelayMode:       relayconstant.RelayModeImagesGenerations,
			RequestURLPath:  c.Request.URL.Path,
			IsStream:        true,
			DisablePing:     true,
			Billing:         &imageReservation{limit: 500000},
			PriceData:       hosttypes.PriceData{UsePrice: true, ModelPrice: 0.04, GroupRatioInfo: hosttypes.GroupRatioInfo{GroupRatio: 1}},
		}

		apiErr := ImageHelper(c, info)
		require.Nil(t, apiErr)
		assert.True(t, info.IsStream)
		assert.Empty(t, upstreamAccept)
		assert.Equal(t, `{"model":"gpt-image-1","prompt":"a cat","custom_keep":"ok","size":"1024x1024"}`, string(upstreamBody))
		assert.Contains(t, rec.Body.String(), "event: image_generation.completed")
		assert.Contains(t, rec.Body.String(), "data: [DONE]")
	})

	t.Run("passthrough JSON strips async false even when disable_image_stream is false", func(t *testing.T) {
		var upstreamBody []byte
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var err error
			upstreamBody, err = io.ReadAll(r.Body)
			require.NoError(t, err)
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusOK)
			_, _ = io.WriteString(w, `{"created":1730000102,"data":[{"url":"https://cdn.example/sync.png"}]}`)
		}))
		defer server.Close()

		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		rawReq := `{"model":"gpt-image-1","prompt":"a cat","async":false,"stream":true}`
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(rawReq))
		c.Request.Header.Set("Content-Type", "application/json")
		common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeOpenAI)
		common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, server.URL)
		common.SetContextKey(c, constant.ContextKeyChannelKey, "test-key")
		common.SetContextKey(c, constant.ContextKeyOriginalModel, "gpt-image-1")
		common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{
			PassThroughBodyEnabled: true,
			DisableImageStream:     false,
		})

		req, err := helper.GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesGenerations)
		require.NoError(t, err)
		info := &relaycommon.RelayInfo{
			Request:         req,
			OriginModelName: "gpt-image-1",
			RelayMode:       relayconstant.RelayModeImagesGenerations,
			RequestURLPath:  c.Request.URL.Path,
			IsStream:        true,
			DisablePing:     true,
			Billing:         &imageReservation{limit: 500000},
			PriceData:       hosttypes.PriceData{UsePrice: true, ModelPrice: 0.04, GroupRatioInfo: hosttypes.GroupRatioInfo{GroupRatio: 1}},
		}

		apiErr := ImageHelper(c, info)
		require.Nil(t, apiErr)
		assert.False(t, ojson.GetBytes(upstreamBody, "async").Exists(), string(upstreamBody))
		assert.True(t, ojson.GetBytes(upstreamBody, "stream").Bool(), string(upstreamBody))
	})

	t.Run("passthrough multipart strips stream, partial_images, async and preserves all files", func(t *testing.T) {
		var upstreamBody []byte
		var upstreamContentType string
		var upstreamAccept string
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var err error
			upstreamBody, err = io.ReadAll(r.Body)
			require.NoError(t, err)
			upstreamContentType = r.Header.Get("Content-Type")
			upstreamAccept = r.Header.Get("Accept")
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusOK)
			_, _ = io.WriteString(w, `{"created":1730000103,"data":[{"url":"https://cdn.example/edit.png"}]}`)
		}))
		defer server.Close()

		var formBuf bytes.Buffer
		writer := multipart.NewWriter(&formBuf)
		require.NoError(t, writer.WriteField("model", "gpt-image-1"))
		require.NoError(t, writer.WriteField("prompt", "make it sunny"))
		require.NoError(t, writer.WriteField("stream", "true"))
		require.NoError(t, writer.WriteField("partial_images", "2"))
		require.NoError(t, writer.WriteField("async", "false"))
		require.NoError(t, writer.WriteField("custom_field", "keep-me"))
		for _, img := range []struct {
			field, name, content string
		}{
			{field: "image[]", name: "first.png", content: "png-one"},
			{field: "image[]", name: "second.png", content: "png-two"},
			{field: "mask", name: "mask.png", content: "png-mask"},
			{field: "markup", name: "markup.png", content: "png-markup"},
		} {
			part, err := writer.CreateFormFile(img.field, img.name)
			require.NoError(t, err)
			_, err = part.Write([]byte(img.content))
			require.NoError(t, err)
		}
		require.NoError(t, writer.Close())

		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", bytes.NewReader(formBuf.Bytes()))
		c.Request.Header.Set("Content-Type", writer.FormDataContentType())
		c.Request.Header.Set("Accept", "text/event-stream")
		common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeOpenAI)
		common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, server.URL)
		common.SetContextKey(c, constant.ContextKeyChannelKey, "test-key")
		common.SetContextKey(c, constant.ContextKeyOriginalModel, "gpt-image-1")
		common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{
			PassThroughBodyEnabled: true,
			DisableImageStream:     true,
		})

		req, err := helper.GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesEdits)
		require.NoError(t, err)
		info := &relaycommon.RelayInfo{
			Request:         req,
			OriginModelName: "gpt-image-1",
			RelayMode:       relayconstant.RelayModeImagesEdits,
			RequestURLPath:  c.Request.URL.Path,
			IsStream:        true,
			DisablePing:     true,
			Billing:         &imageReservation{limit: 500000},
			PriceData:       hosttypes.PriceData{UsePrice: true, ModelPrice: 0.04, GroupRatioInfo: hosttypes.GroupRatioInfo{GroupRatio: 1}},
		}

		apiErr := ImageHelper(c, info)
		require.Nil(t, apiErr)
		assert.True(t, info.IsStream)
		assert.Equal(t, "application/json", upstreamAccept)

		parsedReq := httptest.NewRequest(http.MethodPost, "/v1/images/edits", bytes.NewReader(upstreamBody))
		parsedReq.Header.Set("Content-Type", upstreamContentType)
		require.NoError(t, parsedReq.ParseMultipartForm(32<<20))

		assert.False(t, parsedReq.PostForm.Has("stream"))
		assert.False(t, parsedReq.PostForm.Has("partial_images"))
		assert.False(t, parsedReq.PostForm.Has("async"))
		assert.Equal(t, "make it sunny", parsedReq.PostForm.Get("prompt"))
		assert.Equal(t, "keep-me", parsedReq.PostForm.Get("custom_field"))
		require.Len(t, parsedReq.MultipartForm.File["image[]"], 2)
		require.Len(t, parsedReq.MultipartForm.File["mask"], 1)
		require.Len(t, parsedReq.MultipartForm.File["markup"], 1)

		f0, err := parsedReq.MultipartForm.File["image[]"][0].Open()
		require.NoError(t, err)
		b0, err := io.ReadAll(f0)
		require.NoError(t, err)
		_ = f0.Close()
		assert.Equal(t, "png-one", string(b0))

		assert.Contains(t, rec.Header().Get("Content-Type"), "text/event-stream")
		assert.Contains(t, rec.Body.String(), "event: image_generation.completed")
		assert.Contains(t, rec.Body.String(), `"url":"https://cdn.example/edit.png"`)
		assert.Contains(t, rec.Body.String(), "data: [DONE]")
	})
}
