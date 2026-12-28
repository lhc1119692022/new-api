package plugins

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/pluginkit"
	relaychannel "github.com/QuantumNous/new-api/relay/channel"
	jspluginadaptor "github.com/QuantumNous/new-api/relay/channel/task/jsplugin"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	mxbKey     = "manxiaobai-video"
	mxbPreview = "kling-4.5-样片-16s-按条"
	mxbFlash   = "seedance-2-6-flash-速享"
	mxbMuse    = "muse-video-2-720p"
	mxbMuseHD  = "muse-video-2-1080p"
	mxbKling   = "kling-4.5-1080p-首帧"
	mxbMagi    = "magi-2-1080p-按条"
	mxbHappy   = "happywan-按条"
	mxbPublic  = "task_gateway_12345"
	mxbRemote  = "task_remote_67890"
	mxbImage   = "https://cdn.example.com/boat.jpg"
)

func mxbDriver(p *jsplugin.LoadedPlugin, name string, body any) map[string]any {
	return map[string]any{"model": name, "publicTaskId": mxbPublic, "baseUrl": p.Meta.BaseURL, "apiKey": "fixture", "requestBody": body}
}

func TestManxiaobaiVideoContracts(t *testing.T) {
	registry := jsplugin.NewRegistry()
	source, err := Source("relay-kazang")
	require.NoError(t, err)
	_, err = registry.RegisterFactory(source, jsplugin.Options{Key: "relay-kazang"})
	require.NoError(t, err)
	source, err = Source(mxbKey)
	require.NoError(t, err)
	p, err := registry.Register(source, jsplugin.Options{Key: mxbKey})
	require.NoError(t, err)
	require.NoError(t, jsplugin.PreflightRoutingConflict(jsplugin.DefaultRegistry.Generation(), p))
	g := registry.Generation()
	require.Len(t, p.Meta.Models, 7)
	require.Len(t, g.LookupEndpointCandidates("POST", "/v1/videos", mxbPreview), 2)
	for _, tc := range []struct {
		model, upstream, resolution string
		seconds                     int
		perCall                     bool
	}{
		{mxbPreview, "kling-v4.5-preview", "480p", 16, true},
		{mxbFlash, "seedance-2.6-flash-line-p", "480p", 4, false},
		{mxbFlash, "seedance-2.6-flash-line-p", "720p", 15, false},
		{mxbFlash, "seedance-2.6-flash-line-p", "1080p", 30, false},
		{mxbMuse, "muse-video-2.0-v", "720p", 4, false},
		{mxbMuseHD, "muse-video-2.0-hd-v", "1080p", 30, false},
		{mxbKling, "kling-v4.5-preview-line-b1080", "1080p", 45, true},
		{mxbMagi, "magi-2-line-t", "1080p", 28, true},
		{mxbHappy, "happywan-line-b", "480p", 40, true},
		{mxbHappy, "happywan-line-b", "720p", 20, true},
	} {
		t.Run(tc.model+"/"+tc.resolution, func(t *testing.T) {
			assert.Empty(t, g.LookupEndpointCandidates("POST", "/v1/videos", tc.upstream))
			assert.Contains(t, g.PluginsByModel(tc.model), p)
			fields := map[string]any{"model": tc.model, "prompt": "a quiet lake", "seconds": tc.seconds, "resolution": tc.resolution, "aspect_ratio": "16:9"}
			if tc.model == mxbKling {
				fields["first_frame_url"] = mxbImage
				fields["last_frame_url"] = mxbImage
			}
			intent, err := p.CallProtocolDecode(t.Context(), 0, "openai_video", pluginkit.ProtocolRequestContext{
				RouteRequestContext: pluginkit.RouteRequestContext{Body: map[string]any{"kind": "json", "value": fields}},
				Protocol:            "openai_video", Operation: "create", Model: tc.model,
			})
			require.NoError(t, err)
			require.Equal(t, tc.model, intent.Result["model"])
			driver := mxbDriver(p, tc.model, intent.Result["requestBody"])
			driver["upstreamModel"] = tc.upstream
			request, err := p.CallRequestDescriptor(t.Context(), "buildSubmitRequest", driver)
			require.NoError(t, err)
			assert.Equal(t, "POST", request.Method)
			assert.Equal(t, p.Meta.BaseURL+"/v1/videos/requests/"+mxbPublic, request.URL)
			assert.Equal(t, "Bearer fixture", request.Headers["Authorization"])
			assert.Equal(t, "application/json", request.Headers["Content-Type"])
			var wire map[string]any
			require.NoError(t, common.UnmarshalJsonStr(request.Body.(string), &wire))
			assert.Equal(t, tc.upstream, wire["model"])
			assert.EqualValues(t, tc.seconds, wire["duration"])
			assert.Equal(t, tc.resolution, wire["resolution"])
			assert.NotContains(t, wire, "seconds")
			if tc.model == mxbKling {
				assert.Equal(t, []any{map[string]any{"role": "first_frame", "url": mxbImage}, map[string]any{"role": "last_frame", "url": mxbImage}}, wire["media"])
			}
			facts, err := p.CallUsage(t.Context(), "extractUsage", driver)
			require.NoError(t, err)
			schema, _ := p.Meta.UsageForModels(tc.upstream, tc.model)
			assert.Len(t, schema, len(facts))
			if tc.perCall {
				assert.Len(t, facts, 1)
				assert.EqualValues(t, 1, facts["calls"])
				assert.Contains(t, schema, "calls")
			} else {
				assert.Len(t, facts, 2)
				assert.EqualValues(t, tc.seconds, facts["seconds"])
				assert.Equal(t, tc.resolution, facts["resolution"])
				assert.Contains(t, schema, "seconds")
				assert.Contains(t, schema, "resolution")
			}
			adjustment, err := p.CallUsage(t.Context(), "extractUsageOnComplete", driver, map[string]any{"status": "SUCCESS"}, map[string]any{"seconds": 4000, "resolution": "4k"})
			require.NoError(t, err)
			assert.Empty(t, adjustment)
		})
	}
}

func TestManxiaobaiVideoValidation(t *testing.T) {
	p, ok := jsplugin.DefaultRegistry.Get(mxbKey)
	require.True(t, ok)
	for _, tc := range []struct {
		model  string
		fields map[string]any
	}{
		{mxbPreview, map[string]any{"duration": 15}},
		{mxbPreview, map[string]any{"generate_audio": false}},
		{mxbPreview, map[string]any{"reference_images": relayMediaURLs(1)}},
		{mxbKling, map[string]any{}},
		{mxbKling, map[string]any{"first_frame_url": mxbImage, "resolution": "480p"}},
		{mxbKling, map[string]any{"first_frame_url": mxbImage, "seconds": 46}},
		{mxbKling, map[string]any{"last_frame_url": mxbImage}},
		{mxbMagi, map[string]any{"first_frame_url": mxbImage}},
		{mxbMagi, map[string]any{"seconds": 29}},
		{mxbMagi, map[string]any{"reference_images": relayMediaURLs(11)}},
		{mxbFlash, map[string]any{"first_frame_url": mxbImage, "reference_images": relayMediaURLs(1)}},
		{mxbFlash, map[string]any{"reference_videos": relayMediaURLs(1), "reference_video_durations": []any{1.8}}},
		{mxbFlash, map[string]any{"reference_videos": relayMediaURLs(1), "verifiedVideoDurations": []any{1.8}}},
		{mxbFlash, map[string]any{"first_frame_url": mxbImage, "reference_videos": relayMediaURLs(1)}},
		{mxbFlash, map[string]any{"media": []any{map[string]any{"role": "reference_video", "url": mxbImage, "seconds": 2.4}}}},
		{mxbFlash, map[string]any{"reference_audios": relayMediaURLs(2), "reference_audio_durations": []any{16, 15}}},
		{mxbMuse, map[string]any{"duration": 3}},
		{mxbMuse, map[string]any{"seconds": "4.5"}},
		{mxbMuse, map[string]any{"seconds": 4, "duration_seconds": 5}},
		{mxbMuse, map[string]any{"seconds": 0}},
		{mxbMuse, map[string]any{"seconds": 1e30}},
		{mxbMuse, map[string]any{"resolution": []any{"720p"}}},
		{mxbMuse, map[string]any{"size": "1920x1080"}},
		{mxbMuse, map[string]any{"metadata": map[string]any{"duration": -1}}},
		{mxbMuse, map[string]any{"request_id": "other_request"}},
		{mxbMuse, map[string]any{"reference_images": []any{"https://127.0.0.1/image.jpg"}}},
		{mxbMuse, map[string]any{"reference_images": []any{"https://user@cdn.example.com/image.jpg"}}},
		{mxbMuse, map[string]any{"reference_images": []any{"data:image/png;base64,abc"}}},
		{mxbMuse, map[string]any{"reference_images": relayMediaURLs(20), "reference_audios": relayMediaURLs(1), "ratio": "21:9"}},
		{mxbMuseHD, map[string]any{"reference_images": relayMediaURLs(20), "reference_audios": relayMediaURLs(1)}},
		{mxbMuseHD, map[string]any{"reference_videos": relayMediaURLs(1), "reference_video_durations": []any{3}}},
		{mxbHappy, map[string]any{"resolution": "720p", "duration": 21}},
		{mxbHappy, map[string]any{"reference_images": relayMediaURLs(50), "reference_audios": relayMediaURLs(1)}},
		{mxbHappy, map[string]any{"reference_videos": relayMediaURLs(5), "reference_audios": relayMediaURLs(6)}},
	} {
		tc.fields["prompt"] = "boat"
		driver := mxbDriver(p, tc.model, tc.fields)
		_, err := p.CallRequestDescriptor(t.Context(), "buildSubmitRequest", driver)
		assert.Error(t, err, "%s accepted %v", tc.model, tc.fields)
		_, err = p.CallUsage(t.Context(), "extractUsage", driver)
		assert.Error(t, err, "%s billed %v", tc.model, tc.fields)
	}
	for key, value := range map[string]any{"publicTaskId": "../other", "upstreamModel": "muse-video-2.0-hd-v", "baseUrl": "https://unrelated.example.com"} {
		driver := mxbDriver(p, mxbMuse, map[string]any{"prompt": "boat"})
		driver[key] = value
		_, err := p.CallRequestDescriptor(t.Context(), "buildSubmitRequest", driver)
		assert.Error(t, err, key)
	}
	_, err := p.CallRequestDescriptor(t.Context(), "buildSubmitRequest", mxbDriver(p, mxbMuse, map[string]any{"prompt": strings.Repeat("船", 350000)}))
	require.ErrorContains(t, err, "1 MiB")
}

func TestManxiaobaiVideoInputs(t *testing.T) {
	p, ok := jsplugin.DefaultRegistry.Get(mxbKey)
	require.True(t, ok)
	form := map[string]any{"kind": "multipart", "fields": map[string]any{
		"prompt": []any{"boat"}, "seconds": []any{"4"}, "size": []any{"720x1280"}, "generate_audio": []any{"false"},
		"reference_images": []any{mxbImage, mxbImage}, "reference_audios": []any{"https://cdn.example.com/notes.mp3"},
	}}
	ctx := map[string]any{"model": mxbFlash, "body": form}
	intent, err := p.Engine.CallPath(t.Context(), "protocols", []string{"openai_video", "decodeRequest"}, ctx)
	require.NoError(t, err)
	driver := mxbDriver(p, mxbFlash, intent.(map[string]any)["requestBody"])
	desc, err := p.CallRequestDescriptor(t.Context(), "buildSubmitRequest", driver)
	require.NoError(t, err)
	assert.JSONEq(t, `{"model":"seedance-2.6-flash-line-p","prompt":"boat","duration":4,"resolution":"720p","aspect_ratio":"9:16","generate_audio":false,
		"media":[{"role":"reference_image","url":"https://cdn.example.com/boat.jpg"},{"role":"reference_image","url":"https://cdn.example.com/boat.jpg"},
		{"role":"reference_audio","url":"https://cdn.example.com/notes.mp3"}]}`, desc.Body.(string))
	form["files"] = []any{map[string]any{"field": "input_reference", "ref": "request_file:input_reference"}}
	_, err = p.Engine.CallPath(t.Context(), "protocols", []string{"openai_video", "decodeRequest"}, ctx)
	require.Error(t, err)
	for _, tc := range []struct {
		model  string
		fields map[string]any
		count  int
	}{
		{mxbPreview, map[string]any{"input_reference": map[string]any{"image_url": mxbImage}}, 1},
		{mxbFlash, map[string]any{"first_frame_url": mxbImage, "last_frame_url": mxbImage}, 2},
		{mxbMuse, map[string]any{"reference_images": relayMediaURLs(20), "reference_videos": relayMediaURLs(5), "reference_audios": relayMediaURLs(5)}, 30},
		{mxbMuseHD, map[string]any{"reference_images": relayMediaURLs(10), "reference_videos": relayMediaURLs(5), "reference_audios": relayMediaURLs(5)}, 20},
		{mxbMagi, map[string]any{"reference_images": relayMediaURLs(10), "reference_videos": relayMediaURLs(5), "reference_audios": relayMediaURLs(5)}, 20},
		{mxbHappy, map[string]any{"reference_images": relayMediaURLs(40), "reference_videos": relayMediaURLs(5), "reference_audios": relayMediaURLs(5)}, 50},
	} {
		tc.fields["prompt"] = "boat"
		desc, err := p.CallRequestDescriptor(t.Context(), "buildSubmitRequest", mxbDriver(p, tc.model, tc.fields))
		require.NoError(t, err)
		var wire map[string]any
		require.NoError(t, common.UnmarshalJsonStr(desc.Body.(string), &wire))
		assert.Len(t, wire["media"], tc.count)
		if tc.model == mxbPreview || tc.model == mxbFlash {
			assert.NotContains(t, wire, "aspect_ratio")
		}
	}
}

func TestManxiaobaiVideoReceiptRecovery(t *testing.T) {
	p, ok := jsplugin.DefaultRegistry.Get(mxbKey)
	require.True(t, ok)
	driver := mxbDriver(p, mxbMuse, map[string]any{"prompt": "boat"})
	post, err := p.CallRequestDescriptor(t.Context(), "buildSubmitRequest", driver)
	require.NoError(t, err)
	rebuilt, err := p.CallRequestDescriptor(t.Context(), "buildSubmitRequest", driver)
	require.NoError(t, err)
	assert.Equal(t, post, rebuilt)
	for _, response := range []any{
		map[string]any{"request_id": mxbPublic, "state": "dispatching"},
		map[string]any{"request_id": "other_request", "remote_id": mxbRemote, "state": "accepted"},
		map[string]any{"request_id": mxbPublic, "remote_id": "../other", "state": "accepted"},
		map[string]any{"request_id": mxbPublic, "remote_id": mxbRemote, "task_id": "task_other1", "state": "accepted"},
		"invalid response",
	} {
		pending, err := p.CallParseSubmitResponse(t.Context(), driver, pluginkit.SubmitResponse{StatusCode: 202, Body: response})
		require.NoError(t, err)
		assert.Nil(t, pending.Immediate)
		assert.Equal(t, mxbPublic, pending.TaskID)
		var state map[string]any
		require.NoError(t, common.Unmarshal(pending.State, &state))
		query := mxbDriver(p, mxbMuse, nil)
		query["taskId"], query["state"] = pending.TaskID, state
		recover, err := p.CallRequestDescriptor(t.Context(), "buildQueryRequest", query)
		require.NoError(t, err)
		assert.Equal(t, http.MethodGet, recover.Method)
		assert.Equal(t, post.URL, recover.URL)
	}
	query := mxbDriver(p, mxbMuse, nil)
	query["taskId"], query["state"] = mxbPublic, map[string]any{"requestId": mxbPublic}
	rejected := map[string]any{"request_id": mxbPublic, "state": "rejected", "remote_id": mxbRemote, "billing_status": "refunded", "next_action": "new_request"}
	failed, err := p.CallParseSubmitResponse(t.Context(), driver, pluginkit.SubmitResponse{StatusCode: 200, Body: rejected})
	require.NoError(t, err)
	require.NotNil(t, failed.Immediate)
	assert.Equal(t, "FAILURE", failed.Immediate.Status)
	for _, tc := range []struct {
		receipt map[string]any
		status  string
	}{
		{rejected, "FAILURE"},
		{map[string]any{"request_id": mxbPublic, "state": "dispatching"}, "QUEUED"},
		{map[string]any{"request_id": mxbPublic, "state": "unconfirmed", "next_action": "check_receipt"}, "QUEUED"},
		{map[string]any{"request_id": "other_request", "state": "rejected"}, "UNKNOWN"},
		{map[string]any{"request_id": mxbPublic, "state": "unconfirmed", "next_action": "contact_support"}, "UNKNOWN"},
	} {
		poll, err := p.CallParseTaskResult(t.Context(), query, tc.receipt, map[string]any{"status": 200})
		require.NoError(t, err)
		assert.Equal(t, tc.status, poll.Status)
	}
	accepted := map[string]any{"request_id": mxbPublic, "receipt_status": "unconfirmed", "task_id": mxbRemote, "next_action": "check_task"}
	poll, err := p.CallParseTaskResult(t.Context(), query, accepted, map[string]any{"status": 200})
	require.NoError(t, err)
	assert.Equal(t, "QUEUED", poll.Status)
	var state map[string]any
	require.NoError(t, common.Unmarshal(poll.State, &state))
	query["state"] = state
	desc, err := p.CallRequestDescriptor(t.Context(), "buildQueryRequest", query)
	require.NoError(t, err)
	assert.Equal(t, http.MethodGet, desc.Method)
	assert.Equal(t, p.Meta.BaseURL+"/v1/videos/"+mxbRemote, desc.URL)
	assert.Equal(t, "Bearer fixture", desc.Headers["Authorization"])
}

func TestManxiaobaiVideoDelivery(t *testing.T) {
	p, ok := jsplugin.DefaultRegistry.Get(mxbKey)
	require.True(t, ok)
	driver := mxbDriver(p, mxbMuse, map[string]any{"prompt": "boat"})
	submit, err := p.CallParseSubmitResponse(t.Context(), driver, pluginkit.SubmitResponse{StatusCode: 200, Body: map[string]any{
		"request_id": mxbPublic, "state": "accepted", "remote_id": mxbRemote, "status": "completed", "model": "muse-video-2.0-v",
	}})
	require.NoError(t, err)
	require.Nil(t, submit.Immediate)
	require.Equal(t, mxbRemote, submit.TaskID)
	query := mxbDriver(p, mxbMuse, nil)
	var state map[string]any
	require.NoError(t, common.Unmarshal(submit.State, &state))
	query["taskId"], query["state"] = submit.TaskID, state
	for _, tc := range []struct {
		body   map[string]any
		status string
	}{
		{map[string]any{"id": mxbRemote, "status": "queued"}, "QUEUED"},
		{map[string]any{"id": mxbRemote, "status": "in_progress", "progress": 0}, "IN_PROGRESS"},
		{map[string]any{"id": mxbRemote, "status": "failed", "error": "private failure"}, "FAILURE"},
		{map[string]any{"id": mxbRemote, "status": "unknown"}, "UNKNOWN"},
		{map[string]any{"id": "task_other1", "status": "completed"}, "UNKNOWN"},
		{map[string]any{"id": mxbRemote, "task_id": "task_other1", "status": "completed"}, "UNKNOWN"},
		{map[string]any{"id": mxbRemote, "model": "muse-video-2.0-hd-v", "status": "completed"}, "UNKNOWN"},
	} {
		result, err := p.CallParseTaskResult(t.Context(), query, tc.body, map[string]any{"status": 200})
		require.NoError(t, err)
		assert.Equal(t, tc.status, result.Status)
		assert.NotContains(t, result.Reason, "private failure")
	}
	completed := map[string]any{"id": mxbRemote, "model": "muse-video-2.0-v", "status": "completed", "official_video_url": "https://untrusted.example.com/private.mp4"}
	content := p.Meta.BaseURL + "/v1/videos/" + mxbRemote + "/content"
	header := make([]byte, 512)
	copy(header, "\x00\x00\x00\x18ftypisom")
	var verified pluginkit.TaskResult
	for _, tc := range []struct {
		code    int
		mime    string
		rangeID string
		content []byte
		status  string
	}{
		{302, "video/mp4", "", header, "IN_PROGRESS"},
		{503, "video/mp4", "", header, "IN_PROGRESS"},
		{200, "application/json", "", header, "IN_PROGRESS"},
		{200, "video/mp4", "", []byte(`{"error":"not ready"}`), "IN_PROGRESS"},
		{206, "video/mp4", "bytes 512-1023/1200000", header, "IN_PROGRESS"},
		{206, "video/mp4", "bytes 0-511/1200000", header, "SUCCESS"},
	} {
		calls := 0
		fetch := pluginkit.WithFetcher(t.Context(), func(_ context.Context, req pluginkit.FetchRequest) (pluginkit.FetchResponse, error) {
			calls++
			assert.Equal(t, content, req.URL)
			assert.Equal(t, http.MethodGet, req.Method)
			assert.Equal(t, "Bearer fixture", req.Headers["Authorization"])
			assert.Equal(t, "bytes=0-511", req.Headers["Range"])
			return pluginkit.FetchResponse{Status: tc.code, Headers: map[string]string{"Content-Type": tc.mime, "Content-Range": tc.rangeID}, Body: tc.content}, nil
		})
		verified, err = p.CallParseTaskResult(fetch, query, completed, map[string]any{"status": 200})
		require.NoError(t, err)
		require.Equal(t, 1, calls)
		require.Equal(t, tc.status, verified.Status)
		assert.Empty(t, verified.URL)
	}
	a := jspluginadaptor.New(p)
	a.Init(&relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{ChannelType: constant.ChannelTypeTaskPlugin, ChannelBaseUrl: p.Meta.BaseURL, ApiKey: "fixture"}})
	task := &model.Task{TaskID: mxbPublic, Status: model.TaskStatusSuccess,
		Properties:  model.Properties{OriginModelName: mxbMuse, UpstreamModelName: "muse-video-2.0-v"},
		PrivateData: model.TaskPrivateData{UpstreamTaskID: mxbPublic, PluginState: submit.State},
	}
	task.Data, err = common.Marshal(completed)
	require.NoError(t, err)
	artifacts, err := a.ListArtifacts(task)
	require.NoError(t, err)
	assert.Empty(t, artifacts)
	task.PrivateData.PluginState = verified.State
	artifacts, err = a.ListArtifacts(task)
	require.NoError(t, err)
	require.Len(t, artifacts, 1)
	assert.Equal(t, "video", artifacts[0].Key)
	for _, method := range []string{http.MethodHead, http.MethodGet} {
		desc, err := a.BuildContentRequest(t.Context(), task, "video", relaychannel.TaskArtifactClientRequest{Method: method})
		require.NoError(t, err)
		assert.Equal(t, method, desc.Method)
		assert.Equal(t, content, desc.URL)
		assert.Equal(t, "Bearer fixture", desc.Headers["Authorization"])
	}
	public, err := a.ConvertToOpenAIVideo(task)
	require.NoError(t, err)
	assert.Contains(t, string(public), "/v1/videos/"+mxbPublic+"/content")
	for _, hidden := range []string{mxbRemote, mxbKey, "muse-video-2.0-v", "untrusted.example.com", "fixture"} {
		assert.NotContains(t, string(public), hidden)
	}
	task.Status = model.TaskStatusFailure
	task.FailReason = "private failure"
	public, err = a.ConvertToOpenAIVideo(task)
	require.NoError(t, err)
	assert.NotContains(t, string(public), "private failure")
	assert.NotContains(t, string(public), "/content")
}
