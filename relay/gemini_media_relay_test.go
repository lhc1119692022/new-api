package relay

import (
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestResolveGeminiMediaRelayFileDataRewritesOwnedOSSOnly(t *testing.T) {
	pngPayload := []byte("\x89PNG\r\n\x1a\nfake-png-content")
	expectedKey := "magicanva/media/u1/20261202/abcd1234-ef01.png"
	ossServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodGet, r.Method)
		assert.Equal(t, "/magirouter-media-hk/"+expectedKey, r.URL.Path)
		assert.Contains(t, r.Header.Get("Authorization"), "AWS4-HMAC-SHA256")
		w.Header().Set("Content-Type", "image/png")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(pngPayload)
	}))
	defer ossServer.Close()

	target := operation_setting.GetMediaRelaySetting()
	old := *target
	common.OptionMapRWMutex.Lock()
	*target = operation_setting.MediaRelaySetting{
		Enabled:         true,
		Provider:        operation_setting.MediaRelayProviderS3,
		Endpoint:        ossServer.URL,
		Region:          "oss-cn-hongkong",
		Bucket:          "magirouter-media-hk",
		PublicBaseURL:   "https://media-oss.magirouter.com",
		KeyPrefix:       "magicanva/media",
		AccessKeyId:     "ak-test",
		AccessKeySecret: "sk-test",
		ForcePathStyle:  true,
	}
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		*target = old
		common.OptionMapRWMutex.Unlock()
	})

	req := &dto.GeminiChatRequest{
		Contents: []dto.GeminiChatContent{
			{
				Role: "user",
				Parts: []dto.GeminiPart{
					{Text: "edit this photo"},
					{
						FileData: &dto.GeminiFileData{
							MimeType: "image/png",
							FileUri:  "https://media-oss.magirouter.com/" + expectedKey,
						},
						ImageMetadata: []byte(`{"referenceType":"MASK"}`),
					},
					{
						FileData: &dto.GeminiFileData{
							MimeType: "video/webm",
							FileUri:  "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
						},
					},
					{
						FileData: &dto.GeminiFileData{
							MimeType: "image/png",
							FileUri:  "https://media-oss.magirouter.com/magicanva/media/u2/20261202/other-user.png",
						},
					},
				},
			},
		},
	}

	resolved, err := resolveGeminiMediaRelayFileData(t.Context(), 1, req)
	require.NoError(t, err)
	require.True(t, resolved)

	ossPart := req.Contents[0].Parts[1]
	assert.Nil(t, ossPart.FileData)
	require.NotNil(t, ossPart.InlineData)
	assert.Equal(t, "image/png", ossPart.InlineData.MimeType)
	assert.Equal(t, base64.StdEncoding.EncodeToString(pngPayload), ossPart.InlineData.Data)
	assert.JSONEq(t, `{"referenceType":"MASK"}`, string(ossPart.ImageMetadata))

	externalPart := req.Contents[0].Parts[2]
	require.NotNil(t, externalPart.FileData)
	assert.True(t, strings.Contains(externalPart.FileData.FileUri, "youtube.com"))
	assert.Nil(t, externalPart.InlineData)

	otherUserPart := req.Contents[0].Parts[3]
	require.NotNil(t, otherUserPart.FileData)
	assert.Nil(t, otherUserPart.InlineData)
}
