package console_setting

import (
	"slices"
	"strings"
	"unicode/utf8"
)

// ModelCapabilities is the public client contract. A nil field inherits its
// default; a zero reference limit or false switch explicitly disables it.
type ModelCapabilities struct {
	Efforts       []string `json:"efforts,omitempty"`
	DefaultEffort string   `json:"default_effort,omitempty"`
	AspectRatios  []string `json:"aspect_ratios,omitempty"`
	Resolutions   []string `json:"resolutions,omitempty"`
	Durations     []int    `json:"durations,omitempty"`
	Modes         []string `json:"modes,omitempty"`
	MinImages     *int     `json:"min_images,omitempty"`
	MinAudios     *int     `json:"min_audios,omitempty"`
	MaxImages     *int     `json:"max_images,omitempty"`
	MaxVideos     *int     `json:"max_videos,omitempty"`
	MaxAudios     *int     `json:"max_audios,omitempty"`
	MaxReferences *int     `json:"max_references,omitempty"`
	MaxVideoAudio *int     `json:"max_video_audio_references,omitempty"`
	NativeAudio   *bool    `json:"native_audio,omitempty"`
	AudioRequired *bool    `json:"audio_required,omitempty"`
	CameraFixed   *bool    `json:"camera_fixed,omitempty"`
	Watermark     *bool    `json:"watermark,omitempty"`
	PromptExtend  *bool    `json:"prompt_extend,omitempty"`
	SmartDuration *bool    `json:"smart_duration,omitempty"`
	CustomPixels  *bool    `json:"custom_pixels,omitempty"`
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

func validCapabilities(c *ModelCapabilities) bool {
	if c == nil {
		return true
	}
	for _, values := range [][]string{c.Efforts, c.AspectRatios, c.Resolutions, c.Modes} {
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
