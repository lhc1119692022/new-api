package plugins

import (
	"net/http"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	relaychannel "github.com/QuantumNous/new-api/relay/channel"
	jspluginadaptor "github.com/QuantumNous/new-api/relay/channel/task/jsplugin"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestOpenAIVideoPluginPassthroughAndCompletion(t *testing.T) {
	plugin, found := jsplugin.DefaultRegistry.Generation().Get("openai-video")
	require.True(t, found)

	t.Run("decodeRequest preserves custom video fields and smart duration", func(t *testing.T) {
		value, err := plugin.Engine.CallPath(t.Context(), "protocols", []string{"openai_video", "decodeRequest"}, map[string]any{
			"model": "seedance-2.5-按秒",
			"body": map[string]any{
				"kind": "json",
				"value": map[string]any{
					"model":   "seedance-2.5-按秒",
					"prompt":  "a neon city flythrough",
					"seconds": -1,
					"metadata": map[string]any{
						"resolution":     "1080p",
						"ratio":          "16:9",
						"generate_audio": true,
					},
				},
			},
		})
		require.NoError(t, err)
		decoded, ok := value.(map[string]any)
		require.True(t, ok)
		assert.Equal(t, "seedance-2.5-按秒", decoded["model"])
		assert.Equal(t, "text_to_video", decoded["action"])
		reqBody, ok := decoded["requestBody"].(map[string]any)
		require.True(t, ok)
		assert.EqualValues(t, -1, reqBody["seconds"])
		metadata, ok := reqBody["metadata"].(map[string]any)
		require.True(t, ok)
		assert.Equal(t, "1080p", metadata["resolution"])
	})

	for _, tc := range []struct {
		name   string
		prompt string
		audio  any
		action string
	}{
		{"audio enabled", "ocean waves", true, "text_to_video"},
		{"audio disabled", "ocean waves", false, "text_to_video"},
		{"audio switch alone requires a prompt", "", true, ""},
		{"audio URL is reference media", "", "https://example.com/waves.mp3", "image_to_video"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rawDesc, err := plugin.Engine.Call(t.Context(), "buildSubmitRequest", map[string]any{
				"baseUrl":     "https://example.com",
				"model":       "openai-video",
				"requestBody": map[string]any{"prompt": tc.prompt, "audio": tc.audio},
			})
			if tc.action == "" {
				require.ErrorContains(t, err, "field prompt or reference media is required")
				return
			}
			require.NoError(t, err)
			desc, ok := rawDesc.(map[string]any)
			require.True(t, ok)
			assert.Equal(t, tc.action, desc["action"])
			body, ok := desc["body"].(map[string]any)
			require.True(t, ok)
			assert.Equal(t, tc.audio, body["audio"])
		})
	}

	t.Run("buildSubmitRequest allows empty prompt when Wan media is provided", func(t *testing.T) {
		rawDesc, err := plugin.Engine.Call(t.Context(), "buildSubmitRequest", map[string]any{
			"baseUrl":       "https://newapi.prompt-hubs.com",
			"apiKey":        "sk-test",
			"model":         "wan-3.0-按秒",
			"upstreamModel": "wan-3.0-线路十",
			"upstream":      map[string]any{"kind": "new_api"},
			"requestBody": map[string]any{
				"model":      "wan-3.0-按秒",
				"resolution": "1080P",
				"duration":   -1,
				"media":      []any{map[string]any{"type": "first_frame", "url": "https://example.com/frame.png"}},
			},
		})
		require.NoError(t, err)
		desc, ok := rawDesc.(map[string]any)
		require.True(t, ok)
		assert.Equal(t, "https://newapi.prompt-hubs.com/v1/videos", desc["url"])
		assert.Equal(t, "POST", desc["method"])
		assert.Equal(t, "image_to_video", desc["action"])
		bodyMap, ok := desc["body"].(map[string]any)
		require.True(t, ok)
		assert.Equal(t, "wan-3.0-线路十", bodyMap["model"])
		assert.Equal(t, "1080P", bodyMap["resolution"])
	})

	t.Run("ParseTaskResult extracts completion usage facts and strips upstream URLs on render", func(t *testing.T) {
		adaptor := jspluginadaptor.New(plugin)
		adaptor.Init(&relaycommon.RelayInfo{
			ChannelMeta: &relaycommon.ChannelMeta{
				ChannelType:    constant.ChannelTypeNewAPI,
				ChannelBaseUrl: "https://newapi.prompt-hubs.com",
				ApiKey:         "sk-upstream",
			},
		})
		task := &model.Task{
			TaskID:     "task_public_1",
			Status:     model.TaskStatusInProgress,
			Properties: model.Properties{OriginModelName: "seedance-2.5-按秒", UpstreamModelName: "S-2.5-全分辨率-线路八"},
			PrivateData: model.TaskPrivateData{
				UpstreamTaskID: "up_task_99",
			},
		}
		upstreamBody := []byte(`{
			"id": "up_task_99",
			"object": "video",
			"model": "S-2.5-全分辨率-线路八",
			"status": "completed",
			"progress": 100,
			"seconds": 8,
			"resolution": "1080P",
			"outputs": [{"type": "video", "content_url": "https://newapi.prompt-hubs.com/v1/videos/up_task_99/content?signature=abc"}]
		}`)
		result, err := adaptor.ParseTaskResult(task, &http.Response{StatusCode: http.StatusOK, Header: make(http.Header)}, upstreamBody)
		require.NoError(t, err)
		assert.Equal(t, "SUCCESS", result.Status)
		assert.Equal(t, "https://newapi.prompt-hubs.com/v1/videos/up_task_99/content?signature=abc", result.Url)
		assert.Equal(t, float64(8), result.UsageFacts["seconds"])
		assert.Equal(t, "1080p", result.UsageFacts["resolution"])

		task.Status = model.TaskStatusSuccess
		task.Progress = "100%"
		task.Data = upstreamBody
		renderedBytes, err := adaptor.ConvertToOpenAIVideo(task)
		require.NoError(t, err)
		var rendered map[string]any
		require.NoError(t, common.Unmarshal(renderedBytes, &rendered))
		assert.Equal(t, "task_public_1", rendered["id"])
		assert.Equal(t, "seedance-2.5-按秒", rendered["model"])
		assert.Equal(t, "completed", rendered["status"])
		assert.NotContains(t, rendered, "outputs")
		assert.NotContains(t, rendered, "url")
		assert.NotContains(t, rendered, "video_url")

		contentReq, err := adaptor.BuildContentRequest(t.Context(), task, "video", relaychannel.TaskArtifactClientRequest{Method: http.MethodGet})
		require.NoError(t, err)
		assert.Equal(t, "https://newapi.prompt-hubs.com/v1/videos/up_task_99/content", contentReq.URL)
		assert.Equal(t, "Bearer sk-upstream", contentReq.Headers["Authorization"])
	})

	t.Run("handles Taco multimodal reference fields and external metadata.url credentialless download", func(t *testing.T) {
		rawDesc, err := plugin.Engine.Call(t.Context(), "buildSubmitRequest", map[string]any{
			"baseUrl":       "https://taco-hk.com",
			"apiKey":        "sk-taco-test",
			"model":         "taco-2.0-per-second",
			"upstreamModel": "taco-2.0-per-second",
			"upstream":      map[string]any{"kind": "new_api"},
			"requestBody": map[string]any{
				"model":           "taco-2.0-per-second",
				"prompt":          "cinematic ocean shot",
				"duration":        30,
				"resolution":      "2K",
				"aspect_ratio":    "16:9",
				"generateAudio":   true,
				"first_frame_url": "https://cdn.example.com/first.jpg",
				"last_frame_url":  "https://cdn.example.com/last.jpg",
				"images":          []any{"https://cdn.example.com/ref1.jpg"},
				"videos":          []any{"https://cdn.example.com/ref1.mp4"},
				"audios":          []any{"https://cdn.example.com/ref1.mp3"},
			},
		})
		require.NoError(t, err)
		desc, ok := rawDesc.(map[string]any)
		require.True(t, ok)
		assert.Equal(t, "https://taco-hk.com/v1/videos", desc["url"])
		assert.Equal(t, "image_to_video", desc["action"])
		bodyMap, ok := desc["body"].(map[string]any)
		require.True(t, ok)
		assert.Equal(t, "taco-2.0-per-second", bodyMap["model"])
		assert.EqualValues(t, 30, bodyMap["duration"])
		assert.Equal(t, "2K", bodyMap["resolution"])
		assert.Equal(t, "16:9", bodyMap["aspect_ratio"])
		assert.Equal(t, true, bodyMap["generateAudio"])
		assert.Equal(t, "https://cdn.example.com/first.jpg", bodyMap["first_frame_url"])
		assert.Equal(t, "https://cdn.example.com/last.jpg", bodyMap["last_frame_url"])

		adaptor := jspluginadaptor.New(plugin)
		adaptor.Init(&relaycommon.RelayInfo{
			ChannelMeta: &relaycommon.ChannelMeta{
				ChannelType:    constant.ChannelTypeNewAPI,
				ChannelBaseUrl: "https://taco-hk.com",
				ApiKey:         "sk-taco-test",
			},
		})
		task := &model.Task{
			TaskID:     "task_taco_public_1",
			Status:     model.TaskStatusInProgress,
			Properties: model.Properties{OriginModelName: "taco-2.0-per-second", UpstreamModelName: "taco-2.0-per-second"},
			PrivateData: model.TaskPrivateData{
				UpstreamTaskID: "task_taco_up_1",
			},
		}
		upstreamBody := []byte(`{
			"id": "task_taco_up_1",
			"object": "video",
			"model": "taco-2.0",
			"status": "completed",
			"progress": 100,
			"duration": 30,
			"resolution": "2K",
			"metadata": {
				"url": "https://asset.ai666.live/videos/task_taco_up_1-result-1.mp4",
				"urls": ["https://asset.ai666.live/videos/task_taco_up_1-result-1.mp4"]
			}
		}`)
		result, err := adaptor.ParseTaskResult(task, &http.Response{StatusCode: http.StatusOK, Header: make(http.Header)}, upstreamBody)
		require.NoError(t, err)
		assert.Equal(t, "SUCCESS", result.Status)
		assert.Equal(t, "https://asset.ai666.live/videos/task_taco_up_1-result-1.mp4", result.Url)
		assert.Equal(t, float64(30), result.UsageFacts["seconds"])
		assert.Equal(t, "2k", result.UsageFacts["resolution"])

		task.Status = model.TaskStatusSuccess
		task.Progress = "100%"
		task.Data = upstreamBody
		renderedBytes, err := adaptor.ConvertToOpenAIVideo(task)
		require.NoError(t, err)
		var rendered map[string]any
		require.NoError(t, common.Unmarshal(renderedBytes, &rendered))
		assert.NotContains(t, rendered, "metadata")

		contentReq, err := adaptor.BuildContentRequest(t.Context(), task, "video", relaychannel.TaskArtifactClientRequest{Method: http.MethodHead})
		require.NoError(t, err)
		assert.Equal(t, "https://asset.ai666.live/videos/task_taco_up_1-result-1.mp4", contentReq.URL)
		assert.Equal(t, http.MethodHead, contentReq.Method)
		assert.Empty(t, contentReq.Headers)
		assert.True(t, contentReq.Credentialless)
	})
}
