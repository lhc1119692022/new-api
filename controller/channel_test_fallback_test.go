package controller

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestHealthCheckFallbackAllModelsOnSingleModelFailure(t *testing.T) {
	gin.SetMode(gin.TestMode)
	require.NoError(t, i18n.Init())
	service.ResetAllChannelFailureCountsForTest()
	perfmetrics.ResetChannelProbesForTest()
	perfmetrics.ResetHotBucketsForTest()
	perfmetrics.ResetChannelTrafficForTest()
	resetChannelTestSlotsForTest()

	prevDB := model.DB
	prevLogDB := model.LOG_DB
	prevCache := common.MemoryCacheEnabled
	prevAutoDisable := common.AutomaticDisableChannelEnabled
	prevAutoEnable := common.AutomaticEnableChannelEnabled
	prevErrorLogEnabled := constant.ErrorLogEnabled
	prevExport, prevConsume := common.DataExportEnabled, common.LogConsumeEnabled
	common.DataExportEnabled, common.LogConsumeEnabled = true, true
	model.CacheQuotaDataLock.Lock()
	prevCacheData := model.CacheQuotaData
	model.CacheQuotaData = make(map[string]*model.QuotaData)
	model.CacheQuotaDataLock.Unlock()
	t.Cleanup(func() {
		common.DataExportEnabled, common.LogConsumeEnabled = prevExport, prevConsume
		model.CacheQuotaDataLock.Lock()
		model.CacheQuotaData = prevCacheData
		model.CacheQuotaDataLock.Unlock()
	})
	prevMonitor := *operation_setting.GetMonitorSetting()
	prevModelRatio := ratio_setting.ModelRatio2JSONString()

	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Log{}, &model.PerfMetric{}, &model.QuotaData{}))
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"gpt-4o-mini":0.075,"gpt-4o":1.25,"gpt-4.1":1.0}`))

	common.MemoryCacheEnabled = false
	common.AutomaticDisableChannelEnabled = true
	common.AutomaticEnableChannelEnabled = true
	constant.ErrorLogEnabled = true
	monitor := operation_setting.GetMonitorSetting()
	monitor.AutoTestChannelMinutes = 10
	monitor.RecoveryBackoffMaxMinutes = 240
	monitor.ConsecutiveFailureDisableThreshold = 3
	monitor.ChannelTestModelStrategy = operation_setting.ChannelTestModelStrategyFixed
	monitor.ChannelTestExcludeModels = ""

	t.Cleanup(func() {
		model.DB = prevDB
		model.LOG_DB = prevLogDB
		common.MemoryCacheEnabled = prevCache
		common.AutomaticDisableChannelEnabled = prevAutoDisable
		common.AutomaticEnableChannelEnabled = prevAutoEnable
		constant.ErrorLogEnabled = prevErrorLogEnabled
		*operation_setting.GetMonitorSetting() = prevMonitor
		_ = ratio_setting.UpdateModelRatioByJSONString(prevModelRatio)
		service.ResetAllChannelFailureCountsForTest()
		perfmetrics.ResetChannelProbesForTest()
		perfmetrics.ResetHotBucketsForTest()
		perfmetrics.ResetChannelTrafficForTest()
		resetChannelTestSlotsForTest()
	})

	testUser := &model.User{
		Username: "fallback-probe-root",
		Password: "x",
		Group:    "default",
		Status:   common.UserStatusEnabled,
		Role:     common.RoleRootUser,
	}
	require.NoError(t, db.Create(testUser).Error)

	var mu sync.Mutex
	probedModels := make([]string, 0)
	failStatusByModel := map[string]int{}

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rawBody, _ := io.ReadAll(r.Body)
		var payload struct {
			Model string `json:"model"`
		}
		_ = json.Unmarshal(rawBody, &payload)

		mu.Lock()
		probedModels = append(probedModels, payload.Model)
		failStatus := failStatusByModel[payload.Model]
		mu.Unlock()

		w.Header().Set("Content-Type", "application/json")
		if failStatus > 0 {
			w.WriteHeader(failStatus)
			_, _ = w.Write([]byte(`{"error":{"message":"model unavailable","type":"upstream_error"}}`))
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"id":"chatcmpl-ok","object":"chat.completion","created":1764000000,"model":"` + payload.Model + `","choices":[{"index":0,"message":{"role":"assistant","content":"hi"},"finish_reason":"stop"}],"usage":{"prompt_tokens":2,"completion_tokens":1,"total_tokens":3}}`))
	}))
	t.Cleanup(upstream.Close)

	baseURL := upstream.URL
	pinned := "gpt-4o-mini"

	t.Run("first model succeeds sends only one request", func(t *testing.T) {
		perfmetrics.ResetHotBucketsForTest()
		perfmetrics.ResetChannelTrafficForTest()
		mu.Lock()
		probedModels = nil
		failStatusByModel = map[string]int{}
		mu.Unlock()

		ch := &model.Channel{
			Type:      constant.ChannelTypeOpenAI,
			Name:      "healthy-multi",
			Status:    common.ChannelStatusEnabled,
			Models:    "gpt-4o-mini,gpt-4o,gpt-4.1,gpt-image-1",
			TestModel: &pinned,
			Group:     "default",
			Key:       "sk-test",
			BaseURL:   &baseURL,
			AutoBan:   common.GetPointer(1),
		}
		require.NoError(t, db.Create(ch).Error)

		summary := testChannelForHealthCheckWithOptions(context.Background(), ch, testUser.Id, true, false, 5000, true, nil)
		assert.Equal(t, 1, summary.Tested)
		assert.Equal(t, 1, summary.Succeeded)
		assert.Equal(t, 0, summary.Failed)
		assert.Equal(t, 0, summary.Disabled)
		assert.Equal(t, 0, summary.PartialModelFailed)

		mu.Lock()
		assert.Equal(t, []string{"gpt-4o-mini"}, probedModels)
		mu.Unlock()

		// Count only the settled upstream call, not the per-group health samples.
		model.SaveQuotaDataCache()
		billed, probes, err := model.GetAdminUsage(0, common.GetTimestamp(), testUser.Username)
		require.NoError(t, err)
		assert.Empty(t, billed)
		require.Len(t, probes, 1)
		assert.Equal(t, pinned, probes[0].ModelName)
		assert.EqualValues(t, 1, probes[0].Count)
		assert.EqualValues(t, 3, probes[0].TokenUsed)
		assert.Positive(t, probes[0].Quota)
		var exported int64
		require.NoError(t, db.Model(&model.QuotaData{}).Count(&exported).Error)
		assert.Zero(t, exported)

		// Reference sample populates connectivity/availability only, ignoring TTFT, cache, throughput, and real traffic.
		assert.Equal(t, int64(0), perfmetrics.GetChannelLastTrafficTime(ch.Id))
		groupMetrics, err := perfmetrics.QueryGroupStatus(24, []string{"default"})
		require.NoError(t, err)
		snap, ok := groupMetrics.Groups["default"]
		require.True(t, ok)
		assert.Equal(t, int64(1), snap.RequestCount)
		assert.Equal(t, int64(1), snap.SuccessCount)
		assert.Equal(t, float64(100), snap.SuccessRate)
		assert.Equal(t, int64(0), snap.AvgTtftMs)
		assert.Equal(t, float64(0), snap.AvgTps)
		assert.True(t, snap.TpsInsufficient)
		assert.Nil(t, snap.CacheHitRate)
	})

	t.Run("isolated model error stops after first healthy fallback and keeps channel enabled", func(t *testing.T) {
		perfmetrics.ResetChannelProbesForTest()
		perfmetrics.ResetHotBucketsForTest()
		mu.Lock()
		probedModels = nil
		failStatusByModel = map[string]int{
			"gpt-4o-mini": http.StatusForbidden,
		}
		mu.Unlock()

		ch := &model.Channel{
			Type:      constant.ChannelTypeOpenAI,
			Name:      "partial-failure-multi",
			Status:    common.ChannelStatusEnabled,
			Models:    "gpt-4o-mini,gpt-4o,gpt-4.1,gpt-image-1",
			TestModel: &pinned,
			Group:     "default",
			Key:       "sk-test",
			BaseURL:   &baseURL,
			AutoBan:   common.GetPointer(1),
		}
		require.NoError(t, db.Create(ch).Error)

		summary := testChannelForHealthCheckWithOptions(context.Background(), ch, testUser.Id, true, false, 5000, true, nil)
		assert.Equal(t, 1, summary.Tested)
		assert.Equal(t, 1, summary.Succeeded)
		assert.Equal(t, 0, summary.Failed)
		assert.Equal(t, 0, summary.Disabled)
		assert.Equal(t, 1, summary.PartialModelFailed)

		mu.Lock()
		assert.Equal(t, []string{"gpt-4o-mini", "gpt-4o"}, probedModels)
		mu.Unlock()

		var stored model.Channel
		require.NoError(t, db.First(&stored, ch.Id).Error)
		assert.Equal(t, common.ChannelStatusEnabled, stored.Status)

		groupProbe := perfmetrics.GetGroupProbeSummary("default")
		require.NotNil(t, groupProbe)
		assert.True(t, groupProbe.Success)

		failedModelProbe := perfmetrics.GetGroupProbeSummaryForModels("default", []string{"gpt-4o-mini"})
		require.NotNil(t, failedModelProbe)
		assert.False(t, failedModelProbe.Success)

		var errorLogs []model.Log
		require.NoError(t, db.Where("channel_id = ? AND type = ? AND model_name = ?", ch.Id, model.LogTypeError, "gpt-4o-mini").Find(&errorLogs).Error)
		require.Len(t, errorLogs, 1)
		assert.Equal(t, "Model test", errorLogs[0].TokenName)
		assert.Contains(t, errorLogs[0].Content, "1/2 models ok")

		groupMetrics, err := perfmetrics.QueryGroupStatus(24, []string{"default"})
		require.NoError(t, err)
		snap, ok := groupMetrics.Groups["default"]
		require.True(t, ok)
		assert.Equal(t, int64(2), snap.RequestCount)
		assert.Equal(t, int64(1), snap.SuccessCount)
		assert.Equal(t, int64(0), snap.AvgTtftMs)
		assert.Equal(t, float64(0), snap.AvgTps)
		assert.Nil(t, snap.CacheHitRate)
	})

	t.Run("fallback probe caps at two extra models on multi-model channel outage", func(t *testing.T) {
		service.ResetAllChannelFailureCountsForTest()
		perfmetrics.ResetHotBucketsForTest()
		require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"gpt-4o-mini":0.075,"gpt-4o":1.25,"gpt-4.1":1.0,"gpt-4.1-mini":0.4,"gpt-4.1-nano":0.1}`))
		mu.Lock()
		probedModels = nil
		failStatusByModel = map[string]int{
			"gpt-4o-mini":  http.StatusBadGateway,
			"gpt-4o":       http.StatusBadGateway,
			"gpt-4.1":      http.StatusBadGateway,
			"gpt-4.1-mini": http.StatusBadGateway,
			"gpt-4.1-nano": http.StatusBadGateway,
		}
		mu.Unlock()

		ch := &model.Channel{
			Type:      constant.ChannelTypeOpenAI,
			Name:      "capped-fallback-outage",
			Status:    common.ChannelStatusEnabled,
			Models:    "gpt-4o-mini,gpt-4o,gpt-4.1,gpt-4.1-mini,gpt-4.1-nano",
			TestModel: &pinned,
			Group:     "default",
			Key:       "sk-test",
			BaseURL:   &baseURL,
			AutoBan:   common.GetPointer(1),
		}
		require.NoError(t, db.Create(ch).Error)

		summary := testChannelForHealthCheckWithOptions(context.Background(), ch, testUser.Id, true, false, 5000, true, nil)
		assert.Equal(t, 1, summary.Failed)
		mu.Lock()
		assert.Equal(t, []string{"gpt-4o-mini", "gpt-4o", "gpt-4.1"}, probedModels)
		mu.Unlock()
	})

	t.Run("all eligible models failing counts once per cycle and disables channel at threshold", func(t *testing.T) {
		service.ResetAllChannelFailureCountsForTest()
		perfmetrics.ResetHotBucketsForTest()
		mu.Lock()
		probedModels = nil
		failStatusByModel = map[string]int{
			"gpt-4o-mini": http.StatusBadGateway,
			"gpt-4o":      http.StatusBadGateway,
		}
		mu.Unlock()

		ch := &model.Channel{
			Type:      constant.ChannelTypeOpenAI,
			Name:      "total-outage-multi",
			Status:    common.ChannelStatusEnabled,
			Models:    "gpt-4o-mini,gpt-4o,gpt-image-1",
			TestModel: &pinned,
			Group:     "default",
			Key:       "sk-test",
			BaseURL:   &baseURL,
			AutoBan:   common.GetPointer(1),
		}
		require.NoError(t, db.Create(ch).Error)

		s1 := testChannelForHealthCheckWithOptions(context.Background(), ch, testUser.Id, true, false, 5000, true, nil)
		assert.Equal(t, 1, s1.Failed)
		assert.Equal(t, 0, s1.Disabled)
		assert.Equal(t, 0, s1.PartialModelFailed)

		groupMetrics, err := perfmetrics.QueryGroupStatus(24, []string{"default"})
		require.NoError(t, err)
		snap, ok := groupMetrics.Groups["default"]
		require.True(t, ok)
		assert.Equal(t, int64(1), snap.RequestCount)
		assert.Equal(t, int64(0), snap.SuccessCount)
		assert.Equal(t, int64(0), snap.AvgTtftMs)
		assert.Equal(t, float64(0), snap.AvgTps)
		assert.Nil(t, snap.CacheHitRate)

		s2 := testChannelForHealthCheckWithOptions(context.Background(), ch, testUser.Id, true, false, 5000, true, nil)
		assert.Equal(t, 1, s2.Failed)
		assert.Equal(t, 0, s2.Disabled)

		s3 := testChannelForHealthCheckWithOptions(context.Background(), ch, testUser.Id, true, false, 5000, true, nil)
		assert.Equal(t, 1, s3.Failed)
		assert.Equal(t, 1, s3.Disabled)

		mu.Lock()
		assert.Equal(t, []string{"gpt-4o-mini", "gpt-4o", "gpt-4o-mini", "gpt-4o", "gpt-4o-mini", "gpt-4o"}, probedModels)
		mu.Unlock()

		require.Eventually(t, func() bool {
			var stored model.Channel
			if err := db.First(&stored, ch.Id).Error; err != nil {
				return false
			}
			return stored.Status == common.ChannelStatusAutoDisabled
		}, 2*time.Second, 20*time.Millisecond)
	})

	t.Run("auto-disabled channel recovers when fallback model succeeds", func(t *testing.T) {
		perfmetrics.ResetHotBucketsForTest()
		mu.Lock()
		probedModels = nil
		failStatusByModel = map[string]int{
			"gpt-4o-mini": http.StatusInternalServerError,
		}
		mu.Unlock()

		ch := &model.Channel{
			Type:      constant.ChannelTypeOpenAI,
			Name:      "recovering-partial-multi",
			Status:    common.ChannelStatusAutoDisabled,
			Models:    "gpt-4o-mini,gpt-4o,gpt-image-1",
			TestModel: &pinned,
			Group:     "default",
			Key:       "sk-test",
			BaseURL:   &baseURL,
			AutoBan:   common.GetPointer(1),
		}
		require.NoError(t, db.Create(ch).Error)
		require.NoError(t, model.RecordChannelRecoveryProbeFailure(ch.Id, 2, time.Now().Unix()-60))
		require.NoError(t, db.First(ch, ch.Id).Error)

		summary := testChannelForHealthCheckWithOptions(context.Background(), ch, testUser.Id, false, true, 5000, true, nil)
		assert.Equal(t, 1, summary.Tested)
		assert.Equal(t, 1, summary.Succeeded)
		assert.Equal(t, 1, summary.Enabled)
		assert.Equal(t, 1, summary.PartialModelFailed)

		mu.Lock()
		assert.Equal(t, []string{"gpt-4o-mini", "gpt-4o"}, probedModels)
		mu.Unlock()

		var stored model.Channel
		require.NoError(t, db.First(&stored, ch.Id).Error)
		assert.Equal(t, common.ChannelStatusEnabled, stored.Status)
		assert.Equal(t, int64(0), otherInfoInt64(stored.GetOtherInfo(), model.ChannelOtherInfoRecoveryFailCount))

		// Auto-disabled recovery probes follow the original recovery logic and do not emit reference samples into perf_metrics.
		groupMetrics, err := perfmetrics.QueryGroupStatus(24, []string{"default"})
		require.NoError(t, err)
		_, hasSnap := groupMetrics.Groups["default"]
		assert.False(t, hasSnap)
	})
}
