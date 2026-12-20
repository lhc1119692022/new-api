package controller

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestSelectChannelTestModelFixedAndRandom(t *testing.T) {
	pinned := "gpt-4o-mini"
	channel := &model.Channel{
		TestModel: &pinned,
		Models:    "gpt-4o-mini,claude-sonnet-4-5,claude-opus-4-1,sora-2,flux-pro,whisper-1,gemini-2.5-flash",
	}

	assert.Equal(t, "explicit-model", selectChannelTestModel(channel, "explicit-model", operation_setting.ChannelTestModelStrategyRandom, "explicit"))
	assert.Equal(t, "gpt-4o-mini", selectChannelTestModel(channel, "", operation_setting.ChannelTestModelStrategyFixed, ""))

	allowed := map[string]bool{
		"gpt-4o-mini":       true,
		"claude-sonnet-4-5": true,
		"gemini-2.5-flash":  true,
	}
	seen := map[string]bool{}
	for range 80 {
		chosen := selectChannelTestModel(channel, "", operation_setting.ChannelTestModelStrategyRandom, "opus")
		require.True(t, allowed[chosen], "unexpected model chosen: %s", chosen)
		seen[chosen] = true
	}
	assert.GreaterOrEqual(t, len(seen), 2, "random strategy should rotate across multiple eligible models")

	mediaOnly := &model.Channel{
		Models: "sora-2,flux-pro",
	}
	assert.Equal(t, "sora-2", selectChannelTestModel(mediaOnly, "", operation_setting.ChannelTestModelStrategyRandom, ""))
}

func TestSelectAutomaticChannelTestModelSkipsNonTextModelsAndChannels(t *testing.T) {
	imageTestModel := "gpt-image-2.6-sunburst"
	imageOnly := &model.Channel{
		Id:        64,
		TestModel: &imageTestModel,
		Models:    "gpt-image-2.6-sunburst,gpt-image-2.5-sunburst,gpt-image-2.6-flare-备用",
	}
	mixedWithImagePinned := &model.Channel{
		Id:        65,
		TestModel: &imageTestModel,
		Models:    "gpt-image-2.6-sunburst,deepseek-v4.1-flash-1017",
	}
	taggedImageOnly := &model.Channel{
		Id:     66,
		Models: "studio-render-v1",
	}
	hints := map[string]model.ModelCapabilityHint{
		"studio-render-v1": {Tags: "@mr:catalog:v1=image"},
	}

	_, ok := selectAutomaticChannelTestModel(imageOnly, operation_setting.ChannelTestModelStrategyFixed, "", hints)
	assert.False(t, ok, "image-only channel must be skipped in fixed automatic mode")
	_, ok = selectAutomaticChannelTestModel(imageOnly, operation_setting.ChannelTestModelStrategyRandom, "", hints)
	assert.False(t, ok, "image-only channel must be skipped in random automatic mode")

	chosen, ok := selectAutomaticChannelTestModel(mixedWithImagePinned, operation_setting.ChannelTestModelStrategyFixed, "", hints)
	assert.True(t, ok)
	assert.Equal(t, "deepseek-v4.1-flash-1017", chosen, "fixed automatic mode must fall over from non-text TestModel to text candidate")

	_, ok = selectAutomaticChannelTestModel(taggedImageOnly, operation_setting.ChannelTestModelStrategyFixed, "", hints)
	assert.False(t, ok, "model explicitly tagged as image capability must be skipped")

	filtered := filterChannelsWithAutomaticTestModel(
		[]*model.Channel{imageOnly, mixedWithImagePinned, taggedImageOnly},
		operation_setting.ChannelTestModelStrategyFixed,
		"",
		hints,
	)
	require.Len(t, filtered, 1)
	assert.Equal(t, 65, filtered[0].Id)
}

func TestNormalizeChannelTestEndpointPrefersNativeProtocols(t *testing.T) {
	tests := []struct {
		name        string
		channelType int
		modelName   string
		explicit    string
		want        string
		wantStream  bool
	}{
		{name: "anthropic prefers messages", channelType: constant.ChannelTypeAnthropic, modelName: "claude-sonnet-5-5", want: string(constant.EndpointTypeAnthropic), wantStream: false},
		{name: "aws prefers messages", channelType: constant.ChannelTypeAws, modelName: "claude-opus-5-5", want: string(constant.EndpointTypeAnthropic), wantStream: false},
		{name: "gemini channel prefers native gemini", channelType: constant.ChannelTypeGemini, modelName: "gemini-3.8-flash", want: string(constant.EndpointTypeGemini), wantStream: false},
		{name: "vertex channel prefers native gemini", channelType: constant.ChannelTypeVertexAi, modelName: "gemini-4-neon", want: string(constant.EndpointTypeGemini), wantStream: false},
		{name: "newapi gemini prefers native gemini", channelType: constant.ChannelTypeNewAPI, modelName: "gemini-3.8-flash", want: string(constant.EndpointTypeGemini), wantStream: false},
		{name: "sub2api gemini prefers native gemini", channelType: constant.ChannelTypeSub2API, modelName: "gemini-4-hydrogen", want: string(constant.EndpointTypeGemini), wantStream: false},
		{name: "newapi claude prefers messages", channelType: constant.ChannelTypeNewAPI, modelName: "claude-sonnet-5-5", want: string(constant.EndpointTypeAnthropic), wantStream: false},
		{name: "sub2api gpt6 prefers responses", channelType: constant.ChannelTypeSub2API, modelName: "gpt-6-astra", want: string(constant.EndpointTypeOpenAIResponse), wantStream: true},
		{name: "sub2api glm stays chat", channelType: constant.ChannelTypeSub2API, modelName: "glm-5.3", want: "", wantStream: false},
		{name: "openai gpt6 prefers responses", channelType: constant.ChannelTypeOpenAI, modelName: "gpt-6.1-terra", want: string(constant.EndpointTypeOpenAIResponse), wantStream: true},
		{name: "openai gpt5 prefers responses", channelType: constant.ChannelTypeOpenAI, modelName: "gpt-5.6-sol", want: string(constant.EndpointTypeOpenAIResponse), wantStream: true},
		{name: "openai o3 prefers responses", channelType: constant.ChannelTypeOpenAI, modelName: "o3-mini", want: string(constant.EndpointTypeOpenAIResponse), wantStream: true},
		{name: "openai grok4 prefers responses", channelType: constant.ChannelTypeOpenAI, modelName: "grok-4.7", want: string(constant.EndpointTypeOpenAIResponse), wantStream: true},
		{name: "openai gpt4 stays chat", channelType: constant.ChannelTypeOpenAI, modelName: "gpt-4o-mini", want: "", wantStream: false},
		{name: "openai gemini proxy stays chat", channelType: constant.ChannelTypeOpenAI, modelName: "gemini-3.8-flash", want: "", wantStream: false},
		{name: "openai embedding keeps auto detect", channelType: constant.ChannelTypeOpenAI, modelName: "text-embedding-3-large", want: "", wantStream: false},
		{name: "deepseek official stays chat", channelType: constant.ChannelTypeDeepSeek, modelName: "deepseek-v4.1-flash", want: "", wantStream: false},
		{name: "codex prefers responses", channelType: constant.ChannelTypeCodex, modelName: "gpt-5.1-codex", want: string(constant.EndpointTypeOpenAIResponse), wantStream: true},
		{name: "explicit endpoint overrides preference", channelType: constant.ChannelTypeAnthropic, modelName: "claude-sonnet-5-5", explicit: string(constant.EndpointTypeOpenAI), want: string(constant.EndpointTypeOpenAI), wantStream: false},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			channel := &model.Channel{Type: tt.channelType}
			assert.Equal(t, tt.want, normalizeChannelTestEndpoint(channel, tt.modelName, tt.explicit))
			if tt.explicit == "" {
				assert.Equal(t, tt.wantStream, shouldUseStreamForAutomaticChannelTest(channel, tt.modelName))
			}
		})
	}
}

func TestSampleChannelsForScheduledTest(t *testing.T) {
	channels := make([]*model.Channel, 10)
	for i := range 10 {
		channels[i] = &model.Channel{Id: i + 1}
	}

	all := sampleChannelsForScheduledTest(channels, 100)
	assert.Len(t, all, 10)

	sampled := sampleChannelsForScheduledTest(channels, 30)
	assert.Len(t, sampled, 3)
	seen := map[int]bool{}
	for _, ch := range sampled {
		assert.False(t, seen[ch.Id], "duplicate channel id %d", ch.Id)
		seen[ch.Id] = true
	}

	minimal := sampleChannelsForScheduledTest(channels[:2], 1)
	assert.Len(t, minimal, 1)
}

func TestChannelTestCooldownAndInFlightCooperation(t *testing.T) {
	now := int64(1_764_100_000)
	channels := []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled, TestTime: now - 120},      // recently tested in Channel Management -> skip
		{Id: 2, Status: common.ChannelStatusEnabled, TestTime: now - 2000},     // stale -> include
		{Id: 3, Status: common.ChannelStatusAutoDisabled, TestTime: now - 120}, // awaiting recovery -> include
	}

	filtered := filterChannelsByScheduledCooldown(channels, operation_setting.ChannelTestModeScheduledAll, 30, now)
	require.Len(t, filtered, 2)
	assert.Equal(t, 2, filtered[0].Id)
	assert.Equal(t, 3, filtered[1].Id)

	passive := filterChannelsByScheduledCooldown(channels, operation_setting.ChannelTestModePassiveRecovery, 30, now)
	assert.Len(t, passive, 3)

	resetChannelTestSlotsForTest()
	t.Cleanup(resetChannelTestSlotsForTest)

	require.Equal(t, channelTestRejectNone, tryAcquireChannelModelTestSlot(9999, "gpt-image-2.5-sunburst"))
	assert.Equal(t, channelTestRejectModelBusy, tryAcquireChannelModelTestSlot(9999, " GPT-IMAGE-2.5-SUNBURST "))
	assert.False(t, tryAcquireChannelHealthCheckSlot(9999, "gpt-image-2"))
	releaseChannelModelTestSlot(9999, "gpt-image-2.5-sunburst")

	require.True(t, tryAcquireChannelHealthCheckSlot(9999, "gpt-image-2"))
	assert.False(t, tryAcquireChannelHealthCheckSlot(9999, "gpt-image-2.6-flare"))
	assert.Equal(t, channelTestRejectModelBusy, tryAcquireChannelModelTestSlot(9999, "gpt-image-2"))
	assert.Equal(t, channelTestRejectNone, tryAcquireChannelModelTestSlot(9999, "gpt-image-2.6-flare"))
	releaseChannelModelTestSlot(9999, "gpt-image-2.6-flare")
	releaseChannelHealthCheckSlot(9999, "gpt-image-2")
}

func TestChannelModelTestSlotsAllowBatchModelsAndEnforceLimits(t *testing.T) {
	resetChannelTestSlotsForTest()
	t.Cleanup(resetChannelTestSlotsForTest)

	batchModels := []string{
		"gpt-image-2.6-sunburst",
		"gpt-image-2.5-sunburst",
		"gpt-image-2.6-flare",
		"gpt-image-2.5-flare",
		"gpt-image-2",
	}
	for _, modelName := range batchModels {
		require.Equal(t, channelTestRejectNone, tryAcquireChannelModelTestSlot(1001, modelName))
	}

	assert.Equal(t, channelTestRejectModelBusy, tryAcquireChannelModelTestSlot(1001, "gpt-image-2"))
	assert.Equal(t, channelTestRejectTooManyConcurrent, tryAcquireChannelModelTestSlot(1001, "gpt-image-extra"))
	assert.False(t, tryAcquireChannelHealthCheckSlot(1001, "gpt-image-health"))

	for _, modelName := range batchModels {
		releaseChannelModelTestSlot(1001, modelName)
	}

	for slotIdx := range maxConcurrentManualTestsGlobal {
		channelID := 2000 + slotIdx/maxConcurrentManualTestsPerChannel
		modelName := fmt.Sprintf("model-%d", slotIdx)
		require.Equal(t, channelTestRejectNone, tryAcquireChannelModelTestSlot(channelID, modelName))
	}
	assert.Equal(t, channelTestRejectTooManyConcurrent, tryAcquireChannelModelTestSlot(99999, "overflow-model"))

	resetChannelTestSlotsForTest()

	var workers sync.WaitGroup
	for workerIdx := range 16 {
		workers.Add(1)
		go func(id int) {
			defer workers.Done()
			modelName := fmt.Sprintf("concurrent-model-%d", id%4)
			for range 25 {
				if tryAcquireChannelModelTestSlot(3001, modelName) == channelTestRejectNone {
					releaseChannelModelTestSlot(3001, modelName)
				}
				if tryAcquireChannelHealthCheckSlot(3001, "health-model") {
					releaseChannelHealthCheckSlot(3001, "health-model")
				}
			}
		}(workerIdx)
	}
	workers.Wait()

	assert.True(t, tryAcquireChannelHealthCheckSlot(3001, "health-model"))
	releaseChannelHealthCheckSlot(3001, "health-model")
}

func TestTestChannelRejectsDuplicateModelAndPerChannelOverflow(t *testing.T) {
	gin.SetMode(gin.TestMode)
	resetChannelTestSlotsForTest()
	t.Cleanup(resetChannelTestSlotsForTest)

	prevDB := model.DB
	prevCache := common.MemoryCacheEnabled
	db, err := gorm.Open(sqlite.Open("file:test_channel_slot_http?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.User{}))
	model.DB = db
	common.MemoryCacheEnabled = false
	t.Cleanup(func() {
		model.DB = prevDB
		common.MemoryCacheEnabled = prevCache
		if sqlDB, err := db.DB(); err == nil {
			_ = sqlDB.Close()
		}
	})

	channel := &model.Channel{
		Id:     401,
		Type:   constant.ChannelTypeOpenAI,
		Key:    "sk-test",
		Status: common.ChannelStatusEnabled,
		Name:   "OpenAI Image",
		Models: "gpt-image-2.6-sunburst,gpt-image-2.5-sunburst,gpt-image-2.6-flare,gpt-image-2.5-flare,gpt-image-2,gpt-image-extra",
		Group:  "default",
	}
	require.NoError(t, db.Create(channel).Error)

	require.Equal(t, channelTestRejectNone, tryAcquireChannelModelTestSlot(401, "gpt-image-2"))

	duplicateRecorder := httptest.NewRecorder()
	duplicateCtx, _ := gin.CreateTestContext(duplicateRecorder)
	duplicateCtx.Set("id", 1)
	duplicateCtx.Params = gin.Params{{Key: "id", Value: "401"}}
	duplicateCtx.Request = httptest.NewRequest(http.MethodGet, "/api/channel/test/401?model=gpt-image-2", nil)
	TestChannel(duplicateCtx)
	assert.Equal(t, http.StatusConflict, duplicateRecorder.Code)
	assert.Contains(t, duplicateRecorder.Body.String(), "Channel model is currently being tested")

	for _, modelName := range []string{"gpt-image-2.6-sunburst", "gpt-image-2.5-sunburst", "gpt-image-2.6-flare", "gpt-image-2.5-flare"} {
		require.Equal(t, channelTestRejectNone, tryAcquireChannelModelTestSlot(401, modelName))
	}

	overflowRecorder := httptest.NewRecorder()
	overflowCtx, _ := gin.CreateTestContext(overflowRecorder)
	overflowCtx.Set("id", 1)
	overflowCtx.Params = gin.Params{{Key: "id", Value: "401"}}
	overflowCtx.Request = httptest.NewRequest(http.MethodGet, "/api/channel/test/401?model=gpt-image-extra", nil)
	TestChannel(overflowCtx)
	assert.Equal(t, http.StatusTooManyRequests, overflowRecorder.Code)
	assert.Contains(t, overflowRecorder.Body.String(), "Too many concurrent channel tests, please try again later")
}

func setupChannelStatusTestDB(t *testing.T) {
	t.Helper()
	prevDB := model.DB
	db, err := gorm.Open(sqlite.Open("file::memory:?cache=shared"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.PerfMetric{}, &model.Ability{}))
	model.DB = db
	t.Cleanup(func() {
		model.DB = prevDB
		perfmetrics.ResetChannelProbesForTest()
	})
}

func TestGetPerfMetricsGroupsAndUptimeHealth(t *testing.T) {
	gin.SetMode(gin.TestMode)
	setupChannelStatusTestDB(t)
	perfmetrics.ResetChannelProbesForTest()

	prevGroupRatio := ratio_setting.GetGroupRatioCopy()
	prevUserUsable := setting.GetUserUsableGroupsCopy()
	t.Cleanup(func() {
		if raw, err := common.Marshal(prevGroupRatio); err == nil {
			_ = ratio_setting.UpdateGroupRatioByJSONString(string(raw))
		}
		if raw, err := common.Marshal(prevUserUsable); err == nil {
			_ = setting.UpdateUserUsableGroupsByJSONString(string(raw))
		}
	})

	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1.0,"vip":1.5,"media":1.0}`))
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"默认分组","vip":"高速专线","media":"多模态生图视频"}`))

	nowTs := time.Now().Unix()
	bucketTs := nowTs - (nowTs % 3600)
	require.NoError(t, model.DB.Create(&model.Ability{Group: "default", Model: "gpt-4o-mini", ChannelId: 1, Enabled: true}).Error)
	require.NoError(t, model.DB.Create(&model.Ability{Group: "default", Model: "claude-sonnet-4-5", ChannelId: 1, Enabled: true}).Error)
	require.NoError(t, model.DB.Create(&model.Ability{Group: "vip", Model: "claude-opus-4-1", ChannelId: 2, Enabled: true}).Error)
	require.NoError(t, model.DB.Create(&model.Ability{Group: "media", Model: "gpt-image-1", ChannelId: 3, Enabled: true}).Error)
	require.NoError(t, model.DB.Create(&model.Ability{Group: "media", Model: "sora-2", ChannelId: 3, Enabled: true}).Error)

	require.NoError(t, model.UpsertPerfMetric(&model.PerfMetric{
		ModelName:      "claude-sonnet-4-5",
		Group:          "default",
		BucketTs:       bucketTs,
		RequestCount:   20,
		SuccessCount:   20,
		TotalLatencyMs: 24000,
		TtftSumMs:      9000,
		TtftCount:      20,
		OutputTokens:   12000,
		GenerationMs:   200000,
		PromptTokens:   40000,
		CachedTokens:   16000,
	}))
	require.NoError(t, model.UpsertPerfMetric(&model.PerfMetric{
		ModelName:      "claude-opus-4-1",
		Group:          "vip",
		BucketTs:       bucketTs,
		RequestCount:   10,
		SuccessCount:   7,
		TotalLatencyMs: 25000,
		TtftSumMs:      8000,
		TtftCount:      10,
	}))
	require.NoError(t, model.UpsertPerfMetric(&model.PerfMetric{
		ModelName:      "sora-2",
		Group:          "media",
		BucketTs:       bucketTs,
		RequestCount:   12,
		SuccessCount:   12,
		TotalLatencyMs: 216000,
	}))

	perfmetrics.RecordChannelProbe([]string{"default"}, perfmetrics.ProbeSample{
		Timestamp: nowTs,
		Model:     "gpt-4o-mini",
		Success:   true,
		LatencyMs: 320,
	})

	// 1. Group status API
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/perf-metrics/groups?hours=24", nil)
	GetPerfMetricsGroups(ctx)
	require.Equal(t, http.StatusOK, recorder.Code)

	var groupsPayload struct {
		Success bool                       `json:"success"`
		Data    groupChannelStatusResponse `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &groupsPayload))
	require.True(t, groupsPayload.Success)
	require.Len(t, groupsPayload.Data.Groups, 3)
	assert.Equal(t, "default", groupsPayload.Data.Groups[0].Group)
	assert.Equal(t, "operational", groupsPayload.Data.Groups[0].Status)
	assert.Equal(t, []string{perfmetrics.ModelKindText}, groupsPayload.Data.Groups[0].Capabilities)
	assert.Equal(t, []string{"Anthropic", "OpenAI"}, groupsPayload.Data.Groups[0].Vendors)
	assert.Equal(t, perfmetrics.MetricFocusCacheRate, groupsPayload.Data.Groups[0].MetricFocus)
	assert.False(t, groupsPayload.Data.Groups[0].MediaOnly)
	require.NotNil(t, groupsPayload.Data.Groups[0].CacheHitRate)
	assert.InDelta(t, 40.0, *groupsPayload.Data.Groups[0].CacheHitRate, 0.01)
	assert.Equal(t, 2, groupsPayload.Data.Groups[0].EnabledModels)
	assert.Equal(t, float64(100), groupsPayload.Data.Groups[0].SuccessRate)
	require.NotNil(t, groupsPayload.Data.Groups[0].RecentProbe)
	assert.Equal(t, "gpt-4o-mini", groupsPayload.Data.Groups[0].RecentProbe.TestedModel)
	assert.Equal(t, "media", groupsPayload.Data.Groups[1].Group)
	assert.Equal(t, []string{perfmetrics.ModelKindImage, perfmetrics.ModelKindVideo}, groupsPayload.Data.Groups[1].Capabilities)
	assert.True(t, groupsPayload.Data.Groups[1].MediaOnly)
	assert.Equal(t, perfmetrics.MetricFocusDuration, groupsPayload.Data.Groups[1].MetricFocus)
	assert.Equal(t, int64(18000), groupsPayload.Data.Groups[1].AvgLatencyMs)
	assert.Equal(t, "vip", groupsPayload.Data.Groups[2].Group)
	assert.Equal(t, "degraded", groupsPayload.Data.Groups[2].Status)
	assert.False(t, groupsPayload.Data.Groups[2].MediaOnly)
	assert.Equal(t, perfmetrics.MetricFocusCacheRate, groupsPayload.Data.Groups[2].MetricFocus)
	assert.Nil(t, groupsPayload.Data.Groups[2].CacheHitRate)
	assert.Equal(t, []string{"Anthropic"}, groupsPayload.Data.Groups[2].Vendors)
	require.Len(t, groupsPayload.Data.Groups[2].TopModels, 1)
	assert.Equal(t, perfmetrics.MetricFocusCacheRate, groupsPayload.Data.Groups[2].TopModels[0].MetricFocus)
	assert.Equal(t, float64(70), groupsPayload.Data.Groups[2].SuccessRate)
	assert.Equal(t, []groupChannelStatusVendor{
		{Name: "Anthropic", Icon: "Claude.Color"},
		{Name: "OpenAI", Icon: "OpenAI"},
	}, groupsPayload.Data.Vendors)

	require.Len(t, groupsPayload.Data.Groups[0].TopModels, 1)
	assert.Empty(t, groupsPayload.Data.Groups[0].TopModels[0].Series)
	withModels := httptest.NewRecorder()
	modelsCtx, _ := gin.CreateTestContext(withModels)
	modelsCtx.Request = httptest.NewRequest(http.MethodGet, "/api/perf-metrics/groups?hours=24&include_models=true", nil)
	GetPerfMetricsGroups(modelsCtx)
	require.Equal(t, http.StatusOK, withModels.Code)
	require.NoError(t, common.Unmarshal(withModels.Body.Bytes(), &groupsPayload))
	require.Equal(t, int64(3600), groupsPayload.Data.ModelBucketSeconds)
	models := groupsPayload.Data.Groups[0].TopModels
	require.Len(t, models, 2)
	assert.Equal(t, "operational", models[0].Status)
	require.Len(t, models[0].Series, 1)
	assert.Equal(t, int64(20), models[0].Series[0].SuccessCount)
	assert.Equal(t, "gpt-4o-mini", models[1].ModelName)
	assert.Equal(t, "idle", models[1].Status)
	assert.Empty(t, models[1].Series)

	// 2. Zero-token Uptime Health API: healthy group returns 200
	healthyRec := httptest.NewRecorder()
	healthyCtx, _ := gin.CreateTestContext(healthyRec)
	healthyCtx.Request = httptest.NewRequest(http.MethodGet, "/api/uptime/health?group=default&hours=1&min_success_rate=95&min_requests=5", nil)
	GetUptimeHealth(healthyCtx)
	assert.Equal(t, http.StatusOK, healthyRec.Code)

	// 3. Degraded group below threshold returns 503
	degradedRec := httptest.NewRecorder()
	degradedCtx, _ := gin.CreateTestContext(degradedRec)
	degradedCtx.Request = httptest.NewRequest(http.MethodGet, "/api/uptime/health?group=vip&hours=1&min_success_rate=85&min_requests=5", nil)
	GetUptimeHealth(degradedCtx)
	assert.Equal(t, http.StatusServiceUnavailable, degradedRec.Code)

	// 4. Group with no active channels returns 503
	emptyRec := httptest.NewRecorder()
	emptyCtx, _ := gin.CreateTestContext(emptyRec)
	emptyCtx.Request = httptest.NewRequest(http.MethodGet, "/api/uptime/health?group=nonexistent", nil)
	GetUptimeHealth(emptyCtx)
	assert.Equal(t, http.StatusServiceUnavailable, emptyRec.Code)
}

func TestFilterChannelsByIdleTraffic(t *testing.T) {
	perfmetrics.ResetChannelTrafficForTest()
	t.Cleanup(perfmetrics.ResetChannelTrafficForTest)

	now := int64(1764000000)
	perfmetrics.RecordChannelTraffic(101, now-10*60) // active 10m ago -> skip when idle=30m
	perfmetrics.RecordChannelTraffic(102, now-35*60) // idle 35m -> must probe
	perfmetrics.RecordChannelTraffic(104, now-2*60)  // auto-disabled -> never skip recovery probe

	channels := []*model.Channel{
		{Id: 101, Status: common.ChannelStatusEnabled},
		{Id: 102, Status: common.ChannelStatusEnabled},
		{Id: 103, Status: common.ChannelStatusEnabled}, // never had traffic -> must probe
		{Id: 104, Status: common.ChannelStatusAutoDisabled},
	}

	filtered := filterChannelsByIdleTraffic(channels, operation_setting.ChannelTestModeScheduledAll, 30, now)
	ids := make([]int, 0, len(filtered))
	for _, ch := range filtered {
		ids = append(ids, ch.Id)
	}
	assert.Equal(t, []int{102, 103, 104}, ids)

	// idleMinutes = 0 disables idle skipping
	allKept := filterChannelsByIdleTraffic(channels, operation_setting.ChannelTestModeScheduledAll, 0, now)
	assert.Len(t, allKept, 4)
}

func TestSelectChannelsForAutomaticTestWithPassiveFallback(t *testing.T) {
	perfmetrics.ResetChannelTrafficForTest()
	t.Cleanup(perfmetrics.ResetChannelTrafficForTest)

	now := int64(1795960000)
	perfmetrics.RecordChannelTraffic(201, now-30*60)  // active 30m ago -> skip when fallback=120m
	perfmetrics.RecordChannelTraffic(203, now-180*60) // idle 3h ago -> must probe

	channels := []*model.Channel{
		{Id: 201, Status: common.ChannelStatusEnabled, TestTime: now - 5*3600},
		{Id: 202, Status: common.ChannelStatusEnabled, TestTime: now - 45*60},  // tested 45m ago -> skip
		{Id: 203, Status: common.ChannelStatusEnabled, TestTime: now - 5*3600}, // idle 3h & tested 5h ago -> fallback probe
		{Id: 204, Status: common.ChannelStatusEnabled, TestTime: 0},            // never tested & no traffic -> fallback probe
		{Id: 205, Status: common.ChannelStatusAutoDisabled, TestTime: now - 10*60},
		{Id: 206, Status: common.ChannelStatusManuallyDisabled, TestTime: 0},
		{Id: 207, Status: common.ChannelStatusEnabled, CreatedTime: now - 30*60, TestTime: 0}, // created 30m ago -> wait full 60m before first probe
		{Id: 208, Status: common.ChannelStatusEnabled, CreatedTime: now - 65*60, TestTime: 0}, // created 65m ago -> due for first probe
	}

	selected := selectChannelsForAutomaticTestWithPassiveFallback(channels, operation_setting.ChannelTestModePassiveRecovery, 60, now)
	ids := make([]int, 0, len(selected))
	for _, ch := range selected {
		ids = append(ids, ch.Id)
	}
	assert.Equal(t, []int{203, 204, 205, 208}, ids)

	// passiveFallbackMinutes = 0 preserves pure passive recovery (auto-disabled only)
	purePassive := selectChannelsForAutomaticTestWithPassiveFallback(channels, operation_setting.ChannelTestModePassiveRecovery, 0, now)
	pureIDs := make([]int, 0, len(purePassive))
	for _, ch := range purePassive {
		pureIDs = append(pureIDs, ch.Id)
	}
	assert.Equal(t, []int{205}, pureIDs)
}

func TestGetPerfMetricsGroupsFiltersOfflineModelsAndUsesRecentTrend(t *testing.T) {
	gin.SetMode(gin.TestMode)
	setupChannelStatusTestDB(t)
	perfmetrics.ResetChannelProbesForTest()

	prevGroupRatio := ratio_setting.GetGroupRatioCopy()
	prevUserUsable := setting.GetUserUsableGroupsCopy()
	t.Cleanup(func() {
		if raw, err := common.Marshal(prevGroupRatio); err == nil {
			_ = ratio_setting.UpdateGroupRatioByJSONString(string(raw))
		}
		if raw, err := common.Marshal(prevUserUsable); err == nil {
			_ = setting.UpdateUserUsableGroupsByJSONString(string(raw))
		}
	})

	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"promo":0.03,"aws":0.55}`))
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"promo":"限时特惠","aws":"Claude AWS"}`))

	nowTs := time.Now().Unix()
	curBucket := nowTs - (nowTs % 3600)
	oldBucket := curBucket - 4*3600

	require.NoError(t, model.DB.AutoMigrate(&model.Model{}))
	t.Cleanup(func() {
		_ = model.DB.Where("1 = 1").Delete(&model.Model{}).Error
	})

	// Group "promo": only 2 deepseek models remain enabled; 2 removed gpt models still have stale failing metrics and probe history.
	// A third model is still on an enabled channel but hidden (status=0) in Model Management and must also be excluded.
	require.NoError(t, model.DB.Create(&model.Ability{Group: "promo", Model: "deepseek-v4.1-flash", ChannelId: 10, Enabled: true}).Error)
	require.NoError(t, model.DB.Create(&model.Ability{Group: "promo", Model: "deepseek-v4.1-flash-1017", ChannelId: 10, Enabled: true}).Error)
	require.NoError(t, model.DB.Create(&model.Ability{Group: "promo", Model: "hidden-beta-model", ChannelId: 10, Enabled: true}).Error)
	hiddenMeta := model.Model{ModelName: "hidden-beta-model", Status: 1}
	require.NoError(t, model.DB.Create(&hiddenMeta).Error)
	require.NoError(t, model.DB.Model(&hiddenMeta).Update("status", 0).Error)
	require.NoError(t, model.UpsertPerfMetric(&model.PerfMetric{
		ModelName:      "deepseek-v4.1-flash",
		Group:          "promo",
		BucketTs:       curBucket,
		RequestCount:   18,
		SuccessCount:   18,
		TotalLatencyMs: 30000,
		TtftSumMs:      18000,
		TtftCount:      18,
	}))
	require.NoError(t, model.UpsertPerfMetric(&model.PerfMetric{
		ModelName:      "deepseek-v4.1-flash-1017",
		Group:          "promo",
		BucketTs:       curBucket,
		RequestCount:   20,
		SuccessCount:   19,
		TotalLatencyMs: 46000,
		TtftSumMs:      26000,
		TtftCount:      20,
	}))
	require.NoError(t, model.UpsertPerfMetric(&model.PerfMetric{
		ModelName:      "hidden-beta-model",
		Group:          "promo",
		BucketTs:       curBucket,
		RequestCount:   12,
		SuccessCount:   0,
		TotalLatencyMs: 240000,
	}))
	require.NoError(t, model.UpsertPerfMetric(&model.PerfMetric{
		ModelName:      "gpt-6-sol",
		Group:          "promo",
		BucketTs:       curBucket,
		RequestCount:   26,
		SuccessCount:   4,
		TotalLatencyMs: 520000,
	}))
	require.NoError(t, model.UpsertPerfMetric(&model.PerfMetric{
		ModelName:      "gpt-6-astra",
		Group:          "promo",
		BucketTs:       oldBucket,
		RequestCount:   26,
		SuccessCount:   4,
		TotalLatencyMs: 520000,
	}))
	perfmetrics.RecordChannelProbe([]string{"promo"}, perfmetrics.ProbeSample{
		Timestamp: nowTs - 120,
		Model:     "gpt-6-sol",
		Success:   false,
		LatencyMs: 9000,
	})
	perfmetrics.RecordChannelProbe([]string{"promo"}, perfmetrics.ProbeSample{
		Timestamp: nowTs - 30,
		Model:     "deepseek-v4.1-flash",
		Success:   true,
		LatencyMs: 420,
	})

	// Group "aws": degraded earlier in the 24h window (60%), but recent buckets are 100% healthy.
	require.NoError(t, model.DB.Create(&model.Ability{Group: "aws", Model: "claude-sonnet-5-5", ChannelId: 11, Enabled: true}).Error)
	require.NoError(t, model.UpsertPerfMetric(&model.PerfMetric{
		ModelName:      "claude-sonnet-5-5",
		Group:          "aws",
		BucketTs:       oldBucket,
		RequestCount:   60,
		SuccessCount:   38,
		TotalLatencyMs: 300000,
	}))
	require.NoError(t, model.UpsertPerfMetric(&model.PerfMetric{
		ModelName:      "claude-sonnet-5-5",
		Group:          "aws",
		BucketTs:       curBucket,
		RequestCount:   20,
		SuccessCount:   20,
		TotalLatencyMs: 80000,
	}))

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/perf-metrics/groups?hours=24&include_models=true", nil)
	GetPerfMetricsGroups(ctx)
	require.Equal(t, http.StatusOK, recorder.Code)

	var groupsPayload struct {
		Success bool                       `json:"success"`
		Data    groupChannelStatusResponse `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &groupsPayload))
	require.True(t, groupsPayload.Success)

	byGroup := make(map[string]groupChannelStatusItem, len(groupsPayload.Data.Groups))
	for _, item := range groupsPayload.Data.Groups {
		byGroup[item.Group] = item
	}

	promo, ok := byGroup["promo"]
	require.True(t, ok)
	assert.Equal(t, "operational", promo.Status)
	assert.Equal(t, 2, promo.EnabledModels)
	assert.Equal(t, int64(38), promo.RequestCount)
	require.Len(t, promo.TopModels, 2)
	assert.Equal(t, "deepseek-v4.1-flash-1017", promo.TopModels[0].ModelName)
	assert.Equal(t, "deepseek-v4.1-flash", promo.TopModels[1].ModelName)
	require.Len(t, promo.TopModels[0].Series, 1)
	assert.Equal(t, int64(19), promo.TopModels[0].Series[0].SuccessCount)
	assert.InDelta(t, 97.37, promo.SuccessRate, 0.01)
	require.NotNil(t, promo.RecentProbe)
	assert.Equal(t, []string{"deepseek-v4.1-flash"}, promo.RecentProbe.RecentModels)
	assert.Equal(t, float64(100), promo.RecentProbe.RecentSuccessRate)

	aws, ok := byGroup["aws"]
	require.True(t, ok)
	assert.Equal(t, "operational", aws.Status)
	assert.InDelta(t, 72.5, aws.SuccessRate, 0.01)
	require.Len(t, aws.TopModels, 1)
	assert.Equal(t, "operational", aws.TopModels[0].Status)
	assert.Len(t, aws.TopModels[0].Series, 2)

	// Uptime health for promo must ignore removed gpt-6-sol failures and return 200.
	healthRec := httptest.NewRecorder()
	healthCtx, _ := gin.CreateTestContext(healthRec)
	healthCtx.Request = httptest.NewRequest(http.MethodGet, "/api/uptime/health?group=promo&hours=24&min_success_rate=95&min_requests=5", nil)
	GetUptimeHealth(healthCtx)
	assert.Equal(t, http.StatusOK, healthRec.Code)
}

func TestGetPerfMetricsGroupsKeepsAudioAlongsideOtherCapabilities(t *testing.T) {
	setupChannelStatusTestDB(t)
	require.NoError(t, model.DB.AutoMigrate(&model.Model{}))
	previousGroups, _ := common.Marshal(setting.GetUserUsableGroupsCopy())
	previousRatios, _ := common.Marshal(ratio_setting.GetGroupRatioCopy())
	t.Cleanup(func() {
		_ = setting.UpdateUserUsableGroupsByJSONString(string(previousGroups))
		_ = ratio_setting.UpdateGroupRatioByJSONString(string(previousRatios))
	})
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"studio":"Studio"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"studio":1}`))
	require.NoError(t, model.DB.Create(&model.Ability{Group: "studio", Model: "mixed-voice", ChannelId: 121, Enabled: true}).Error)
	require.NoError(t, model.DB.Create(&model.Model{ModelName: "mixed-voice", Tags: "@mr:catalog:v1=video+audio", Status: 1}).Error)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/perf-metrics/groups?include_models=true", nil)
	GetPerfMetricsGroups(ctx)
	require.Equal(t, http.StatusOK, recorder.Code)
	var payload struct {
		Data groupChannelStatusResponse `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
	require.Len(t, payload.Data.Groups, 1)
	group := payload.Data.Groups[0]
	require.Len(t, group.TopModels, 1)
	require.Equal(t, []string{"video", "audio"}, group.TopModels[0].Capabilities)
	assert.Equal(t, "video", group.TopModels[0].ModelKind)
	assert.Equal(t, "idle", group.TopModels[0].Status)

	// The same model in the same bucket must still have distinct channel histories.
	require.NoError(t, model.UpsertPerfMetric(&model.PerfMetric{
		ModelName: "mixed-voice", Group: "studio", BucketTs: time.Now().Unix() / 3600 * 3600,
		RequestCount: 8, SuccessCount: 5, TotalLatencyMs: 370000,
		TaskMetrics: map[string]model.PerfTaskCounters{
			"audio": {Requests: 5, Successes: 5, LatencyMs: 10000},
			"video": {Requests: 3, Successes: 0, LatencyMs: 360000},
		},
	}))
	recorder = httptest.NewRecorder()
	ctx, _ = gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/perf-metrics/groups?include_models=true", nil)
	GetPerfMetricsGroups(ctx)
	require.Equal(t, http.StatusOK, recorder.Code)
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
	metric := payload.Data.Groups[0].TopModels[0]
	require.Equal(t, int64(8), metric.RequestCount)
	require.Len(t, metric.TaskMetrics, 2)
	assert.Equal(t, "video", metric.TaskMetrics[0].ModelKind)
	assert.Equal(t, "outage", metric.TaskMetrics[0].Status)
	assert.Equal(t, "audio", metric.TaskMetrics[1].ModelKind)
	assert.Equal(t, "operational", metric.TaskMetrics[1].Status)
	assert.Equal(t, int64(2000), metric.TaskMetrics[1].AvgLatencyMs)
}

func TestGetPerfMetricsGroupsAutoOnlyShowsEligibleModels(t *testing.T) {
	setupChannelStatusTestDB(t)
	prevRatios, _ := common.Marshal(ratio_setting.GetGroupRatioCopy())
	prevGroups, _ := common.Marshal(setting.GetUserUsableGroupsCopy())
	prevAuto := setting.AutoGroups2JsonString()
	t.Cleanup(func() {
		_ = ratio_setting.UpdateGroupRatioByJSONString(string(prevRatios))
		_ = setting.UpdateUserUsableGroupsByJSONString(string(prevGroups))
		_ = setting.UpdateAutoGroupsByJsonString(prevAuto)
	})
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"auto-a":1,"auto-b":1,"manual-only":1}`))
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"auto":"Auto","auto-a":"A","auto-b":"B","manual-only":"Manual"}`))
	require.NoError(t, setting.UpdateAutoGroupsByJsonString(`["auto-a","auto-b"]`))
	for idx, group := range []string{"auto-a", "auto-b", "manual-only"} {
		name := "shared"
		if group == "manual-only" {
			name = "not-on-auto"
		}
		require.NoError(t, model.DB.Create(&model.Ability{Group: group, Model: name, ChannelId: 150 + idx, Enabled: true}).Error)
	}
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/perf-metrics/groups?include_models=true", nil)
	GetPerfMetricsGroups(ctx)
	require.Equal(t, http.StatusOK, recorder.Code)
	var payload struct {
		Data groupChannelStatusResponse `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
	for _, group := range payload.Data.Groups {
		if group.Group == "auto" {
			require.Equal(t, 1, group.EnabledModels)
			require.Len(t, group.TopModels, 1)
			assert.Equal(t, "shared", group.TopModels[0].ModelName)
			return
		}
	}
	t.Fatal("auto group missing")
}

func TestGetPerfMetricsGroupsModelHistoryBeyondTop50(t *testing.T) {
	setupChannelStatusTestDB(t)
	group := "many-models"
	current := time.Now().Unix() / 3600 * 3600
	models := make([]string, 0, 51)
	for i := 0; i < 51; i++ {
		name := fmt.Sprintf("model-%02d", i)
		models = append(models, name)
		require.NoError(t, model.UpsertPerfMetric(&model.PerfMetric{
			ModelName: name, Group: group, BucketTs: current, RequestCount: 2, SuccessCount: 1,
		}))
	}
	require.NoError(t, model.UpsertPerfMetric(&model.PerfMetric{
		ModelName: models[0], Group: group, BucketTs: current - 3600, RequestCount: 3, SuccessCount: 3,
	}))
	require.NoError(t, model.UpsertPerfMetric(&model.PerfMetric{
		ModelName: models[1], Group: group, BucketTs: current - 3600, RequestCount: 100, SuccessCount: 100,
	}))
	require.NoError(t, model.UpsertPerfMetric(&model.PerfMetric{
		ModelName: models[1], Group: group, BucketTs: current, RequestCount: 3, SuccessCount: 0,
	}))
	allowed := map[string][]string{group: models}
	base, err := perfmetrics.QueryGroupStatusForModels(168, []string{group}, allowed)
	require.NoError(t, err)
	require.Len(t, base.Groups[group].TopModels, 50)
	full, err := perfmetrics.QueryGroupStatusWithModelHistory(168, []string{group}, allowed, 24)
	require.NoError(t, err)
	assert.Equal(t, base.Groups[group].RequestCount, full.Groups[group].RequestCount)
	assert.Equal(t, int64(7*3600), full.ModelBucketSeconds)
	rows := completeGroupModels(full.Groups[group].TopModels, models, full.BucketSeconds)
	require.Len(t, rows, 51)
	require.Len(t, rows[0].Series, 1)
	assert.Greater(t, rows[0].Series[0].SuccessRate, 95.0)
	assert.Equal(t, "outage", rows[0].Status)
	assert.Equal(t, int64(5), rows[1].Series[0].RequestCount)
	assert.Equal(t, 80.0, rows[1].Series[0].SuccessRate)
	assert.Equal(t, "model-50", rows[50].ModelName)
}

func TestClassifyGroupChannelStatus(t *testing.T) {
	baseTs := int64(1_764_100_000)

	// No active channels is always an outage.
	assert.Equal(t, "outage", classifyGroupChannelStatus(false, 20, 100, []perfmetrics.GroupBucketPoint{
		{Ts: baseTs, RequestCount: 20, SuccessCount: 20, SuccessRate: 100},
	}, 3600, nil))

	// 76.4% active partial degradation is degraded, not outage.
	assert.Equal(t, "degraded", classifyGroupChannelStatus(true, 17, 76.47, []perfmetrics.GroupBucketPoint{
		{Ts: baseTs, RequestCount: 17, SuccessCount: 13, SuccessRate: 76.47},
	}, 3600, nil))

	// Historical outage followed by healthy latest bucket recovers to operational.
	assert.Equal(t, "operational", classifyGroupChannelStatus(true, 30, 50, []perfmetrics.GroupBucketPoint{
		{Ts: baseTs - 3600, RequestCount: 20, SuccessCount: 5, SuccessRate: 25},
		{Ts: baseTs, RequestCount: 10, SuccessCount: 10, SuccessRate: 100},
	}, 3600, nil))

	// Historical outage followed by 1 single successful request steps up to degraded (not outage).
	assert.Equal(t, "degraded", classifyGroupChannelStatus(true, 11, 9.09, []perfmetrics.GroupBucketPoint{
		{Ts: baseTs - 3600, RequestCount: 10, SuccessCount: 0, SuccessRate: 0},
		{Ts: baseTs, RequestCount: 1, SuccessCount: 1, SuccessRate: 100},
	}, 3600, nil))

	// Fresh sustained failure in latest bucket triggers outage even when older history was healthy.
	assert.Equal(t, "outage", classifyGroupChannelStatus(true, 55, 90.91, []perfmetrics.GroupBucketPoint{
		{Ts: baseTs - 3600, RequestCount: 50, SuccessCount: 50, SuccessRate: 100},
		{Ts: baseTs, RequestCount: 5, SuccessCount: 0, SuccessRate: 0},
	}, 3600, nil))

	// Single failed request without probe corroboration stays degraded to avoid noisy outage alerts.
	assert.Equal(t, "degraded", classifyGroupChannelStatus(true, 1, 0, []perfmetrics.GroupBucketPoint{
		{Ts: baseTs, RequestCount: 1, SuccessCount: 0, SuccessRate: 0},
	}, 3600, nil))

	// Single failed request corroborated by failing probe triggers outage.
	assert.Equal(t, "outage", classifyGroupChannelStatus(true, 1, 0, []perfmetrics.GroupBucketPoint{
		{Ts: baseTs, RequestCount: 1, SuccessCount: 0, SuccessRate: 0},
	}, 3600, &perfmetrics.GroupProbeSummary{
		LastTestedAt:      baseTs + 120,
		Success:           false,
		RecentSamples:     2,
		RecentSuccessRate: 0,
	}))

	// Stale outage traffic verified healthy by a newer active probe recovers to operational.
	assert.Equal(t, "operational", classifyGroupChannelStatus(true, 10, 10, []perfmetrics.GroupBucketPoint{
		{Ts: baseTs - 7200, RequestCount: 10, SuccessCount: 1, SuccessRate: 10},
	}, 3600, &perfmetrics.GroupProbeSummary{
		LastTestedAt:      baseTs,
		Success:           true,
		RecentSamples:     3,
		RecentSuccessRate: 100,
	}))
}

func TestGetPerfMetricsGroupsResolvesDBVendorsAndPricingOrder(t *testing.T) {
	gin.SetMode(gin.TestMode)
	prevDB := model.DB
	db, err := gorm.Open(sqlite.Open("file:channel_status_vendors_test?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.PerfMetric{}, &model.Ability{}, &model.Model{}, &model.Vendor{}))
	model.DB = db
	t.Cleanup(func() {
		model.DB = prevDB
		perfmetrics.ResetChannelProbesForTest()
	})

	prevGroupRatio := ratio_setting.GetGroupRatioCopy()
	prevUserUsable := setting.GetUserUsableGroupsCopy()
	prevPricingOrder := console_setting.GetConsoleSetting().PricingFilterOrder
	t.Cleanup(func() {
		if raw, err := common.Marshal(prevGroupRatio); err == nil {
			_ = ratio_setting.UpdateGroupRatioByJSONString(string(raw))
		}
		if raw, err := common.Marshal(prevUserUsable); err == nil {
			_ = setting.UpdateUserUsableGroupsByJSONString(string(raw))
		}
		console_setting.GetConsoleSetting().PricingFilterOrder = prevPricingOrder
	})

	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"gpt-pro":0.18,"claude-kiro":0.25,"suno-audio":1.0}`))
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"gpt-pro":"GPT Pro","claude-kiro":"Claude Kiro","suno-audio":"Suno Audio"}`))
	console_setting.GetConsoleSetting().PricingFilterOrder = `{"vendors":["OpenAI","Anthropic"]}`

	openaiVendor := model.Vendor{Name: "OpenAI", Icon: "OpenAI", Status: 1}
	anthropicVendor := model.Vendor{Name: "Anthropic", Icon: "Claude.Color", Status: 1}
	sunoVendor := model.Vendor{Name: "Suno", Icon: "Suno", Status: 1}
	require.NoError(t, db.Create(&openaiVendor).Error)
	require.NoError(t, db.Create(&anthropicVendor).Error)
	require.NoError(t, db.Create(&sunoVendor).Error)
	require.NoError(t, db.Create(&model.Model{ModelName: "gpt-6.2-sol", VendorID: openaiVendor.Id, Status: 1}).Error)
	require.NoError(t, db.Create(&model.Model{ModelName: "claude-opus-5-5", VendorID: anthropicVendor.Id, Status: 1}).Error)
	require.NoError(t, db.Create(&model.Model{ModelName: "suno-v4", VendorID: sunoVendor.Id, Tags: "@mr:catalog:v1=audio", Status: 1}).Error)

	require.NoError(t, db.Create(&model.Ability{Group: "gpt-pro", Model: "gpt-6.2-sol", ChannelId: 1, Enabled: true}).Error)
	require.NoError(t, db.Create(&model.Ability{Group: "claude-kiro", Model: "claude-opus-5-5", ChannelId: 2, Enabled: true}).Error)
	require.NoError(t, db.Create(&model.Ability{Group: "suno-audio", Model: "suno-v4", ChannelId: 3, Enabled: true}).Error)

	nowTs := time.Now().Unix()
	bucketTs := nowTs - (nowTs % 3600)
	require.NoError(t, model.UpsertPerfMetric(&model.PerfMetric{
		ModelName:      "gpt-6.2-sol",
		Group:          "gpt-pro",
		BucketTs:       bucketTs,
		RequestCount:   14,
		SuccessCount:   11,
		TotalLatencyMs: 100940,
	}))
	require.NoError(t, model.UpsertPerfMetric(&model.PerfMetric{
		ModelName:      "suno-v4",
		Group:          "suno-audio",
		BucketTs:       bucketTs,
		RequestCount:   5,
		SuccessCount:   5,
		TotalLatencyMs: 253000,
	}))

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/perf-metrics/groups?hours=24", nil)
	GetPerfMetricsGroups(ctx)
	require.Equal(t, http.StatusOK, recorder.Code)

	var payload struct {
		Success bool                       `json:"success"`
		Data    groupChannelStatusResponse `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
	require.True(t, payload.Success)

	assert.Equal(t, []groupChannelStatusVendor{
		{Name: "OpenAI", Icon: "OpenAI"},
		{Name: "Anthropic", Icon: "Claude.Color"},
		{Name: "Suno", Icon: "Suno"},
	}, payload.Data.Vendors)

	byGroup := make(map[string]groupChannelStatusItem, len(payload.Data.Groups))
	for _, item := range payload.Data.Groups {
		byGroup[item.Group] = item
	}
	assert.Equal(t, []string{"OpenAI"}, byGroup["gpt-pro"].Vendors)
	assert.Equal(t, perfmetrics.MetricFocusCacheRate, byGroup["gpt-pro"].MetricFocus)
	assert.Nil(t, byGroup["gpt-pro"].CacheHitRate)
	assert.Equal(t, []string{"Anthropic"}, byGroup["claude-kiro"].Vendors)
	assert.Equal(t, perfmetrics.MetricFocusCacheRate, byGroup["claude-kiro"].MetricFocus)
	assert.Equal(t, []string{"Suno"}, byGroup["suno-audio"].Vendors)
	assert.True(t, byGroup["suno-audio"].MediaOnly)
	assert.Equal(t, perfmetrics.MetricFocusDuration, byGroup["suno-audio"].MetricFocus)
}
