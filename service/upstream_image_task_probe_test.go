package service_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"fmt"
	"image"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/iotest"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	_ "github.com/QuantumNous/new-api/plugins"
	"github.com/QuantumNous/new-api/relay/channel"
	jspluginadaptor "github.com/QuantumNous/new-api/relay/channel/task/jsplugin"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

// Use the real plugin/host hooks, but no sockets, including its range probe.
type probeRoundTripper func(*http.Request) (*http.Response, error)

func (f probeRoundTripper) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

func probeResponse(code int, contentType string, data []byte) *http.Response {
	return &http.Response{StatusCode: code, Header: http.Header{"Content-Type": {contentType}}, Body: io.NopCloser(bytes.NewReader(data))}
}

func mockProbeTransport(t *testing.T, fn probeRoundTripper) {
	t.Helper()
	client, err := service.GetHttpClientWithProxy("")
	require.NoError(t, err)
	previous, interval := client.Transport, service.UpstreamImagePollInterval
	client.Transport, service.UpstreamImagePollInterval = fn, time.Millisecond
	t.Cleanup(func() { client.Transport, service.UpstreamImagePollInterval = previous, interval })
}

func TestImageReceiptReadFailureDoesNotResubmit(t *testing.T) {
	for _, status := range []int{http.StatusOK, http.StatusCreated, http.StatusAccepted} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil)
		info := &relaycommon.RelayInfo{RelayMode: relayconstant.RelayModeImagesGenerations, ChannelMeta: &relaycommon.ChannelMeta{}}
		resp := probeResponse(status, "application/json", nil)
		resp.Body = io.NopCloser(io.MultiReader(bytes.NewBufferString(`{"task_id":"partial`), iotest.ErrReader(io.ErrUnexpectedEOF)))
		out, apiErr := service.FollowUpstreamImageTask(c, info, resp)
		require.Nil(t, out)
		require.NotNil(t, apiErr)
		require.Equal(t, "stop", service.DecideRelayRetry(c, apiErr, 2).Action)
	}
}

func TestInterruptedImageReceiptUsesOriginalHeader(t *testing.T) {
	const base = "https://test.example"
	info := &relaycommon.RelayInfo{OriginModelName: "image", RelayMode: relayconstant.RelayModeImagesGenerations,
		ChannelMeta: &relaycommon.ChannelMeta{ChannelId: 37, ChannelBaseUrl: base, ApiType: constant.APITypeOpenAI}}
	for _, tc := range []struct {
		link, id, wantPath string
	}{
		{"/status/9", "9", "/status/9"},
		{"/status/9", "", "/status/9"},
		{"", "9", "/v1/images/tasks/9"},
		{"https://other.example/task/9", "", ""},
	} {
		t.Run(tc.link+tc.id, func(t *testing.T) {
			calls := 0
			mockProbeTransport(t, func(req *http.Request) (*http.Response, error) {
				calls++
				require.Equal(t, http.MethodGet, req.Method)
				require.Equal(t, base+tc.wantPath, req.URL.String())
				return probeResponse(200, "application/json", []byte(`{"task_id":"9","status":"completed","data":[{"url":"https://cdn.example/final.png"}]}`)), nil
			})
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil)
			common.SetContextKey(c, constant.ContextKeyUpstreamRequestOrigin, base)
			resp := probeResponse(202, "application/json", nil)
			resp.Request = httptest.NewRequest(http.MethodPost, base+c.Request.URL.Path, nil)
			resp.Header.Set("Operation-Location", tc.link)
			resp.Header.Set("X-Task-Id", tc.id)
			resp.Body = io.NopCloser(io.MultiReader(bytes.NewBufferString(`{"task_id":"wrong","status":"failed"}`), iotest.ErrReader(io.ErrUnexpectedEOF)))
			out, err := service.FollowUpstreamImageTask(c, info, resp)
			if tc.wantPath == "" {
				require.NotNil(t, err)
				require.Zero(t, calls)
				require.Equal(t, "stop", service.DecideRelayRetry(c, err, 2).Action)
				return
			}
			require.Nil(t, err)
			defer out.Body.Close()
			require.Equal(t, 1, calls)
			require.Equal(t, http.StatusOK, out.StatusCode)
			require.Equal(t, "9", common.GetContextKeyString(c, constant.ContextKeyUpstreamImageTaskId))
		})
	}
}

func TestFollowUpstreamGenerationVideo(t *testing.T) {
	previousDB := model.DB
	model.DB = nil
	t.Cleanup(func() { model.DB = previousDB })
	const (
		public = "task_order_00001"
		remote = "task_video_00002"
		name   = "kling-4.5-1080p-首帧"
	)
	plugin, ok := jsplugin.DefaultRegistry.Get("manxiaobai-video")
	require.True(t, ok)
	info := &relaycommon.RelayInfo{
		OriginModelName: name,
		ChannelMeta:     &relaycommon.ChannelMeta{ChannelId: 37, ChannelType: constant.ChannelTypeTaskPlugin, ChannelBaseUrl: plugin.Meta.BaseURL, ApiKey: "fixture"},
		TaskRelayInfo:   &relaycommon.TaskRelayInfo{PublicTaskID: public},
	}
	const accepted = `{"request_id":"` + public + `","state":"accepted","remote_id":"` + remote + `"}`
	const completed = `{"id":"` + remote + `","status":"completed","official_video_url":"https://untrusted.example/other"}`
	const poll = "/v1/videos/" + remote
	const receipt = "/v1/videos/requests/" + public
	const content = poll + "/content"
	for _, tc := range []struct {
		name  string
		steps []string
		want  bool
	}{
		{"recover receipt and verify artifact", []string{"503", accepted, `{"id":"` + remote + `","status":"in_progress"}`, completed, "bad-content", completed, "mp4"}, true},
		{"rejected despite remote id", []string{`{"request_id":"` + public + `","state":"rejected","remote_id":"` + remote + `"}`}, false},
		{"unrelated receipt", []string{`{"request_id":"task_other","state":"accepted","remote_id":"` + remote + `"}`}, false},
		{"unrelated video", []string{accepted, `{"id":"task_other","status":"completed"}`}, false},
		{"wrong model", []string{accepted, `{"id":"` + remote + `","status":"completed","model":"other"}`}, false},
		{"failed with stale url", []string{accepted, `{"id":"` + remote + `","status":"failed","url":"https://untrusted.example/old"}`}, false},
		{"HTTP error with valid JSON", []string{accepted, "403"}, false},
		{"corrupt result", []string{accepted, "not json"}, false},
		{"error despite completion", []string{accepted, `{"id":"` + remote + `","status":"completed","error":"unavailable"}`, "403"}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			task := &model.Task{TaskID: public, ChannelId: info.ChannelId, Properties: model.Properties{OriginModelName: name}}
			adaptor := jspluginadaptor.New(plugin)
			probe := &service.UpstreamTaskProbe{VideoTask: task, VideoAdaptor: adaptor, VideoArtifactKey: "stale"}
			var calls int
			expectedPath := receipt
			mockProbeTransport(t, func(req *http.Request) (*http.Response, error) {
				if calls >= len(tc.steps) || req.Method != http.MethodGet {
					return nil, fmt.Errorf("unexpected request %d: %s", calls, req.Method)
				}
				step := tc.steps[calls]
				calls++
				path := expectedPath
				if step == "mp4" || step == "bad-content" {
					path = content
					if req.Header.Get("Range") != "bytes=0-511" {
						return nil, fmt.Errorf("unexpected content probe range")
					}
				}
				if req.URL.String() != plugin.Meta.BaseURL+path {
					return nil, fmt.Errorf("unexpected probe destination")
				}
				switch step {
				case accepted:
					expectedPath = poll
				case "503":
					return probeResponse(503, "application/json", []byte(completed)), nil
				case "403":
					return probeResponse(403, "application/json", []byte(completed)), nil
				case "bad-content":
					return probeResponse(200, "video/mp4", []byte("not a movie")), nil
				case "mp4":
					b := make([]byte, 512)
					copy(b, "\x00\x00\x00\x18ftypisom")
					resp := probeResponse(206, "video/mp4", b)
					resp.Header.Set("Content-Range", "bytes 0-511/12345")
					return resp, nil
				}
				return probeResponse(200, "application/json", []byte(step)), nil
			})
			ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
			defer cancel()
			apiErr := service.FollowUpstreamGeneration(ctx, info, nil, probe)
			require.Equal(t, len(tc.steps), calls)
			require.Equal(t, 37, info.ChannelId)
			if !tc.want {
				require.NotNil(t, apiErr)
				require.True(t, types.IsSkipRetryError(apiErr))
				require.NotEqual(t, model.TaskStatus(model.TaskStatusSuccess), task.Status)
				require.Empty(t, probe.VideoArtifactKey)
				return
			}
			require.Nil(t, apiErr)
			require.Equal(t, model.TaskStatus(model.TaskStatusSuccess), task.Status)
			require.Equal(t, "video", probe.VideoArtifactKey)
			require.Empty(t, task.Data, "do not persist raw upstream result URLs")
			desc, err := adaptor.BuildContentRequest(ctx, task, probe.VideoArtifactKey, channel.TaskArtifactClientRequest{Method: http.MethodGet})
			require.NoError(t, err)
			require.NotNil(t, desc)
			require.Equal(t, http.MethodGet, desc.Method)
			require.Equal(t, plugin.Meta.BaseURL+content, desc.URL)
		})
	}
}

func TestFollowUpstreamGenerationBeforePoll(t *testing.T) {
	plugin, ok := jsplugin.DefaultRegistry.Get("manxiaobai-video")
	require.True(t, ok)
	info := &relaycommon.RelayInfo{OriginModelName: "model", ChannelMeta: &relaycommon.ChannelMeta{ChannelId: 10, ChannelBaseUrl: plugin.Meta.BaseURL}}
	task := &model.Task{TaskID: "task_order_00001", ChannelId: 11, Properties: model.Properties{OriginModelName: info.OriginModelName}}
	probe := &service.UpstreamTaskProbe{VideoTask: task, VideoAdaptor: jspluginadaptor.New(plugin)}
	var calls int
	mockProbeTransport(t, func(*http.Request) (*http.Response, error) {
		calls++
		return nil, fmt.Errorf("unexpected query")
	})
	require.NotNil(t, service.FollowUpstreamGeneration(t.Context(), info, nil, probe))
	task.ChannelId = info.ChannelId
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	require.NotNil(t, service.FollowUpstreamGeneration(ctx, info, nil, probe))
	require.Zero(t, calls)
}

func TestFollowUpstreamGenerationImage(t *testing.T) {
	var img bytes.Buffer
	require.NoError(t, png.Encode(&img, image.NewRGBA(image.Rect(0, 0, 8, 5))))
	encoded := base64.StdEncoding.EncodeToString(img.Bytes())
	payload := `"data":[{"b64_json":"` + encoded + `"}]`
	info := &relaycommon.RelayInfo{
		OriginModelName: "image", RelayMode: relayconstant.RelayModeImagesGenerations,
		ChannelMeta: &relaycommon.ChannelMeta{ChannelId: 37, ChannelBaseUrl: "https://test.example", ApiType: constant.APITypeOpenAI},
	}
	for _, tc := range []struct {
		name, mime string
		body       []byte
		want       bool
	}{
		{"base64", "application/json", []byte(`{` + payload + `}`), true},
		{"binary", "image/png", img.Bytes(), true},
		{"truncated", "image/png", img.Bytes()[:len(img.Bytes())-8], false},
		{"HTML", "image/png", []byte("<html>error</html>"), false},
		{"error and payload", "application/json", []byte(`{"error":{"message":"failed"},` + payload + `}`), false},
		{"failed and payload", "application/json", []byte(`{"status":"failed",` + payload + `}`), false},
		{"failed without MIME", "", []byte(`{"status":"failed",` + payload + `}`), false},
		{"wrong model", "application/json", []byte(`{"model":"other",` + payload + `}`), false},
		{"conflicting status", "application/json", []byte(`{"status":"failed","result":{"status":"completed",` + payload + `}}`), false},
		{"accepted and no id", "application/json", []byte(`{"status":"queued"}`), false},
		{"no media", "application/json", []byte(`{"status":"completed"}`), false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			probe := &service.UpstreamTaskProbe{ImageSize: "stale"}
			apiErr := service.FollowUpstreamGeneration(t.Context(), info, probeResponse(200, tc.mime, tc.body), probe)
			if tc.want {
				require.Nil(t, apiErr)
				require.Equal(t, "8x5", probe.ImageSize)
			} else {
				require.NotNil(t, apiErr)
				require.True(t, types.IsSkipRetryError(apiErr))
				require.Empty(t, probe.ImageSize)
			}
		})
	}
	var calls int
	mockProbeTransport(t, func(req *http.Request) (*http.Response, error) {
		calls++
		require.Equal(t, http.MethodGet, req.Method)
		require.Equal(t, info.ChannelBaseUrl+"/task/9", req.URL.String())
		switch calls {
		case 1:
			return probeResponse(202, "application/json", []byte(`{`+payload+`}`)), nil
		case 2:
			return probeResponse(200, "application/json", []byte(`{"task_id":"other",`+payload+`}`)), nil
		default:
			return probeResponse(200, "application/json", []byte(`{"task_id":"9","status":"completed",`+payload+`}`)), nil
		}
	})
	info.RelayMode, info.ApiType = 0, 0
	accepted := probeResponse(202, "application/json", []byte(`{"task_id":"9",`+payload+`}`))
	accepted.Header.Set("Location", "/task/9")
	probe := &service.UpstreamTaskProbe{}
	require.Nil(t, service.FollowUpstreamGeneration(t.Context(), info, accepted, probe))
	require.Equal(t, 3, calls)
	require.Equal(t, "8x5", probe.ImageSize)
	// Existing non-probe relays must still receive an unconsumed response.
	original := probeResponse(403, "application/json", []byte(`{"error":"example"}`))
	result, apiErr := service.FollowUpstreamImageTask(&gin.Context{}, info, original)
	require.Nil(t, apiErr)
	require.Same(t, original, result)
	defer result.Body.Close()
	body, err := io.ReadAll(result.Body)
	require.NoError(t, err)
	require.JSONEq(t, `{"error":"example"}`, string(body))
}
