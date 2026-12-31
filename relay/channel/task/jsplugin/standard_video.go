package jsplugin

import (
	"errors"
	"fmt"
	"math"
	"net"
	"net/url"
	"slices"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	modelstore "github.com/QuantumNous/new-api/model"
	pluginruntime "github.com/QuantumNous/new-api/pkg/jsplugin"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
)

// PrepareStandardVideoRequest converts a candidate's copy for openai_video
// decodeRequest. Keep the original ProtocolRequestContext for all other
// candidates and retries. This step never fetches media or runs a driver.
func PrepareStandardVideoRequest(pluginKey string, request pluginruntime.ProtocolRequestContext) (pluginruntime.ProtocolRequestContext, error) {
	input := standardVideoInput(request)
	if input == nil {
		return request, nil
	}
	video, err := parseStandardVideo(input, request.Model)
	if err != nil {
		return request, err
	}
	model := request.UpstreamModel
	if model == "" {
		model = request.Model
		// A shared alias may be decoded before a channel's machine model
		// is available. Only identify the input format here, never rewrite
		// the pin or the model sent upstream by the selected driver.
		if pluginKey == "alibaba" {
			switch model {
			case "wan-3.0":
				model = "wan3.0-video"
			case "wan-3.0-prime":
				model = "wan3.0-video-prime"
			}
		}
	}
	body, err := video.pluginBody(pluginKey, model)
	if err != nil {
		return request, err
	}
	// A json-order decoder otherwise reads the original text, including the
	// private routing markers, instead of the converted object.
	request.Body = map[string]any{"kind": string(pluginruntime.BodyJSON), "value": body}
	request.RequestBody = body
	request.BodyText = nil
	return request, nil
}

func standardVideoInput(request pluginruntime.ProtocolRequestContext) map[string]any {
	if request.Protocol != "openai_video" || (request.Operation != "" && request.Operation != "create") {
		return nil
	}
	body, _ := request.Body.(map[string]any)
	if body["kind"] != string(pluginruntime.BodyJSON) {
		// Reserved fields may not reach a passthrough driver as multipart
		// values. An empty marked input fails validation before decoding.
		fields, _ := body["fields"].(map[string][]string)
		_, version := fields["magi_contract_version"]
		_, mode := fields["magi_video_mode"]
		if version || mode {
			return map[string]any{}
		}
		return nil
	}
	input, _ := body["value"].(map[string]any)
	_, version := input["magi_contract_version"]
	_, mode := input["magi_video_mode"]
	if !version && !mode {
		return nil
	}
	return input
}

// These are internal validated values, not a JSON DTO. Optional switches
// retain presence separately from their value, especially explicit false.
type standardVideo struct {
	model, mode, prompt string
	resolution, ratio   string
	seconds             int
	first, last         string
	images, videos      []any
	audios, durations   []any
	options             map[string]bool
}

func parseStandardVideo(input map[string]any, model string) (standardVideo, error) {
	v := standardVideo{model: model, options: make(map[string]bool)}
	version, _ := input["magi_contract_version"].(string)
	if strings.TrimSpace(version) == "" {
		return v, errors.New("magi_contract_version must be a non-empty string")
	}
	name, _ := input["model"].(string)
	if model == "" || !strings.EqualFold(strings.TrimSpace(name), model) {
		return v, errors.New("standard video model does not match the pinned model")
	}
	v.mode, _ = input["magi_video_mode"].(string)
	for key, value := range input {
		text, isString := value.(string)
		switch key {
		case "model", "magi_contract_version", "magi_video_mode":
		case "prompt":
			if !isString {
				return v, errors.New("prompt must be a string")
			}
			v.prompt = text
		case "seconds":
			n, ok := usageNumber(value)
			if isString {
				seconds, err := strconv.Atoi(text)
				n, ok = float64(seconds), err == nil
			}
			if !ok || n != math.Trunc(n) || n != -1 && (n < 1 || n > relaycommon.MaxTaskDurationSeconds) {
				return v, fmt.Errorf("seconds must be -1 or an integer from 1 to %d", relaycommon.MaxTaskDurationSeconds)
			}
			v.seconds = int(n)
		case "resolution":
			v.resolution = strings.ToLower(text)
			switch v.resolution {
			case "360p", "480p", "512p", "540p", "720p", "768p", "1080p", "2k", "4k", "std", "pro":
			default:
				return v, errors.New("invalid standard video resolution")
			}
		case "aspect_ratio":
			switch text {
			case "16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "9:21", "3:2", "2:3", "5:2", "adaptive":
				v.ratio = text
			default:
				return v, errors.New("invalid standard video aspect_ratio")
			}
		case "first_frame_url", "last_frame_url":
			if !validVideoAssetURL(text) {
				return v, fmt.Errorf("%s must be a public HTTPS URL", key)
			}
			if key == "first_frame_url" {
				v.first = text
			} else {
				v.last = text
			}
		case "reference_images", "reference_videos", "reference_audios", "reference_video_durations":
			items, ok := value.([]any)
			if !ok || len(items) == 0 {
				return v, fmt.Errorf("%s must be a non-empty array", key)
			}
			if key == "reference_video_durations" {
				var total float64
				for _, item := range items {
					seconds, valid := usageNumber(item)
					if !valid || math.IsNaN(seconds) || seconds <= 0 || seconds > relaycommon.MaxTaskDurationSeconds-total {
						return v, errors.New("invalid reference video duration")
					}
					total += seconds
				}
				v.durations = slices.Clone(items)
				continue
			}
			for _, item := range items {
				address, _ := item.(string)
				if !validVideoAssetURL(address) {
					return v, fmt.Errorf("%s must contain public HTTPS URLs", key)
				}
			}
			switch key {
			case "reference_images":
				v.images = slices.Clone(items)
			case "reference_videos":
				v.videos = slices.Clone(items)
			case "reference_audios":
				v.audios = slices.Clone(items)
			}
		case "generate_audio", "camera_fixed", "watermark", "prompt_extend":
			flag, ok := value.(bool)
			if !ok {
				return v, fmt.Errorf("%s must be a boolean", key)
			}
			v.options[key] = flag
		default:
			return v, errors.New("unsupported field in standard video request")
		}
	}
	if len(v.durations) != 0 && len(v.durations) != len(v.videos) {
		return v, errors.New("reference_video_durations must match reference_videos in order")
	}
	references := len(v.images)+len(v.videos)+len(v.audios) > 0
	var valid bool
	switch v.mode {
	case "text":
		valid = v.first == "" && v.last == "" && !references && strings.TrimSpace(v.prompt) != ""
	case "image":
		valid = v.first != "" && v.last == "" && !references
	case "frames":
		valid = v.first != "" && v.last != "" && !references
	case "reference":
		valid = v.first == "" && v.last == "" && references
	default:
		return v, errors.New("magi_video_mode must be text, image, frames or reference")
	}
	if !valid {
		return v, errors.New("video prompt or media does not match magi_video_mode")
	}
	return v, nil
}

// Syntax and literal-address check only. DNS and dial-time checks belong to
// the protected media clients and must not run during candidate selection.
func validVideoAssetURL(address string) bool {
	u, err := url.Parse(address)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Hostname() == "" || strings.ContainsAny(address, " \r\n\t\\#") {
		return false
	}
	host := strings.TrimSuffix(strings.ToLower(u.Hostname()), ".")
	if ip := net.ParseIP(host); ip != nil {
		return ip.IsGlobalUnicast() && !ip.IsPrivate() && !common.IsPrivateIP(ip)
	}
	return strings.Contains(host, ".") && !strings.HasSuffix(host, ".localhost") && !strings.HasSuffix(host, ".local") && !strings.HasSuffix(host, ".internal")
}

// Media order is positional: first/last frames must never become subject
// references, even when a plugin interprets an unlabelled pair as keyframes.
func (v standardVideo) media(wan bool) []any {
	var items []any
	add := func(kind, role string, address any) {
		if wan {
			items = append(items, map[string]any{"type": role, "url": address})
		} else {
			items = append(items, map[string]any{"type": kind, "role": role, kind: map[string]any{"url": address}})
		}
	}
	if v.first != "" {
		add("image_url", "first_frame", v.first)
	}
	if v.last != "" {
		add("image_url", "last_frame", v.last)
	}
	for _, item := range v.images {
		add("image_url", "reference_image", item)
	}
	for _, item := range v.videos {
		add("video_url", "reference_video", item)
	}
	for _, item := range v.audios {
		add("audio_url", "reference_audio", item)
	}
	return items
}

func (v standardVideo) pluginBody(key, model string) (map[string]any, error) {
	body := map[string]any{"model": v.model}
	if v.prompt != "" {
		body["prompt"] = v.prompt
	}
	if v.seconds != 0 {
		body["seconds"] = v.seconds
	}
	if v.seconds == -1 && key != "alibaba" && key != "doubao" && key != "relay-808" {
		return nil, errors.New("smart duration is not supported on this route")
	}
	if (v.resolution == "std" || v.resolution == "pro") && key != "kling" {
		return nil, errors.New("Kling quality modes are not supported on this route")
	}
	metadata := make(map[string]any)
	options := body
	fields := make(map[string]string)
	switch key {
	case "relay-808", "relay-chipan", "relay-kazang", "orbis-video", "yy-video", "openai-video", "manxiaobai-video", "holo-omni":
		if err := v.flatBody(body, key, model); err != nil {
			return nil, err
		}
		if key != "yy-video" && (key != "holo-omni" || model == "muse-video-2.0" || model == "muse-video-2.0-快速") && !(key == "relay-808" && model == "wan3.0-官key") {
			fields["generate_audio"] = "generate_audio"
		}
		if key == "relay-kazang" || key == "openai-video" {
			fields["watermark"] = "watermark"
		}
		if key == "relay-kazang" && (v.model == "MiniMax-H3" || v.model == "MiniMax-H3-量化版-受限") {
			fields["prompt_extend"] = "prompt_enhance"
		}
		if key == "openai-video" {
			fields["camera_fixed"], fields["prompt_extend"] = "camera_fixed", "prompt_extend"
		}
	case "alibaba":
		if err := v.wanBody(body, model); err != nil {
			return nil, err
		}
		fields["watermark"], fields["prompt_extend"] = "watermark", "prompt_extend"
		if strings.HasPrefix(model, "wan3.0-video") || model == "wan2.6-i2v-flash" {
			fields["generate_audio"] = "audio"
		}
	case "doubao", "hailuo":
		options = metadata
		if key == "doubao" {
			if err := v.seedanceBody(metadata, model); err != nil {
				return nil, err
			}
			fields["watermark"], fields["camera_fixed"] = "watermark", "camera_fixed"
			if !strings.HasPrefix(model, "doubao-seedance-1-0-") {
				fields["generate_audio"] = "generate_audio"
			}
		} else {
			if err := v.hailuoBody(body, metadata, model); err != nil {
				return nil, err
			}
			fields["watermark"] = "aigc_watermark"
			if model != "MiniMax-H3" && model != "MiniMax-H3-Max" {
				fields["prompt_extend"] = "prompt_optimizer"
			}
		}
	case "kling":
		if err := v.klingBody(body, metadata, model); err != nil {
			return nil, err
		}
	case "xai":
		if len(v.videos) > 0 || len(v.images) > 7 || len(v.audios) > 3 {
			return nil, errors.New("Grok generation accepts up to seven reference images and three reference audios, not reference videos")
		}
		if v.first != "" {
			body["image"] = map[string]any{"url": v.first}
		}
		if v.last != "" {
			body["last_frame"] = map[string]any{"url": v.last}
		}
		if v.images != nil {
			body["reference_images"] = v.images
		}
		if v.audios != nil {
			audios := make([]any, len(v.audios))
			for i, address := range v.audios {
				audios[i] = map[string]any{"url": address}
			}
			body["reference_audios"] = audios
		}
		if v.resolution != "" {
			body["resolution"] = v.resolution
		}
		if v.ratio != "" {
			body["aspect_ratio"] = v.ratio
		}
		fields["generate_audio"] = "generate_audio"
	case "google", "vertex-ai":
		if key == "google" && !strings.HasPrefix(model, "veo-") {
			return nil, errors.New("unsupported Gemini API video model")
		}
		if err := v.googleBody(body, metadata, model); err != nil {
			return nil, err
		}
		options = metadata
		if key == "vertex-ai" && strings.HasPrefix(model, "veo-") {
			fields["generate_audio"] = "generateAudio"
		}
	case "sora":
		if v.mode != "text" && v.mode != "image" || v.seconds != 0 && v.seconds != 4 && v.seconds != 8 && v.seconds != 12 {
			return nil, errors.New("Sora supports text or one first frame and 4, 8 or 12 seconds")
		}
		if v.ratio != "" && v.ratio != "16:9" && v.ratio != "9:16" || v.resolution != "" && v.resolution != "720p" && !(model == "sora-2-pro" && v.resolution == "1080p") {
			return nil, errors.New("unsupported Sora video size")
		}
		width, height := 1280, 720
		if v.resolution == "1080p" {
			width, height = 1792, 1024
		}
		if v.ratio != "16:9" {
			width, height = height, width
		}
		body["size"] = fmt.Sprintf("%dx%d", width, height)
		if v.first != "" {
			body["input_reference"] = v.first
		}
	case "vidu", "jimeng":
		if len(v.audios)+len(v.videos) != 0 || len(v.images) > 7 {
			return nil, errors.New("only image inputs are supported on this route")
		}
		images := v.images
		if v.first != "" {
			images = []any{v.first}
		}
		if v.last != "" {
			images = append(images, v.last)
		}
		if len(images) > 0 {
			body["images"] = images
		}
		if key == "vidu" {
			if err := v.viduBody(body, metadata, model); err != nil {
				return nil, err
			}
			options = metadata
			fields["watermark"] = "watermark"
			if strings.HasPrefix(model, "viduq3") || model == "viduq4-preview" {
				fields["generate_audio"] = "audio"
			}
		} else {
			if v.mode == "reference" || v.mode == "frames" && !strings.Contains(model, "v30") {
				return nil, errors.New("unsupported Jimeng media mode")
			}
			if v.resolution != "" && !(v.resolution == "720p" && strings.Contains(model, "720") || v.resolution == "1080p" && strings.Contains(model, "1080")) {
				return nil, errors.New("Jimeng resolution is fixed by the selected model")
			}
			if v.ratio != "" {
				if !slices.Contains([]string{"16:9", "9:16", "1:1", "4:3", "3:4", "21:9"}, v.ratio) {
					return nil, errors.New("unsupported Jimeng aspect_ratio")
				}
				body["aspect_ratio"] = v.ratio
			}
		}
	default:
		return nil, errors.New("the selected plugin does not support the standard video contract")
	}
	for name, value := range v.options {
		if key == "kling" && name == "generate_audio" && (model == "kling-v2-6" || model == "kling-v3") {
			metadata["sound"] = "off"
			if value {
				metadata["sound"] = "on"
			}
			continue
		}
		field, ok := fields[name]
		if !ok {
			return nil, fmt.Errorf("%s is not supported on this video route", name)
		}
		options[field] = value
	}
	if len(metadata) > 0 {
		body["metadata"] = metadata
	}
	return body, nil
}

func (v standardVideo) flatBody(body map[string]any, key, model string) error {
	// The same decoders also implement source editing and dubbing. Those
	// operations require a different contract and must not be inferred here.
	if modelstore.NativeVideoTool(v.model, model) {
		return errors.New("the standard video contract cannot submit a video tool")
	}
	if key == "relay-kazang" && model == "minimax-h3-30s" && v.resolution != "" {
		return errors.New("the selected MiniMax template route cannot set an output resolution")
	}
	if v.resolution != "" {
		body["resolution"] = v.resolution
	}
	if v.ratio != "" {
		body["aspect_ratio"] = v.ratio
	}
	if v.first != "" {
		body["first_frame_url"] = v.first
	}
	if v.last != "" {
		body["last_frame_url"] = v.last
	}
	for name, items := range map[string][]any{"reference_images": v.images, "reference_videos": v.videos, "reference_audios": v.audios} {
		if len(items) == 0 {
			continue
		}
		// These decoders deduplicate URL aliases. Repeated positional slots
		// would change both the request and the associated duration vector.
		if key == "relay-808" || key == "relay-kazang" || key == "relay-chipan" {
			seen := make(map[any]bool, len(items))
			for _, item := range items {
				if seen[item] {
					return fmt.Errorf("this route cannot preserve repeated %s entries", name)
				}
				seen[item] = true
			}
		}
		body[name] = items
	}
	// This output-only offer accepts ordered video URLs but rejects input
	// metering fields. Keep the validated hints on the original for retries.
	outputOnly := key == "relay-808" && (model == "seedance-2-6-畅享" || model == "seedance-2.6-畅享")
	if key == "holo-omni" && (model == "muse-video-2.0" || model == "muse-video-2.0-快速") {
		// Only output seconds are billable. The upstream validates the actual input videos.
		if err := v.checkReferenceDuration(30); err != nil {
			return err
		}
	} else if v.durations != nil && !outputOnly {
		body["reference_video_durations"] = v.durations
	}
	if key == "openai-video" {
		if v.seconds <= 0 || v.resolution == "" || v.resolution == "512p" || v.resolution == "540p" || v.resolution == "768p" {
			return errors.New("this video relay requires explicit seconds and a supported resolution")
		}
		if v.model == "wan-3.0-按秒" && v.ratio == "adaptive" {
			body["aspect_ratio"] = "auto"
		}
	}
	return nil
}

func (v standardVideo) wanBody(body map[string]any, model string) error {
	if v.resolution != "" {
		body["resolution"] = strings.ToUpper(v.resolution)
	}
	if v.ratio != "" {
		if v.mode != "text" && !strings.HasPrefix(model, "wan3.0-video") {
			return errors.New("this Wan model derives the aspect ratio from its image")
		}
		body["ratio"] = v.ratio
	}
	switch {
	case model == "wan3.0-video" || model == "wan3.0-video-prime":
		if media := v.media(true); len(media) > 0 {
			body["media"] = media
		}
	case model == "wan2.2-s2v":
		// Speech animation follows the driving audio; the driver reserves its
		// own maximum, not the client's nominal display duration.
		if v.mode != "reference" || len(v.images) != 1 || len(v.audios) != 1 || len(v.videos) != 0 || v.seconds == -1 || v.seconds >= 20 {
			return errors.New("wan2.2-s2v requires one image and one driving audio shorter than 20 seconds")
		}
		body["image_url"], body["audio_url"] = v.images[0], v.audios[0]
	case strings.Contains(model, "-t2v") && v.mode == "text":
	case strings.HasPrefix(model, "wan2.7-i2v") && v.first != "":
		body["media"] = v.media(true)
	case model == "wan2.2-kf2v-flash" && v.first != "":
		body["first_frame_url"] = v.first
		if v.last != "" {
			body["last_frame_url"] = v.last
		}
	case strings.Contains(model, "-i2v") && v.mode == "image":
		body["img_url"] = v.first
	default:
		return errors.New("unsupported Wan model or media mode")
	}
	return v.checkReferenceDuration(15)
}

// Duration hints validate the ordered inputs, never replace the vendor's
// reservation (e.g. H3 reserves 15 input seconds, Wan reserves 30 output
// seconds). These native APIs have no client-supplied duration field for URLs.
func (v standardVideo) checkReferenceDuration(limit float64) error {
	for _, hint := range v.durations {
		n, _ := usageNumber(hint)
		limit -= n
		if limit < 0 {
			return errors.New("reference videos exceed this route's duration limit")
		}
	}
	return nil
}

func (v standardVideo) seedanceBody(metadata map[string]any, model string) error {
	// A declared Seedance can map to an Ark endpoint ID; its declared
	// profile still applies, just as in the plugin's usage hook.
	if !strings.HasPrefix(model, "doubao-seedance-") {
		model = v.model
	}
	maxSeconds := 12
	switch {
	case strings.HasPrefix(model, "doubao-seedance-2-5-"):
		maxSeconds = 30
	case strings.HasPrefix(model, "doubao-seedance-2-0-"):
		maxSeconds = 15
	case strings.HasPrefix(model, "doubao-seedance-1-5-"), strings.HasPrefix(model, "doubao-seedance-1-0-"):
		if v.mode == "reference" || strings.HasSuffix(model, "-t2v") && v.mode != "text" || strings.HasSuffix(model, "-i2v") && v.first == "" {
			return errors.New("unsupported Seedance media mode")
		}
		_, hasAudio := v.options["generate_audio"]
		if strings.HasPrefix(model, "doubao-seedance-1-0-") && (v.seconds == -1 || hasAudio) {
			return errors.New("Seedance 1.0 does not support audio generation or smart duration")
		}
	default:
		return errors.New("unsupported Seedance model")
	}
	if v.seconds > maxSeconds || v.seconds > 0 && v.seconds < 4 {
		return errors.New("unsupported Seedance duration")
	}
	if len(v.images) > 9 || len(v.videos) > 3 || len(v.audios) > 3 {
		return errors.New("too many Seedance references")
	}
	if v.resolution != "" {
		if !slices.Contains([]string{"480p", "720p", "1080p", "4k"}, v.resolution) {
			return errors.New("unsupported Seedance resolution")
		}
		metadata["resolution"] = v.resolution
	}
	if v.ratio != "" {
		if !slices.Contains([]string{"16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "adaptive"}, v.ratio) {
			return errors.New("unsupported Seedance aspect_ratio")
		}
		metadata["ratio"] = v.ratio
	}
	if media := v.media(false); len(media) != 0 {
		metadata["content"] = media
	}
	return v.checkReferenceDuration(float64(maxSeconds))
}

func (v standardVideo) hailuoBody(body, metadata map[string]any, model string) error {
	if v.resolution != "" {
		body["resolution"] = strings.ToUpper(v.resolution)
	}
	if model == "MiniMax-H3" || model == "MiniMax-H3-Max" {
		if strings.TrimSpace(v.prompt) == "" {
			return errors.New("MiniMax-H3 requires a prompt")
		}
		if v.ratio != "" {
			if !slices.Contains([]string{"16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "adaptive"}, v.ratio) || v.mode == "text" && v.ratio == "adaptive" {
				return errors.New("unsupported MiniMax-H3 aspect_ratio")
			}
			metadata["ratio"] = v.ratio
		}
		if media := v.media(false); len(media) > 0 {
			metadata["content"] = media
		}
		return v.checkReferenceDuration(15)
	}
	switch model {
	case "MiniMax-Hailuo-2.3", "MiniMax-Hailuo-2.3-Fast", "MiniMax-Hailuo-02", "T2V-01-Director", "T2V-01", "I2V-01-Director", "I2V-01-live", "I2V-01", "S2V-01":
	default:
		return errors.New("unsupported MiniMax video model")
	}
	if v.ratio != "" || v.mode == "frames" && model != "MiniMax-Hailuo-02" || v.mode == "reference" && model != "S2V-01" {
		return errors.New("unsupported Hailuo aspect ratio or media mode")
	}
	if v.resolution != "" {
		modern := strings.HasPrefix(model, "MiniMax-Hailuo-")
		if modern && v.resolution != "768p" && v.resolution != "1080p" && !(model == "MiniMax-Hailuo-02" && v.mode == "image" && v.resolution == "512p") || !modern && v.resolution != "720p" {
			return errors.New("unsupported Hailuo resolution")
		}
	}
	if model == "S2V-01" {
		if len(v.images) != 1 || len(v.videos)+len(v.audios) != 0 {
			return errors.New("S2V-01 requires one reference image")
		}
		metadata["subject_reference"] = []any{map[string]any{"type": "character", "image": v.images}}
	} else if strings.HasPrefix(model, "T2V-") && v.mode != "text" || strings.HasPrefix(model, "I2V-") && v.mode != "image" {
		return errors.New("unsupported Hailuo media mode")
	}
	if v.first != "" {
		body["image"] = v.first
	}
	if v.last != "" {
		metadata["last_frame_image"] = v.last
	}
	return nil
}

func (v standardVideo) klingBody(body, metadata map[string]any, model string) error {
	if v.mode == "reference" || v.first != "" && v.ratio != "" {
		return errors.New("this Kling protocol accepts text with an aspect ratio or keyframes with an image-derived ratio")
	}
	if v.first != "" {
		body["image"] = v.first
	}
	if v.last != "" {
		metadata["image_tail"] = v.last
	}
	if model == "kling-4.0" {
		// The builder replaces (rather than merges) metadata.settings. Keep
		// duration next to resolution, or reservation would use its maximum.
		settings := make(map[string]any)
		if v.seconds > 0 {
			settings["duration"] = v.seconds
		}
		if v.resolution != "" {
			if v.resolution != "720p" && v.resolution != "1080p" {
				return errors.New("unsupported Kling 4.0 resolution")
			}
			settings["resolution"] = v.resolution
		}
		if v.ratio != "" {
			if !slices.Contains([]string{"16:9", "9:16", "1:1", "4:3", "3:4", "21:9"}, v.ratio) {
				return errors.New("unsupported Kling 4.0 aspect_ratio")
			}
			settings["aspect_ratio"] = v.ratio
		}
		if len(settings) > 0 {
			metadata["settings"] = settings
		}
		return nil
	}
	if model != "kling-v3" && model != "kling-v2-6" && model != "kling-v2-5-turbo" {
		return errors.New("unsupported Kling model")
	}
	if v.seconds != 0 && (model == "kling-v3" && (v.seconds < 3 || v.seconds > 15) || model != "kling-v3" && v.seconds != 5 && v.seconds != 10) {
		return errors.New("unsupported Kling duration")
	}
	mode := map[string]string{"": "std", "std": "std", "720p": "std", "pro": "pro", "1080p": "pro", "4k": "4k"}[v.resolution]
	if mode == "" || mode == "4k" && model != "kling-v3" || v.options["generate_audio"] && model == "kling-v2-6" && mode != "pro" {
		return errors.New("unsupported Kling quality or sound combination")
	}
	body["mode"] = mode
	if v.ratio != "" {
		if !slices.Contains([]string{"16:9", "9:16", "1:1"}, v.ratio) {
			return errors.New("unsupported Kling aspect_ratio")
		}
		metadata["aspect_ratio"] = v.ratio
	}
	return nil
}

func (v standardVideo) googleBody(body, metadata map[string]any, model string) error {
	omni := strings.HasPrefix(model, "gemini-omni-")
	if v.ratio != "" && v.ratio != "16:9" && v.ratio != "9:16" {
		return errors.New("unsupported Google video aspect_ratio")
	}
	if !omni {
		if !strings.HasPrefix(model, "veo-") || v.mode == "frames" || v.mode == "reference" {
			return errors.New("Veo supports text or one first frame on this protocol")
		}
		if v.resolution == "4k" && strings.HasPrefix(model, "veo-3.0-") {
			return errors.New("Veo 3.0 does not support 4k")
		}
		if v.ratio != "" {
			metadata["aspectRatio"] = v.ratio
		}
		if v.resolution != "" {
			metadata["resolution"] = v.resolution
		}
	} else {
		if v.seconds > 10 && (model != "gemini-omni-1.2-flash" || v.mode == "frames") {
			return errors.New("this Gemini Omni mode supports at most 10 seconds")
		}
		if v.mode == "reference" && (len(v.images) < 3 || len(v.images) > 4 || len(v.audios)+len(v.videos) != 0) {
			return errors.New("this Gemini Omni protocol represents only three or four subject references unambiguously")
		}
		if v.resolution != "" {
			body["resolution"] = v.resolution
		}
		if v.ratio == "9:16" {
			body["size"] = "720x1280"
		} else if v.ratio == "16:9" {
			body["size"] = "1280x720"
		}
	}
	// The final attempt replaces URL slots with verified image data. The
	// candidate decoder only inspects the JSON structure, never the bytes.
	if v.images != nil {
		body["images"] = v.images
	} else if v.first != "" {
		images := []any{v.first}
		if v.last != "" {
			images = append(images, v.last)
		}
		body["images"] = images
	}
	return nil
}

func (v standardVideo) viduBody(body, metadata map[string]any, model string) error {
	// A single reference must still use reference2video, not img2video.
	action := map[string]string{"text": "text_to_video", "image": "image_to_video", "frames": "first_tail_to_video", "reference": "reference_to_video"}[v.mode]
	models := map[string][]string{
		"text":      {"viduq3-pro", "viduq3-turbo", "viduq2", "viduq1", "vidu1.5"},
		"image":     {"viduq4-preview", "viduq3-pro", "viduq3-turbo", "viduq3-pro-fast", "viduq2-pro", "viduq2-turbo", "viduq1-classic", "viduq1", "vidu2.0", "vidu1.5"},
		"frames":    {"viduq3-pro", "viduq3-turbo", "viduq3-pro-fast", "viduq2-pro", "viduq2-turbo", "viduq2-pro-fast", "viduq1", "viduq1-classic", "vidu2.0", "vidu1.5"},
		"reference": {"viduq4-preview", "viduq3", "viduq3-turbo", "viduq3-mix", "viduq3-ad", "viduq3-drama", "viduq2-pro", "viduq2", "viduq1", "vidu2.0", "vidu1.5"},
	}
	if !slices.Contains(models[v.mode], model) {
		return errors.New("unsupported Vidu media mode")
	}
	if v.seconds != 0 {
		minSeconds, maxSeconds := 1, 16
		switch {
		case model == "vidu1.5" || model == "vidu2.0":
			if v.seconds != 4 && (v.seconds != 8 || model == "vidu2.0" && v.mode == "reference") {
				return errors.New("unsupported Vidu duration for this route")
			}
		case strings.HasPrefix(model, "viduq1"):
			minSeconds, maxSeconds = 5, 5
		case strings.HasPrefix(model, "viduq2"):
			maxSeconds = 10
		case model == "viduq3-drama":
			minSeconds = 2
		case model == "viduq3-ad" || model == "viduq3-mix":
			minSeconds, maxSeconds = 3, 15
		case model == "viduq4-preview" || v.mode == "reference":
			minSeconds = 3
		}
		if v.seconds < minSeconds || v.seconds > maxSeconds {
			return errors.New("unsupported Vidu duration for this route")
		}
	}
	metadata["action"] = action
	if v.resolution != "" {
		body["resolution"] = v.resolution
	}
	if v.ratio != "" {
		if v.first != "" || !slices.Contains([]string{"16:9", "9:16", "1:1"}, v.ratio) {
			return errors.New("unsupported Vidu aspect_ratio for this mode")
		}
		metadata["aspect_ratio"] = v.ratio
	}
	return nil
}
