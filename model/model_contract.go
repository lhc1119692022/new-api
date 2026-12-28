package model

import (
	"cmp"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"slices"
	"strconv"
	"strings"
	"sync"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
)

const ContractVersionKey = "magi_verified_model_contract"

// Generated from the official creation forms and the factory plugin inventory.
// Live operator configuration overlays these defaults without a rebuild.
//
//go:embed creation_defaults.json
var creationDefaultsJSON []byte

type videoCombination struct {
	console_setting.ModelCapabilities
	RatioLocked bool `json:"ratio_locked,omitempty"`
}

type creationDefault struct {
	console_setting.ModelCapabilities
	ReferenceRoute string             `json:"reference_route"`
	DurationSource string             `json:"duration_source"`
	RatioLocked    bool               `json:"ratio_locked"`
	Combinations   []videoCombination `json:"combinations"`
}

var creationDefaults = func() map[string]creationDefault {
	var rows map[string]creationDefault
	if err := common.Unmarshal(creationDefaultsJSON, &rows); err != nil {
		panic(err)
	}
	return rows
}()

func imageContractDefault(name, group string) creationDefault {
	for _, id := range []string{name, strings.TrimPrefix(strings.ToLower(name), "gemini-")} {
		if profile, ok := creationDefaults["image:"+group+":"+id]; ok {
			return profile
		}
		if profile, ok := creationDefaults["image:"+id]; ok {
			return profile
		}
	}
	return creationDefault{}
}

// Only the resolved public projection crosses the wire. The channel membership
// used by the selector stays private, even for a single eligible channel.
type ModelContract struct {
	Version  string                 `json:"version"`
	Variants []ModelContractVariant `json:"variants"`
	routes   []contractRoute
}

type ModelContractVariant struct {
	VariantID      string                            `json:"variant_id,omitempty"`
	Group          string                            `json:"group"`
	Protocol       string                            `json:"protocol"`
	Category       string                            `json:"category"`
	Endpoints      []string                          `json:"endpoints"`
	VideoProfile   string                            `json:"video_profile,omitempty"`
	NativeOnly     bool                              `json:"native_only,omitempty"`
	DurationSource string                            `json:"duration_source,omitempty"`
	RatioLocked    bool                              `json:"ratio_locked,omitempty"`
	Summary        string                            `json:"summary,omitempty"`
	Capabilities   console_setting.ModelCapabilities `json:"capabilities"`
}

type contractRoute struct {
	ModelContractVariant
	channelID    int
	price        string
	priced       bool
	plugin       string
	tiers        []string
	inlineRef    bool
	combinations []videoCombination
	videoLimits  console_setting.ModelCapabilities
}

type contractBinding struct {
	settings     dto.ChannelSettings
	mapping      map[string]string
	pluginConfig []byte
}

// contractIndex shares the lifetime and lock of pricingMap. A request never
// needs to scan the full pricing catalog or query one channel per model.
var contractIndex map[string]int

func ContractDeclarations() map[string]console_setting.DocsModelOverride {
	items := console_setting.GetDocsConfig().ModelOverrides
	out := make(map[string]console_setting.DocsModelOverride, len(items))
	for _, item := range items {
		out[item.ModelID] = item
	}
	return out
}

func ContractPricing(name string) (Pricing, bool) {
	updatePricingLock.Lock()
	defer updatePricingLock.Unlock()
	ensurePricingLocked()
	index, ok := contractIndex[name]
	if !ok {
		return Pricing{}, false
	}
	return pricingMap[index], true
}

func contractDigest(value any) string {
	data, err := common.Marshal(value)
	if err != nil {
		return ""
	}
	hash := sha256.Sum256(data)
	return hex.EncodeToString(hash[:16])
}

// ContractProtocol maps client endpoints, not supplier names. The Gemini
// generateContent endpoint can serve either text or a native image model.
func ContractProtocol(endpoint string, image bool) (string, string) {
	switch endpoint {
	case "openai", "/v1/chat/completions", "/pg/chat/completions":
		return "chatCompletions", "text"
	case "openai-response", "/v1/responses":
		return "responses", "text"
	case "anthropic", "/v1/messages":
		return "messages", "text"
	case "gemini", "/v1beta/models/{model}:generateContent":
		if image {
			return "google-images", "image"
		}
		return "gemini", "text"
	case "image-generation", "image-edit", "image-edits", "/v1/images/generations", "/v1/images/edits":
		return "openai-images", "image"
	case "openai-video", "text-to-video", "image-to-video", "/v1/videos", "/v1/video/generations":
		return "video-api", "video"
	case "speech", "tts", "audio-speech", "/v1/audio/speech":
		return "audio-speech", "audio"
	}
	return "", ""
}

func contractVideoTags(tags string) (caps console_setting.ModelCapabilities) {
	_, declaration := SplitModelDeclarations(tags)
	for part := range strings.SplitSeq(strings.TrimPrefix(declaration, "@mr:vcap:v1="), ";") {
		key, value, ok := strings.Cut(part, ":")
		if !ok {
			continue
		}
		n, _ := strconv.Atoi(value)
		switch key {
		case "m":
			for mode := range strings.SplitSeq(value, "+") {
				switch mode {
				case "t2v":
					caps.Modes = append(caps.Modes, "text")
				case "i2v":
					caps.Modes = append(caps.Modes, "image", "frames")
				case "ref2v":
					caps.Modes = append(caps.Modes, "reference")
				}
			}
		case "r":
			caps.Resolutions = strings.Split(strings.ToLower(value), "+")
		case "a":
			caps.AspectRatios = strings.Split(value, "+")
		case "d":
			lo, hi, interval := strings.Cut(value, "-")
			start, _ := strconv.Atoi(lo)
			end := start
			if interval {
				end, _ = strconv.Atoi(hi)
				if end == 0 {
					end = 300
				}
			}
			for sec := max(start, 1); sec <= end; sec++ {
				caps.Durations = append(caps.Durations, sec)
			}
		case "ri":
			caps.MaxImages = &n
		case "rv":
			caps.MaxVideos = &n
		case "ra":
			caps.MaxAudios = &n
		case "au":
			caps.NativeAudio = common.GetPointer(false)
		case "cf":
			caps.CameraFixed = common.GetPointer(false)
		case "sd":
			caps.SmartDuration = common.GetPointer(false)
		}
	}
	return caps
}

// NativeVideoTool identifies source editing and processing operations. Their
// native forms can share /v1/videos, but a standard generation cannot encode them.
func NativeVideoTool(names ...string) bool {
	for _, name := range names {
		switch strings.TrimPrefix(name, "kivo-") {
		case "erase-subtitles", "video-upscale", "video-edit", "video-extend", "relayvsr-upscale", "MiniMax-H3-upscale", "MiniMax-H3-motion", "seed-audio-1-5-video", "gemini-omni-1.2-edit":
			return true
		}
	}
	return false
}

// A task endpoint belongs to the first bound candidate in the pinned registry
// order, just like pinnedEndpointCandidateForChannel. An installed plugin is
// not evidence that this channel can execute it.
func boundContractPlugin(g *jsplugin.RoutingGeneration, a AbilityWithChannel, binding contractBinding, name, path string) *jsplugin.LoadedPlugin {
	for _, candidate := range g.LookupEndpointCandidates("POST", path, name) {
		provider := candidate.Plugin
		if provider == nil {
			continue
		}
		bound := slices.Contains(provider.Meta.ChannelTypes, a.ChannelType)
		if a.ChannelType == constant.ChannelTypeNewAPI || a.ChannelType == constant.ChannelTypeTaskPlugin {
			bound = binding.settings.BindsTaskPlugin(provider.Meta.Key)
		}
		if bound {
			return provider
		}
	}
	return nil
}

// Mirror the driver's channel context. Only public effects of the switches
// are retained, never a plugin config, route name or upstream credential.
func videoChannelLimits(provider *jsplugin.LoadedPlugin, kind int, binding contractBinding, name string) (limits console_setting.ModelCapabilities) {
	var config struct {
		SeedanceTextOnly *bool `json:"seedanceTextOnly"`
		TextOnly         *bool `json:"textOnly"`
		KlingLong        bool  `json:"klingLong"`
	}
	if kind == constant.ChannelTypeTaskPlugin && provider.Meta.ChannelConfig != nil {
		_ = common.Unmarshal(provider.ChannelConfigFor(binding.pluginConfig), &config)
	}
	textOnly := false
	switch provider.Meta.Key {
	case "relay-808":
		switch name {
		case "seedance-2-6-flash-特惠", "seedance-2-6-720p-按条-特惠", "seedance-2-6-轻享", "seedance-2-6-畅享":
			textOnly = config.SeedanceTextOnly == nil || *config.SeedanceTextOnly
		}
	case "orbis-video":
		if name == "magi-2" || name == "kling-4.5" {
			limits.NativeAudio = common.GetPointer(false)
		}
	case "sora", "hailuo", "google", "jimeng", "holo-omni":
		limits.NativeAudio = common.GetPointer(false)
	case "kling":
		if name != "kling-v3" && name != "kling-v2-6" {
			limits.NativeAudio = common.GetPointer(false)
		}
	case "yy-video":
		limits.NativeAudio = common.GetPointer(false)
		textOnly = config.TextOnly == nil || *config.TextOnly
		if name == "kling-4.5-1080p-按条" && !config.KlingLong {
			limits.Durations = []int{10}
		}
	}
	if textOnly {
		limits.Modes = []string{"text"}
		limits.MaxImages, limits.MaxVideos, limits.MaxAudios, limits.MaxReferences = common.GetPointer(0), common.GetPointer(0), common.GetPointer(0), common.GetPointer(0)
		limits.SmartDuration = common.GetPointer(false)
	}
	return limits
}

func buildContractRoutes(abilities []AbilityWithChannel, bindings map[int]contractBinding, configs map[int]*dto.AdvancedCustomConfig, metadata map[string]*Model, g *jsplugin.RoutingGeneration) map[string][]contractRoute {
	result := make(map[string][]contractRoute)
	for _, a := range abilities {
		binding, ok := bindings[a.ChannelId]
		meta := metadata[a.Model]
		if !ok || meta == nil || meta.Status != 1 || a.Group == "" {
			continue
		}
		mapped, cycle := FollowChannelModelMapping(binding.mapping, a.Model)
		if cycle {
			continue
		}
		declared, known := g.CanonicalModel(a.Model)
		if !known && mapped != a.Model {
			if alias, found := ResolveTaskModelAlias(g, a.Model, binding.mapping); found {
				declared = alias.Declared
			}
		}
		providers := make(map[string]*jsplugin.LoadedPlugin)
		var endpoints []string
		native, explicit := resolvePricingAbilityEndpointTypes(a, configs)
		if !explicit && a.ChannelType != constant.ChannelTypeTaskPlugin {
			endpoints = parseConfiguredModelEndpoints(meta.Endpoints)
			if len(endpoints) == 0 {
				endpoints = inferEndpointsFromDeclaredCapabilities(a.Model, meta.Tags)
			}
		}
		if len(endpoints) == 0 && (explicit || a.ChannelType != constant.ChannelTypeTaskPlugin) {
			for _, ep := range native {
				endpoints = appendPricingEndpoint(endpoints, string(ep))
			}
		}
		if declared != "" {
			for _, ep := range []constant.EndpointType{constant.EndpointTypeOpenAIVideo, constant.EndpointTypeImageGeneration, constant.EndpointTypeImageEdits} {
				info, _ := common.GetDefaultEndpointInfo(ep)
				plugin := boundContractPlugin(g, a, binding, declared, info.Path)
				if plugin == nil {
					continue
				}
				if len(providers) == 0 && !explicit && !plugin.Meta.RelaysModel(declared) {
					endpoints = nil
				}
				providers[string(ep)] = plugin
				endpoints = appendPricingEndpoint(endpoints, string(ep))
			}
		}
		categories, _, configured := parseExplicitCapabilityCategories(meta.Tags)
		image := common.IsGeminiNativeImageModel(mapped) || slices.Contains(categories, "image")
		var routes []contractRoute
		for _, ep := range endpoints {
			protocol, category := ContractProtocol(ep, image)
			if protocol == "" || (configured && !slices.Contains(categories, category)) {
				continue
			}
			provider := providers[ep]
			row := contractRoute{channelID: a.ChannelId, price: contractDigest([]string{mapped, protocol}), ModelContractVariant: ModelContractVariant{
				Group: a.Group, Protocol: protocol, Category: category, Endpoints: []string{ep},
			}}
			if category == "text" {
				row.Capabilities.Efforts, row.Capabilities.DefaultEffort = documentedModelEfforts(strings.ToLower(mapped))
				if protocol == "responses" && strings.EqualFold(mapped, "gpt-6.3-astra") {
					row.Capabilities.Efforts = append(row.Capabilities.Efforts, "max")
				}
			} else if category == "image" {
				profile := imageContractDefault(mapped, a.Group)
				if profile.MaxImages == nil {
					profile = imageContractDefault(a.Model, a.Group)
				}
				row.Capabilities = profile.ModelCapabilities
				// Native thinking controls are not implicit on a compatible image endpoint.
				if protocol != "google-images" {
					row.Capabilities.Efforts, row.Capabilities.DefaultEffort = nil, ""
				}
				row.inlineRef = profile.ReferenceRoute == "always-generations"
			} else if category == "video" {
				// A catalog tag or relay endpoint alone has no standard-video
				// decoder. Native legacy submissions still use their original path.
				if provider == nil || VideoRequestProfile(provider.Meta.Key) == "" {
					continue
				}
				gateway := a.ChannelType == constant.ChannelTypeNewAPI || a.ChannelType == constant.ChannelTypeSub2API
				if gateway && (!provider.Meta.SupportsUpstream(jsplugin.UpstreamKindNewAPI) ||
					(provider.Meta.Key == "vertex-ai" && strings.HasPrefix(mapped, "gemini-omni-"))) {
					continue
				}
				profileName := mapped
				profile, found := creationDefaults[provider.Meta.Key+":"+profileName]
				if !found {
					profileName = declared
					profile = creationDefaults[provider.Meta.Key+":"+declared]
				}
				row.NativeOnly = NativeVideoTool(a.Model, declared, mapped)
				row.Capabilities = profile.ModelCapabilities
				row.DurationSource = profile.DurationSource
				row.RatioLocked = profile.RatioLocked
				row.combinations = profile.Combinations
				row.videoLimits = videoChannelLimits(provider, a.ChannelType, binding, profileName)
				// Required output audio and paired input slots are decoder constraints,
				// not defaults that tags or channel declarations can relax.
				row.videoLimits.AudioRequired = profile.AudioRequired
				row.videoLimits.MaxVideoAudio = profile.MaxVideoAudio
				if profile.MinImages != nil || profile.MinAudios != nil {
					row.videoLimits.Modes = profile.Modes
					row.videoLimits.MinImages, row.videoLimits.MinAudios = profile.MinImages, profile.MinAudios
					row.videoLimits.MaxImages, row.videoLimits.MaxAudios = profile.MaxImages, profile.MaxAudios
					row.videoLimits.MaxVideos, row.videoLimits.MaxReferences = profile.MaxVideos, profile.MaxReferences
					row.videoLimits.NativeAudio = profile.NativeAudio
				}
				limits := contractVideoTags(meta.Tags)
				row.Capabilities.Apply(&limits)
			}
			row.priced = billing_setting.HasModelBillingConfigForGroups(a.Model, []string{a.Group})
			if provider != nil {
				row.plugin = provider.Meta.Key
				schema, _ := provider.Meta.UsageForModels(mapped, declared)
				billingTarget := mapped
				if billingTarget == a.Model && declared != a.Model {
					billingTarget = declared
				}
				expr, override, found := billing_setting.ResolveTaskBillingExprForGroup(row.plugin, a.Group, a.Model, billingTarget)
				if found {
					relays := provider.Meta.RelaysModel(declared)
					fixed := !override && !relays && billingexpr.IsTaskFixedRequestExpr(expr)
					row.priced = fixed || (billing_setting.TaskExprCompatible(expr, schema) && billing_setting.TaskPriceExpr(expr, override, relays))
				} else {
					_, perCall := ratio_setting.GetModelPrice(a.Model, false)
					_, defaultPrice := ratio_setting.GetDefaultModelPriceMap()[a.Model]
					row.priced = billing_setting.GetBillingMode(a.Model) != billing_setting.BillingModeTieredExpr &&
						(perCall || defaultPrice || (!provider.Meta.RelaysModel(a.Model) && ratio_setting.HasConfiguredModelRatio(a.Model)))
				}
				row.price = contractDigest([]any{expr, provider.Meta.Version, declared, mapped, row.videoLimits, row.combinations})
				if category == "video" {
					row.VideoProfile = VideoRequestProfile(row.plugin)
					for _, tier := range schema["resolution"].Enum {
						row.tiers = append(row.tiers, strings.ToLower(tier))
					}
					if len(row.Capabilities.Resolutions) == 0 {
						row.Capabilities.Resolutions = row.tiers
					}
					if row.Capabilities.CameraFixed == nil {
						row.Capabilities.CameraFixed = common.GetPointer(false)
					}
				}
			}
			if i := slices.IndexFunc(routes, func(r contractRoute) bool { return r.Protocol == protocol && r.plugin == row.plugin }); i >= 0 {
				routes[i].Endpoints = appendPricingEndpoint(routes[i].Endpoints, ep)
			} else {
				routes = append(routes, row)
			}
		}
		result[a.Model] = append(result[a.Model], routes...)
	}
	for _, routes := range result {
		slices.SortStableFunc(routes, func(a, b contractRoute) int {
			return cmp.Or(cmp.Compare(a.Group, b.Group), cmp.Compare(a.channelID, b.channelID))
		})
	}
	return result
}

// A non-nil list with no overlap excludes the whole combination. Returning an
// empty list as omitempty would accidentally authorize every value instead.
func contractIntersection[T comparable](values, limit []T) []T {
	if values == nil {
		return limit
	}
	if limit == nil {
		return values
	}
	return slices.DeleteFunc(slices.Clone(values), func(v T) bool { return !slices.Contains(limit, v) })
}

func (r *contractRoute) restrictVideo(limit console_setting.ModelCapabilities) bool {
	c := &r.Capabilities
	c.Modes = contractIntersection(c.Modes, limit.Modes)
	c.Durations = contractIntersection(c.Durations, limit.Durations)
	c.AspectRatios = contractIntersection(c.AspectRatios, limit.AspectRatios)
	if limit.Resolutions != nil {
		c.Resolutions = slices.DeleteFunc(slices.Clone(c.Resolutions), func(tier string) bool {
			return !slices.Contains(limit.Resolutions, strings.ToLower(tier))
		})
		if len(c.Resolutions) == 0 {
			return false
		}
	}
	if (c.Modes != nil && len(c.Modes) == 0) || (c.Durations != nil && len(c.Durations) == 0) ||
		(c.AspectRatios != nil && len(c.AspectRatios) == 0) {
		return false
	}
	minimum := func(current, floor *int) *int {
		if current == nil || (floor != nil && *floor > *current) {
			return floor
		}
		return current
	}
	maximum := func(current, ceiling *int) *int {
		if current == nil || (ceiling != nil && *ceiling < *current) {
			return ceiling
		}
		return current
	}
	limit.MinImages, limit.MinAudios = minimum(c.MinImages, limit.MinImages), minimum(c.MinAudios, limit.MinAudios)
	limit.MaxImages, limit.MaxAudios = maximum(c.MaxImages, limit.MaxImages), maximum(c.MaxAudios, limit.MaxAudios)
	limit.MaxVideos, limit.MaxReferences = maximum(c.MaxVideos, limit.MaxVideos), maximum(c.MaxReferences, limit.MaxReferences)
	limit.MaxVideoAudio = maximum(c.MaxVideoAudio, limit.MaxVideoAudio)
	limit.Modes, limit.Durations, limit.Resolutions, limit.AspectRatios = nil, nil, nil, nil
	c.Apply(&limit)
	// A required track implies support, but never overrides an explicit protocol restriction.
	if c.AudioRequired != nil && *c.AudioRequired && c.NativeAudio == nil {
		c.NativeAudio = common.GetPointer(true)
	}
	return c.MediaLimitsConsistent()
}

// ScopedContract resolves the channel differences before de-duplicating public
// variants. Empty group sets stay empty, including explicitly empty Auto keys.
func (p Pricing) ScopedContract(groups []string, userGroup string, doc console_setting.DocsModelOverride, allowUnset bool) *ModelContract {
	view := &ModelContract{Variants: []ModelContractVariant{}}
	seen := make(map[string]bool)
	var signatures []string
	for _, group := range groups {
		for _, r := range p.contractRoutes {
			if r.Group != group || (!r.priced && !allowUnset) {
				continue
			}
			r.Capabilities.Apply(doc.Capabilities)
			inlineRef := r.inlineRef || (doc.Capabilities != nil && doc.Capabilities.MaxImages != nil)
			for _, v := range doc.Variants {
				if (v.Group != "" && v.Group != group) || (v.Protocol != "" && v.Protocol != r.Protocol) ||
					(v.ChannelID != 0 && v.ChannelID != r.channelID) || (v.VideoProfile != "" && v.VideoProfile != r.VideoProfile) {
					continue
				}
				r.Capabilities.Apply(v.Capabilities)
				inlineRef = inlineRef || (v.Capabilities != nil && v.Capabilities.MaxImages != nil)
				if v.Summary != "" {
					r.Summary = v.Summary
				}
			}
			if len(r.tiers) > 0 {
				// The final declaration must fit the actual plugin's price schema,
				// even if the model or channel override names a broader set.
				r.Capabilities.Resolutions = slices.DeleteFunc(slices.Clone(r.Capabilities.Resolutions), func(res string) bool {
					return !slices.Contains(r.tiers, strings.ToLower(res))
				})
				if len(r.Capabilities.Resolutions) == 0 {
					continue
				}
			}
			if r.Protocol == "openai-images" && !r.hasEdit() && !inlineRef {
				r.Capabilities.MaxImages = common.GetPointer(0)
			}
			if !r.Capabilities.MediaLimitsConsistent() {
				continue
			}
			if r.Category == "video" && !r.restrictVideo(r.videoLimits) {
				continue
			}
			ratio, ok := ratio_setting.GetGroupGroupRatio(userGroup, group)
			if !ok {
				ratio = ratio_setting.GetGroupRatio(group)
			}
			for i := range max(1, len(r.combinations)) {
				candidate := r
				if len(r.combinations) != 0 {
					combination := r.combinations[i]
					if !candidate.restrictVideo(combination.ModelCapabilities) {
						continue
					}
					candidate.RatioLocked = candidate.RatioLocked || combination.RatioLocked
				}
				// The decoder may ignore a ratio only for frame inputs. Apply its
				// lock after all tags, documents and combination limits.
				if candidate.RatioLocked {
					candidate.Capabilities.AspectRatios = nil
				}
				// The public selection handle names a request shape, never a private channel.
				key := contractDigest(candidate.ModelContractVariant)
				candidate.VariantID = key
				view.routes = append(view.routes, candidate)
				if !seen[key] {
					view.Variants = append(view.Variants, candidate.ModelContractVariant)
					seen[key] = true
				}
				signatures = append(signatures, contractDigest([]any{key, r.price, p.GroupBillingExprs[group], ratio}))
			}
		}
	}
	slices.Sort(signatures)
	view.Version = contractDigest([]any{p.ModelName, groups, p.Tags, p.BillingExpr, p.ModelPrice, p.ModelRatio, p.CompletionRatio,
		p.CacheRatio, p.CreateCacheRatio, p.ImageRatio, p.AudioRatio, p.AudioCompletionRatio, slices.Compact(signatures)})
	return view
}

func (v ModelContractVariant) hasEdit() bool {
	return slices.Contains(v.Endpoints, "image-edits") || slices.Contains(v.Endpoints, "image-edit") || slices.Contains(v.Endpoints, "/v1/images/edits")
}

func (v *ModelContract) Endpoints() []constant.EndpointType {
	out := []constant.EndpointType{}
	for _, variant := range v.Variants {
		for _, ep := range variant.Endpoints {
			if endpoint := constant.EndpointType(ep); !slices.Contains(out, endpoint) {
				out = append(out, endpoint)
			}
		}
	}
	return out
}

// ContractIntent contains only metadata; never retain prompts or media here.
type ContractIntent struct {
	VariantID                                       string
	Protocol, Path, Effort, Ratio, Resolution, Mode string
	Seconds, Images, Videos, Audios                 int
	Audio, Camera, Watermark, StandardVideo, Extend bool
	AudioSet, CameraSet, WatermarkSet, ExtendSet    bool
}

func (v ModelContractVariant) accepts(intent ContractIntent) bool {
	if v.RatioLocked && intent.Ratio != "" {
		return false
	}
	if intent.VariantID != "" && intent.VariantID != v.VariantID {
		return false
	}
	if v.Protocol != intent.Protocol || (intent.Path == "/v1/images/edits" && !v.hasEdit()) {
		return false
	}
	if intent.Path == "/v1/images/generations" && !slices.Contains(v.Endpoints, "image-generation") && !slices.Contains(v.Endpoints, intent.Path) {
		return false
	}
	c := v.Capabilities
	accepts := func(values []string, value string) bool {
		return value == "" || values == nil || slices.ContainsFunc(values, func(s string) bool { return strings.EqualFold(value, s) })
	}
	if v.Protocol == "openai-images" || v.Protocol == "google-images" {
		intent.Mode = "text"
		if intent.Images > 0 {
			intent.Mode = "image"
			if slices.Contains(c.Modes, "reference") {
				intent.Mode = "reference"
			}
		}
		if intent.Effort != "" && c.Efforts == nil {
			return false
		}
	}
	atLeast := func(limit *int, count int) bool { return limit == nil || count >= *limit }
	within := func(limit *int, count int) bool { return limit == nil || count <= *limit }
	flag := func(allowed *bool, requested bool) bool { return !requested || allowed == nil || *allowed }
	durationOK := intent.Seconds == 0 || c.Durations == nil || slices.Contains(c.Durations, intent.Seconds)
	if intent.Seconds == -1 {
		durationOK = c.SmartDuration != nil && *c.SmartDuration
	}
	// Omitting the switch lets a mandatory audio track use the provider default.
	if c.AudioRequired != nil && *c.AudioRequired && intent.AudioSet && !intent.Audio {
		return false
	}
	// Even an explicit false must be representable on the selected wire protocol.
	if intent.StandardVideo && (!flag(c.NativeAudio, intent.AudioSet) || !flag(c.CameraFixed, intent.CameraSet) ||
		!flag(c.Watermark, intent.WatermarkSet) || !flag(c.PromptExtend, intent.ExtendSet)) {
		return false
	}
	return durationOK && flag(c.PromptExtend, intent.Extend) && accepts(c.Modes, intent.Mode) && accepts(c.Efforts, intent.Effort) && accepts(c.Resolutions, intent.Resolution) &&
		accepts(c.AspectRatios, intent.Ratio) && atLeast(c.MinImages, intent.Images) && atLeast(c.MinAudios, intent.Audios) &&
		within(c.MaxImages, intent.Images) && within(c.MaxVideos, intent.Videos) && within(c.MaxAudios, intent.Audios) &&
		within(c.MaxVideoAudio, intent.Videos+intent.Audios) &&
		within(c.MaxReferences, intent.Images+intent.Videos+intent.Audios) && flag(c.NativeAudio, intent.Audio) &&
		flag(c.CameraFixed, intent.Camera) && flag(c.Watermark, intent.Watermark)
}

// MatchingChannels is computed once per submission, before selecting a tier.
// A single variant must accept the entire request. Polling does not call it.
func (v *ModelContract) MatchingChannels(intent ContractIntent) map[string]map[int]bool {
	result := make(map[string]map[int]bool)
	for _, r := range v.routes {
		if !r.accepts(intent) || (intent.StandardVideo && (r.plugin == "" || r.NativeOnly)) {
			continue
		}
		if result[r.Group] == nil {
			result[r.Group] = make(map[int]bool)
		}
		result[r.Group][r.channelID] = true
	}
	return result
}

// Cache invalidation wakes subscribers, but unchanged periodic channel reloads
// do not cause a browser catalog refresh. The digest contains no credentials.
var contractChanges = struct {
	sync.Mutex
	next     chan struct{}
	revision string
}{next: make(chan struct{})}

func cacheContractRevision(prices []Pricing) {
	var keys []string
	for _, p := range prices {
		for _, r := range p.contractRoutes {
			keys = append(keys, contractDigest([]any{p.ModelName, p.Tags, p.ModelRatio, p.ModelPrice, p.CompletionRatio, p.BillingExpr,
				p.GroupBillingExprs[r.Group], p.CacheRatio, p.CreateCacheRatio, p.ImageRatio, p.AudioRatio, p.AudioCompletionRatio,
				r.ModelContractVariant, r.channelID, r.price, r.priced}))
		}
	}
	slices.Sort(keys)
	contractChanges.Lock()
	contractChanges.revision = contractDigest(keys)
	contractChanges.Unlock()
}

func invalidateContractViews() {
	contractChanges.Lock()
	defer contractChanges.Unlock()
	close(contractChanges.next)
	contractChanges.next = make(chan struct{})
}

// ContractInvalidation returns the current cache lifetime without rebuilding pricing.
// A reader must keep the signal acquired before loading its dependent data.
func ContractInvalidation() <-chan struct{} {
	contractChanges.Lock()
	defer contractChanges.Unlock()
	return contractChanges.next
}

func ContractRevision() (string, <-chan struct{}) {
	next := ContractInvalidation()
	GetPricing()
	contractChanges.Lock()
	revision := contractChanges.revision
	contractChanges.Unlock()
	return contractDigest([]any{revision, contractConfigDigest()}), next
}
