package middleware

import (
	"bytes"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/constant"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestRelayFileUploadPath(t *testing.T) {
	const path = "/v1/files"
	const video = path + "?model=gpt-6.3-astra&tool=video_read"
	for _, tc := range []struct {
		name, target, purpose, want string
		invalid                     bool
	}{
		{"video", video + "&unrelated=omit", "user_data", video, false},
		{"implicit model", path + "?tool=video_read", "user_data", video, false},
		{"ordinary", path + "?model=gpt-6.3-astra", "user_data", path, false},
		{"other tool", path + "?tool=other", "user_data", path, false},
		{"wrong model", path + "?model=other&tool=video_read", "user_data", path, true},
		{"wrong purpose", video, "assistants", path, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var body bytes.Buffer
			form := multipart.NewWriter(&body)
			require.NoError(t, form.WriteField("purpose", tc.purpose))
			part, err := form.CreateFormFile("file", "test.mp4")
			require.NoError(t, err)
			_, err = part.Write([]byte("fixture"))
			require.NoError(t, err)
			require.NoError(t, form.Close())
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, tc.target, &body)
			c.Request.Header.Set("Content-Type", form.FormDataContentType())
			require.Equal(t, path, RelayFileUploadPath(c, constant.ChannelTypeNewAPI))
			_, _, err = fileModelRequest(c)
			require.Equal(t, tc.invalid, err != nil)
			require.Equal(t, tc.want, RelayFileUploadPath(c, constant.ChannelTypeNewAPI))
			require.Equal(t, path, RelayFileUploadPath(c, constant.ChannelTypeOpenAI))
			c.Request.Method = http.MethodGet
			require.Equal(t, path, RelayFileUploadPath(c, constant.ChannelTypeNewAPI))
		})
	}
}
