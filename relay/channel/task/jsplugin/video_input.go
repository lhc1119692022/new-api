package jsplugin

import (
	"context"
	"errors"
	"maps"
	"math"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	pluginruntime "github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/pluginkit"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

// The plugin converts the integer byte sum to one fractional count of
// decimal GB. Bound it before addition, well inside JavaScript's safe range.
const maxKivoInputBytes int64 = pluginkit.MaxUsageCount * 1_000_000_000

// Match the 808 decoder's public names and legacy vendor aliases.
func kivoTool(info *relaycommon.RelayInfo) string {
	for _, modelName := range []string{info.OriginModelName, info.GetUpstreamModelName()} {
		name := strings.TrimPrefix(strings.TrimSpace(modelName), "kivo-")
		switch name {
		case "erase-subtitles", "video-upscale", "video-edit", "video-extend":
			return name
		}
	}
	return ""
}

type measureInput func(context.Context, string, service.InputMediaProbe) (service.InputMediaInfo, error)

func is808Flash(info *relaycommon.RelayInfo) bool {
	return info.OriginModelName == "seedance-2-6-flash-特惠" || info.GetUpstreamModelName() == "kivo-seedance-2.6-flash"
}

func isKazangFlash(info *relaycommon.RelayInfo) bool {
	return info.OriginModelName == "seedance-2-6-flash" || info.GetUpstreamModelName() == "S-2.6-flash-官转"
}

func (a *TaskAdaptor) measureVideoRequest(c *gin.Context, info *relaycommon.RelayInfo, measure measureInput) (map[string]any, error) {
	request, _ := c.Get("task_request")
	body, _ := request.(map[string]any)
	ctx := c.Request.Context()
	// Unlike native and host protocol routes, /v1/tasks/{key} stores raw
	// JSON. Let the same decoder resolve URL aliases and engine limits so
	// the usage hook cannot see fewer assets than the submission hook.
	key := a.plugin.Meta.Key
	needsDecode := key == "relay-808" && (kivoTool(info) != "" || is808Flash(info)) || key == "relay-kazang" && isKazangFlash(info) || key == "manxiaobai-video"
	if _, decoded := c.Get(pluginruntime.ContextKeyRouteRequest); !decoded && a.videoRequest == nil && needsDecode {
		intent, err := a.plugin.CallProtocolDecode(ctx, 0, "openai_video", pluginruntime.ProtocolRequestContext{
			RouteRequestContext: pluginruntime.RouteRequestContext{Body: map[string]any{"kind": "json", "value": body}},
			Protocol:            "openai_video", Operation: "create", Model: info.OriginModelName, UpstreamModel: info.GetUpstreamModelName(),
		})
		if err != nil || intent.Result["model"] != info.OriginModelName {
			return nil, errors.New("invalid video tool request")
		}
		body, _ = intent.Result["requestBody"].(map[string]any)
	}
	if key == "manxiaobai-video" {
		// The decoder has resolved every alias into ordered media slots. Only
		// Flash charges for input videos; other models bill output or calls.
		const flash = "seedance-2-6-flash-速享"
		if info.OriginModelName != flash && info.GetUpstreamModelName() != flash {
			return body, nil
		}
		media, _ := body["media"].([]any)
		var videos []any
		for _, item := range media {
			slot, _ := item.(map[string]any)
			if slot["role"] == "reference_video" {
				videos = append(videos, slot["url"])
			}
		}
		if len(videos) == 0 {
			return body, nil
		}
		return verifiedVideoReferences(ctx, body, videos, measure)
	}
	// Flash and Kazang's metered Seedance tiers already verify the request
	// below (including byte limits and the resolution-dependent exemption).
	// Other metered reference routes must not price a client duration hint.
	if a.videoRequest != nil && !needsDecode && !(key == "relay-kazang" && (info.OriginModelName == "seedance-2-6" || info.GetUpstreamModelName() == "S-2.6-官转")) {
		schema, _ := a.plugin.Meta.UsageForModels(info.GetUpstreamModelName(), info.OriginModelName)
		refs, _ := body["reference_videos"].([]any)
		if _, metered := schema["input_video_seconds"]; metered && len(refs) > 0 {
			return verifiedVideoReferences(ctx, body, refs, measure)
		}
	}
	return meteredVideoInput(ctx, a.plugin.Meta.Key, info, body, measure)
}

func verifiedVideoReferences(ctx context.Context, body map[string]any, refs []any, measure measureInput) (map[string]any, error) {
	if len(refs) > 10 {
		return nil, errors.New("too many reference videos")
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	durations := make([]any, len(refs))
	var total float64
	for i, item := range refs {
		address, _ := item.(string)
		if !validVideoAssetURL(address) {
			return nil, errors.New("reference videos require HTTPS URLs")
		}
		media, err := measure(ctx, address, service.InputVideoTimeline)
		if err != nil {
			return nil, err
		}
		if math.IsNaN(media.Seconds) || media.Seconds <= 0 || media.Seconds > relaycommon.MaxTaskDurationSeconds-total {
			return nil, errors.New("invalid reference video duration")
		}
		durations[i] = media.Seconds
		total += media.Seconds
	}
	out := maps.Clone(body)
	out["reference_video_durations"] = durations
	return out, nil
}

// Both the vendor price cap and the frozen billing snapshot must use the
// same verified inputs. Keep the decoded request untouched on retries.
func meteredVideoInput(ctx context.Context, plugin string, info *relaycommon.RelayInfo, body map[string]any, measure measureInput) (map[string]any, error) {
	flash := plugin == "relay-808" && is808Flash(info)
	kazangFlash := plugin == "relay-kazang" && isKazangFlash(info)
	seedance := flash || kazangFlash || plugin == "relay-kazang" && (info.OriginModelName == "seedance-2-6" || info.GetUpstreamModelName() == "S-2.6-官转")
	tool := kivoTool(info)
	if !seedance && (plugin != "relay-808" || tool == "") {
		return body, nil
	}
	resolution, _ := body["resolution"].(string)
	resolution = strings.ToLower(strings.TrimSpace(resolution))
	refs, _ := body["reference_videos"].([]any)
	// Kazang defaults to 720p. Only Flash offers a second metered tier;
	// 1080p and above include the references in the output price.
	billInput := resolution == "" || resolution == "720p" || kazangFlash && resolution == "480p"
	if seedance && !flash && (len(refs) == 0 || !billInput) {
		return body, nil
	}
	out := maps.Clone(body)
	if out == nil || (seedance && len(refs) > 10) {
		return nil, errors.New("invalid source video list")
	}
	limit := float64(relaycommon.MaxTaskDurationSeconds)
	probe := service.InputVideoWithSize
	var images, audios []any
	var targetEdge int
	switch {
	case flash:
		// Decode has already selected the transmitted slots. Replace every
		// client duration, including for 480p and 1080p, before reservation.
		limit = 30
		delete(out, "input_video_seconds")
		delete(out, "reference_video_durations")
		refsImages, _ := body["reference_images"].([]any)
		images = append(images, refsImages...)
		for _, key := range []string{"first_frame_url", "last_frame_url"} {
			if address, ok := body[key].(string); ok && address != "" {
				images = append(images, address)
			}
		}
		if len(refs) > 5 || len(images) > 10 {
			return nil, errors.New("too many Seedance Flash inputs")
		}
	case seedance:
		limit, probe = 30, service.InputVideoTimeline
	case tool == "video-upscale":
		probe = service.InputVideoForUpscale
		targetEdge = map[string]int{"": 1080, "720p": 720, "1080p": 1080, "2k": 1440, "4k": 2160}[resolution]
		if targetEdge == 0 {
			return nil, errors.New("invalid video upscale resolution")
		}
	case tool == "video-edit" || tool == "video-extend":
		limit = 60
		if tool == "video-extend" {
			// Only extension forwards these lists. The decoder has already
			// merged URL aliases, removed duplicate images/audio and applied
			// the selected engine's limits. The source uses one video slot.
			images, _ = body["reference_images"].([]any)
			audios, _ = body["reference_audios"].([]any)
			if len(refs) > 9 || len(images) > 30 || len(audios) > 10 {
				return nil, errors.New("too many reference media inputs")
			}
		}
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	var totalBytes int64
	var total float64
	var durations []float64
	// Count each transmitted slot, but inspect identical URLs only once.
	// Videos are measured first, so their size is reusable for any asset.
	measured := make(map[string]service.InputMediaInfo)
	add := func(address string, kind service.InputMediaProbe) error {
		media, ok := measured[address]
		if !ok {
			var err error
			media, err = measure(ctx, address, kind)
			if err != nil {
				return err
			}
			measured[address] = media
		}
		if flash {
			maxBytes := int64(200_000_000)
			if kind == service.InputAssetSize {
				maxBytes = 30_000_000
			}
			if media.Bytes <= 0 || media.Bytes > maxBytes {
				return errors.New("Seedance Flash requires images up to 30 MB and videos up to 200 MB")
			}
		}
		if !seedance {
			if tool == "erase-subtitles" && media.Bytes > 256<<20 {
				return errors.New("subtitle removal supports input videos up to 256 MiB")
			}
			if media.Bytes <= 0 || media.Bytes > maxKivoInputBytes-totalBytes {
				return errors.New("total input media size must be positive and at most 128 GB")
			}
			totalBytes += media.Bytes
		}
		if kind == service.InputAssetSize {
			return nil
		}
		if math.IsNaN(media.Seconds) || media.Seconds <= 0 || media.Seconds > limit-total {
			return errors.New("input video duration is outside the supported range")
		}
		if kind == service.InputVideoForUpscale && (media.ShortEdge <= 0 || targetEdge <= media.ShortEdge) {
			return errors.New("video upscale resolution must be strictly higher than the source video resolution")
		}
		total += media.Seconds
		if seedance {
			durations = append(durations, media.Seconds)
		}
		return nil
	}
	addVideo := func(clip map[string]any) error {
		address, _ := clip["video_url"].(string)
		if id, _ := clip["source_task_id"].(string); id != "" {
			// Task IDs are public IDs, never a way to ask a shared channel
			// to reuse another customer's source.
			if address != "" || info.UserId <= 0 {
				return errors.New("invalid source_task_id")
			}
			task, ok, err := model.GetTaskForProtocolObservation(ctx, info.UserId, constant.TaskPlatform(plugin), id)
			if err != nil || !ok || task.Status != model.TaskStatusSuccess || !task.ResultRetrievable() || task.GetUpstreamTaskID() == "" {
				return errors.New("source_task_id must identify your completed video; otherwise use video_url")
			}
			address = task.GetResultURL()
			// Use the measured URL for cross-channel sources: an upstream
			// task ID is scoped to the account that created the clip.
			if task.ChannelId != info.GetChannelID() {
				delete(clip, "source_task_id")
				clip["video_url"] = address
			} else {
				clip["source_task_id"] = task.GetUpstreamTaskID()
			}
		}
		if address == "" {
			return errors.New("a readable source video URL is required")
		}
		return add(address, probe)
	}
	if !seedance {
		if err := addVideo(out); err != nil {
			return nil, err
		}
	}
	if seedance || tool == "video-extend" {
		videos := make([]any, 0, len(refs))
		for _, ref := range refs {
			var clip map[string]any
			switch value := ref.(type) {
			case string:
				clip = map[string]any{"video_url": value}
			case map[string]any:
				clip = maps.Clone(value)
			default:
				return nil, errors.New("invalid reference video")
			}
			if err := addVideo(clip); err != nil {
				return nil, err
			}
			videos = append(videos, clip)
		}
		if seedance {
			if flash {
				for _, image := range images {
					address, _ := image.(string)
					if err := add(address, service.InputAssetSize); err != nil {
						return nil, err
					}
				}
				out["input_video_seconds"] = total
			}
			out["reference_video_durations"] = durations
			return out, nil
		}
		if len(videos) > 0 {
			out["reference_videos"] = videos
		}
	}
	for _, assets := range [][]any{images, audios} {
		for _, asset := range assets {
			address, _ := asset.(string)
			if address == "" {
				return nil, errors.New("invalid reference image or audio URL")
			}
			if err := add(address, service.InputAssetSize); err != nil {
				return nil, err
			}
		}
	}
	delete(out, "upload_gb")
	out["input_video_seconds"] = math.Ceil(total)
	out["input_bytes"] = totalBytes
	return out, nil
}
