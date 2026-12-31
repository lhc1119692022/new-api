package plugins

import (
	"testing"

	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func loadBuiltinPluginForStageTest(t *testing.T, key string) *jsplugin.LoadedPlugin {
	t.Helper()
	plugin, found := jsplugin.DefaultRegistry.Generation().Get(key)
	require.True(t, found, "missing builtin plugin %s", key)
	return plugin
}

func TestRelay808KivoVideoTools(t *testing.T) {
	plugin := loadBuiltinPluginForStageTest(t, "relay-808")
	meta := plugin.Meta
	assert.Equal(t, "1.11.1", meta.Version)
	assert.Empty(t, meta.AllowedHosts)
	assert.Contains(t, meta.Models, "erase-subtitles")
	assert.Contains(t, meta.Models, "video-upscale")
	assert.Contains(t, meta.Models, "video-edit")
	assert.Contains(t, meta.Models, "video-extend")
	assert.NotContains(t, meta.Models, "kivo-erase-subtitles")
	assert.NotContains(t, meta.Models, "kivo-video-upscale")
	assert.NotContains(t, meta.Models, "kivo-video-edit")
	assert.NotContains(t, meta.Models, "kivo-video-extend")
	assert.Len(t, meta.Routes, 4)

	resRaw, err := plugin.Engine.Call(t.Context(), "buildSubmitRequest", map[string]any{
		"baseUrl":       "https://va.808relay.com",
		"apiKey":        "test-key",
		"model":         "video-edit",
		"upstreamModel": "video-edit",
		"requestBody": map[string]any{
			"model":       "video-edit",
			"prompt":      "Make the sky warmer",
			"video_url":   "https://example.com/in.mp4",
			"resolution":  "720p",
			"duration":    8,
			"input_bytes": 100000000,
		},
	})
	require.NoError(t, err)
	res, ok := resRaw.(map[string]any)
	require.True(t, ok)
	assert.Equal(t, "https://va.808relay.com/v1/videos/edit", res["url"])
	body, ok := res["body"].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, "kivo-video-edit", body["model"])
	assert.Equal(t, "seedance-2.5-flash", body["engine"])
	assert.EqualValues(t, 603, body["max_price_cents"])
	assert.NotContains(t, body, "_duration_hint")
	assert.NotContains(t, body, "input_bytes")
	assert.NotContains(t, body, "upload_gb")

	eraseUsageRaw, err := plugin.Engine.Call(t.Context(), "extractUsage", map[string]any{
		"model":         "erase-subtitles",
		"upstreamModel": "erase-subtitles",
		"requestBody":   map[string]any{"model": "erase-subtitles", "video_url": "https://example.com/in.mp4", "input_video_seconds": 6.1, "input_bytes": 100000000},
	})
	require.NoError(t, err)
	eraseUsage, ok := eraseUsageRaw.(map[string]any)
	require.True(t, ok)
	assert.Equal(t, 0.1, eraseUsage["upload_gb"])
	assert.EqualValues(t, 7, eraseUsage["seconds"])

	upscaleUsageRaw, err := plugin.Engine.Call(t.Context(), "extractUsage", map[string]any{
		"model":         "video-upscale",
		"upstreamModel": "video-upscale",
		"requestBody": map[string]any{
			"model":               "video-upscale",
			"video_url":           "https://example.com/in.mp4",
			"resolution":          "2k",
			"mode":                "paz",
			"input_video_seconds": 2.1,
			"input_bytes":         123456789,
			"fps":                 0,
		},
	})
	require.NoError(t, err)
	upscaleUsage, ok := upscaleUsageRaw.(map[string]any)
	require.True(t, ok)
	assert.Equal(t, 0.123456789, upscaleUsage["upload_gb"])
	assert.EqualValues(t, 5, upscaleUsage["seconds"])
	assert.Equal(t, "2k", upscaleUsage["resolution"])
	assert.Equal(t, "paz", upscaleUsage["mode"])
	assert.Equal(t, "std", upscaleUsage["fps"])

	upscaleCinema60Raw, err := plugin.Engine.Call(t.Context(), "extractUsage", map[string]any{
		"model":         "video-upscale",
		"upstreamModel": "video-upscale",
		"requestBody": map[string]any{
			"model":               "video-upscale",
			"video_url":           "https://example.com/in.mp4",
			"resolution":          "1080p",
			"mode":                "cinema",
			"input_video_seconds": 8,
			"input_bytes":         123456789,
			"fps":                 60,
		},
	})
	require.NoError(t, err)
	upscaleCinema60, ok := upscaleCinema60Raw.(map[string]any)
	require.True(t, ok)
	assert.Equal(t, upscaleUsage["upload_gb"], upscaleCinema60["upload_gb"])
	assert.EqualValues(t, 8, upscaleCinema60["seconds"])
	assert.Equal(t, "1080p", upscaleCinema60["resolution"])
	assert.Equal(t, "cinema", upscaleCinema60["mode"])
	assert.Equal(t, "60fps", upscaleCinema60["fps"])

	editUsageRaw, err := plugin.Engine.Call(t.Context(), "extractUsage", map[string]any{
		"model":         "video-edit",
		"upstreamModel": "video-edit",
		"requestBody": map[string]any{
			"model":               "video-edit",
			"prompt":              "Warm tone",
			"input_video_seconds": 10,
			"input_bytes":         100000000,
			"video_url":           "https://example.com/in.mp4",
			"resolution":          "480p",
		},
	})
	require.NoError(t, err)
	editUsage, ok := editUsageRaw.(map[string]any)
	require.True(t, ok)
	assert.Equal(t, 0.1, editUsage["upload_gb"])
	assert.EqualValues(t, 10, editUsage["seconds"])
	assert.Equal(t, "480p", editUsage["resolution"])
	assert.Equal(t, "seedance-2.5-flash", editUsage["engine"])

	extendUsageRaw, err := plugin.Engine.Call(t.Context(), "extractUsage", map[string]any{
		"model":         "video-extend",
		"upstreamModel": "video-extend",
		"requestBody": map[string]any{
			"model":               "video-extend",
			"prompt":              "Continue",
			"input_video_seconds": 10,
			"input_bytes":         100000000,
			"video_url":           "https://example.com/in.mp4",
			"resolution":          "720p",
			"seconds":             4,
		},
	})
	require.NoError(t, err)
	extendUsage, ok := extendUsageRaw.(map[string]any)
	require.True(t, ok)
	assert.Equal(t, 0.1, extendUsage["upload_gb"])
	assert.EqualValues(t, 4, extendUsage["seconds"])
	assert.Equal(t, "720p", extendUsage["resolution"])
	assert.Equal(t, "seedance-2.5-flash", extendUsage["engine"])
	assert.EqualValues(t, 10, extendUsage["input_video_seconds"])

	for _, name := range []string{"erase-subtitles", "video-upscale", "video-edit", "video-extend"} {
		ctx := map[string]any{"model": name, "upstreamModel": "kivo-" + name}
		reply := map[string]any{"status": "completed", "seconds": 31, "resolution": "4k", "usage": map[string]any{"input_video_seconds": 3}}
		settled, err := plugin.Engine.Call(t.Context(), "extractUsageOnComplete", ctx,
			map[string]any{"status": "SUCCESS", "plugin_state": map[string]any{"measured_seconds": 5.056}}, reply)
		require.NoError(t, err)
		assert.Nil(t, settled, name)
		result, err := plugin.Engine.Call(t.Context(), "parseTaskResult", ctx, reply)
		require.NoError(t, err)
		assert.NotContains(t, result, "state")
	}
	for _, size := range []any{nil, -1, 0, 0.5, "1000", 1e17} {
		_, err := plugin.Engine.Call(t.Context(), "extractUsage", map[string]any{
			"model": "erase-subtitles", "requestBody": map[string]any{"video_url": "https://example.com/in.mp4", "input_video_seconds": 1, "input_bytes": size},
		})
		require.ErrorContains(t, err, "upload size")
	}
	for _, hint := range []any{0, -1, 3601, "bad"} {
		_, err := plugin.Engine.Call(t.Context(), "extractUsage", map[string]any{
			"model": "video-upscale", "requestBody": map[string]any{"video_url": "https://example.com/in.mp4", "input_video_seconds": hint},
		})
		require.ErrorContains(t, err, "input_video_seconds")
	}
}

func TestRelayKazangVideoTools(t *testing.T) {
	plugin := loadBuiltinPluginForStageTest(t, "relay-kazang")
	meta := plugin.Meta
	assert.Equal(t, "1.6.0", meta.Version)
	assert.Contains(t, meta.Models, "relayvsr-upscale")
	for _, tc := range []struct{ name, upstream string }{{"seedance-2-6", "S-2.6-官转"}, {"seedance-2-6-flash", "S-2.6-flash-官转"}} {
		input := map[string]any{"duration": 5, "resolution": "720p", "reference_videos": relayMediaURLs(2), "reference_video_durations": []any{1.5, 1.5}}
		body, facts := relayVideoRequest(t, "relay-kazang", tc.name, tc.upstream, input)
		assert.Contains(t, body, "referenceVideoDurations")
		assert.EqualValues(t, 3, facts["input_video_seconds"])
		assert.Equal(t, "video", facts["has_reference_video"])
		input["resolution"] = "1080p"
		_, facts = relayVideoRequest(t, "relay-kazang", tc.name, tc.upstream, input)
		assert.EqualValues(t, 0, facts["input_video_seconds"])
		assert.Equal(t, "video", facts["has_reference_video"])
		_, facts = relayVideoRequest(t, "relay-kazang", tc.name, tc.upstream, map[string]any{"prompt": "daybreak"})
		assert.EqualValues(t, 0, facts["input_video_seconds"])
		input["resolution"] = "720p"
		delete(input, "reference_video_durations")
		_, facts = relayVideoRequest(t, "relay-kazang", tc.name, tc.upstream, input)
		assert.NotContains(t, facts, "input_video_seconds")
	}
	assert.Contains(t, meta.Models, "MiniMax-H3-upscale")
	assert.Contains(t, meta.Models, "MiniMax-H3-motion")

	upscaleRaw, err := plugin.Engine.Call(t.Context(), "buildSubmitRequest", map[string]any{
		"baseUrl":       "https://newapi.prompt-hubs.com",
		"apiKey":        "test-key",
		"model":         "MiniMax-H3-upscale",
		"upstreamModel": "视频超分",
		"requestBody": map[string]any{
			"model":      "MiniMax-H3-upscale",
			"video_url":  "https://example.com/in.mp4",
			"resolution": "720p",
		},
	})
	require.NoError(t, err)
	upscale, ok := upscaleRaw.(map[string]any)
	require.True(t, ok)
	body, ok := upscale["body"].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, "视频超分", body["model"])
	assert.NotContains(t, body, "duration_seconds")
}

func TestKazangLowResolutionBilling(t *testing.T) {
	plugin := loadBuiltinPluginForStageTest(t, "relay-kazang")
	const flash = "seedance-2-6-flash"
	const target = "S-2.6-flash-官转"
	input := map[string]any{"reference_videos": relayMediaURLs(2), "resolution": "480p", "reference_video_durations": []any{1.5, 1.6}}
	body, facts := relayVideoRequest(t, "relay-kazang", flash, target, input)
	assert.Equal(t, "480p", body["resolution"])
	assert.EqualValues(t, 5, facts["seconds"])
	assert.EqualValues(t, 4, facts["input_video_seconds"])
	delete(input, "reference_video_durations")
	_, facts = relayVideoRequest(t, "relay-kazang", flash, target, input)
	assert.NotContains(t, facts, "input_video_seconds")
	_, err := plugin.Engine.Call(t.Context(), "extractUsage", map[string]any{"model": "seedance-2-6", "upstreamModel": "S-2.6-官转", "requestBody": input})
	require.ErrorContains(t, err, "resolution")
	for _, res := range []string{"480p", "1080p"} {
		result, err := plugin.Engine.Call(t.Context(), "extractUsageOnComplete", map[string]any{"model": flash}, nil, map[string]any{"resolution": res, "usage": map[string]any{"input_video_seconds": 3}})
		require.NoError(t, err)
		if res == "480p" {
			assert.EqualValues(t, 3, result.(map[string]any)["input_video_seconds"])
		} else {
			assert.NotContains(t, result, "input_video_seconds")
		}
	}
	const upscale = "relayvsr-upscale"
	body, facts = relayVideoRequest(t, "relay-kazang", upscale, "relayvsr-高质量超分", map[string]any{"resolution": "720p", "duration_seconds": 1, "video_url": "https://cdn.example.com/source.mp4"})
	assert.Equal(t, "720p", body["resolution"])
	assert.EqualValues(t, 1, body["duration_seconds"])
	assert.EqualValues(t, 3, facts["seconds"])
	result, err := plugin.Engine.Call(t.Context(), "extractUsageOnComplete", map[string]any{"model": upscale}, nil, map[string]any{"resolution": "720p", "duration_seconds": 3.1})
	require.NoError(t, err)
	assert.EqualValues(t, 4, result.(map[string]any)["seconds"])
}

func TestRelayChipanAudioDubbing(t *testing.T) {
	plugin := loadBuiltinPluginForStageTest(t, "relay-chipan")
	meta := plugin.Meta
	assert.Equal(t, "1.3.1", meta.Version)
	assert.Contains(t, meta.Models, "seed-audio-1-5-video")
	assert.Contains(t, meta.Models, "wan-3.0-受限")
	original, _ := meta.UsageForModel("wan-3.0")
	limited, _ := meta.UsageForModel("wan-3.0-受限")
	assert.Equal(t, original, limited)

	reqRaw, err := plugin.Engine.Call(t.Context(), "buildSubmitRequest", map[string]any{
		"baseUrl":       "https://ai666.live",
		"apiKey":        "test-key",
		"model":         "seed-audio-1-5-video",
		"upstreamModel": "doubao-seed-audio-1-5",
		"requestBody": map[string]any{
			"model":  "seed-audio-1-5-video",
			"prompt": "欢迎来到声音创作的世界",
			"video":  "https://example.com/in.mp4",
		},
	})
	require.NoError(t, err)
	req, ok := reqRaw.(map[string]any)
	require.True(t, ok)
	assert.Equal(t, "https://ai666.live/v1/audio/generations", req["url"])
}

func TestRelayKazangAudioHybrid(t *testing.T) {
	plugin := loadBuiltinPluginForStageTest(t, "relay-kazang-audio")
	meta := plugin.Meta
	assert.Equal(t, "1.1.0", meta.Version)
	assert.Equal(t, []string{"seed-audio-1-5", "seed-tts-3-0"}, meta.Models)
	assert.Len(t, meta.Relay, 3)

	ttsReqRaw, err := plugin.Engine.Call(t.Context(), "buildSubmitRequest", map[string]any{
		"baseUrl":       "https://newapi.prompt-hubs.com",
		"apiKey":        "test-key",
		"model":         "seed-tts-3-0",
		"upstreamModel": "seed-tts-3.0",
		"requestBody": map[string]any{
			"model":    "seed-tts-3-0",
			"prompt":   "你好世界",
			"voice_id": "123456",
		},
	})
	require.NoError(t, err)
	ttsReq, ok := ttsReqRaw.(map[string]any)
	require.True(t, ok)
	assert.Equal(t, "https://newapi.prompt-hubs.com/v1/audio/generations", ttsReq["url"])
}

func TestMOSSProviderPlugin(t *testing.T) {
	plugin := loadBuiltinPluginForStageTest(t, "moss")
	meta := plugin.Meta
	assert.Equal(t, "1.0.0", meta.Version)
	assert.False(t, meta.HasTaskPart())
	assert.True(t, meta.HasProviderPart())
	assert.Equal(t, []string{"moss-tts-2.0-flash-preview", "moss-image-sft-1.0"}, meta.Models)
	assert.Len(t, meta.Relay, 2)
}
