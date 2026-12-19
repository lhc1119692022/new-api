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
	assert.Equal(t, "1.5.0", meta.Version)
	assert.Contains(t, meta.AllowedHosts, "img3.skylee9.cloudns.ch")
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
			"model":      "video-edit",
			"prompt":     "Make the sky warmer",
			"video_url":  "https://example.com/in.mp4",
			"resolution": "720p",
			"duration":   8,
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

	eraseUsageRaw, err := plugin.Engine.Call(t.Context(), "extractUsage", map[string]any{
		"model":         "erase-subtitles",
		"upstreamModel": "erase-subtitles",
		"requestBody":   map[string]any{"model": "erase-subtitles", "video_url": "https://example.com/in.mp4"},
	})
	require.NoError(t, err)
	eraseUsage, ok := eraseUsageRaw.(map[string]any)
	require.True(t, ok)
	assert.Len(t, eraseUsage, 1)
	assert.EqualValues(t, 60, eraseUsage["seconds"])

	upscaleUsageRaw, err := plugin.Engine.Call(t.Context(), "extractUsage", map[string]any{
		"model":         "video-upscale",
		"upstreamModel": "video-upscale",
		"requestBody": map[string]any{
			"model":      "video-upscale",
			"video_url":  "https://example.com/in.mp4",
			"resolution": "2k",
			"mode":       "paz",
			"fps":        0,
		},
	})
	require.NoError(t, err)
	upscaleUsage, ok := upscaleUsageRaw.(map[string]any)
	require.True(t, ok)
	assert.Len(t, upscaleUsage, 4)
	assert.EqualValues(t, 30, upscaleUsage["seconds"])
	assert.Equal(t, "2k", upscaleUsage["resolution"])
	assert.Equal(t, "paz", upscaleUsage["mode"])
	assert.Equal(t, "std", upscaleUsage["fps"])

	upscaleCinema60Raw, err := plugin.Engine.Call(t.Context(), "extractUsage", map[string]any{
		"model":         "video-upscale",
		"upstreamModel": "video-upscale",
		"requestBody": map[string]any{
			"model":      "video-upscale",
			"video_url":  "https://example.com/in.mp4",
			"resolution": "1080p",
			"mode":       "cinema",
			"fps":        60,
		},
	})
	require.NoError(t, err)
	upscaleCinema60, ok := upscaleCinema60Raw.(map[string]any)
	require.True(t, ok)
	assert.Len(t, upscaleCinema60, 4)
	assert.EqualValues(t, 30, upscaleCinema60["seconds"])
	assert.Equal(t, "1080p", upscaleCinema60["resolution"])
	assert.Equal(t, "cinema", upscaleCinema60["mode"])
	assert.Equal(t, "60fps", upscaleCinema60["fps"])

	editUsageRaw, err := plugin.Engine.Call(t.Context(), "extractUsage", map[string]any{
		"model":         "video-edit",
		"upstreamModel": "video-edit",
		"requestBody": map[string]any{
			"model":      "video-edit",
			"prompt":     "Warm tone",
			"video_url":  "https://example.com/in.mp4",
			"resolution": "480p",
		},
	})
	require.NoError(t, err)
	editUsage, ok := editUsageRaw.(map[string]any)
	require.True(t, ok)
	assert.Len(t, editUsage, 3)
	assert.EqualValues(t, 10, editUsage["seconds"])
	assert.Equal(t, "480p", editUsage["resolution"])
	assert.Equal(t, "seedance-2.5-flash", editUsage["engine"])

	extendUsageRaw, err := plugin.Engine.Call(t.Context(), "extractUsage", map[string]any{
		"model":         "video-extend",
		"upstreamModel": "video-extend",
		"requestBody": map[string]any{
			"model":      "video-extend",
			"prompt":     "Continue",
			"video_url":  "https://example.com/in.mp4",
			"resolution": "720p",
			"seconds":    4,
		},
	})
	require.NoError(t, err)
	extendUsage, ok := extendUsageRaw.(map[string]any)
	require.True(t, ok)
	assert.Len(t, extendUsage, 4)
	assert.EqualValues(t, 4, extendUsage["seconds"])
	assert.Equal(t, "720p", extendUsage["resolution"])
	assert.Equal(t, "seedance-2.5-flash", extendUsage["engine"])
	assert.EqualValues(t, 10, extendUsage["input_video_seconds"])

	settledRaw, err := plugin.Engine.Call(t.Context(), "extractUsageOnComplete",
		map[string]any{"model": "video-upscale", "upstreamModel": "video-upscale"},
		map[string]any{"status": "SUCCESS", "plugin_state": map[string]any{"measured_seconds": 5.056}},
		map[string]any{"status": "completed"},
	)
	require.NoError(t, err)
	settled, ok := settledRaw.(map[string]any)
	require.True(t, ok)
	assert.Len(t, settled, 1)
	assert.EqualValues(t, 6, settled["seconds"])
}

func TestRelayKazangVideoTools(t *testing.T) {
	plugin := loadBuiltinPluginForStageTest(t, "relay-kazang")
	meta := plugin.Meta
	assert.Equal(t, "1.2.0", meta.Version)
	assert.Contains(t, meta.Models, "relayvsr-upscale")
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

func TestRelayChipanAudioDubbing(t *testing.T) {
	plugin := loadBuiltinPluginForStageTest(t, "relay-chipan")
	meta := plugin.Meta
	assert.Equal(t, "1.2.0", meta.Version)
	assert.Contains(t, meta.Models, "seed-audio-1-5-video")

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
