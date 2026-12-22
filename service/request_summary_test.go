package service

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/png"
	"mime/multipart"
	"net/textproto"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSummarizeRequestBody(t *testing.T) {
	var picture bytes.Buffer
	require.NoError(t, png.Encode(&picture, image.NewGray(image.Rect(0, 0, 640, 480))))
	encoded := base64.StdEncoding.EncodeToString(picture.Bytes())

	summary := SummarizeRequestBody("application/json", strings.NewReader(`{"contents":[{"parts":[`+
		`{"text":"a secret wish"},{"inlineData":{"mimeType":"image/webp","data":"`+encoded+`"}},`+
		`{"fileData":{"fileUri":"https://cdn.example/private/a.png?token=1"}}]}],`+
		`"image":"data:image/webp;base64,`+encoded+`",`+
		`"generationConfig":{"imageConfig":{"aspectRatio":"16:9","imageSize":"4K"},"candidateCount":2}}`))
	assert.Contains(t, summary, `"text":<text, 13 characters>`)
	assert.Contains(t, summary, `"data":<image/png, 640x480, `)
	assert.Contains(t, summary, `"image":<image/png, declared as image/webp, 640x480, `)
	assert.Contains(t, summary, `"fileUri":<url cdn.example>`)
	assert.Contains(t, summary, `"imageConfig":{"aspectRatio":"16:9","imageSize":"4K"},"candidateCount":2`)
	assert.NotContains(t, summary, "secret")
	assert.NotContains(t, summary, "token=1")
	assert.NotContains(t, summary, encoded[:64])

	var form bytes.Buffer
	writer := multipart.NewWriter(&form)
	require.NoError(t, writer.WriteField("size", "2048x2048"))
	require.NoError(t, writer.WriteField("prompt", "a secret wish"))
	part, err := writer.CreatePart(textproto.MIMEHeader{
		"Content-Disposition": {`form-data; name="image"; filename="private-name.webp"`},
		"Content-Type":        {"image/webp"},
	})
	require.NoError(t, err)
	_, err = part.Write(picture.Bytes())
	require.NoError(t, err)
	require.NoError(t, writer.Close())
	summary = SummarizeRequestBody(writer.FormDataContentType(), &form)
	assert.Contains(t, summary, `{"size":"2048x2048","prompt":<text, 13 characters>,"image":<image/png, declared as image/webp, 640x480, `)
	assert.NotContains(t, summary, "private-name")

	long := SummarizeRequestBody("application/json", strings.NewReader(`{"tools":{`+strings.Repeat(`"option":"value",`, 1000)+`"last":1}}`))
	assert.LessOrEqual(t, len(long), requestSummaryMaxLength+len("…"))
	assert.True(t, strings.HasSuffix(long, "…"))
	assert.Empty(t, SummarizeRequestBody("application/json", strings.NewReader("not json")))
}

func TestSummarizeRequestBodyRedactsUntrustedValues(t *testing.T) {
	summary := SummarizeRequestBody("application/json", strings.NewReader(`{
		"app":{"token":"SentinelToken","id":87654321},"Api_Key":"SentinelKey",
		"PROMPT":"SentinelPrompt","custom":["SentinelValue",87654321,true],
		"Authorization":[{"size":"1234x5678","fileUri":"https://SentinelHost.example/path"}],
		"metadata":{"generationConfig":{"candidateCount":73,"imageConfig":{"imageSize":"8K"}}},
		"image":"data:image/SentinelType;base64,YQ==","size":"SentinelSize","candidateCount":"SentinelCount",
		"generationConfig":{"imageConfig":{"aspect_ratio":"3:2"},"candidateCount":1}
	}`))
	assert.NotContains(t, strings.ToLower(summary), "sentinel")
	assert.NotContains(t, summary, "87654321")
	assert.NotContains(t, summary, "1234x5678")
	assert.NotContains(t, summary, `"candidateCount":73`)
	assert.NotContains(t, summary, "8K")
	assert.Contains(t, summary, `"custom":[<text, 13 characters>,<number>,<boolean>]`)
	assert.Contains(t, summary, `"imageConfig":{"aspect_ratio":"3:2"},"candidateCount":1`)

	var form bytes.Buffer
	writer := multipart.NewWriter(&form)
	require.NoError(t, writer.WriteField("app.token", "SentinelToken"))
	require.NoError(t, writer.WriteField("aUtHoRiZaTiOn", "https://SentinelHost.example"))
	require.NoError(t, writer.WriteField("unknown", "SentinelValue"))
	require.NoError(t, writer.WriteField("size", "SentinelSize"))
	require.NoError(t, writer.WriteField("image_size", "2K"))
	part, err := writer.CreatePart(textproto.MIMEHeader{
		"Content-Disposition": {`form-data; name="image"; filename="SentinelName"`},
		"Content-Type":        {"image/png; name=SentinelName"},
	})
	require.NoError(t, err)
	_, err = part.Write([]byte("SentinelFile"))
	require.NoError(t, err)
	require.NoError(t, writer.Close())
	summary = SummarizeRequestBody(writer.FormDataContentType(), &form)
	assert.NotContains(t, strings.ToLower(summary), "sentinel")
	assert.Contains(t, summary, `"unknown":<text, 13 characters>`)
	assert.Contains(t, summary, `"image_size":"2K"`)
}
