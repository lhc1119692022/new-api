package controller

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestComputeRateLimitRetryDelayBandsAndBounds(t *testing.T) {
	assert.Zero(t, computeRateLimitRetryDelay(0, 15, 30))
	assert.Zero(t, computeRateLimitRetryDelay(1, 0, 30))
	assert.Equal(t, 15*time.Second, computeRateLimitRetryDelay(1, 15, 15))
	assert.Equal(t, 20*time.Second, computeRateLimitRetryDelay(1, 20, 10))

	for range 32 {
		first := computeRateLimitRetryDelay(1, 15, 30)
		assert.GreaterOrEqual(t, first, 15*time.Second)
		assert.LessOrEqual(t, first, 20*time.Second)

		second := computeRateLimitRetryDelay(2, 15, 30)
		assert.GreaterOrEqual(t, second, 20*time.Second)
		assert.LessOrEqual(t, second, 25*time.Second)

		third := computeRateLimitRetryDelay(3, 15, 30)
		assert.GreaterOrEqual(t, third, 25*time.Second)
		assert.LessOrEqual(t, third, 30*time.Second)

		fourth := computeRateLimitRetryDelay(4, 15, 30)
		assert.GreaterOrEqual(t, fourth, 25*time.Second)
		assert.LessOrEqual(t, fourth, 30*time.Second)
	}
}

func TestDefaultWaitForRateLimitBackoffCancelsOnContextDone(t *testing.T) {
	reqCtx, cancel := context.WithCancel(context.Background())
	go func() {
		time.Sleep(20 * time.Millisecond)
		cancel()
	}()
	start := time.Now()
	err := defaultWaitForRateLimitBackoff(reqCtx, 10*time.Second)
	assert.ErrorIs(t, err, context.Canceled)
	assert.Less(t, time.Since(start), 2*time.Second)
}

func newRelayGeminiVertexContext(t *testing.T, reqCtx context.Context, channel *model.Channel) (*gin.Context, *httptest.ResponseRecorder) {
	t.Helper()
	previousPrices := ratio_setting.ModelPrice2JSONString()
	require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{"gemini-nano-banana-3":0.04}`))
	t.Cleanup(func() {
		require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(previousPrices))
	})
	body := `{"contents":[{"role":"user","parts":[{"text":"draw a banana"}]}]}`
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1beta/models/gemini-nano-banana-3:generateContent", strings.NewReader(body)).WithContext(reqCtx)
	ctx.Request.Header.Set("Content-Type", "application/json")
	ctx.Set("id", 1)
	ctx.Set("username", "root")
	ctx.Set("token_id", 11)
	ctx.Set("token_name", "测试")
	ctx.Set("token_unlimited_quota", true)
	ctx.Set("group", "测试")
	ctx.Set("original_model", "gemini-nano-banana-3")
	ctx.Set(common.RequestIdKey, "req-vertex-429-backoff")
	common.SetContextKey(ctx, constant.ContextKeyTokenGroup, "测试")
	common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
	common.SetContextKey(ctx, constant.ContextKeyUserQuota, 1_000_000_000)
	common.SetContextKey(ctx, constant.ContextKeyRequestStartTime, time.Now())
	require.Nil(t, middleware.SetupContextForSelectedChannel(ctx, channel, "gemini-nano-banana-3"))
	return ctx, recorder
}

func TestRelaySingleVertexChannel429AppliesBackoffAndSucceeds(t *testing.T) {
	var upstreamCalls atomic.Int32
	var capturedPath string
	var capturedQuery string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		callNum := upstreamCalls.Add(1)
		capturedPath = r.URL.Path
		capturedQuery = r.URL.RawQuery
		w.Header().Set("Content-Type", "application/json")
		if callNum <= 2 {
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte(`{"error":{"code":429,"message":"Resource exhausted. Please try again later.","status":"RESOURCE_EXHAUSTED"}}`))
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"candidates":[{"content":{"role":"model","parts":[{"text":"ok"}]}}],"usageMetadata":{"promptTokenCount":5,"candidatesTokenCount":1,"totalTokenCount":6}}`))
	}))
	defer server.Close()

	database, _ := setupRelayLoopErrorLogTestEnv(t, server.URL)
	autoBan := 0
	priority := int64(30)
	weight := uint(10)
	vertexChannel := &model.Channel{
		Id:            201,
		Type:          constant.ChannelTypeVertexAi,
		Key:           "vertex-auth-key",
		Status:        common.ChannelStatusEnabled,
		Name:          "vertex-nb3",
		BaseURL:       common.GetPointer(server.URL),
		Other:         `{"default":"global"}`,
		OtherSettings: `{"vertex_key_type":"api_key","vertex_project_id":"gen-lang-client-0672208300","vertex_api_version":"v1"}`,
		Models:        "gemini-nano-banana-3",
		Group:         "测试",
		Priority:      &priority,
		Weight:        &weight,
		AutoBan:       &autoBan,
	}
	require.NoError(t, database.Create(vertexChannel).Error)
	require.NoError(t, vertexChannel.AddAbilities(database))
	model.InitChannelCache()

	previousMin, previousMax := common.RelayRateLimitRetryMinDelay, common.RelayRateLimitRetryMaxDelay
	previousWait := waitForRateLimitBackoff
	common.RetryTimes = 3
	common.RelayRetryMaxElapsed = 180
	common.RelayRateLimitRetryMinDelay = 15
	common.RelayRateLimitRetryMaxDelay = 30
	general := operation_setting.GetGeneralSetting()
	general.PingIntervalEnabled = false

	var waitMu sync.Mutex
	var recordedDelays []time.Duration
	waitForRateLimitBackoff = func(ctx context.Context, delay time.Duration) error {
		waitMu.Lock()
		recordedDelays = append(recordedDelays, delay)
		waitMu.Unlock()
		return nil
	}
	t.Cleanup(func() {
		common.RelayRateLimitRetryMinDelay = previousMin
		common.RelayRateLimitRetryMaxDelay = previousMax
		waitForRateLimitBackoff = previousWait
	})

	ctx, recorder := newRelayGeminiVertexContext(t, context.Background(), vertexChannel)
	Relay(ctx, types.RelayFormatGemini)

	assert.Equal(t, int32(3), upstreamCalls.Load())
	assert.Equal(t, http.StatusOK, recorder.Code)
	assert.Equal(t, "/v1/projects/gen-lang-client-0672208300/locations/global/publishers/google/models/gemini-nano-banana-3:generateContent", capturedPath)
	assert.Equal(t, "key=vertex-auth-key", capturedQuery)
	require.Len(t, recordedDelays, 2)
	assert.GreaterOrEqual(t, recordedDelays[0], 15*time.Second)
	assert.LessOrEqual(t, recordedDelays[0], 20*time.Second)
	assert.GreaterOrEqual(t, recordedDelays[1], 20*time.Second)
	assert.LessOrEqual(t, recordedDelays[1], 25*time.Second)
}

func TestRelayMultiChannel429SkipsBackoffWhenSwitchingToFreshChannel(t *testing.T) {
	var primaryCalls atomic.Int32
	primaryServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		primaryCalls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusTooManyRequests)
		_, _ = w.Write([]byte(`{"error":{"code":429,"message":"Resource exhausted","status":"RESOURCE_EXHAUSTED"}}`))
	}))
	defer primaryServer.Close()

	var backupCalls atomic.Int32
	backupServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		backupCalls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"candidates":[{"content":{"role":"model","parts":[{"text":"from backup"}]}}],"usageMetadata":{"promptTokenCount":5,"candidatesTokenCount":2,"totalTokenCount":7}}`))
	}))
	defer backupServer.Close()

	database, _ := setupRelayLoopErrorLogTestEnv(t, primaryServer.URL)
	autoBan := 0
	highPriority := int64(30)
	lowPriority := int64(10)
	weight := uint(10)
	primaryChannel := &model.Channel{
		Id:            211,
		Type:          constant.ChannelTypeVertexAi,
		Key:           "vertex-primary",
		Status:        common.ChannelStatusEnabled,
		Name:          "vertex-primary",
		BaseURL:       common.GetPointer(primaryServer.URL),
		Other:         `{"default":"global"}`,
		OtherSettings: `{"vertex_key_type":"api_key","vertex_project_id":"gen-lang-client-0672208300","vertex_api_version":"v1"}`,
		Models:        "gemini-nano-banana-3",
		Group:         "测试",
		Priority:      &highPriority,
		Weight:        &weight,
		AutoBan:       &autoBan,
	}
	backupChannel := &model.Channel{
		Id:       212,
		Type:     constant.ChannelTypeGemini,
		Key:      "gemini-backup",
		Status:   common.ChannelStatusEnabled,
		Name:     "gemini-backup",
		BaseURL:  common.GetPointer(backupServer.URL),
		Models:   "gemini-nano-banana-3",
		Group:    "测试",
		Priority: &lowPriority,
		Weight:   &weight,
		AutoBan:  &autoBan,
	}
	require.NoError(t, database.Create(primaryChannel).Error)
	require.NoError(t, database.Create(backupChannel).Error)
	require.NoError(t, primaryChannel.AddAbilities(database))
	require.NoError(t, backupChannel.AddAbilities(database))
	model.InitChannelCache()

	previousMin, previousMax := common.RelayRateLimitRetryMinDelay, common.RelayRateLimitRetryMaxDelay
	previousWait := waitForRateLimitBackoff
	common.RetryTimes = 2
	common.RelayRetryMaxElapsed = 180
	common.RelayRateLimitRetryMinDelay = 15
	common.RelayRateLimitRetryMaxDelay = 30
	general := operation_setting.GetGeneralSetting()
	general.PingIntervalEnabled = false

	var waitCalls atomic.Int32
	waitForRateLimitBackoff = func(ctx context.Context, delay time.Duration) error {
		waitCalls.Add(1)
		return nil
	}
	t.Cleanup(func() {
		common.RelayRateLimitRetryMinDelay = previousMin
		common.RelayRateLimitRetryMaxDelay = previousMax
		waitForRateLimitBackoff = previousWait
	})

	ctx, recorder := newRelayGeminiVertexContext(t, context.Background(), primaryChannel)
	Relay(ctx, types.RelayFormatGemini)

	assert.Equal(t, int32(1), primaryCalls.Load())
	assert.Equal(t, int32(1), backupCalls.Load())
	assert.Zero(t, waitCalls.Load(), "switching to an untried backup channel must not wait")
	assert.Equal(t, http.StatusOK, recorder.Code)
}

func TestRelaySingleChannel429StopsWhenBackoffExceedsTimeBudget(t *testing.T) {
	var upstreamCalls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		upstreamCalls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusTooManyRequests)
		_, _ = w.Write([]byte(`{"error":{"code":429,"message":"Resource exhausted","status":"RESOURCE_EXHAUSTED"}}`))
	}))
	defer server.Close()

	database, _ := setupRelayLoopErrorLogTestEnv(t, server.URL)
	autoBan := 0
	priority := int64(30)
	weight := uint(10)
	vertexChannel := &model.Channel{
		Id:            221,
		Type:          constant.ChannelTypeVertexAi,
		Key:           "vertex-auth-key",
		Status:        common.ChannelStatusEnabled,
		Name:          "vertex-nb3-budget",
		BaseURL:       common.GetPointer(server.URL),
		Other:         `{"default":"global"}`,
		OtherSettings: `{"vertex_key_type":"api_key","vertex_project_id":"gen-lang-client-0672208300","vertex_api_version":"v1"}`,
		Models:        "gemini-nano-banana-3",
		Group:         "测试",
		Priority:      &priority,
		Weight:        &weight,
		AutoBan:       &autoBan,
	}
	require.NoError(t, database.Create(vertexChannel).Error)
	require.NoError(t, vertexChannel.AddAbilities(database))
	model.InitChannelCache()

	previousMin, previousMax := common.RelayRateLimitRetryMinDelay, common.RelayRateLimitRetryMaxDelay
	previousWait := waitForRateLimitBackoff
	common.RetryTimes = 2
	common.RelayRetryMaxElapsed = 180
	common.RelayRateLimitRetryMinDelay = 15
	common.RelayRateLimitRetryMaxDelay = 30
	general := operation_setting.GetGeneralSetting()
	general.PingIntervalEnabled = false

	var waitCalls atomic.Int32
	waitForRateLimitBackoff = func(ctx context.Context, delay time.Duration) error {
		waitCalls.Add(1)
		return nil
	}
	t.Cleanup(func() {
		common.RelayRateLimitRetryMinDelay = previousMin
		common.RelayRateLimitRetryMaxDelay = previousMax
		waitForRateLimitBackoff = previousWait
	})

	ctx, recorder := newRelayGeminiVertexContext(t, context.Background(), vertexChannel)
	// Only 10s of retry budget remains, which is less than the 15-30s backoff.
	common.SetContextKey(ctx, constant.ContextKeyRequestStartTime, time.Now().Add(-170*time.Second))
	Relay(ctx, types.RelayFormatGemini)

	assert.Equal(t, int32(1), upstreamCalls.Load())
	assert.Zero(t, waitCalls.Load())
	assert.Equal(t, http.StatusTooManyRequests, recorder.Code)

	var storedLogs []model.Log
	require.NoError(t, database.Order("id asc").Find(&storedLogs).Error)
	require.Len(t, storedLogs, 1)
	assert.Contains(t, storedLogs[0].Other, "retry_time_budget_exhausted")
}

func TestRelaySingleChannel429CancelsPromptlyDuringBackoffWait(t *testing.T) {
	var upstreamCalls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		upstreamCalls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusTooManyRequests)
		_, _ = w.Write([]byte(`{"error":{"code":429,"message":"Resource exhausted","status":"RESOURCE_EXHAUSTED"}}`))
	}))
	defer server.Close()

	database, _ := setupRelayLoopErrorLogTestEnv(t, server.URL)
	autoBan := 0
	priority := int64(30)
	weight := uint(10)
	vertexChannel := &model.Channel{
		Id:            231,
		Type:          constant.ChannelTypeVertexAi,
		Key:           "vertex-auth-key",
		Status:        common.ChannelStatusEnabled,
		Name:          "vertex-nb3-cancel",
		BaseURL:       common.GetPointer(server.URL),
		Other:         `{"default":"global"}`,
		OtherSettings: `{"vertex_key_type":"api_key","vertex_project_id":"gen-lang-client-0672208300","vertex_api_version":"v1"}`,
		Models:        "gemini-nano-banana-3",
		Group:         "测试",
		Priority:      &priority,
		Weight:        &weight,
		AutoBan:       &autoBan,
	}
	require.NoError(t, database.Create(vertexChannel).Error)
	require.NoError(t, vertexChannel.AddAbilities(database))
	model.InitChannelCache()

	previousMin, previousMax := common.RelayRateLimitRetryMinDelay, common.RelayRateLimitRetryMaxDelay
	previousWait := waitForRateLimitBackoff
	common.RetryTimes = 2
	common.RelayRetryMaxElapsed = 180
	common.RelayRateLimitRetryMinDelay = 15
	common.RelayRateLimitRetryMaxDelay = 30
	general := operation_setting.GetGeneralSetting()
	general.PingIntervalEnabled = false

	backoffEntered := make(chan struct{})
	waitForRateLimitBackoff = func(ctx context.Context, delay time.Duration) error {
		close(backoffEntered)
		return defaultWaitForRateLimitBackoff(ctx, delay)
	}
	t.Cleanup(func() {
		common.RelayRateLimitRetryMinDelay = previousMin
		common.RelayRateLimitRetryMaxDelay = previousMax
		waitForRateLimitBackoff = previousWait
	})

	reqCtx, cancel := context.WithCancel(context.Background())
	defer cancel()
	ctx, _ := newRelayGeminiVertexContext(t, reqCtx, vertexChannel)

	finished := make(chan struct{})
	go func() {
		defer close(finished)
		Relay(ctx, types.RelayFormatGemini)
	}()

	select {
	case <-backoffEntered:
	case <-time.After(3 * time.Second):
		t.Fatal("backoff wait was not entered")
	}
	cancel()

	select {
	case <-finished:
	case <-time.After(3 * time.Second):
		t.Fatal("Relay did not terminate promptly after cancel during backoff")
	}

	assert.Equal(t, int32(1), upstreamCalls.Load())
	var storedLogs []model.Log
	require.NoError(t, database.Order("id asc").Find(&storedLogs).Error)
	require.Len(t, storedLogs, 1)
	assert.Contains(t, storedLogs[0].Content, "status_code=499")
	assert.Contains(t, storedLogs[0].Other, "client_disconnected")
}
