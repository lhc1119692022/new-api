package model

import (
	"cmp"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"errors"
	"maps"
	"math"
	"slices"
	"strconv"
	"strings"
	"sync"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	channelrouting "github.com/QuantumNous/new-api/pkg/channel_routing"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
)

const ContractVersionKey = "magi_verified_model_contract"

// ContractImageVariantKey pins the authorized image defaults alongside the
// version so a later catalog refresh cannot change the cost of this request.
const ContractImageVariantKey = "magi_verified_image_variant"

// Gateway-owned defaults. Clients consume their effective projection and cannot
// regenerate this catalog from storefront form options.
//
//go:embed creation_defaults.json
var creationDefaultsJSON []byte

type videoCombination struct {
	console_setting.ModelCapabilities
	RatioLocked bool `json:"ratio_locked,omitempty"`
}

type creationDefault struct {
	console_setting.ModelCapabilities
	Split           splitProduct       `json:"split"`
	Standby         string             `json:"standby"`
	StandbyFollowUp bool               `json:"standby_follow_up"`
	DurationSource  string             `json:"duration_source"`
	RatioLocked     bool               `json:"ratio_locked"`
	Combinations    []videoCombination `json:"combinations"`
}

var creationDefaults = func() map[string]creationDefault {
	var rows map[string]creationDefault
	if err := common.Unmarshal(creationDefaultsJSON, &rows); err != nil {
		panic(err)
	}
	return rows
}()

// Speech identifiers are case-sensitive vendor values. Bind a documented profile
// only to its decoder and resolved upstream ID, never a public alias or tag.
func speechContractDefault(decoder, upstream string) console_setting.ModelCapabilities {
	if decoder == "relay-kazang-audio" && upstream == "minimax-speech-2.8-hd" {
		return console_setting.ModelCapabilities{
			Voices: []string{
				"voice-01", "voice-02", "Chinese (Mandarin)_Lyrical_Voice", "Chinese (Mandarin)_HK_Flight_Attendant",
				"English_Graceful_Lady", "English_Insightful_Speaker", "English_radiant_girl", "English_Persuasive_Man",
				"voice-03", "voice-04", "voice-05", "English_Lucky_Robot", "Japanese_Whisper_Belle", "voice-06", "voice-07",
				"voice-08", "Cantonese_GentleLady", "Cantonese_podacast_host_1",
			},
			DefaultVoice: "voice-01", OutputFormats: []string{"mp3", "wav"}, DefaultOutputFormat: "mp3",
			MinSpeed: 1, MaxSpeed: 1, DefaultSpeed: 1, MaxPromptLength: 3000, VoiceInstructions: common.GetPointer(false),
		}
	}
	id := documentedModelName(strings.ToLower(upstream))
	return console_setting.ModelCapabilities{VoiceInstructions: common.GetPointer(id == "gpt-4o-mini-tts" || id == "gpt-audio")}
}

// Native synchronous submissions have no catalog headers but must obey the
// same decoder constraints before channel selection and quota reservation.
func (p Pricing) HasSpeechLimits() bool {
	return slices.ContainsFunc(p.contractRoutes, func(r contractRoute) bool {
		return r.Protocol == "audio-speech" && (len(r.Capabilities.Voices) > 0 || len(r.Capabilities.OutputFormats) > 0 || r.Capabilities.MaxPromptLength > 0 || r.Capabilities.MaxSpeed > 0 || r.Capabilities.MinSpeed > 0)
	})
}

func imageContractDefault(name, _ string) creationDefault {
	for _, id := range []string{name, strings.TrimPrefix(strings.ToLower(name), "gemini-")} {
		if profile, ok := creationDefaults["image:"+id]; ok {
			return profile
		}
	}
	return creationDefault{}
}

// Only the resolved public projection crosses the wire. The channel membership
// used by the selector stays private, even for a single eligible channel.
type ModelContract struct {
	SpecVersion int `json:"spec_version"`
	// Only the public price listing exposes distinct group offers together.
	GroupScoped bool `json:"group_scoped,omitempty"`
	// Differences are for the deployment preflight, never a public channel inventory.
	Conflicts []ModelContractConflict `json:"-"`
	Version   string                  `json:"version"`
	Variants  []ModelContractVariant  `json:"variants"`
	routes    []contractRoute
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
	// The private encoding key is bound to the verified offer, never parsed from a request.
	ImageProduct string `json:"-"`
	// These normalized parameters belong to one authorized request, never the cached catalog.
	EditSize         string `json:"-"`
	EditRatio        string `json:"-"`
	RequestedOutputs int    `json:"-"`
}

type contractRoute struct {
	ModelContractVariant
	// Private identity for Auto. Native and compatible endpoints may share
	// the same image shape, but one protocol must retain all of its controls.
	imageSpec, imageShape string
	channelID             int
	priority              int64
	price                 string
	secondRate            *float64
	priced                bool
	plugin                string
	tiers                 []string
	decoder               string
	upstream              string
	product               string
	restrictedInput       bool
	singleOutput          bool
	rejectsWatermark      bool
	delivery              *ModelContractVariant
	standbys              []contractRoute
	rejectCodes           []string
	combinations          []videoCombination
	videoLimits           console_setting.ModelCapabilities
}

type contractBinding struct {
	site         string
	settings     dto.ChannelSettings
	mapping      map[string]string
	pluginConfig []byte
	ruleRevision string
	guards       []common.ParamOperation
	singleOutput []common.ParamOperation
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
	return GetCatalogSnapshot().Pricing(name)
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

// The 808 official Wan endpoint accepts reference audio, but neither
// position of an output audio switch. Other mappings of Wan keep their own
// capabilities, including when a channel uses the same public model name.
func (r contractRoute) wanAudioSwitchUnsupported() bool {
	return r.decoder == "relay-808" && r.upstream == "wan3.0-官key"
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
	case "sora", "hailuo", "google", "jimeng":
		limits.NativeAudio = common.GetPointer(false)
	case "holo-omni":
		limits.NativeAudio = common.GetPointer(name == "muse-video-2.0" || name == "muse-video-2.0-快速")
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
		if !known && mapped != a.Model && splitProductSource(a.Model) == "" && (a.ChannelType == constant.ChannelTypeTaskPlugin || a.ChannelType == constant.ChannelTypeNewAPI) && (binding.settings.TaskPluginKey != "" || len(binding.settings.TaskExtendPluginKeys) > 0) {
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
		var rejectCodes []string
		if image {
			for _, guard := range binding.guards {
				value, _ := guard.Value.(map[string]any)
				if code, _ := value["code"].(string); code != "" && guard.MayApplyToRoute(a.Model, mapped, a.Group) {
					rejectCodes = append(rejectCodes, code)
				}
			}
		}
		var routes []contractRoute
		for _, ep := range endpoints {
			protocol, category := ContractProtocol(ep, image)
			if protocol == "" || (configured && !slices.Contains(categories, category)) {
				continue
			}
			provider := providers[ep]
			row := contractRoute{
				channelID: a.ChannelId, upstream: mapped, decoder: binding.settings.TaskPluginKey,
				product: cmp.Or(splitProductSource(a.Model), a.Model), rejectCodes: rejectCodes,
				price:                contractDigest([]string{mapped, protocol, binding.ruleRevision}),
				ModelContractVariant: ModelContractVariant{Group: a.Group, Protocol: protocol, Category: category, Endpoints: []string{ep}},
			}
			if a.Priority != nil {
				row.priority = *a.Priority
			}
			// An audio tag also describes asynchronous music and dubbing jobs.
			// Only advertise speech on an explicit relay or configured speech endpoint.
			if category == "audio" && !explicit && len(parseConfiguredModelEndpoints(meta.Endpoints)) == 0 && !slices.Contains(native, constant.EndpointTypeAudioSpeech) {
				continue
			}
			if category == "audio" {
				row.Capabilities = speechContractDefault(row.decoder, mapped)
			} else if category == "text" {
				row.Capabilities.Efforts, row.Capabilities.DefaultEffort = documentedModelEfforts(strings.ToLower(mapped))
				if protocol == "responses" && strings.EqualFold(mapped, "gpt-6.3-astra") {
					row.Capabilities.Efforts = append(row.Capabilities.Efforts, "max")
				}
			} else if category == "image" {
				// The product owns its public defaults. Mapping selects an upstream
				// spelling, not a second catalog for a different sales group.
				profile := imageContractDefault(row.product, a.Group)
				if profile.ImageProfile == "" {
					profile = imageContractDefault(mapped, a.Group)
					if profile.ImageProfile != "" {
						row.product = mapped
					}
				}
				row.Capabilities = profile.ModelCapabilities
				// This compatible upstream rejects even watermark:false. Do not
				// infer that omission guarantees a watermark-free result.
				row.rejectsWatermark = protocol == "openai-images" && provider == nil && a.ChannelType == constant.ChannelTypeNewAPI &&
					binding.site == "https://manxiaobai.top" && mapped == "seedream-5.5"
				if row.rejectsWatermark {
					row.price = contractDigest([]string{row.price, "no-watermark-field"})
				}
				for _, op := range binding.singleOutput {
					if op.MayApplyToRoute(a.Model, mapped, a.Group) {
						row.singleOutput = true
						break
					}
				}
				// Native thinking controls are not implicit on a compatible image endpoint.
				if protocol != "google-images" {
					row.Capabilities.Efforts, row.Capabilities.DefaultEffort = nil, ""
					if strings.HasPrefix(profile.ImageProfile, "nano-banana-") {
						row.Capabilities.OutputFormats, row.Capabilities.Backgrounds = nil, nil
					}
				}
			} else if category == "video" {
				// A catalog tag or relay endpoint alone has no standard-video
				// decoder. Native legacy submissions still use their original path.
				if provider == nil || VideoRequestProfile(provider.Meta.Key) == "" {
					continue
				}
				// The fast Muse driver rejects missing or mismatched upstream mappings at submit time.
				if provider.Meta.Key == "holo-omni" && declared == "muse-video-2.0-快速" && mapped != "muse-video-2.0" {
					continue
				}
				gateway := a.ChannelType == constant.ChannelTypeNewAPI || a.ChannelType == constant.ChannelTypeSub2API
				if gateway && (!provider.Meta.SupportsUpstream(jsplugin.UpstreamKindNewAPI) ||
					(provider.Meta.Key == "vertex-ai" && strings.HasPrefix(mapped, "gemini-omni-"))) {
					continue
				}
				profileName := mapped
				row.decoder = provider.Meta.Key
				if splitProductSource(a.Model) != "" {
					profileName = row.product
				}
				profile, found := creationDefaults[provider.Meta.Key+":"+profileName]
				if !found && provider.Meta.Key == "holo-omni" && profileName == "muse-video-2.0-快速" {
					// The public fast offer keeps the vendor purchase profile but owns
					// a distinct catalog name and price.
					profile, found = creationDefaults[provider.Meta.Key+":muse-video-2.0"]
				}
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
				if row.wanAudioSwitchUnsupported() {
					row.videoLimits.NativeAudio = common.GetPointer(false)
				}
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
				row.price = contractDigest([]any{expr, provider.Meta.Version, declared, mapped, row.videoLimits, row.combinations, binding.ruleRevision})
				if category == "video" {
					row.VideoProfile = VideoRequestProfile(row.plugin)
					for _, tier := range schema["resolution"].Enum {
						row.tiers = append(row.tiers, strings.ToLower(tier))
					}
					if len(row.Capabilities.Resolutions) == 0 {
						row.Capabilities.Resolutions = row.tiers
					}
					// Freeze the resolved plugin/group/model sale, never the vendor purchase rate.
					if row.priced && schema["seconds"].Unit == "second" && len(row.Capabilities.Resolutions) == 1 {
						if rate, ok := billingexpr.VideoSecondRate(expr, row.Capabilities.Resolutions[0]); ok {
							row.secondRate = &rate
						}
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

// Expand only constraints belonging to this route. One decoder may support
// several legal input combinations, which are not separate products.
func (r contractRoute) expand(doc console_setting.DocsModelOverride) []contractRoute {
	group := r.Group
	var rows []contractRoute
	// The transfer adapter has a different input protocol, not a smaller
	// subset of the base encoder. Start with its defaults before narrowing.
	if product := splitProducts[splitProductTarget(r.product, r)]; product.ReferenceCost > 0 {
		r.Capabilities.Apply(&product.Limits)
	}
	decoderLimits := r.Capabilities
	r.Capabilities.Apply(doc.Capabilities)
	declaredLimit := doc.Capabilities != nil && doc.Capabilities.MaxImages != nil
	for _, v := range doc.Variants {
		if (v.Group != "" && v.Group != group) || (v.Protocol != "" && v.Protocol != r.Protocol) ||
			(v.ChannelID != 0 && v.ChannelID != r.channelID) || (v.VideoProfile != "" && v.VideoProfile != r.VideoProfile) {
			continue
		}
		r.Capabilities.Apply(v.Capabilities)
		if v.Capabilities != nil && v.Capabilities.MaxImages != nil {
			declaredLimit = true
			// A global zero is a catalog edit, not evidence of a weaker supplier.
			if v.ChannelID != 0 || v.Group != "" {
				r.restrictedInput = *v.Capabilities.MaxImages == 0
			}
		}
		if v.Summary != "" {
			r.Summary = v.Summary
		}
	}
	if r.Protocol == "audio-speech" {
		c := &r.Capabilities
		c.Voices = contractIntersection(c.Voices, decoderLimits.Voices)
		c.OutputFormats = contractIntersection(c.OutputFormats, decoderLimits.OutputFormats)
		if (c.Voices != nil && len(c.Voices) == 0) || (c.OutputFormats != nil && len(c.OutputFormats) == 0) {
			return nil
		}
		if len(c.Voices) > 0 && !slices.Contains(c.Voices, c.DefaultVoice) {
			c.DefaultVoice = c.Voices[0]
		}
		if decoderLimits.MaxPromptLength > 0 {
			c.MaxPromptLength = min(c.MaxPromptLength, decoderLimits.MaxPromptLength)
		}
		c.MinSpeed = max(c.MinSpeed, decoderLimits.MinSpeed)
		if decoderLimits.MaxSpeed > 0 {
			c.MaxSpeed = min(c.MaxSpeed, decoderLimits.MaxSpeed)
		}
		if c.DefaultSpeed == 0 && (c.MinSpeed > 0 || c.MaxSpeed > 0) {
			c.DefaultSpeed = max(1, c.MinSpeed)
			if c.MaxSpeed > 0 {
				c.DefaultSpeed = min(c.DefaultSpeed, c.MaxSpeed)
			}
		}
	}
	if len(r.tiers) > 0 {
		// The final declaration must fit the actual plugin's price schema,
		// even if the model or channel override names a broader set.
		r.Capabilities.Resolutions = slices.DeleteFunc(slices.Clone(r.Capabilities.Resolutions), func(res string) bool {
			return !slices.Contains(r.tiers, strings.ToLower(res))
		})
		if len(r.Capabilities.Resolutions) == 0 {
			return nil
		}
	}
	// Resolve this after declarations. A generation-only alias may accept
	// inline images, but a generic ceiling alone cannot add an edits decoder.
	inlineRef := r.Capabilities.ReferenceRoute == "always-generations" || (r.Capabilities.ImageProfile == "" && declaredLimit)
	if r.Protocol == "openai-images" && !r.hasEdit() && !inlineRef {
		r.restrictedInput = true
		r.Capabilities.MaxImages = common.GetPointer(0)
	}
	// Decoder ceilings are applied after operator declarations. Apply the same
	// restriction before and after splitting, including during preview.
	if target := splitProductTarget(r.product, r); target != "" {
		limits := splitProducts[target].Limits
		c := &r.Capabilities
		// A transfer adapter supplies the initial defaults above. Its ceilings
		// must not restore options removed by a narrower operator declaration.
		if len(limits.Resolutions) > 0 {
			limits.Resolutions = contractIntersection(c.Resolutions, limits.Resolutions)
			if len(limits.Resolutions) == 0 {
				return nil
			}
			limits.DefaultResolution = ""
		}
		if limits.CustomPixels != nil && *limits.CustomPixels && c.CustomPixels != nil && !*c.CustomPixels {
			limits.CustomPixels = c.CustomPixels
		}
		if limits.MaxOutputs > 0 && c.MaxOutputs > 0 {
			limits.MaxOutputs = min(limits.MaxOutputs, c.MaxOutputs)
		}
		if limits.MaxLayers != nil && c.MaxLayers != nil {
			limits.MaxLayers = common.GetPointer(min(*limits.MaxLayers, *c.MaxLayers))
		}
		if limits.MaxAspectRatio > 0 && c.MaxAspectRatio > 0 {
			limits.MaxAspectRatio = min(limits.MaxAspectRatio, c.MaxAspectRatio)
		}
		if limits.MinPixels > 0 {
			limits.MinPixels = max(limits.MinPixels, c.MinPixels)
		}
		if limits.MaxPixels > 0 && c.MaxPixels > 0 {
			limits.MaxPixels = min(limits.MaxPixels, c.MaxPixels)
		}
		if limits.MaxPixels > 0 && limits.MinPixels > limits.MaxPixels {
			return nil
		}
		if limits.MaxImages != nil && c.MaxImages != nil {
			limits.MaxImages = common.GetPointer(min(*limits.MaxImages, *c.MaxImages))
		}
		if limits.MaxPromptLength > 0 && c.MaxPromptLength > 0 {
			limits.MaxPromptLength = min(limits.MaxPromptLength, c.MaxPromptLength)
		}
		if limits.MaxReferenceBytes > 0 && c.MaxReferenceBytes > 0 {
			limits.MaxReferenceBytes = min(limits.MaxReferenceBytes, c.MaxReferenceBytes)
		}
		if len(limits.OutputFormats) > 0 {
			limits.OutputFormats = contractIntersection(c.OutputFormats, limits.OutputFormats)
			if len(limits.OutputFormats) == 0 {
				return nil
			}
		}
		if len(limits.AspectRatios) > 0 {
			limits.AspectRatios = contractIntersection(c.AspectRatios, limits.AspectRatios)
			if len(limits.AspectRatios) == 0 {
				return nil
			}
		}
		if splitProducts[target].NoBackground {
			c.Backgrounds, c.DefaultBackground = nil, ""
		}
		c.Apply(&limits)
	}
	if r.VideoProfile == "flat-media-capped" && r.Capabilities.SmartDuration != nil && *r.Capabilities.SmartDuration {
		return nil
	}
	if r.singleOutput {
		r.Capabilities.MaxOutputs = 1
	}
	if !r.Capabilities.MediaLimitsConsistent() {
		return nil
	}
	if r.Category == "video" && !r.restrictVideo(r.videoLimits) {
		return nil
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
		candidate.normalizeDefaults()
		if candidate.Protocol == "openai-images" && len(candidate.Endpoints) == 0 {
			continue
		}
		rows = append(rows, candidate)
	}
	return rows
}

// One immutable price book is shared by all models in a published catalog.
// A newer settings write must not change the version of an already held view.
type catalogRatios struct {
	Base            map[string]float64
	Overrides       map[string]map[string]float64
	USDExchangeRate float64
}

func captureCatalogRatios() *catalogRatios {
	common.OptionMapRWMutex.RLock()
	defer common.OptionMapRWMutex.RUnlock()
	overrides := ratio_setting.GetGroupRatioSetting().GroupGroupRatio.ReadAll()
	for name, ratios := range overrides {
		overrides[name] = maps.Clone(ratios)
	}
	return &catalogRatios{Base: ratio_setting.GetGroupRatioCopy(), Overrides: overrides, USDExchangeRate: operation_setting.USDExchangeRate}
}

func (r *catalogRatios) effective(userGroup, group string) float64 {
	if value, ok := r.Overrides[userGroup][group]; ok {
		return value
	}
	if value, ok := r.Base[group]; ok {
		return value
	}
	return 1
}

// GroupRatios only exposes visible groups from this revision, including explicit zero prices.
func (s CatalogSnapshot) GroupRatios(userGroup string, visible map[string]string) map[string]float64 {
	result := make(map[string]float64, len(visible))
	if s.ratios != nil {
		for group := range visible {
			if _, ok := s.ratios.Base[group]; ok {
				result[group] = s.ratios.effective(userGroup, group)
			}
		}
	}
	return result
}

// PreviewDisabledVideoContract compiles the same decoder and creation defaults
// for a disabled one-model draft, without altering the published catalogue.
func PreviewDisabledVideoContract(draft Channel, generation *jsplugin.RoutingGeneration) (*ModelContract, error) {
	if generation == nil || draft.Id <= 0 || draft.Status != common.ChannelStatusManuallyDisabled ||
		draft.Type != constant.ChannelTypeTaskPlugin || len(draft.GetModels()) != 1 || len(draft.GetGroups()) != 1 {
		return nil, errors.New("invalid video draft")
	}
	binding, err := readContractBinding(&draft)
	if err != nil {
		return nil, err
	}
	a := Ability{Model: draft.Models, Group: draft.Group, ChannelId: draft.Id}
	meta := Model{ModelName: a.Model, Status: 1, Tags: "@mr:catalog:v1=video"}
	p := Pricing{ModelName: a.Model, contractRoutes: splitChannelRoutes(a, draft.Type, binding, nil, meta, generation)}
	view := p.PublishedContract([]string{a.Group}, "default", true)
	if view == nil || len(view.Variants) != 1 || view.Variants[0].Protocol != "video-api" {
		return nil, errors.New("unavailable video draft contract")
	}
	return view, nil
}

// PublishedContract uses only the declaration compiled with this price snapshot.
func (p Pricing) PublishedContract(groups []string, userGroup string, allowUnset bool) *ModelContract {
	return p.ScopedContract(groups, userGroup, console_setting.DocsModelOverride{}, allowUnset)
}

// ScopedContract pins Auto to the first authorized product. Other groups can
// only supply the same specification. A price listing is not an execution key.
func (p Pricing) ScopedContract(groups []string, userGroup string, doc console_setting.DocsModelOverride, allowUnset bool, listing ...bool) *ModelContract {
	if !p.sealed {
		p.sealContract(doc)
	}
	if p.ratios == nil {
		p.ratios = captureCatalogRatios()
	}
	view := &ModelContract{SpecVersion: 2, Variants: []ModelContractVariant{}, Conflicts: p.contractConflicts}
	seen := make(map[string]bool)
	var signatures []string
	var pinned *contractRoute
	var protocols map[string]string
	for _, group := range groups {
		// Check the whole group before adding its first route. Otherwise a
		// compatible native path could admit an incompatible sibling path.
		if pinned != nil {
			mismatch := slices.ContainsFunc(p.contractRoutes, func(r contractRoute) bool {
				if r.Group != group || r.Category != "image" || !r.priced && !allowUnset {
					return false
				}
				return r.ImageProduct != pinned.ImageProduct || r.imageShape != pinned.imageShape || protocols[r.Protocol] != "" && protocols[r.Protocol] != r.imageSpec
			})
			if mismatch {
				if len(listing) == 0 || !listing[0] {
					continue
				}
				view.GroupScoped = true
			}
		}
		for _, r := range p.contractRoutes {
			if r.Group != group || (!r.priced && !allowUnset) {
				continue
			}
			if r.Category == "image" {
				if pinned == nil {
					pinned = &r
					protocols = make(map[string]string)
				}
				protocols[r.Protocol] = r.imageSpec
			}
			ratio := p.ratios.effective(userGroup, group)
			key := r.VariantID
			view.routes = append(view.routes, r)
			if !seen[key] {
				view.Variants = append(view.Variants, r.ModelContractVariant)
				seen[key] = true
			}
			signatures = append(signatures, contractDigest([]any{key, r.price, p.GroupBillingExprs[group], ratio}))
		}
	}
	slices.Sort(signatures)
	view.Version = contractDigest([]any{view.SpecVersion, p.ModelName, groups, p.Tags, p.BillingExpr, p.ModelPrice, p.ModelRatio, p.CompletionRatio,
		p.CacheRatio, p.CreateCacheRatio, p.ImageRatio, p.AudioRatio, p.AudioCompletionRatio, slices.Compact(signatures)})
	return view
}

// UsesImageSizeTiers distinguishes a single size field from protocols
// that can pass resolution and aspect_ratio as independent controls.
func (v ModelContractVariant) UsesImageSizeTiers() bool {
	c := v.Capabilities
	return v.Protocol == "openai-images" && c.CustomPixels != nil && !*c.CustomPixels && len(c.Resolutions) > 0 && (strings.HasPrefix(c.ImageProfile, "gpt-image-2") || strings.HasPrefix(c.ImageProfile, "seedream-"))
}

// ImageBatchTier resolves only a batch that cannot be sent as exact pixels.
// A supplied size or aspect is never silently replaced by the first tier.
func (v ModelContractVariant) ImageBatchTier(intent ContractIntent) (string, bool) {
	c := v.Capabilities
	limits := c.ImageOutputLimits
	if len(limits) == 0 || intent.Outputs <= limits["pixels"] || intent.Outputs <= 1 {
		return "", true
	}
	if intent.Ratio != "" || intent.Size != "" && intent.Resolution != "" {
		return "", false
	}
	requested := cmp.Or(intent.Size, intent.Resolution)
	if requested == "" && limits[c.DefaultResolution] >= intent.Outputs {
		return c.DefaultResolution, true
	}
	for _, tier := range c.Resolutions {
		if (requested == "" || strings.EqualFold(tier, requested)) && limits[tier] >= intent.Outputs {
			return tier, true
		}
	}
	return "", false
}

// TransferEditSize preserves a legal original. Layer requests and sources
// outside the pixel range use the closest advertised area, preferring the
// smaller tier on a tie. Never infer a size from a remote URL.
func (v ModelContractVariant) TransferEditSize(width, height int, layers bool) (string, bool) {
	c := v.Capabilities
	if width <= 0 || height <= 0 || c.ReferenceImagePrice <= 0 ||
		c.MaxAspectRatio > 0 && float64(max(width, height)) > c.MaxAspectRatio*float64(min(width, height)) {
		return "", false
	}
	original := strconv.Itoa(width) + "x" + strconv.Itoa(height)
	if !layers && c.ValidImagePixels(original) {
		return original, true
	}
	area := float64(width) * float64(height)
	var choice string
	best, selected := math.Inf(1), math.Inf(1)
	for _, tier := range c.Resolutions {
		label, ok := strings.CutSuffix(strings.ToUpper(tier), "K")
		k, err := strconv.ParseFloat(label, 64)
		if !ok || err != nil || !(k > 0) {
			continue
		}
		pixels := (k * 1024) * (k * 1024)
		delta := math.Abs(pixels - area)
		if delta < best || delta == best && pixels < selected {
			choice, best, selected = tier, delta, pixels
		}
	}
	return choice, choice != ""
}

// FixedEditFrame chooses only a declared preset. A pixel preset goes in
// size; ratio encoders either use that same field or a separate aspect_ratio.
func (v ModelContractVariant) FixedEditFrame(width, height int, mask bool) (size, ratio string, ok bool) {
	c := v.Capabilities
	if v.UsesImageSizeTiers() || c.CustomPixels != nil && *c.CustomPixels || slices.Contains(c.AspectRatios, "auto") || slices.Contains(c.Resolutions, "auto") {
		return "", "", true
	}
	best := 2.0
	areaDelta := math.Inf(1)
	for _, preset := range c.Resolutions {
		w, h, found := strings.Cut(preset, "x")
		if !found {
			continue
		}
		x, errX := strconv.ParseUint(w, 10, 32)
		y, errY := strconv.ParseUint(h, 10, 32)
		if errX != nil || errY != nil || x == 0 || y == 0 {
			continue
		}
		a, b := float64(width)*float64(y), float64(height)*float64(x)
		distance := math.Abs(a-b) / max(a, b)
		delta := math.Abs(float64(x*y) - float64(width)*float64(height))
		if distance < best || distance == best && delta < areaDelta {
			size, best, areaDelta = preset, distance, delta
		}
	}
	if size != "" {
		return size, "", !mask || size == strconv.Itoa(width)+"x"+strconv.Itoa(height)
	}
	if len(c.AspectRatios) == 0 {
		return "", "", true
	}
	for _, choice := range c.AspectRatios {
		w, h, found := strings.Cut(choice, ":")
		if !found {
			continue
		}
		x, errX := strconv.ParseFloat(w, 64)
		y, errY := strconv.ParseFloat(h, 64)
		if errX != nil || errY != nil || !(x > 0 && y > 0) || (x-y)*float64(width-height) < 0 {
			continue
		}
		a, b := float64(width)*y, float64(height)*x
		if distance := math.Abs(a-b) / max(a, b); distance < best {
			ratio, best = choice, distance
		}
	}
	if ratio == "" {
		return "", "", false
	}
	switch c.ImageProfile {
	case "gpt-image-1.5", "gpt-image-1-mini", "gpt-image-1":
		size = map[string]string{"1:1": "1024x1024", "3:2": "1536x1024", "2:3": "1024x1536"}[ratio]
		return size, "", size != "" && (!mask || size == strconv.Itoa(width)+"x"+strconv.Itoa(height))
	case "flux-2-pro", "midjourney-v8.2-特惠":
		return ratio, "", !mask || best == 0
	default:
		return "", ratio, !mask || best == 0
	}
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
	PromptLength, Outputs, LayerLimit               int
	Size                                            string
	ProviderOptions, Stream                         bool
	OriginTask, FastTask, FastIncompatible          bool
	ReferenceBytes                                  int
	SourceWidth, SourceHeight                       int
	NonInlineReference, Mask, Sequence, Layers      bool
	VoiceInstructions                               bool
	Voice                                           string
	Speed                                           float64
	Quality, OutputFormat, Complexity, Background   string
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
	if v.Protocol == "audio-speech" {
		if (intent.Voice != "" && c.Voices != nil && !slices.Contains(c.Voices, intent.Voice)) ||
			(intent.OutputFormat != "" && c.OutputFormats != nil && !slices.Contains(c.OutputFormats, intent.OutputFormat)) ||
			(intent.Speed != 0 && (intent.Speed < c.MinSpeed || c.MaxSpeed > 0 && intent.Speed > c.MaxSpeed)) {
			return false
		}
	}
	if intent.VoiceInstructions && c.VoiceInstructions != nil && !*c.VoiceInstructions {
		return false
	}
	if intent.Effort != "" && len(c.Efforts) == 0 {
		return false
	}
	if c.MaxPromptLength > 0 && intent.PromptLength > c.MaxPromptLength {
		return false
	}
	if v.Protocol == "openai-images" || v.Protocol == "google-images" {
		if (c.ReferenceInput == "inline-image" && intent.NonInlineReference) || (c.MaxReferenceBytes > 0 && intent.ReferenceBytes > c.MaxReferenceBytes) ||
			(intent.Mask && (intent.Images == 0 || c.Mask != nil && !*c.Mask)) ||
			(intent.Sequence && (c.SequentialGeneration != nil && !*c.SequentialGeneration || c.SequentialGeneration == nil && c.MaxImages != nil && *c.MaxImages == 0)) ||
			(intent.Layers && (intent.Mask || intent.Sequence || intent.Images != 1 || intent.Outputs > 1 || c.MaxLayers != nil && (*c.MaxLayers < 2 || intent.LayerLimit > *c.MaxLayers))) ||
			(intent.LayerLimit != 0 && (!intent.Layers || intent.LayerLimit < 2)) {
			return false
		}
		if v.Protocol == "openai-images" {
			if c.ReferenceImagePrice > 0 && (intent.ProviderOptions || intent.Ratio != "" || intent.Size != "" && intent.Resolution != "") {
				return false
			}
			if c.MaxPixels > 0 && intent.Size != "" && intent.Resolution != "" && !strings.Contains(intent.Size, ":") {
				return false
			}
			value := cmp.Or(intent.Size, intent.Resolution)
			// A tier-only route cannot infer an aspect or accept a fabricated
			// square. The same list applies to both public spellings of a tier.
			if v.UsesImageSizeTiers() && (intent.Ratio != "" || intent.Size != "" && intent.Resolution != "" || !accepts(c.Resolutions, value)) {
				return false
			}
			if strings.Contains(strings.ToLower(value), "x") && !slices.Contains(c.Resolutions, value) {
				if c.CustomPixels != nil && !*c.CustomPixels && len(c.Resolutions) > 0 || c.MaxPixels > 0 && !c.ValidImagePixels(value) {
					return false
				}
				if c.MaxPixels > 0 {
					if intent.Ratio != "" && intent.Ratio != "auto" {
						return false
					}
					intent.Resolution = ""
				}
			} else if (c.MaxPixels > 0 || c.CustomPixels != nil && !*c.CustomPixels) && value != "" && !accepts(c.Resolutions, value) && !strings.Contains(value, ":") {
				return false
			}
		}
		// A missing ceiling never promises that n > 1 will be honored.
		if intent.Outputs > max(1, c.MaxOutputs) {
			return false
		}
		if v.Protocol == "openai-images" && intent.Path != "" && c.ImageProfile != "" {
			// Reference routing applies only when an image is supplied. The
			// same profile can still generate from a prompt without an edit.
			if intent.Images > 0 && ((c.ReferenceRoute == "always-edits" && intent.Path != "/v1/images/edits") ||
				(c.ReferenceRoute == "always-generations" && intent.Path == "/v1/images/edits")) {
				return false
			}
			if intent.Images == 0 && intent.Path == "/v1/images/edits" {
				return false
			}
		}
		option := func(values []string, value string) bool {
			return value == "" || ((c.ImageProfile == "" || len(values) > 0) && accepts(values, value))
		}
		if !option(c.Qualities, intent.Quality) || !option(c.OutputFormats, intent.OutputFormat) || !option(c.Backgrounds, intent.Background) || !option(c.Complexities, intent.Complexity) {
			return false
		}
		intent.Mode = "text"
		if intent.Images > 0 {
			intent.Mode = "image"
			if slices.Contains(c.Modes, "reference") {
				intent.Mode = "reference"
			}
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
		if r.rejectsWatermark && (intent.WatermarkSet || intent.Watermark) {
			continue
		}
		// Flat video clients can explicitly request false too. This mapping
		// cannot guarantee silence by merely omitting the unsupported field.
		if intent.AudioSet && r.wanAudioSwitchUnsupported() {
			continue
		}
		if !r.accepts(intent) || (intent.StandardVideo && (r.plugin == "" || r.NativeOnly)) {
			continue
		}
		if r.delivery != nil && r.Category == "video" {
			// Without a decoded mode, a text-only combination could accept
			// a frame request by accident. Leave it to the full decoder.
			if intent.Mode == "" || !r.delivery.accepts(intent) {
				continue
			}
		} else if r.delivery != nil {
			deliveryIntent := intent
			tier, ok := r.ImageBatchTier(intent)
			if !ok {
				continue
			}
			if tier != "" {
				deliveryIntent.Size, deliveryIntent.Resolution = tier, ""
			}
			// With no tier on the wire, a narrower supplier's own default
			// must not silently change the product or its price.
			if (deliveryIntent.Size == "" || strings.Contains(deliveryIntent.Size, ":")) && deliveryIntent.Resolution == "" && r.Capabilities.DefaultResolution != r.delivery.Capabilities.DefaultResolution {
				continue
			}
			if !r.delivery.accepts(deliveryIntent) {
				continue
			}
		}
		if result[r.Group] == nil {
			result[r.Group] = make(map[int]bool)
		}
		// A limited standby cannot define, widen, or replace a missing public
		// product. It may take a compatible *new* request when its full route
		// is unhealthy. The selection is frozen before the first attempt.
		profile := creationDefaults["image:"+r.product]
		pinned := intent.FastTask && profile.Standby != ""
		compatible := !intent.FastIncompatible && intent.Size == "" && intent.Resolution == "" && intent.Quality == ""
		if profile.Standby != "" && len(r.standbys) > 0 && compatible && ((pinned && profile.StandbyFollowUp) || (!intent.OriginTask && channelrouting.IsDegraded(r.channelID, r.product))) {
			matched := false
			for _, backup := range r.standbys {
				if (!pinned && channelrouting.IsDegraded(backup.channelID, r.product)) || !backup.accepts(intent) {
					continue
				}
				result[r.Group][backup.channelID] = true
				matched = true
			}
			if matched {
				continue
			}
		}
		// Generation-only backups participate in normal priority failover,
		// never as a public capability or as a target for a prior receipt.
		if profile.Standby == "" && !intent.Stream && !intent.OriginTask && !intent.ProviderOptions && !intent.Layers && !intent.Sequence {
			for _, backup := range r.standbys {
				if backup.accepts(intent) {
					result[r.Group][backup.channelID] = true
				}
			}
		}
		if !pinned {
			result[r.Group][r.channelID] = true
		}
		if len(result[r.Group]) == 0 {
			delete(result, r.Group)
		}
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
		keys = append(keys, contractDigest([]any{p.ModelName, p.Description, p.Icon, p.Tags, p.ImageDeliveryMode, p.VendorID, p.EnableGroup, p.SupportedEndpointTypes, p.VendorName, p.VendorIcon, p.BillingExpr, p.GroupBillingExprs, p.ModelPrice, p.ModelRatio}))
		for _, r := range p.contractRoutes {
			keys = append(keys, contractDigest([]any{p.ModelName, p.Tags, p.ModelRatio, p.ModelPrice, p.CompletionRatio, p.BillingExpr,
				p.GroupBillingExprs[r.Group], p.CacheRatio, p.CreateCacheRatio, p.ImageRatio, p.AudioRatio, p.AudioCompletionRatio,
				r.ModelContractVariant, r.channelID, r.price, r.priced}))
		}
	}
	slices.Sort(keys)
	// The revision is published with the rows under updatePricingLock. It
	// cannot be recomputed from newer options when serving an older snapshot.
	contractChanges.revision = contractDigest([]any{keys, pricingRatios, contractConfigDigest()})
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
	// Subscribe before reading: a concurrent refresh must wake this reader
	// even if it happens between capturing the revision and returning it.
	next := ContractInvalidation()
	return GetCatalogSnapshot().Revision, next
}

// CatalogSnapshot pins the immutable data published in a single pricing reload.
// A response must not fetch each model, its metadata and its revision separately.
type CatalogSnapshot struct {
	Revision  string
	Prices    []Pricing
	Vendors   []PricingVendor
	Endpoints map[string]common.EndpointInfo
	index     map[string]int
	ratios    *catalogRatios
}

func (s CatalogSnapshot) Pricing(name string) (Pricing, bool) {
	i, found := s.index[name]
	if !found {
		return Pricing{}, false
	}
	return s.Prices[i], true
}
