package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestWanAudioSwitchFollowsSelectedMapping(t *testing.T) {
	gen := contractFixtureRegistry(t, "relay-808", "relay-chipan").Generation()
	for _, tc := range []struct {
		plugin, name, mapped string
		switchable           bool
	}{
		{"relay-808", "wan-3.0", "wan3.0-官key", false},
		{"relay-808", "wan-3.0", "wan-3.0", true},
		{"relay-808", "wan-3.0-prime", "wan-3.0-prime-官key", true},
		{"relay-chipan", "wan-3.0-受限", "wan-3.0", true},
	} {
		t.Run(tc.plugin+"/"+tc.name+"/"+tc.mapped, func(t *testing.T) {
			rows := []AbilityWithChannel{{Ability: Ability{ChannelId: 1, Group: "default", Model: tc.name, Enabled: true}, ChannelType: constant.ChannelTypeTaskPlugin}}
			binding := contractBinding{settings: kitdto.ChannelSettings{TaskPluginKey: tc.plugin}}
			if tc.mapped != tc.name {
				binding.mapping = map[string]string{tc.name: tc.mapped}
			}
			meta := map[string]*Model{tc.name: {Status: 1, Tags: "@mr:catalog:v1=video"}}
			routes := buildContractRoutes(rows, map[int]contractBinding{1: binding}, nil, meta, gen)
			price := Pricing{ModelName: tc.name, contractRoutes: routes[tc.name]}
			// Neither an inherited default nor a channel declaration may add an
			// output switch that the selected wire format cannot express.
			for _, doc := range []console_setting.DocsModelOverride{{}, {Variants: []console_setting.DocsModelVariant{{
				ChannelID: 1, Capabilities: &console_setting.ModelCapabilities{NativeAudio: common.GetPointer(true), DefaultAudio: common.GetPointer(true)},
			}}}} {
				view := price.ScopedContract([]string{"default"}, "default", doc, true)
				require.Len(t, view.Variants, 1, view.Conflicts)
				caps := view.Variants[0].Capabilities
				assert.Equal(t, common.GetPointer(tc.switchable), caps.NativeAudio)
				if !tc.switchable {
					assert.Nil(t, caps.DefaultAudio)
				}
				for _, standard := range []bool{false, true} {
					intent := ContractIntent{Protocol: "video-api", StandardVideo: standard, Mode: "text", Seconds: 4, Resolution: "720p", Ratio: "16:9"}
					assert.True(t, view.MatchingChannels(intent)["default"][1], "omitted switch")
					intent.AudioSet = true
					for _, enabled := range []bool{false, true} {
						intent.Audio = enabled
						assert.Equal(t, tc.switchable, view.MatchingChannels(intent)["default"][1], "standard=%t audio=%t", standard, enabled)
					}
				}
				if !tc.switchable {
					assert.True(t, view.MatchingChannels(ContractIntent{Protocol: "video-api", Mode: "reference", Audios: 1, Images: 1})["default"][1], "reference audio is a separate capability")
				}
			}
		})
	}
}
