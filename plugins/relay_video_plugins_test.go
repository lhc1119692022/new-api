package plugins

import (
	"fmt"
	"net/http"
	"strings"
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

func relayMediaURLs(n int) []any {
	urls := make([]any, n)
	for i := range urls {
		urls[i] = fmt.Sprintf("https://cdn.example.com/%d", i)
	}
	return urls
}

// Decode precedes channel selection. The driver must validate the mapped
// request again and reserve the same quantities it submits to the vendor.
func relayVideoRequest(t *testing.T, key, name, target string, fields map[string]any) (map[string]any, map[string]any) {
	t.Helper()
	plugin, ok := jsplugin.DefaultRegistry.Generation().Get(key)
	require.True(t, ok)
	decoded, err := plugin.Engine.CallPath(t.Context(), "protocols", []string{"openai_video", "decodeRequest"}, map[string]any{
		"model": name, "body": map[string]any{"kind": "json", "value": fields},
	})
	require.NoError(t, err)
	ctx := map[string]any{"model": name, "upstreamModel": target, "requestBody": decoded.(map[string]any)["requestBody"]}
	facts, err := plugin.Engine.Call(t.Context(), "extractUsage", ctx)
	require.NoError(t, err)
	submit, err := plugin.Engine.Call(t.Context(), "buildSubmitRequest", ctx)
	require.NoError(t, err)
	body := submit.(map[string]any)["body"].(map[string]any)
	return body, facts.(map[string]any)
}

func TestRelayVideoMappedConstraints(t *testing.T) {
	const image = "https://cdn.example.com/a.jpg"
	const video = "https://cdn.example.com/v.mp4"
	const audio = "https://cdn.example.com/a.mp3"
	for _, tc := range []struct {
		name, target string
		fields       map[string]any
		want         string
	}{
		{"seedance-2-6", "S-2.6-官转", map[string]any{"omni_reference_task_type": "edit"}, "requires a reference video"},
		{"seedance-2-5", "S-2.5-官转", map[string]any{"omni_reference_task_type": "extend", "reference_images": []any{image}}, "requires a reference video"},
		{"seedance-2-5-face-视参免费-受限", "S-2.5满血-线路五", map[string]any{"first_frame_url": image}, "first_frame_url"},
		{"seedance-2-0-按条-受限", "S-2.0-官转-线路四", map[string]any{"reference_videos": []any{video}}, "reference_videos"},
		{"seedance-2-0-face-按条-视参免费", "S-2.0-官转-线路四", map[string]any{"last_frame_url": image}, "last_frame_url"},
		{"seedance-2-0-fast-按条-受限", "S-2.0fast满血-线路四", map[string]any{"first_frame_url": image}, "first_frame_url"},
		{"seedance-2-0-fast-按条-受限", "S-2.0fast满血-线路四", map[string]any{"prompt": strings.Repeat("a", 15001)}, "15000"},
		{"seedance-2-5-flash-视参免费", "S-2.5-Flash", map[string]any{"video_url": video, "images": relayMediaURLs(11)}, "reference_images"},
		{"seedance-2-5-flash-视参免费", "S-2.5-Flash", map[string]any{"referenceVideos": []any{video}, "audios": relayMediaURLs(6)}, "reference_audios"},
		{"seedance-2-5-flash-视参免费", "S-2.5-Flash", map[string]any{"first_frame_url": image, "video_url": video}, "cannot be combined"},
		{"kling-4.5-样片-受限", "可灵4.5-Preview-线路十一", map[string]any{"images": []any{image}}, "reference_images"},
		{"kling-4.5-受限", "可灵4.5-Preview-线路十一", map[string]any{"last_frame_url": image}, "requires first_frame_url"},
		{"grok-imagine-video-1.5-lite-受限", "grok-imagine-video-1.5-lite", map[string]any{"reference_images": []any{image}}, "reference_images"},
		{"grok-imagine-video-1.5-lite", "grok-imagine-video-1.5-lite", map[string]any{"last_frame_url": image}, "last_frame_url"},
		{"grok-imagine-video-1.5-lite", "grok-imagine-video-1.5-lite", map[string]any{"image": image, "first_frame_url": "https://cdn.example.com/b.jpg"}, "only one"},
		{"gemini-omni-1.1-flash", "gemini-omni-1.1-flash", map[string]any{"duration": 11}, "3 and 10"},
		{"gemini-omni-1.1-flash-受限", "gemini-omni-1.1-flash", map[string]any{"reasoning_effort": "high"}, "reasoning_effort"},
		{"gemini-omni-1.2-flash-受限", "gemini-omni-1.2-flash", map[string]any{"video_url": video, "reference_video_durations": []any{15.1}}, "15 seconds"},
		{"MiniMax-H3", "minimax_h3", map[string]any{"images": relayMediaURLs(9), "videos": relayMediaURLs(3), "audios": []any{audio}}, "combined limit of 12"},
		{"MiniMax-H3", "minimax_h3", map[string]any{"resolution": "4k"}, "requires at least one"},
		{"MiniMax-H3", "minimax_h3", map[string]any{"videos": relayMediaURLs(2), "reference_video_durations": []any{5}}, "must match"},
		{"MiniMax-H3-量化版-受限", "MiniMax-H3-LH", map[string]any{"first_frame_url": image}, "first_frame_url"},
		{"MiniMax-H3-按条-视参免费", "minimax-h3-30s", map[string]any{"duration": 25}, "20, or 30"},
		{"MiniMax-H3-按条-视参免费", "minimax-h3-30s", map[string]any{"duration": 30}, "two prompt sections"},
		{"MiniMax-H3-按条-视参免费", "minimax-h3-30s", map[string]any{"duration": 15, "images": relayMediaURLs(8)}, "reference_images"},
		{"MiniMax-H3-按条-视参免费", "minimax-h3-30s", map[string]any{"mode": "dialogue", "video_url": video}, "reference_videos"},
		{"MiniMax-H3-按条-视参免费", "minimax-h3-30s", map[string]any{"mode": "wushu", "aspect_ratio": "9:16"}, "16:9"},
		{"MiniMax-H3-按条-视参免费", "minimax-h3-30s", map[string]any{"mode": "atmosphere", "duration": 20}, "2 and 15"},
		{"MiniMax-H3-motion", "动作迁移", map[string]any{"image": image, "video": video, "prompt": "animate"}, "prompt is not supported"},
		{"MiniMax-H3-motion", "动作迁移", map[string]any{"image": image, "video": video, "prompt": "", "aspect_ratio": "16:9"}, "9:16"},
		{"MiniMax-H3-upscale", "视频超分", map[string]any{"video_url": video, "resolution": "1080p", "duration": 12}, "shorter than 12"},
		{"MiniMax-H3-upscale", "视频超分", map[string]any{"video_url": video, "resolution": "1080p", "reference_video_durations": []any{12.3}}, "shorter than 12"},
		{"MiniMax-H3-upscale", "视频超分", map[string]any{"video_url": video, "duration": 0}, "duration"},
		{"relayvsr-upscale", "relayvsr-高质量超分", map[string]any{"video_url": video}, "duration_seconds is required"},
		{"happywan", "happywan-官key", map[string]any{"images": relayMediaURLs(50), "audio_url": audio}, "combined limit of 50"},
		{"happywan-prime", "happywan-prime-官key", map[string]any{"audios": []any{audio}}, "requires a reference image"},
		{"happywan", "happywan-官key", map[string]any{"last_frame_url": image}, "requires first_frame_url"},
		{"happywan", "happywan-官key", map[string]any{"video_url": video, "reference_video_durations": []any{30.1}}, "30 seconds"},
		{"wan-3.0", "wan3.0-官key", map[string]any{"video_urls": relayMediaURLs(2), "reference_video_durations": []any{10, 6}}, "15 seconds"},
		{"wan-3.0", "wan3.0-官key", map[string]any{"generate_audio": false, "seconds": 4, "resolution": "720p"}, "generate_audio"},
		{"wan-3.0", "wan3.0-官key", map[string]any{"generateAudio": true}, "generate_audio"},
		{"wan-3.0", "wan3.0-官key", map[string]any{"audio": false}, "generate_audio"},
		{"wan-3.0", "wan3.0-官key", map[string]any{"metadata": map[string]any{"generate_audio": false}}, "generate_audio"},
		{"wan-3.0-prime", "wan-3.0-prime-官key", map[string]any{"first_frame_url": image, "video_url": video}, "cannot be combined"},
		{"pixverse-v7-受限", "pixverse-v7", map[string]any{"first_frame_url": image, "audios": []any{audio}}, "cannot be combined"},
		{"pixverse-v7", "pixverse-v7", map[string]any{"audio_url": audio}, "requires a reference image"},
		{"pixverse-v7-受限", "pixverse-v7", map[string]any{"last_frame_url": image}, "last_frame_url"},
		{"video-extend", "kivo-video-extend", map[string]any{"video_url": video, "reference_videos": relayMediaURLs(5), "engine": "seedance-2.5-flash"}, "including the source"},
	} {
		t.Run(tc.name+"/"+tc.want, func(t *testing.T) {
			key := "relay-kazang"
			if strings.HasPrefix(tc.target, "happywan") || strings.HasPrefix(tc.target, "wan") || tc.target == "pixverse-v7" || tc.target == "kivo-video-extend" {
				key = "relay-808"
			}
			plugin, ok := jsplugin.DefaultRegistry.Generation().Get(key)
			require.True(t, ok)
			if _, present := tc.fields["prompt"]; !present {
				tc.fields["prompt"] = "city"
			}
			ctx := map[string]any{"model": tc.name, "upstreamModel": tc.target, "requestBody": tc.fields}
			for _, hook := range []string{"extractUsage", "buildSubmitRequest"} {
				_, err := plugin.Engine.Call(t.Context(), hook, ctx)
				require.ErrorContains(t, err, tc.want, hook)
			}
		})
	}
}

func TestRelayVideoDecodeAndSubmit(t *testing.T) {
	const image = "https://cdn.example.com/a.jpg"
	const video = "https://cdn.example.com/v.mp4"
	const audio = "https://cdn.example.com/a.mp3"
	t.Run("Wan reference audio is independent of the output switch", func(t *testing.T) {
		body, _ := relayVideoRequest(t, "relay-808", "wan-3.0", "wan3.0-官key", map[string]any{
			"prompt": "city", "reference_audios": []any{audio},
		})
		assert.Equal(t, []any{audio}, body["audio_urls"])
		assert.NotContains(t, body, "generate_audio")
		for _, tc := range []struct{ name, target string }{{"wan-3.0", "wan-3.0"}, {"wan-3.0-prime", "wan-3.0-prime-官key"}} {
			other, _ := relayVideoRequest(t, "relay-808", tc.name, tc.target, map[string]any{"prompt": "city", "generate_audio": false})
			assert.Equal(t, false, other["generate_audio"], tc.target)
		}
	})
	t.Run("line rules do not leak into another mapping", func(t *testing.T) {
		body, facts := relayVideoRequest(t, "relay-kazang", "seedance-2-0-face-按条-视参免费", "vendor-route", map[string]any{
			"prompt": "city", "reference_videos": []any{video}, "seed": 0, "generate_audio": false,
		})
		assert.EqualValues(t, 1, facts["calls"])
		assert.Equal(t, false, body["generate_audio"])
		assert.EqualValues(t, 0, body["seed"])
		assert.Len(t, body["media_inputs"], 1)
	})
	t.Run("flash limits depend on video presence", func(t *testing.T) {
		for _, n := range []int{0, 5} {
			images, audios := 30, 10
			if n > 0 {
				images, audios = 10, 5
			}
			body, facts := relayVideoRequest(t, "relay-kazang", "seedance-2-5-flash-视参免费", "S-2.5-Flash", map[string]any{
				"prompt": "ocean", "images": relayMediaURLs(images), "videos": relayMediaURLs(n), "audios": relayMediaURLs(audios), "return_last_frame": false,
			})
			assert.Len(t, body["media_inputs"], images+n+audios)
			assert.Equal(t, false, body["return_last_frame"])
			assert.NotContains(t, facts, "input_video_seconds")
		}
	})
	t.Run("Grok Lite accepts a single first frame, not reference images", func(t *testing.T) {
		body, facts := relayVideoRequest(t, "relay-kazang", "grok-imagine-video-1.5-lite-受限", "grok-imagine-video-1.5-lite", map[string]any{"prompt": "city", "image": image})
		assert.Equal(t, []any{map[string]any{"kind": "image", "role": "first_frame", "url": image}}, body["media_inputs"])
		assert.Equal(t, "480p", facts["resolution"])
		assert.EqualValues(t, 6, body["duration_seconds"])
		assert.NotContains(t, body, "seed")
		assert.NotContains(t, body, "generate_audio")
	})
	t.Run("Omni versions and extras", func(t *testing.T) {
		body, _ := relayVideoRequest(t, "relay-kazang", "gemini-omni-1.1-flash-受限", "gemini-omni-1.1-flash", map[string]any{"prompt": "city"})
		assert.EqualValues(t, 10, body["duration_seconds"])
		assert.NotContains(t, body, "reasoning_effort")
		body, facts := relayVideoRequest(t, "relay-kazang", "gemini-omni-1.2-flash-受限", "gemini-omni-1.2-flash", map[string]any{
			"prompt": "city", "duration": 15, "reasoning_effort": "high", "images": relayMediaURLs(7), "video_url": video, "reference_video_durations": []any{15},
		})
		assert.Equal(t, "high", body["reasoning_effort"])
		assert.EqualValues(t, 15, facts["input_video_seconds"])
		assert.EqualValues(t, 2, facts["extra_reference_images"])
	})
	t.Run("H3 distinguishes vendor enum from usage resolution", func(t *testing.T) {
		body, facts := relayVideoRequest(t, "relay-kazang", "MiniMax-H3", "minimax_h3", map[string]any{
			"prompt": "sunrise", "images": relayMediaURLs(9), "videos": relayMediaURLs(2), "audios": []any{audio}, "prompt_enhance": false,
		})
		assert.Equal(t, "768", body["resolution"])
		assert.Equal(t, "768p", facts["resolution"])
		assert.EqualValues(t, 4, body["duration_seconds"])
		assert.Equal(t, false, body["prompt_enhance"])
		assert.EqualValues(t, 4, facts["extra_reference_images"])
		assert.EqualValues(t, 15, facts["input_video_seconds"])
	})
	t.Run("H3 long and template requests omit unsupported resolution", func(t *testing.T) {
		body, facts := relayVideoRequest(t, "relay-kazang", "MiniMax-H3-按条-视参免费", "minimax-h3-30s", map[string]any{
			"prompt": "rain\r\n-------\r\nsunshine", "duration": 30, "images": relayMediaURLs(9), "resolution": "768p",
		})
		assert.Equal(t, "long", facts["duration_tier"])
		assert.NotContains(t, body, "resolution")
		body, facts = relayVideoRequest(t, "relay-kazang", "MiniMax-H3-call-freevideo", "minimax-h3-30s", map[string]any{
			"prompt": "talk", "mode": "dialogue", "images": relayMediaURLs(3), "audios": relayMediaURLs(2),
		})
		assert.Equal(t, "short", facts["duration_tier"])
		assert.EqualValues(t, 15, body["duration_seconds"])
		assert.Equal(t, map[string]any{"mode": "dialogue"}, body["options"])
	})
	t.Run("motion transfer accepts legacy portrait input without forwarding frame or resolution", func(t *testing.T) {
		body, facts := relayVideoRequest(t, "relay-kazang", "MiniMax-H3-motion", "动作迁移", map[string]any{
			"first_frame_url": image, "video_url": video, "duration_seconds": 13, "aspect_ratio": "9:16",
		})
		assert.EqualValues(t, 1, facts["calls"])
		assert.EqualValues(t, 13, body["duration_seconds"])
		assert.NotContains(t, body, "resolution")
		assert.NotContains(t, body, "aspect_ratio")
		assert.NotContains(t, body, "prompt")
		assert.Equal(t, []any{map[string]any{"kind": "image", "role": "reference", "url": image}, map[string]any{"kind": "video", "role": "reference", "url": video}}, body["media_inputs"])
	})
	t.Run("H3 upscale uses a duration hint only as a guard", func(t *testing.T) {
		body, facts := relayVideoRequest(t, "relay-kazang", "MiniMax-H3-upscale", "视频超分", map[string]any{
			"video_url": video, "resolution": "1080p", "reference_video_durations": []any{11.9},
		})
		assert.EqualValues(t, 1, facts["calls"])
		assert.NotContains(t, body, "duration_seconds")
		assert.NotContains(t, body, "referenceVideoDurations")
	})
	t.Run("808 official inputs and free line stay separate", func(t *testing.T) {
		body, facts := relayVideoRequest(t, "relay-808", "happywan", "happywan-官key", map[string]any{
			"images": relayMediaURLs(48), "audio_url": audio, "video_url": video, "reference_video_durations": []any{30}, "generate_audio": false, "seed": 0,
		})
		assert.EqualValues(t, 30, facts["input_video_seconds"])
		assert.EqualValues(t, 0, body["seed"])
		assert.Equal(t, false, body["generate_audio"])
		assert.Equal(t, []any{video}, body["video_urls"])
		_, facts = relayVideoRequest(t, "relay-808", "happywan-freevideo", "happywan", map[string]any{
			"images": relayMediaURLs(50), "audios": []any{audio}, "videos": []any{video}, "aspect_ratio": "adaptive",
		})
		assert.NotContains(t, facts, "input_video_seconds")
	})
	t.Run("Kivo extended clip keeps its source hint through a second normalization", func(t *testing.T) {
		plugin, ok := jsplugin.DefaultRegistry.Generation().Get("relay-808")
		require.True(t, ok)
		decoded, err := plugin.Engine.CallPath(t.Context(), "protocols", []string{"openai_video", "decodeRequest"}, map[string]any{
			"model": "video-extend",
			"body": map[string]any{"kind": "json", "value": map[string]any{
				"prompt": "sunrise", "video_url": video, "input_video_seconds": 12.2, "input_bytes": 999, "duration": 4, "seed": 0, "cloud_fetch": false, "reference_videos": relayMediaURLs(4),
			}},
		})
		require.NoError(t, err)
		reqBody := decoded.(map[string]any)["requestBody"].(map[string]any)
		assert.NotContains(t, reqBody, "input_bytes")
		reqBody["input_bytes"] = 250000000
		ctx := map[string]any{"model": "video-extend", "upstreamModel": "kivo-video-extend", "requestBody": reqBody}
		factsRaw, err := plugin.Engine.Call(t.Context(), "extractUsage", ctx)
		require.NoError(t, err)
		facts := factsRaw.(map[string]any)
		submitRaw, err := plugin.Engine.Call(t.Context(), "buildSubmitRequest", ctx)
		require.NoError(t, err)
		body := submitRaw.(map[string]any)["body"].(map[string]any)
		assert.EqualValues(t, 13, facts["input_video_seconds"])
		assert.EqualValues(t, 4, facts["seconds"])
		assert.Equal(t, 0.25, facts["upload_gb"])
		assert.Equal(t, "0", body["seed"])
		assert.Equal(t, false, body["cloud_fetch"])
		assert.NotContains(t, body, "input_video_seconds")
		assert.NotContains(t, body, "input_bytes")
	})
}

func TestRelay808KlingMultiImage(t *testing.T) {
	plugin, ok := jsplugin.DefaultRegistry.Generation().Get("relay-808")
	require.True(t, ok)
	const image = "https://cdn.example.com/boat.jpg"
	const name = "kling-4.5-多图"
	for _, tc := range []struct {
		model, upstream, resolution string
		images                      []any
		seconds                     int
	}{
		{name, "kling-4.5", "1080p", []any{image}, 4},
		{"kling-4.5-样片-多图", "kling-4.5-draft", "480p", []any{image, image}, 5},
		{name, "kling-4.5", "1080p", relayMediaURLs(9), 45},
	} {
		t.Run(fmt.Sprintf("%s/%d", tc.model, len(tc.images)), func(t *testing.T) {
			require.Contains(t, plugin.Meta.Models, tc.model)
			schema, _ := plugin.Meta.UsageForModels(tc.upstream, tc.model)
			assert.Len(t, schema, 2)
			assert.Equal(t, "second", schema["seconds"].Unit)
			assert.Equal(t, []string{tc.resolution}, schema["resolution"].Enum)
			fields := map[string]any{"prompt": "@Image1", "reference_images": tc.images, "generate_audio": false}
			if tc.seconds != 5 {
				fields["seconds"] = tc.seconds
			}
			body, facts := relayVideoRequest(t, "relay-808", tc.model, tc.upstream, fields)
			assert.Equal(t, tc.upstream, body["model"])
			assert.Equal(t, "m2v", body["mode"])
			assert.Equal(t, tc.images, body["image_urls"])
			assert.Equal(t, false, body["generate_audio"])
			assert.Equal(t, tc.resolution, body["resolution"])
			assert.EqualValues(t, tc.seconds, body["seconds"])
			assert.Len(t, facts, 2)
			assert.EqualValues(t, tc.seconds, facts["seconds"])
			assert.Equal(t, tc.resolution, facts["resolution"])
		})
	}
	t.Run("ordered metadata", func(t *testing.T) {
		body, _ := relayVideoRequest(t, "relay-808", name, "kling-4.5", map[string]any{
			"prompt": strings.Repeat("海", 22000),
			"metadata": map[string]any{
				"mode": "m2v", "ratio": "21:9", "generate_audio": false,
				"content": []any{map[string]any{"type": "image_url", "role": "reference_image", "image_url": map[string]any{"url": image}}},
			},
		})
		assert.Equal(t, []any{image}, body["image_urls"])
		assert.Equal(t, "21:9", body["aspect_ratio"])
		assert.Equal(t, false, body["generate_audio"])
		assert.NotContains(t, body, "metadata")
	})
	t.Run("Responses preserves image slots and rejects mixed media", func(t *testing.T) {
		part := map[string]any{"type": "input_image", "image_url": image}
		for _, tc := range []struct {
			last    any
			invalid bool
		}{
			{part, false},
			{0, true},
			{map[string]any{"type": "input_video", "video_url": image}, true},
		} {
			input := []any{"@Image1 @Image2", part, tc.last}
			decoded, err := plugin.Engine.CallPath(t.Context(), "protocols", []string{"openai_responses", "decodeRequest"}, map[string]any{
				"model": name, "body": map[string]any{"kind": "json", "value": map[string]any{"input": input}},
			})
			if tc.invalid {
				require.ErrorContains(t, err, "reference images")
				continue
			}
			require.NoError(t, err)
			body := decoded.(map[string]any)["requestBody"].(map[string]any)
			assert.Equal(t, []any{image, image}, body["reference_images"])
		}
	})
	t.Run("failed validation stops both reservation and submission", func(t *testing.T) {
		for _, tc := range []struct {
			field string
			value any
			want  string
		}{
			{"images", []any{}, "1 to 9"},
			{"images", relayMediaURLs(10), "1 to 9"},
			{"images", []any{image, "", image}, "HTTPS"},
			{"images", []any{map[string]any{"url": image, "first_frame_url": image}}, "reference images"},
			{"images", []any{"http://cdn.example.com/a.png"}, "HTTPS"},
			{"image_urls", []any{image}, "Conflicting"},
			{"first_frame_url", image, "first_frame_url"},
			{"last_frame_url", image, "last_frame_url"},
			{"reference_videos", relayMediaURLs(1), "reference_videos"},
			{"audio_url", image, "audio_url"},
			{"mode", "i2v", "m2v"},
			{"resolution", "480p", "resolution"},
			{"metadata", map[string]any{"resolution": "720p"}, "resolution"},
			{"aspect_ratio", "adaptive", "aspect_ratio"},
			{"duration", 3, "4 and 45"},
			{"duration", 46, "4 and 45"},
			{"duration", 5.5, "integer"},
			{"prompt", "  ", "prompt"},
			{"prompt", strings.Repeat("x", 22001), "22000"},
		} {
			fields := map[string]any{"prompt": "city", "images": []any{image}}
			fields[tc.field] = tc.value
			ctx := map[string]any{"model": name, "upstreamModel": "kling-4.5", "requestBody": fields}
			for _, hook := range []string{"extractUsage", "buildSubmitRequest"} {
				_, err := plugin.Engine.Call(t.Context(), hook, ctx)
				require.ErrorContains(t, err, tc.want, "%s: %s", hook, tc.field)
			}
		}
	})
	t.Run("settle only valid output seconds", func(t *testing.T) {
		task := map[string]any{"model": name, "upstreamModel": "kling-4.5"}
		result := map[string]any{"status": "SUCCESS"}
		raw, err := plugin.Engine.Call(t.Context(), "extractUsageOnComplete", task, result, map[string]any{
			"seconds": 7, "input_video_seconds": 12, "resolution": "480p",
		})
		require.NoError(t, err)
		usage := raw.(map[string]any)
		assert.Len(t, usage, 1)
		assert.EqualValues(t, 7, usage["seconds"])
		raw, err = plugin.Engine.Call(t.Context(), "extractUsageOnComplete", task, result, map[string]any{"seconds": 46})
		require.NoError(t, err)
		assert.Nil(t, raw)
	})
	t.Run("same draft upstream keeps legacy keyframes", func(t *testing.T) {
		body, _ := relayVideoRequest(t, "relay-808", "kling-4.5-样片-受限", "kling-4.5-draft", map[string]any{
			"prompt": "city", "first_frame_url": image, "last_frame_url": "https://cdn.example.com/end.jpg",
		})
		assert.Equal(t, image, body["first_frame_url"])
		assert.Equal(t, "https://cdn.example.com/end.jpg", body["last_frame_url"])
		assert.NotContains(t, body, "mode")
	})
}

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
			"model": "kling-4.5-样片-受限",
			"body": map[string]any{
				"kind": "json",
				"value": map[string]any{
					"model":            "kling-4.5-样片-受限",
					"prompt":           "test",
					"duration":         5,
					"resolution":       "480p",
					"reference_videos": []any{"https://cdn.example.com/ref.mp4"},
				},
			},
		})
		require.ErrorContains(t, err, "reference_videos is not supported")
	})

	t.Run("renamed sample and quantized IDs retain the mapped protocol", func(t *testing.T) {
		generation := jsplugin.DefaultRegistry.Generation()
		for _, tc := range []struct{ plugin, old, name, upstream, resolution string }{
			{"relay-kazang", "kling-4.5-draft-受限", "kling-4.5-样片-受限", "可灵4.5-Preview-线路十一", "480p"},
			{"relay-808", "kling-4.5-draft-受限", "kling-4.5-样片-受限", "kling-4.5-draft", "480p"},
			{"relay-kazang", "MiniMax-H3-lite-受限", "MiniMax-H3-量化版-受限", "MiniMax-H3-LH", "768p"},
		} {
			plugin, found := generation.Get(tc.plugin)
			require.True(t, found)
			assert.NotContains(t, plugin.Meta.Models, tc.old)
			assert.Contains(t, plugin.Meta.Models, tc.name)
			served, declared, ok := model.ResolveTaskPluginModel(generation, tc.old, plugin.Meta.Models)
			require.True(t, ok)
			assert.Equal(t, tc.name, served)
			assert.Equal(t, tc.name, declared)
			for _, name := range []string{tc.old, tc.name} {
				body, facts := relayVideoRequest(t, tc.plugin, name, tc.upstream, map[string]any{"prompt": "ocean", "duration": 6, "resolution": tc.resolution})
				assert.Equal(t, tc.upstream, body["model"])
				assert.Equal(t, tc.resolution, facts["resolution"])
			}
		}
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
			{"seedance-2-0-按条-视参免费", "seedance-2-0-按条-受限", "calls", 1},
			{"seedance-2-0-face-按条-视参免费", "seedance-2-0-按条-受限", "calls", 1},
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
					expected := map[string]bool{tc.name: true, tc.old: true}
					if tc.name == "seedance-2-0-按条-受限" {
						expected["seedance-2-0-按条-视参免费"] = true
						expected["seedance-2-0-face-按条-视参免费"] = true
					}
					assert.Equal(t, expected, limit)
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
				"prompt":     "rain starts\n-------\nrain stops",
				"duration":   20,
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
