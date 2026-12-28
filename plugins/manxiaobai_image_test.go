package plugins

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/relay/channel/newapi"
	"github.com/QuantumNous/new-api/relay/channel/openai"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

const (
	mxbImageKey   = "manxiaobai-image"
	mxbImageRoute = "/v1/images/generations"
	mxbKolors     = "kolors-4-0"
)

func TestManxiaobaiImageRoutes(t *testing.T) {
	source, err := Source(mxbImageKey)
	require.NoError(t, err)
	p, err := jsplugin.NewRegistry().Register(source, jsplugin.Options{Key: mxbImageKey})
	require.NoError(t, err)
	require.NoError(t, jsplugin.PreflightRoutingConflict(jsplugin.DefaultRegistry.Generation(), p))
	require.NoError(t, p.Meta.RelayConfig().Validate())
	require.Equal(t, []string{mxbKolors}, p.Meta.Models)
	require.False(t, p.Meta.HasTaskPart())
	route, ok := p.Meta.ChannelRelayRoute(nil, mxbImageRoute, mxbKolors)
	require.True(t, ok)
	require.NotNil(t, route.Auth)
	require.Equal(t, "none", route.Auth.Type)
	for _, model := range []string{"kolors-4.0", "seedream-5-5", "other-model"} {
		_, ok = p.Meta.ChannelRelayRoute(nil, mxbImageRoute, model)
		require.False(t, ok)
	}
	in := jsplugin.ConvertInput{Model: mxbKolors, Body: []byte(`{"model":"kolors-4-0","prompt":"blue boat","resolution":"2K","size":"auto","n":1,"output_format":"png","images":["https://cdn.test/a","https://cdn.test/b","https://cdn.test/a"]}`)}
	req, err := p.CallConvertRequest(t.Context(), jsplugin.HookContext{}, in)
	require.NoError(t, err)
	require.Equal(t, "/v1/image-tasks/generations", req.Path)
	require.JSONEq(t, `{"model":"kolors-4.0","prompt":"blue boat","n":1,"size":"auto","resolution":"2k","response_format":"url","images":["https://cdn.test/a","https://cdn.test/b","https://cdn.test/a"]}`, string(req.Body))
	in.Model = "kolors-4.0"
	in.Body = []byte(`{"model":"kolors-4.0","prompt":"boat","image":"https://cdn.test/a"}`)
	_, err = p.CallConvertRequest(t.Context(), jsplugin.HookContext{}, in)
	require.NoError(t, err)
	in.Model = mxbKolors
	refs := strings.Repeat(`"https://cdn.test/ref",`, 9) + `"https://cdn.test/ref"`
	in.Body = []byte(`{"prompt":"boat","images":[` + refs + `]}`)
	_, err = p.CallConvertRequest(t.Context(), jsplugin.HookContext{}, in)
	require.NoError(t, err)
	for _, field := range []string{`"model":"other-model"`, `"n":0`, `"n":2`, `"quality":"high"`, `"resolution":"1k"`, `"size":"1024x1024"`, `"aspect_ratio":"1:1"`, `"output_format":"jpeg"`, `"response_format":"url"`, `"stream":true`, `"parameters":{"n":2}`, `"images":[]`, `"image":"http://cdn.test/ref"`, `"images":["https://user@cdn.test/ref"]`, `"image":"https://127.0.0.1/a"`, `"images":[` + refs + `,"https://cdn.test/extra"]`} {
		in.Body = []byte(`{"prompt":"boat",` + field + `}`)
		_, err = p.CallConvertRequest(t.Context(), jsplugin.HookContext{}, in)
		require.Error(t, err, field)
	}
}

func TestManxiaobaiImageDelivery(t *testing.T) {
	p := loadBuiltinPluginForStageTest(t, mxbImageKey)
	ctx := t.Context()
	hook := jsplugin.HookContext{BaseURL: p.Meta.BaseURL}
	credentials := jsplugin.CredentialContext{BaseURL: p.Meta.BaseURL, APIKey: "fixture"}
	request, err := p.CallConvertRequest(ctx, hook, jsplugin.ConvertInput{Model: mxbKolors, Body: []byte(`{"prompt":"boat"}`)})
	require.NoError(t, err)
	signed, err := p.CallSignRequest(ctx, credentials, request.Method, p.Meta.BaseURL+request.Path, nil, "")
	require.NoError(t, err)
	require.Equal(t, "Bearer fixture", signed.Headers["Authorization"])
	hook.State = request.State
	poll, failure, err := p.CallConvertResponse(ctx, hook, 202, nil, []byte(`{"task_id":"imgtask_42","status":"processing","poll_url":"https://other.test/task","poll_after_ms":4200,"data":[{"url":"https://other.test/preview"}]}`))
	require.NoError(t, err)
	require.Nil(t, failure)
	require.NotNil(t, poll.Next)
	require.Equal(t, "GET", poll.Next.Method)
	require.Equal(t, "/v1/image-tasks/imgtask_42", poll.Next.Path)
	require.Equal(t, 4200*time.Millisecond, poll.Next.Delay)
	signed, err = p.CallSignRequest(ctx, credentials, poll.Next.Method, p.Meta.BaseURL+poll.Next.Path, nil, "")
	require.NoError(t, err)
	require.Equal(t, "Bearer fixture", signed.Headers["Authorization"])
	hook.State = poll.State
	retry, failure, err := p.CallConvertResponse(ctx, hook, 503, map[string]string{"Retry-After": "5"}, []byte(`{"error":"temporary"}`))
	require.NoError(t, err)
	require.Nil(t, failure)
	require.NotNil(t, retry.Next)
	require.Equal(t, "GET", retry.Next.Method)
	require.Equal(t, poll.Next.Path, retry.Next.Path)
	require.Equal(t, 5*time.Second, retry.Next.Delay)
	hook.State = retry.State
	result := `{"id":"imgtask_42","status":"completed","result":{"created":123,"data":[{"url":"` + p.Meta.BaseURL + `/generated/img_42.png?sig=temporary"}]}}`
	imageStep, failure, err := p.CallConvertResponse(ctx, hook, 200, nil, []byte(result))
	require.NoError(t, err)
	require.Nil(t, failure)
	require.NotNil(t, imageStep.Next)
	require.Equal(t, "/generated/img_42.png?sig=temporary", imageStep.Next.Path)
	signed, err = p.CallSignRequest(ctx, credentials, imageStep.Next.Method, p.Meta.BaseURL+imageStep.Next.Path, imageStep.Next.Headers, "")
	require.NoError(t, err)
	require.Empty(t, signed.Headers)
	require.Empty(t, signed.Query)
	for _, target := range []string{"https://other.test/generated/file.png", p.Meta.BaseURL + ".other.test/v1/image-tasks/id", p.Meta.BaseURL + "/v1/image-tasks/../other"} {
		_, err = p.CallSignRequest(ctx, credentials, "GET", target, nil, "")
		require.Error(t, err)
	}
	hook.State = imageStep.State
	var raw bytes.Buffer
	require.NoError(t, png.Encode(&raw, image.NewRGBA(image.Rect(0, 0, 2, 2))))
	header := map[string]string{"Content-Type": "image/png"}
	for _, invalid := range [][]byte{[]byte("not an image"), raw.Bytes()[:raw.Len()-1]} {
		bad, failure, err := p.CallConvertResponse(ctx, hook, 200, header, invalid)
		require.NoError(t, err)
		require.NotNil(t, failure)
		require.Empty(t, bad.Body)
	}
	out, failure, err := p.CallConvertResponse(ctx, hook, 200, header, raw.Bytes())
	require.NoError(t, err)
	require.Nil(t, failure)
	require.JSONEq(t, `{"created":123,"status":"completed","safe_to_retry":false,"data":[{"b64_json":"`+base64.StdEncoding.EncodeToString(raw.Bytes())+`"}]}`, string(out.Body))
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, mxbImageRoute, nil)
	info := &relaycommon.RelayInfo{OriginModelName: mxbKolors, RelayMode: relayconstant.RelayModeImagesGenerations, ChannelMeta: &relaycommon.ChannelMeta{ApiType: constant.APITypeProviderPlugin}}
	info.PriceData.UsePrice = true
	resp := &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(bytes.NewReader(out.Body))}
	resp, apiErr := service.FollowUpstreamImageTask(c, info, resp)
	require.Nil(t, apiErr)
	_, apiErr = openai.OpenaiImageHandler(c, info, resp)
	require.Nil(t, apiErr)
	require.JSONEq(t, string(out.Body), recorder.Body.String())
	require.Equal(t, 1, info.DeliveredImageCount)
	require.Equal(t, 1.0, info.PriceData.OtherRatios()["n"])

	// 显式请求 Base64 时，宿主负责匿名下载并验证外部 URL；插件不应带着渠道凭证跳转。
	request, err = p.CallConvertRequest(ctx, jsplugin.HookContext{}, jsplugin.ConvertInput{Model: mxbKolors, Body: []byte(`{"prompt":"boat","response_format":"b64_json"}`)})
	require.NoError(t, err)
	hook.State = request.State
	out, failure, err = p.CallConvertResponse(ctx, hook, 200, nil, []byte(`{"id":"job","status":"completed","state":"succeeded","created_at":123,"data":[{"url":"https://cdn.test/img.png","metadata":"private"}]}`))
	require.NoError(t, err)
	require.Nil(t, failure)
	require.Nil(t, out.Next)
	require.JSONEq(t, `{"created":123,"status":"completed","safe_to_retry":false,"data":[{"url":"https://cdn.test/img.png"}]}`, string(out.Body))
}

func TestManxiaobaiImageUnconfirmed(t *testing.T) {
	p := loadBuiltinPluginForStageTest(t, mxbImageKey)
	ctx := t.Context()
	for _, tc := range []struct {
		status int
		state  string
		body   string
	}{
		{202, `{"polls":0}`, `{"task_id":"../bad","status":"processing"}`},
		{202, `{"polls":0}`, `{"status":"processing"}`},
		{503, `{"polls":0}`, `{"error":{"message":"fixture"}}`},
		{200, `{"id":"job","polls":1}`, `{"task_id":"other","status":"completed","data":[{"url":"https://cdn.test/img.png"}]}`},
		{200, `{"id":"job","polls":1}`, `{"task_id":"job","status":"failed","error":{"message":"fixture"},"data":[{"url":"https://cdn.test/img.png"}]}`},
		{200, `{"id":"job","polls":1,"inline":true}`, `{"task_id":"job","status":"completed","result":{"task_id":"other","data":[{"url":"https://cdn.test/img.png"}]}}`},
		{200, `{"id":"job","polls":1,"inline":true}`, `{"task_id":"job","status":"completed","state":"running","data":[{"url":"https://cdn.test/img.png"}]}`},
		{202, `{"id":"job","polls":1,"inline":true}`, `{"task_id":"job","status":"completed","data":[{"url":"https://cdn.test/img.png"}]}`},
		{200, `{"id":"job","polls":1}`, `{"id":"job","status":"completed","submission_uncertain":true,"data":[{"url":"https://cdn.test/img.png"}]}`},
		{200, `{"id":"job","polls":1}`, `{"id":"job","status":"completed","data":[{"revised_prompt":"no payload"}]}`},
		{200, `{"id":"job","polls":1}`, `{"id":"job","status":"completed","data":[{"url":"https://other.test/file.png"}]}`},
		{200, `{"id":"job","polls":31}`, `{"id":"job","status":"processing"}`},
		{503, `{"id":"job","polls":31}`, `{"error":{"message":"fixture"}}`},
		{502, `{"download":true}`, `{"error":{"message":"fixture"}}`},
	} {
		out, failure, err := p.CallConvertResponse(ctx, jsplugin.HookContext{State: []byte(tc.state), BaseURL: p.Meta.BaseURL}, tc.status, nil, []byte(tc.body))
		require.NoError(t, err)
		require.Nil(t, out.Next, tc.body)
		require.Empty(t, out.Body)
		require.NotNil(t, failure)
		require.NotContains(t, failure.Message, "fixture")
		require.NotContains(t, failure.Message, p.Meta.BaseURL)
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, mxbImageRoute, nil)
		apiErr := types.WithOpenAIError(types.OpenAIError{Code: failure.Code, Message: failure.Message}, failure.Status)
		require.Equal(t, "stop", service.DecideRelayRetry(c, apiErr, 2).Action)
	}
}

func TestManxiaobaiImageSeedreamNative(t *testing.T) {
	// 兼容接口由现有 type 60 转发，公开名通过渠道映射替换，不能再由专用插件拦截。
	for _, resolution := range []string{"1K", "1.5K", "2K"} {
		payload := `{"model":"seedream-5-5","prompt":"boat","n":1,"size":"16:9","resolution":"` + resolution + `","response_format":"b64_json","images":["https://cdn.test/ref.png","data:image/png;base64,QQ=="]}`
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, mxbImageRoute, strings.NewReader(payload))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Set("model_mapping", `{"seedream-5-5":"seedream-5.5"}`)
		t.Cleanup(func() { common.CleanupBodyStorage(c) })
		request, err := helper.GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesGenerations)
		require.NoError(t, err)
		info := &relaycommon.RelayInfo{OriginModelName: request.Model, RequestURLPath: mxbImageRoute, RelayMode: relayconstant.RelayModeImagesGenerations, ChannelMeta: &relaycommon.ChannelMeta{ChannelType: constant.ChannelTypeNewAPI, ChannelBaseUrl: "https://example.test"}}
		require.NoError(t, helper.ModelMappedHelper(c, info, request))
		adaptor := &newapi.Adaptor{}
		adaptor.Init(info)
		address, err := adaptor.GetRequestURL(info)
		require.NoError(t, err)
		require.Equal(t, "https://example.test"+mxbImageRoute, address)
		converted, err := adaptor.ConvertImageRequest(c, info, *request)
		require.NoError(t, err)
		body, err := common.Marshal(converted)
		require.NoError(t, err)
		require.JSONEq(t, strings.Replace(payload, "seedream-5-5", "seedream-5.5", 1), string(body))
		request.N = common.GetPointer(uint(2))
		_, _, err = helper.RequestImageBatch(request).Quantity(info.OriginModelName, request)
		require.Error(t, err)
	}
}
