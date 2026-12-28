package controller

import (
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/relay"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestUpdateOptionRejectsInvalidTaskBillingExpressions(t *testing.T) {
	const pluginKey = "billing-save-probe"
	const modelName = "billing-save-model"
	source := `
export const meta = {
  apiVersion: 1, key: "billing-save-probe", name: "Billing Save Probe", version: "1.0.0", author: {name: "Test"},
  models: ["billing-save-model"], fetchMode: "per_task",
  usageSchema: {seconds: {type: "number", unit: "second"}}
};
export function buildSubmitRequest() { return {}; }
export function parseSubmitResponse() { return {}; }
export function buildQueryRequest() { return {}; }
export function parseTaskResult() { return {}; }
`
	_, err := jsplugin.DefaultRegistry.Register(source, jsplugin.Options{})
	require.NoError(t, err)
	t.Cleanup(func() { jsplugin.DefaultRegistry.Unregister(pluginKey) })

	tests := []struct {
		name       string
		expression string
		errorText  string
	}{
		{
			name:       "invalid syntax",
			expression: `tier("base",`,
			errorText:  "expr compile error",
		},
		{
			name:       "undeclared usage key",
			expression: `tier("base", u("clips") * 0.1)`,
			errorText:  `usage key \"clips\" is not declared`,
		},
	}

	for _, testCase := range tests {
		t.Run(testCase.name, func(t *testing.T) {
			expressions, marshalErr := common.Marshal(map[string]string{modelName: testCase.expression})
			require.NoError(t, marshalErr)
			body, marshalErr := common.Marshal(OptionUpdateRequest{
				Key:   "billing_setting.billing_expr",
				Value: string(expressions),
			})
			require.NoError(t, marshalErr)
			recorder := httptest.NewRecorder()
			context, _ := gin.CreateTestContext(recorder)
			context.Request = httptest.NewRequest(http.MethodPut, "/api/option/", strings.NewReader(string(body)))

			UpdateOption(context)

			assert.Equal(t, http.StatusOK, recorder.Code)
			assert.Contains(t, recorder.Body.String(), `"success":false`)
			assert.Contains(t, recorder.Body.String(), modelName)
			assert.Contains(t, recorder.Body.String(), testCase.errorText)
		})
	}
}

func TestUpdateOptionRejectsUsageExpressionWithoutTaskPlugin(t *testing.T) {
	const modelName = "billing-save-model-without-plugin"
	expressions, err := common.Marshal(map[string]string{
		modelName: `u("mode") == "std" ? 1 : 2`,
	})
	require.NoError(t, err)
	body, err := common.Marshal(OptionUpdateRequest{
		Key:   "billing_setting.billing_expr",
		Value: string(expressions),
	})
	require.NoError(t, err)
	recorder := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(recorder)
	context.Request = httptest.NewRequest(
		http.MethodPut,
		"/api/option/",
		strings.NewReader(string(body)),
	)

	UpdateOption(context)

	assert.Equal(t, http.StatusOK, recorder.Code)
	assert.Contains(t, recorder.Body.String(), `"success":false`)
	assert.Contains(t, recorder.Body.String(), modelName)
	assert.Contains(t, recorder.Body.String(), "mode")
	assert.Contains(t, recorder.Body.String(), "no task plugin usage schema")
}

func TestUpdateOptionAliasBillingExprUsesPluginSchema(t *testing.T) {
	database := modelManagementDB(t, "sqlite", "")
	require.NoError(t, database.AutoMigrate(&model.Log{}))
	const pluginKey = "billing-alias-probe"
	source := `
export const meta = {
  apiVersion: 1, key: "billing-alias-probe", name: "Billing Alias Probe", version: "1.0.0", author: {name: "Test"},
  models: ["declared-model"], fetchMode: "per_task",
  usageSchema: {seconds: {type: "number", unit: "second"}, image_count: {type: "number", unit: "count"}},
  usageProfiles: [{models: ["declared-model"], schema: {seconds: {type: "number", unit: "second"}}}]
};
export function buildSubmitRequest() { return {}; }
export function parseSubmitResponse() { return {}; }
export function buildQueryRequest() { return {}; }
export function parseTaskResult() { return {}; }
`
	_, err := jsplugin.DefaultRegistry.Register(source, jsplugin.Options{})
	require.NoError(t, err)
	t.Cleanup(func() { jsplugin.DefaultRegistry.Unregister(pluginKey) })

	mapping := `{"alias-model":"declared-model"}`
	require.NoError(t, model.DB.Create(&model.Channel{
		Id:           1,
		Type:         54,
		Key:          "key-1",
		Status:       common.ChannelStatusEnabled,
		Name:         "ch-1",
		Group:        "default",
		Models:       "alias-model,declared-model",
		ModelMapping: &mapping,
	}).Error)
	model.InitChannelCache()

	saved := map[string]string{}
	require.NoError(t, config.GlobalConfig.SaveToDB(func(key, value string) error {
		saved[key] = value
		return nil
	}))
	t.Cleanup(func() {
		require.NoError(t, config.GlobalConfig.LoadFromDB(saved))
	})

	putExpr := func(modelName, expression string) *httptest.ResponseRecorder {
		t.Helper()
		expressions, marshalErr := common.Marshal(map[string]string{modelName: expression})
		require.NoError(t, marshalErr)
		body, marshalErr := common.Marshal(OptionUpdateRequest{
			Key:   "billing_setting.billing_expr",
			Value: string(expressions),
		})
		require.NoError(t, marshalErr)
		recorder := httptest.NewRecorder()
		context, _ := gin.CreateTestContext(recorder)
		context.Request = httptest.NewRequest(http.MethodPut, "/api/option/", strings.NewReader(string(body)))
		UpdateOption(context)
		return recorder
	}

	accepted := putExpr("alias-model", `u("seconds")`)
	assert.Equal(t, http.StatusOK, accepted.Code)
	assert.Contains(t, accepted.Body.String(), `"success":true`)

	rejectedKey := putExpr("alias-model", `u("image_count")`)
	assert.Equal(t, http.StatusOK, rejectedKey.Code)
	assert.Contains(t, rejectedKey.Body.String(), `"success":false`)
	assert.Contains(t, rejectedKey.Body.String(), `usage key \"image_count\" is not declared`)

	rejectedDeclared := putExpr("declared-model", `u("image_count")`)
	assert.Contains(t, rejectedDeclared.Body.String(), `"success":false`)
	assert.Contains(t, rejectedDeclared.Body.String(), `usage key \"image_count\" is not declared`)

	unresolvable := putExpr("unknown-alias-model", `u("seconds")`)
	assert.Equal(t, http.StatusOK, unresolvable.Code)
	assert.Contains(t, unresolvable.Body.String(), `"success":false`)
	assert.Contains(t, unresolvable.Body.String(), "no task plugin usage schema")
}

// Covers configuration persistence, validation, reservation and reconciliation
// through the same public entry points used by the relay.
func TestPreConsumePolicyDatabaseMatrix(t *testing.T) {
	previousConfig := config.GlobalConfig.ExportAllConfigs()
	previousUnit, previousBatch := common.QuotaPerUnit, common.BatchUpdateEnabled
	common.QuotaPerUnit, common.BatchUpdateEnabled = 500000, false
	t.Cleanup(func() {
		require.NoError(t, config.GlobalConfig.LoadFromDB(previousConfig))
		common.QuotaPerUnit, common.BatchUpdateEnabled = previousUnit, previousBatch
	})
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env + " to run this database")
			}
			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			require.NoError(t, db.AutoMigrate(&model.Token{}))
			for key, value := range map[string]string{
				"quota_setting.trust_quota_usd":        "10.5",
				"quota_setting.pre_consume_multiplier": "1.5",
			} {
				var response struct{ Success bool }
				modelManagementRequest(t, UpdateOption, http.MethodPut, "/api/option/", OptionUpdateRequest{Key: key, Value: value}, &response)
				require.True(t, response.Success)
				var saved model.Option
				require.NoError(t, db.Where(&model.Option{Key: key}).First(&saved).Error)
				assert.Equal(t, value, saved.Value)
			}
			var savedOptions []model.Option
			require.NoError(t, db.Find(&savedOptions).Error)
			stored := map[string]string{}
			for _, option := range savedOptions {
				stored[option.Key] = option.Value
			}
			for range 2 {
				operation_setting.GetQuotaSetting().TrustQuotaUSD = 10
				operation_setting.GetQuotaSetting().PreConsumeMultiplier = 1
				require.NoError(t, config.GlobalConfig.LoadFromDB(stored))
				assert.Equal(t, 10.5, operation_setting.GetQuotaSetting().TrustQuotaUSD)
				assert.Equal(t, 1.5, operation_setting.GetQuotaSetting().PreConsumeMultiplier)
			}
			for _, tc := range []struct{ key, value string }{
				{"trust_quota_usd", "-1"}, {"trust_quota_usd", "NaN"}, {"trust_quota_usd", "+Inf"},
				{"pre_consume_multiplier", "0"}, {"pre_consume_multiplier", "-0.5"},
				{"pre_consume_multiplier", "NaN"}, {"pre_consume_multiplier", "Inf"},
				{"pre_consume_multiplier", "1e309"}, {"pre_consume_multiplier", ""},
			} {
				key := "quota_setting." + tc.key
				var response struct{ Success bool }
				modelManagementRequest(t, UpdateOption, http.MethodPut, "/api/option/", OptionUpdateRequest{Key: key, Value: tc.value}, &response)
				assert.False(t, response.Success, "%s=%q", key, tc.value)
				var saved model.Option
				require.NoError(t, db.Where(&model.Option{Key: key}).First(&saved).Error)
				assert.Equal(t, stored[key], saved.Value, "invalid saves must preserve the previous value")
			}
			require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
				"billing_setting.billing_mode":    `{"policy-model":"tiered_expr"}`,
				"billing_setting.billing_expr":    `{"policy-model":"tier(\"base\", p * 3 + c * 15)"}`,
				"group_ratio_setting.group_ratio": `{"default":1}`,
			}))
			cases := []struct {
				name                  string
				threshold, multiplier float64
				wallet, token         int
				force, unlimited      bool
				wantHeld              int
			}{
				{"above threshold", 10, 1, 5500000, 5500000, false, false, 0},
				{"custom threshold", 20, 1, 5500000, 5500000, false, false, 1500},
				{"zero disables bypass", 0, 1, 5500000, 5500000, false, false, 1500},
				{"wallet equals threshold", 10, 1, 5000000, 5500000, false, false, 1500},
				{"token equals threshold", 10, 1, 5500000, 5000000, false, false, 1500},
				{"fractional threshold", 10.5, 1, 5250001, 5250001, false, false, 0},
				{"unlimited token", 10, 1, 5500000, 0, false, true, 0},
				{"forced reservation", 10, 1, 5500000, 5500000, true, false, 1500},
				{"half input cost", 0, 0.5, 100000, 100000, false, false, 750},
				{"fractional multiple refunds excess", 0, 2.5, 100000, 100000, false, false, 3750},
			}
			for i, tc := range cases {
				t.Run(tc.name, func(t *testing.T) {
					require.NoError(t, model.UpdateOption("quota_setting.trust_quota_usd", strconv.FormatFloat(tc.threshold, 'f', -1, 64)))
					require.NoError(t, model.UpdateOption("quota_setting.pre_consume_multiplier", strconv.FormatFloat(tc.multiplier, 'f', -1, 64)))
					user := model.User{Username: fmt.Sprintf("policy-user-%d", i), Quota: tc.wallet, Group: "default", AffCode: fmt.Sprintf("policy-aff-%d", i)}
					require.NoError(t, db.Create(&user).Error)
					token := model.Token{UserId: user.Id, Key: fmt.Sprintf("policy-token-%d", i), RemainQuota: tc.token, UnlimitedQuota: tc.unlimited}
					require.NoError(t, db.Create(&token).Error)
					ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
					ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
					ctx.Set("token_quota", tc.token)
					info := &relaycommon.RelayInfo{UserId: user.Id, TokenId: token.Id, TokenKey: token.Key, TokenUnlimited: tc.unlimited, ForcePreConsume: tc.force, OriginModelName: "policy-model", UserGroup: "default", UsingGroup: "default", BillingRequestInput: &billingexpr.RequestInput{}}
					info.UserSetting.BillingPreference = "wallet_only"
					price, err := helper.ModelPriceHelper(ctx, info, 1000, &types.TokenCountMeta{MaxTokens: 10000})
					require.NoError(t, err)
					require.Nil(t, service.PreConsumeBilling(ctx, price.QuotaToPreConsume, info))
					assert.Equal(t, tc.wantHeld, info.FinalPreConsumedQuota)
					require.NoError(t, db.First(&user, user.Id).Error)
					assert.Equal(t, tc.wallet-tc.wantHeld, user.Quota)
					if !tc.unlimited {
						require.NoError(t, db.First(&token, token.Id).Error)
						assert.Equal(t, tc.token-tc.wantHeld, token.RemainQuota)
					}
					_, actual, _ := service.TryTieredSettle(info, billingexpr.TokenParams{P: 1000, C: 100, Len: 1000})
					assert.Equal(t, 2250, actual)
					require.NoError(t, info.Billing.Settle(actual))
					require.NoError(t, info.Billing.Settle(actual))
					require.NoError(t, db.First(&user, user.Id).Error)
					assert.Equal(t, tc.wallet-actual, user.Quota)
					if !tc.unlimited {
						require.NoError(t, db.First(&token, token.Id).Error)
						assert.Equal(t, tc.token-actual, token.RemainQuota)
					}
				})
			}
		})
	}
}

func TestPreConsumeMultiplierRejectsInvalidRuntimeAndOverflow(t *testing.T) {
	previous := config.GlobalConfig.ExportAllConfigs()
	t.Cleanup(func() { require.NoError(t, config.GlobalConfig.LoadFromDB(previous)) })
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"billing_setting.billing_mode":    `{"policy-overflow":"tiered_expr"}`,
		"billing_setting.billing_expr":    `{"policy-overflow":"tier(\"base\", p * 3)"}`,
		"group_ratio_setting.group_ratio": `{"default":1}`,
	}))
	for _, multiplier := range []float64{0, -0.5, math.NaN(), math.Inf(1), math.MaxFloat64} {
		operation_setting.GetQuotaSetting().PreConsumeMultiplier = multiplier
		ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
		ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		info := &relaycommon.RelayInfo{OriginModelName: "policy-overflow", UserGroup: "default", UsingGroup: "default", BillingRequestInput: &billingexpr.RequestInput{}}
		_, err := helper.ModelPriceHelper(ctx, info, 1000, &types.TokenCountMeta{})
		require.Error(t, err)
		assert.Nil(t, info.Billing)
	}
}

func TestPublicPricingHidesPluginIdentityWithoutChangingTheCache(t *testing.T) {
	cached := []model.Pricing{{ModelName: "movie", EnableGroup: []string{"public"}, BillingPluginVariants: []model.PricingPluginVariant{
		{PluginKey: "private-route", PluginName: "Internal Video", Icon: "text:X", BillingExpr: `tier("base",u("seconds") * 0.28)`},
	}}}
	public := filterPricingByUsableGroups(cached, map[string]string{"public": ""})
	require.Len(t, public, 1)
	require.Len(t, public[0].BillingPluginVariants, 1)
	variant := public[0].BillingPluginVariants[0]
	assert.NotEqual(t, "private-route", variant.PluginKey)
	assert.Empty(t, variant.PluginName)
	assert.Empty(t, variant.Icon)
	assert.Equal(t, cached[0].BillingPluginVariants[0].BillingExpr, variant.BillingExpr)
	assert.Equal(t, "private-route", cached[0].BillingPluginVariants[0].PluginKey)
	assert.Equal(t, "Internal Video", cached[0].BillingPluginVariants[0].PluginName)
	assert.Equal(t, cached, pricingForViewer(cached, map[string]string{"public": ""}, true))
	cached[0].BillingPluginVariants[0].PluginKey = "vidu"
	anonymous, err := common.Marshal(filterPricingByUsableGroups(cached, map[string]string{"public": ""}))
	require.NoError(t, err)
	assert.Contains(t, string(anonymous), `"video_profile":"action-images"`)
	assert.NotContains(t, string(anonymous), `"vidu"`)
	assert.NotContains(t, string(anonymous), "Internal Video")
}

func TestGroupBillingExprSaveValidationAndPricingFilter(t *testing.T) {
	db := modelManagementDB(t, "sqlite", "")
	require.NoError(t, db.AutoMigrate(&model.Option{}))
	previous := config.GlobalConfig.ExportAllConfigs()
	t.Cleanup(func() { require.NoError(t, config.GlobalConfig.LoadFromDB(previous)) })

	_, err := ratio_setting.ParseGroupRatio(`{"bad::group":1}`)
	require.ErrorContains(t, err, "::")

	const modelName = "gpt-image-group-cfg"
	snapshot, err := model.GetModelPricingSnapshot([]string{modelName})
	require.NoError(t, err)
	require.Len(t, snapshot.Entries, 1)

	invalidCases := []struct {
		name    string
		pricing model.PricingValues
		errText string
	}{
		{
			name:    "invalid group delimiter",
			pricing: model.PricingValues{billing_setting.GroupBillingExprOption: map[string]any{"bad::group": `tier("image", fixed(0.08))`}},
			errText: "invalid billing group name",
		},
		{
			name:    "reserved auto group",
			pricing: model.PricingValues{billing_setting.GroupBillingExprOption: map[string]any{"auto": `tier("image", fixed(0.08))`}},
			errText: "invalid billing group name",
		},
		{
			name:    "task usage function rejected",
			pricing: model.PricingValues{billing_setting.GroupBillingExprOption: map[string]any{"percall": `tier("task", u("seconds") * 0.1)`}},
			errText: "no task plugin usage schema",
		},
		{
			name:    "syntax error rejected",
			pricing: model.PricingValues{billing_setting.GroupBillingExprOption: map[string]any{"percall": `tier("image",`}},
			errText: "expr compile error",
		},
	}
	for _, tc := range invalidCases {
		t.Run(tc.name, func(t *testing.T) {
			err := model.UpdateModelPricing([]model.ModelPricingChange{{
				ModelName:       modelName,
				ExpectedVersion: snapshot.Entries[0].Version,
				Pricing:         tc.pricing,
			}})
			require.ErrorContains(t, err, tc.errText)
		})
	}

	require.NoError(t, model.UpdateModelPricing([]model.ModelPricingChange{{
		ModelName:       modelName,
		ExpectedVersion: snapshot.Entries[0].Version,
		Pricing: model.PricingValues{
			"billing_setting.billing_mode":         billing_setting.BillingModeTieredExpr,
			"billing_setting.billing_expr":         `tier("standard", p * 5 + c * 30)`,
			billing_setting.GroupBillingExprOption: map[string]any{"percall": `tier("image", fixed(0.08)) * image_count`},
		},
	}}))

	expr, ok := billing_setting.ResolveGroupBillingExpr("percall", modelName)
	require.True(t, ok)
	assert.Equal(t, `tier("image", fixed(0.08)) * image_count`, expr)

	reloaded, err := model.GetModelPricingSnapshot([]string{modelName})
	require.NoError(t, err)
	require.Len(t, reloaded.Entries, 1)
	assert.NotEqual(t, snapshot.Entries[0].Version, reloaded.Entries[0].Version)
	savedMap, ok := reloaded.Entries[0].Configured[billing_setting.GroupBillingExprOption].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, `tier("image", fixed(0.08)) * image_count`, savedMap["percall"])

	// Verify /api/pricing group filter strips hidden groups without mutating cached map.
	cached := []model.Pricing{{
		ModelName:         modelName,
		EnableGroup:       []string{"default", "percall", "internal"},
		PriceUnconfigured: true,
		GroupBillingExprs: map[string]string{
			"percall":  `tier("image", fixed(0.08)) * image_count`,
			"internal": `tier("secret", fixed(0.01))`,
		},
	}}
	filtered := filterPricingByUsableGroups(cached, map[string]string{"percall": "Per-image"})
	require.Len(t, filtered, 1)
	assert.Equal(t, []string{"percall"}, filtered[0].EnableGroup)
	assert.Equal(t, map[string]string{"percall": `tier("image", fixed(0.08)) * image_count`}, filtered[0].GroupBillingExprs)
	assert.False(t, filtered[0].PriceUnconfigured)
	assert.Contains(t, cached[0].GroupBillingExprs, "internal")
}

func TestUnitPricesRequirePurchaseRulesEvenAtOneTimes(t *testing.T) {
	previous := config.GlobalConfig.ExportAllConfigs()
	t.Cleanup(func() { require.NoError(t, config.GlobalConfig.LoadFromDB(previous)) })
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"billing_setting.billing_mode":           `{"video":"tiered_expr","still":"tiered_expr","text":"tiered_expr"}`,
		"billing_setting.billing_expr":           `{"video":"tier(\"v\", fixed(0.2)) * video_seconds","still":"tier(\"pic\", fixed(0.1)) * image_count","text":"tier(\"base\", p * 3)"}`,
		"billing_setting.plugin_billing_expr":    `{"relay-808::movie":"tier(\"call\", u(\"calls\") * 1.2)"}`,
		"billing_setting.group_billing_expr":     `{"special::text":"tier(\"request\",fixed(1))"}`,
		"group_ratio_setting.group_ratio":        `{"default":1,"special":1}`,
		"profit_analytics_setting.channel_costs": `{"73":{"cost_ratio":1}}`,
		"profit_analytics_setting.route_costs":   `[{"channel_id":72,"model_name":"video","pricing_mode":"per_second","upstream_value":0.01},{"channel_id":0,"model_name":"still","pricing_mode":"free"}]`,
	}))
	ch := model.Channel{Id: 72, Group: "default,special", Models: "video,still,text,movie", Setting: common.GetPointer(`{"task_plugin_key":"relay-808","upstream_group_ratio":1}`)}
	confirmed := ch
	confirmed.Id = 73
	pending, err := model.PendingChannelPriceModels([]*model.Channel{&ch, &confirmed})
	require.NoError(t, err)
	assert.ElementsMatch(t, []string{"text", "movie"}, pending[ch.Id])
	assert.Empty(t, pending[confirmed.Id])
	event := model.UpstreamCostEvent{ChannelID: ch.Id, ModelName: "text", UseGroup: "default", Quota: 250000}
	_, known := model.CalculateChannelUpstreamCostCNY(&ch, event)
	assert.True(t, known, "token group still uses ratio pricing")
	event.UseGroup = "special"
	_, known = model.CalculateChannelUpstreamCostCNY(&ch, event)
	assert.False(t, known, "fixed group price is not a confirmed purchase cost")
}

func TestVideoProcurementUsesTheBilledFacts(t *testing.T) {
	previous := config.GlobalConfig.ExportAllConfigs()
	t.Cleanup(func() { require.NoError(t, config.GlobalConfig.LoadFromDB(previous)) })
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"general_setting.quota_display_type": "CNY",
		"profit_analytics_setting.route_costs": `[
			{"channel_id":72,"model_name":"erase-subtitles","pricing_mode":"per_second","video_rates":{"input":{"price":0.01764,"upload_gb":3.33252}}},
			{"channel_id":72,"model_name":"video-upscale","pricing_mode":"per_second","video_rates":{"input":{"price":0.02532,"upload_gb":3.33252}}},
			{"channel_id":72,"model_name":"video-edit","pricing_mode":"per_second","video_rates":{"input":{"price":0.17628,"upload_gb":3.33252}}},
			{"channel_id":72,"model_name":"video-extend","pricing_mode":"per_second","video_rates":{"input":{"price":0.12336,"upload_gb":3.33252}}},
			{"channel_id":72,"model_name":"movie","pricing_mode":"per_second","video_rates":{"480p":{"price":0.05},"720p":{"price":0.25,"input_second":0.125,"extra_image":0.1}}},
			{"channel_id":72,"model_name":"clip","pricing_mode":"per_request","video_rates":{"short":{"price":0.35},"long":{"price":0.45}}},
			{"channel_id":72,"model_name":"seedance-2-6","pricing_mode":"per_second","video_rates":{"720p":{"price":0.44278,"input_second":0.44278},"1080p":{"price":1.61785,"with_reference":3.2357},"4k":{"price":2.5545,"with_reference":5.109}}},
			{"channel_id":72,"model_name":"ref","pricing_mode":"per_second","video_rates":{"720p":{"price":0.44278,"reference_pending":true},"1080p":{"price":1.57,"with_reference":1.95}}},
			{"channel_id":72,"model_name":"kling-4.5-样片-受限","pricing_mode":"per_second","upstream_value":0.25376}
		]`,
	}))
	ch := model.Channel{Id: 72, Group: "default", Models: "movie,clip,ref,kling-4.5-样片-受限"}
	missing, err := model.PendingChannelPriceModels([]*model.Channel{&ch})
	require.NoError(t, err)
	assert.Equal(t, []string{"ref"}, missing[ch.Id])
	for _, tc := range []struct {
		name, other string
		want        float64
		known       bool
	}{
		{"erase-subtitles", `{"usage_facts":{"seconds":10,"upload_gb":0.1}}`, 0.509652, true},
		{"video-upscale", `{"usage_facts":{"seconds":5,"upload_gb":0.1,"mode":"cinema","fps":"60fps","resolution":"4k"}}`, 0.459852, true},
		{"video-edit", `{"usage_facts":{"seconds":10,"upload_gb":0.1,"engine":"happywan","resolution":"480p"}}`, 2.096052, true},
		{"video-edit", `{"usage_facts":{"seconds":10,"upload_gb":0.1,"engine":"seedance-2.5","resolution":"4k"}}`, 2.096052, true},
		{"video-extend", `{"usage_facts":{"seconds":4,"input_video_seconds":10,"upload_gb":0.1}}`, 2.060292, true},
		{"video-extend", `{"usage_facts":{"seconds":4,"upload_gb":0.1}}`, 0, false},
		{"video-extend", `{"usage_facts":{"seconds":4,"input_video_seconds":10}}`, 0, false},
		{"video-edit", `{"usage_facts":{"seconds":10,"upload_gb":-1}}`, 0, false},
		{"video-edit", `{"usage_facts":{"seconds":10,"upload_gb":0}}`, 0, false},
		{"video-edit", `{"task_failed":true,"usage_facts":{"seconds":10,"upload_gb":0.1}}`, 0, true},
		{"movie", `{"usage_facts":{"seconds":5,"resolution":"720P","input_video_seconds":2,"extra_reference_images":1}}`, 1.6, true},
		{"movie", `{"usage_facts":{"seconds":5,"resolution":"720p"}}`, 0, false},
		{"movie", `{"usage_facts":{"seconds":5,"resolution":"4k"}}`, 0, false},
		{"movie", `{"usage_facts":{"seconds":-2,"resolution":"480p"}}`, 0, false},
		{"movie", `{"actual_quota":10,"pre_consumed_quota":5}`, 0, true},
		{"clip", `{"usage_facts":{"calls":1,"duration_tier":"long"}}`, 0.45, true},
		{"ref", `{"usage_facts":{"seconds":4,"resolution":"1080p","has_reference_video":"video"}}`, 7.8, true},
		{"ref", `{"usage_facts":{"seconds":5,"resolution":"720p","has_reference_video":"none"}}`, 2.2139, true},
		{"ref", `{"usage_facts":{"seconds":5,"resolution":"720p","has_reference_video":"video"}}`, 0, false},
		{"ref", `{"usage_facts":{"seconds":5,"resolution":"720p"}}`, 0, false},
		{"seedance-2-6", `{"usage_facts":{"seconds":5,"resolution":"720p","has_reference_video":"none"}}`, 2.2139, true},
		{"seedance-2-6", `{"usage_facts":{"seconds":5,"resolution":"720p","has_reference_video":"video","input_video_seconds":3}}`, 3.54224, true},
		{"seedance-2-6", `{"usage_facts":{"seconds":5,"resolution":"720p","has_reference_video":"video"}}`, 0, false},
		{"seedance-2-6", `{"usage_facts":{"seconds":5,"resolution":"720p","has_reference_video":"video","input_video_seconds":0}}`, 0, false},
		{"seedance-2-6", `{"usage_facts":{"seconds":5,"resolution":"1080p","has_reference_video":"video","input_video_seconds":3}}`, 16.1785, true},
		{"seedance-2-6", `{"usage_facts":{"seconds":5,"resolution":"4k","has_reference_video":"video","input_video_seconds":3}}`, 25.545, true},
		{"kling-4.5-draft-受限", `{"usage_facts":{"seconds":5}}`, 1.2688, true},
	} {
		event := model.UpstreamCostEvent{ChannelID: ch.Id, ModelName: tc.name, UseGroup: "default", OtherJSON: tc.other}
		cost, known := model.CalculateChannelUpstreamCostCNY(&ch, event)
		assert.Equal(t, tc.known, known, tc.other)
		assert.InDelta(t, tc.want, cost, 1e-8, tc.other)
		event.IsRefund = true
		refund, _ := model.CalculateChannelUpstreamCostCNY(&ch, event)
		assert.InDelta(t, -tc.want, refund, 1e-8, tc.other)
	}
}

func TestMediaPurchaseMatchesActualUnitsAndTiers(t *testing.T) {
	before := config.GlobalConfig.ExportAllConfigs()
	t.Cleanup(func() { require.NoError(t, config.GlobalConfig.LoadFromDB(before)) })
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"general_setting.quota_display_type": "CNY",
		"profit_analytics_setting.route_costs": `[
			{"channel_id":114,"model_name":"gpt-image-2.6-flare","pricing_mode":"per_request","upstream_value":0.08},
			{"channel_id":145,"model_name":"gpt-image-2.6-flare","pricing_mode":"per_output","upstream_value":0.2},
			{"channel_id":221,"model_name":"seed-tts-3-0","pricing_mode":"per_1k_chars","upstream_value":0.115},
			{"channel_id":221,"model_name":"seed-audio-1-5","pricing_mode":"per_second","video_rates":{"audio":{"price":0.015,"with_reference":0.07}}},
			{"channel_id":224,"model_name":"moss-image-sft-1.0","pricing_mode":"per_output","image_rates":{"std":0.2,"std_enhance":0.25,"hd":0.3,"hd_enhance":0.35}},
			{"channel_id":228,"model_name":"seedream-5-5","pricing_mode":"per_output","image_rates":{"standard":0.07,"4k":0.12}},
			{"channel_id":230,"model_name":"flux-3-image","pricing_mode":"per_output","image_rates":{"1k":0.19,"2k":0.38,"4k":2}},
			{"channel_id":225,"model_name":"gemini-nano-banana-3","pricing_mode":"per_output","image_rates":{"1k":0.07,"2k":0.07,"4k":0.07,"8k":0.12005}},
			{"channel_id":226,"model_name":"gemini-nano-banana-3","pricing_mode":"per_output","image_rates":{"standard":0.07,"8k":0.12005}}
		]`,
	}))
	for _, tc := range []struct {
		id          int
		name, other string
		want        float64
		known       bool
	}{
		{114, "gpt-image-2.6-flare", `{"image_count":4}`, 0.08, true},
		{145, "gpt-image-2.6-flare", `{"image_count":4}`, 0.8, true},
		{221, "seed-tts-3-0", `{"usage_facts":{"units":3}}`, 0.345, true},
		{221, "seed-tts-3-0", `{"usage_facts":{"units":11}}`, 0, false},
		{221, "seed-tts-3-0", `{}`, 0, false},
		{221, "seed-audio-1-5", `{"usage_facts":{"seconds":10,"has_reference_video":"none"}}`, 0.15, true},
		{221, "seed-audio-1-5", `{"usage_facts":{"seconds":10,"has_reference_video":"video"}}`, 0.7, true},
		{224, "moss-image-sft-1.0", `{"admin_info":{"image_cost_tier":"hd_enhance"},"image_count":1}`, 0.35, true},
		{228, "seedream-5-5", `{"admin_info":{"image_cost_tier":"4k"},"image_count":1}`, 0.12, true},
		{228, "seedream-5-5", `{"image_count":1}`, 0, false},
		{230, "flux-3-image", `{"matched_tier":"2k"}`, 0.38, true},
		{230, "flux-3-image", `{"matched_tier":"768"}`, 0, false},
		{230, "flux-3-image", `{"matched_tier":"1k","admin_info":{"image_cost_tier":"4k"}}`, 2, true},
		{225, "gemini-nano-banana-3", `{"admin_info":{"image_cost_tier":"1k"},"image_count":1}`, 0.07, true},
		{225, "gemini-nano-banana-3", `{"admin_info":{"image_cost_tier":"2k"},"image_count":1}`, 0.07, true},
		{225, "gemini-nano-banana-3", `{"admin_info":{"image_cost_tier":"4k"},"image_count":1}`, 0.07, true},
		{225, "gemini-nano-banana-3", `{"admin_info":{"image_cost_tier":"8k"},"image_count":1}`, 0.12005, true},
		{225, "gemini-nano-banana-3", `{"matched_tier":"8k"}`, 0.12005, true},
		{225, "gemini-nano-banana-3", `{"image_count":1}`, 0, false},
		{226, "gemini-nano-banana-3", `{"admin_info":{"image_cost_tier":"1k"},"image_count":1}`, 0.07, true},
		{226, "gemini-nano-banana-3", `{"admin_info":{"image_cost_tier":"2k"},"image_count":1}`, 0.07, true},
		{226, "gemini-nano-banana-3", `{"admin_info":{"image_cost_tier":"4k"},"image_count":1}`, 0.07, true},
		{226, "gemini-nano-banana-3", `{"admin_info":{"image_cost_tier":"8k"},"image_count":1}`, 0.12005, true},
		{226, "gemini-nano-banana-3", `{"image_count":1}`, 0, false},
	} {
		ch := model.Channel{Id: tc.id, Models: tc.name, Group: "default"}
		pending, err := model.PendingChannelPriceModels([]*model.Channel{&ch})
		require.NoError(t, err)
		assert.Empty(t, pending[ch.Id])
		event := model.UpstreamCostEvent{ChannelID: tc.id, ModelName: tc.name, UseGroup: "default", OtherJSON: tc.other}
		cost, known := model.CalculateChannelUpstreamCostCNY(&ch, event)
		assert.Equal(t, tc.known, known, tc.other)
		assert.InDelta(t, tc.want, cost, 1e-8, tc.other)
		event.IsRefund = true
		refund, _ := model.CalculateChannelUpstreamCostCNY(&ch, event)
		assert.InDelta(t, -tc.want, refund, 1e-8, tc.other)
	}
}

func TestGeminiPerRequestGroupBilling(t *testing.T) {
	previous := config.GlobalConfig.ExportAllConfigs()
	t.Cleanup(func() { require.NoError(t, config.GlobalConfig.LoadFromDB(previous)) })
	const group = "Gemini「按次」"
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"general_setting.quota_display_type": "CNY",
		"group_ratio_setting.group_ratio":    `{"Gemini「按次」":1,"Gemini「特惠」":0.3}`,
		"billing_setting.billing_mode":       `{"gemini-4-neon":"tiered_expr"}`,
		"billing_setting.billing_expr":       `{"gemini-4-neon":"tier(\"base\",p * 3 + c * 15)"}`,
		"billing_setting.group_billing_expr": `{
			"Gemini「按次」::gemini-4-hydrogen":"tier(\"request\", fixed(0.008))",
			"Gemini「按次」::gemini-helium":"tier(\"request\", fixed(0.008))",
			"Gemini「按次」::gemini-4-neon":"tier(\"request\", fixed(0.04))"}`,
		"profit_analytics_setting.route_costs": `[
			{"channel_id":504,"use_group":"Gemini「按次」","model_name":"gemini-4-hydrogen","pricing_mode":"per_request","upstream_value":0.006},
			{"channel_id":504,"use_group":"Gemini「按次」","model_name":"gemini-helium","pricing_mode":"per_request","upstream_value":0.006},
			{"channel_id":504,"use_group":"Gemini「按次」","model_name":"gemini-4-neon","pricing_mode":"per_request","upstream_value":0.03}]`,
	}))
	for _, tc := range []struct {
		name     string
		quota    int
		purchase float64
	}{
		{"gemini-4-hydrogen", 4000, 0.006},
		{"gemini-helium", 4000, 0.006},
		{"gemini-4-neon", 20000, 0.03},
	} {
		for _, tokens := range []int{20, 192588} {
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			ctx.Request = httptest.NewRequest(http.MethodPost, "/v1beta/models/"+tc.name+":generateContent", nil)
			info := &relaycommon.RelayInfo{OriginModelName: tc.name, UserGroup: "default", UsingGroup: group, BillingRequestInput: &billingexpr.RequestInput{}}
			price, err := helper.ModelPriceHelper(ctx, info, tokens, &types.TokenCountMeta{})
			require.NoError(t, err)
			assert.Equal(t, tc.quota, price.QuotaToPreConsume)
			ok, settled, result := service.TryTieredSettle(info, billingexpr.TokenParams{P: float64(tokens), C: 85, Len: float64(tokens)})
			require.True(t, ok)
			require.NotNil(t, result)
			assert.Equal(t, billingexpr.BillingUnitRequest, result.BillingUnit)
			assert.Equal(t, tc.quota, settled)
			ch := &model.Channel{Id: 504, Group: group, Models: tc.name}
			event := model.UpstreamCostEvent{ChannelID: ch.Id, ModelName: tc.name, UseGroup: group, Quota: settled}
			cost, known := model.CalculateChannelUpstreamCostCNY(ch, event)
			require.True(t, known)
			assert.InDelta(t, tc.purchase, cost, 1e-8)
			event.IsRefund = true
			refund, known := model.CalculateChannelUpstreamCostCNY(ch, event)
			require.True(t, known)
			assert.InDelta(t, -tc.purchase, refund, 1e-8)
		}
	}
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	info := &relaycommon.RelayInfo{OriginModelName: "gemini-4-neon", UserGroup: "default", UsingGroup: "Gemini「特惠」", BillingRequestInput: &billingexpr.RequestInput{}}
	_, err := helper.ModelPriceHelper(ctx, info, 1000, &types.TokenCountMeta{})
	require.NoError(t, err)
	ok, settled, result := service.TryTieredSettle(info, billingexpr.TokenParams{P: 1000, C: 1000, Len: 1000})
	require.True(t, ok)
	require.NotNil(t, result)
	assert.Equal(t, billingexpr.BillingUnitToken, result.BillingUnit)
	assert.Equal(t, 2700, settled)
}

func TestGroupBillingExprRuntimeMultiModeAutoRetryAndAlias(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db := modelManagementDB(t, "sqlite", "")
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Token{}, &model.Option{}, &model.Log{}))
	previous := config.GlobalConfig.ExportAllConfigs()
	t.Cleanup(func() { require.NoError(t, config.GlobalConfig.LoadFromDB(previous)) })

	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"billing_setting.billing_mode":          `{"gpt-image-group-rt":"tiered_expr","gpt-image-group-alias":"tiered_expr"}`,
		"billing_setting.billing_expr":          `{"gpt-image-group-rt":"tier(\"standard\", p * 5 + c * 30)","gpt-image-group-alias":"tier(\"request\", fixed(0.02))"}`,
		"billing_setting.group_billing_expr":    `{"percall::gpt-image-group-rt":"tier(\"image\", fixed(0.08)) * image_count","line::gpt-image-group-rt":"tier(\"image\", fixed(0.138)) * image_count","bundle::gpt-image-group-rt":"tier(\"request\", fixed(0.138))"}`,
		"group_ratio_setting.group_ratio":       `{"default":1,"percall":1.5,"line":1,"bundle":1}`,
		"group_ratio_setting.group_group_ratio": `{"vip":{"percall":0.5}}`,
		"quota_setting.trust_quota_usd":         "0",
		"quota_setting.pre_consume_multiplier":  "1",
	}))

	// 1. Default group uses token billing; percall group uses fixed * image_count * groupRatio;
	//    VIP user in percall group multiplies by GroupGroupRatio (0.5).
	for _, tc := range []struct {
		name       string
		modelName  string
		userGroup  string
		usingGroup string
		imageN     uint
		delivered  int64
		wantPre    int
		wantSettle int
		wantUnit   billingexpr.BillingUnit
	}{
		{
			name:       "default group token billing",
			modelName:  "gpt-image-group-rt",
			userGroup:  "default",
			usingGroup: "default",
			imageN:     2,
			wantPre:    2500,  // 1000 * $5 / 1M * 500000 * 1.0
			wantSettle: 17500, // (1000*5 + 1000*30) / 1M * 500000 * 1.0
			wantUnit:   billingexpr.BillingUnitToken,
		},
		{
			name:       "percall group image billing with group ratio",
			modelName:  "gpt-image-group-rt",
			userGroup:  "default",
			usingGroup: "percall",
			imageN:     2,
			wantPre:    120000, // 0.08 * 2 * 1.5 * 500000
			wantSettle: 120000,
			wantUnit:   billingexpr.BillingUnitRequest,
		},
		{
			name:       "percall group with VIP special group ratio",
			modelName:  "gpt-image-group-rt",
			userGroup:  "vip",
			usingGroup: "percall",
			imageN:     2,
			wantPre:    40000, // 0.08 * 2 * 0.5 * 500000
			wantSettle: 40000,
			wantUnit:   billingexpr.BillingUnitRequest,
		},
		{
			name: "four independent results at 0.138 each", modelName: "gpt-image-group-rt", userGroup: "default", usingGroup: "line",
			imageN: 4, delivered: 4, wantPre: 276000, wantSettle: 276000, wantUnit: billingexpr.BillingUnitRequest,
		},
		{
			name: "two of four independent results delivered", modelName: "gpt-image-group-rt", userGroup: "default", usingGroup: "line",
			imageN: 4, delivered: 2, wantPre: 276000, wantSettle: 138000, wantUnit: billingexpr.BillingUnitRequest,
		},
		{
			name:       "four candidates in one fixed-price bundle",
			modelName:  "gpt-image-group-rt",
			userGroup:  "default",
			usingGroup: "bundle",
			imageN:     4,
			wantPre:    69000,
			wantSettle: 69000,
			wantUnit:   billingexpr.BillingUnitRequest,
		},
		{
			name:       "alias model stays independent in percall group",
			modelName:  "gpt-image-group-alias",
			userGroup:  "default",
			usingGroup: "percall",
			imageN:     1,
			wantPre:    15000, // 0.02 * 1.5 * 500000
			wantSettle: 15000,
			wantUnit:   billingexpr.BillingUnitRequest,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil)
			info := &relaycommon.RelayInfo{
				OriginModelName: tc.modelName,
				UserGroup:       tc.userGroup,
				UsingGroup:      tc.usingGroup,
				Request:         &dto.ImageRequest{Model: tc.modelName, Prompt: "cat", N: common.GetPointer(tc.imageN)},
			}
			price, err := helper.ModelPriceHelper(ctx, info, 1000, &types.TokenCountMeta{})
			require.NoError(t, err)
			assert.Equal(t, tc.wantPre, price.QuotaToPreConsume)
			require.NotNil(t, info.TieredBillingSnapshot)
			assert.Equal(t, tc.wantUnit, info.TieredBillingSnapshot.EstimatedBillingUnit)
			info.UpdateImageCount(tc.delivered)

			ok, settled, result := service.TryTieredSettle(info, billingexpr.TokenParams{P: 1000, C: 1000, Len: 1000})
			require.True(t, ok)
			require.NotNil(t, result)
			assert.Equal(t, tc.wantSettle, settled)
			assert.Equal(t, tc.wantUnit, result.BillingUnit)
		})
	}

	// 2. Auto-group retry: default (token) -> percall (fixed * image_count) -> default (token).
	user := model.User{Username: "auto-group-retry-user", Quota: 500000, Group: "default", AffCode: "agr1"}
	require.NoError(t, db.Create(&user).Error)
	token := model.Token{UserId: user.Id, Key: "auto-group-retry-token", RemainQuota: 500000}
	require.NoError(t, db.Create(&token).Error)

	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil)
	ctx.Set("auto_group", "default")
	ctx.Set("token_quota", token.RemainQuota)
	info := &relaycommon.RelayInfo{
		UserId:          user.Id,
		TokenId:         token.Id,
		TokenKey:        token.Key,
		OriginModelName: "gpt-image-group-rt",
		UserGroup:       "default",
		UsingGroup:      "default",
		Request:         &dto.ImageRequest{Model: "gpt-image-group-rt", Prompt: "cat", N: common.GetPointer(uint(2))},
	}
	info.UserSetting.BillingPreference = "wallet_only"
	info.SetEstimatePromptTokens(1000)

	initialPrice, err := helper.ModelPriceHelper(ctx, info, 1000, &types.TokenCountMeta{})
	require.NoError(t, err)
	require.Nil(t, service.PreConsumeBilling(ctx, initialPrice.QuotaToPreConsume, info))
	assert.Equal(t, 2500, info.FinalPreConsumedQuota)

	// Retry falls back to percall group: must rebuild snapshot and top up reservation to 120000.
	ctx.Set("auto_group", "percall")
	require.Nil(t, relay.PrepareBillingForSelectedGroup(ctx, info))
	assert.Equal(t, "percall", info.UsingGroup)
	assert.Equal(t, 120000, info.FinalPreConsumedQuota)
	require.NotNil(t, info.TieredBillingSnapshot)
	assert.Equal(t, billingexpr.BillingUnitRequest, info.TieredBillingSnapshot.EstimatedBillingUnit)
	require.NotNil(t, info.TieredBillingSnapshot.EstimatedImageCount)
	assert.Equal(t, 2, *info.TieredBillingSnapshot.EstimatedImageCount)

	// Retry back to default group: snapshot switches back to token billing and settles at 17500, refunding excess.
	ctx.Set("auto_group", "default")
	require.Nil(t, relay.PrepareBillingForSelectedGroup(ctx, info))
	assert.Equal(t, "default", info.UsingGroup)
	require.NotNil(t, info.TieredBillingSnapshot)
	assert.Equal(t, billingexpr.BillingUnitToken, info.TieredBillingSnapshot.EstimatedBillingUnit)
	assert.Nil(t, info.TieredBillingSnapshot.EstimatedImageCount)

	ok, settled, _ := service.TryTieredSettle(info, billingexpr.TokenParams{P: 1000, C: 1000, Len: 1000})
	require.True(t, ok)
	assert.Equal(t, 17500, settled)
	require.NoError(t, info.Billing.Settle(settled))
	require.NoError(t, db.First(&user, user.Id).Error)
	assert.Equal(t, 500000-17500, user.Quota)
}
