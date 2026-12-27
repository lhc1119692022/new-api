package plugins

import (
	"context"
	"net/http"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/pluginkit"
	relaychannel "github.com/QuantumNous/new-api/relay/channel"
	jspluginadaptor "github.com/QuantumNous/new-api/relay/channel/task/jsplugin"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/stretchr/testify/require"
)

func TestPromotionalVideoContracts(t *testing.T) {
	for _, tc := range []struct {
		plugin, name, upstream, resolution string
		seconds                            int
		perCall                            bool
	}{
		{"relay-808", "seedance-2-6-flash-特惠", "kivo-seedance-2.6-flash", "480p", 4, false},
		{"relay-808", "seedance-2-6-flash-特惠", "kivo-seedance-2.6-flash", "1080p", 30, false},
		{"relay-808", "seedance-2-6-720p-按条-特惠", "nono-seedance-2.6-特惠-720p-按次", "720p", 30, true},
		{"relay-808", "seedance-2-6-轻享", "seedance-2.6-轻享", "720p", 4, false},
		{"relay-808", "seedance-2-6-畅享", "seedance-2.6-畅享", "4k", 30, false},
		{"yy-video", "seedance-2-0-mini-特惠", "官网GW-低价-seedance-2.0-mini", "480p", 15, false},
		{"yy-video", "seedance-2-5-flash-特惠", "官网GW-低价-seedance-2.5-flash", "720p", 30, false},
		{"yy-video", "kling-4.5-1080p-按条", "SM-kling4.5-1080P满参-按条", "1080p", 10, true},
	} {
		t.Run(tc.name+tc.resolution, func(t *testing.T) {
			g := jsplugin.DefaultRegistry.Generation()
			binding, ok := g.LookupEndpoint("POST", "/v1/videos", tc.name)
			require.True(t, ok)
			p := binding.Plugin
			require.Equal(t, tc.plugin, p.Meta.Key)
			require.NoError(t, jsplugin.PreflightRoutingConflict(g, p))
			fields := map[string]any{"model": tc.name, "prompt": "red boat", "duration": tc.seconds, "resolution": tc.resolution, "aspect_ratio": "16:9"}
			body, facts := relayVideoRequest(t, tc.plugin, tc.name, tc.upstream, fields)
			require.Equal(t, tc.upstream, body["model"])
			require.Equal(t, tc.resolution, body["resolution"])
			if tc.plugin == "relay-808" {
				require.EqualValues(t, tc.seconds, body["seconds"])
				require.NotContains(t, body, "duration_seconds")
			} else {
				require.Equal(t, "video.v1", body["version"])
				require.EqualValues(t, tc.seconds, body["duration_seconds"])
				require.NotContains(t, body, "seconds")
			}
			if tc.perCall {
				require.EqualValues(t, 1, facts["calls"])
				require.NotContains(t, facts, "seconds")
			} else {
				require.EqualValues(t, tc.seconds, facts["seconds"])
				require.Equal(t, tc.resolution, facts["resolution"])
			}
			driver := map[string]any{"model": tc.name, "upstreamModel": tc.upstream, "apiKey": "fixture", "baseUrl": p.Meta.BaseURL, "requestBody": fields}
			submitted, err := p.CallParseSubmitResponse(t.Context(), driver, pluginkit.SubmitResponse{StatusCode: 200, Body: map[string]any{"id": "up_1", "model": tc.upstream, "status": "queued"}})
			require.NoError(t, err)
			require.Equal(t, "up_1", submitted.TaskID)
			driver["upstreamModel"] = "other"
			_, err = p.CallRequestDescriptor(t.Context(), "buildSubmitRequest", driver)
			require.Error(t, err)
			driver["upstreamModel"] = tc.upstream
			fields["duration"] = tc.seconds + 1
			if tc.seconds > 4 {
				_, err = p.CallRequestDescriptor(t.Context(), "buildSubmitRequest", driver)
				require.Error(t, err)
			}
			fields["duration"] = tc.seconds
			fields["reference_images"] = relayMediaURLs(1)
			_, err = p.CallRequestDescriptor(t.Context(), "buildSubmitRequest", driver)
			require.Error(t, err, "unverified inputs must not be sent")
		})
	}
}

func TestSeedanceOutputOnlyOffers(t *testing.T) {
	p, ok := jsplugin.DefaultRegistry.Get("relay-808")
	require.True(t, ok)
	for _, name := range []string{"seedance-2-6-轻享", "seedance-2-6-畅享"} {
		schema, _ := p.Meta.UsageForModel(name)
		require.Len(t, schema, 2)
		fields := map[string]any{"prompt": "a quiet lake"}
		_, err := p.Engine.CallPath(t.Context(), "protocols", []string{"openai_video", "decodeRequest"}, map[string]any{
			"model": name, "body": map[string]any{"kind": "multipart", "fields": map[string]any{"prompt": []any{"a quiet lake"}}, "files": []any{map[string]any{"name": "image"}}},
		})
		require.ErrorContains(t, err, "file uploads")
		driver := map[string]any{"model": name, "requestBody": fields, "config": map[string]any{"seedanceTextOnly": false}}
		for key, value := range map[string]any{"resolution": "480p", "duration": 3, "generate_audio": false, "first_frame_url": "https://cdn.example.com/boat.png", "reference_images": relayMediaURLs(31), "reference_videos": relayMediaURLs(11), "reference_audios": relayMediaURLs(11), "reference_video_durations": []any{5}} {
			fields[key] = value
			_, err := p.Engine.Call(t.Context(), "extractUsage", driver)
			require.Error(t, err, "%s: %s", name, key)
			delete(fields, key)
		}
		fields["reference_videos"] = relayMediaURLs(10)
		result, err := p.Engine.Call(t.Context(), "buildSubmitRequest", driver)
		if name == "seedance-2-6-轻享" {
			require.ErrorContains(t, err, "reference_videos")
			continue
		}
		require.NoError(t, err)
		require.Len(t, result.(map[string]any)["body"].(map[string]any)["video_urls"], 10)
		usage, err := p.Engine.Call(t.Context(), "extractUsage", driver)
		require.NoError(t, err)
		facts := usage.(map[string]any)
		require.Len(t, facts, 2)
		require.EqualValues(t, 5, facts["seconds"])
		require.Equal(t, "720p", facts["resolution"])
	}
}

func TestPromotionalVideoAssets(t *testing.T) {
	const image = "https://cdn.example.com/ref.jpg"
	for _, tc := range []struct {
		plugin, name string
		fields       map[string]any
		valid        bool
	}{
		{"relay-808", "seedance-2-6-flash-特惠", map[string]any{"reference_videos": relayMediaURLs(1), "input_video_seconds": 4.25, "generate_audio": false}, true},
		{"relay-808", "seedance-2-6-flash-特惠", map[string]any{"first_frame_url": image, "reference_images": relayMediaURLs(1)}, false},
		{"relay-808", "seedance-2-6-flash-特惠", map[string]any{"reference_videos": relayMediaURLs(1)}, false},
		{"relay-808", "seedance-2-6-720p-按条-特惠", map[string]any{"reference_videos": relayMediaURLs(1)}, false},
		{"relay-808", "seedance-2-6-720p-按条-特惠", map[string]any{"first_frame_url": image}, false},
		{"relay-808", "seedance-2-6-720p-按条-特惠", map[string]any{"reference_images": relayMediaURLs(30), "reference_audios": relayMediaURLs(10)}, true},
		{"yy-video", "seedance-2-0-mini-特惠", map[string]any{"reference_images": relayMediaURLs(10)}, false},
		{"yy-video", "seedance-2-0-mini-特惠", map[string]any{"reference_videos": relayMediaURLs(4)}, false},
		{"yy-video", "seedance-2-5-flash-特惠", map[string]any{"reference_audios": relayMediaURLs(6)}, false},
		{"yy-video", "seedance-2-5-flash-特惠", map[string]any{"reference_images": relayMediaURLs(1), "reference_videos": relayMediaURLs(1), "reference_audios": relayMediaURLs(1)}, true},
		{"yy-video", "kling-4.5-1080p-按条", map[string]any{"last_frame_url": image}, false},
		{"yy-video", "kling-4.5-1080p-按条", map[string]any{"duration": 45, "first_frame_url": image, "last_frame_url": image}, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p, ok := jsplugin.DefaultRegistry.Get(tc.plugin)
			require.True(t, ok)
			tc.fields["prompt"] = "boat"
			driver := map[string]any{"model": tc.name, "requestBody": tc.fields, "config": map[string]any{"textOnly": false, "klingLong": true, "seedanceTextOnly": false}}
			desc, err := p.Engine.Call(t.Context(), "buildSubmitRequest", driver)
			if !tc.valid {
				require.Error(t, err)
				return
			}
			require.NoError(t, err)
			body := desc.(map[string]any)["body"].(map[string]any)
			if tc.plugin == "yy-video" {
				roles := []any{}
				for _, m := range body["media_inputs"].([]any) {
					roles = append(roles, m.(map[string]any)["role"])
				}
				if tc.fields["first_frame_url"] != nil {
					require.Equal(t, []any{"first_frame", "last_frame"}, roles)
				} else {
					require.Equal(t, []any{"reference", "reference", "audio_reference"}, roles)
				}
			} else if tc.fields["generate_audio"] != nil {
				require.Equal(t, false, body["generate_audio"])
				require.Len(t, body["video_urls"], 1)
			} else {
				require.Len(t, body["image_urls"], 30)
				require.Len(t, body["audio_urls"], 10)
			}
		})
	}
}

func TestYYVideoLegacyMetadata(t *testing.T) {
	fields := map[string]any{"prompt": "boat", "seconds": 4, "metadata": map[string]any{
		"resolution": "480p", "ratio": "9:16", "watermark": false, "camera_fixed": false,
	}}
	const name = "seedance-2-0-mini-特惠"
	body, facts := relayVideoRequest(t, "yy-video", name, "官网GW-低价-seedance-2.0-mini", fields)
	require.Equal(t, "9:16", body["aspect_ratio"])
	require.Equal(t, "480p", body["resolution"])
	require.Equal(t, "480p", facts["resolution"])
	fields["resolution"] = "720p"
	p, _ := jsplugin.DefaultRegistry.Get("yy-video")
	_, err := p.Engine.Call(t.Context(), "buildSubmitRequest", map[string]any{"model": name, "requestBody": fields})
	require.Error(t, err)
}

func TestYYVideoRetrieval(t *testing.T) {
	p, ok := jsplugin.DefaultRegistry.Get("yy-video")
	require.True(t, ok)
	a := jspluginadaptor.New(p)
	a.Init(&relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{ChannelType: constant.ChannelTypeTaskPlugin, ChannelBaseUrl: p.Meta.BaseURL, ApiKey: "fixture"}})
	task := &model.Task{TaskID: "public_1", Status: model.TaskStatusInProgress,
		Properties:  model.Properties{OriginModelName: "seedance-2-0-mini-特惠", UpstreamModelName: "官网GW-低价-seedance-2.0-mini"},
		PrivateData: model.TaskPrivateData{UpstreamTaskID: "up_1"},
	}
	for body, want := range map[string]string{
		`{"id":"up_1","status":"failed"}`: "FAILURE", `{"id":"up_2","status":"failed"}`: "UNKNOWN",
		`{"id":"up_1","status":"queued"}`: "QUEUED", `{"id":"up_1","status":"completed"}`: "UNKNOWN",
	} {
		poll, err := a.ParseTaskResult(task, &http.Response{StatusCode: 200}, []byte(body))
		require.NoError(t, err)
		require.Equal(t, want, poll.Status)
	}
	data := []byte(`{"id":"up_1","status":"completed","model":"官网GW-低价-seedance-2.0-mini","video_url":"https://api.yy2img.ai/v1/videos/up_1/content"}`)
	poll, err := a.ParseTaskResult(task, &http.Response{StatusCode: 200}, data)
	require.NoError(t, err)
	require.Equal(t, "SUCCESS", poll.Status)
	require.Empty(t, poll.UsageFacts)
	task.Status, task.Data = model.TaskStatusSuccess, data
	artifacts, err := a.ListArtifacts(task)
	require.NoError(t, err)
	require.Len(t, artifacts, 1)
	desc, err := a.BuildContentRequest(t.Context(), task, "video", relaychannel.TaskArtifactClientRequest{Method: "GET"})
	require.NoError(t, err)
	require.Equal(t, p.Meta.BaseURL+"/v1/videos/up_1/content", desc.URL)
	require.Equal(t, "Bearer fixture", desc.Headers["Authorization"])
	public, err := a.ConvertToOpenAIVideo(task)
	require.NoError(t, err)
	require.NotContains(t, string(public), "up_1")
	require.NotContains(t, string(public), "官网GW")
	require.Contains(t, string(public), "completed")
}

func Test808FlashLedger(t *testing.T) {
	p, ok := jsplugin.DefaultRegistry.Get("relay-808")
	require.True(t, ok)
	ctx := map[string]any{"model": "seedance-2-6-flash-特惠", "upstreamModel": "kivo-seedance-2.6-flash", "apiKey": "fixture", "taskId": "up_1", "baseUrl": p.Meta.BaseURL, "state": map[string]any{"requestedSeconds": 4, "hasVideo": false}}
	body := map[string]any{"id": "up_1", "model": ctx["upstreamModel"], "status": "completed", "url": "https://cdn.example.com/movie.mp4"}
	for _, tc := range []struct {
		id      string
		seconds float64
		match   bool
	}{{"up_1", 4.065, true}, {"other", 4.065, false}, {"up_1", 40, false}} {
		fetch := pluginkit.WithFetcher(t.Context(), func(_ context.Context, req pluginkit.FetchRequest) (pluginkit.FetchResponse, error) {
			other, _ := common.Marshal(map[string]any{"task_id": tc.id, "seconds": tc.seconds})
			raw, _ := common.Marshal(map[string]any{"success": true, "data": []any{map[string]any{"type": 2, "model_name": ctx["upstreamModel"], "quota": 284550, "other": string(other)}}})
			return pluginkit.FetchResponse{Status: 200, Body: raw}, nil
		})
		result, err := p.CallParseTaskResult(fetch, ctx, body, map[string]any{"status": 200})
		require.NoError(t, err)
		require.Equal(t, "SUCCESS", result.Status)
		var state map[string]any
		if result.State != nil {
			require.NoError(t, common.Unmarshal(result.State, &state))
		}
		facts, err := p.CallUsage(t.Context(), "extractUsageOnComplete", ctx, map[string]any{"status": result.Status, "plugin_state": state}, body)
		require.NoError(t, err)
		if tc.match {
			require.Equal(t, 4.065, facts["seconds"])
		} else {
			require.Empty(t, facts)
		}
	}
}
