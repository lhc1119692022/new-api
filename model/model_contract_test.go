package model

import (
	"os"
	"slices"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestModelContractSpeechCapabilities(t *testing.T) {
	const id = "minimax-speech-2.8-hd"
	const alias = "narrator"
	const decoder = "relay-kazang-audio"
	gen := contractFixtureRegistry(t, decoder).Generation()
	rows := []AbilityWithChannel{{Ability: Ability{ChannelId: 221, Group: "default", Model: alias, Enabled: true}, ChannelType: constant.ChannelTypeTaskPlugin}}
	bindings := map[int]contractBinding{221: {settings: kitdto.ChannelSettings{TaskPluginKey: decoder}, mapping: map[string]string{alias: id}}}
	configs := map[int]*kitdto.AdvancedCustomConfig{221: {Routes: []kitdto.AdvancedCustomRoute{{IncomingPath: "/v1/audio/speech", UpstreamPath: "/v1/audio/speech"}}}}
	routes := buildContractRoutes(rows, bindings, configs, map[string]*Model{alias: {Status: 1, Tags: "@mr:catalog:v1=audio"}}, gen)
	price := Pricing{ModelName: alias, contractRoutes: routes[alias]}
	require.True(t, price.HasSpeechLimits(), "native speech requests must not skip the contract")
	view := price.PublishedContract([]string{"default"}, "default", true)
	require.Len(t, view.Variants, 1)
	caps := view.Variants[0].Capabilities
	require.Equal(t, []string{
		"voice-01", "voice-02", "Chinese (Mandarin)_Lyrical_Voice", "Chinese (Mandarin)_HK_Flight_Attendant",
		"English_Graceful_Lady", "English_Insightful_Speaker", "English_radiant_girl", "English_Persuasive_Man",
		"voice-03", "voice-04", "voice-05", "English_Lucky_Robot", "Japanese_Whisper_Belle", "voice-06", "voice-07",
		"voice-08", "Cantonese_GentleLady", "Cantonese_podacast_host_1",
	}, caps.Voices)
	assert.Equal(t, "voice-01", caps.DefaultVoice)
	assert.Equal(t, []string{"mp3", "wav"}, caps.OutputFormats)
	assert.Equal(t, "mp3", caps.DefaultOutputFormat)
	assert.Equal(t, 1.0, caps.MinSpeed)
	assert.Equal(t, 1.0, caps.MaxSpeed)
	assert.Equal(t, 1.0, caps.DefaultSpeed)
	assert.Equal(t, 3000, caps.MaxPromptLength)
	for _, voice := range caps.Voices {
		intent := ContractIntent{Protocol: "audio-speech", Voice: voice, PromptLength: 3000, OutputFormat: "wav", Speed: 1}
		require.True(t, view.MatchingChannels(intent)["default"][221], voice)
	}
	for _, intent := range []ContractIntent{
		{Voice: "nova"}, {Voice: "english_radiant_girl"}, {Voice: "voice-01 "}, {Speed: 1.01},
		{OutputFormat: "opus"}, {OutputFormat: "MP3"}, {PromptLength: 3001}, {VoiceInstructions: true},
	} {
		intent.Protocol = "audio-speech"
		assert.Empty(t, view.MatchingChannels(intent), "%+v", intent)
	}
	narrow := price.ScopedContract([]string{"default"}, "default", console_setting.DocsModelOverride{Capabilities: &console_setting.ModelCapabilities{
		Voices: []string{"nova", "voice-02"}, OutputFormats: []string{"opus", "wav"}, MinSpeed: 0.5, MaxSpeed: 2, MaxPromptLength: 5000,
	}}, true)
	require.Len(t, narrow.Variants, 1)
	assert.NotEqual(t, view.Version, narrow.Version)
	assert.Equal(t, []string{"voice-02"}, narrow.Variants[0].Capabilities.Voices)
	assert.Equal(t, "voice-02", narrow.Variants[0].Capabilities.DefaultVoice)
	assert.Equal(t, []string{"wav"}, narrow.Variants[0].Capabilities.OutputFormats)
	assert.Equal(t, 3000, narrow.Variants[0].Capabilities.MaxPromptLength)
	assert.Empty(t, narrow.MatchingChannels(ContractIntent{Protocol: "audio-speech", Speed: 2}))
}

func TestModelContractImageLimitsAfterOverrides(t *testing.T) {
	price := Pricing{ModelName: "photo"}
	for i, group := range []string{"standard", "fast"} {
		price.contractRoutes = append(price.contractRoutes, contractRoute{channelID: 10 + i, priced: true,
			ModelContractVariant: ModelContractVariant{Group: group, Protocol: "openai-images", Category: "image", Endpoints: []string{"image-generation", "image-edits"}}})
	}
	doc := console_setting.DocsModelOverride{Capabilities: &console_setting.ModelCapabilities{MinImages: common.GetPointer(1)},
		Variants: []console_setting.DocsModelVariant{{Group: "standard", Capabilities: &console_setting.ModelCapabilities{MaxImages: common.GetPointer(0)}}}}
	view := price.ScopedContract([]string{"standard", "fast"}, "default", doc, false)
	require.Len(t, view.Variants, 1)
	require.Equal(t, "fast", view.Variants[0].Group)
	doc.Variants[0].Capabilities.MaxImages = common.GetPointer(1)
	// A difference between sales groups pins Auto to the first authorized
	// image offer instead of disabling both groups or merging their limits.
	divergent := price.ScopedContract([]string{"standard", "fast"}, "default", doc, false)
	require.Len(t, divergent.Variants, 1)
	require.Equal(t, "standard", divergent.Variants[0].Group)
	require.Empty(t, divergent.Conflicts)
	require.Empty(t, divergent.MatchingChannels(ContractIntent{Protocol: "openai-images", Images: 2}))
	fast := price.ScopedContract([]string{"fast"}, "default", doc, false)
	require.Equal(t, map[string]map[int]bool{"fast": {11: true}}, fast.MatchingChannels(ContractIntent{Protocol: "openai-images", Images: 2}))
	doc.Capabilities.MaxImages = common.GetPointer(1)
	require.Len(t, price.ScopedContract([]string{"standard", "fast"}, "default", doc, false).Variants, 2)
}

func TestModelContractSmartGroupInvalidation(t *testing.T) {
	original := setting.SmartRoutingConfig2JSONString()
	common.OptionMapRWMutex.Lock()
	before := common.OptionMap
	common.OptionMap = map[string]string{setting.SmartRoutingConfigOptionKey: original}
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		require.NoError(t, updateOptionMap(setting.SmartRoutingConfigOptionKey, original))
		common.OptionMapRWMutex.Lock()
		common.OptionMap = before
		common.OptionMapRWMutex.Unlock()
	})
	for _, value := range []string{`{"enabled":true,"excluded_groups":["fixture"]}`, `{"enabled":false,"excluded_groups":["fixture"]}`} {
		old := contractConfigDigest()
		contractChanges.Lock()
		next := contractChanges.next
		contractChanges.Unlock()
		require.NoError(t, updateOptionMap(setting.SmartRoutingConfigOptionKey, value))
		require.NotEqual(t, old, contractConfigDigest())
		select {
		case <-next:
		default:
			t.Fatal("smart routing change did not wake catalog subscribers")
		}
	}
}

func TestModelContractScopedVariants(t *testing.T) {
	base := contractVideoTags("@mr:catalog:v1=video,@mr:vcap:v1=m:ref2v+i2v;d:4-6;ri:3;rv:1;ra:0;a:16:9+9:16")
	require.Equal(t, []int{4, 5, 6}, base.Durations)
	require.Equal(t, 0, *base.MaxAudios)
	price := Pricing{ModelName: "shared"}
	for _, row := range []struct {
		group  string
		id     int
		priced bool
	}{{"default", 31, true}, {"default", 32, true}, {"vip", 31, true}, {"vip", 33, false}} {
		price.contractRoutes = append(price.contractRoutes, contractRoute{
			channelID: row.id, priced: row.priced, plugin: "internal-only",
			ModelContractVariant: ModelContractVariant{Group: row.group, Protocol: "video-api", Category: "video",
				Endpoints: []string{"openai-video"}, Capabilities: base},
		})
	}
	config, err := console_setting.ParseDocsConfig(`{"model_overrides":[{"model_id":"shared","capabilities":{"max_references":3},"variants":[
		{"group":"default","channel_id":31,"capabilities":{"resolutions":["720p"],"native_audio":true}},
		{"group":"default","channel_id":32,"capabilities":{"resolutions":["1080p"],"native_audio":false}},
		{"group":"vip","capabilities":{"resolutions":["1080p"],"native_audio":true},"summary":"VIP only"}]}]}`)
	require.NoError(t, err)
	decl := config.ModelOverrides[0]
	// Mixed public IDs are not valid fallback pools. A caller scoped to just
	// one of the groups must see the same rejection as a caller scoped to both.
	for _, groups := range [][]string{{"default"}, {"vip"}, {"default", "vip"}} {
		view := price.ScopedContract(groups, "default", decl, false)
		require.Empty(t, view.Variants)
		require.Len(t, view.Conflicts, 4)
		require.Empty(t, view.MatchingChannels(ContractIntent{Protocol: "video-api"}))
	}
	// Exercise candidate filtering and group order within a single product.
	// Parsing sorts selectors by specificity, not by declaration order.
	for i := range decl.Variants {
		decl.Variants[i].Capabilities = &console_setting.ModelCapabilities{
			Resolutions: []string{"1080p"}, NativeAudio: common.GetPointer(true),
		}
	}
	view := price.ScopedContract([]string{"default"}, "default", decl, false)
	require.Len(t, view.Variants, 1)
	data, err := common.Marshal(view)
	require.NoError(t, err)
	for _, private := range []string{"channel_id", "internal-only", "VIP only", "plugin_key"} {
		require.NotContains(t, string(data), private)
	}
	mandatory := price.ScopedContract([]string{"default"}, "default", console_setting.DocsModelOverride{
		Capabilities: &console_setting.ModelCapabilities{AudioRequired: common.GetPointer(true)},
	}, false)
	require.NotEmpty(t, mandatory.Variants)
	for _, variant := range mandatory.Variants {
		require.Equal(t, common.GetPointer(true), variant.Capabilities.NativeAudio)
	}
	conflicting := price.ScopedContract([]string{"default"}, "default", console_setting.DocsModelOverride{
		Capabilities: &console_setting.ModelCapabilities{AudioRequired: common.GetPointer(true), NativeAudio: common.GetPointer(false)},
	}, false)
	require.Empty(t, conflicting.Variants)
	intent := ContractIntent{Protocol: "video-api", Mode: "reference", Resolution: "720p", Ratio: "9:16", Seconds: 5, Images: 2, Videos: 1, Audio: true, StandardVideo: true}
	require.Empty(t, view.MatchingChannels(intent), "a removed tier must not be borrowed from another product")
	intent.Resolution = "1080p"
	intent.Audio = false
	require.Equal(t, map[string]map[int]bool{"default": {31: true, 32: true}}, view.MatchingChannels(intent))
	intent.AudioSet = true
	require.Equal(t, map[string]map[int]bool{"default": {31: true, 32: true}}, view.MatchingChannels(intent), "explicit false is valid on both routes with optional audio")
	intent.AudioSet = false
	intent.Images++
	require.Empty(t, view.MatchingChannels(intent))
	intent.Images--
	intent.Audio = true
	auto := price.ScopedContract([]string{"default", "vip"}, "default", decl, false)
	allowed := auto.MatchingChannels(intent)
	require.Equal(t, map[string]map[int]bool{"default": {31: true, 32: true}, "vip": {31: true}}, allowed)
	filters := []dto.ChannelFilter{{Kind: dto.FilterModelContract, ContractChannels: allowed}}
	for _, group := range []string{"default", "vip", "default"} {
		ok, _ := ChannelSatisfiesFilters(&Channel{Id: 32}, "shared", dto.FiltersForGroup(filters, group))
		require.Equal(t, group == "default", ok)
	}
	require.Empty(t, filters[0].ContractGroup)
	require.Empty(t, price.ScopedContract([]string{}, "default", decl, false).Variants)
	require.NotEqual(t, view.Version, auto.Version)
	require.NotEqual(t, auto.Version, price.ScopedContract([]string{"vip", "default"}, "default", decl, false).Version)
	require.NotEmpty(t, view.Variants[0].VariantID)
	require.Equal(t, map[string]map[int]bool{"default": {31: true, 32: true}}, view.MatchingChannels(ContractIntent{
		Protocol: "video-api", VariantID: view.Variants[0].VariantID,
	}))
	require.Empty(t, view.MatchingChannels(ContractIntent{Protocol: "video-api", VariantID: auto.Variants[1].VariantID}))
	price.ModelPrice++
	require.NotEqual(t, view.Version, price.ScopedContract([]string{"default"}, "default", decl, false).Version)
	require.Nil(t, price.contractRoutes[0].Capabilities.Resolutions)
}

func TestModelContractOfficialDefaults(t *testing.T) {
	for _, key := range []string{"relay-808:wan-3.0", "orbis-video:kling-4.5", "hailuo:MiniMax-H3", "relay-kazang:MiniMax-H3"} {
		profile, ok := creationDefaults[key]
		require.True(t, ok, key)
		require.NotEmpty(t, profile.Modes, key)
		require.NotEmpty(t, profile.Durations, key)
	}
	require.Equal(t, []string{"768p", "2k"}, creationDefaults["hailuo:MiniMax-H3"].Resolutions)
	require.Contains(t, creationDefaults["relay-kazang:MiniMax-H3"].Resolutions, "4k")
	require.False(t, *creationDefaults["orbis-video:kling-4.5"].NativeAudio)
	require.NotEmpty(t, imageContractDefault("gpt-image-2.6-sunburst", "default").AspectRatios)
	require.Equal(t, []string{"2K", "4K"}, imageContractDefault("doubao-seedream-4-5-251128", "default").Resolutions)
	require.Contains(t, imageContractDefault("seedream-4.0", "default").Resolutions, "1K")
	profile := imageContractDefault("gemini-nano-banana-3", "default")
	require.Equal(t, []string{"minimal", "medium", "high"}, profile.Efforts)
	require.Equal(t, "medium", profile.DefaultEffort)
}

func TestModelContractImageIntent(t *testing.T) {
	v := ModelContractVariant{Protocol: "openai-images", Endpoints: []string{"image-generation", "image-edits"},
		Capabilities: console_setting.ModelCapabilities{Modes: []string{"text"}, MaxImages: common.GetPointer(2)}}
	intent := ContractIntent{Protocol: v.Protocol, Path: "/v1/images/generations"}
	require.True(t, v.accepts(intent))
	intent.Images = 1
	require.False(t, v.accepts(intent))
	v.Capabilities.Modes = []string{"reference"}
	require.True(t, v.accepts(intent))
	intent.Images = 0
	require.False(t, v.accepts(intent))
}

func TestModelContractMeteredGeminiEfforts(t *testing.T) {
	for alias, model := range map[string]string{
		"gemini-4-hydrogen-times": "gemini-4-hydrogen",
		"gemini-4-neon-time":      "gemini-4-neon",
		"gemini-helium-times":     "gemini-helium",
	} {
		want, wantDefault := documentedModelEfforts(model)
		got, gotDefault := documentedModelEfforts(alias)
		require.Equal(t, want, got, alias)
		require.Equal(t, wantDefault, gotDefault, alias)
		require.Equal(t, documentedChatControls(constant.ChannelTypeGemini, model, true, false),
			documentedChatControls(constant.ChannelTypeGemini, alias, true, false), alias)
	}
	unknown, _ := documentedModelEfforts("gemini-4-neon-unlisted")
	require.Empty(t, unknown)
}

func TestModelContractVideoExecution(t *testing.T) {
	resetPricingEndpointTestTables(t)
	registry := jsplugin.NewRegistry()
	for _, key := range []string{"hailuo", "kling", "vidu", "relay-808", "yy-video", "vertex-ai", "sora", "xai", "alibaba", "orbis-video", "relay-kazang", "holo-omni", "manxiaobai-video"} {
		source, err := os.ReadFile("../plugins/tasks/" + key + "/plugin.js")
		require.NoError(t, err)
		_, err = registry.Register(string(source), jsplugin.Options{})
		require.NoError(t, err)
	}
	generation := registry.Generation()
	const task, upstream = constant.ChannelTypeTaskPlugin, constant.ChannelTypeNewAPI
	const unlocked = `{"plugin_config":{"seedanceTextOnly":false,"textOnly":false,"klingLong":true}}`
	view := func(key, name string, kind int, config, tags string, doc console_setting.DocsModelOverride) *ModelContract {
		t.Helper()
		channel := Channel{Id: 101, Type: kind, Status: common.ChannelStatusEnabled, OtherSettings: config}
		if name == "muse-video-2.0-快速" {
			mapping := `{"muse-video-2.0-快速":"muse-video-2.0"}`
			channel.ModelMapping = &mapping
		}
		channel.SetSetting(kitdto.ChannelSettings{TaskPluginKey: key})
		require.NoError(t, DB.Save(&channel).Error)
		rows := []AbilityWithChannel{{Ability: Ability{ChannelId: 101, Group: "default", Model: name, Enabled: true}, ChannelType: kind}}
		_, bindings := pricingTaskGroups(rows, generation)
		meta := map[string]*Model{name: {Status: 1, Tags: "@mr:catalog:v1=video" + tags}}
		routes := buildContractRoutes(rows, bindings, nil, meta, generation)
		p := Pricing{ModelName: name, contractRoutes: routes[name]}
		return p.ScopedContract([]string{"default"}, "default", doc, true)
	}
	doc := console_setting.DocsModelOverride{}
	muse := view("holo-omni", "muse-video-2.0-快速", task, `{"muse-video-2.0-快速":"muse-video-2.0"}`, "", doc)
	require.NotNil(t, muse)
	require.NotEmpty(t, muse.Variants)
	for _, variant := range muse.Variants {
		require.Equal(t, common.GetPointer(true), variant.Capabilities.DefaultAudio)
	}
	for _, tc := range []struct {
		plugin, name, mode, tier string
		seconds                  int
		audio, allowed           bool
	}{
		{"holo-omni", "gemini-omni-1.2", "text", "360p", 15, false, true},
		{"holo-omni", "gemini-omni-1.2", "frames", "720p", 11, false, false},
		{"holo-omni", "gemini-omni-1.2", "reference", "720p", 11, false, true},
		{"holo-omni", "muse-video-2.0-快速", "text", "720p", 4, true, true},
		{"holo-omni", "muse-video-2.0-快速", "image", "720p", 30, false, true},
		{"holo-omni", "muse-video-2.0-快速", "frames", "720p", 30, true, true},
		{"holo-omni", "muse-video-2.0-快速", "reference", "720p", 4, true, true},
		{"holo-omni", "muse-video-2.0-快速", "text", "1080p", 4, false, false},
		{"holo-omni", "muse-video-2.0-快速", "text", "720p", 31, false, false},
		{"manxiaobai-video", "muse-video-2-720p", "reference", "720p", 30, false, true},
		{"manxiaobai-video", "muse-video-2-720p", "frames", "720p", 5, false, false},
		{"manxiaobai-video", "happywan-按条", "text", "720p", 21, false, false},
		{"manxiaobai-video", "happywan-按条", "text", "480p", 21, false, true},
		{"manxiaobai-video", "kling-4.5-1080p-首帧", "text", "1080p", 5, false, false},
		{"manxiaobai-video", "kling-4.5-1080p-首帧", "image", "1080p", 5, false, true},
		{"hailuo", "MiniMax-Hailuo-02", "text", "512p", 6, false, false},
		{"hailuo", "MiniMax-Hailuo-02", "image", "512p", 10, false, true},
		{"hailuo", "MiniMax-Hailuo-02", "frames", "512p", 6, false, false},
		{"hailuo", "MiniMax-Hailuo-02", "frames", "768p", 10, false, true},
		{"hailuo", "MiniMax-Hailuo-2.3", "image", "1080p", 10, false, false},
		{"hailuo", "MiniMax-Hailuo-2.3", "image", "1080p", 6, false, true},
		{"kling", "kling-v2-6", "frames", "std", 5, true, false},
		{"kling", "kling-v2-6", "frames", "std", 5, false, true},
		{"kling", "kling-v2-6", "frames", "pro", 5, true, true},
		{"vidu", "viduq3-turbo", "reference", "720p", 1, false, false},
		{"vidu", "viduq3-turbo", "reference", "720p", 3, false, true},
		{"vidu", "viduq3-turbo", "image", "720p", 1, false, true},
		{"vidu", "viduq2-pro-fast", "image", "720p", 5, false, false},
		{"vidu", "viduq2-pro-fast", "frames", "720p", 5, false, true},
		{"vidu", "viduq2-turbo", "image", "360p", 5, false, false},
		{"vidu", "viduq2-pro", "frames", "360p", 5, false, true},
		{"vidu", "vidu2.0", "reference", "1080p", 4, false, false},
		{"vidu", "vidu1.5", "text", "1080p", 8, false, false},
		{"vidu", "vidu2.0", "frames", "720p", 8, false, true},
		{"xai", "grok-imagine-video-1.5", "reference", "1080p", 5, true, false},
		{"xai", "grok-imagine-video-1.5", "image", "1080p", 5, true, true},
		{"xai", "grok-imagine-video-1.5", "reference", "720p", 5, true, true},
		{"vertex-ai", "gemini-omni-1.2-flash", "frames", "720p", 11, false, false},
		{"vertex-ai", "gemini-omni-1.2-flash", "text", "720p", 11, false, true},
	} {
		t.Run(tc.name+"/"+tc.mode+"/"+tc.tier, func(t *testing.T) {
			v := view(tc.plugin, tc.name, task, "", "", doc)
			intent := ContractIntent{Protocol: "video-api", StandardVideo: true, Mode: tc.mode, Resolution: tc.tier,
				Images: map[string]int{"image": 1, "frames": 2, "reference": 1}[tc.mode], Seconds: tc.seconds, Audio: tc.audio}
			require.Equal(t, tc.allowed, v.MatchingChannels(intent)["default"][101])
		})
	}
	check := func(t *testing.T, v *ModelContract, intent ContractIntent, want bool) {
		t.Helper()
		intent.Protocol, intent.StandardVideo = "video-api", true
		if got := len(v.MatchingChannels(intent)) != 0; got != want {
			t.Errorf("%+v: matched=%v, want %v", intent, got, want)
		}
	}
	override := func(caps string) console_setting.DocsModelOverride {
		t.Helper()
		config, err := console_setting.ParseDocsConfig(`{"model_overrides":[{"model_id":"fixture","variants":[{"group":"default","capabilities":` + caps + `}]}]}`)
		require.NoError(t, err)
		return config.ModelOverrides[0]
	}
	for name, other := range map[string]string{"wan2.2-t2v-plus": "1080p", "wan2.5-t2v-preview": "720p", "wanx2.1-t2v-turbo": "720p"} {
		t.Run(name, func(t *testing.T) {
			v := view("alibaba", name, task, "", "", doc)
			for _, ratio := range []string{"4:3", "3:4", "16:9", "9:16", "1:1"} {
				intent := ContractIntent{Mode: "text", Resolution: "480p", Ratio: ratio, Seconds: 5}
				check(t, v, intent, ratio != "4:3" && ratio != "3:4")
				intent.Resolution = other
				check(t, v, intent, true)
			}
			narrow := override(`{"aspect_ratios":["4:3"]}`)
			v = view("alibaba", name, task, "", "", narrow)
			require.Len(t, v.Variants, 1)
			require.NotContains(t, v.Variants[0].Capabilities.Resolutions, "480p")
			require.Equal(t, []string{"4:3"}, v.Variants[0].Capabilities.AspectRatios)
			require.Empty(t, view("alibaba", name, task, "", ",@mr:vcap:v1=r:480p;a:3:4", doc).Variants)
		})
	}
	for _, name := range []string{"MiniMax-H3", "MiniMax-H3-Max"} {
		t.Run("hailuo/"+name, func(t *testing.T) {
			v := view("hailuo", name, task, "", "", doc)
			for mode, images := range map[string]int{"text": 0, "image": 1, "frames": 2, "reference": 1} {
				check(t, v, ContractIntent{Mode: mode, Images: images, Resolution: "768p", Ratio: "adaptive"}, mode != "text")
			}
			check(t, v, ContractIntent{Mode: "text", Resolution: "768p", Ratio: "16:9"}, true)
			if name == "MiniMax-H3" {
				check(t, v, ContractIntent{Mode: "text", Resolution: "2K", Ratio: "16:9"}, true)
			}
			narrow := override(`{"modes":["text"],"aspect_ratios":["adaptive"]}`)
			require.Empty(t, view("hailuo", name, task, "", "", narrow).Variants)
		})
	}
	t.Run("relay-kazang/MiniMax-H3", func(t *testing.T) {
		v := view("relay-kazang", "MiniMax-H3", task, "", "", doc)
		for _, tier := range []string{"480p", "768p", "1080p", "2k", "4k"} {
			check(t, v, ContractIntent{Mode: "text", Resolution: tier}, tier != "2k" && tier != "4k")
			check(t, v, ContractIntent{Mode: "reference", Images: 1, Resolution: tier}, true)
		}
		narrow := override(`{"resolutions":["4K"]}`)
		v = view("relay-kazang", "MiniMax-H3", task, "", "", narrow)
		require.Len(t, v.Variants, 1)
		require.Equal(t, []string{"reference"}, v.Variants[0].Capabilities.Modes)
		require.Equal(t, []string{"4K"}, v.Variants[0].Capabilities.Resolutions)
	})
	for _, name := range []string{"happywan-特惠", "happywan-prime-特惠"} {
		t.Run(name, func(t *testing.T) {
			for _, declaration := range []console_setting.DocsModelOverride{doc, override(`{"audio_required":false}`)} {
				v := view("orbis-video", name, task, "", "", declaration)
				check(t, v, ContractIntent{Mode: "text", AudioSet: true}, false)
				check(t, v, ContractIntent{Mode: "text", AudioSet: true, Audio: true}, true)
				check(t, v, ContractIntent{Mode: "text"}, true)
				data, err := common.Marshal(v.Variants)
				require.NoError(t, err)
				require.Contains(t, string(data), `"native_audio":true`)
				require.Contains(t, string(data), `"audio_required":true`)
			}
			require.Empty(t, view("orbis-video", name, task, "", "", override(`{"native_audio":false}`)).Variants)
		})
	}
	t.Run("optional audio", func(t *testing.T) {
		v := view("relay-808", "happywan", task, "", "", doc)
		check(t, v, ContractIntent{Mode: "text", AudioSet: true}, true)
		v = view("relay-808", "happywan", task, "", "", override(`{"audio_required":true}`))
		check(t, v, ContractIntent{Mode: "text", AudioSet: true}, false)
	})
	t.Run("wan2.2-s2v", func(t *testing.T) {
		const name = "wan2.2-s2v"
		wide := override(`{"modes":["text","reference"],"min_images":0,"min_audios":0,"max_images":5,"max_audios":5,"max_videos":1}`)
		for _, declaration := range []console_setting.DocsModelOverride{doc, wide} {
			v := view("alibaba", name, task, "", "", declaration)
			for _, counts := range [][3]int{{1, 1, 0}, {1, 0, 0}, {0, 1, 0}, {2, 1, 0}, {1, 2, 0}, {1, 1, 1}} {
				check(t, v, ContractIntent{Mode: "reference", Images: counts[0], Audios: counts[1], Videos: counts[2]}, counts == [3]int{1, 1, 0})
			}
			require.Len(t, v.Variants, 1)
			require.Equal(t, []string{"reference"}, v.Variants[0].Capabilities.Modes)
			data, err := common.Marshal(v.Variants)
			require.NoError(t, err)
			require.Contains(t, string(data), `"min_images":1`)
			require.Contains(t, string(data), `"min_audios":1`)
			require.Contains(t, string(data), `"duration_source":"audio"`)
		}
		for _, caps := range []string{`{"max_images":0}`, `{"max_audios":0}`, `{"min_images":2}`, `{"min_audios":2}`, `{"max_references":1}`, `{"modes":["text"]}`} {
			require.Empty(t, view("alibaba", name, task, "", "", override(caps)).Variants, caps)
		}
	})
	t.Run("fixed ratio", func(t *testing.T) {
		for _, tc := range []struct{ key, name, mode string }{
			{"hailuo", "MiniMax-Hailuo-02", "text"}, {"hailuo", "S2V-01", "reference"},
			{"alibaba", "wan2.5-i2v-preview", "image"}, {"alibaba", "wan2.2-kf2v-flash", "frames"},
		} {
			v := view(tc.key, tc.name, task, "", ",@mr:vcap:v1=a:16:9", override(`{"aspect_ratios":["16:9"]}`))
			require.NotEmpty(t, v.Variants, tc.name)
			data, err := common.Marshal(v.Variants)
			require.NoError(t, err)
			require.Contains(t, string(data), `"ratio_locked":true`, tc.name)
			require.NotContains(t, string(data), `"aspect_ratios"`, tc.name)
			intent := ContractIntent{Mode: tc.mode, Images: map[string]int{"reference": 1, "image": 1, "frames": 2}[tc.mode]}
			check(t, v, intent, true)
			intent.Ratio = "16:9"
			check(t, v, intent, false)
		}
		for _, tc := range []struct{ key, name string }{{"alibaba", "wan3.0-video"}, {"hailuo", "MiniMax-H3"}} {
			v := view(tc.key, tc.name, task, "", "", doc)
			check(t, v, ContractIntent{Mode: "image", Ratio: "16:9", Images: 1}, true)
		}
	})
	t.Run("ratio follows the first frame", func(t *testing.T) {
		const preview, flash = "kling-4.5-样片-16s-按条", "seedance-2-6-flash-速享"
		for _, tc := range []struct {
			key, name, mode string
			locked          bool
		}{
			{"manxiaobai-video", preview, "text", false},
			{"manxiaobai-video", preview, "image", true},
			{"manxiaobai-video", flash, "text", false},
			{"manxiaobai-video", flash, "reference", false},
			{"manxiaobai-video", flash, "image", true},
			{"manxiaobai-video", flash, "frames", true},
			{"manxiaobai-video", "happywan-按条", "image", false},
			{"manxiaobai-video", "happywan-按条", "frames", false},
			{"manxiaobai-video", "kling-4.5-1080p-首帧", "image", false},
			{"relay-kazang", preview, "image", false},
		} {
			t.Run(tc.key+"/"+tc.name+"/"+tc.mode, func(t *testing.T) {
				const image = "https://cdn.example/one.jpg"
				body := map[string]any{"model": tc.name, "prompt": "go", "aspect_ratio": "9:16"}
				switch tc.mode {
				case "frames":
					body["last_frame_url"] = "https://cdn.example/two.jpg"
					fallthrough
				case "image":
					body["first_frame_url"] = image
				case "reference":
					body["reference_images"] = []any{image}
				}
				if tc.name == preview {
					body["duration"] = 16
				}
				plugin, ok := generation.Get(tc.key)
				require.True(t, ok)
				decoded, err := plugin.CallProtocolDecode(t.Context(), 0, "openai_video", jsplugin.ProtocolRequestContext{
					RouteRequestContext: jsplugin.RouteRequestContext{Body: map[string]any{"kind": "json", "value": body}},
					Protocol:            "openai_video", Operation: "create", Model: tc.name,
				})
				require.NoError(t, err)
				ratio, present := decoded.Result["requestBody"].(map[string]any)["aspect_ratio"]
				require.Equal(t, !tc.locked, present)
				if present {
					require.Equal(t, "9:16", ratio)
				}
				for _, declaration := range []console_setting.DocsModelOverride{doc, override(`{"aspect_ratios":["9:16"]}`)} {
					v := view(tc.key, tc.name, task, "", ",@mr:vcap:v1=a:16:9+9:16", declaration)
					intent := ContractIntent{Mode: tc.mode, Images: map[string]int{"image": 1, "frames": 2, "reference": 1}[tc.mode]}
					check(t, v, intent, true)
					intent.Ratio = "9:16"
					check(t, v, intent, !tc.locked)
					for _, variant := range v.Variants {
						if !slices.Contains(variant.Capabilities.Modes, tc.mode) {
							continue
						}
						require.Equal(t, tc.locked, variant.RatioLocked)
						if tc.locked {
							data, err := common.Marshal(variant)
							require.NoError(t, err)
							require.Contains(t, string(data), `"ratio_locked":true`)
							require.NotContains(t, string(data), `"aspect_ratios"`)
						} else {
							require.Contains(t, variant.Capabilities.AspectRatios, "9:16")
						}
					}
				}
			})
		}
	})
	t.Run("mapped upstream", func(t *testing.T) {
		const name = "wan2.2-t2v-plus"
		rows := []AbilityWithChannel{{Ability: Ability{ChannelId: 101, Group: "default", Model: name, Enabled: true}, ChannelType: task}}
		bindings := map[int]contractBinding{101: {settings: kitdto.ChannelSettings{TaskPluginKey: "alibaba"}, mapping: map[string]string{name: "wan2.2-s2v"}}}
		routes := buildContractRoutes(rows, bindings, nil, map[string]*Model{name: {Status: 1}}, generation)
		p := Pricing{ModelName: name, contractRoutes: routes[name]}
		v := p.ScopedContract([]string{"default"}, "default", doc, true)
		check(t, v, ContractIntent{Mode: "reference", Images: 1}, false)
		check(t, v, ContractIntent{Mode: "reference", Images: 1, Audios: 1}, true)
	})
	t.Run("HappyWan catalog duration union", func(t *testing.T) {
		const tags = ",@mr:vcap:v1=m:i2v+ref2v;r:480p+720p;d:4-40;ri:50;rv:10;ra:10;sd:0"
		v := view("manxiaobai-video", "happywan-按条", task, "", tags, doc)
		for _, tier := range []string{"480p", "720p"} {
			for _, seconds := range []int{3, 4, 20, 21, 40, 41} {
				check(t, v, ContractIntent{Mode: "image", Images: 1, Seconds: seconds, Resolution: tier},
					seconds >= 4 && (seconds <= 20 || tier == "480p" && seconds <= 40))
			}
		}
	})
	t.Run("combined video and audio slots", func(t *testing.T) {
		for _, declaration := range []console_setting.DocsModelOverride{doc, override(`{"max_video_audio_references":50}`)} {
			v := view("manxiaobai-video", "happywan-按条", task, "", "", declaration)
			for _, tc := range []struct {
				images, videos, audios int
				allowed                bool
			}{{0, 6, 5, false}, {40, 6, 4, true}, {41, 6, 4, false}, {0, 0, 10, true}, {0, 10, 0, true}} {
				check(t, v, ContractIntent{Mode: "reference", Images: tc.images, Videos: tc.videos, Audios: tc.audios}, tc.allowed)
			}
		}
	})
	t.Run("source tools are not standard generators", func(t *testing.T) {
		for _, tc := range []struct{ plugin, name string }{
			{"relay-808", "video-edit"}, {"relay-808", "video-upscale"}, {"relay-808", "erase-subtitles"},
			{"relay-kazang", "MiniMax-H3-motion"}, {"holo-omni", "gemini-omni-1.2-edit"},
		} {
			v := view(tc.plugin, tc.name, task, "", "", doc)
			require.NotEmpty(t, v.Variants, tc.name)
			data, err := common.Marshal(v)
			require.NoError(t, err)
			require.Contains(t, string(data), `"native_only":true`, tc.name)
			intent := ContractIntent{Protocol: "video-api", Mode: "reference", Videos: 1}
			require.NotEmpty(t, v.MatchingChannels(intent), tc.name)
			intent.StandardVideo = true
			require.Empty(t, v.MatchingChannels(intent), tc.name)
		}
	})
	t.Run("bindings", func(t *testing.T) {
		require.Empty(t, view("", "unbound-video", 1, "", "", doc).Variants)
		require.NotEmpty(t, view("", "sora-2", 1, "", "", doc).Variants)
		require.Empty(t, view("vertex-ai", "gemini-omni-1.2-flash", upstream, "", "", doc).Variants)
		require.NotEmpty(t, view("vertex-ai", "veo-3.0-fast-generate-001", upstream, "", "", doc).Variants)
	})
	t.Run("config", func(t *testing.T) {
		const name = "seedance-2-6-轻享"
		base := view("relay-808", name, task, "", "", doc)
		require.Len(t, base.Variants, 1)
		require.Equal(t, []string{"text"}, base.Variants[0].Capabilities.Modes)
		require.Zero(t, *base.Variants[0].Capabilities.MaxImages)
		open := view("relay-808", name, task, unlocked, "", doc)
		require.Contains(t, open.Variants[0].Capabilities.Modes, "reference")
		require.NotEqual(t, base.Version, open.Version)
		require.Equal(t, base.Variants, view("relay-808", name, upstream, unlocked, "", doc).Variants)
		require.NotEmpty(t, view("relay-808", "wan-3.0", task, "", "", doc).MatchingChannels(ContractIntent{Protocol: "video-api", Mode: "image"}))
		const kling = "kling-4.5-1080p-按条"
		limited := view("yy-video", kling, task, "", "", doc)
		require.Equal(t, []int{10}, limited.Variants[0].Capabilities.Durations)
		require.Equal(t, []string{"text"}, limited.Variants[0].Capabilities.Modes)
		require.Contains(t, view("yy-video", kling, task, unlocked, "", doc).Variants[0].Capabilities.Durations, 45)
	})
	t.Run("narrow declarations", func(t *testing.T) {
		narrow := console_setting.DocsModelOverride{Capabilities: &console_setting.ModelCapabilities{Modes: []string{"reference"}}}
		require.Empty(t, view("relay-808", "seedance-2-6-畅享", task, "", "", narrow).Variants)
		v := view("hailuo", "MiniMax-Hailuo-02", task, "", ",@mr:vcap:v1=m:i2v;d:10;r:512p", doc)
		require.Len(t, v.Variants, 1)
		require.Equal(t, []string{"image"}, v.Variants[0].Capabilities.Modes)
		require.Equal(t, []int{10}, v.Variants[0].Capabilities.Durations)
	})
}

func TestModelContractKolorsReferences(t *testing.T) {
	const name = "kolors-4-0"
	registry := jsplugin.NewRegistry()
	source, err := os.ReadFile("../plugins/tasks/manxiaobai-image/plugin.js")
	require.NoError(t, err)
	plugin, err := registry.Register(string(source), jsplugin.Options{})
	require.NoError(t, err)
	rows := []AbilityWithChannel{{Ability: Ability{ChannelId: 99, Group: "default", Model: name, Enabled: true}, ChannelType: constant.ChannelTypeTaskPlugin}}
	bindings := map[int]contractBinding{99: {settings: kitdto.ChannelSettings{TaskPluginKey: plugin.Meta.Key}}}
	configs := map[int]*kitdto.AdvancedCustomConfig{99: plugin.Meta.ChannelRelayConfig(nil, nil)}
	routes := buildContractRoutes(rows, bindings, configs, map[string]*Model{name: {Status: 1, Tags: "@mr:catalog:v1=image"}}, registry.Generation())
	price := Pricing{ModelName: name, contractRoutes: routes[name]}
	v := price.ScopedContract([]string{"default"}, "default", console_setting.DocsModelOverride{}, true)
	require.Len(t, v.Variants, 1)
	require.Equal(t, []string{"2K"}, v.Variants[0].Capabilities.Resolutions)
	intent := ContractIntent{Protocol: "openai-images", Path: "/v1/images/generations", Images: 10}
	require.NotEmpty(t, v.MatchingChannels(intent))
	intent.Images++
	require.Empty(t, v.MatchingChannels(intent))
}

func TestModelContractMappedVideoProfile(t *testing.T) {
	resetPricingEndpointTestTables(t)
	registry := jsplugin.NewRegistry()
	for _, key := range []string{"alibaba", "kling"} {
		source, err := os.ReadFile("../plugins/tasks/" + key + "/plugin.js")
		require.NoError(t, err)
		_, err = registry.Register(string(source), jsplugin.Options{})
		require.NoError(t, err)
	}
	generation := registry.Generation()
	for i, tc := range []struct{ key, alias, target string }{{"alibaba", "wan2.6-t2v", "wan2.2-s2v"}, {"kling", "alias-kling", "kling-v2-6"}} {
		mapping := `{"` + tc.alias + `":"` + tc.target + `"}`
		channel := Channel{Id: i + 1, Type: constant.ChannelTypeTaskPlugin, Status: common.ChannelStatusEnabled, Models: tc.alias + "," + tc.target, ModelMapping: &mapping}
		channel.SetSetting(kitdto.ChannelSettings{TaskPluginKey: tc.key})
		require.NoError(t, DB.Save(&channel).Error)
		taskAliasViewPtr.Store(nil)
		t.Cleanup(func() { taskAliasViewPtr.Store(nil) })
		view := func(name string) []ModelContractVariant {
			rows := []AbilityWithChannel{{Ability: Ability{ChannelId: channel.Id, Group: "default", Model: name, Enabled: true}, ChannelType: channel.Type}}
			_, bindings := pricingTaskGroups(rows, generation)
			routes := buildContractRoutes(rows, bindings, nil, map[string]*Model{name: {Status: 1, Tags: "@mr:catalog:v1=video"}}, generation)
			p := Pricing{ModelName: name, contractRoutes: routes[name]}
			return p.ScopedContract([]string{"default"}, "default", console_setting.DocsModelOverride{}, true).Variants
		}
		want := view(tc.target)
		require.NotEmpty(t, want)
		assert.Equal(t, want, view(tc.alias), tc.alias)
	}
}

func TestModelContractGroupEndpoints(t *testing.T) {
	resetPricingEndpointTestTables(t)
	insertPricingEndpointChannel(t, 101, constant.ChannelTypeAdvancedCustom, pricingEndpointAdvancedCustomConfig(
		kitdto.AdvancedCustomRoute{IncomingPath: "/v1/chat/completions", UpstreamPath: "/v1/chat/completions"}))
	insertPricingEndpointChannel(t, 102, constant.ChannelTypeAdvancedCustom, pricingEndpointAdvancedCustomConfig(
		kitdto.AdvancedCustomRoute{IncomingPath: "/v1/responses", UpstreamPath: "/v1/responses"}))
	insertPricingEndpointAbility(t, 101, "gpt-6.3-astra")
	require.NoError(t, DB.Create(&Ability{Group: "vip", Model: "gpt-6.3-astra", ChannelId: 102, Enabled: true}).Error)
	InitChannelCache()
	p, found := ContractPricing("gpt-6.3-astra")
	require.True(t, found)
	chat := p.ScopedContract([]string{"default"}, "default", console_setting.DocsModelOverride{}, true)
	responses := p.ScopedContract([]string{"vip"}, "default", console_setting.DocsModelOverride{}, true)
	require.Equal(t, []constant.EndpointType{constant.EndpointTypeOpenAI}, chat.Endpoints())
	require.Equal(t, []constant.EndpointType{constant.EndpointTypeOpenAIResponse}, responses.Endpoints())
	require.NotContains(t, chat.Variants[0].Capabilities.Efforts, "max")
	require.Contains(t, responses.Variants[0].Capabilities.Efforts, "max")
}
