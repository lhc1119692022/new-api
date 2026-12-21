package controller

import (
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestChannelProcurementDatabaseMatrix(t *testing.T) {
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env)
			}
			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			require.NoError(t, db.AutoMigrate(&model.Log{}, &model.Task{}, &model.QuotaData{}, &model.SystemTask{}, &model.TopUp{}, &model.SubscriptionOrder{}, &model.UserSubscription{}, &model.Redemption{}, &model.Checkin{}))
			before := config.GlobalConfig.ExportAllConfigs()
			t.Cleanup(func() { require.NoError(t, config.GlobalConfig.LoadFromDB(before)) })
			require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
				"general_setting.quota_display_type":     "USD",
				"group_ratio_setting.group_ratio":        `{"default":1}`,
				"billing_setting.billing_mode":           `{"text":"tiered_expr","conditional":"tiered_expr"}`,
				"billing_setting.billing_expr":           `{"text":"tier(\"base\",p * 3)","conditional":"len <= 100 ? tier(\"call\",fixed(1)) : tier(\"tokens\",p * 5)"}`,
				"billing_setting.plugin_billing_expr":    `{"video-ext::vendor-movie":"tier(\"video\",u(\"seconds\") * 5)","video-ext::clip":"tier(\"clip\",u(\"calls\") * 1)"}`,
				"profit_analytics_setting.channel_costs": `{}`,
				"profit_analytics_setting.route_costs":   `[]`,
			}))
			setting := `{"task_plugin_key":"another","task_extend_plugin_keys":["video-ext"],"upstream_group_ratio":1}`
			channel := model.Channel{Type: constant.ChannelTypeNewAPI, Name: "procurement", Status: common.ChannelStatusEnabled, Group: "default", Models: "movie,clip", Setting: &setting, ModelMapping: common.GetPointer(`{"movie":"vendor-movie"}`)}
			require.NoError(t, db.Create(&channel).Error)
			mixed := model.Channel{Type: constant.ChannelTypeNewAPI, Name: "mixed", Status: common.ChannelStatusEnabled, Group: "default", Models: "text,clip,conditional", Setting: &setting}
			require.NoError(t, db.Create(&mixed).Error)
			pending, err := model.PendingChannelPriceModels([]*model.Channel{&channel, &mixed})
			require.NoError(t, err)
			assert.ElementsMatch(t, []string{"movie", "clip"}, pending[channel.Id])
			assert.ElementsMatch(t, []string{"clip", "conditional"}, pending[mixed.Id])
			quote := operation_setting.UpstreamModelPrice{Currency: "CNY", PricingMode: "per_second", UpstreamModel: "vendor-movie", VideoRates: operation_setting.VideoRates{
				"720p":  {Price: 0.25, InputSecond: common.GetPointer(0.125), ExtraImage: common.GetPointer(0.1)},
				"1080p": {Price: 0.5, InputSecond: common.GetPointer(0.25), ExtraImage: common.GetPointer(0.2)},
			}}
			require.NoError(t, model.SaveDiscoveredPrices(&channel, model.ChannelPriceList{UpstreamPrices: map[string]operation_setting.UpstreamModelPrice{"movie": quote}}))
			require.NoError(t, channel.LoadProfitCost())
			assert.Equal(t, map[string]string{"movie": "per_second", "clip": "per_request"}, channel.ProfitCost.SellingUnits["default"])
			assert.Equal(t, quote, channel.ProfitCost.UpstreamPrices["movie"])
			assert.Empty(t, channel.ProfitCost.Overrides, "catalogue previews are not confirmed purchases")
			hour := time.Now().Truncate(time.Hour).Unix()
			report, err := model.GetProfitAnalytics(hour, hour+3599, model.ProfitAnalyticsOptions{})
			require.NoError(t, err)
			require.Len(t, report.Channels, 2)
			for _, row := range report.Channels {
				assert.Len(t, row.PendingRoutes, 2)
				assert.Zero(t, row.CostRatio)
				if row.ChannelId == channel.Id {
					assert.Equal(t, model.ProfitCostSourcePending, row.CostSource)
				} else {
					assert.Equal(t, model.ProfitCostSourceMixed, row.CostSource)
				}
			}

			channel.ProfitCost = &model.ChannelProfitCost{Overrides: []operation_setting.ProfitRouteCost{{ModelName: "movie", ProfitChannelCostConfig: operation_setting.ProfitChannelCostConfig{PricingMode: "per_second", VideoRates: quote.VideoRates}}}}
			require.NoError(t, channel.Update())
			require.NoError(t, channel.LoadProfitCost())
			require.Len(t, channel.ProfitCost.Overrides, 1)
			assert.Equal(t, quote.VideoRates, channel.ProfitCost.Overrides[0].VideoRates)
			assert.Equal(t, quote, channel.ProfitCost.UpstreamPrices["movie"])
			// As in task polling, the durable task still has its reservation facts
			// when the manual budget receives the final, merged usage vector.
			task := &model.Task{TaskID: "changed", UserId: 1, ChannelId: channel.Id, Group: "default", Status: model.TaskStatusSuccess}
			task.PrivateData.BillingContext = &model.TaskBillingContext{OriginModelName: "movie", TieredSnapshot: &billingexpr.BillingSnapshot{UsageFacts: map[string]any{"seconds": 5, "resolution": "720p", "input_video_seconds": 0, "extra_reference_images": 1}}}
			require.NoError(t, db.Create(task).Error)
			const settled = `{"task_id":"changed","actual_quota":1000000,"pre_consumed_quota":500000,"usage_facts":{"seconds":6,"resolution":"1080p","input_video_seconds":2,"extra_reference_images":1}}`
			delta, known := model.CalculateChannelUpstreamCostCNY(&channel, model.UpstreamCostEvent{ChannelID: channel.Id, ModelName: "movie", UseGroup: "default", OtherJSON: settled, Quota: 500000})
			assert.True(t, known)
			assert.InDelta(t, (3.7-1.35)*operation_setting.EffectiveUSDExchangeRate(), delta, 0.000001)
			// The reservation and the positive delta are both exported as consume rows.
			// Refunds only exist in the detailed ledger, not in hourly quota_data.
			seed := func(logType int, quota int, other string) {
				t.Helper()
				require.NoError(t, db.Create(&model.Log{UserId: 1, CreatedAt: hour + 10, Type: logType, ChannelId: channel.Id, Group: "default", ModelName: "movie", Quota: quota, Other: other}).Error)
			}
			seed(model.LogTypeConsume, 500000, `{"task_id":"changed","usage_facts":{"seconds":5,"resolution":"720p","input_video_seconds":0,"extra_reference_images":1}}`)
			seed(model.LogTypeConsume, 500000, settled)
			seed(model.LogTypeConsume, 500000, `{"task_id":"shorter","usage_facts":{"seconds":4,"resolution":"720p","input_video_seconds":0,"extra_reference_images":0}}`)
			seed(model.LogTypeRefund, 250000, `{"task_id":"shorter","actual_quota":250000,"pre_consumed_quota":500000,"usage_facts":{"seconds":2,"resolution":"720p","input_video_seconds":0,"extra_reference_images":0}}`)
			seed(model.LogTypeConsume, 500000, `{"task_id":"failed","usage_facts":{"seconds":5,"resolution":"720p","input_video_seconds":0,"extra_reference_images":0}}`)
			seed(model.LogTypeRefund, 500000, `{"task_id":"failed","usage_facts":{"seconds":5,"resolution":"720p","input_video_seconds":0,"extra_reference_images":0}}`)
			seed(model.LogTypeConsume, 500000, `{"task_id":"unknown","usage_facts":{"seconds":5,"resolution":"720p"}}`)
			require.NoError(t, db.Create(&model.QuotaData{UserID: 1, Username: "test", CreatedAt: hour, ChannelID: channel.Id, ModelName: "movie", UseGroup: "default", Count: 5, Quota: 2500000}).Error)
			report, err = model.GetProfitAnalytics(hour, hour+3599, model.ProfitAnalyticsOptions{})
			require.NoError(t, err)
			assert.InDelta(t, 4.2, report.Summary.UpstreamVariableCost, 0.000001)
			assert.InDelta(t, 3.5, report.Summary.BilledLocal, 0.000001)
			assert.InDelta(t, 1, report.Summary.PendingBilled, 0.000001)
			assert.InDelta(t, -1.7, report.Summary.BilledGrossProfit, 0.000001)
			assert.Equal(t, model.ProfitCostSourceMixed, report.Channels[0].CostSource)
			assert.Equal(t, 8.0, report.Channels[0].CostSeconds)
			overview, err := model.GetSiteOverviewBase(model.SiteOverviewOptions{Range: "24h", Now: time.Unix(hour+3599, 0)})
			require.NoError(t, err)
			assert.Equal(t, report.Summary.UpstreamVariableCost, overview.Finance.UpstreamVariableCost)
			assert.Equal(t, report.Summary.BilledGrossProfit, overview.Finance.BilledGrossProfit)

			// A daily boundary must not freeze the reserved duration as the final cost.
			midnight := time.Now().UTC().Truncate(24 * time.Hour).Add(-48 * time.Hour).Unix()
			for _, row := range []struct {
				at    int64
				count int
				quota int
			}{{midnight - 3600, 2, 1000000}, {midnight, 1, 500000}} {
				require.NoError(t, db.Create(&model.QuotaData{UserID: 1, Username: "test", CreatedAt: row.at, ChannelID: channel.Id, ModelName: "movie", UseGroup: "default", Count: row.count, Quota: row.quota}).Error)
			}
			hour = midnight - 3600
			seed(model.LogTypeConsume, 500000, `{"task_id":"overnight","usage_facts":{"seconds":4,"resolution":"720p","input_video_seconds":0,"extra_reference_images":0}}`)
			seed(model.LogTypeConsume, 500000, `{"task_id":"overnight-failed","usage_facts":{"seconds":4,"resolution":"720p","input_video_seconds":0,"extra_reference_images":0}}`)
			hour = midnight
			seed(model.LogTypeConsume, 500000, `{"task_id":"overnight","actual_quota":1000000,"pre_consumed_quota":500000,"usage_facts":{"seconds":6,"resolution":"1080p","input_video_seconds":2,"extra_reference_images":1}}`)
			seed(model.LogTypeRefund, 500000, `{"task_id":"overnight-failed"}`)
			first, err := model.GetProfitAnalytics(midnight-86400, midnight-1, model.ProfitAnalyticsOptions{})
			require.NoError(t, err)
			second, err := model.GetProfitAnalytics(midnight, midnight+86399, model.ProfitAnalyticsOptions{})
			require.NoError(t, err)
			both, err := model.GetProfitAnalytics(midnight-86400, midnight+86399, model.ProfitAnalyticsOptions{})
			require.NoError(t, err)
			assert.InDelta(t, 3.7, first.Summary.UpstreamVariableCost, 0.000001)
			assert.Zero(t, second.Summary.UpstreamVariableCost)
			assert.InDelta(t, both.Summary.UpstreamVariableCost, first.Summary.UpstreamVariableCost+second.Summary.UpstreamVariableCost, 0.000001)
			assert.InDelta(t, both.Summary.BilledLocal, first.Summary.BilledLocal+second.Summary.BilledLocal, 0.000001)

			// Price only logs that carry the upstream quantity or a known tier.
			hour = midnight - 3*86400
			require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
				"profit_analytics_setting.route_costs": fmt.Sprintf(`[{"channel_id":%d,"model_name":"speech","pricing_mode":"per_1k_chars","upstream_value":0.115},{"channel_id":%d,"model_name":"image","pricing_mode":"per_output","image_rates":{"standard":0.07,"4k":0.12}}]`, channel.Id, channel.Id),
			}))
			for name, detail := range map[string]string{"speech": `{"usage_facts":{"units":3}}`, "image": `{"admin_info":{"image_cost_tier":"4k"},"image_count":1}`} {
				require.NoError(t, db.Create(&model.QuotaData{UserID: 1, CreatedAt: hour, ChannelID: channel.Id, ModelName: name, UseGroup: "default", Count: 2, Quota: 1000000}).Error)
				for _, other := range []string{detail, `{}`} {
					require.NoError(t, db.Create(&model.Log{UserId: 1, CreatedAt: hour + 15, Type: model.LogTypeConsume, ChannelId: channel.Id, Group: "default", ModelName: name, Quota: 500000, Other: other}).Error)
				}
			}
			media, err := model.GetProfitAnalytics(hour, hour+3599, model.ProfitAnalyticsOptions{})
			require.NoError(t, err)
			// The report rounds the combined 0.345 + 0.12 once to cents.
			assert.InDelta(t, 0.47, media.Summary.UpstreamVariableCost, 1e-8)
			assert.InDelta(t, 2.0, media.Summary.PendingBilled, 1e-8)
		})
	}
}

func TestVideoRatesValidationAndSnapshot(t *testing.T) {
	before := config.GlobalConfig.ExportAllConfigs()
	t.Cleanup(func() { require.NoError(t, config.GlobalConfig.LoadFromDB(before)) })
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"profit_analytics_setting.route_costs": `[{"channel_id":72,"model_name":"video","pricing_mode":"per_second","video_rates":{"720p":{"price":0.25,"with_reference":0.5}}}]`,
	}))
	snapshot := operation_setting.GetProfitAnalyticsSettingSnapshot()
	require.Len(t, snapshot.RouteCosts, 1)
	rule := &snapshot.RouteCosts[0]
	*rule.VideoRates["720p"].WithReference = 2
	rule.VideoRates["480p"] = operation_setting.VideoRate{Price: 1}
	fresh := operation_setting.GetProfitAnalyticsSettingSnapshot()
	assert.NotContains(t, fresh.RouteCosts[0].VideoRates, "480p")
	assert.Equal(t, 0.5, *fresh.RouteCosts[0].VideoRates["720p"].WithReference)
	ch := &model.Channel{Id: 72}
	event := model.UpstreamCostEvent{ChannelID: 72, ModelName: "video", OtherJSON: `{"task_failed":true,"usage_facts":{"seconds":3,"resolution":"720p","has_reference_video":"none"}}`}
	cost, known := model.CalculateChannelUpstreamCostCNY(ch, event)
	assert.True(t, known)
	assert.Zero(t, cost)
	rule.UpstreamValue = common.GetPointer(1.0)
	assert.Error(t, snapshot.Validate())
	rule.UpstreamValue = nil
	rule.VideoRates = operation_setting.VideoRates{"short": {Price: 1}, "long": {Price: 2}}
	assert.Error(t, snapshot.Validate())
	rule.PricingMode = "per_request"
	assert.NoError(t, snapshot.Validate())
	rule.VideoRates = operation_setting.VideoRates{"input": {Price: 0.12336, UploadGB: common.GetPointer(3.33252)}}
	assert.Error(t, snapshot.Validate(), "a transfer schedule is not per request")
	rule.PricingMode = "per_second"
	assert.NoError(t, snapshot.Validate())
	copy := snapshot.Normalized()
	*copy.RouteCosts[0].VideoRates["input"].UploadGB = -1
	assert.Error(t, copy.Validate())
	assert.NoError(t, snapshot.Validate())
	rule.VideoRates["480p"] = operation_setting.VideoRate{Price: 1}
	assert.Error(t, snapshot.Validate(), "a flat transfer schedule cannot be mixed with resolution tiers")
}
