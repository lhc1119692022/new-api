package plugins

import (
	"net/http"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pluginkit"
	relaychannel "github.com/QuantumNous/new-api/relay/channel"
	jspluginadaptor "github.com/QuantumNous/new-api/relay/channel/task/jsplugin"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/stretchr/testify/require"
)

func TestOrbisVideoModelsAndUsage(t *testing.T) {
	p := loadBuiltinPluginForStageTest(t, "orbis-video")
	require.Equal(t, "1.0.0", p.Meta.Version)
	require.Equal(t, "per_task", p.Meta.FetchMode)
	require.Equal(t, "https://api.orbiorbi.com", p.Meta.BaseURL)
	require.ElementsMatch(t, []string{"wan-3.0-特惠", "happywan-特惠", "happywan-prime-特惠", "magi-2", "kling-4.5"}, p.Meta.Models)
	require.Len(t, p.Meta.Protocols, 1)
	require.Equal(t, "openai_video", p.Meta.Protocols[0].Name)
	require.Equal(t, p.Meta.Models, p.Meta.Protocols[0].Models)
	ratios, err := p.Engine.Call(t.Context(), "extractUsage", map[string]any{"usagePurpose": "billing_ratios"})
	require.NoError(t, err)
	require.Nil(t, ratios)

	for _, tc := range []struct {
		name, target string
		min, max     int
		resolutions  []string
	}{
		{"wan-3.0-特惠", "wan-3.0", 3, 15, []string{"480p", "720p", "1080p"}},
		{"happywan-特惠", "happywan", 10, 45, []string{"480p", "720p", "1080p"}},
		{"happywan-prime-特惠", "happywan-prime", 10, 45, []string{"480p", "720p", "1080p"}},
		{"magi-2", "magi-2", 4, 30, []string{"1080p"}},
		{"kling-4.5", "kling-4.5", 3, 45, []string{"480p", "1080p"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			schema, _ := p.Meta.UsageForModels(tc.target, tc.name)
			require.Len(t, schema, 2)
			require.Equal(t, "number", schema["seconds"].Type)
			require.Equal(t, "second", schema["seconds"].Unit)
			require.Equal(t, tc.resolutions, schema["resolution"].Enum)
			for _, resolution := range tc.resolutions {
				for _, seconds := range []int{tc.min, tc.max} {
					body, facts := relayVideoRequest(t, "orbis-video", tc.name, tc.target, map[string]any{
						"prompt": "city", "duration": seconds, "resolution": strings.ToUpper(resolution), "aspect_ratio": "21:9",
					})
					require.Equal(t, tc.target, body["model"])
					require.EqualValues(t, seconds, body["duration_sec"])
					require.Equal(t, "21:9", body["aspect_ratio"])
					require.Equal(t, resolution, body["resolution"])
					require.NotContains(t, body, "duration")
					require.Len(t, facts, 2)
					require.Equal(t, body["duration_sec"], facts["seconds"])
					require.Equal(t, resolution, facts["resolution"])
					if strings.Contains(tc.name, "特惠") {
						require.Equal(t, true, body["enable_audio"])
					} else {
						require.NotContains(t, body, "enable_audio")
					}
				}
			}
			for _, bad := range []any{tc.min - 1, tc.max + 1, 10.1, -1, true, "10.5"} {
				_, err := p.Engine.Call(t.Context(), "extractUsage", map[string]any{"model": tc.name, "requestBody": map[string]any{"prompt": "city", "duration": bad}})
				require.ErrorContains(t, err, "duration")
			}
		})
	}
}

func TestOrbisVideoMedia(t *testing.T) {
	const image = "https://cdn.example.com/first.png"
	const last = "https://cdn.example.com/last.png"
	const clip = "https://cdn.example.com/clip.mp4?download=yes"
	const audio = "https://cdn.example.com/audio.mp3"
	body, facts := relayVideoRequest(t, "orbis-video", "wan-3.0-特惠", "wan-3.0-特惠", map[string]any{
		"prompt": "city", "duration": 3, "generate_audio": false, "aspect_ratio": "adaptive",
		"reference_images": relayMediaURLs(10), "reference_videos": relayMediaURLs(5), "reference_audios": relayMediaURLs(5),
		"reference_video_durations": []any{1, 2, 3, 4, 5},
	})
	require.Equal(t, "wan-3.0", body["model"])
	require.Equal(t, false, body["enable_audio"])
	require.Equal(t, "adaptive", body["aspect_ratio"])
	require.Len(t, body["input_images"], 10)
	require.Len(t, body["input_videos"], 5)
	require.Len(t, body["input_audios"], 5)
	require.NotContains(t, body, "reference_video_durations")
	require.Len(t, facts, 2)
	require.EqualValues(t, 3, facts["seconds"])
	require.NotContains(t, facts, "input_video_seconds")

	for _, name := range []string{"happywan-特惠", "happywan-prime-特惠"} {
		body, facts = relayVideoRequest(t, "orbis-video", name, name, map[string]any{
			"prompt": "city", "first_frame_url": image, "last_frame_url": last, "ratio": "adaptive", "negative_prompt": "fog",
			"images": relayMediaURLs(50), "videos": relayMediaURLs(10), "audios": relayMediaURLs(10), "generateAudio": true,
		})
		require.Equal(t, image, body["image_url"])
		require.Equal(t, last, body["last_image_url"])
		require.Equal(t, "fog", body["negative_prompt"])
		require.Len(t, body["input_images"], 50)
		require.Len(t, body["input_videos"], 10)
		require.Len(t, body["input_audios"], 10)
		require.EqualValues(t, 10, facts["seconds"])
	}
	body, facts = relayVideoRequest(t, "orbis-video", "magi-2", "magi-2", map[string]any{
		"prompt": "city", "seconds": "4", "image_urls": []any{map[string]any{"image_url": image}},
		"input_videos": []any{map[string]any{"video_url": clip}}, "referenceAudios": []any{map[string]any{"url": audio}},
	})
	require.Equal(t, []any{image}, body["input_images"])
	require.Equal(t, []any{clip}, body["input_videos"])
	require.Equal(t, []any{audio}, body["input_audios"])
	require.Equal(t, "1080p", facts["resolution"])
	require.EqualValues(t, 4, facts["seconds"])
	body, _ = relayVideoRequest(t, "orbis-video", "kling-4.5", "kling-4.5", map[string]any{
		"prompt": "city", "image_url": image, "last_image_url": last, "negative_prompt": "fog",
	})
	require.Equal(t, image, body["image_url"])
	require.Equal(t, last, body["last_image_url"])
	require.Equal(t, "480p", body["resolution"])
	require.Equal(t, "16:9", body["aspect_ratio"])
	require.NotContains(t, body, "input_images")

	p := loadBuiltinPluginForStageTest(t, "orbis-video")
	intent, err := p.Engine.CallPath(t.Context(), "protocols", []string{"openai_video", "decodeRequest"}, map[string]any{
		"model": "wan-3.0-特惠", "body": map[string]any{"kind": "multipart", "fields": map[string]any{
			"prompt": []string{"city"}, "seconds": []string{"12"}, "generate_audio": []string{"false"}, "reference_images": []string{image, last},
		}},
	})
	require.NoError(t, err)
	require.Equal(t, "image_to_video", intent.(map[string]any)["action"])
	req := intent.(map[string]any)["requestBody"].(map[string]any)
	require.EqualValues(t, 12, req["duration"])
	require.Equal(t, false, req["generate_audio"])
	require.Len(t, req["reference_images"], 2)
}

func TestOrbisVideoRejectsInvalidInputs(t *testing.T) {
	const image = "https://cdn.example.com/a.jpg"
	p := loadBuiltinPluginForStageTest(t, "orbis-video")
	for _, tc := range []struct {
		name, key string
		value     any
	}{
		{"wan-3.0", "duration", 10}, {"wan-3.0-特惠", "prompt", "  "}, {"wan-3.0-特惠", "aspect_ratio", "auto"},
		{"wan-3.0-特惠", "first_frame_url", image}, {"wan-3.0-特惠", "last_frame_url", image}, {"magi-2", "image_url", image},
		{"wan-3.0-特惠", "reference_images", relayMediaURLs(11)}, {"magi-2", "reference_videos", relayMediaURLs(6)}, {"magi-2", "audios", relayMediaURLs(6)},
		{"magi-2", "aspect_ratio", "adaptive"}, {"magi-2", "resolution", "720p"}, {"magi-2", "generate_audio", true},
		{"happywan-特惠", "images", relayMediaURLs(51)}, {"happywan-特惠", "audios", relayMediaURLs(11)}, {"happywan-prime-特惠", "input_videos", relayMediaURLs(11)},
		{"happywan-prime-特惠", "enable_audio", false}, {"happywan-特惠", "generate_audio", false}, {"happywan-特惠", "last_frame_url", image},
		{"kling-4.5", "reference_images", relayMediaURLs(2)}, {"kling-4.5", "video_url", image}, {"kling-4.5", "audio_url", image},
		{"kling-4.5", "last_image_url", image}, {"kling-4.5", "resolution", "720p"}, {"kling-4.5", "generate_audio", false},
		{"wan-3.0-特惠", "generate_audio", "false"}, {"wan-3.0-特惠", "seed", 42}, {"magi-2", "request", map[string]any{"duration": 10}},
		{"kling-4.5", "image_url", "http://cdn.example.com/a"}, {"magi-2", "images", []any{"data:image/png;base64,AA=="}},
		{"wan-3.0-特惠", "video", "https://127.0.0.1/clip"}, {"wan-3.0-特惠", "video", "https://localhost/clip"},
		{"happywan-特惠", "audio_url", "https://a@cdn.example.com/clip"}, {"magi-2", "reference_images", []any{map[string]any{"wrong": image}}},
	} {
		fields := map[string]any{"prompt": "city"}
		fields[tc.key] = tc.value
		_, err := p.Engine.CallPath(t.Context(), "protocols", []string{"openai_video", "decodeRequest"}, map[string]any{
			"model": tc.name, "body": map[string]any{"kind": "json", "value": fields},
		})
		require.Error(t, err, "%s: %s", tc.name, tc.key)
		for _, hook := range []string{"extractUsage", "buildSubmitRequest"} {
			_, err = p.Engine.Call(t.Context(), hook, map[string]any{"model": tc.name, "requestBody": fields})
			require.Error(t, err, "%s: %s/%s", hook, tc.name, tc.key)
		}
	}
	for _, fields := range []map[string]any{
		{"duration": 10, "seconds": 11}, {"input_images": []any{}, "images": []any{image}},
		{"video_url": image, "reference_video_durations": []any{16}},
	} {
		fields["prompt"] = "city"
		_, err := p.Engine.Call(t.Context(), "buildSubmitRequest", map[string]any{"model": "wan-3.0-特惠", "requestBody": fields})
		require.Error(t, err)
	}
}

func TestOrbisVideoLifecycle(t *testing.T) {
	ctx := t.Context()
	p := loadBuiltinPluginForStageTest(t, "orbis-video")
	driver := map[string]any{
		"model": "wan-3.0-特惠", "baseUrl": "https://orbis.test", "apiKey": "fixture", "taskId": "up_42",
		"requestBody": map[string]any{"prompt": "city", "duration": 10},
	}
	for hook, method := range map[string]string{"buildSubmitRequest": "POST", "buildQueryRequest": "GET"} {
		desc, err := p.CallRequestDescriptor(ctx, hook, driver)
		require.NoError(t, err)
		require.Equal(t, method, desc.Method)
		url := "https://orbis.test/v1/tasks"
		if method == "GET" {
			url += "/up_42"
		}
		require.Equal(t, url, desc.URL)
		require.Equal(t, "Bearer fixture", desc.Headers["Authorization"])
	}
	for _, id := range []any{"", 12, "../other", "a?b", strings.Repeat("x", 161)} {
		_, err := p.Engine.Call(ctx, "buildQueryRequest", map[string]any{"taskId": id})
		require.Error(t, err)
	}
	for _, invalid := range []map[string]any{{}, {"id": "../other"}, {"id": "up_42", "task_id": "other"}, {"id": "up_42", "model": "magi-2"}} {
		_, err := p.CallParseSubmitResponse(ctx, driver, pluginkit.SubmitResponse{StatusCode: 200, Body: invalid})
		require.Error(t, err)
	}
	for _, status := range []string{"queued", "in_progress", "failed", "completed"} {
		parsed, err := p.CallParseSubmitResponse(ctx, driver, pluginkit.SubmitResponse{StatusCode: 200, Body: map[string]any{
			"task_id": "up_42", "model": "wan-3.0", "status": status, "metadata": map[string]any{"url": "https://cdn.example.com/movie.mp4"},
		}})
		require.NoError(t, err)
		require.Equal(t, "up_42", parsed.TaskID)
		if status == "failed" || status == "completed" {
			require.NotNil(t, parsed.Immediate)
			require.Equal(t, map[string]string{"failed": "FAILURE", "completed": "SUCCESS"}[status], parsed.Immediate.Status)
		} else {
			require.Nil(t, parsed.Immediate)
			require.NotContains(t, parsed.TaskData, "metadata")
		}
	}
	for _, tc := range []struct {
		code int
		body map[string]any
		want string
	}{
		{200, map[string]any{"id": "up_42", "status": "queued"}, "QUEUED"},
		{200, map[string]any{"task_id": "up_42", "status": "in_progress", "progress": 32}, "IN_PROGRESS"},
		{200, map[string]any{"id": "up_42", "status": "something_else"}, "UNKNOWN"},
		{200, map[string]any{"id": "other", "status": "failed"}, "UNKNOWN"},
		{200, map[string]any{"id": "up_42", "task_id": "other", "status": "failed"}, "UNKNOWN"},
		{200, map[string]any{"id": "up_42", "model": "happywan", "status": "failed"}, "UNKNOWN"},
		{503, map[string]any{"id": "up_42", "status": "failed"}, "UNKNOWN"},
		{200, map[string]any{"id": "up_42", "status": "failed", "error": "up_42 https://private.example.com"}, "FAILURE"},
		{200, map[string]any{"id": "up_42", "status": "completed", "url": "https://cdn.example.com/movie.mp4"}, "FAILURE"},
		{200, map[string]any{"id": "up_42", "status": "completed", "metadata": map[string]any{"url": "http://example.com/movie"}}, "FAILURE"},
	} {
		result, err := p.CallParseTaskResult(ctx, driver, tc.body, map[string]any{"status": tc.code})
		require.NoError(t, err)
		require.Equal(t, tc.want, result.Status)
		require.Empty(t, result.URL)
		require.NotContains(t, result.Reason, "up_42")
		require.NotContains(t, result.Reason, "http")
	}
}

func TestOrbisVideoGatewayContent(t *testing.T) {
	p := loadBuiltinPluginForStageTest(t, "orbis-video")
	a := jspluginadaptor.New(p)
	a.Init(&relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{
		ChannelType: constant.ChannelTypeTaskPlugin, ChannelBaseUrl: p.Meta.BaseURL, ApiKey: "fixture",
	}})
	task := &model.Task{
		TaskID: "public_99", Status: model.TaskStatusInProgress,
		Properties:  model.Properties{OriginModelName: "wan-3.0-特惠", UpstreamModelName: "wan-3.0"},
		PrivateData: model.TaskPrivateData{UpstreamTaskID: "up_42"},
	}
	data := []byte(`{"id":"up_42","status":"completed","model":"wan-3.0","metadata":{"url":"https://cdn.example.com/movie.mp4"},"extra":{"url":"https://cdn.example.com/private"},"seconds":600}`)
	result, err := a.ParseTaskResult(task, &http.Response{StatusCode: 200}, data)
	require.NoError(t, err)
	require.Equal(t, "SUCCESS", result.Status)
	require.Equal(t, "https://cdn.example.com/movie.mp4", result.Url)
	require.Empty(t, result.UsageFacts)
	task.Data = data
	artifacts, err := a.ListArtifacts(task)
	require.NoError(t, err)
	require.Empty(t, artifacts)
	task.Status = model.TaskStatusSuccess
	artifacts, err = a.ListArtifacts(task)
	require.NoError(t, err)
	require.Len(t, artifacts, 1)
	require.Equal(t, "video", artifacts[0].Key)
	for _, method := range []string{"GET", "HEAD"} {
		content, err := a.BuildContentRequest(t.Context(), task, "video", relaychannel.TaskArtifactClientRequest{Method: method})
		require.NoError(t, err)
		require.Equal(t, result.Url, content.URL)
		require.Equal(t, method, content.Method)
		require.True(t, content.Credentialless)
		require.Empty(t, content.Headers)
	}
	for _, status := range []model.TaskStatus{model.TaskStatusSuccess, model.TaskStatusFailure} {
		task.Status = status
		task.FailReason = "up_42 https://cdn.example.com/internal"
		raw, err := a.ConvertToOpenAIVideo(task)
		require.NoError(t, err)
		var response map[string]any
		require.NoError(t, common.Unmarshal(raw, &response))
		require.Equal(t, "public_99", response["id"])
		require.Equal(t, "wan-3.0-特惠", response["model"])
		require.NotContains(t, string(raw), "up_42")
		require.NotContains(t, string(raw), "https://cdn.example.com")
		require.NotContains(t, response, "metadata")
	}
	_, err = a.BuildContentRequest(t.Context(), task, "video", relaychannel.TaskArtifactClientRequest{Method: "GET"})
	require.Error(t, err)
}
