package model

import (
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/stretchr/testify/require"
)

func TestContractExclusiveGroupDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			db := useSystemTaskMatrixDB(t, dialect)
			previous := common.MainDatabaseType()
			common.SetMainDatabaseType(common.DatabaseType(dialect))
			initCol()
			tables := []any{&Channel{}, &Ability{}, &Model{}, &Option{}, &TaskPlugin{}, &Token{}}
			t.Cleanup(func() {
				common.SetMainDatabaseType(previous)
				initCol()
				require.NoError(t, db.Migrator().DropTable(tables...))
			})
			require.NoError(t, db.AutoMigrate(tables...))
			const name = "seedream-5-5"
			const group = "transfer"
			require.NoError(t, db.Create(&Model{ModelName: name, Tags: "@mr:catalog:v1=image"}).Error)
			for _, id := range []int{238, 228, 104} {
				ch := Channel{Id: id, Status: common.ChannelStatusEnabled, Group: group, Models: name, Type: constant.ChannelTypeNewAPI}
				if id == 228 {
					ch.Group = "direct"
				}
				if id == 104 {
					ch.Status = common.ChannelStatusManuallyDisabled
				}
				if id == 238 {
					ch.Type = constant.ChannelTypeAdvancedCustom
					ch.ModelMapping = common.GetPointer(`{"seedream-5-5":"seedream-5.5-官转"}`)
					ch.SetOtherSettings(kitdto.ChannelOtherSettings{AdvancedCustom: &kitdto.AdvancedCustomConfig{Routes: []kitdto.AdvancedCustomRoute{{IncomingPath: "/v1/images/generations", UpstreamPath: "/v1/images/generations"}}}})
				}
				require.NoError(t, db.Create(&ch).Error)
				require.NoError(t, db.Create(&Ability{Group: ch.Group, ChannelId: id, Model: name, Enabled: true}).Error)
			}
			require.Equal(t, []string{group + "/" + name}, FindGroupModelsWithoutEnabledChannel([]string{group, "direct"}, []string{name}, 238, 0))
			const untouched = `tier("request", fixed(0.3))`
			for _, opt := range []Option{{Key: billing_setting.GroupBillingExprOption, Value: `{"direct::seedream-5-5":"tier(\"request\", fixed(0.3))","transfer::seedream-5-5":"tier(\"old\",fixed(0.1))"}`}, {Key: profitRouteKey, Value: `[{"channel_id":238,"model_name":"seedream-5-5","use_group":"transfer","pricing_mode":"per_output","image_rates":{"1k":0.0845,"2k":0.1495}}]`}} {
				require.NoError(t, db.Create(&opt).Error)
			}
			reg := contractFixtureRegistry(t)
			preview, err := splitContractProducts(db, reg, "")
			require.NoError(t, err)
			require.Empty(t, preview.Moves)
			require.NotEmpty(t, preview.Version)
			applied, err := splitContractProducts(db, reg, preview.Version)
			require.NoError(t, err)
			require.True(t, applied.Applied)
			values, _, _, err := readModelPricingMaps(db)
			require.NoError(t, err)
			prices := modelPricingValues(values, name)[billing_setting.GroupBillingExprOption].(map[string]any)
			require.Equal(t, untouched, prices["direct"])
			require.Contains(t, prices[group], "image_count")
			require.Empty(t, modelPricingValues(values, name+"-官转"))
			var cost Option
			require.NoError(t, db.Where(&Option{Key: profitRouteKey}).First(&cost).Error)
			require.Contains(t, cost.Value, `"reference":0.0325`)
			require.NotContains(t, cost.Value, "-官转")
			var ch Channel
			require.NoError(t, db.First(&ch, 238).Error)
			require.Equal(t, name, ch.Models)
			repeated, err := splitContractProducts(db, reg, "")
			require.NoError(t, err)
			require.Empty(t, repeated.Moves)
			require.Empty(t, repeated.UpdatedOptions)
		})
	}
}

func TestContractSplitDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			db := useSystemTaskMatrixDB(t, dialect)
			previous := common.MainDatabaseType()
			common.SetMainDatabaseType(common.DatabaseType(dialect))
			initCol()
			tables := []any{&Channel{}, &Ability{}, &Model{}, &Option{}, &TaskPlugin{}, &Token{}}
			t.Cleanup(func() {
				common.SetMainDatabaseType(previous)
				initCol()
				require.NoError(t, db.Migrator().DropTable(tables...))
			})
			require.NoError(t, db.AutoMigrate(tables...))
			reg := contractFixtureRegistry(t, "orbis-mj-four", "yy-mj-fast", "relay-chipan", "relay-808")
			const mj = "midjourney-v8.2"
			const grid = mj + "-特惠"
			const wan = "wan-3.0"
			const seed = "seedream-5-5"
			const group = "media"
			for i, src := range []string{mj, wan, seed, "gpt-image-2.5-flare", "gpt-image-2.6-flare", "gpt-image-2.6-sunburst", "seedream-5.0-pro"} {
				tags := "@mr:catalog:v1=image"
				if src == wan {
					tags = "@mr:catalog:v1=video"
				}
				require.NoError(t, db.Create(&Model{ModelName: src, Tags: tags, Icon: "asset", Description: "original description"}).Error)
				for j := range 2 {
					ch := Channel{Id: i*2 + j + 1, Status: common.ChannelStatusEnabled, Models: src + ",other", Group: group, TestModel: common.GetPointer(src), Type: constant.ChannelTypeTaskPlugin}
					if j == 1 && splitProducts[src+"-官转"].ReferenceCost > 0 {
						mapping, err := common.Marshal(map[string]string{src: splitProducts[src+"-官转"].Upstream})
						require.NoError(t, err)
						ch.ModelMapping = common.GetPointer(string(mapping))
					}
					switch src {
					case mj:
						if j == 0 {
							ch.Type = constant.ChannelTypeNewAPI
							ch.ModelMapping = common.GetPointer(`{"midjourney-v8.2":"Midjourney-全系列"}`)
						} else {
							ch.SetSetting(kitdto.ChannelSettings{TaskPluginKey: "orbis-mj-four"})
						}
					case wan:
						ch.SetSetting(kitdto.ChannelSettings{TaskPluginKey: []string{"relay-808", "relay-chipan"}[j]})
					default:
						ch.Type = constant.ChannelTypeAdvancedCustom
						// A generation-only binding remains unverified even if an operator
						// removed its local rejection rule before adding the edits route.
						if strings.HasPrefix(src, "gpt-image-") && src != "gpt-image-2.6-flare" && j == 1 {
							ch.ParamOverride = common.GetPointer(`{"operations":[{"mode":"return_error","path":"n","conditions":[{"path":"n","mode":"gt","value":1}],"value":{"code":"image_route_unsupported","message":"review"}}]}`)
						}
						if src == seed && j == 0 {
							ch.ModelMapping = common.GetPointer(`{"seedream-5-5":"seedream-5.5"}`)
						}
						cfg := &kitdto.AdvancedCustomConfig{Routes: []kitdto.AdvancedCustomRoute{{IncomingPath: "/v1/images/generations", UpstreamPath: "/v1/images/generations", Models: []string{src, "other"}}}}
						if j == 0 || src == seed {
							cfg.Routes = append(cfg.Routes, kitdto.AdvancedCustomRoute{IncomingPath: "/v1/images/edits", UpstreamPath: "/v1/images/edits"})
						}
						ch.SetOtherSettings(kitdto.ChannelOtherSettings{AdvancedCustom: cfg})
					}
					require.NoError(t, db.Create(&ch).Error)
					require.NoError(t, db.Create(&Ability{ChannelId: ch.Id, Model: src, Group: group, Enabled: src != seed || j == 0, Weight: 8, Priority: common.GetPointer(int64(9))}).Error)
				}
			}
			fast := Channel{Id: 246, Type: constant.ChannelTypeTaskPlugin, Status: common.ChannelStatusEnabled, Name: "Fast", Group: group, Models: mj}
			fast.SetSetting(kitdto.ChannelSettings{TaskPluginKey: "yy-mj-fast"})
			require.NoError(t, db.Create(&fast).Error)
			require.NoError(t, db.Create(&Ability{ChannelId: fast.Id, Group: fast.Group, Model: mj, Enabled: true}).Error)
			token := Token{ModelLimitsEnabled: true, ModelLimits: mj + "," + seed}
			require.NoError(t, db.Create(&token).Error)
			options := []Option{
				{Key: "ModelPrice", Value: `{"midjourney-v8.2":0,"seedream-5-5":0.4,"wan-3.0":0.5,"gpt-image-2.5-flare":0.2,"gpt-image-2.6-flare":0.3,"gpt-image-2.6-sunburst":0.4,"seedream-5.0-pro":0.5}`},
				{Key: billing_setting.GroupBillingExprOption, Value: `{"media::seedream-5-5":"tier(\"request\", fixed(0.3))","elsewhere::seedream-5-5":"tier(\"request\", fixed(0.5))"}`},
				{Key: billing_setting.PluginBillingExprOption, Value: `{"relay-chipan::wan-3.0":"tier(\"video\", u(\"seconds\") * 0.1)","relay-808::wan-3.0":"tier(\"video\", u(\"seconds\") * 0.5)"}`},
				{Key: console_setting.DocsConfigOption, Value: `{"model_overrides":[{"model_id":"seedream-5-5","variants":[{"channel_id":6,"capabilities":{"max_prompt_length":99}}]}]}`},
				{Key: console_setting.CreationPresetsOption, Value: `[{"id":"art","title":"Template","mode":"image","model":"midjourney-v8.2","prompt":"art"}]`},
				{Key: profitRouteKey, Value: `[{"channel_id":2,"model_name":"midjourney-v8.2","use_group":"media","upstream_value":0.25,"extra":true},{"channel_id":6,"model_name":"seedream-5-5","use_group":"media","pricing_mode":"per_output","image_rates":{"1k":0.0845,"2k":0.1495}},{"channel_id":14,"model_name":"seedream-5.0-pro","use_group":"media","pricing_mode":"per_output","image_rates":{"1k":0.195,"2k":0.39}}]`},
				{Key: splitOrderOption, Value: `["midjourney-v8.2","other"]`},
				{Key: console_setting.OfficialModelPricesOption, Value: `{"midjourney-v8.2":{"usd_per_request":5}}`},
			}
			require.NoError(t, db.Create(&options).Error)
			// Two individually valid full routes must still agree after the split.
			conflicting := Channel{Id: 300, Type: constant.ChannelTypeNewAPI, Status: common.ChannelStatusEnabled, Models: mj, Group: group}
			require.NoError(t, db.Create(&conflicting).Error)
			other := Ability{ChannelId: conflicting.Id, Model: mj, Group: group, Enabled: true}
			require.NoError(t, db.Create(&other).Error)
			updateDocs := func(raw string) {
				require.NoError(t, db.Model(&Option{}).Where(&Option{Key: console_setting.DocsConfigOption}).Update("value", raw).Error)
			}
			updateDocs(`{"model_overrides":[{"model_id":"midjourney-v8.2","variants":[{"channel_id":300,"capabilities":{"max_images":3}}]}]}`)
			_, err := splitContractProducts(db, reg, "")
			require.ErrorContains(t, err, "different capabilities for the same public protocol")
			for _, opt := range options {
				if opt.Key == console_setting.DocsConfigOption {
					updateDocs(opt.Value)
				}
			}
			require.NoError(t, db.Delete(&other).Error)
			require.NoError(t, db.Delete(&conflicting).Error)
			preview, err := splitContractProducts(db, reg, "")
			require.NoError(t, err)
			require.Len(t, preview.Moves, 4)
			require.Len(t, preview.ReviewRoutes, 3)
			for _, issue := range preview.ReviewRoutes {
				require.True(t, strings.HasPrefix(issue.Model, "gpt-image-"))
				require.Equal(t, "local endpoint binding", issue.Sources["reference_route"])
				if issue.Model == "gpt-image-2.6-flare" {
					require.Equal(t, "site policy", issue.Sources["max_outputs"])
				} else {
					require.Equal(t, "local channel override", issue.Sources["max_outputs"])
				}
			}
			require.Len(t, preview.Routes, 15)
			for _, move := range preview.Moves {
				require.NotEmpty(t, move.Reason)
				require.NotNil(t, move.Limits)
				require.NotEmpty(t, move.Upstream)
				require.Equal(t, move.ChannelID != 6, move.Enabled)
			}
			require.NotEmpty(t, preview.Version)
			require.False(t, preview.Applied)
			require.Equal(t, 1, preview.ReviewAllowLists)
			require.Equal(t, []string{"art"}, preview.ReviewPresets)
			var count int64
			require.NoError(t, db.Model(&SystemTask{}).Count(&count).Error)
			require.Zero(t, count)
			var ch Channel
			require.NoError(t, db.First(&ch, 2).Error)
			require.Equal(t, mj+",other", ch.Models)
			require.NoError(t, db.Model(&Ability{}).Where("channel_id = ?", 2).Update("weight", 10).Error)
			_, err = splitContractProducts(db, reg, preview.Version)
			require.ErrorContains(t, err, "preview again")
			require.NoError(t, db.Model(&Ability{}).Where("channel_id = ?", 2).Update("weight", 8).Error)
			conflict := Option{Key: "ModelRatio", Value: `{"midjourney-v8.2-特惠":1}`}
			require.NoError(t, db.Create(&conflict).Error)
			_, err = splitContractProducts(db, reg, preview.Version)
			require.ErrorContains(t, err, "target pricing already")
			require.NoError(t, db.Delete(&conflict).Error)
			// A failure after the channel and price writes must not leave a partial split.
			require.NoError(t, db.Migrator().DropTable(&SystemTask{}))
			_, err = splitContractProducts(db, reg, preview.Version)
			require.Error(t, err)
			require.NoError(t, db.First(&ch, 2).Error)
			require.Equal(t, mj+",other", ch.Models)
			require.NoError(t, db.AutoMigrate(&SystemTask{}))
			applied, err := splitContractProducts(db, reg, preview.Version)
			require.NoError(t, err)
			require.True(t, applied.Applied)
			var entry Channel
			require.NoError(t, db.First(&entry, fast.Id).Error)
			require.Equal(t, mj, entry.Models)
			for _, issue := range applied.ReviewRoutes {
				var pending Channel
				require.NoError(t, db.First(&pending, issue.ChannelID).Error)
				require.Equal(t, issue.Model+",other", pending.Models)
				require.NoError(t, db.Model(&Model{}).Where("model_name = ?", issue.Target).Count(&count).Error)
				require.Zero(t, count)
			}
			for _, move := range applied.Moves {
				require.NotEqual(t, fast.Id, move.ChannelID)
				var full, limited Channel
				require.NoError(t, db.First(&full, move.ChannelID-1).Error)
				require.Equal(t, move.Model+",other", full.Models)
				require.NoError(t, db.First(&limited, move.ChannelID).Error)
				require.Equal(t, move.Target+",other", limited.Models)
				require.Equal(t, move.Target, *limited.TestModel)
				b, err := readContractBinding(&limited)
				require.NoError(t, err)
				upstream := move.Model
				if spec := splitProducts[move.Target]; spec.ReferenceCost > 0 {
					upstream = spec.Upstream
					require.Equal(t, 14, *move.Limits.MaxImages)
					require.Equal(t, 16, move.Limits.MaxOutputs)
					require.Equal(t, 30, *move.Limits.MaxLayers)
				}
				resolved, cycle := FollowChannelModelMapping(b.mapping, move.Target)
				require.False(t, cycle)
				require.Equal(t, upstream, resolved)
				if move.Target == upstream {
					require.NotContains(t, b.mapping, move.Target)
				} else {
					require.Equal(t, upstream, b.mapping[move.Target])
				}
				var a Ability
				require.NoError(t, db.Where("channel_id = ? AND model = ?", move.ChannelID, move.Target).First(&a).Error)
				require.Equal(t, move.Model != seed, a.Enabled)
				require.EqualValues(t, 8, a.Weight)
				require.EqualValues(t, 9, *a.Priority)
				var record Model
				require.NoError(t, db.Where("model_name = ?", move.Target).First(&record).Error)
				require.Equal(t, "asset", record.Icon)
				if move.Model == seed {
					require.Contains(t, limited.OtherSettings, move.Target)
				}
			}
			var stored Token
			require.NoError(t, db.First(&stored, token.Id).Error)
			require.Equal(t, token.ModelLimits, stored.ModelLimits)
			require.False(t, stored.GetModelLimitsMap()[grid])
			values, _, _, err := readModelPricingMaps(db)
			require.NoError(t, err)
			require.Equal(t, float64(0), modelPricingValues(values, grid)["ModelPrice"])
			for _, id := range []string{seed, "seedream-5.0-pro"} {
				draft := modelPricingValues(values, id+"-官转")
				require.Equal(t, "tiered_expr", draft["billing_setting.billing_mode"])
				expression := draft["billing_setting.billing_expr"].(string)
				require.Equal(t, map[string]any{"media": expression}, draft[billing_setting.GroupBillingExprOption])
				for _, size := range []string{"1024x1024", "1.5K", "2816x1584"} {
					cost, _, err := billingexpr.RunExprWithRequest(expression, billingexpr.TokenParams{}, billingexpr.RequestInput{Body: []byte(`{"size":"` + size + `"}`), ImageCount: common.GetPointer(2)})
					require.NoError(t, err)
					want := map[string]float64{seed: 0.165, "seedream-5.0-pro": 0.43}[id]
					if size == "1024x1024" {
						want = map[string]float64{seed: 0.095, "seedream-5.0-pro": 0.22}[id]
					}
					require.InDelta(t, 2*want*1e6, cost, 1e-6)
				}
			}
			require.Equal(t, `tier("request", fixed(0.3))`, modelPricingValues(values, seed)[billing_setting.GroupBillingExprOption].(map[string]any)["media"])
			require.Equal(t, map[string]any{"relay-chipan": `tier("video", u("seconds") * 0.1)`}, modelPricingValues(values, wan+"-受限")[billing_setting.PluginBillingExprOption])
			require.Len(t, modelPricingValues(values, wan)[billing_setting.PluginBillingExprOption], 2)
			for key, match := range map[string]string{profitRouteKey: grid, console_setting.DocsConfigOption: seed + "-官转", console_setting.OfficialModelPricesOption: grid, splitOrderOption: grid} {
				var opt Option
				require.NoError(t, db.Where(&Option{Key: key}).First(&opt).Error)
				require.Contains(t, opt.Value, match)
				if key == profitRouteKey {
					require.Equal(t, 2, strings.Count(opt.Value, `"extra":true`))
				}
			}
			repeated, err := splitContractProducts(db, reg, preview.Version)
			require.NoError(t, err)
			require.Empty(t, repeated.Moves)
			require.False(t, repeated.Applied)
			require.NoError(t, db.Model(&SystemTask{}).Count(&count).Error)
			require.EqualValues(t, 3, count)
		})
	}
}
