package console_setting

import (
	"math"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"
)

// ModelCapabilities is the public client contract. A nil field inherits its
// default; a zero reference limit or false switch explicitly disables it.
type ModelCapabilities struct {
	Voices            []string `json:"voices,omitempty"`
	DefaultVoice      string   `json:"default_voice,omitempty"`
	MinSpeed          float64  `json:"min_speed,omitempty"`
	MaxSpeed          float64  `json:"max_speed,omitempty"`
	DefaultSpeed      float64  `json:"default_speed,omitempty"`
	VoiceInstructions *bool    `json:"voice_instructions,omitempty"`
	ImageProfile      string   `json:"image_profile,omitempty"`
	ReferenceRoute    string   `json:"reference_route,omitempty"`
	ReferenceInput    string   `json:"reference_input,omitempty"`
	MaxReferenceBytes int      `json:"max_reference_bytes,omitempty"`
	MaxPromptLength   int      `json:"max_prompt_length,omitempty"`
	MaxOutputs        int      `json:"max_outputs,omitempty"`
	// A verified creation policy, not a lower wire limit for explicit API calls.
	IndependentImageRequests bool `json:"independent_image_requests,omitempty"`
	// Computed per offer: at least one route rejects the field, even when false.
	OmitDefaultWatermark bool `json:"omit_default_watermark,omitempty"`
	// Computed only when a group has different output limits for exact
	// pixels and named tiers. It cannot be supplied by a docs override.
	ImageOutputLimits    map[string]int `json:"image_output_limits,omitempty"`
	Mask                 *bool          `json:"mask,omitempty"`
	SequentialGeneration *bool          `json:"sequential_generation,omitempty"`
	MaxLayers            *int           `json:"max_layers,omitempty"`
	MinPixels            int            `json:"min_pixels,omitempty"`
	MaxPixels            int            `json:"max_pixels,omitempty"`
	PixelMultiple        int            `json:"pixel_multiple,omitempty"`
	MaxEdge              int            `json:"max_edge,omitempty"`
	MaxAspectRatio       float64        `json:"max_aspect_ratio,omitempty"`
	// The input tariff is published by the gateway, never a request parameter.
	ReferenceImagePrice float64  `json:"reference_image_price,omitempty"`
	FreeReferenceImages int      `json:"free_reference_images,omitempty"`
	Qualities           []string `json:"qualities,omitempty"`
	OutputFormats       []string `json:"output_formats,omitempty"`
	Backgrounds         []string `json:"backgrounds,omitempty"`
	Complexities        []string `json:"complexities,omitempty"`
	DefaultQuality      string   `json:"default_quality,omitempty"`
	DefaultOutputFormat string   `json:"default_output_format,omitempty"`
	DefaultBackground   string   `json:"default_background,omitempty"`
	DefaultComplexity   string   `json:"default_complexity,omitempty"`
	DefaultResolution   string   `json:"default_resolution,omitempty"`
	DefaultAspectRatio  string   `json:"default_aspect_ratio,omitempty"`
	DefaultDuration     int      `json:"default_duration,omitempty"`
	DefaultAudio        *bool    `json:"default_audio,omitempty"`
	Efforts             []string `json:"efforts,omitempty"`
	DefaultEffort       string   `json:"default_effort,omitempty"`
	AspectRatios        []string `json:"aspect_ratios,omitempty"`
	Resolutions         []string `json:"resolutions,omitempty"`
	Durations           []int    `json:"durations,omitempty"`
	Modes               []string `json:"modes,omitempty"`
	MinImages           *int     `json:"min_images,omitempty"`
	MinAudios           *int     `json:"min_audios,omitempty"`
	MaxImages           *int     `json:"max_images,omitempty"`
	MaxVideos           *int     `json:"max_videos,omitempty"`
	// Upload limits and billable seconds are independent decoder properties.
	MaxReferenceVideoSeconds int    `json:"max_reference_video_seconds,omitempty"`
	ReferenceVideoBillingCap string `json:"reference_video_billing_cap,omitempty"`
	MaxAudios                *int   `json:"max_audios,omitempty"`
	MaxReferences            *int   `json:"max_references,omitempty"`
	MaxVideoAudio            *int   `json:"max_video_audio_references,omitempty"`
	NativeAudio              *bool  `json:"native_audio,omitempty"`
	AudioRequired            *bool  `json:"audio_required,omitempty"`
	CameraFixed              *bool  `json:"camera_fixed,omitempty"`
	Watermark                *bool  `json:"watermark,omitempty"`
	PromptExtend             *bool  `json:"prompt_extend,omitempty"`
	SmartDuration            *bool  `json:"smart_duration,omitempty"`
	CustomPixels             *bool  `json:"custom_pixels,omitempty"`
}

// ChannelID is an administrator-only selector. Neither it nor a plugin key is
// part of an application catalog or public documentation response.
type DocsModelVariant struct {
	Group        string             `json:"group,omitempty"`
	Protocol     string             `json:"protocol,omitempty"`
	ChannelID    int                `json:"channel_id,omitempty"`
	VideoProfile string             `json:"video_profile,omitempty"`
	Summary      string             `json:"summary,omitempty"`
	Capabilities *ModelCapabilities `json:"capabilities,omitempty"`
}

func (v DocsModelVariant) specificity() int {
	weight := 0
	if v.Group != "" {
		weight++
	}
	if v.Protocol != "" {
		weight += 2
	}
	if v.VideoProfile != "" {
		weight += 4
	}
	if v.ChannelID > 0 {
		weight += 8
	}
	return weight
}

// ValidImagePixels checks the public WxH bounds without ever multiplying two
// unbounded input integers. Preset tier names are handled by the caller.
func (c ModelCapabilities) ValidImagePixels(size string) bool {
	w, h, ok := strings.Cut(size, "x")
	if !ok || c.CustomPixels == nil || !*c.CustomPixels || c.MaxPixels <= 0 {
		return false
	}
	width, errW := strconv.ParseUint(w, 10, 32)
	height, errH := strconv.ParseUint(h, 10, 32)
	step := uint64(max(1, c.PixelMultiple))
	return errW == nil && errH == nil && width > 0 && height > 0 && w[0] != '0' && h[0] != '0' && width*height >= uint64(c.MinPixels) && width*height <= uint64(c.MaxPixels) &&
		width%step == 0 && height%step == 0 && (c.MaxEdge == 0 || max(width, height) <= uint64(c.MaxEdge)) &&
		(c.MaxAspectRatio == 0 || float64(max(width, height)) <= c.MaxAspectRatio*float64(min(width, height)))
}

// EditPixels keeps an exact source when possible. Only automatic edits may
// rescale to the area/edge bounds, then snap to neighboring grid points. An
// incompatible aspect ratio needs user input, never a hidden crop or stretch.
func (c ModelCapabilities) EditPixels(width, height int, mask bool) (string, bool) {
	if width < 1 || height < 1 || c.MaxPixels <= 0 || c.CustomPixels == nil || !*c.CustomPixels {
		return "", false
	}
	pixels := func(w, h int) string { return strconv.Itoa(w) + "x" + strconv.Itoa(h) }
	original := pixels(width, height)
	if c.ValidImagePixels(original) {
		return original, true
	}
	if mask || c.MaxAspectRatio > 0 && float64(max(width, height)) > c.MaxAspectRatio*float64(min(width, height)) {
		return "", false
	}
	area := float64(width) * float64(height)
	scale := min(max(1, math.Sqrt(float64(c.MinPixels)/area)), math.Sqrt(float64(c.MaxPixels)/area))
	if c.MaxEdge > 0 {
		scale = min(scale, float64(c.MaxEdge)/float64(max(width, height)))
	}
	step := max(1, c.PixelMultiple)
	neighbors := func(n int) [2]int {
		target := float64(n) * scale / float64(step)
		nearest := math.Round(target)
		next := nearest + 1
		if nearest > target {
			next = nearest - 1
		}
		return [2]int{int(nearest) * step, int(next) * step}
	}
	for _, w := range neighbors(width) {
		for _, h := range neighbors(height) {
			if size := pixels(w, h); c.ValidImagePixels(size) {
				return size, true
			}
		}
	}
	return "", false
}

func validCapabilities(c *ModelCapabilities) bool {
	if c == nil {
		return true
	}
	if c.PixelMultiple < 0 || c.PixelMultiple > 65536 || c.MaxEdge < 0 || c.MaxEdge > 999999 || c.MaxAspectRatio != 0 && (c.MaxAspectRatio < 1 || c.MaxAspectRatio > 1000) {
		return false
	}
	// Documentation overrides may not redefine decoder metering or tariffs.
	if c.IndependentImageRequests || c.OmitDefaultWatermark || c.ImageOutputLimits != nil || c.MaxReferenceVideoSeconds != 0 || c.ReferenceVideoBillingCap != "" || c.ReferenceImagePrice != 0 || c.FreeReferenceImages != 0 || c.MinPixels < 0 || c.MaxPixels < 0 || (c.MaxPixels > 0 && c.MinPixels > c.MaxPixels) ||
		(c.MaxLayers != nil && (*c.MaxLayers < 0 || *c.MaxLayers == 1 || *c.MaxLayers > 128)) || c.MaxReferenceBytes < 0 || (c.ReferenceInput != "" && c.ReferenceInput != "inline-image") ||
		c.MaxPromptLength < 0 || c.MaxPromptLength > 1_000_000 || c.MaxOutputs < 0 || c.MaxOutputs > 128 || c.DefaultDuration < 0 || c.DefaultDuration > 300 ||
		!isValidDocsSingleLine(c.ImageProfile, 80) || !slices.Contains([]string{"", "auto", "always-edits", "always-generations"}, c.ReferenceRoute) {
		return false
	}
	if c.Voices != nil && (len(c.Voices) == 0 || len(c.Voices) > 100) {
		return false
	}
	for i, voice := range c.Voices {
		if voice == "" || !isValidDocsSingleLine(voice, 256) || strings.TrimSpace(voice) != voice || slices.Contains(c.Voices[:i], voice) {
			return false
		}
	}
	if c.DefaultVoice != "" && (!isValidDocsSingleLine(c.DefaultVoice, 256) || strings.TrimSpace(c.DefaultVoice) != c.DefaultVoice || (c.Voices != nil && !slices.Contains(c.Voices, c.DefaultVoice))) {
		return false
	}
	for _, n := range []float64{c.MinSpeed, c.MaxSpeed, c.DefaultSpeed} {
		if n < 0 || math.IsNaN(n) || math.IsInf(n, 0) {
			return false
		}
	}
	for _, field := range []struct {
		value   string
		choices []string
	}{
		{c.DefaultResolution, c.Resolutions}, {c.DefaultAspectRatio, c.AspectRatios}, {c.DefaultQuality, c.Qualities},
		{c.DefaultOutputFormat, c.OutputFormats}, {c.DefaultBackground, c.Backgrounds}, {c.DefaultComplexity, c.Complexities},
	} {
		if field.value != "" && (!isValidDocsSingleLine(field.value, 40) || strings.TrimSpace(field.value) != field.value || (field.choices != nil && !slices.Contains(field.choices, field.value))) {
			return false
		}
	}
	if c.DefaultDuration != 0 && c.Durations != nil && !slices.Contains(c.Durations, c.DefaultDuration) {
		return false
	}
	for _, values := range [][]string{c.Efforts, c.AspectRatios, c.Resolutions, c.Modes, c.Qualities, c.OutputFormats, c.Backgrounds, c.Complexities} {
		if values == nil {
			continue
		}
		if len(values) == 0 || len(values) > 100 {
			return false
		}
		for i, value := range values {
			if value == "" || !isValidDocsSingleLine(value, 40) || strings.TrimSpace(value) != value || slices.Contains(values[:i], value) {
				return false
			}
		}
	}
	for _, mode := range c.Modes {
		if !slices.Contains([]string{"text", "image", "frames", "reference"}, mode) {
			return false
		}
	}
	for _, effort := range c.Efforts {
		if !slices.Contains([]string{"none", "minimal", "low", "medium", "high", "xhigh", "max"}, effort) {
			return false
		}
	}
	if c.DefaultEffort != "" && !slices.Contains(c.Efforts, c.DefaultEffort) {
		return false
	}
	if c.Durations != nil && (len(c.Durations) == 0 || len(c.Durations) > 300) {
		return false
	}
	for i, seconds := range c.Durations {
		if seconds < 1 || seconds > 300 || slices.Contains(c.Durations[:i], seconds) {
			return false
		}
	}
	for _, limit := range []*int{c.MinImages, c.MinAudios, c.MaxImages, c.MaxVideos, c.MaxAudios, c.MaxReferences, c.MaxVideoAudio} {
		if limit != nil && (*limit < 0 || *limit > 150) {
			return false
		}
	}
	return c.MediaLimitsConsistent()
}

// MediaLimitsConsistent also checks the effective bounds after a channel or
// combination narrows a declaration that was valid on its own.
func (c *ModelCapabilities) MediaLimitsConsistent() bool {
	if (c.MaxSpeed > 0 && c.MinSpeed > c.MaxSpeed) || (c.DefaultSpeed > 0 && (c.DefaultSpeed < c.MinSpeed || c.MaxSpeed > 0 && c.DefaultSpeed > c.MaxSpeed)) {
		return false
	}
	if c.AudioRequired != nil && *c.AudioRequired && c.NativeAudio != nil && !*c.NativeAudio {
		return false
	}
	required := 0
	if c.MinImages != nil {
		if c.MaxImages != nil && *c.MinImages > *c.MaxImages {
			return false
		}
		required += *c.MinImages
	}
	if c.MinAudios != nil {
		if (c.MaxAudios != nil && *c.MinAudios > *c.MaxAudios) || (c.MaxVideoAudio != nil && *c.MinAudios > *c.MaxVideoAudio) {
			return false
		}
		required += *c.MinAudios
	}
	return c.MaxReferences == nil || required <= *c.MaxReferences
}

func normalizeModelVariants(item *DocsModelOverride, validateEffective bool) bool {
	if !validCapabilities(item.Capabilities) || len(item.Variants) > 120 {
		return false
	}
	type selector struct {
		group, protocol, profile string
		channel                  int
	}
	seen := make(map[selector]bool)
	for i := range item.Variants {
		v := &item.Variants[i]
		v.Group, v.Protocol = strings.TrimSpace(v.Group), strings.TrimSpace(v.Protocol)
		v.VideoProfile, v.Summary = strings.TrimSpace(v.VideoProfile), strings.TrimSpace(v.Summary)
		key := selector{v.Group, v.Protocol, v.VideoProfile, v.ChannelID}
		if seen[key] || v.specificity() == 0 || v.ChannelID < 0 || v.Group == "auto" || !isValidDocsSingleLine(v.Group, 64) ||
			!isValidDocsSingleLine(v.VideoProfile, 64) || utf8.RuneCountInString(v.Summary) > 600 || !validCapabilities(v.Capabilities) ||
			!slices.Contains([]string{"", "chatCompletions", "responses", "messages", "gemini", "openai-images", "google-images", "video-api", "audio-speech"}, v.Protocol) {
			return false
		}
		seen[key] = true
	}
	slices.SortStableFunc(item.Variants, func(a, b DocsModelVariant) int { return a.specificity() - b.specificity() })
	return !validateEffective || consistentOverrideLimits(item.Capabilities, item.Variants, 0)
}

// A group rule and a protocol rule can both apply without an explicit combined
// selector. Partition by matching values plus the wildcard case, preserving
// specificity order so an explicit exception can resolve the intersection.
func consistentOverrideLimits(base *ModelCapabilities, rules []DocsModelVariant, dimension int) bool {
	if dimension == 4 || len(rules) <= 1 {
		var effective ModelCapabilities
		effective.Apply(base)
		for _, rule := range rules {
			effective.Apply(rule.Capabilities)
		}
		return effective.MediaLimitsConsistent()
	}
	key := func(v DocsModelVariant) any {
		switch dimension {
		case 0:
			if v.VideoProfile != "" {
				return "video-api"
			}
			return v.Protocol
		case 1:
			return v.VideoProfile
		case 2:
			return v.Group
		default:
			return v.ChannelID
		}
	}
	wildcard := key(DocsModelVariant{})
	values := map[any]bool{wildcard: true}
	for _, rule := range rules {
		values[key(rule)] = true
	}
	if len(values) == 1 {
		return consistentOverrideLimits(base, rules, dimension+1)
	}
	matching := make([]DocsModelVariant, 0, len(rules))
	for value := range values {
		matching = matching[:0]
		for _, rule := range rules {
			if k := key(rule); k == wildcard || k == value {
				matching = append(matching, rule)
			}
		}
		if !consistentOverrideLimits(base, matching, dimension+1) {
			return false
		}
	}
	return true
}

// Apply overrides the declared dimensions only. Cached declarations are never mutated.
func (c *ModelCapabilities) Apply(p *ModelCapabilities) {
	if p == nil {
		return
	}
	if p.Voices != nil {
		c.Voices = p.Voices
	}
	if p.DefaultVoice != "" {
		c.DefaultVoice = p.DefaultVoice
	}
	if p.MinSpeed > 0 {
		c.MinSpeed = p.MinSpeed
	}
	if p.MaxSpeed > 0 {
		c.MaxSpeed = p.MaxSpeed
	}
	if p.DefaultSpeed > 0 {
		c.DefaultSpeed = p.DefaultSpeed
	}
	if p.VoiceInstructions != nil {
		c.VoiceInstructions = p.VoiceInstructions
	}
	if p.ImageProfile != "" {
		c.ImageProfile = p.ImageProfile
	}
	if p.ReferenceRoute != "" {
		c.ReferenceRoute = p.ReferenceRoute
	}
	if p.ReferenceInput != "" {
		c.ReferenceInput = p.ReferenceInput
	}
	if p.MaxReferenceBytes > 0 {
		c.MaxReferenceBytes = p.MaxReferenceBytes
	}
	if p.MaxPromptLength > 0 {
		c.MaxPromptLength = p.MaxPromptLength
	}
	if p.MaxOutputs > 0 {
		c.MaxOutputs = p.MaxOutputs
	}
	if p.IndependentImageRequests {
		c.IndependentImageRequests = true
	}
	if p.Mask != nil {
		c.Mask = p.Mask
	}
	if p.SequentialGeneration != nil {
		c.SequentialGeneration = p.SequentialGeneration
	}
	if p.MaxLayers != nil {
		c.MaxLayers = p.MaxLayers
	}
	if p.MinPixels > 0 {
		c.MinPixels = p.MinPixels
	}
	if p.PixelMultiple > 0 {
		c.PixelMultiple = p.PixelMultiple
	}
	if p.MaxEdge > 0 {
		c.MaxEdge = p.MaxEdge
	}
	if p.MaxAspectRatio > 0 {
		c.MaxAspectRatio = p.MaxAspectRatio
	}
	if p.MaxPixels > 0 {
		c.MaxPixels = p.MaxPixels
	}
	if p.ReferenceImagePrice > 0 {
		c.ReferenceImagePrice, c.FreeReferenceImages = p.ReferenceImagePrice, p.FreeReferenceImages
	}
	if p.Qualities != nil {
		c.Qualities = p.Qualities
	}
	if p.OutputFormats != nil {
		c.OutputFormats = p.OutputFormats
	}
	if p.Backgrounds != nil {
		c.Backgrounds = p.Backgrounds
	}
	if p.Complexities != nil {
		c.Complexities = p.Complexities
	}
	if p.DefaultQuality != "" {
		c.DefaultQuality = p.DefaultQuality
	}
	if p.DefaultOutputFormat != "" {
		c.DefaultOutputFormat = p.DefaultOutputFormat
	}
	if p.DefaultBackground != "" {
		c.DefaultBackground = p.DefaultBackground
	}
	if p.DefaultComplexity != "" {
		c.DefaultComplexity = p.DefaultComplexity
	}
	if p.DefaultResolution != "" {
		c.DefaultResolution = p.DefaultResolution
	}
	if p.DefaultAspectRatio != "" {
		c.DefaultAspectRatio = p.DefaultAspectRatio
	}
	if p.DefaultDuration != 0 {
		c.DefaultDuration = p.DefaultDuration
	}
	if p.DefaultAudio != nil {
		c.DefaultAudio = p.DefaultAudio
	}
	if p.Efforts != nil {
		c.Efforts, c.DefaultEffort = p.Efforts, p.DefaultEffort
	}
	if p.AspectRatios != nil {
		c.AspectRatios = p.AspectRatios
	}
	if p.Resolutions != nil {
		c.Resolutions = p.Resolutions
	}
	if p.Durations != nil {
		c.Durations = p.Durations
	}
	if p.Modes != nil {
		c.Modes = p.Modes
	}
	if p.MinImages != nil {
		c.MinImages = p.MinImages
	}
	if p.MinAudios != nil {
		c.MinAudios = p.MinAudios
	}
	if p.MaxImages != nil {
		c.MaxImages = p.MaxImages
	}
	if p.MaxVideos != nil {
		c.MaxVideos = p.MaxVideos
	}
	if p.MaxAudios != nil {
		c.MaxAudios = p.MaxAudios
	}
	if p.MaxReferences != nil {
		c.MaxReferences = p.MaxReferences
	}
	if p.MaxVideoAudio != nil {
		c.MaxVideoAudio = p.MaxVideoAudio
	}
	if p.NativeAudio != nil {
		c.NativeAudio = p.NativeAudio
	}
	if p.AudioRequired != nil {
		c.AudioRequired = p.AudioRequired
	}
	if p.CameraFixed != nil {
		c.CameraFixed = p.CameraFixed
	}
	if p.Watermark != nil {
		c.Watermark = p.Watermark
	}
	if p.PromptExtend != nil {
		c.PromptExtend = p.PromptExtend
	}
	if p.SmartDuration != nil {
		c.SmartDuration = p.SmartDuration
	}
	if p.CustomPixels != nil {
		c.CustomPixels = p.CustomPixels
	}
}
