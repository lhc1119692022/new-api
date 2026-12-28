package middleware

import (
	"cmp"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/relayconvert/reasoning"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
)

// Read from replayable storage, before any provider decoder rewrites the
// request. Do not buffer a second copy of the prompt or base64 image data.
func contractIntent(c *gin.Context, protocol string) (model.ContractIntent, string, error) {
	intent := model.ContractIntent{Path: c.Request.URL.Path, Protocol: protocol}
	version := c.GetHeader("X-Magi-Contract-Version")
	intent.VariantID = c.GetHeader("X-Magi-Contract-Variant")
	c.Request.Header.Del("X-Magi-Contract-Version")
	c.Request.Header.Del("X-Magi-Contract-Variant")
	if strings.HasPrefix(c.ContentType(), "multipart/") {
		form := c.Request.MultipartForm
		if form == nil && (protocol == "openai-images" || protocol == "video-api") {
			// The distributor reads a replayable form, not Request.MultipartForm.
			parsed, err := common.ParseMultipartFormReusable(c)
			if err != nil {
				return intent, version, err
			}
			defer parsed.RemoveAll()
			form = parsed
		}
		if form != nil {
			fields := url.Values(form.Value)
			intent.Images = len(form.File["image"]) + len(form.File["image[]"]) + len(fields["image"]) + len(fields["image[]"])
			intent.Resolution, intent.Ratio = fields.Get("resolution"), fields.Get("aspect_ratio")
			intent.Effort = strings.ToLower(fields.Get("thinking_level"))
			intent.Watermark = fields.Get("watermark") == "true"
			if protocol == "video-api" {
				intent.Resolution = cmp.Or(intent.Resolution, fields.Get("video_resolution"))
				intent.Ratio = cmp.Or(intent.Ratio, fields.Get("ratio"))
				count := func(key string) int { return len(fields[key]) + len(form.File[key]) }
				if readFlatVideoIntent(&intent, fields.Get, count, ojson.Result{}) {
					return intent, version, nil
				}
				intent.Videos = videoSlotCount(count, "reference_videos", "input_video", "video_url", "video_urls", "videos")
				intent.Audios = videoSlotCount(count, "reference_audios", "audio_url", "audio_urls", "audios")
				intent.Images += videoSlotCount(count, "reference_images", "images", "image_url", "image_urls", "input_reference", "input_reference[image_url]")
				frames := len(fields["first_frame_url"]) + len(fields["last_frame_url"])
				intent.Images += frames
				switch {
				case frames > 1:
					intent.Mode = "frames"
				case frames == 1:
					intent.Mode = "image"
				case intent.Videos+intent.Audios+len(fields["reference_images"]) > 0:
					intent.Mode = "reference"
				}
			}
		}
		return intent, version, nil
	}
	if protocol == "gemini" || protocol == "google-images" {
		err := readGeminiContractIntent(c, &intent)
		return intent, version, err
	}
	storage, err := common.GetBodyStorage(c)
	if err != nil {
		return intent, version, err
	}
	if protocol == "openai-images" {
		fields, err := common.ReadBodyJSONFields(storage, "aspect_ratio", "resolution", "thinking_level", "watermark", "image", "images", "input_images")
		if err != nil {
			return intent, version, err
		}
		intent.Ratio, intent.Resolution = fields[0].String(), fields[1].String()
		intent.Effort, intent.Watermark = strings.ToLower(fields[2].String()), fields[3].Type == ojson.True
		for _, field := range fields[4:] {
			intent.Images += contractInputCount(field)
		}
		return intent, version, nil
	}
	if protocol == "chatCompletions" || protocol == "responses" || protocol == "messages" {
		err := readChatContractIntent(c, &intent)
		return intent, version, err
	}
	if protocol != "video-api" {
		return intent, version, nil
	}
	paths := []string{"magi_contract_version", "magi_video_mode", "aspect_ratio", "resolution", "seconds", "duration", "first_frame_url", "last_frame_url",
		"reference_images", "reference_videos", "reference_audios", "generate_audio", "camera_fixed", "watermark", "metadata.ratio", "metadata.resolution",
		"metadata.generate_audio", "metadata.camera_fixed", "metadata.watermark", "audio", "image", "input_reference", "image_end", "images", "ratio", "prompt_extend",
		"image_url", "img_url", "audio_url", "metadata.input.image_url", "metadata.input.img_url", "metadata.input.audio_url",
		"generateAudio", "enable_audio", "metadata.audio", "metadata.generateAudio", "metadata.sound",
		"metadata.content", "media", "metadata.input.media", "metadata.last_frame_image", "metadata.image_tail", "last_frame",
		"metadata.subject_reference", "metadata.action", "metadata.aspect_ratio",
		"input_video", "video_url", "video_urls", "videos", "audio_urls", "audios", "image_urls", "input_reference[image_url]", "video_resolution",
		"model", "mode", "duration_seconds", "duration_sec", "first_frame", "firstFrameUrl", "lastFrameUrl", "last_image_url",
		"referenceImages", "input_images", "referenceVideos", "input_videos", "video", "referenceAudios", "input_audios"}
	values, err := common.ReadBodyJSONFields(storage, paths...)
	if err != nil {
		return intent, version, err
	}
	first := func(indices ...int) string {
		for _, i := range indices {
			if values[i].Exists() && values[i].Type != ojson.Null {
				return values[i].String()
			}
		}
		return ""
	}
	count := func(i int) int { return contractInputCount(values[i]) }
	intent.Ratio, intent.Resolution = first(2, 14, 24, 45), first(3, 15)
	if protocol == "video-api" {
		if values[0].Exists() || values[1].Exists() {
			intent.StandardVideo = true
			if values[0].Type != ojson.String || first(0) == "" || (version != "" && first(0) != version) {
				return intent, version, common.NewMessage("Invalid model contract version")
			}
			version, intent.Mode = first(0), first(1)
		}
		if seconds := first(4, 5); seconds != "" {
			intent.Seconds, err = strconv.Atoi(seconds)
			if intent.StandardVideo && (err != nil || (intent.Seconds != -1 && intent.Seconds < 1)) {
				return intent, version, common.NewMessage("Invalid video duration")
			}
		}
		intent.Audio = values[11].Type == ojson.True || values[16].Type == ojson.True || values[19].Type == ojson.True
		intent.Camera = values[12].Type == ojson.True || values[17].Type == ojson.True
		intent.Watermark = values[13].Type == ojson.True || values[18].Type == ojson.True
		intent.Extend = values[25].Type == ojson.True
		intent.AudioSet, intent.CameraSet = values[11].Exists(), values[12].Exists()
		intent.WatermarkSet, intent.ExtendSet = values[13].Exists(), values[25].Exists()
		intent.Videos, intent.Audios = count(9), count(10)
		frames := count(6) + count(7)
		references := count(8)
		if !intent.StandardVideo {
			// The flat protocols accept repeated URL fields as JSON arrays or
			// multipart values. Only project counts, never stringify media.
			fields := make(map[string]ojson.Result)
			for i, key := range paths {
				if values[i].Exists() {
					fields[key] = values[i]
				}
			}
			get := func(key string) string { return fields[key].String() }
			slots := func(key string) int { return contractInputCount(fields[key]) }
			if readFlatVideoIntent(&intent, get, slots, fields["media"]) {
				return intent, version, nil
			}
			// The edit endpoint accepts a single input_video instead of reference_videos.
			intent.Resolution = first(3, 15, 54)
			intent.Videos += count(46) + count(47) + count(48) + count(49)
			intent.Audios += count(50) + count(51)
			references += count(52)
			intent.Images += count(52) + count(53)
			// Seedance and H3 nest roles in content; Wan uses type in a flat media list.
			// Count slots, not distinct URLs, and never count text parts as media.
			for _, list := range values[37:40] {
				for _, part := range list.Array() {
					switch cmp.Or(part.Get("role").String(), part.Get("type").String()) {
					case "first_frame", "last_frame", "image_url":
						frames++
						intent.Images++
					case "reference_image":
						references++
						intent.Images++
					case "reference_video", "video_url":
						intent.Videos++
					case "reference_audio", "audio_url":
						intent.Audios++
					}
				}
			}
			for _, entry := range values[43].Array() {
				n := contractInputCount(entry.Get("image"))
				references += n
				intent.Images += n
			}
			if first(40, 41, 42) != "" && count(7)+count(22) == 0 {
				intent.Images++
				frames = 2
			}
			// Native Wan speech uses two singular URLs. Metadata and top-level aliases
			// describe the same slots, not extra references or a soundtrack switch.
			if first(29, 26, 30, 27) != "" && count(20) == 0 {
				intent.Images++
			}
			if first(31, 28) != "" {
				intent.Audios++
			}
			for _, i := range []int{16, 19, 32, 33, 34, 35} {
				if values[i].Type == ojson.True || values[i].Type == ojson.False {
					intent.AudioSet = true
					intent.Audio = intent.Audio || values[i].Type == ojson.True
				}
			}
			if sound := strings.ToLower(first(36)); sound == "on" || sound == "off" {
				intent.AudioSet, intent.Audio = true, sound == "on"
			}
		}
		if intent.StandardVideo {
			refs := count(8) + intent.Videos + intent.Audios
			valid := (intent.Mode == "text" && frames+refs == 0) || (intent.Mode == "reference" && frames == 0 && refs != 0) ||
				(intent.Mode == "image" && count(6) == 1 && count(7)+refs == 0) ||
				(intent.Mode == "frames" && count(6) == 1 && count(7) == 1 && refs == 0)
			if !valid || count(20)+count(21)+count(22)+count(23) != 0 {
				return intent, version, common.NewMessage("Video inputs do not match the requested mode")
			}
		} else if frames > 1 || count(22) > 0 || first(44) == "first_tail_to_video" {
			intent.Mode = "frames"
		} else if frames == 1 || first(44) == "image_to_video" {
			intent.Mode = "image"
		} else if references+intent.Videos+intent.Audios > 0 || first(44) == "reference_to_video" {
			intent.Mode = "reference"
		}
	}
	intent.Images += count(6) + count(7) + count(8) + count(20) + count(21) + count(22) + count(23)
	return intent, version, nil
}

// Only interpret ambiguous native aliases for models with a known decoder.
// In particular, two unlabelled URLs are not evidence of a first/last pair.
func readFlatVideoIntent(intent *model.ContractIntent, get func(string) string, count func(string) int, media ojson.Result) bool {
	first, last := count("first_frame_url"), count("last_frame_url")
	refs := count("reference_images") + count("images")
	generic := count("image") + count("input_reference")
	duration := cmp.Or(get("duration"), get("seconds"), get("duration_seconds"))
	audio := get("generate_audio")
	var videos, audios int
	switch strings.ToLower(get("model")) {
	case "happywan-按条", "seedance-2-6-flash-速享", "kling-4.5-样片-16s-按条":
		first += generic + count("input_reference[image_url]")
		refs += count("image_urls") + count("image_url")
		for _, part := range media.Array() {
			switch part.Get("role").String() {
			case "first_frame":
				first++
			case "last_frame":
				last++
			case "reference_image":
				refs++
			case "reference_video":
				videos++
			case "reference_audio":
				audios++
			}
		}
	case "happywan", "happywan-prime", "happywan-视参免费":
		// Relay 808 treats even the singular input_reference as a reference.
		refs += generic + count("image_urls") + count("image_url")
		videos += count("video")
		audio = cmp.Or(audio, get("generateAudio"), get("audio"))
	case "happywan-特惠", "happywan-prime-特惠":
		// Orbis instead uses image_url for its first frame.
		first += videoSlotCount(count, "image_url", "first_frame", "firstFrameUrl")
		last += videoSlotCount(count, "last_frame", "lastFrameUrl", "last_image_url")
		refs += generic + videoSlotCount(count, "image_urls", "referenceImages", "input_images")
		videos += videoSlotCount(count, "referenceVideos", "input_videos", "video")
		audios += videoSlotCount(count, "referenceAudios", "input_audios")
		duration = cmp.Or(duration, get("duration_sec"))
		audio = cmp.Or(audio, get("generateAudio"), get("enable_audio"), get("audio"))
	case "gemini-omni-1.2":
		intent.Resolution = cmp.Or(intent.Resolution, get("video_resolution"))
		duration = cmp.Or(get("seconds"), get("duration"))
		refs += generic + count("input_reference[image_url]")
		// Holo permits an explicit mode, including r2v for one image.
		mode := get("mode")
		if mode == "i2v_fl" && refs == 2 {
			first, last, refs = 1, 1, 0
		} else if refs == 1 && (mode == "i2v" || (mode == "" && count("reference_images") == 0)) {
			first, refs = 1, 0
		}
	default:
		return false
	}
	intent.Seconds, _ = strconv.Atoi(strings.TrimSpace(duration))
	if audio == "true" || audio == "false" {
		intent.AudioSet, intent.Audio = true, audio == "true"
	}
	intent.Images = first + last + refs
	intent.Videos = videos + videoSlotCount(count, "reference_videos", "video_url", "video_urls", "videos")
	intent.Audios = audios + videoSlotCount(count, "reference_audios", "audio_url", "audio_urls", "audios")
	switch {
	case first > 0 && last > 0:
		intent.Mode = "frames"
	case first > 0:
		intent.Mode = "image"
	case refs+intent.Videos+intent.Audios > 0:
		intent.Mode = "reference"
	default:
		intent.Mode = "text"
	}
	return true
}

func videoSlotCount(count func(string) int, keys ...string) int {
	var total int
	for _, key := range keys {
		total += count(key)
	}
	return total
}

func contractInputCount(field ojson.Result) int {
	if field.IsArray() {
		return len(field.Array())
	}
	if field.Exists() && field.Type != ojson.Null {
		return 1
	}
	return 0
}

// Both messages.content and Responses input may be plain strings. Project only
// typed slots, never prompt text, URLs, base64 bytes or arbitrary tool arguments.
type contractImageSlots int

func (slots *contractImageSlots) UnmarshalJSON(raw []byte) error {
	*slots = 0
	if len(raw) == 0 || raw[0] != '[' {
		return nil
	}
	var parts []struct {
		Type    string             `json:"type"`
		Content contractImageSlots `json:"content"`
		Output  contractImageSlots `json:"output"`
	}
	if err := common.UnmarshalNoCopy(raw, &parts); err != nil {
		return err
	}
	for _, part := range parts {
		switch part.Type {
		case "image", "image_url", "input_image":
			*slots++
		case "", "message", "tool_result":
			*slots += part.Content
		case "function_call_output":
			*slots += part.Output
		}
	}
	return nil
}

func readChatContractIntent(c *gin.Context, intent *model.ContractIntent) error {
	type effort struct {
		Effort string `json:"effort"`
	}
	var body struct {
		Messages []struct {
			Content contractImageSlots `json:"content"`
		} `json:"messages"`
		Input           contractImageSlots `json:"input"`
		ReasoningEffort string             `json:"reasoning_effort"`
		Reasoning       effort             `json:"reasoning"`
		OutputConfig    effort             `json:"output_config"`
	}
	if err := common.UnmarshalBodyReusableNoCopy(c, &body); err != nil {
		return err
	}
	intent.Effort = strings.ToLower(cmp.Or(body.ReasoningEffort, body.Reasoning.Effort, body.OutputConfig.Effort))
	if intent.Protocol == "responses" {
		intent.Images = int(body.Input)
	} else {
		for _, msg := range body.Messages {
			intent.Images += int(msg.Content)
		}
	}
	return nil
}

// Project only part metadata. Decoding a full Gemini request here would keep a
// second copy of every inline file just to count reference slots.
func readGeminiContractIntent(c *gin.Context, intent *model.ContractIntent) error {
	type media struct {
		MIME  string `json:"mimeType"`
		Snake string `json:"mime_type"`
	}
	type image struct {
		Ratio      string `json:"aspectRatio"`
		RatioSnake string `json:"aspect_ratio"`
		Size       string `json:"imageSize"`
		SizeSnake  string `json:"image_size"`
	}
	type config struct {
		Image         *image                       `json:"imageConfig"`
		ImageSnake    *image                       `json:"image_config"`
		Thinking      *kitdto.GeminiThinkingConfig `json:"thinkingConfig"`
		ThinkingSnake *kitdto.GeminiThinkingConfig `json:"thinking_config"`
	}
	var body struct {
		Contents []struct {
			Parts []struct {
				Inline      *media `json:"inlineData"`
				InlineSnake *media `json:"inline_data"`
				File        *media `json:"fileData"`
				FileSnake   *media `json:"file_data"`
			} `json:"parts"`
		} `json:"contents"`
		Config      *config `json:"generationConfig"`
		ConfigSnake *config `json:"generation_config"`
	}
	if err := common.UnmarshalBodyReusableNoCopy(c, &body); err != nil {
		return err
	}
	if cfg := cmp.Or(body.Config, body.ConfigSnake); cfg != nil {
		if thinking := cmp.Or(cfg.Thinking, cfg.ThinkingSnake); thinking != nil {
			native, _, err := reasoning.FromGemini(&kitdto.GeminiChatRequest{GenerationConfig: kitdto.GeminiChatGenerationConfig{ThinkingConfig: thinking}})
			if err != nil {
				return err
			}
			intent.Effort = string(reasoning.EffectiveEffort(native))
		}
		if img := cmp.Or(cfg.Image, cfg.ImageSnake); img != nil {
			intent.Protocol = "google-images"
			intent.Ratio, intent.Resolution = cmp.Or(img.Ratio, img.RatioSnake), cmp.Or(img.Size, img.SizeSnake)
			// The native half-kilopixel wire enum omits the catalog's px suffix.
			if intent.Resolution == "512" {
				intent.Resolution = "512px"
			}
		}
	}
	for _, content := range body.Contents {
		for _, part := range content.Parts {
			file := cmp.Or(part.Inline, part.InlineSnake, part.File, part.FileSnake)
			if file == nil {
				continue
			}
			mime := strings.ToLower(cmp.Or(file.MIME, file.Snake))
			switch {
			case strings.HasPrefix(mime, "video/"):
				intent.Videos++
			case strings.HasPrefix(mime, "audio/"):
				intent.Audios++
			case mime == "" || strings.HasPrefix(mime, "image/"):
				intent.Images++
			}
		}
	}
	return nil
}

// Apply once, including the shared-endpoint preselection path. Only a new
// submission can acquire this filter: never reprice or reroute an accepted ID.
func applyModelContract(c *gin.Context, name, group string) bool {
	if c.Request.Method != http.MethodPost || name == "" || c.GetString(model.ContractVersionKey) != "" {
		return true
	}
	path := c.Request.URL.Path
	protocol, _ := model.ContractProtocol(path, false)
	if strings.HasSuffix(path, ":generateContent") || strings.HasSuffix(path, ":streamGenerateContent") {
		protocol = "gemini"
	}
	if protocol == "" {
		return true
	}
	declaration := model.ContractDeclarations()[name]
	if protocol != "video-api" && c.GetHeader("X-Magi-Contract-Version") == "" && c.GetHeader("X-Magi-Contract-Variant") == "" && declaration.Capabilities == nil && len(declaration.Variants) == 0 {
		return true
	}
	intent, version, err := contractIntent(c, protocol)
	if err != nil {
		abortWithOpenAiMessage(c, http.StatusBadRequest, "Invalid model request parameters")
		return false
	}
	// Keep historic native requests on the existing path when the operator
	// has not declared an execution contract. Standard clients always opt in.
	if intent.VariantID != "" && version == "" {
		abortWithOpenAiMessage(c, http.StatusBadRequest, "A model variant requires the current contract version")
		return false
	}
	if version == "" && declaration.Capabilities == nil && len(declaration.Variants) == 0 {
		return true
	}
	if common.GetContextKeyBool(c, constant.ContextKeyTokenModelLimitEnabled) {
		limits, _ := common.GetContextKeyType[map[string]bool](c, constant.ContextKeyTokenModelLimit)
		if !TokenModelLimitAllows(limits, name) {
			abortWithOpenAiMessage(c, http.StatusForbidden, "Model not allowed for this key")
			return false
		}
	}
	userGroup := common.GetContextKeyString(c, constant.ContextKeyUserGroup)
	groups := []string{group}
	if group == "auto" {
		groups = service.GetRequestAutoGroups(c, userGroup)
	}
	pricing, found := model.ContractPricing(name)
	if !found && version == "" {
		pricing, found = model.ContractPricing(ratio_setting.RoutingMatchModelName(name))
	}
	if !found {
		abortWithOpenAiMessage(c, http.StatusConflict, "Model contract unavailable; refresh the model catalog")
		return false
	}
	preferences, _ := common.GetContextKeyType[kitdto.UserSetting](c, constant.ContextKeyUserSetting)
	view := pricing.ScopedContract(groups, userGroup, declaration, operation_setting.SelfUseModeEnabled || preferences.AcceptUnsetRatioModel)
	if view.Version == "" || (version != "" && version != view.Version) {
		abortWithOpenAiMessage(c, http.StatusConflict, "Model capabilities or pricing changed; refresh and confirm again")
		return false
	}
	if protocol == "gemini" && intent.Protocol == protocol {
		for _, variant := range view.Variants {
			if variant.Protocol == "google-images" {
				intent.Protocol = variant.Protocol
				break
			}
		}
	}
	eligible := view.MatchingChannels(intent)
	if len(eligible) == 0 {
		abortWithOpenAiMessage(c, http.StatusBadRequest, "No eligible route supports this combination of model parameters and inputs")
		return false
	}
	c.Set(model.ContractVersionKey, view.Version)
	service.GetChannelConstraints(c).AddFilter(dto.ChannelFilter{Kind: dto.FilterModelContract, ContractChannels: eligible, ContractGroup: group})
	return true
}
