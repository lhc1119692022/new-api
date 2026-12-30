package model

import (
	"testing"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestImageBatchPolicyIsScopedToVerifiedTransfer(t *testing.T) {
	gen := contractFixtureRegistry(t).Generation()
	const path = "/v1/images/generations"
	cfg := &kitdto.AdvancedCustomConfig{Routes: []kitdto.AdvancedCustomRoute{{IncomingPath: path, UpstreamPath: path}}}
	for _, name := range []string{"seedream-5-5", "seedream-5.0-pro"} {
		t.Run(name, func(t *testing.T) {
			meta := Model{ModelName: name, Status: 1, Tags: "@mr:catalog:v1=image"}
			binding := contractBinding{mapping: map[string]string{name: splitProducts[name+"-官转"].Upstream}}
			a := Ability{Model: name, Group: "transfer", ChannelId: 238, Enabled: true}
			rows := splitChannelRoutes(a, constant.ChannelTypeAdvancedCustom, binding, cfg, meta, gen)
			a.Group, a.ChannelId = "direct", 228
			rows = append(rows, splitChannelRoutes(a, constant.ChannelTypeNewAPI, contractBinding{}, nil, meta, gen)...)
			p := Pricing{ModelName: name, contractRoutes: rows}
			p.sealContract(console_setting.DocsModelOverride{})
			for _, groups := range [][]string{{"transfer", "direct"}, {"direct", "transfer"}} {
				view := p.PublishedContract(groups, "default", true)
				require.Len(t, view.Variants, 1)
				data, err := common.Marshal(view)
				require.NoError(t, err)
				policy := ojson.GetBytes(data, "variants.0.capabilities.independent_image_requests")
				if groups[0] == "transfer" && name == "seedream-5-5" {
					assert.Equal(t, ojson.True, policy.Type)
				} else {
					assert.False(t, policy.Exists(), "other groups and unverified products retain native batching")
				}
				if groups[0] == "transfer" {
					for _, refs := range []int{0, 1} {
						assert.NotEmpty(t, view.MatchingChannels(ContractIntent{Protocol: "openai-images", Path: path, Images: refs, Outputs: 2}), "an explicit API batch still selects the same route")
					}
				}
			}
		})
	}
}
