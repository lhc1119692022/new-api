package openai

import (
	"bytes"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// TestConvertImageEditRequestMultipart verifies that ConvertImageRequest
// re-serializes multipart image edit requests with all fields (including
// stream) and the file intact, both when the form was already parsed and when
// it must be re-parsed from the reusable body.
func TestConvertImageEditRequestMultipart(t *testing.T) {
	gin.SetMode(gin.TestMode)

	newMultipartContext := func(t *testing.T, prompt string) *gin.Context {
		var body bytes.Buffer
		writer := multipart.NewWriter(&body)
		require.NoError(t, writer.WriteField("model", "gpt-image-1"))
		require.NoError(t, writer.WriteField("prompt", prompt))
		require.NoError(t, writer.WriteField("stream", "true"))
		require.NoError(t, writer.WriteField("partial_images", "3"))
		part, err := writer.CreateFormFile("image", "input.png")
		require.NoError(t, err)
		_, err = part.Write([]byte("fake image"))
		require.NoError(t, err)
		require.NoError(t, writer.WriteField("complexity", "low"))
		for _, name := range []string{"mask", "markup"} {
			part, err := writer.CreateFormFile(name, name+".png")
			require.NoError(t, err)
			_, err = part.Write([]byte("fake " + name))
			require.NoError(t, err)
		}
		require.NoError(t, writer.Close())

		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", &body)
		c.Request.Header.Set("Content-Type", writer.FormDataContentType())
		return c
	}

	convertAndReplay := func(t *testing.T, c *gin.Context, prompt string) {
		info := &relaycommon.RelayInfo{
			RelayMode: relayconstant.RelayModeImagesEdits,
		}
		request := dto.ImageRequest{
			Model:  "gpt-image-1",
			Prompt: prompt,
			Stream: common.GetPointer(true),
		}

		converted, err := (&Adaptor{}).ConvertImageRequest(c, info, request)
		require.NoError(t, err)
		convertedBody, ok := converted.(*bytes.Buffer)
		require.True(t, ok)

		replayedRequest := httptest.NewRequest(http.MethodPost, "/v1/images/edits", bytes.NewReader(convertedBody.Bytes()))
		replayedRequest.Header.Set("Content-Type", c.Request.Header.Get("Content-Type"))
		require.NoError(t, replayedRequest.ParseMultipartForm(32<<20))

		require.Equal(t, "gpt-image-1", replayedRequest.PostForm.Get("model"))
		require.Equal(t, prompt, replayedRequest.PostForm.Get("prompt"))
		require.Equal(t, "true", replayedRequest.PostForm.Get("stream"))
		require.Equal(t, "3", replayedRequest.PostForm.Get("partial_images"))
		require.Len(t, replayedRequest.MultipartForm.File["image"], 1)
		require.Equal(t, "low", replayedRequest.PostForm.Get("complexity"))
		require.Len(t, replayedRequest.MultipartForm.File["mask"], 1)
		require.Len(t, replayedRequest.MultipartForm.File["markup"], 1)

		file, err := replayedRequest.MultipartForm.File["image"][0].Open()
		require.NoError(t, err)
		defer file.Close()
		fileBytes, err := io.ReadAll(file)
		require.NoError(t, err)
		require.Equal(t, []byte("fake image"), fileBytes)
	}

	t.Run("with pre-parsed form", func(t *testing.T) {
		prompt := "edit this image"
		c := newMultipartContext(t, prompt)
		require.NoError(t, c.Request.ParseMultipartForm(32<<20))

		convertAndReplay(t, c, prompt)
	})

	t.Run("re-parses reusable body when form is missing", func(t *testing.T) {
		prompt := "edit without pre-parsed form"
		c := newMultipartContext(t, prompt)

		storage, err := common.GetBodyStorage(c)
		require.NoError(t, err)
		c.Request.Body = io.NopCloser(storage)
		c.Request.MultipartForm = nil
		c.Request.PostForm = nil

		convertAndReplay(t, c, prompt)
	})
}

func TestConvertImageEditRequestMultipartRetry(t *testing.T) {
	gin.SetMode(gin.TestMode)
	var input bytes.Buffer
	writer := multipart.NewWriter(&input)
	require.NoError(t, writer.WriteField("model", "gpt-image-2.5-sunburst"))
	require.NoError(t, writer.WriteField("prompt", "edit this image"))
	require.NoError(t, writer.WriteField("size", "2736x1536"))
	require.NoError(t, writer.WriteField("async", "true"))
	const filename = `参考图 "一".jpg`
	part, err := writer.CreateFormFile("image", filename)
	require.NoError(t, err)
	jpeg := []byte{0xff, 0xd8, 0xff, 0xe0, 0, 0x0d, 0x0a, 0xff, 0xd9}
	_, err = part.Write(jpeg)
	require.NoError(t, err)
	require.NoError(t, writer.Close())

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", &input)
	c.Request.Header.Set("Content-Type", writer.FormDataContentType())
	t.Cleanup(func() { common.CleanupBodyStorage(c) })
	info := &relaycommon.RelayInfo{RelayMode: relayconstant.RelayModeImagesEdits}
	for _, model := range []string{"gpt-image-2", "gpt-image-2.5-sunburst"} {
		converted, err := (&Adaptor{}).ConvertImageRequest(c, info, dto.ImageRequest{Model: model})
		require.NoError(t, err)
		req := httptest.NewRequest(http.MethodPost, c.Request.URL.Path, converted.(*bytes.Buffer))
		req.Header.Set("Content-Type", c.Request.Header.Get("Content-Type"))
		require.NoError(t, req.ParseMultipartForm(32<<20))
		assert.Equal(t, []string{model}, req.PostForm["model"])
		assert.Equal(t, "2736x1536", req.PostForm.Get("size"))
		assert.Equal(t, "edit this image", req.PostForm.Get("prompt"))
		assert.False(t, req.PostForm.Has("async"))
		require.Len(t, req.MultipartForm.File["image"], 1)
		header := req.MultipartForm.File["image"][0]
		// Go also accepts filename*, but form-data receivers may treat it as a text field.
		disposition := header.Header.Get("Content-Disposition")
		assert.Contains(t, disposition, `name="image"`)
		assert.Contains(t, disposition, `filename="`)
		assert.NotContains(t, disposition, `filename*=`)
		assert.Equal(t, filename, header.Filename)
		assert.Equal(t, "image/jpeg", header.Header.Get("Content-Type"))
		file, err := header.Open()
		require.NoError(t, err)
		got, err := io.ReadAll(file)
		require.NoError(t, file.Close())
		require.NoError(t, err)
		assert.Equal(t, jpeg, got)
	}
}

func TestConvertImageEditRequestMultipartStripsAsyncAndDisabledStream(t *testing.T) {
	gin.SetMode(gin.TestMode)

	buildContext := func(t *testing.T) *gin.Context {
		t.Helper()
		var body bytes.Buffer
		writer := multipart.NewWriter(&body)
		require.NoError(t, writer.WriteField("model", "gpt-image-1"))
		require.NoError(t, writer.WriteField("prompt", "remove background"))
		require.NoError(t, writer.WriteField("stream", "true"))
		require.NoError(t, writer.WriteField("partial_images", "2"))
		require.NoError(t, writer.WriteField("async", "false"))
		require.NoError(t, writer.WriteField("quality", "high"))
		part, err := writer.CreateFormFile("image", "input.png")
		require.NoError(t, err)
		_, err = part.Write([]byte("fake image"))
		require.NoError(t, err)
		require.NoError(t, writer.Close())

		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", &body)
		c.Request.Header.Set("Content-Type", writer.FormDataContentType())
		return c
	}

	t.Run("always strips async when disable_image_stream is false", func(t *testing.T) {
		c := buildContext(t)
		info := &relaycommon.RelayInfo{
			RelayMode: relayconstant.RelayModeImagesEdits,
			ChannelMeta: &relaycommon.ChannelMeta{
				ChannelSetting: dto.ChannelSettings{DisableImageStream: false},
			},
		}
		converted, err := (&Adaptor{}).ConvertImageRequest(c, info, dto.ImageRequest{Model: "gpt-image-1", Prompt: "remove background"})
		require.NoError(t, err)
		convertedBody := converted.(*bytes.Buffer)

		replayed := httptest.NewRequest(http.MethodPost, "/v1/images/edits", bytes.NewReader(convertedBody.Bytes()))
		replayed.Header.Set("Content-Type", c.Request.Header.Get("Content-Type"))
		require.NoError(t, replayed.ParseMultipartForm(32<<20))

		require.False(t, replayed.PostForm.Has("async"))
		require.Equal(t, "true", replayed.PostForm.Get("stream"))
		require.Equal(t, "2", replayed.PostForm.Get("partial_images"))
		require.Equal(t, "high", replayed.PostForm.Get("quality"))
		require.Len(t, replayed.MultipartForm.File["image"], 1)
	})

	t.Run("strips stream, partial_images, and async when disable_image_stream is true", func(t *testing.T) {
		c := buildContext(t)
		info := &relaycommon.RelayInfo{
			RelayMode: relayconstant.RelayModeImagesEdits,
			ChannelMeta: &relaycommon.ChannelMeta{
				ChannelSetting: dto.ChannelSettings{DisableImageStream: true},
			},
		}
		converted, err := (&Adaptor{}).ConvertImageRequest(c, info, dto.ImageRequest{Model: "gpt-image-1", Prompt: "remove background"})
		require.NoError(t, err)
		convertedBody := converted.(*bytes.Buffer)

		replayed := httptest.NewRequest(http.MethodPost, "/v1/images/edits", bytes.NewReader(convertedBody.Bytes()))
		replayed.Header.Set("Content-Type", c.Request.Header.Get("Content-Type"))
		require.NoError(t, replayed.ParseMultipartForm(32<<20))

		require.False(t, replayed.PostForm.Has("async"))
		require.False(t, replayed.PostForm.Has("stream"))
		require.False(t, replayed.PostForm.Has("partial_images"))
		require.Equal(t, "high", replayed.PostForm.Get("quality"))
		require.Equal(t, "remove background", replayed.PostForm.Get("prompt"))
		require.Len(t, replayed.MultipartForm.File["image"], 1)
	})
}
