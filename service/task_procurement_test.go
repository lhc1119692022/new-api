package service

import (
	"crypto/sha256"
	"fmt"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/types"
	"github.com/stretchr/testify/require"
)

func setupManualVideoTask(t *testing.T) (*model.Task, *relaycommon.RelayInfo) {
	t.Helper()
	setupUpstreamBalanceServiceTest(t)
	require.NoError(t, model.DB.AutoMigrate(&model.Task{}, &model.Log{}, &model.AuditLog{}))
	prevLog, prices := model.LOG_DB, operation_setting.GetProfitAnalyticsSettingSnapshot()
	display, cached := operation_setting.GetQuotaDisplayType(), common.MemoryCacheEnabled
	model.LOG_DB, common.MemoryCacheEnabled = model.DB, false
	operation_setting.GetGeneralSetting().QuotaDisplayType = operation_setting.QuotaDisplayTypeCNY
	t.Cleanup(func() {
		model.LOG_DB, common.MemoryCacheEnabled = prevLog, cached
		operation_setting.GetGeneralSetting().QuotaDisplayType = display
		values, err := prices.ToOptionMap()
		require.NoError(t, err)
		require.NoError(t, model.UpdateOptionsBulk(values))
		model.ClearManualSpentCache()
	})
	seedUser(t, 47, 10000)
	seedChannel(t, 47)
	require.NoError(t, model.UpdateOptionsBulk(map[string]string{
		"upstream_balance_setting.sites":       `{}`,
		"upstream_balance_setting.channels":    `{"47":{"provider_override":"manual","manual_balance_cny":20}}`,
		"profit_analytics_setting.route_costs": `[{"channel_id":47,"model_name":"test-model","pricing_mode":"per_second","upstream_value":0.2}]`,
	}))
	const expr = `tier("request", fixed(1))`
	task := makeTask(47, 47, 50, 0, BillingSourceWallet, 0)
	task.Platform, task.SubmitTime = constant.TaskPlatformSuno, task.CreatedAt
	snap := &billingexpr.BillingSnapshot{
		ExprString: expr, ExprHash: billingexpr.ExprHashString(expr), ExprVersion: 1,
		GroupRatio: 1, QuotaPerUnit: 50, UsageFacts: map[string]any{"seconds": 5.0},
	}
	task.PrivateData.BillingContext.TieredSnapshot = snap
	return task, &relaycommon.RelayInfo{
		UserId: task.UserId, UsingGroup: task.Group, OriginModelName: taskModelName(task),
		ChannelMeta:           &relaycommon.ChannelMeta{ChannelId: task.ChannelId},
		TaskRelayInfo:         &relaycommon.TaskRelayInfo{Action: "GENERATE"},
		PriceData:             types.PriceData{Quota: task.Quota},
		TieredBillingSnapshot: snap,
	}
}

func checkManualVideoBalance(t *testing.T, want float64, receipts int64) {
	t.Helper()
	cfg := operation_setting.GetUpstreamBalanceSettingSnapshot()
	_, spent, err := model.ApplyManualBudgetUsage(&cfg)
	require.NoError(t, err)
	require.InDelta(t, want, spent["47"], 1e-6)
	var count int64
	require.NoError(t, model.DB.Model(&model.Option{}).Where("value LIKE ?", `%"amount":%`).Count(&count).Error)
	require.Equal(t, receipts, count)
}

func TestLegacyManualVideoReceipts(t *testing.T) {
	for _, mode := range []string{"refund", "adjust", "reset", "no-consume", "reservation", "old-reset", "price-change", "insufficient"} {
		t.Run(mode, func(t *testing.T) {
			task, _ := setupManualVideoTask(t)
			if mode == "reservation" {
				task.Platform = constant.TaskPlatformOpenAIImage
			}
			require.NoError(t, task.Insert())
			key := fmt.Sprintf("upstream-spent:%x", sha256.Sum256([]byte("channel:47")))
			amount := "3000000"
			if mode == "insufficient" {
				amount = "500000"
			}
			require.NoError(t, model.DB.Create(&model.Option{Key: key, Value: amount}).Error)
			if mode != "no-consume" {
				require.NoError(t, model.LOG_DB.Create(&model.Log{
					UserId: task.UserId, ChannelId: task.ChannelId, ModelName: taskModelName(task), Group: task.Group,
					Type: model.LogTypeConsume, Quota: task.Quota, CreatedAt: task.SubmitTime, Other: taskBillingOther(task).JSONString(),
				}).Error)
			}
			if mode == "old-reset" || mode == "price-change" {
				action := "option.upstream_balance_update"
				if mode == "price-change" {
					action = "option.profit_analytics_update"
				}
				require.NoError(t, model.LOG_DB.Create(&model.AuditLog{Action: action, Success: true, CreatedAt: task.SubmitTime + 1}).Error)
			}
			require.NoError(t, model.MigrateManualTaskReceipts())
			require.NoError(t, model.MigrateManualTaskReceipts())
			want := 3.0
			if mode == "reset" {
				require.NoError(t, model.ResetManualBudgetSpent(nil, []string{"47"}))
				require.NoError(t, model.RecordUpstreamManualCost("", 47, 0.75))
				want = 0.75
			}
			terminal := model.UpstreamCostEvent{TaskID: task.TaskID, ChannelID: 47, ModelName: taskModelName(task), IsRefund: true}
			switch mode {
			case "adjust":
				terminal.IsRefund = false
				terminal.OtherJSON = `{"actual_quota":50,"pre_consumed_quota":50,"video_seconds":8}`
				want = 3.6
			case "refund":
				want = 2
			case "insufficient":
				want = 0.5
			}
			model.RecordUpstreamManualCostForEvent(terminal)
			require.NoError(t, model.MigrateManualTaskReceipts())
			model.RecordUpstreamManualCostForEvent(terminal)
			checkManualVideoBalance(t, want, 0)
		})
	}
}

func TestPendingTaskMissingProcurementChannel(t *testing.T) {
	task, info := setupManualVideoTask(t)
	require.NoError(t, model.DB.Model(&model.Channel{}).Where("id = ?", 47).Update("id", 48).Error)
	err := InsertPendingTask(t.Context(), info, task)
	var count int64
	require.NoError(t, model.DB.Model(&model.Task{}).Count(&count).Error)
	require.Error(t, err)
	require.Zero(t, count)
	require.NoError(t, model.DB.Model(&model.Channel{}).Where("id = ?", 48).Update("id", 47).Error)
	require.NoError(t, InsertPendingTask(t.Context(), info, task))
	checkManualVideoBalance(t, 1, 1)
}

func TestManualVideoFinalUsageInProfitReport(t *testing.T) {
	task, info := setupManualVideoTask(t)
	require.NoError(t, model.DB.AutoMigrate(&model.QuotaData{}, &model.SubscriptionOrder{}, &model.SubscriptionPlan{}, &model.UserSubscription{}, &model.TopUp{}, &model.Redemption{}, &model.Checkin{}))
	require.NoError(t, task.Insert())
	log := callLogTaskConsumption(t, info, task)
	hour := log.CreatedAt - log.CreatedAt%3600
	require.NoError(t, model.DB.Create(&model.QuotaData{
		UserID: task.UserId, ChannelID: task.ChannelId, ModelName: info.OriginModelName, UseGroup: task.Group,
		CreatedAt: hour, Count: 1, Quota: task.Quota,
	}).Error)
	check := func(want float64) {
		t.Helper()
		report, err := model.GetProfitAnalytics(hour, hour+3599, model.ProfitAnalyticsOptions{})
		require.NoError(t, err)
		require.InDelta(t, want, report.Summary.UpstreamVariableCost, 1e-6)
		require.EqualValues(t, 1, countLogs(t))
		require.Equal(t, 10000, getUserQuota(t, task.UserId))
	}
	check(1)
	ch, err := model.GetChannelById(task.ChannelId, false)
	require.NoError(t, err)
	adaptor := &scriptedPollingAdaptor{parse: &relaycommon.TaskInfo{Status: model.TaskStatusSuccess, UsageFacts: map[string]any{"duration": 8.0}}}
	poll := func() model.Task {
		t.Helper()
		var pending, stored model.Task
		require.NoError(t, model.DB.First(&pending, task.ID).Error)
		require.NoError(t, updateVideoSingleTask(t.Context(), adaptor, ch, task.TaskID, map[string]*model.Task{task.TaskID: &pending}))
		require.NoError(t, model.DB.First(&stored, task.ID).Error)
		return stored
	}
	// A failed fact write must leave the row pollable and its receipt intact.
	require.NoError(t, model.DB.Exec(`CREATE TRIGGER reject_usage BEFORE UPDATE ON tasks WHEN NEW.procurement_usage IS NOT NULL BEGIN SELECT RAISE(FAIL, 'test write failure'); END`).Error)
	stored := poll()
	require.EqualValues(t, model.TaskStatusInProgress, stored.Status)
	checkManualVideoBalance(t, 1, 1)
	check(1)
	require.NoError(t, model.DB.Exec(`DROP TRIGGER reject_usage`).Error)
	stored = poll()
	require.EqualValues(t, model.TaskStatusSuccess, stored.Status)
	require.NotNil(t, stored.ProcurementUsage)
	checkManualVideoBalance(t, 1.6, 0)
	check(1.6)
	// Replaying a terminal poll is not a new CAS win, even with different usage.
	adaptor.parse.UsageFacts = map[string]any{"duration": 12.0}
	replayed := poll()
	require.Equal(t, *stored.ProcurementUsage, *replayed.ProcurementUsage)
	checkManualVideoBalance(t, 1.6, 0)
	check(1.6)
}

func TestManualVideoTerminalDuringSitePause(t *testing.T) {
	for _, success := range []bool{false, true} {
		t.Run(fmt.Sprint(success), func(t *testing.T) {
			task, info := setupManualVideoTask(t)
			require.NoError(t, task.Insert())
			callLogTaskConsumption(t, info, task)
			checkManualVideoBalance(t, 1, 1)
			ch, err := model.GetChannelById(47, false)
			require.NoError(t, err)
			cfg := operation_setting.GetUpstreamBalanceSettingSnapshot()
			cfg.Sites[ch.UpstreamSiteKey()] = operation_setting.UpstreamBalanceSiteConfig{ProviderType: "ignore"}
			saveTestUpstreamSetting(t, cfg)
			model.RecordUpstreamManualCostForEvent(model.UpstreamCostEvent{TaskID: "unsubmitted", ChannelID: 47, ModelName: taskModelName(task), OtherJSON: `{"video_seconds":2}`})
			checkManualVideoBalance(t, 1, 1)
			want := 0.0
			if success {
				task.Status = model.TaskStatusSuccess
				settleTaskBillingOnComplete(t.Context(), &mockAdaptor{}, task, &relaycommon.TaskInfo{UsageFacts: map[string]any{"seconds": 8.0}})
				want = 1.6
			} else {
				require.True(t, RefundTaskQuota(t.Context(), task, "failed"))
			}
			delete(cfg.Sites, ch.UpstreamSiteKey())
			saveTestUpstreamSetting(t, cfg)
			checkManualVideoBalance(t, want, 0)
			model.RecordUpstreamManualCostForEvent(model.UpstreamCostEvent{TaskID: task.TaskID, ChannelID: 47, IsRefund: true})
			checkManualVideoBalance(t, want, 0)
		})
	}
}
