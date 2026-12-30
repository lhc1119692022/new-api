package model

import (
	"os"
	"slices"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	channelrouting "github.com/QuantumNous/new-api/pkg/channel_routing"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func contractFixtureRegistry(t *testing.T, keys ...string) *jsplugin.Registry {
	t.Helper()
	r := jsplugin.NewRegistry()
	for _, key := range keys {
		source, err := os.ReadFile("../plugins/tasks/" + key + "/plugin.js")
		require.NoError(t, err)
		_, err = r.RegisterFactory(string(source), jsplugin.Options{Key: key})
		require.NoError(t, err)
	}
	return r
}

func TestModelContractSpeechVoiceOrder(t *testing.T) {
	route := func(channel int, voices []string, defaultVoice string) contractRoute {
		return contractRoute{channelID: channel, priced: true, ModelContractVariant: ModelContractVariant{
			Group: "default", Category: "audio", Protocol: "audio-speech", Endpoints: []string{"audio-speech"},
			Capabilities: console_setting.ModelCapabilities{Voices: voices, DefaultVoice: defaultVoice},
		}}
	}
	first := route(1, []string{"voice-01", "English_radiant_girl"}, "voice-01")
	second := route(2, []string{"English_radiant_girl", "voice-01"}, "voice-01")
	view := func(other contractRoute) *ModelContract {
		p := Pricing{ModelName: "speech-alias", contractRoutes: []contractRoute{first, other}}
		return p.PublishedContract([]string{"default"}, "default", false)
	}
	current := view(second)
	require.Empty(t, current.Conflicts)
	require.Equal(t, map[int]bool{1: true, 2: true}, current.MatchingChannels(ContractIntent{Protocol: "audio-speech", Voice: "English_radiant_girl"})["default"])
	require.Equal(t, []string{"voice-01", "English_radiant_girl"}, first.Capabilities.Voices)
	second.Capabilities.DefaultVoice = "English_radiant_girl"
	require.NotEmpty(t, view(second).Conflicts)
	second.Capabilities.DefaultVoice = "voice-01"
	second.Capabilities.Voices = []string{"voice-01", "english_radiant_girl"}
	require.NotEmpty(t, view(second).Conflicts)
}

func TestModelContractSpeechOnlyEnabledStandardPath(t *testing.T) {
	r := contractFixtureRegistry(t, "relay-kazang-audio")
	plugin, ok := r.Get("relay-kazang-audio")
	require.True(t, ok)
	for _, name := range []string{"minimax-speech-2.8-hd", "seed-audio-1-5", "seed-tts-3-0", "suno-v6", "gemini-3.8-flash-tts"} {
		for _, enabled := range []bool{false, true} {
			rows := []AbilityWithChannel{{Ability: Ability{ChannelId: 1, Group: "default", Model: name, Enabled: true}, ChannelType: constant.ChannelTypeTaskPlugin}}
			bindings := map[int]contractBinding{1: {settings: kitdto.ChannelSettings{TaskPluginKey: plugin.Meta.Key}}}
			relay := plugin.Meta.ChannelRelayConfig(nil, nil)
			if !enabled {
				relay.Routes = slices.DeleteFunc(relay.Routes, func(route kitdto.AdvancedCustomRoute) bool { return route.IncomingPath == "/v1/audio/speech" })
			}
			meta := map[string]*Model{name: {Status: 1, Tags: "@mr:catalog:v1=audio", Endpoints: `["audio-speech"]`}}
			routes := buildContractRoutes(rows, bindings, map[int]*kitdto.AdvancedCustomConfig{1: relay}, meta, r.Generation())
			p := Pricing{ModelName: name, contractRoutes: routes[name]}
			view := p.ScopedContract([]string{"default"}, "default", console_setting.DocsModelOverride{}, true)
			if enabled && name == "minimax-speech-2.8-hd" {
				require.Equal(t, []constant.EndpointType{constant.EndpointTypeAudioSpeech}, view.Endpoints())
				require.True(t, view.MatchingChannels(ContractIntent{Protocol: "audio-speech"})["default"][1])
				require.Equal(t, common.GetPointer(false), view.Variants[0].Capabilities.VoiceInstructions)
				require.Empty(t, view.MatchingChannels(ContractIntent{Protocol: "audio-speech", VoiceInstructions: true}))
				p.sealContract(console_setting.DocsModelOverride{Capabilities: &console_setting.ModelCapabilities{VoiceInstructions: common.GetPointer(true)}})
				changed := p.ScopedContract([]string{"default"}, "default", console_setting.DocsModelOverride{}, true)
				require.NotEqual(t, view.Version, changed.Version)
				require.NotEmpty(t, changed.MatchingChannels(ContractIntent{Protocol: "audio-speech", VoiceInstructions: true}))
			} else {
				require.Empty(t, view.Variants, name)
			}
		}
	}
}

func TestModelContractReferenceDurationFollowsProduct(t *testing.T) {
	gen := contractFixtureRegistry(t, "relay-808", "relay-chipan").Generation()
	for _, tc := range []struct {
		decoder, id string
		seconds     int
		cap         string
	}{
		{"relay-808", "wan-3.0", 15, ""}, {"relay-808", "happywan", 30, ""}, {"relay-808", "happywan-视参免费", 45, ""},
		{"relay-chipan", "wan-3.0-受限", 0, "min_15_output"}, {"relay-chipan", "seedance-2-6-720p", 0, "output_duration"},
	} {
		b := contractBinding{settings: kitdto.ChannelSettings{TaskPluginKey: tc.decoder}}
		if src := splitProductSource(tc.id); src != "" {
			b.mapping = map[string]string{tc.id: src}
		}
		a := Ability{ChannelId: 1, Group: "default", Model: tc.id, Enabled: true}
		rows := splitChannelRoutes(a, constant.ChannelTypeTaskPlugin, b, nil, Model{ModelName: tc.id, Tags: "@mr:catalog:v1=video"}, gen)
		view := (Pricing{ModelName: tc.id, contractRoutes: rows}).PublishedContract([]string{a.Group}, "default", true)
		require.NotEmpty(t, view.Variants, tc.id)
		for _, v := range view.Variants {
			assert.Equal(t, tc.seconds, v.Capabilities.MaxReferenceVideoSeconds, tc.id)
			assert.Equal(t, tc.cap, v.Capabilities.ReferenceVideoBillingCap, tc.id)
		}
	}
}

func TestModelContractSeparatePublicProducts(t *testing.T) {
	registry := contractFixtureRegistry(t, "relay-808", "relay-chipan", "yy-mj-fast", "orbis-mj-four")
	gen := registry.Generation()
	for target, product := range splitProducts {
		original := product.Source
		t.Run(target, func(t *testing.T) {
			bindings := map[int]contractBinding{1: {}, 2: {}, 3: {mapping: map[string]string{target: original}}}
			configs := map[int]*kitdto.AdvancedCustomConfig{}
			var rows []AbilityWithChannel
			category, protocol := "image", "openai-images"
			for i, id := range []string{original, original, target} {
				kind := constant.ChannelTypeAdvancedCustom
				key := ""
				switch original {
				case "midjourney-v8.2", "midjourney-v9":
					if i > 0 {
						key = product.Plugin
					}
				case "seedream-5-5", "seedream-5.0-pro":
					if i > 0 {
						bindings[i+1] = contractBinding{mapping: map[string]string{id: product.Upstream}}
					}
				case "wan-3.0":
					category, protocol = "video", "video-api"
					key = []string{"relay-808", "relay-chipan", "relay-chipan"}[i]
				}
				if key != "" {
					kind = constant.ChannelTypeTaskPlugin
					plugin, ok := gen.Get(key)
					require.True(t, ok)
					b := bindings[i+1]
					b.settings.TaskPluginKey = key
					bindings[i+1] = b
					configs[i+1] = plugin.Meta.ChannelRelayConfig(nil, nil)
				} else {
					cfg := &kitdto.AdvancedCustomConfig{Routes: []kitdto.AdvancedCustomRoute{{IncomingPath: "/v1/images/generations"}}}
					if i == 0 {
						cfg.Routes = append(cfg.Routes, kitdto.AdvancedCustomRoute{IncomingPath: "/v1/images/edits"})
					}
					configs[i+1] = cfg
				}
				rows = append(rows, AbilityWithChannel{Ability: Ability{ChannelId: i + 1, Group: "same", Model: id, Enabled: true}, ChannelType: kind})
			}
			meta := map[string]*Model{original: {Status: 1, Tags: "@mr:catalog:v1=" + category}, target: {Status: 1, Tags: "@mr:catalog:v1=" + category}}
			routes := buildContractRoutes(rows, bindings, configs, meta, gen)
			view := func(id string) *ModelContract {
				p := Pricing{ModelName: id, contractRoutes: routes[id]}
				return p.ScopedContract([]string{"same"}, "default", console_setting.DocsModelOverride{}, true)
			}
			full, limited := view(original), view(target)
			published := Pricing{ModelName: target, contractRoutes: routes[target]}
			published.sealContract(console_setting.DocsModelOverride{})
			require.True(t, published.RequiresContract(protocol), "unversioned clients cannot bypass the independent product's limits")
			require.Len(t, full.Conflicts, 1)
			require.Equal(t, target, full.Conflicts[0].Target)
			require.Empty(t, limited.Conflicts)
			require.Len(t, limited.Variants, 1)
			require.Len(t, full.Variants, 1)
			intent := ContractIntent{Protocol: protocol}
			require.Equal(t, map[string]map[int]bool{"same": {1: true}}, full.MatchingChannels(intent))
			require.Equal(t, map[string]map[int]bool{"same": {3: true}}, limited.MatchingChannels(intent))
			if product.ReferenceCost > 0 {
				intent.OutputFormat = "jpeg"
			} else if category == "video" {
				intent.Seconds = -1
				intent.StandardVideo = true
			} else {
				intent.Images = *limited.Variants[0].Capabilities.MaxImages + 1
			}
			require.NotEmpty(t, full.MatchingChannels(intent))
			require.Empty(t, limited.MatchingChannels(intent))
			if product.Plugin == "orbis-mj-four" {
				require.Equal(t, 1024, limited.Variants[0].Capabilities.MaxPromptLength)
				require.Equal(t, 4000, full.Variants[0].Capabilities.MaxPromptLength)
			}
			if category == "image" && full.Variants[0].Capabilities.ReferenceRoute == "always-edits" {
				intent.Path = "/v1/images/generations"
				require.Empty(t, full.MatchingChannels(intent))
				intent.Images = 0
				require.NotEmpty(t, full.MatchingChannels(intent))
				intent.Images = 1
				intent.Path = "/v1/images/edits"
				require.NotEmpty(t, full.MatchingChannels(intent))
			}
			data, err := common.Marshal(full)
			require.NoError(t, err)
			require.NotContains(t, string(data), target)
			require.NotContains(t, string(data), "channel_id")
		})
	}
}

func TestModelContractExclusiveImageGroups(t *testing.T) {
	gen := contractFixtureRegistry(t).Generation()
	for _, name := range []string{"seedream-5-5", "seedream-5.0-pro"} {
		meta := Model{ModelName: name, Status: 1, Tags: "@mr:catalog:v1=image"}
		a := Ability{Model: name, Group: "direct", ChannelId: 228, Enabled: true}
		rows := splitChannelRoutes(a, constant.ChannelTypeNewAPI, contractBinding{}, nil, meta, gen)
		a.ChannelId, a.Group = 238, "transfer"
		cfg := &kitdto.AdvancedCustomConfig{Routes: []kitdto.AdvancedCustomRoute{{IncomingPath: "/v1/images/generations", UpstreamPath: "/v1/images/generations"}}}
		up := splitProducts[name+"-官转"].Upstream
		rows = append(rows, splitChannelRoutes(a, constant.ChannelTypeAdvancedCustom, contractBinding{mapping: map[string]string{name: up}}, cfg, meta, gen)...)
		p := Pricing{ModelName: name, contractRoutes: rows}
		p.sealContract(console_setting.DocsModelOverride{})
		require.Empty(t, p.contractConflicts)
		for _, groups := range [][]string{{"transfer"}, {"direct"}, {"transfer", "direct"}, {"direct", "transfer"}} {
			view := p.PublishedContract(groups, "default", true)
			require.Len(t, view.Variants, 1)
			v := view.Variants[0]
			assert.Equal(t, groups[0], v.Group)
			assert.True(t, v.Capabilities.ValidImagePixels("1200x800"), "same public edit size on %s", groups[0])
			assert.Equal(t, name == "seedream-5-5" && groups[0] == "direct", v.Capabilities.ValidImagePixels("2560x2160"))
			out := view.MatchingChannels(ContractIntent{Protocol: v.Protocol, Path: "/v1/images/generations", Outputs: 2})
			if groups[0] == "transfer" {
				require.Equal(t, map[string]map[int]bool{"transfer": {238: true}}, out)
				require.Equal(t, 16, v.Capabilities.MaxOutputs)
				require.Positive(t, v.Capabilities.ReferenceImagePrice)
			} else {
				require.Empty(t, out)
				require.Zero(t, v.Capabilities.ReferenceImagePrice)
			}
		}
	}
}

func TestModelContractSeedreamWatermarkDelivery(t *testing.T) {
	const name, group = "seedream-5-5", "special"
	gen := contractFixtureRegistry(t).Generation()
	meta := Model{ModelName: name, Status: 1, Tags: "@mr:catalog:v1=image"}
	build := func(id int, base, mapped string) []contractRoute {
		ch := Channel{Id: id, Type: constant.ChannelTypeNewAPI, BaseURL: &base, ModelMapping: common.GetPointer(`{"seedream-5-5":"` + mapped + `"}`)}
		binding, err := readContractBinding(&ch)
		require.NoError(t, err)
		a := Ability{Model: name, Group: group, ChannelId: id, Enabled: true}
		return splitChannelRoutes(a, ch.Type, binding, nil, meta, gen)
	}
	limited := build(265, "https://manxiaobai.top/", "seedream-5.5")
	full := build(228, "https://full.example", "seedream-5.5-高速")
	p := Pricing{ModelName: name, contractRoutes: append(slices.Clone(limited), full...)}
	p.sealContract(console_setting.DocsModelOverride{})
	assert.True(t, p.RequiresContract("openai-images"))
	view := p.PublishedContract([]string{group}, "default", true)
	require.Empty(t, view.Conflicts)
	require.Len(t, view.Variants, 1)
	require.Equal(t, common.GetPointer(true), view.Variants[0].Capabilities.Watermark)
	require.True(t, view.Variants[0].Capabilities.OmitDefaultWatermark)
	reversed := Pricing{ModelName: name, contractRoutes: append(slices.Clone(full), limited...)}
	otherOrder := reversed.PublishedContract([]string{group}, "default", true)
	require.Equal(t, view.Variants, otherOrder.Variants)
	require.Equal(t, view.Version, otherOrder.Version)
	intent := ContractIntent{Protocol: "openai-images", Path: "/v1/images/generations", Outputs: 1, Ratio: "1:1", Resolution: "2K", OutputFormat: "png", Background: "auto"}
	assert.Equal(t, map[int]bool{265: true, 228: true}, view.MatchingChannels(intent)[group])
	intent.WatermarkSet = true
	for _, flag := range []bool{false, true} {
		intent.Watermark = flag
		assert.Equal(t, map[int]bool{228: true}, view.MatchingChannels(intent)[group])
	}
	other := Pricing{ModelName: name, contractRoutes: build(265, "https://other.example", "seedream-5.5")}
	control := other.PublishedContract([]string{group}, "default", true)
	assert.True(t, control.MatchingChannels(intent)[group][265])
	assert.False(t, control.Variants[0].Capabilities.OmitDefaultWatermark)
	alone := Pricing{ModelName: name, contractRoutes: limited}
	view = alone.PublishedContract([]string{group}, "default", true)
	require.Len(t, view.Variants, 1)
	assert.Equal(t, common.GetPointer(false), view.Variants[0].Capabilities.Watermark)
	intent.Watermark = false
	assert.Empty(t, view.MatchingChannels(intent))
	intent.WatermarkSet = false
	assert.True(t, view.MatchingChannels(intent)[group][265])
}

func TestModelContractImageGroupsIndependent(t *testing.T) {
	const id = "gpt-image-2.6-flare"
	p := Pricing{ModelName: id, EnableGroup: []string{"single", "batch", "peer"}}
	for i, g := range p.EnableGroup {
		v := ModelContractVariant{Group: g, Protocol: "openai-images", Category: "image", Endpoints: []string{"image-generation", "image-edits"}, Capabilities: imageContractDefault(id, "").ModelCapabilities}
		p.contractRoutes = append(p.contractRoutes, contractRoute{ModelContractVariant: v, channelID: i + 1, priced: true, product: id, singleOutput: i == 0})
	}
	p.sealContract(console_setting.DocsModelOverride{})
	listing := p.ScopedContract(p.EnableGroup, "default", console_setting.DocsModelOverride{}, false, true)
	require.Len(t, listing.Variants, 3)
	require.True(t, listing.GroupScoped)
	require.True(t, p.RequiresContract("openai-images"))
	for _, groups := range [][]string{{"single"}, {"batch"}, {"single", "batch"}, {"batch", "single", "peer"}} {
		view := p.PublishedContract(groups, "default", false)
		require.NotEmpty(t, view.Variants)
		assert.Empty(t, view.Conflicts)
		multi := ContractIntent{Protocol: "openai-images", Outputs: 2}
		if groups[0] == "single" {
			require.Len(t, view.Variants, 1)
			assert.Equal(t, 1, view.Variants[0].Capabilities.MaxOutputs)
			assert.Empty(t, view.MatchingChannels(multi))
		} else {
			want := map[string]map[int]bool{"batch": {2: true}}
			if len(groups) > 1 {
				want["peer"] = map[int]bool{3: true}
			}
			assert.Equal(t, want, view.MatchingChannels(multi))
		}
	}
}

func TestModelContractBatchUsesOnlyDeliverableChannels(t *testing.T) {
	const id = "gpt-image-2.6-flare"
	v := ModelContractVariant{Protocol: "openai-images", Category: "image", Group: "same", Endpoints: []string{"image-generation", "image-edits"}, Capabilities: imageContractDefault(id, "").ModelCapabilities}
	p := Pricing{ModelName: id, contractRoutes: []contractRoute{{ModelContractVariant: v, channelID: 1, product: id}, {ModelContractVariant: v, channelID: 2, product: id}}}
	doc := console_setting.DocsModelOverride{Variants: []console_setting.DocsModelVariant{{ChannelID: 2, Capabilities: &console_setting.ModelCapabilities{MaxOutputs: 1}}}}
	view := p.ScopedContract([]string{v.Group}, "default", doc, true)
	require.Len(t, view.Variants, 1)
	i := ContractIntent{Protocol: v.Protocol, Path: "/v1/images/generations", VariantID: view.Variants[0].VariantID, Outputs: 2}
	require.Equal(t, map[int]bool{1: true}, view.MatchingChannels(i)[v.Group])
	i.Outputs = 1
	require.Equal(t, map[int]bool{1: true, 2: true}, view.MatchingChannels(i)[v.Group])
	p.contractRoutes = p.contractRoutes[1:]
	only := p.ScopedContract([]string{v.Group}, "default", doc, true)
	require.Equal(t, 1, only.Variants[0].Capabilities.MaxOutputs)
}

func TestModelContractBatchIgnoresPriorityOnSingleOnlyRoutes(t *testing.T) {
	const id = "gpt-image-2.6-flare"
	for _, raw := range []string{`{"n":1}`, `{"operations":[{"mode":"set","path":"n","value":1}]}`, `{"operations":[{"mode":"delete","path":"n"}]}`} {
		gen := contractFixtureRegistry(t).Generation()
		ch := Channel{Id: 2, ParamOverride: &raw}
		binding, err := readContractBinding(&ch)
		require.NoError(t, err)
		all := []AbilityWithChannel{{Ability: Ability{Model: id, Group: "direct", ChannelId: 1, Enabled: true}, ChannelType: constant.ChannelTypeNewAPI}, {Ability: Ability{Model: id, Group: "direct", ChannelId: 2, Enabled: true, Priority: common.GetPointer(int64(80))}, ChannelType: constant.ChannelTypeNewAPI}}
		rows := buildContractRoutes(all, map[int]contractBinding{1: {}, 2: binding}, nil, map[string]*Model{id: {ModelName: id, Status: 1, Tags: "@mr:catalog:v1=image", Endpoints: `["image-generation","image-edits"]`}}, gen)
		p := Pricing{ModelName: id, contractRoutes: rows[id]}
		p.sealContract(console_setting.DocsModelOverride{Capabilities: &console_setting.ModelCapabilities{MaxOutputs: 10}})
		view := p.PublishedContract([]string{"direct"}, "default", true)
		require.Equal(t, map[int]bool{1: true}, view.MatchingChannels(ContractIntent{Protocol: "openai-images", Outputs: 2})["direct"], raw)
		require.Equal(t, map[int]bool{1: true, 2: true}, view.MatchingChannels(ContractIntent{Protocol: "openai-images", Outputs: 1})["direct"], raw)
	}
}

func TestModelContractPixelRoute(t *testing.T) {
	const id = "gpt-image-2.6-flare"
	v := ModelContractVariant{Protocol: "openai-images", Category: "image", Group: "same", Endpoints: []string{"image-generation", "image-edits"}, Capabilities: imageContractDefault(id, "").ModelCapabilities}
	p := Pricing{ModelName: id, contractRoutes: []contractRoute{{ModelContractVariant: v, channelID: 1, product: id}, {ModelContractVariant: v, channelID: 2, product: id}}}
	doc := console_setting.DocsModelOverride{Variants: []console_setting.DocsModelVariant{{ChannelID: 2, Capabilities: &console_setting.ModelCapabilities{CustomPixels: common.GetPointer(false)}}}}
	view := p.ScopedContract([]string{v.Group}, "default", doc, true)
	require.Len(t, view.Variants, 1)
	i := ContractIntent{Protocol: v.Protocol, Path: "/v1/images/edits", Images: 1, Size: "1536x1024"}
	assert.Equal(t, map[int]bool{1: true}, view.MatchingChannels(i)[v.Group])
	for _, bad := range []string{"1537x1024", "3840x256", "4000x1024", "100x100"} {
		i.Size = bad
		assert.Empty(t, view.MatchingChannels(i), bad)
	}
	i.Size = "2K"
	assert.Equal(t, map[int]bool{1: true, 2: true}, view.MatchingChannels(i)[v.Group])
	i.Resolution = "1280x720"
	assert.Empty(t, view.MatchingChannels(i), "two incompatible size fields")
	i.Size = ""
	assert.Equal(t, map[int]bool{1: true}, view.MatchingChannels(i)[v.Group])
	i.Resolution = ""
	i.Size = "1280x720"
	i.Ratio = "1:1"
	assert.Empty(t, view.MatchingChannels(i), "pixels already determine the ratio")
}

func TestModelContractSubsetUsesOnlyItsDeclaredTiers(t *testing.T) {
	const id = "gpt-image-2.6-flare"
	v := ModelContractVariant{Protocol: "openai-images", Category: "image", Group: "same", Endpoints: []string{"image-generation", "image-edits"}, Capabilities: imageContractDefault(id, "").ModelCapabilities}
	p := Pricing{ModelName: id, contractRoutes: []contractRoute{{ModelContractVariant: v, channelID: 1, product: id}, {ModelContractVariant: v, channelID: 2, product: id}}}
	doc := console_setting.DocsModelOverride{Variants: []console_setting.DocsModelVariant{{ChannelID: 2, Capabilities: &console_setting.ModelCapabilities{
		CustomPixels: common.GetPointer(false), MaxOutputs: 1, Resolutions: []string{"1K", "2K"}, DefaultResolution: "1K",
	}}}}
	view := p.ScopedContract([]string{v.Group}, "default", doc, true)
	require.Len(t, view.Variants, 1)
	for _, tc := range []struct {
		size string
		n    int
		both bool
	}{{"1K", 1, true}, {"2K", 1, true}, {"auto", 1, false}, {"4K", 1, false}, {"1280x720", 1, false}, {"2K", 2, false}} {
		matched := view.MatchingChannels(ContractIntent{Protocol: v.Protocol, Size: tc.size, Outputs: tc.n})[v.Group]
		assert.True(t, matched[1], tc.size)
		assert.Equal(t, tc.both, matched[2], tc.size)
	}
	assert.False(t, view.MatchingChannels(ContractIntent{Protocol: v.Protocol, Outputs: 1})[v.Group][2], "omission cannot switch the default from auto to 1K")
	assert.False(t, view.MatchingChannels(ContractIntent{Protocol: v.Protocol, Resolution: "1K", Ratio: "3:2"})[v.Group][2], "the pixel encoder has no independent aspect control")
	only := Pricing{ModelName: id, contractRoutes: p.contractRoutes[1:]}
	limited := only.ScopedContract([]string{v.Group}, "default", doc, true)
	require.Len(t, limited.Variants, 1)
	assert.Empty(t, limited.Variants[0].Capabilities.AspectRatios, "the clients would turn tiers back into unsupported pixels")
	assert.Empty(t, limited.Variants[0].Capabilities.DefaultAspectRatio)
	assert.Equal(t, []string{"1K", "2K"}, limited.Variants[0].Capabilities.Resolutions)
	doc.Variants[0].Capabilities.Resolutions = []string{"1K", "8K"}
	require.Empty(t, p.ScopedContract([]string{v.Group}, "default", doc, true).Variants, "incomparable tier lists cannot be combined")
}

func TestModelContractNoUnionOfBatchAndPixels(t *testing.T) {
	const id = "gpt-image-2.6-flare"
	v := ModelContractVariant{Protocol: "openai-images", Category: "image", Group: "same", Endpoints: []string{"image-generation", "image-edits"}, Capabilities: imageContractDefault(id, "").ModelCapabilities}
	p := Pricing{ModelName: id, contractRoutes: []contractRoute{{ModelContractVariant: v, channelID: 1, product: id}, {ModelContractVariant: v, channelID: 2, product: id}}}
	doc := console_setting.DocsModelOverride{Variants: []console_setting.DocsModelVariant{{ChannelID: 1, Capabilities: &console_setting.ModelCapabilities{CustomPixels: common.GetPointer(false)}}, {ChannelID: 2, Capabilities: &console_setting.ModelCapabilities{MaxOutputs: 1}}}}
	view := p.ScopedContract([]string{v.Group}, "default", doc, true)
	require.Empty(t, view.MatchingChannels(ContractIntent{Protocol: v.Protocol, Size: "1280x720", Outputs: 2}))
	require.Equal(t, map[int]bool{2: true}, view.MatchingChannels(ContractIntent{Protocol: v.Protocol, Size: "1280x720", Outputs: 1})[v.Group])
	require.Equal(t, map[int]bool{1: true}, view.MatchingChannels(ContractIntent{Protocol: v.Protocol, Size: "2K", Outputs: 2})[v.Group])
	require.Len(t, view.Variants, 1, "one product, with conditional output counts")
	assert.Equal(t, 1, view.Variants[0].Capabilities.ImageOutputLimits["pixels"])
	assert.Equal(t, 10, view.Variants[0].Capabilities.ImageOutputLimits["2K"])
	assert.Equal(t, map[int]bool{1: true}, view.MatchingChannels(ContractIntent{Protocol: v.Protocol, Outputs: 2})[v.Group])
	assert.Empty(t, view.MatchingChannels(ContractIntent{Protocol: v.Protocol, Outputs: 2, Ratio: "16:9"}))
	slices.Reverse(p.contractRoutes)
	assert.Equal(t, view.Version, p.ScopedContract([]string{v.Group}, "default", doc, true).Version)
}

func TestModelContractFixedEditPresets(t *testing.T) {
	v := ModelContractVariant{Protocol: "openai-images", Category: "image", Capabilities: console_setting.ModelCapabilities{
		CustomPixels: common.GetPointer(false), Resolutions: []string{"1024x1024", "1024x1536", "1536x1024", "2048x1365"},
	}}
	for _, tc := range []struct {
		width, height int
		mask          bool
		want          string
		ok            bool
	}{
		{1200, 800, false, "1536x1024", true}, {720, 1280, false, "1024x1536", true}, {2048, 1365, false, "2048x1365", true},
		{1536, 1024, true, "1536x1024", true}, {1200, 800, true, "", false},
	} {
		size, ratio, ok := v.FixedEditFrame(tc.width, tc.height, tc.mask)
		assert.Equal(t, tc.ok, ok)
		assert.Empty(t, ratio)
		if ok {
			assert.Equal(t, tc.want, size)
		}
	}
	v.Capabilities.Resolutions = []string{"1K", "2K"}
	v.Capabilities.AspectRatios = []string{"1:1", "16:9", "9:16"}
	size, ratio, ok := v.FixedEditFrame(1200, 700, false)
	require.True(t, ok)
	require.Empty(t, size)
	require.Equal(t, "16:9", ratio)
	v.Capabilities.AspectRatios = append(v.Capabilities.AspectRatios, "auto")
	size, ratio, ok = v.FixedEditFrame(1200, 700, false)
	require.True(t, ok)
	require.Empty(t, size)
	require.Empty(t, ratio)
}

func TestModelContractTierOnlyEdit(t *testing.T) {
	v := ModelContractVariant{Protocol: "openai-images", Category: "image", Endpoints: []string{"image-edits"}, Capabilities: console_setting.ModelCapabilities{
		ImageProfile: "gpt-image-2.6", CustomPixels: common.GetPointer(false), Resolutions: []string{"1K", "2K"}, DefaultResolution: "2K", MaxImages: common.GetPointer(2),
	}}
	for _, size := range []string{"auto", "4K", "1280x720", "3:2", "2K"} {
		i := ContractIntent{Protocol: v.Protocol, Path: "/v1/images/edits", Images: 1, Size: size}
		if size == "3:2" {
			i.Ratio = size
		}
		assert.Equal(t, size == "2K", v.accepts(i), size)
	}
}

func TestModelContractUnknownBatch(t *testing.T) {
	v := ModelContractVariant{Protocol: "openai-images", Category: "image", Endpoints: []string{"image-generation"}}
	i := ContractIntent{Protocol: v.Protocol, Outputs: 2}
	require.False(t, v.accepts(i))
	v.Capabilities.MaxOutputs = 1
	require.False(t, v.accepts(i))
	v.Capabilities.MaxOutputs = 2
	require.True(t, v.accepts(i))
}

func TestModelContractSeedreamTransfer(t *testing.T) {
	gen := contractFixtureRegistry(t).Generation()
	for _, tc := range []struct{ id, mapped string }{{"seedream-5-5", "seedream-5.5-官转"}, {"seedream-5.0-pro", "seedream-5.0-pro-官转"}} {
		name := tc.id + "-官转"
		cfg := &kitdto.AdvancedCustomConfig{Routes: []kitdto.AdvancedCustomRoute{{IncomingPath: "/v1/images/generations", UpstreamPath: "/v1/images/generations"}}}
		a := Ability{Model: name, Group: "transfer", ChannelId: 238, Enabled: true}
		rows := splitChannelRoutes(a, constant.ChannelTypeAdvancedCustom, contractBinding{mapping: map[string]string{name: tc.mapped}}, cfg, Model{ModelName: name, Tags: "@mr:catalog:v1=image"}, gen)
		view := (Pricing{ModelName: name, contractRoutes: rows}).PublishedContract([]string{a.Group}, "default", true)
		require.Len(t, view.Variants, 1)
		v := view.Variants[0]
		assert.Equal(t, 14, *v.Capabilities.MaxImages)
		assert.Equal(t, 16, v.Capabilities.MaxOutputs)
		assert.Equal(t, []string{"png"}, v.Capabilities.OutputFormats)
		doc := console_setting.DocsModelOverride{Capabilities: &console_setting.ModelCapabilities{
			Resolutions: []string{"1K"}, DefaultResolution: "1K", CustomPixels: common.GetPointer(false), MaxImages: common.GetPointer(3),
		}}
		narrow := (Pricing{ModelName: name, contractRoutes: rows}).ScopedContract([]string{a.Group}, "default", doc, true)
		require.Len(t, narrow.Variants, 1)
		caps := narrow.Variants[0].Capabilities
		assert.Equal(t, []string{"1K"}, caps.Resolutions)
		assert.Equal(t, "1K", caps.DefaultResolution)
		assert.False(t, *caps.CustomPixels)
		assert.Equal(t, 3, *caps.MaxImages)
		assert.Empty(t, narrow.MatchingChannels(ContractIntent{Protocol: v.Protocol, Size: "2K"}))
		assert.Empty(t, narrow.MatchingChannels(ContractIntent{Protocol: v.Protocol, Size: "2048x2048"}))
		for _, c := range []struct {
			images, outputs             int
			layer, sequence, mask, want bool
		}{
			{0, 16, false, false, false, true}, {14, 1, false, false, false, true}, {15, 1, false, false, false, false}, {1, 17, false, false, false, false},
			{1, 1, true, false, false, true}, {0, 1, true, false, false, false}, {2, 1, true, false, false, false}, {1, 2, true, false, false, false},
			{1, 1, false, true, false, false}, {1, 1, false, false, true, false},
		} {
			assert.Equal(t, c.want, v.accepts(ContractIntent{Protocol: v.Protocol, Path: "/v1/images/generations", Images: c.images, Outputs: c.outputs, Layers: c.layer, Sequence: c.sequence, Mask: c.mask}), "%s %+v", name, c)
		}
	}
}

func TestModelContractMJStandbyDoesNotChangePublicProduct(t *testing.T) {
	gen := contractFixtureRegistry(t, "yy-mj-fast").Generation()
	for _, name := range []string{"midjourney-v8.2", "midjourney-v9"} {
		plugin, _ := gen.Get("yy-mj-fast")
		binding := contractBinding{settings: kitdto.ChannelSettings{TaskPluginKey: plugin.Meta.Key}}
		meta := Model{ModelName: name, Status: 1, Tags: "@mr:catalog:v1=image"}
		base := Ability{Model: name, Group: "images", ChannelId: 105, Enabled: true}
		rows := splitChannelRoutes(base, constant.ChannelTypeNewAPI, contractBinding{mapping: map[string]string{name: "Midjourney-全系列"}}, nil, meta, gen)
		base.ChannelId = 246
		backup := splitChannelRoutes(base, constant.ChannelTypeTaskPlugin, binding, plugin.Meta.ChannelRelayConfig(nil, nil), meta, gen)
		p := Pricing{ModelName: name, contractRoutes: append(rows, backup...)}
		view := p.PublishedContract([]string{"images"}, "default", true)
		require.Len(t, view.Variants, 1)
		require.Equal(t, 5, *view.Variants[0].Capabilities.MaxImages)
		intent := ContractIntent{Protocol: "openai-images", Images: 2, VariantID: view.Variants[0].VariantID}
		require.Equal(t, map[int]bool{105: true}, view.MatchingChannels(intent)["images"])
		follow := ContractIntent{Protocol: "openai-images", OriginTask: true, FastTask: true}
		if name == "midjourney-v8.2" {
			require.Equal(t, map[int]bool{246: true}, view.MatchingChannels(follow)["images"])
		} else {
			require.Empty(t, view.MatchingChannels(follow))
		}
		channelrouting.MarkPendingDisable(105, 60e9)
		t.Cleanup(func() { channelrouting.ClearPendingDisable(105) })
		assert.Equal(t, map[int]bool{246: true}, view.MatchingChannels(intent)["images"], name)
		for _, alter := range []func(*ContractIntent){func(i *ContractIntent) { i.Images = 5 }, func(i *ContractIntent) { i.NonInlineReference = true }, func(i *ContractIntent) { i.ReferenceBytes = 8388609 }, func(i *ContractIntent) { i.Size = "1:1" }, func(i *ContractIntent) { i.Resolution = "2K" }, func(i *ContractIntent) { i.FastIncompatible = true }, func(i *ContractIntent) { i.OriginTask = true }} {
			other := intent
			alter(&other)
			assert.False(t, view.MatchingChannels(other)["images"][246])
		}
		channelrouting.ClearPendingDisable(105)
	}
}

func TestModelContractProviderLimits(t *testing.T) {
	registry := contractFixtureRegistry(t, "yy-mj-fast")
	for _, name := range []string{"midjourney-v8.2", "midjourney-v9"} {
		plugin, _ := registry.Get("yy-mj-fast")
		a := Ability{Model: name, Group: "images", ChannelId: 246, Enabled: true}
		binding := contractBinding{settings: kitdto.ChannelSettings{TaskPluginKey: plugin.Meta.Key}}
		config := plugin.Meta.ChannelRelayConfig(nil, nil)
		rows := splitChannelRoutes(a, constant.ChannelTypeTaskPlugin, binding, config, Model{ModelName: name, Tags: "@mr:catalog:v1=image"}, registry.Generation())
		p := Pricing{ModelName: name, contractRoutes: rows}
		p.sealContract(console_setting.DocsModelOverride{})
		if !assert.Empty(t, p.contractRoutes, "a four-image decoder must not receive the five-image product") {
			continue
		}
		require.Empty(t, p.contractConflicts[0].Target, "a standby never creates a public model on its own")
	}
	for _, id := range []string{"gpt-image-2.6-flare", "gpt-image-2.6-sunburst", "gpt-image-2.5-flare"} {
		a := Ability{Model: id + "-受限", Group: "images", ChannelId: 30, Enabled: true}
		cfg := &kitdto.AdvancedCustomConfig{Routes: []kitdto.AdvancedCustomRoute{{IncomingPath: "/v1/images/generations", UpstreamPath: "/v1/images/generations"}}}
		rows := splitChannelRoutes(a, constant.ChannelTypeAdvancedCustom, contractBinding{mapping: map[string]string{a.Model: id}}, cfg, Model{ModelName: a.Model, Tags: "@mr:catalog:v1=image"}, registry.Generation())
		view := (Pricing{ModelName: a.Model, contractRoutes: rows}).PublishedContract([]string{a.Group}, "default", true)
		require.Len(t, view.Variants, 1)
		caps := view.Variants[0].Capabilities
		assert.Equal(t, 1, caps.MaxOutputs, id)
		assert.NotContains(t, caps.OutputFormats, "gif", id)
		assert.NotContains(t, caps.OutputFormats, "svg", id)
		assert.Empty(t, view.MatchingChannels(ContractIntent{Protocol: "openai-images", Outputs: 2}))
	}
}

func TestModelContractOperatorDefinedAlias(t *testing.T) {
	// Use the very same opaque image product that the three clients exercise.
	const id = "unlisted-4711"
	doc, err := console_setting.ParseDocsConfig(`{"model_overrides":[{"model_id":"unlisted-4711","capabilities":{"image_profile":"gpt-image-2.6","max_images":2,"max_outputs":2,"max_prompt_length":17,"reference_route":"always-generations","aspect_ratios":["1:1","4:3"],"default_aspect_ratio":"4:3","resolutions":["1K","2K"],"default_resolution":"2K","qualities":["low","xhigh"],"default_quality":"xhigh","output_formats":["jpeg","png"],"default_output_format":"png"}}]}`)
	require.NoError(t, err)
	route := contractRoute{channelID: 1, priced: true, ModelContractVariant: ModelContractVariant{Group: "default", Category: "image", Protocol: "openai-images", Endpoints: []string{"image-generation"}}}
	p := Pricing{ModelName: id, contractRoutes: []contractRoute{route}}
	p.sealContract(doc.ModelOverrides[0])
	view := p.PublishedContract([]string{"default"}, "default", false)
	require.Len(t, view.Variants, 1)
	require.Equal(t, 2, *view.Variants[0].Capabilities.MaxImages)
	intent := ContractIntent{Protocol: "openai-images", Path: "/v1/images/generations", Images: 2, Outputs: 2, PromptLength: 17, Quality: "xhigh", OutputFormat: "png", Ratio: "4:3", Resolution: "2K"}
	require.NotEmpty(t, view.MatchingChannels(intent))
	intent.Images++
	require.Empty(t, view.MatchingChannels(intent))
}

func TestModelContractCatalogLimitDoesNotCreateAnotherProduct(t *testing.T) {
	// Setting the same zero ceiling for every group does not identify a weak supplier.
	const id = "gpt-image-2.6-flare"
	v := ModelContractVariant{Group: "standard", Protocol: "openai-images", Category: "image", Endpoints: []string{"image-generation", "image-edits"}, Capabilities: imageContractDefault(id, "").ModelCapabilities}
	p := Pricing{ModelName: id, contractRoutes: []contractRoute{{product: id, ModelContractVariant: v, channelID: 1, priced: true}}}
	doc := console_setting.DocsModelOverride{Capabilities: &console_setting.ModelCapabilities{MaxImages: common.GetPointer(0)}}
	view := p.ScopedContract([]string{v.Group}, "default", doc, false)
	require.Empty(t, view.Conflicts)
	require.Len(t, view.Variants, 1)
	require.Zero(t, *view.Variants[0].Capabilities.MaxImages)
	require.Equal(t, 10, view.Variants[0].Capabilities.MaxOutputs)
}

func TestModelContractZeroReferencesWithEditEndpoint(t *testing.T) {
	// Publishing an edits route does not override a zero reference ceiling.
	const id = "seedream-5-5"
	v := ModelContractVariant{Group: "default", Protocol: "openai-images", Category: "image", Endpoints: []string{"image-generation", "image-edits"}, Capabilities: imageContractDefault(id, "").ModelCapabilities}
	p := Pricing{ModelName: id, contractRoutes: []contractRoute{{ModelContractVariant: v, channelID: 1}, {ModelContractVariant: v, channelID: 2}}}
	doc := console_setting.DocsModelOverride{Variants: []console_setting.DocsModelVariant{{ChannelID: 2, Capabilities: &console_setting.ModelCapabilities{MaxImages: common.GetPointer(0)}}}}
	view := p.ScopedContract([]string{"default"}, "default", doc, true)
	// A generic local restriction cannot opt an unrelated channel into
	// transfer-specific upstream semantics or a new price.
	require.Len(t, view.Conflicts, 2)
	for _, issue := range view.Conflicts {
		require.Empty(t, issue.Target)
	}
	require.Empty(t, view.MatchingChannels(ContractIntent{Protocol: v.Protocol, Images: 1}))
}

func TestModelContractPreviewStandbyPreservesFrameRatio(t *testing.T) {
	const name, upstream, group = "kling-4.5-样片-16s-按条", "kling-v4.5-preview", "media"
	gen := contractFixtureRegistry(t, "relay-kazang", "manxiaobai-video").Generation()
	meta := Model{ModelName: name, Tags: "@mr:catalog:v1=video,@mr:vcap:v1=m:t2v+i2v;r:480p;a:16:9+9:16+1:1;d:16;ri:1;rv:0;ra:0;au:0;sd:0"}
	var rows []contractRoute
	for _, tc := range []struct {
		id       int
		priority int64
		key      string
	}{{99, 20, "relay-kazang"}, {260, 10, "manxiaobai-video"}} {
		plugin, ok := gen.Get(tc.key)
		require.True(t, ok)
		b := contractBinding{settings: kitdto.ChannelSettings{TaskPluginKey: tc.key}, mapping: map[string]string{name: upstream}}
		a := Ability{Model: name, Group: group, ChannelId: tc.id, Enabled: true, Priority: &tc.priority}
		rows = append(rows, splitChannelRoutes(a, constant.ChannelTypeTaskPlugin, b, plugin.Meta.ChannelRelayConfig(nil, nil), meta, gen)...)
	}
	require.Len(t, rows, 2)
	for range 2 {
		slices.Reverse(rows)
		price := Pricing{ModelName: name, EnableGroup: []string{group}, contractRoutes: slices.Clone(rows)}
		price.sealContract(console_setting.DocsModelOverride{})
		v := price.PublishedContract([]string{group}, "default", true)
		require.Len(t, v.Variants, 1, "the second provider must not hide the first")
		require.True(t, price.RequiresContract("video-api"))
		require.ElementsMatch(t, []string{"text", "image"}, v.Variants[0].Capabilities.Modes)
		intent := ContractIntent{Protocol: "video-api", StandardVideo: true, Mode: "text", Ratio: "9:16", Seconds: 16, Resolution: "480p", VariantID: v.Variants[0].VariantID}
		require.Equal(t, map[int]bool{99: true, 260: true}, v.MatchingChannels(intent)[group])
		intent.Mode, intent.Images = "image", 1
		require.Equal(t, map[int]bool{99: true}, v.MatchingChannels(intent)[group])
		intent.VariantID = ""
		require.Equal(t, map[int]bool{99: true}, v.MatchingChannels(intent)[group])
		intent.Ratio = ""
		require.Equal(t, map[int]bool{99: true, 260: true}, v.MatchingChannels(intent)[group])
		intent.Mode, intent.Images = "frames", 2
		require.Empty(t, v.MatchingChannels(intent))
	}
	// The same endpoint does not authorize an equal-priority, differently mapped or unpriced peer.
	for _, alter := range []func(*contractRoute){
		func(r *contractRoute) { r.priority = rows[0].priority },
		func(r *contractRoute) { r.upstream = "different" },
		func(r *contractRoute) { r.priced = !rows[0].priced },
	} {
		other := slices.Clone(rows)
		alter(&other[1])
		v := (Pricing{ModelName: name, contractRoutes: other}).PublishedContract([]string{group}, "default", true)
		require.Empty(t, v.Variants)
		require.Len(t, v.Conflicts, 2)
	}
}

func TestModelContractMappedClaudeVersion(t *testing.T) {
	gen := contractFixtureRegistry(t).Generation()
	for name, mapped := range map[string]string{
		"claude-sonnet-4-6": "claude-sonnet-4.6", "claude-sonnet-5-5": "claude-sonnet-5.5",
		"claude-opus-5-5": "claude-opus-5.5", "claude-fable-5-1": "claude-fable-5.1", "claude-fable-5-2": "claude-fable-5.2",
	} {
		t.Run(name, func(t *testing.T) {
			meta := Model{ModelName: name, Status: 1, Tags: "@mr:catalog:v1=text", Endpoints: `["anthropic","openai"]`}
			var rows []contractRoute
			for i, target := range []string{name, mapped, mapped + "-unlisted"} {
				b := contractBinding{mapping: map[string]string{name: target}}
				a := Ability{Model: name, Group: "kiro", ChannelId: 182 + i, Enabled: true}
				part := splitChannelRoutes(a, constant.ChannelTypeAnthropic, b, nil, meta, gen)
				require.NotEmpty(t, part)
				require.Equal(t, target, part[0].upstream, "capability lookup must never rewrite the wire ID")
				rows = append(rows, part...)
			}
			view := (Pricing{ModelName: name, contractRoutes: rows}).PublishedContract([]string{"kiro"}, "default", true)
			for _, protocol := range []string{"messages", "chatCompletions"} {
				got := view.MatchingChannels(ContractIntent{Protocol: protocol, Effort: "high"})
				require.Equal(t, map[int]bool{182: true, 183: true}, got["kiro"], protocol)
			}
		})
	}
}

func TestModelContractMissingEffortAndParameterBounds(t *testing.T) {
	for _, name := range []string{"claude-sonnet-4-6", "claude-sonnet-5-5", "claude-opus-5-5", "claude-fable-5-1", "claude-fable-5-2"} {
		efforts, def := documentedModelEfforts(name)
		v := ModelContractVariant{Group: "kiro", Category: "text", Protocol: "messages"}
		intent := ContractIntent{Protocol: "messages", Effort: "high"}
		require.False(t, v.accepts(intent))
		p := Pricing{ModelName: name, contractRoutes: []contractRoute{{ModelContractVariant: v, channelID: 1, priced: true}}}
		v.Capabilities.Efforts, v.Capabilities.DefaultEffort = efforts, def
		p.contractRoutes = append(p.contractRoutes, contractRoute{ModelContractVariant: v, channelID: 2, priced: true})
		view := p.ScopedContract([]string{"kiro"}, "default", console_setting.DocsModelOverride{}, false)
		require.Len(t, view.Conflicts, 1)
		require.Equal(t, map[string]map[int]bool{"kiro": {2: true}}, view.MatchingChannels(intent))
	}
	c := console_setting.ModelCapabilities{ImageProfile: "fixture", ReferenceRoute: "always-generations", MaxOutputs: 2, MaxPromptLength: 3, Qualities: []string{"medium"}, OutputFormats: []string{"png"}}
	v := ModelContractVariant{Protocol: "openai-images", Endpoints: []string{"image-generation", "image-edits"}, Capabilities: c}
	ok := ContractIntent{Protocol: v.Protocol, Path: "/v1/images/generations", PromptLength: 3, Outputs: 2, Quality: "medium", OutputFormat: "png"}
	require.True(t, v.accepts(ok))
	for _, change := range []func(*ContractIntent){func(i *ContractIntent) { i.PromptLength++ }, func(i *ContractIntent) { i.Outputs++ }, func(i *ContractIntent) { i.Quality = "high" }, func(i *ContractIntent) { i.OutputFormat = "jpeg" }, func(i *ContractIntent) { i.Complexity = "low" }, func(i *ContractIntent) { i.Background = "opaque" }, func(i *ContractIntent) { i.Path = "/v1/images/edits" }} {
		bad := ok
		change(&bad)
		require.False(t, v.accepts(bad))
	}
}

func TestModelContractCrossProtocolProduct(t *testing.T) {
	for _, same := range []bool{false, true} {
		p := Pricing{ModelName: "photo"}
		for i, protocol := range []string{"google-images", "openai-images"} {
			limit := 4
			if !same && i == 1 {
				limit = 1
			}
			caps := console_setting.ModelCapabilities{MaxImages: &limit, MaxOutputs: 1}
			if i == 0 {
				caps.Efforts = []string{"minimal", "high"}
			}
			v := ModelContractVariant{Group: []string{"native", "compat"}[i], Category: "image", Protocol: protocol,
				Endpoints: [][]string{{"gemini"}, {"image-generation", "image-edits"}}[i], Capabilities: caps}
			p.contractRoutes = append(p.contractRoutes, contractRoute{channelID: i + 1, priced: true, ModelContractVariant: v})
		}
		for _, groups := range [][]string{{"native"}, {"compat"}, {"native", "compat"}} {
			view := p.PublishedContract(groups, "default", false)
			if same {
				require.Len(t, view.Variants, len(groups))
				continue
			}
			require.Len(t, view.Variants, 1, "Auto cannot borrow another group's image capabilities")
			require.Equal(t, groups[0], view.Variants[0].Group)
			require.Empty(t, view.Conflicts)
		}
		// Within one sales group a protocol difference is not isolation.
		p.contractRoutes[1].Group = "native"
		view := p.PublishedContract([]string{"native"}, "default", false)
		if same {
			require.Len(t, view.Variants, 2)
		} else {
			require.Empty(t, view.Variants, "a different protocol cannot hide an incompatible product")
			require.Len(t, view.Conflicts, 2)
		}
	}
	voice := ModelContractVariant{Protocol: "audio-speech", Category: "audio"}
	require.True(t, voice.accepts(ContractIntent{Protocol: voice.Protocol, VoiceInstructions: true}), "legacy speech with no switch matches clients")
}

func TestModelContractSnapshotPinsGroupPrices(t *testing.T) {
	resetPricingEndpointTestTables(t)
	old, overrides := ratio_setting.GroupRatio2JSONString(), ratio_setting.GroupGroupRatio2JSONString()
	t.Cleanup(func() {
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(old))
		require.NoError(t, ratio_setting.UpdateGroupGroupRatioByJSONString(overrides))
	})
	insertPricingEndpointChannel(t, 103, constant.ChannelTypeOpenAI, kitdto.ChannelOtherSettings{})
	insertPricingEndpointAbility(t, 103, "gpt-6.3-astra")
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1}`))
	require.NoError(t, ratio_setting.UpdateGroupGroupRatioByJSONString(`{"vip":{"default":0.5}}`))
	initial := GetCatalogSnapshot()
	price, found := initial.Pricing("gpt-6.3-astra")
	require.True(t, found)
	version := func(p Pricing, user string) string {
		return p.PublishedContract([]string{"default"}, user, true).Version
	}
	standard, vip := version(price, "default"), version(price, "vip")
	require.NotEqual(t, standard, vip)
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":3}`))
	require.NoError(t, ratio_setting.UpdateGroupGroupRatioByJSONString(`{"vip":{"default":0}}`))
	RefreshPricing()
	latest := GetCatalogSnapshot()
	require.Equal(t, standard, version(price, "default"))
	require.Equal(t, vip, version(price, "vip"))
	require.NotEqual(t, initial.Revision, latest.Revision)
	visible := map[string]string{"default": "Default"}
	require.Equal(t, map[string]float64{"default": 0.5}, initial.GroupRatios("vip", visible))
	require.Equal(t, map[string]float64{"default": 0}, latest.GroupRatios("vip", visible))
	require.Equal(t, map[string]float64{"default": 1}, initial.GroupRatios("default", visible))
	require.Equal(t, map[string]float64{"default": 3}, latest.GroupRatios("default", visible))
	changed, _ := latest.Pricing("gpt-6.3-astra")
	require.NotEqual(t, standard, version(changed, "default"))
	require.NotEqual(t, vip, version(changed, "vip"))
}

func TestModelContractRestrictionsRespectModelSelectors(t *testing.T) {
	const first = "gpt-image-2.6-flare"
	const second = "gpt-image-2.6-sunburst"
	const group = "standard"
	gen := contractFixtureRegistry(t).Generation()
	cfg := &kitdto.AdvancedCustomConfig{Routes: []kitdto.AdvancedCustomRoute{{IncomingPath: "/v1/images/generations"}, {IncomingPath: "/v1/images/edits"}}}
	for _, tc := range []struct {
		name, conditions, logic string
		restrictSecond          bool
	}{
		{"original", `[{"path":"original_model","mode":"full","value":"gpt-image-2.6-flare"},{"path":"n","mode":"gt","value":1}]`, "AND", false},
		{"mapped", `{"model":"mapped-first"}`, "", false},
		{"pattern", `[{"path":"upstream_model","mode":"regex","value":"^mapped-first$"}]`, "", false},
		{"inverted", `[{"path":"original_model","mode":"suffix","value":"sunburst","invert":true}]`, "", false},
		{"alternative", `[{"path":"original_model","mode":"full","value":"gpt-image-2.6-flare"},{"path":"n","mode":"gt","value":1}]`, "OR", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			raw := `{"operations":[{"mode":"return_error","path":"n","logic":"` + tc.logic + `","conditions":` + tc.conditions + `,"value":{"code":"image_route_unsupported","message":"test"}}]}`
			ch := Channel{Id: 241, Type: constant.ChannelTypeAdvancedCustom, ParamOverride: &raw, ModelMapping: common.GetPointer(`{"gpt-image-2.6-flare":"mapped-first","gpt-image-2.6-sunburst":"mapped-second"}`)}
			binding, err := readContractBinding(&ch)
			require.NoError(t, err)
			for _, name := range []string{first, second} {
				rows := splitChannelRoutes(Ability{ChannelId: ch.Id, Model: name, Group: group}, ch.Type, binding, cfg, Model{ModelName: name, Tags: "@mr:catalog:v1=image"}, gen)
				view := (Pricing{ModelName: name, contractRoutes: rows}).PublishedContract([]string{group}, "default", true)
				if name == first || tc.restrictSecond {
					require.Len(t, view.Conflicts, 1)
					require.Equal(t, name+"-受限", view.Conflicts[0].Target)
				} else {
					require.Empty(t, view.Conflicts)
					require.Len(t, view.Variants, 1)
					require.Equal(t, 10, view.Variants[0].Capabilities.MaxOutputs)
				}
			}
		})
	}
}

func TestModelContractGuardedImageBackup(t *testing.T) {
	gen := contractFixtureRegistry(t).Generation()
	const guard = `{"operations":[{"mode":"return_error","path":"n","conditions":[{"mode":"gt","path":"n","value":1}],"value":{"status_code":503,"code":"image_route_unsupported","message":"unsupported"}}]}`
	for _, pair := range []struct {
		id                 string
		main, backup, kind int
		high, low          int64
	}{{"gpt-image-2.5-flare", 114, 241, constant.ChannelTypeNewAPI, 20, 10}, {"gpt-image-2.6-sunburst", 145, 242, constant.ChannelTypeOpenAI, 30, 25}, {"gpt-image-2.6-flare", 231, 243, constant.ChannelTypeSub2API, 20, 10}} {
		meta := Model{ModelName: pair.id, Status: 1, Tags: "@mr:catalog:v1=image"}
		cfg := pricingEndpointAdvancedCustomConfig(kitdto.AdvancedCustomRoute{IncomingPath: "/v1/images/generations", UpstreamPath: "/v1/images/generations"})
		ch := Channel{Id: pair.backup, Type: constant.ChannelTypeAdvancedCustom, ParamOverride: common.GetPointer(guard)}
		binding, err := readContractBinding(&ch)
		require.NoError(t, err)
		main := Ability{ChannelId: pair.main, Model: pair.id, Group: "same", Enabled: true, Priority: &pair.high}
		weak := Ability{ChannelId: pair.backup, Model: pair.id, Group: "same", Enabled: true, Priority: &pair.low}
		full := splitChannelRoutes(main, pair.kind, contractBinding{}, nil, meta, gen)
		backup := splitChannelRoutes(weak, ch.Type, binding, cfg.AdvancedCustom, meta, gen)
		view := (Pricing{ModelName: pair.id, contractRoutes: append(full, backup...)}).PublishedContract([]string{"same"}, "default", true)
		require.Len(t, view.Variants, 1)
		require.Equal(t, 10, view.Variants[0].Capabilities.MaxOutputs)
		intent := ContractIntent{Protocol: "openai-images", Path: "/v1/images/generations", Outputs: 1, VariantID: view.Variants[0].VariantID}
		require.Equal(t, map[int]bool{pair.main: true, pair.backup: true}, view.MatchingChannels(intent)["same"])
		weak.Priority = &pair.high
		peer := splitChannelRoutes(weak, ch.Type, binding, cfg.AdvancedCustom, meta, gen)
		control := (Pricing{ModelName: pair.id, contractRoutes: append(full, peer...)}).PublishedContract([]string{"same"}, "default", true)
		assert.Equal(t, map[int]bool{pair.main: true}, control.MatchingChannels(intent)["same"], "a peer with equal priority cannot take the main traffic")
		for _, change := range []func(*ContractIntent){func(i *ContractIntent) { i.Outputs = 2 }, func(i *ContractIntent) { i.Images = 1; i.Path = "/v1/images/edits" }, func(i *ContractIntent) { i.OutputFormat = "gif" }, func(i *ContractIntent) { i.Mask = true }, func(i *ContractIntent) { i.OriginTask = true }, func(i *ContractIntent) { i.Stream = true }} {
			other := intent
			change(&other)
			require.False(t, view.MatchingChannels(other)["same"][pair.backup])
		}
	}
}

func TestModelContractChannelRuleRevision(t *testing.T) {
	resetPricingEndpointTestTables(t)
	const id = "gpt-image-2.6-flare"
	insertPricingEndpointChannel(t, 241, constant.ChannelTypeAdvancedCustom, pricingEndpointAdvancedCustomConfig(kitdto.AdvancedCustomRoute{IncomingPath: "/v1/images/generations", UpstreamPath: "/v1/images/generations"}))
	insertPricingEndpointAbility(t, 241, id)
	require.NoError(t, DB.Create(&Model{ModelName: id, Tags: "@mr:catalog:v1=image"}).Error)
	const guard = `{"operations":[{"mode":"return_error","path":"n","conditions":[{"mode":"gt","path":"n","value":1}],"value":{"status_code":503,"code":"image_route_unsupported","message":"private guard"}}]}`
	require.NoError(t, DB.Model(&Channel{}).Where("id = ?", 241).Update("param_override", guard).Error)
	RefreshPricing()
	price, ok := ContractPricing(id)
	require.True(t, ok)
	declaration := console_setting.DocsModelOverride{Capabilities: &console_setting.ModelCapabilities{ReferenceRoute: "always-generations", MaxImages: common.GetPointer(3)}}
	var ch Channel
	require.NoError(t, DB.First(&ch, 241).Error)
	binding, err := readContractBinding(&ch)
	require.NoError(t, err)
	rows := splitChannelRoutes(Ability{ChannelId: 241, Model: id, Group: "default"}, ch.Type, binding, ch.GetOtherSettings().AdvancedCustom, Model{ModelName: id, Tags: price.Tags}, contractFixtureRegistry(t).Generation())
	view := (Pricing{ModelName: id, contractRoutes: rows}).ScopedContract([]string{"default"}, "default", declaration, true)
	assert.Empty(t, view.Variants, "a generic product edit cannot lift the recorded route restriction")
	// The same endpoint may legitimately accept inline references when no
	// channel guard is present. Do not equate transport with capability.
	plain := splitChannelRoutes(Ability{ChannelId: 241, Model: id, Group: "default"}, ch.Type, contractBinding{}, ch.GetOtherSettings().AdvancedCustom, Model{ModelName: id, Tags: price.Tags}, contractFixtureRegistry(t).Generation())
	control := (Pricing{ModelName: id, contractRoutes: plain}).ScopedContract([]string{"default"}, "default", declaration, true)
	require.Len(t, control.Variants, 1)
	require.Equal(t, 3, *control.Variants[0].Capabilities.MaxImages)
	const other = "midjourney-v9"
	insertPricingEndpointChannel(t, 105, constant.ChannelTypeNewAPI, kitdto.ChannelOtherSettings{})
	insertPricingEndpointAbility(t, 105, other)
	require.NoError(t, DB.Create(&Model{ModelName: other, Tags: "@mr:catalog:v1=image"}).Error)
	current := func() (string, string) {
		RefreshPricing()
		s := GetCatalogSnapshot()
		p, ok := s.Pricing(other)
		require.True(t, ok)
		v := p.PublishedContract([]string{"default"}, "default", true)
		require.NotEmpty(t, v.Variants)
		raw, err := common.Marshal(v)
		require.NoError(t, err)
		require.NotContains(t, string(raw), "operations")
		return s.Revision, v.Version
	}
	before, oldVersion := current()
	require.NoError(t, DB.Model(&Channel{}).Where("id = ?", 105).Update("param_override", `{"operations":[{"mode":"set","path":"version","value":"9"}]}`).Error)
	after, version := current()
	assert.NotEqual(t, before, after)
	assert.NotEqual(t, oldVersion, version)
	require.NoError(t, DB.Model(&Channel{}).Where("id = ?", 105).Update("priority", 900).Error)
	stable, unchanged := current()
	require.Equal(t, after, stable)
	require.Equal(t, version, unchanged)
}

func TestModelContractSnapshotAndOrder(t *testing.T) {
	resetPricingEndpointTestTables(t)
	name := "gpt-6.3-astra"
	insertPricingEndpointChannel(t, 100, constant.ChannelTypeOpenAI, kitdto.ChannelOtherSettings{})
	require.NoError(t, DB.Create(&Model{ModelName: name, Description: "first", Icon: "a"}).Error)
	for _, group := range []string{"vip", "default"} {
		require.NoError(t, DB.Create(&Ability{ChannelId: 100, Group: group, Model: name, Enabled: true}).Error)
	}
	var first CatalogSnapshot
	rows := GetPricing(&first)
	p, ok := first.Pricing(name)
	require.True(t, ok)
	require.Same(t, &rows[0], &first.Prices[0])
	require.Equal(t, first.Vendors, GetVendors())
	revision, invalidated := ContractRevision()
	require.Equal(t, first.Revision, revision)
	legacy := GetPricing()
	legacy[0].Description = "local projection"
	require.Equal(t, "first", first.Prices[0].Description)
	select {
	case <-invalidated:
		t.Fatal("reading the same generation must not invalidate the catalog")
	default:
	}
	require.Equal(t, []string{"default", "vip"}, p.EnableGroup)
	version := func(p Pricing) string {
		return p.ScopedContract(p.EnableGroup, "default", console_setting.DocsModelOverride{}, true).Version
	}
	for range 6 {
		RefreshPricing()
		next := GetCatalogSnapshot()
		require.Equal(t, first.Revision, next.Revision)
		item, _ := next.Pricing(name)
		require.Equal(t, version(p), version(item))
	}
	require.NoError(t, DB.Model(&Model{}).Where("model_name = ?", name).Update("description", "next").Error)
	RefreshPricing()
	next := GetCatalogSnapshot()
	require.NotEqual(t, first.Revision, next.Revision)
	prev, _ := first.Pricing(name)
	curr, _ := next.Pricing(name)
	require.Equal(t, "first", prev.CapabilityHint().Description)
	require.Equal(t, "next", curr.CapabilityHint().Description)
}
