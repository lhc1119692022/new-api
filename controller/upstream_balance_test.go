package controller

import (
	"bytes"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"sync"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupUpstreamBalanceControllerTest(t *testing.T) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	dsn := fmt.Sprintf("file:upstream_ctrl_%s?mode=memory&cache=shared", t.Name())
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Option{}, &model.Channel{}, &model.User{}, &model.AuditLog{}, &model.SystemTask{}))

	origDB := model.DB
	origLogDB := model.LOG_DB
	origRedisEnabled := common.RedisEnabled
	origOptionMap := common.OptionMap
	origSetting := operation_setting.GetUpstreamBalanceSettingSnapshot()

	model.DB = db
	model.LOG_DB = db
	common.RedisEnabled = false
	common.OptionMapRWMutex.Lock()
	common.OptionMap = map[string]string{}
	common.OptionMapRWMutex.Unlock()

	t.Cleanup(func() {
		if optionMap, mapErr := origSetting.ToOptionMap(); mapErr == nil {
			_ = model.UpdateOptionsBulk(optionMap)
		}
		model.DB = origDB
		model.LOG_DB = origLogDB
		common.RedisEnabled = origRedisEnabled
		common.OptionMapRWMutex.Lock()
		common.OptionMap = origOptionMap
		common.OptionMapRWMutex.Unlock()
	})
}

func TestUpdateUpstreamBalanceSettingsRedactsAndPreservesSecret(t *testing.T) {
	setupUpstreamBalanceControllerTest(t)

	baseURL := "https://upstream.example.com"
	ch := &model.Channel{Name: "Test Channel", Type: constant.ChannelTypeOpenAI, Status: common.ChannelStatusEnabled, BaseURL: &baseURL, Key: "sk-key", Group: "default"}
	require.NoError(t, model.DB.Create(ch).Error)

	payload1 := `{
		"enabled": true,
		"check_interval_minutes": 20,
		"alert_cooldown_minutes": 720,
		"notify_emails": "ops@example.com",
		"default_min_balance_cny": 60,
		"default_min_percent": 15,
		"sites": {
			"https://upstream.example.com": {
				"name": "My Upstream",
				"provider_type": "new_api",
				"cny_rate": 2.5,
				"access_token": "super-secret-token",
				"user_id": "12"
			}
		},
		"channels": {}
	}`

	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodPut, "/api/option/upstream_balance", bytes.NewBufferString(payload1))
	c.Request.Header.Set("Content-Type", "application/json")
	UpdateUpstreamBalanceSettings(c)
	require.Equal(t, http.StatusOK, w.Code)
	assert.NotContains(t, w.Body.String(), "super-secret-token")

	var resp struct {
		Success bool                            `json:"success"`
		Data    service.UpstreamBalanceOverview `json:"data"`
	}
	require.NoError(t, common.Unmarshal(w.Body.Bytes(), &resp))
	require.True(t, resp.Success)
	assert.True(t, resp.Data.Settings.Sites["https://upstream.example.com"].HasAccessToken)
	assert.Empty(t, resp.Data.Settings.Sites["https://upstream.example.com"].AccessToken)
	assert.Equal(t, "super-secret-token", operation_setting.GetUpstreamBalanceSettingSnapshot().Sites["https://upstream.example.com"].AccessToken)

	// Generic GET /api/option/ must NOT expose upstream balance secrets or state.
	wOpt := httptest.NewRecorder()
	cOpt, _ := gin.CreateTestContext(wOpt)
	cOpt.Request = httptest.NewRequest(http.MethodGet, "/api/option/", nil)
	GetOptions(cOpt)
	require.Equal(t, http.StatusOK, wOpt.Code)
	assert.NotContains(t, wOpt.Body.String(), "super-secret-token")
	assert.NotContains(t, wOpt.Body.String(), "upstream_balance_setting.")
}

func TestUpstreamBalanceBudgetMatrix(t *testing.T) {
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env)
			}
			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			require.NoError(t, db.AutoMigrate(&model.SystemTask{}, &model.Log{}, &model.QuotaData{}))
			if dialect.kind == "sqlite" {
				sqlDB, err := db.DB()
				require.NoError(t, err)
				sqlDB.SetMaxOpenConns(1)
			}
			prevAutoDisable, prevAutoEnable := common.AutomaticDisableChannelEnabled, common.AutomaticEnableChannelEnabled
			common.AutomaticDisableChannelEnabled, common.AutomaticEnableChannelEnabled = true, true
			t.Cleanup(func() {
				common.AutomaticDisableChannelEnabled, common.AutomaticEnableChannelEnabled = prevAutoDisable, prevAutoEnable
			})
			origDisplayType := operation_setting.GetGeneralSetting().QuotaDisplayType
			origRate := operation_setting.USDExchangeRate
			origProfit := operation_setting.GetProfitAnalyticsSettingSnapshot()
			origQuotaPerUnit := common.QuotaPerUnit
			origLogConsume := common.LogConsumeEnabled
			origMemCache := common.MemoryCacheEnabled
			t.Cleanup(func() {
				operation_setting.GetGeneralSetting().QuotaDisplayType = origDisplayType
				operation_setting.USDExchangeRate = origRate
				common.QuotaPerUnit = origQuotaPerUnit
				common.LogConsumeEnabled = origLogConsume
				common.MemoryCacheEnabled = origMemCache
				if optMap, err := origProfit.ToOptionMap(); err == nil {
					_ = model.UpdateOptionsBulk(optMap)
				}
				model.ClearManualSpentCache()
			})
			operation_setting.GetGeneralSetting().QuotaDisplayType = operation_setting.QuotaDisplayTypeCNY
			operation_setting.USDExchangeRate = 7.0
			common.QuotaPerUnit = 500_000
			common.LogConsumeEnabled = false
			common.MemoryCacheEnabled = false
			require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1.0}`))

			secondSetting := `{"upstream_group_ratio":0.5}`
			first := model.Channel{Name: "limited", Type: constant.ChannelTypeVertexAi, Status: common.ChannelStatusEnabled, Key: "fake", Group: "default", Models: "m", Setting: &secondSetting}
			second := first
			second.Name = "shared"
			second.Models = "ratio-model,req-model,out-model,sec-model,free-model,fx-model"
			pendingCh := model.Channel{Name: "pending", Type: constant.ChannelTypeVertexAi, Status: common.ChannelStatusEnabled, Key: "fake", Group: "default", Models: "m"}
			require.NoError(t, db.Create(&first).Error)
			require.NoError(t, db.Create(&second).Error)
			require.NoError(t, db.Create(&pendingCh).Error)
			require.NoError(t, first.AddAbilities(db))
			require.NoError(t, second.AddAbilities(db))
			checkStatus := func(id, status int) {
				t.Helper()
				stored, err := model.GetChannelById(id, false)
				require.NoError(t, err)
				require.Equal(t, status, stored.Status)
				var abilities []model.Ability
				require.NoError(t, db.Where("channel_id = ?", id).Find(&abilities).Error)
				require.NotEmpty(t, abilities)
				for _, ability := range abilities {
					require.Equal(t, status == common.ChannelStatusEnabled, ability.Enabled)
				}
				if status == common.ChannelStatusAutoDisabled {
					require.Contains(t, stored.GetOtherInfo()["status_reason"], "balance")
					require.NotEmpty(t, stored.GetOtherInfo()["status_time"])
				}
			}

			reqPrice, outPrice, secPrice := 0.2, 0.5, 0.25
			fxUp, fxSell := 6.0, 8.0
			profitCfg := operation_setting.ProfitAnalyticsSetting{
				RouteCosts: []operation_setting.ProfitRouteCost{
					{ChannelID: second.Id, ModelName: "req-model", ProfitChannelCostConfig: operation_setting.ProfitChannelCostConfig{PricingMode: operation_setting.ProfitPricingModeRequest, UpstreamValue: &reqPrice}},
					{ChannelID: second.Id, ModelName: "out-model", ProfitChannelCostConfig: operation_setting.ProfitChannelCostConfig{PricingMode: operation_setting.ProfitPricingModeOutput, UpstreamValue: &outPrice}},
					{ChannelID: second.Id, ModelName: "sec-model", ProfitChannelCostConfig: operation_setting.ProfitChannelCostConfig{PricingMode: operation_setting.ProfitPricingModeSecond, UpstreamValue: &secPrice}},
					{ChannelID: second.Id, ModelName: "free-model", ProfitChannelCostConfig: operation_setting.ProfitChannelCostConfig{PricingMode: operation_setting.ProfitPricingModeFree}},
					{ChannelID: second.Id, ModelName: "fx-model", ProfitChannelCostConfig: operation_setting.ProfitChannelCostConfig{PricingMode: operation_setting.ProfitPricingModeExchange, UpstreamValue: &fxUp, PlatformValue: &fxSell}},
				},
			}
			profitOptions, err := profitCfg.ToOptionMap()
			require.NoError(t, err)
			require.NoError(t, model.UpdateOptionsBulk(profitOptions))

			site := first.UpstreamSiteKey()
			capCNY, zero := 10.0, 0.0
			cfg := operation_setting.GetUpstreamBalanceSettingSnapshot()
			cfg.Sites = map[string]operation_setting.UpstreamBalanceSiteConfig{site: {ProviderType: "manual", ManualBalanceCNY: &capCNY}}
			cfg.Channels = map[string]operation_setting.UpstreamBalanceChannelConfig{strconv.Itoa(first.Id): {ProviderOverride: "manual", ManualBalanceCNY: &zero}}
			saveSetting := func(body operation_setting.UpstreamBalanceSetting) {
				raw, mErr := common.Marshal(body)
				require.NoError(t, mErr)
				w := httptest.NewRecorder()
				c, _ := gin.CreateTestContext(w)
				c.Request = httptest.NewRequest(http.MethodPut, "/api/option/upstream_balance", bytes.NewReader(raw))
				c.Request.Header.Set("Content-Type", "application/json")
				UpdateUpstreamBalanceSettings(c)
				require.Equal(t, http.StatusOK, w.Code)
			}
			saveSetting(cfg)

			// Zero-balance independent channel is blocked immediately.
			checkStatus(first.Id, common.ChannelStatusAutoDisabled)
			checkStatus(second.Id, common.ChannelStatusEnabled)
			require.ErrorIs(t, model.CheckUpstreamBudget(site, first.Id), model.ErrUpstreamBudget)
			ok, _ := model.ChannelSatisfiesFilters(&first, "m", nil)
			require.False(t, ok)

			// Pending channel skips deduction.
			w := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(w)
			model.RecordConsumeLog(ctx, 1, model.RecordConsumeLogParams{ChannelId: pendingCh.Id, ModelName: "m", Group: "default", Quota: 500_000})
			// Violation fee skips deduction.
			vfOther := model.NewLogOther()
			vfOther.SetPublic("violation_fee", true)
			model.RecordConsumeLog(ctx, 1, model.RecordConsumeLogParams{ChannelId: second.Id, ModelName: "ratio-model", Group: "default", Quota: 500_000, Other: vfOther})

			// Verify cost rules:
			// 1. ratio-model: 500k quota = ¥7 * 0.5 = ¥3.50
			model.RecordConsumeLog(ctx, 1, model.RecordConsumeLogParams{ChannelId: second.Id, ModelName: "ratio-model", Group: "default", Quota: 500_000})
			// 2. req-model: ¥0.20 (and settlement delta must not double-deduct)
			model.RecordConsumeLog(ctx, 1, model.RecordConsumeLogParams{ChannelId: second.Id, ModelName: "req-model", Group: "default", Quota: 100})
			deltaOther := model.NewLogOther()
			deltaOther.SetPublic("pre_consumed_quota", 100)
			deltaOther.SetPublic("actual_quota", 200)
			model.RecordTaskBillingLog(model.RecordTaskBillingLogParams{UserId: 1, LogType: model.LogTypeConsume, ChannelId: second.Id, ModelName: "req-model", Group: "default", Quota: 100, Other: deltaOther})
			model.RecordTaskBillingLog(model.RecordTaskBillingLogParams{UserId: 1, LogType: model.LogTypeRefund, ChannelId: second.Id, ModelName: "req-model", Group: "default", Quota: 50, Other: deltaOther})
			// 3. out-model: 3 * ¥0.50 = ¥1.50
			outOther := model.NewLogOther()
			outOther.SetPublic("image_count", 3)
			model.RecordConsumeLog(ctx, 1, model.RecordConsumeLogParams{ChannelId: second.Id, ModelName: "out-model", Group: "default", Quota: 100, Other: outOther})
			// 4. sec-model: 4 * ¥0.25 = ¥1.00
			secOther := model.NewLogOther()
			secOther.SetPublic("video_seconds", 4.0)
			model.RecordConsumeLog(ctx, 1, model.RecordConsumeLogParams{ChannelId: second.Id, ModelName: "sec-model", Group: "default", Quota: 100, Other: secOther})
			// 5. free-model: ¥0
			model.RecordConsumeLog(ctx, 1, model.RecordConsumeLogParams{ChannelId: second.Id, ModelName: "free-model", Group: "default", Quota: 500_000})
			// 6. fx-model: 200k quota = ¥2.80 * (6/8) = ¥2.10
			model.RecordConsumeLog(ctx, 1, model.RecordConsumeLogParams{ChannelId: second.Id, ModelName: "fx-model", Group: "default", Quota: 200_000})
			// 7. Full refund of 1 req-model (-¥0.20)
			model.RecordTaskBillingLog(model.RecordTaskBillingLogParams{UserId: 1, LogType: model.LogTypeRefund, ChannelId: second.Id, ModelName: "req-model", Group: "default", Quota: 100})

			// Total spent so far = 3.50 + 0.20 + 1.50 + 1.00 + 0 + 2.10 - 0.20 = 8.10 CNY; remaining = 1.90 CNY.
			overview, err := service.BuildUpstreamBalanceOverview()
			require.NoError(t, err)
			require.Len(t, overview.Sites, 1)
			require.InDelta(t, 1.9, *overview.Sites[0].Snapshot.BalanceCNY, 1e-4)
			require.NotNil(t, overview.Sites[0].Snapshot.UsedUSD)
			assert.InDelta(t, 8.1/7.0, *overview.Sites[0].Snapshot.UsedUSD, 0.01)
			require.False(t, overview.Sites[0].BudgetStopped)

			// Saving unrelated site metadata preserves the spent counter.
			cfg.Sites[site] = operation_setting.UpstreamBalanceSiteConfig{ProviderType: "manual", ManualBalanceCNY: &capCNY, Note: "unchanged balance"}
			saveSetting(cfg)
			overview, err = service.BuildUpstreamBalanceOverview()
			require.NoError(t, err)
			require.InDelta(t, 1.9, *overview.Sites[0].Snapshot.BalanceCNY, 1e-4)

			// Concurrent procurement cost deductions never lose updates.
			var workers sync.WaitGroup
			for range 10 {
				workers.Go(func() {
					require.NoError(t, model.RecordUpstreamManualCost(site, second.Id, 0.25))
				})
			}
			workers.Wait()

			// 8.10 + 2.50 = 10.60 >= 10.0 -> exhausted & routing paused.
			checkStatus(second.Id, common.ChannelStatusAutoDisabled)
			require.ErrorIs(t, model.CheckUpstreamBudget(site, second.Id), model.ErrUpstreamBudget)
			ok, _ = model.ChannelSatisfiesFilters(&second, "ratio-model", nil)
			require.False(t, ok)
			overview, err = service.BuildUpstreamBalanceOverview()
			require.NoError(t, err)
			require.True(t, overview.Sites[0].BudgetStopped)
			require.Zero(t, *overview.Sites[0].Snapshot.BalanceCNY)
			require.InDelta(t, 10.6/7.0, *overview.Sites[0].Snapshot.UsedUSD, 0.01)
			require.True(t, overview.Sites[0].Channels[1].BudgetStopped)

			// Recalibrating the manual balance resets spent and resumes routing.
			recalibrated := 12.0
			cfg.Sites[site] = operation_setting.UpstreamBalanceSiteConfig{ProviderType: "manual", ManualBalanceCNY: &recalibrated, ResetManualSpent: true}
			saveSetting(cfg)
			checkStatus(second.Id, common.ChannelStatusEnabled)
			checkStatus(first.Id, common.ChannelStatusAutoDisabled)
			require.NoError(t, model.CheckUpstreamBudget(site, second.Id))
			ok, _ = model.ChannelSatisfiesFilters(&second, "ratio-model", nil)
			require.True(t, ok)
			overview, err = service.BuildUpstreamBalanceOverview()
			require.NoError(t, err)
			require.False(t, overview.Sites[0].BudgetStopped)
			require.InDelta(t, 12.0, *overview.Sites[0].Snapshot.BalanceCNY, 1e-4)

			// A site cap is not a per-key failure. Preserve the disabled key,
			// manual decisions, unrelated outage reasons and auto-ban opt-outs.
			multi := model.Channel{Name: "shared multi", Type: second.Type, Status: common.ChannelStatusEnabled, Key: "a\nb", Group: "default", Models: "m",
				ChannelInfo: model.ChannelInfo{IsMultiKey: true, MultiKeyStatusList: map[int]int{0: common.ChannelStatusManuallyDisabled}}}
			manual, outage, optOut := multi, multi, multi
			manual.Name, manual.Status = "manual", common.ChannelStatusManuallyDisabled
			outage.Name, outage.Status = "outage", common.ChannelStatusAutoDisabled
			outage.SetOtherInfo(map[string]any{"status_reason": "credential revoked"})
			optOut.Name, optOut.AutoBan = "opt out", common.GetPointer(0)
			for _, ch := range []*model.Channel{&multi, &manual, &outage, &optOut} {
				require.NoError(t, db.Create(ch).Error)
				require.NoError(t, ch.AddAbilities(db))
			}
			require.NoError(t, model.RecordUpstreamManualCost(site, second.Id, 12))
			checkStatus(multi.Id, common.ChannelStatusAutoDisabled)
			checkStatus(manual.Id, common.ChannelStatusManuallyDisabled)
			checkStatus(optOut.Id, common.ChannelStatusEnabled)
			before, err := model.GetChannelById(multi.Id, false)
			require.NoError(t, err)
			model.ReconcileManualBalances()
			after, err := model.GetChannelById(multi.Id, false)
			require.NoError(t, err)
			require.Equal(t, before.OtherInfo, after.OtherInfo)
			require.Equal(t, multi.ChannelInfo.MultiKeyStatusList, after.ChannelInfo.MultiKeyStatusList)
			require.NoError(t, model.RecordUpstreamManualCost(site, second.Id, -1))
			checkStatus(multi.Id, common.ChannelStatusEnabled)
			checkStatus(manual.Id, common.ChannelStatusManuallyDisabled)
			storedOutage, err := model.GetChannelById(outage.Id, false)
			require.NoError(t, err)
			require.Equal(t, common.ChannelStatusAutoDisabled, storedOutage.Status)
			require.Equal(t, "credential revoked", storedOutage.GetOtherInfo()["status_reason"])
			// Only the key that actually received a billing rejection can be
			// removed. Ignore rotated, missing and already disabled credentials.
			for _, key := range []string{"", "removed", "a"} {
				changed, err := model.DisableForUpstreamBalance(multi.Id, key, true)
				require.NoError(t, err)
				require.False(t, changed)
			}
			changed, err := model.DisableForUpstreamBalance(multi.Id, "b", true)
			require.NoError(t, err)
			require.True(t, changed)
			storedMulti, err := model.GetChannelById(multi.Id, false)
			require.NoError(t, err)
			require.Equal(t, common.ChannelStatusAutoDisabled, storedMulti.Status)
			require.Equal(t, common.ChannelStatusManuallyDisabled, storedMulti.ChannelInfo.MultiKeyStatusList[0])
			require.Equal(t, model.ChannelStatusReasonUpstreamBalance, storedMulti.ChannelInfo.MultiKeyDisabledReason[1])
			changed, err = model.DisableForUpstreamBalance(second.Id, "removed", false)
			require.NoError(t, err)
			require.False(t, changed)
			changed, err = model.DisableForUpstreamBalance(second.Id, second.Key, false)
			require.NoError(t, err)
			require.True(t, changed)
			checkStatus(second.Id, common.ChannelStatusAutoDisabled)
			model.ReconcileManualBalances()
			checkStatus(second.Id, common.ChannelStatusAutoDisabled)
			// A probe based on a snapshot captured before an administrator's
			// change must not replace it when that probe finally returns.
			require.True(t, model.UpdateChannelStatus(second.Id, "", common.ChannelStatusManuallyDisabled, "manual operation"))
			require.NoError(t, model.ReconcileChannelBalance(t.Context(), &second, common.GetPointer(false)))
			checkStatus(second.Id, common.ChannelStatusManuallyDisabled)
		})
	}
}
