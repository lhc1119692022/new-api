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

func TestRelayVideoPluginsContracts(t *testing.T) {
	t.Run("relay-808 routes happywan short clips and preserves integer seconds", func(t *testing.T) {
		plugin, found := jsplugin.DefaultRegistry.Generation().Get("relay-808")
		require.True(t, found)

		shortDescRaw, err := plugin.Engine.Call(t.Context(), "buildSubmitRequest", map[string]any{
			"baseUrl":       "https://va.808relay.com",
			"apiKey":        "sk-808",
			"model":         "happywan-视参免费",
			"upstreamModel": "happywan",
			"requestBody": map[string]any{
				"model":      "happywan-视参免费",
				"prompt":     "ocean sunrise",
				"duration":   3,
				"resolution": "720p",
			},
		})
		require.NoError(t, err)
		shortDesc := shortDescRaw.(map[string]any)
		assert.Equal(t, "https://va.808relay.com/v1/video/generations", shortDesc["url"])
		shortBody := shortDesc["body"].(map[string]any)
		assert.EqualValues(t, 3, shortBody["seconds"])
		assert.NotContains(t, shortBody, "duration")
		assert.NotContains(t, shortBody, "references")

		longDescRaw, err := plugin.Engine.Call(t.Context(), "buildSubmitRequest", map[string]any{
			"baseUrl":       "https://va.808relay.com",
			"apiKey":        "sk-808",
			"model":         "happywan-视参免费",
			"upstreamModel": "happywan",
			"requestBody": map[string]any{
				"model":            "happywan-视参免费",
				"prompt":           "city dusk",
				"duration":         5,
				"resolution":       "1080p",
				"reference_images": []any{"https://cdn.example.com/a.png"},
			},
		})
		require.NoError(t, err)
		longDesc := longDescRaw.(map[string]any)
		assert.Equal(t, "https://va.808relay.com/v1/videos", longDesc["url"])
		longBody := longDesc["body"].(map[string]any)
		assert.EqualValues(t, 5, longBody["seconds"])
		assert.Equal(t, []any{"https://cdn.example.com/a.png"}, longBody["image_urls"])

		smartUsageRaw, err := plugin.Engine.Call(t.Context(), "extractUsage", map[string]any{
			"model":         "wan-3.0",
			"upstreamModel": "wan3.0-官key",
			"requestBody": map[string]any{
				"model":            "wan-3.0",
				"prompt":           "auto length",
				"duration":         -1,
				"resolution":       "720p",
				"reference_videos": []any{"https://cdn.example.com/ref.mp4"},
			},
		})
		require.NoError(t, err)
		smartUsage := smartUsageRaw.(map[string]any)
		assert.EqualValues(t, 30, smartUsage["seconds"])
		assert.EqualValues(t, 15, smartUsage["input_video_seconds"])
	})

	t.Run("relay-808 rejects nested request wrapper and novideo violations", func(t *testing.T) {
		plugin, found := jsplugin.DefaultRegistry.Generation().Get("relay-808")
		require.True(t, found)

		_, err := plugin.Engine.CallPath(t.Context(), "protocols", []string{"openai_video", "decodeRequest"}, map[string]any{
			"model": "wan-3.0",
			"body": map[string]any{
				"kind": "json",
				"value": map[string]any{
					"model": "wan-3.0",
					"request": map[string]any{
						"prompt":   "nested",
						"duration": 5,
					},
				},
			},
		})
		require.ErrorContains(t, err, "do not nest parameters inside a request object")

		_, err = plugin.Engine.CallPath(t.Context(), "protocols", []string{"openai_video", "decodeRequest"}, map[string]any{
			"model": "kling-4.5-draft-受限",
			"body": map[string]any{
				"kind": "json",
				"value": map[string]any{
					"model":            "kling-4.5-draft-受限",
					"prompt":           "test",
					"duration":         5,
					"resolution":       "480p",
					"reference_videos": []any{"https://cdn.example.com/ref.mp4"},
				},
			},
		})
		require.ErrorContains(t, err, "reference_videos is not supported")
	})

	t.Run("renamed Seedance models share one route and retain their usage unit", func(t *testing.T) {
		generation := jsplugin.DefaultRegistry.Generation()
		plugin, found := generation.Get("relay-kazang")
		require.True(t, found)
		for _, tc := range []struct {
			old, name, unit string
			quantity        int
		}{
			{"seedance-2-5-face-视参免费-受限", "seedance-2-5-视参免费-受限", "seconds", 6},
			{"seedance-2-5-face-按条-视参免费-受限", "seedance-2-5-按条-视参免费-受限", "calls", 1},
			{"seedance-2-0-face-按条-视参免费", "seedance-2-0-按条-视参免费", "calls", 1},
			{"seedance-2-0-fast-face-按条-受限", "seedance-2-0-fast-按条-受限", "calls", 1},
		} {
			t.Run(tc.name, func(t *testing.T) {
				assert.NotContains(t, plugin.Meta.Models, tc.old)
				served, declared, ok := model.ResolveTaskPluginModel(generation, tc.old, plugin.Meta.Models)
				require.True(t, ok)
				assert.Equal(t, tc.name, served)
				assert.Equal(t, tc.name, declared)
				for _, id := range []string{tc.old, tc.name} {
					limit := (&model.Token{ModelLimits: id}).GetModelLimitsMap()
					assert.Equal(t, map[string]bool{tc.name: true, tc.old: true}, limit)
				}
				require.NotEmpty(t, generation.LookupEndpointCandidates(http.MethodPost, "/v1/videos", served))
				schema, _ := plugin.Meta.UsageForModel(served)
				assert.Contains(t, schema, tc.unit)
				for _, name := range []string{tc.name, tc.old} {
					facts, err := plugin.Engine.Call(t.Context(), "extractUsage", map[string]any{
						"model": name, "upstreamModel": "vendor-route",
						"requestBody": map[string]any{"prompt": "ocean", "duration": 6, "resolution": "720p"},
					})
					require.NoError(t, err)
					usage := facts.(map[string]any)
					assert.Len(t, usage, 2)
					assert.EqualValues(t, tc.quantity, usage[tc.unit])
					assert.Equal(t, "720p", usage["resolution"])
				}
			})
		}
	})

	t.Run("relay-kazang emits video.v1 media_inputs and exact billing facts", func(t *testing.T) {
		plugin, found := jsplugin.DefaultRegistry.Generation().Get("relay-kazang")
		require.True(t, found)

		descRaw, err := plugin.Engine.Call(t.Context(), "buildSubmitRequest", map[string]any{
			"baseUrl":       "https://newapi.prompt-hubs.com",
			"apiKey":        "sk-kz",
			"model":         "magi-2-视参免费-受限",
			"upstreamModel": "MAGI2-1080-官方",
			"requestBody": map[string]any{
				"model":            "magi-2-视参免费-受限",
				"prompt":           "mountain fog",
				"duration":         6,
				"resolution":       "1080p",
				"generate_audio":   true,
				"reference_images": []any{"https://cdn.example.com/img.png"},
				"reference_videos": []any{"https://cdn.example.com/vid.mp4"},
				"reference_audios": []any{"https://cdn.example.com/aud.mp3"},
			},
		})
		require.NoError(t, err)
		desc := descRaw.(map[string]any)
		assert.Equal(t, "https://newapi.prompt-hubs.com/v1/videos", desc["url"])
		body := desc["body"].(map[string]any)
		assert.Equal(t, "video.v1", body["version"])
		assert.EqualValues(t, 6, body["duration_seconds"])
		assert.Equal(t, true, body["audio"])
		assert.NotContains(t, body, "generate_audio")
		assert.NotContains(t, body, "seconds")
		assert.NotContains(t, body, "duration")
		mediaInputs := body["media_inputs"].([]any)
		require.Len(t, mediaInputs, 3)

		h3UsageRaw, err := plugin.Engine.Call(t.Context(), "extractUsage", map[string]any{
			"model":         "MiniMax-H3",
			"upstreamModel": "minimax_h3",
			"requestBody": map[string]any{
				"model":      "MiniMax-H3",
				"prompt":     "city",
				"duration":   5,
				"resolution": "2k",
				"reference_images": []any{
					"https://cdn.example.com/1.png",
					"https://cdn.example.com/2.png",
					"https://cdn.example.com/3.png",
					"https://cdn.example.com/4.png",
					"https://cdn.example.com/5.png",
					"https://cdn.example.com/6.png",
				},
				"reference_videos":          []any{"https://cdn.example.com/v.mp4"},
				"reference_video_durations": []any{4.2},
			},
		})
		require.NoError(t, err)
		h3Usage := h3UsageRaw.(map[string]any)
		assert.EqualValues(t, 5, h3Usage["seconds"])
		assert.Equal(t, "2k", h3Usage["resolution"])
		assert.EqualValues(t, 5, h3Usage["input_video_seconds"])
		assert.EqualValues(t, 1, h3Usage["extra_reference_images"])

		callTierRaw, err := plugin.Engine.Call(t.Context(), "extractUsage", map[string]any{
			"model":         "MiniMax-H3-按条-视参免费",
			"upstreamModel": "minimax-h3-30s",
			"requestBody": map[string]any{
				"model":      "MiniMax-H3-按条-视参免费",
				"prompt":     "long story",
				"duration":   25,
				"resolution": "768p",
			},
		})
		require.NoError(t, err)
		callTier := callTierRaw.(map[string]any)
		assert.EqualValues(t, 1, callTier["calls"])
		assert.Equal(t, "long", callTier["duration_tier"])
	})

	t.Run("relay-chipan resolves model by resolution, strips seconds, rejects data URI, and uses credentialless metadata.url", func(t *testing.T) {
		plugin, found := jsplugin.DefaultRegistry.Generation().Get("relay-chipan")
		require.True(t, found)

		_, err := plugin.Engine.CallPath(t.Context(), "protocols", []string{"openai_video", "decodeRequest"}, map[string]any{
			"model": "wan-3.0",
			"body": map[string]any{
				"kind": "json",
				"value": map[string]any{
					"model":            "wan-3.0",
					"prompt":           "bad ref",
					"duration":         5,
					"resolution":       "720p",
					"reference_videos": []any{"data:video/mp4;base64,AAAA"},
				},
			},
		})
		require.ErrorContains(t, err, "public http(s) URLs")

		descRaw, err := plugin.Engine.Call(t.Context(), "buildSubmitRequest", map[string]any{
			"baseUrl":       "https://ai666.live",
			"apiKey":        "sk-cp",
			"model":         "wan-3.0",
			"upstreamModel": "wan-3.0",
			"requestBody": map[string]any{
				"model":          "wan-3.0",
				"prompt":         "sunset lake",
				"seconds":        "8",
				"resolution":     "1080p",
				"generate_audio": true,
			},
		})
		require.NoError(t, err)
		desc := descRaw.(map[string]any)
		assert.Equal(t, "https://ai666.live/v1/video/generations", desc["url"])
		body := desc["body"].(map[string]any)
		assert.Equal(t, "wan-3.0-1080p-官", body["model"])
		assert.EqualValues(t, 8, body["duration"])
		assert.NotContains(t, body, "seconds")
		assert.Equal(t, true, body["generateAudio"])

		adaptor := jspluginadaptor.New(plugin)
		adaptor.Init(&relaycommon.RelayInfo{
			ChannelMeta: &relaycommon.ChannelMeta{
				ChannelType:    constant.ChannelTypeTaskPlugin,
				ChannelBaseUrl: "https://ai666.live",
				ApiKey:         "sk-cp",
			},
		})
		task := &model.Task{
			TaskID:      "task_cp_pub",
			Status:      model.TaskStatusSuccess,
			Progress:    "100%",
			Properties:  model.Properties{OriginModelName: "wan-3.0", UpstreamModelName: "wan-3.0"},
			PrivateData: model.TaskPrivateData{UpstreamTaskID: "up_cp_1"},
			Data:        []byte(`{"id":"up_cp_1","status":"completed","progress":100,"duration":8,"resolution":"1080p","metadata":{"url":"https://asset.ai666.live/videos/result.mp4"}}`),
		}
		renderedBytes, err := adaptor.ConvertToOpenAIVideo(task)
		require.NoError(t, err)
		var rendered map[string]any
		require.NoError(t, common.Unmarshal(renderedBytes, &rendered))
		assert.NotContains(t, rendered, "metadata")

		contentReq, err := adaptor.BuildContentRequest(t.Context(), task, "video", relaychannel.TaskArtifactClientRequest{Method: http.MethodGet})
		require.NoError(t, err)
		assert.Equal(t, "https://asset.ai666.live/videos/result.mp4", contentReq.URL)
		assert.True(t, contentReq.Credentialless)
		assert.Empty(t, contentReq.Headers)
	})
}
