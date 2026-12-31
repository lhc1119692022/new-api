package controller

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestProcessChannelErrorUsesSnapshotWithoutLeakingChannelMetadata(t *testing.T) {
	gin.SetMode(gin.TestMode)
	previousDB, previousLogDB := model.DB, model.LOG_DB
	previousRedisEnabled := common.RedisEnabled
	previousMainDatabaseType := common.MainDatabaseType()
	previousLogDatabaseType := common.LogDatabaseType()
	previousErrorLogEnabled := constant.ErrorLogEnabled

	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := database.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	require.NoError(t, database.AutoMigrate(&model.User{}, &model.Log{}))
	model.DB, model.LOG_DB = database, database
	common.RedisEnabled = false
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	constant.ErrorLogEnabled = true
	t.Cleanup(func() {
		model.DB, model.LOG_DB = previousDB, previousLogDB
		common.RedisEnabled = previousRedisEnabled
		common.SetDatabaseTypes(previousMainDatabaseType, previousLogDatabaseType)
		constant.ErrorLogEnabled = previousErrorLogEnabled
		require.NoError(t, sqlDB.Close())
	})

	require.NoError(t, database.Create(&model.User{Id: 7, Username: "log-owner", Group: "default"}).Error)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	ctx.Set("id", 7)
	ctx.Set("username", "log-owner")
	ctx.Set("token_name", "test-token")
	ctx.Set("token_id", 11)
	ctx.Set("original_model", "gpt-test")
	ctx.Set("group", "default")
	ctx.Set("channel_id", 202)
	ctx.Set("channel_name", "mutable-context-channel")
	ctx.Set("channel_type", 9)
	ctx.Set("use_channel", []string{"101"})
	ctx.Set(common.RequestIdKey, "local-req-7")
	ctx.Set(common.UpstreamRequestIdKey, "upstream-req-secret-7")
	common.SetContextKey(ctx, constant.ContextKeyRequestStartTime, time.Now().Add(-time.Second))

	channelSnapshot := types.ChannelError{
		ChannelId:   101,
		ChannelType: 1,
		ChannelName: "snapshot-channel",
		AutoBan:     false,
	}
	apiErr := types.NewOpenAIError(errors.New("upstream https://secret-source.example.net failed"), types.ErrorCodeBadResponseStatusCode, http.StatusBadGateway)

	// Intermediate retry failure logs to server/auto-ban path only and must not write a user-visible DB row.
	service.HandleChannelError(ctx, channelSnapshot, apiErr)
	var countAfterRetryAttempt int64
	require.NoError(t, database.Model(&model.Log{}).Count(&countAfterRetryAttempt).Error)
	assert.Zero(t, countAfterRetryAttempt)

	processChannelError(ctx, channelSnapshot, apiErr, nil)

	var stored model.Log
	require.NoError(t, database.First(&stored).Error)
	assert.Equal(t, channelSnapshot.ChannelId, stored.ChannelId)
	assert.Equal(t, "upstream-req-secret-7", stored.UpstreamRequestId)
	assert.NotContains(t, stored.Content, "secret-source.example.net")
	assert.Contains(t, stored.Content, "status_code=502")
	storedOther, err := common.StrToMap(stored.Other)
	require.NoError(t, err)
	assert.Equal(t, float64(http.StatusBadGateway), storedOther["status_code"])
	assert.Equal(t, "upstream_error", storedOther["error_type"])
	assert.Equal(t, "upstream_error", storedOther["error_code"])
	for _, key := range []string{"channel_id", "channel_name", "channel_type"} {
		assert.NotContains(t, storedOther, key)
	}
	adminInfo, ok := storedOther["admin_info"].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, []any{"101"}, adminInfo["use_channel"])
	assert.Contains(t, adminInfo["upstream_error"], "status_code=502")

	logs, total, err := model.GetUserLogs(7, model.LogFilter{Type: model.LogTypeError}, 0, 10)
	require.NoError(t, err)
	require.Equal(t, int64(1), total)
	require.Len(t, logs, 1)
	assert.Zero(t, logs[0].ChannelId)
	assert.Empty(t, logs[0].ChannelName)
	assert.Empty(t, logs[0].UpstreamRequestId)
	assert.Equal(t, "local-req-7", logs[0].RequestId)
	assert.NotContains(t, logs[0].Content, "secret-source.example.net")
	userOther, err := common.StrToMap(logs[0].Other)
	require.NoError(t, err)
	assert.NotContains(t, userOther, "admin_info")
	for _, key := range []string{"channel_id", "channel_name", "channel_type"} {
		assert.NotContains(t, userOther, key)
	}
}

func TestLogFilterFromQueryHidesUpstreamRequestIdForNonAdmin(t *testing.T) {
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/log/self?request_id=local-1&upstream_request_id=up-secret&channel=9&username=alice", nil)

	userFilter, ok := logFilterFromQuery(ctx, false)
	require.True(t, ok)
	assert.Equal(t, "local-1", userFilter.RequestId)
	assert.Empty(t, userFilter.UpstreamRequestId)
	assert.Zero(t, userFilter.Channel)
	assert.Empty(t, userFilter.Username)

	adminFilter, ok := logFilterFromQuery(ctx, true)
	require.True(t, ok)
	assert.Equal(t, "local-1", adminFilter.RequestId)
	assert.Equal(t, "up-secret", adminFilter.UpstreamRequestId)
	assert.Equal(t, 9, adminFilter.Channel)
	assert.Equal(t, "alice", adminFilter.Username)
}

func setupRelayLoopErrorLogTestEnv(t *testing.T, upstreamURL string) (*gorm.DB, *model.Channel) {
	t.Helper()
	return setupRelayLoopDatabase(t, upstreamURL, nil)
}

func setupRelayLoopDatabase(t *testing.T, upstreamURL string, database *gorm.DB) (*gorm.DB, *model.Channel) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	require.NoError(t, i18n.Init())
	service.InitHttpClient()
	service.ResetAllChannelFailureCountsForTest()
	t.Cleanup(service.ResetAllChannelFailureCountsForTest)

	previousDB, previousLogDB := model.DB, model.LOG_DB
	previousRedisEnabled := common.RedisEnabled
	previousMemoryCache := common.MemoryCacheEnabled
	previousMainType, previousLogType := common.MainDatabaseType(), common.LogDatabaseType()
	previousErrorLogEnabled := constant.ErrorLogEnabled
	previousRetryTimes := common.RetryTimes
	previousRetryMaxElapsed := common.RelayRetryMaxElapsed
	previousAutoDisable := common.AutomaticDisableChannelEnabled
	previousUsableGroups := setting.UserUsableGroups2JSONString()
	previousGroupRatios := ratio_setting.GroupRatio2JSONString()
	general := operation_setting.GetGeneralSetting()
	previousPingEnabled, previousPingSeconds := general.PingIntervalEnabled, general.PingIntervalSeconds

	if database == nil {
		dsn := fmt.Sprintf("file:%s?mode=memory&cache=shared", strings.ReplaceAll(t.Name(), "/", "_"))
		var err error
		database, err = gorm.Open(sqlite.Open(dsn), &gorm.Config{})
		require.NoError(t, err)
		common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
		t.Cleanup(func() {
			connection, err := database.DB()
			require.NoError(t, err)
			require.NoError(t, connection.Close())
		})
	}
	sqlDB, err := database.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	require.NoError(t, database.AutoMigrate(&model.User{}, &model.UserSubscription{}, &model.Token{}, &model.Channel{}, &model.Ability{}, &model.Log{}))

	model.DB, model.LOG_DB = database, database
	common.RedisEnabled = false
	common.MemoryCacheEnabled = true
	constant.ErrorLogEnabled = true
	common.AutomaticDisableChannelEnabled = false
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"测试":"测试","default":"Default"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"测试":1,"default":1}`))

	t.Cleanup(func() {
		model.DB, model.LOG_DB = previousDB, previousLogDB
		common.RedisEnabled = previousRedisEnabled
		common.MemoryCacheEnabled = previousMemoryCache
		common.SetDatabaseTypes(previousMainType, previousLogType)
		constant.ErrorLogEnabled = previousErrorLogEnabled
		common.RetryTimes = previousRetryTimes
		common.RelayRetryMaxElapsed = previousRetryMaxElapsed
		common.AutomaticDisableChannelEnabled = previousAutoDisable
		general.PingIntervalEnabled, general.PingIntervalSeconds = previousPingEnabled, previousPingSeconds
		require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(previousUsableGroups))
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(previousGroupRatios))
		if previousMemoryCache && previousDB != nil &&
			previousDB.Migrator().HasTable(&model.Channel{}) && previousDB.Migrator().HasTable(&model.Ability{}) {
			model.InitChannelCache()
		}
	})

	require.NoError(t, database.Create(&model.User{Id: 1, Username: "root", Group: "default", Quota: 1_000_000_000, Status: common.UserStatusEnabled}).Error)
	require.NoError(t, database.Create(&model.Token{Id: 11, UserId: 1, Key: "sk-test", Name: "测试", Group: "测试", Status: common.TokenStatusEnabled, UnlimitedQuota: true}).Error)
	autoBan := 0
	priority := int64(20)
	weight := uint(10)
	channel := &model.Channel{
		Id:       102,
		Type:     constant.ChannelTypeOpenAI,
		Key:      "upstream-key",
		Status:   common.ChannelStatusEnabled,
		Name:     "single-image-upstream",
		BaseURL:  common.GetPointer(upstreamURL),
		Models:   "gpt-image-2.5-sunburst",
		Group:    "测试",
		Priority: &priority,
		Weight:   &weight,
		AutoBan:  &autoBan,
	}
	require.NoError(t, database.Create(channel).Error)
	require.NoError(t, channel.AddAbilities(database))
	model.InitChannelCache()
	return database, channel
}

func newRelayImageEditContext(t *testing.T, reqCtx context.Context, channel *model.Channel) (*gin.Context, *httptest.ResponseRecorder) {
	t.Helper()
	body := `{"model":"gpt-image-2.5-sunburst","prompt":"make car brighter","stream":true}`
	return newRelayLoopContext(t, reqCtx, channel, "/v1/images/generations", "gpt-image-2.5-sunburst", body)
}

func newRelayLoopContext(t *testing.T, reqCtx context.Context, channel *model.Channel, path, modelName, body string) (*gin.Context, *httptest.ResponseRecorder) {
	t.Helper()
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, path, strings.NewReader(body)).WithContext(reqCtx)
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set("id", 1)
	c.Set("username", "root")
	c.Set("token_id", 11)
	c.Set("token_name", "测试")
	c.Set("token_unlimited_quota", true)
	c.Set("group", "测试")
	common.SetContextKey(c, constant.ContextKeyTokenGroup, "测试")
	c.Set("original_model", modelName)
	c.Set(common.RequestIdKey, "req-relay-loop-test")
	common.SetContextKey(c, constant.ContextKeyUserGroup, "default")
	common.SetContextKey(c, constant.ContextKeyUserQuota, 1_000_000_000)
	common.SetContextKey(c, constant.ContextKeyRequestStartTime, time.Now())
	require.Nil(t, middleware.SetupContextForSelectedChannel(c, channel, modelName))
	return c, recorder
}

func TestChatStreamEmptyDeliverySettlement(t *testing.T) {
	previousTimeout, previousCount := constant.StreamingTimeout, constant.CountToken
	previousBatch, previousLogs := common.BatchUpdateEnabled, common.LogConsumeEnabled
	previousTrust := operation_setting.GetQuotaSetting().TrustQuotaUSD
	t.Cleanup(func() {
		constant.StreamingTimeout, constant.CountToken = previousTimeout, previousCount
		common.BatchUpdateEnabled, common.LogConsumeEnabled = previousBatch, previousLogs
		operation_setting.GetQuotaSetting().TrustQuotaUSD = previousTrust
	})
	constant.StreamingTimeout, constant.CountToken = 30, true
	common.BatchUpdateEnabled, common.LogConsumeEnabled = false, true
	operation_setting.GetQuotaSetting().TrustQuotaUSD = 0
	dialect := os.Getenv("TEST_CHAT_STREAM_DIALECT")
	if dialect == "" {
		dialect = "sqlite"
	}
	require.Contains(t, []string{"sqlite", "mysql", "postgres"}, dialect)

	const role = "data: {\"choices\":[{\"delta\":{\"role\":\"assistant\"}}]}\n\n"
	const measured = "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":17,\"completion_tokens\":0,\"total_tokens\":17}}\n\n"
	for _, tc := range []struct {
		name, stream string
		failed       bool
	}{
		{"empty EOF", "", true},
		{"role only EOF after headers", role + role, true},
		{"done without a result", "data: [DONE]\n\n", true},
		{"empty stop", `data: {"choices":[{"delta":{},"finish_reason":"stop"}]}` + "\n\ndata: [DONE]\n\n", true},
		{"empty upstream usage", `data: {"choices":[],"usage":{"prompt_tokens":0,"completion_tokens":0}}` + "\n\n", true},
		{"full message snapshot", `data: {"choices":[{"message":{"role":"assistant","content":"Answer"}}]}` + "\n\n", false},
		{"legacy function call", `data: {"choices":[{"delta":{"function_call":{"name":"lookup"}}}]}` + "\n\n", false},
		{"audio output", `data: {"choices":[{"delta":{"audio":{"data":"YWJj"}}}]}` + "\n\n", false},
		{"content filter is not a transport failure", `data: {"choices":[{"delta":{},"finish_reason":"content_filter"}]}` + "\n\n", true},
		{"measured prompt only", measured, true},
		{"penultimate measured prompt", measured + role, true},
		{"measured prompt with answer", `data: {"choices":[{"delta":{"content":"Answer"}}]}` + "\n\n" + measured, false},
		{"error finish without output", `data: {"choices":[{"delta":{},"finish_reason":"error"}]}` + "\n\n", true},
		{"reasoning without answer", `data: {"choices":[{"delta":{"reasoning_content":"Summary"}}]}` + "\n\n", true},
		{"reasoning then answer", `data: {"choices":[{"delta":{"reasoning_content":"Summary"}}]}` + "\n\n" + `data: {"choices":[{"delta":{"content":"Answer"}}]}` + "\n\n", false},
		{"split thinking only", "data: {\"choices\":[{\"delta\":{\"content\":\"<thi\"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"nk>Summary</think>\"}}]}\n\n", true},
		{"inline thinking then answer", `data: {"choices":[{"delta":{"content":"<think>Summary</think>Answer"}}]}` + "\n\n", false},
		{"partial text", "data: {\"choices\":[{\"delta\":{\"content\":\"partial\"}}]}\n\n", false},
		{"tool call", "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"id\":\"call1\"}]}}]}\n\n", false},
		{"normal completion", "data: {\"choices\":[{\"delta\":{\"content\":\"ok\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var calls atomic.Int32
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				var held model.Token
				if assert.NoError(t, model.DB.First(&held, 11).Error) {
					assert.Positive(t, held.UsedQuota, "test must exercise an actual reservation")
				}
				w.Header().Set("Content-Type", "text/event-stream")
				_, _ = io.WriteString(w, tc.stream)
			}))
			defer upstream.Close()
			database := modelManagementDB(t, dialect, os.Getenv("TEST_"+strings.ToUpper(dialect)+"_DSN"))
			db, channel := setupRelayLoopDatabase(t, upstream.URL, database)
			require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"stream-test":1}`))
			common.RetryTimes = 2
			operation_setting.GetGeneralSetting().PingIntervalEnabled = false
			channel.Models = "stream-test"
			const balance = 100_000
			require.NoError(t, db.Model(&model.Token{}).Where("id = ?", 11).Updates(map[string]any{"unlimited_quota": false, "remain_quota": balance}).Error)
			c, recorder := newRelayLoopContext(t, t.Context(), channel, "/v1/chat/completions", channel.Models,
				`{"model":"stream-test","messages":[{"role":"user","content":"summarize the project"}],"stream":true,"max_tokens":128}`)
			common.SetContextKey(c, constant.ContextKeyTokenKey, "sk-test")
			common.SetContextKey(c, constant.ContextKeyTokenUnlimited, false)
			c.Set("token_quota", balance)
			Relay(c, types.RelayFormatOpenAI)
			require.NoError(t, service.WaitPendingBillingRefunds(t.Context()))
			assert.Equal(t, int32(1), calls.Load())
			var logs []model.Log
			require.NoError(t, db.Find(&logs).Error)
			require.Len(t, logs, 1)
			var token model.Token
			var user model.User
			require.NoError(t, db.First(&token, 11).Error)
			require.NoError(t, db.First(&user, 1).Error)
			if tc.failed {
				body := recorder.Body.String()
				assert.Contains(t, body, `"error"`)
				if strings.HasPrefix(tc.stream, measured) {
					assert.Contains(t, logs[0].Other, `"upstream_prompt_tokens":17`)
					assert.Contains(t, logs[0].Other, `"usage_billing_path":"upstream"`)
				} else {
					assert.NotContains(t, body, `"prompt_tokens"`)
				}
				if strings.Count(tc.stream, "data: ") > 1 && !strings.Contains(tc.stream, "[DONE]") {
					assert.Equal(t, http.StatusOK, recorder.Code)
					assert.Equal(t, 1, strings.Count(body, "data: [DONE]"))
					assert.Less(t, strings.Index(body, `"error"`), strings.Index(body, "data: [DONE]"))
				} else if strings.Contains(tc.stream, `"content_filter"`) {
					assert.Equal(t, http.StatusBadRequest, recorder.Code)
				} else {
					assert.Equal(t, http.StatusBadGateway, recorder.Code)
				}
				assert.Equal(t, model.LogTypeError, logs[0].Type)
				assert.Zero(t, logs[0].Quota)
				assert.Zero(t, token.UsedQuota)
				assert.Equal(t, balance, token.RemainQuota)
				assert.Equal(t, 1_000_000_000, user.Quota)
				return
			}
			assert.Equal(t, model.LogTypeConsume, logs[0].Type)
			assert.Positive(t, logs[0].Quota)
			assert.Equal(t, logs[0].Quota, token.UsedQuota)
			assert.Equal(t, 1_000_000_000-logs[0].Quota, user.Quota)
			if strings.HasSuffix(tc.stream, measured) {
				assert.Equal(t, 17, logs[0].PromptTokens)
			}
		})
	}
}

func TestChatStreamUsageAndOutputSameFrame(t *testing.T) {
	previousRatio := ratio_setting.ModelRatio2JSONString()
	t.Cleanup(func() { require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(previousRatio)) })
	previousTimeout := constant.StreamingTimeout
	previousBatch, previousLogs := common.BatchUpdateEnabled, common.LogConsumeEnabled
	t.Cleanup(func() {
		constant.StreamingTimeout = previousTimeout
		common.BatchUpdateEnabled, common.LogConsumeEnabled = previousBatch, previousLogs
	})
	constant.StreamingTimeout = 30
	common.BatchUpdateEnabled, common.LogConsumeEnabled = false, true
	const tool = `{"delta":{"tool_calls":[{"index":0,"id":"call1","type":"function","function":{"name":"lookup","arguments":"{}"}}]},"finish_reason":"tool_calls"}`
	for _, tc := range []struct {
		name, choice, want string
		include            bool
		settings           dto.ChannelSettings
	}{
		{"tool", tool, "lookup", false, dto.ChannelSettings{}},
		{"tool included usage", tool, "lookup", true, dto.ChannelSettings{}},
		{"forced tool", tool, "lookup", false, dto.ChannelSettings{ForceFormat: true}},
		{"message", `{"message":{"role":"assistant","content":"Answer"}}`, "Answer", false, dto.ChannelSettings{}},
		{"forced message", `{"message":{"role":"assistant","content":"Answer"}}`, "Answer", false, dto.ChannelSettings{ForceFormat: true}},
		{"audio", `{"delta":{"audio":{"data":"YWJj"}}}`, "YWJj", false, dto.ChannelSettings{}},
		{"forced audio", `{"delta":{"audio":{"data":"YWJj"}}}`, "YWJj", false, dto.ChannelSettings{ForceFormat: true}},
		{"refusal", `{"delta":{"refusal":"Declined"}}`, "Declined", false, dto.ChannelSettings{}},
		{"text", `{"delta":{"content":"Answer"}}`, "Answer", false, dto.ChannelSettings{}},
		{"reasoning and text", `{"delta":{"reasoning_content":"Summary","content":"Answer"}}`, "Answer", false, dto.ChannelSettings{ThinkingToContent: true}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.Header().Set("Content-Type", "text/event-stream")
				fmt.Fprintf(w, "data: {\"choices\":[%s],\"usage\":{\"prompt_tokens\":17,\"completion_tokens\":5,\"total_tokens\":22}}\n\ndata: [DONE]\n\n", tc.choice)
			}))
			defer upstream.Close()
			db, channel := setupRelayLoopErrorLogTestEnv(t, upstream.URL)
			require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"stream-test":1}`))
			channel.Models = "stream-test"
			channel.SetSetting(tc.settings)
			body := fmt.Sprintf(`{"model":"stream-test","messages":[{"role":"user","content":"ask"}],"stream":true,"stream_options":{"include_usage":%t}}`, tc.include)
			c, recorder := newRelayLoopContext(t, t.Context(), channel, "/v1/chat/completions", channel.Models, body)
			Relay(c, types.RelayFormatOpenAI)
			result := recorder.Body.String()
			assert.Equal(t, 1, strings.Count(result, tc.want), result)
			assert.Equal(t, 1, strings.Count(result, "data: [DONE]"))
			assert.Equal(t, tc.include, strings.Contains(result, `"usage"`))
			assert.Equal(t, tc.include, strings.Contains(result, `"prompt_tokens"`))
			var logs []model.Log
			require.NoError(t, db.Find(&logs).Error)
			require.Len(t, logs, 1)
			assert.Equal(t, model.LogTypeConsume, logs[0].Type)
			assert.Equal(t, 17, logs[0].PromptTokens)
			assert.Equal(t, 5, logs[0].CompletionTokens)
			assert.Positive(t, logs[0].Quota)
		})
	}
}

func TestRelayStopsCascadingSlow502RetriesAndRecordsErrorLog(t *testing.T) {
	var upstreamCalls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		upstreamCalls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadGateway)
		_, _ = w.Write([]byte(`{"error":{"message":"Upstream service temporarily unavailable","type":"openai_error"}}`))
	}))
	defer server.Close()

	database, channel := setupRelayLoopErrorLogTestEnv(t, server.URL)
	common.RetryTimes = 2
	common.RelayRetryMaxElapsed = 180
	general := operation_setting.GetGeneralSetting()
	general.PingIntervalEnabled = false

	c, recorder := newRelayImageEditContext(t, context.Background(), channel)
	c.Request.Body = io.NopCloser(strings.NewReader(`{"model":"gpt-image-2.5-sunburst","prompt":"test","size":"1024x1024","stream":true}`))
	// Simulate an attempt that already spent 400s before returning 502.
	common.SetContextKey(c, constant.ContextKeyRequestStartTime, time.Now().Add(-400*time.Second))

	Relay(c, types.RelayFormatOpenAIImage)

	assert.Equal(t, int32(1), upstreamCalls.Load(), "slow 502 past retry time budget must not trigger additional retries")
	assert.Equal(t, http.StatusBadGateway, recorder.Code)

	var storedLogs []model.Log
	require.NoError(t, database.Order("id asc").Find(&storedLogs).Error)
	require.Len(t, storedLogs, 1, "final failure must write exactly one DB error log")
	assert.Equal(t, model.LogTypeError, storedLogs[0].Type)
	assert.Equal(t, "测试", storedLogs[0].Group)
	assert.Contains(t, storedLogs[0].Other, "retry_time_budget_exhausted")
	assert.Contains(t, storedLogs[0].Other, `"image_requested_size":"1024x1024"`)
	assert.Contains(t, storedLogs[0].Other, `"image_upstream_size":"1024x1024"`)
	assert.NotContains(t, storedLogs[0].Other, "image_size_mismatch")
}

func TestRelayMovesRefusedImageToAnotherChannel(t *testing.T) {
	var refusals, deliveries atomic.Int32
	refusing := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		refusals.Add(1)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"error":{"message":"check the prompt, reference images and parameters","type":"invalid_request_error"}}`))
	}))
	defer refusing.Close()
	accepting := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		deliveries.Add(1)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"created":1730000100,"data":[{"url":"https://cdn.example/out.png"}]}`))
	}))
	defer accepting.Close()

	database, channel := setupRelayLoopErrorLogTestEnv(t, refusing.URL)
	common.RetryTimes = 2
	common.RelayRetryMaxElapsed = 180
	operation_setting.GetGeneralSetting().PingIntervalEnabled = false

	request := func(group string) *httptest.ResponseRecorder {
		c, recorder := newRelayImageEditContext(t, context.Background(), channel)
		common.SetContextKey(c, constant.ContextKeyTokenGroup, group)
		common.SetContextKey(c, constant.ContextKeyUsingGroup, group)
		Relay(c, types.RelayFormatOpenAIImage)
		return recorder
	}
	for idx, group := range []string{"测试", "default"} {
		recorder := request(group)
		assert.Equal(t, http.StatusBadRequest, recorder.Code)
		assert.Contains(t, recorder.Body.String(), "check the prompt, reference images and parameters")
		assert.Equal(t, int32(idx+1), refusals.Load(), "the only channel is not asked twice")
	}
	var failures []model.Log
	require.NoError(t, database.Where("type = ?", model.LogTypeError).Order("id asc").Find(&failures).Error)
	require.Len(t, failures, 2)
	assert.Contains(t, failures[0].Other, "image_request_refused")
	assert.Contains(t, failures[0].Other, "no_other_channel")

	backup := *channel
	backup.Id, backup.Name, backup.BaseURL, backup.Priority = 103, "image-backup", common.GetPointer(accepting.URL), common.GetPointer(int64(10))
	require.NoError(t, database.Create(&backup).Error)
	require.NoError(t, backup.AddAbilities(database))
	model.InitChannelCache()
	recorder := request("测试")
	assert.Equal(t, http.StatusOK, recorder.Code, recorder.Body.String())
	assert.Equal(t, int32(3), refusals.Load())
	assert.Equal(t, int32(1), deliveries.Load())
	assert.Contains(t, recorder.Body.String(), "https://cdn.example/out.png")
}

func TestRelayRecordsErrorLogWhenRetryChannelLookupFails(t *testing.T) {
	var upstreamCalls atomic.Int32
	var database *gorm.DB
	var channel *model.Channel
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if upstreamCalls.Add(1) == 1 {
			// Disable the only channel before retry selects next channel.
			require.NoError(t, database.Model(&model.Channel{}).Where("id = ?", channel.Id).Update("status", common.ChannelStatusManuallyDisabled).Error)
			require.NoError(t, database.Model(&model.Ability{}).Where("channel_id = ?", channel.Id).Update("enabled", false).Error)
			model.InitChannelCache()
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadGateway)
		_, _ = w.Write([]byte(`{"error":{"message":"Upstream service temporarily unavailable","type":"openai_error"}}`))
	}))
	defer server.Close()

	database, channel = setupRelayLoopErrorLogTestEnv(t, server.URL)
	common.RetryTimes = 2
	common.RelayRetryMaxElapsed = 180
	general := operation_setting.GetGeneralSetting()
	general.PingIntervalEnabled = false

	c, _ := newRelayImageEditContext(t, context.Background(), channel)
	Relay(c, types.RelayFormatOpenAIImage)

	assert.Equal(t, int32(1), upstreamCalls.Load())
	var storedLogs []model.Log
	require.NoError(t, database.Order("id asc").Find(&storedLogs).Error)
	require.Len(t, storedLogs, 1, "getChannel failure after retryable attempt must still persist a DB error log")
	assert.Equal(t, model.LogTypeError, storedLogs[0].Type)
	assert.Equal(t, channel.Id, storedLogs[0].ChannelId)
	assert.Equal(t, "测试", storedLogs[0].Group)
}

func TestRelayCancelsInFlightStreamAndLogs499WithoutRetry(t *testing.T) {
	var upstreamCalls atomic.Int32
	upstreamStarted := make(chan struct{})
	upstreamCanceled := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		upstreamCalls.Add(1)
		_, _ = io.Copy(io.Discard, r.Body)
		close(upstreamStarted)
		<-r.Context().Done()
		close(upstreamCanceled)
	}))
	defer server.Close()

	database, channel := setupRelayLoopErrorLogTestEnv(t, server.URL)
	common.RetryTimes = 2
	common.RelayRetryMaxElapsed = 180
	general := operation_setting.GetGeneralSetting()
	general.PingIntervalEnabled = false

	reqCtx, cancel := context.WithCancel(context.Background())
	defer cancel()
	c, _ := newRelayImageEditContext(t, reqCtx, channel)

	finished := make(chan struct{})
	go func() {
		defer close(finished)
		Relay(c, types.RelayFormatOpenAIImage)
	}()

	select {
	case <-upstreamStarted:
	case <-time.After(3 * time.Second):
		t.Fatal("upstream never received request")
	}
	cancel()

	select {
	case <-upstreamCanceled:
	case <-time.After(3 * time.Second):
		t.Fatal("upstream request was not canceled when client stopped")
	}
	select {
	case <-finished:
	case <-time.After(3 * time.Second):
		t.Fatal("Relay did not terminate promptly after client disconnect")
	}

	assert.Equal(t, int32(1), upstreamCalls.Load(), "client disconnect must not trigger retries")
	var storedLogs []model.Log
	require.NoError(t, database.Order("id asc").Find(&storedLogs).Error)
	require.Len(t, storedLogs, 1)
	assert.Equal(t, model.LogTypeError, storedLogs[0].Type)
	assert.Contains(t, storedLogs[0].Content, "status_code=499")
	assert.Contains(t, storedLogs[0].Other, "client_disconnected")
}

// The upstream answers with a task of its own. The image request has to be in
// the task log while the upstream works on it, not only once it is over.
func TestRelayLogsImageAsTaskWhileUpstreamWorks(t *testing.T) {
	const image = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
	t.Setenv("IMAGE_ARTIFACT_DIR", t.TempDir())
	previousInterval := service.UpstreamImagePollInterval
	service.UpstreamImagePollInterval = 5 * time.Millisecond
	t.Cleanup(func() { service.UpstreamImagePollInterval = previousInterval })

	for _, tc := range []struct {
		name, result        string
		native, clientGone  bool
		wantStatus          model.TaskStatus
		wantBody            string
		wantLog, wantStored int
	}{
		{name: "delivered", result: `{"status":"completed","data":[{"url":"https://cdn.example/late.png"}]}`, wantStatus: model.TaskStatusSuccess, wantBody: "https://cdn.example/late.png", wantLog: model.LogTypeConsume},
		{name: "failed", result: `{"status":"failed","error":{"message":"no capacity"}}`, wantStatus: model.TaskStatusFailure, wantBody: "temporarily unavailable", wantLog: model.LogTypeError},
		{name: "client left", result: `{"status":"completed","data":[{"b64_json":"` + image + `"}]}`, clientGone: true, wantStatus: model.TaskStatusSuccess, wantLog: model.LogTypeConsume, wantStored: 1},
		{name: "native Gemini request", result: `{"status":"completed","data":[{"b64_json":"` + image + `"}]}`, native: true, wantStatus: model.TaskStatusSuccess, wantBody: `"inlineData":{"mimeType":"image/png","data":"` + image, wantLog: model.LogTypeConsume},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var database *gorm.DB
			var orders atomic.Int32
			var running model.Task
			clientCtx, leave := context.WithCancel(context.Background())
			defer leave()
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				if r.Method == http.MethodPost {
					orders.Add(1)
					_, _ = io.WriteString(w, `{"task_id":"up-9","status":"queued","poll_url":"/v1/images/tasks/up-9"}`)
					return
				}
				if running.ID == 0 {
					assert.NoError(t, database.First(&running).Error)
					if tc.clientGone {
						leave()
					}
					_, _ = io.WriteString(w, `{"status":"processing"}`)
					return
				}
				_, _ = io.WriteString(w, tc.result)
			}))
			defer upstream.Close()

			var channel *model.Channel
			database, channel = setupRelayLoopErrorLogTestEnv(t, upstream.URL)
			require.NoError(t, database.AutoMigrate(&model.Task{}, &model.MediaRelayObject{}, &model.MediaDailyTraffic{}, &model.MediaTrafficOverride{}))
			common.RetryTimes = 0
			previousPrices := ratio_setting.ModelPrice2JSONString()
			require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{"gpt-image-2.5-sunburst":0.04,"gemini-nano-banana-3":0.04}`))
			t.Cleanup(func() { require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(previousPrices)) })

			var c *gin.Context
			var recorder *httptest.ResponseRecorder
			format := types.RelayFormat(types.RelayFormatOpenAIImage)
			if tc.native {
				channel.Type, channel.Models = constant.ChannelTypeNewAPI, "gemini-nano-banana-3"
				c, recorder = newRelayGeminiVertexContext(t, clientCtx, channel)
				format = types.RelayFormatGemini
			} else {
				c, recorder = newRelayImageEditContext(t, clientCtx, channel)
				c.Request.Body = io.NopCloser(strings.NewReader(`{"model":"gpt-image-2.5-sunburst","prompt":"make car brighter"}`))
			}
			Relay(c, format)

			assert.Equal(t, int32(1), orders.Load())
			assert.Equal(t, model.TaskStatus(model.TaskStatusInProgress), running.Status)
			assert.Equal(t, channel.Id, running.ChannelId)
			assert.Equal(t, "up-9", running.PrivateData.UpstreamTaskID)
			assert.Zero(t, running.Quota, "an interrupted request must not be refunded twice")

			var tasks []model.Task
			require.NoError(t, database.Find(&tasks).Error)
			require.Len(t, tasks, 1)
			task := tasks[0]
			assert.Equal(t, "img_"+c.GetString(common.RequestIdKey), task.TaskID)
			assert.Equal(t, tc.wantStatus, task.Status)
			assert.Equal(t, tc.clientGone, task.Status == model.TaskStatusSuccess && task.ResultRetrievable())
			assert.Contains(t, recorder.Body.String(), tc.wantBody)
			if tc.wantStatus == model.TaskStatusSuccess {
				assert.Positive(t, task.Quota)
			} else {
				assert.Zero(t, task.Quota)
				assert.Contains(t, task.FailReason, "temporarily unavailable")
			}
			result, err := service.ParseOpenAIImageTaskResult(&task)
			require.NoError(t, err)
			if tc.wantStored > 0 {
				require.NotNil(t, result)
				assert.Len(t, result.Images, tc.wantStored)
			} else {
				assert.Nil(t, result, "a delivered image is not stored again")
			}

			var entry model.Log
			require.NoError(t, database.Where("type = ?", tc.wantLog).Last(&entry).Error)
			assert.Contains(t, entry.Other, `"image_task_id":"`+task.TaskID+`"`)
			assert.Contains(t, entry.Other, `"upstream_async":true`)
			assert.Contains(t, entry.Other, `"upstream_task_id":"up-9"`)
			assert.Equal(t, tc.wantStatus == model.TaskStatusFailure, strings.Contains(entry.Other, "no capacity"), "administrators see the upstream's own words")
		})
	}
}

func TestImageTaskProgressDatabaseMatrix(t *testing.T) {
	service.InitHttpClient()
	oldInterval := service.UpstreamImagePollInterval
	service.UpstreamImagePollInterval = 0
	t.Cleanup(func() { service.UpstreamImagePollInterval = oldInterval })
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			dsn := os.Getenv(dialect.env)
			if dialect.env != "" && dsn == "" {
				t.Skipf("%s not configured", dialect.env)
			}
			db := modelManagementDB(t, dialect.kind, dsn)
			require.NoError(t, db.AutoMigrate(&model.Task{}))
			task := &model.Task{TaskID: "img_progress", Platform: constant.TaskPlatformOpenAIImage, Status: model.TaskStatusInProgress, ChannelId: 7, Group: "first", Quota: 120, Progress: "10%"}
			require.NoError(t, task.InsertWithContext(t.Context()))
			var polls atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				if polls.Add(1) == 1 {
					_, _ = io.WriteString(w, `{"status":"running","progress":0.55}`)
					return
				}
				_, _ = io.WriteString(w, `{"status":"failed","error":{"code":"unavailable","message":"no capacity"}}`)
			}))
			defer server.Close()
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil)
			common.SetContextKey(c, constant.ContextKeyAsyncImageTaskId, task.TaskID)
			common.SetContextKey(c, constant.ContextKeyUpstreamRequestOrigin, server.URL)
			common.SetContextKey(c, constant.ContextKeyUsingGroup, "first")
			follow := func() {
				resp := &http.Response{StatusCode: http.StatusAccepted, Header: http.Header{"Location": {"/job"}}, Body: io.NopCloser(strings.NewReader(`{"status":"queued","task_id":"job-12"}`))}
				_, apiErr := service.FollowUpstreamImageTask(c, nil, resp)
				require.NotNil(t, apiErr)
				assert.Equal(t, "unavailable", string(apiErr.GetErrorCode()))
			}
			follow()
			var running model.Task
			require.NoError(t, db.First(&running, task.ID).Error)
			assert.Equal(t, "55%", running.Progress)
			assert.Equal(t, "job-12", running.PrivateData.UpstreamTaskID)
			assert.Equal(t, 120, running.Quota)
			task.ChannelId, task.Group = 8, "second"
			updated, err := task.UpdateWithStatus(model.TaskStatusInProgress)
			require.NoError(t, err)
			require.True(t, updated)
			task.Progress, task.Status, task.Quota = "100%", model.TaskStatusSuccess, 90
			updated, err = task.UpdateWithStatus(model.TaskStatusInProgress)
			require.NoError(t, err)
			require.True(t, updated)
			follow()
			var final model.Task
			require.NoError(t, db.First(&final, task.ID).Error)
			assert.EqualValues(t, model.TaskStatusSuccess, final.Status)
			assert.Empty(t, final.PrivateData.UpstreamTaskID)
			assert.Equal(t, "second", final.Group)
			assert.Equal(t, 8, final.ChannelId)
			assert.Equal(t, "100%", final.Progress)
			assert.Equal(t, 90, final.Quota)
		})
	}
}

func TestImageTaskFailureSwitchesOnceWithoutExposingTheFirstAttempt(t *testing.T) {
	previousInterval := service.UpstreamImagePollInterval
	service.UpstreamImagePollInterval = 0
	t.Cleanup(func() { service.UpstreamImagePollInterval = previousInterval })
	for _, async := range []bool{false, true} {
		t.Run(fmt.Sprintf("async=%t", async), func(t *testing.T) {
			var submissions, queries, deliveries atomic.Int32
			primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				if r.Method == http.MethodPost {
					submissions.Add(1)
					w.WriteHeader(http.StatusAccepted)
					_, _ = io.WriteString(w, `{"task_id":"job-9","status":"queued","poll_url":"/job/9?signature=do-not-log"}`)
					return
				}
				if queries.Add(1) == 1 {
					_, _ = io.WriteString(w, `{"status":"running","progress":60}`)
					return
				}
				_, _ = io.WriteString(w, `{"status":"failed","error":{"message":"worker has no capacity","code":"capacity_exhausted","type":"worker_error"}}`)
			}))
			defer primary.Close()
			db, channel := setupRelayLoopErrorLogTestEnv(t, primary.URL)
			require.NoError(t, db.AutoMigrate(&model.Task{}, &model.MediaRelayObject{}, &model.MediaDailyTraffic{}, &model.MediaTrafficOverride{}, &model.QuotaData{}, &model.Option{}))
			common.RetryTimes = 2
			oldPrices := ratio_setting.ModelPrice2JSONString()
			require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{"gpt-image-2.5-sunburst":0.04}`))
			t.Cleanup(func() { require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(oldPrices)) })
			backup := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				deliveries.Add(1)
				var running model.Task
				if assert.NoError(t, db.First(&running).Error) {
					assert.EqualValues(t, model.TaskStatusInProgress, running.Status)
					assert.Equal(t, 103, running.ChannelId)
					assert.Empty(t, running.PrivateData.UpstreamTaskID)
				}
				w.Header().Set("Content-Type", "application/json")
				_, _ = io.WriteString(w, `{"data":[{"url":"https://cdn.example/final.png"}]}`)
			}))
			defer backup.Close()
			peer := *channel
			peer.Id, peer.Name, peer.BaseURL, peer.Priority = 103, "backup", &backup.URL, common.GetPointer(int64(10))
			require.NoError(t, db.Create(&peer).Error)
			require.NoError(t, peer.AddAbilities(db))
			model.InitChannelCache()
			c, recorder := newRelayImageEditContext(t, context.Background(), channel)
			c.Request.Body = io.NopCloser(strings.NewReader(`{"model":"gpt-image-2.5-sunburst","prompt":"a dot"}`))
			defer common.CleanupBodyStorage(c)
			if async {
				c.Request.Header.Set("X-Async", "true")
				RelayAsyncImage(c)
				assert.Contains(t, recorder.Body.String(), `"status":"queued"`)
				ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
				defer cancel()
				require.NoError(t, ShutdownAsyncImageTasks(ctx))
			} else {
				Relay(c, types.RelayFormatOpenAIImage)
				assert.Contains(t, recorder.Body.String(), "final.png")
			}
			assert.Equal(t, http.StatusOK, recorder.Code)
			assert.NotContains(t, recorder.Body.String(), "worker")
			assert.EqualValues(t, 1, submissions.Load())
			assert.EqualValues(t, 2, queries.Load())
			assert.EqualValues(t, 1, deliveries.Load())
			var tasks []model.Task
			require.NoError(t, db.Find(&tasks).Error)
			require.Len(t, tasks, 1)
			assert.EqualValues(t, model.TaskStatusSuccess, tasks[0].Status)
			assert.Equal(t, peer.Id, tasks[0].ChannelId)
			assert.Empty(t, tasks[0].PrivateData.UpstreamTaskID)
			var logs []model.Log
			require.NoError(t, db.Find(&logs).Error)
			require.Len(t, logs, 1)
			assert.Equal(t, model.LogTypeConsume, logs[0].Type)
			assert.Equal(t, peer.Id, logs[0].ChannelId)
			assert.Positive(t, logs[0].Quota)
			assert.Equal(t, logs[0].Quota, tasks[0].Quota)
			assert.Contains(t, logs[0].Other, "capacity_exhausted")
			assert.Contains(t, logs[0].Other, "worker_error")
			assert.Contains(t, logs[0].Other, "worker has no capacity")
			assert.Contains(t, logs[0].Other, "job-9")
			assert.NotContains(t, logs[0].Other, "do-not-log")
			public, total, err := model.GetUserLogs(1, model.LogFilter{}, 0, 10)
			require.NoError(t, err)
			require.EqualValues(t, 1, total)
			require.Len(t, public, 1)
			assert.Contains(t, public[0].Other, tasks[0].TaskID)
			for _, internal := range []string{"admin_info", "request_policy", "job-9", "capacity_exhausted", "worker has no capacity"} {
				assert.NotContains(t, public[0].Other, internal)
			}
		})
	}
}

func TestAcceptedImageChainTransportFailureDoesNotResubmit(t *testing.T) {
	db, _ := setupRelayLoopErrorLogTestEnv(t, "https://unused.example")
	require.NoError(t, db.AutoMigrate(&model.Task{}, &model.MediaRelayObject{}, &model.MediaDailyTraffic{}, &model.MediaTrafficOverride{}, &model.QuotaData{}, &model.Option{}))
	common.RetryTimes = 1
	oldPrices := ratio_setting.ModelPrice2JSONString()
	require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{"kolors-4-0":0.04}`))
	t.Cleanup(func() { require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(oldPrices)) })
	var primary *model.Channel
	for i := range 2 {
		ch := &model.Channel{Id: 830 + i, Name: fmt.Sprintf("images-%d", i), Status: common.ChannelStatusEnabled,
			Type: constant.ChannelTypeTaskPlugin, Key: "fixture", Group: "测试", Models: "kolors-4-0",
			BaseURL: common.GetPointer(fmt.Sprintf("https://media%d.example", i)), Priority: common.GetPointer(int64(20 - 10*i))}
		ch.SetSetting(dto.ChannelSettings{TaskPluginKey: "manxiaobai-image"})
		require.NoError(t, db.Create(ch).Error)
		require.NoError(t, ch.AddAbilities(db))
		if i == 0 {
			primary = ch
		}
	}
	model.InitChannelCache()
	client, err := service.GetHttpClientWithProxy("")
	require.NoError(t, err)
	previous := client.Transport
	t.Cleanup(func() { client.Transport = previous })
	var calls []string
	client.Transport = emailHTTPTransport(func(r *http.Request) (*http.Response, error) {
		calls = append(calls, r.Method+" "+r.URL.Host)
		if len(calls) == 1 {
			return &http.Response{Request: r, StatusCode: http.StatusAccepted, Header: http.Header{"Content-Type": {"application/json"}},
				Body: io.NopCloser(strings.NewReader(`{"id":"order-9","status":"queued"}`))}, nil
		}
		return nil, context.DeadlineExceeded
	})
	c, _ := newRelayImageEditContext(t, t.Context(), primary)
	defer common.CleanupBodyStorage(c)
	common.SetContextKey(c, constant.ContextKeyOriginalModel, primary.Models)
	c.Request.Body = io.NopCloser(strings.NewReader(`{"model":"kolors-4-0","prompt":"a dot"}`))
	require.Nil(t, middleware.SetupContextForSelectedChannel(c, primary, primary.Models))
	Relay(c, types.RelayFormatOpenAIImage)
	require.NoError(t, service.WaitPendingBillingRefunds(t.Context()))
	require.Equal(t, []string{"POST media0.example", "GET media0.example"}, calls)
}

func TestRelayDoesNotDoubleOrderWhenAcceptedAsyncTaskIsUnqueryable(t *testing.T) {
	var primaryCalls, backupCalls atomic.Int32
	primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		primaryCalls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusAccepted)
		_, _ = io.WriteString(w, `{"status":"reconciling","safe_to_retry":false,"status_url":"https://elsewhere.invalid/v1/images/tasks/99"}`)
	}))
	defer primary.Close()
	backup := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		backupCalls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"created":1730000100,"data":[{"url":"https://cdn.example/dup.png"}]}`)
	}))
	defer backup.Close()

	database, channel := setupRelayLoopErrorLogTestEnv(t, primary.URL)
	require.NoError(t, database.AutoMigrate(&model.Task{}))
	backupCh := *channel
	backupCh.Id, backupCh.Name, backupCh.BaseURL, backupCh.Priority = 103, "backup-image", common.GetPointer(backup.URL), common.GetPointer(int64(10))
	require.NoError(t, database.Create(&backupCh).Error)
	require.NoError(t, backupCh.AddAbilities(database))
	model.InitChannelCache()

	common.RetryTimes = 2
	c, recorder := newRelayImageEditContext(t, context.Background(), channel)
	c.Request.Body = io.NopCloser(strings.NewReader(`{"model":"gpt-image-2.5-sunburst","prompt":"no double order"}`))
	Relay(c, types.RelayFormatOpenAIImage)

	assert.Equal(t, int32(1), primaryCalls.Load())
	assert.Zero(t, backupCalls.Load(), "accepted upstream async task must not retry onto backup channel")
	assert.Equal(t, http.StatusBadGateway, recorder.Code)
}

func TestImageBudgetRejectionDiagnostics(t *testing.T) {
	require.NoError(t, i18n.Init())
	prevDisable, prevEnable := common.AutomaticDisableChannelEnabled, common.AutomaticEnableChannelEnabled
	t.Cleanup(func() {
		common.AutomaticDisableChannelEnabled, common.AutomaticEnableChannelEnabled = prevDisable, prevEnable
	})
	oldLogging := constant.ErrorLogEnabled
	constant.ErrorLogEnabled = true
	t.Cleanup(func() { constant.ErrorLogEnabled = oldLogging })
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env)
			}
			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			require.NoError(t, db.AutoMigrate(&model.Log{}, &model.SystemTask{}))
			ch := &model.Channel{Id: 224, Type: constant.ChannelTypeOpenAI, Key: "test", Name: "budget-test",
				BaseURL: common.GetPointer("https://budget.invalid"), Models: "moss-image-sft-1.0", Group: "default", Status: common.ChannelStatusEnabled}
			require.NoError(t, db.Create(ch).Error)
			require.NoError(t, ch.AddAbilities(db))
			cfg := operation_setting.GetUpstreamBalanceSettingSnapshot()
			previous, err := cfg.ToOptionMap()
			require.NoError(t, err)
			t.Cleanup(func() {
				require.NoError(t, model.UpdateOptionsBulk(previous))
				model.ClearManualSpentCache()
			})
			cfg.Sites = map[string]operation_setting.UpstreamBalanceSiteConfig{ch.UpstreamSiteKey(): {ProviderType: "manual", ManualBalanceCNY: common.GetPointer(0.0)}}
			options, err := cfg.ToOptionMap()
			require.NoError(t, err)
			require.NoError(t, model.UpdateOptionsBulk(options))
			engine := gin.New()
			engine.POST("/v1/images/generations", middleware.RequestId(), func(c *gin.Context) {
				c.Set("id", 1)
				c.Set("token_id", 11)
				common.SetContextKey(c, constant.ContextKeyUsingGroup, "default")
			}, middleware.Distribute(), func(c *gin.Context) {
				t.Error("a stopped channel must not receive a submission")
			})
			for _, state := range []struct{ cached, auto bool }{{false, false}, {true, false}, {true, true}, {false, true}} {
				common.MemoryCacheEnabled = state.cached
				common.AutomaticDisableChannelEnabled, common.AutomaticEnableChannelEnabled = state.auto, true
				model.InitChannelCache()
				model.ReconcileManualBalances()
				current, err := model.CacheGetChannel(ch.Id)
				require.NoError(t, err)
				require.Equal(t, state.auto, current.DisabledForBalance())
				if state.auto {
					require.Equal(t, model.ChannelStatusReasonSiteBudget, current.GetOtherInfo()["status_reason"])
					summary := testChannelForHealthCheckWithOptions(t.Context(), current, 1, true, false, 0, true, nil)
					require.Zero(t, summary.Tested)
					require.False(t, model.UpdateChannelStatus(ch.Id, ch.Key, common.ChannelStatusEnabled, ""))
					require.False(t, model.UpdateChannelStatus(ch.Id, "", common.ChannelStatusEnabled, ""), "a late successful single-key fallback probe has no key")
					model.InitChannelCache()
				}
				w := httptest.NewRecorder()
				r := httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(`{"model":"moss-image-sft-1.0","prompt":"test"}`))
				r.Header.Set("Content-Type", "application/json")
				engine.ServeHTTP(w, r)
				require.Equal(t, http.StatusServiceUnavailable, w.Code)
				assert.NotContains(t, w.Body.String(), "upstream_budget_exhausted")
				var logs []model.Log
				require.NoError(t, db.Where("request_id = ?", w.Header().Get(common.RequestIdKey)).Find(&logs).Error)
				require.Len(t, logs, 1)
				assert.Equal(t, model.LogTypeError, logs[0].Type)
				assert.Zero(t, logs[0].Quota)
				assert.Zero(t, logs[0].ChannelId)
				assert.Contains(t, logs[0].Other, `"reason":"upstream_budget_exhausted"`)
				assert.Contains(t, logs[0].Other, `"channel_id":224`)
				assert.NotContains(t, logs[0].Other, "budget.invalid")
			}
			public, total, err := model.GetUserLogs(1, model.LogFilter{}, 0, 10)
			require.NoError(t, err)
			require.EqualValues(t, 4, total)
			for _, entry := range public {
				assert.NotContains(t, entry.Other, "upstream_budget_exhausted")
				assert.NotContains(t, entry.Other, "channel_id")
			}
			backup := *ch
			backup.Id, backup.BaseURL = 225, common.GetPointer("https://backup.invalid")
			backup.Priority = common.GetPointer(int64(1))
			require.NoError(t, db.Create(&backup).Error)
			require.NoError(t, backup.AddAbilities(db))
			for _, cached := range []bool{false, true} {
				common.MemoryCacheEnabled = cached
				model.InitChannelCache()
				selected, err := model.GetRandomSatisfiedChannel(ch.Group, ch.Models, 0, nil)
				require.NoError(t, err)
				require.NotNil(t, selected)
				require.Equal(t, backup.Id, selected.Id)
			}
			cfg.Sites[ch.UpstreamSiteKey()] = operation_setting.UpstreamBalanceSiteConfig{ProviderType: "manual", ManualBalanceCNY: common.GetPointer(1.0)}
			options, err = cfg.ToOptionMap()
			require.NoError(t, err)
			require.NoError(t, model.UpdateOptionsBulk(options))
			common.AutomaticEnableChannelEnabled = false
			model.ReconcileManualBalances()
			current, err := model.CacheGetChannel(ch.Id)
			require.NoError(t, err)
			require.True(t, current.DisabledForBalance())
			common.AutomaticEnableChannelEnabled = true
			model.ReconcileManualBalances()
			current, err = model.CacheGetChannel(ch.Id)
			require.NoError(t, err)
			require.Equal(t, common.ChannelStatusEnabled, current.Status)
			require.NoError(t, model.RecordUpstreamManualCost(ch.UpstreamSiteKey(), ch.Id, 1))
			current, err = model.CacheGetChannel(ch.Id)
			require.NoError(t, err)
			require.True(t, current.DisabledForBalance())
			require.NoError(t, model.RecordUpstreamManualCost(ch.UpstreamSiteKey(), ch.Id, -1))
			current, err = model.CacheGetChannel(ch.Id)
			require.NoError(t, err)
			require.Equal(t, common.ChannelStatusEnabled, current.Status)
		})
	}
}

func TestMiddlewareRejectionsWriteDBErrorLogsForAuthenticatedUsersOnly(t *testing.T) {
	database, _ := setupRelayLoopErrorLogTestEnv(t, "http://127.0.0.1:1")
	require.NoError(t, database.Model(&model.User{}).Where("id = ?", 1).Update("group", "default").Error)
	require.NoError(t, database.Model(&model.Token{}).Where("id = ?", 11).Update("group", "default").Error)
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default","测试":"测试"}`))

	router := gin.New()
	router.POST("/v1/images/edits", func(c *gin.Context) {
		c.Set("id", 1)
		c.Set("token_id", 11)
		c.Set("token_name", "测试")
		common.SetContextKey(c, constant.ContextKeyUsingGroup, "default")
		c.Next()
	}, middleware.Distribute(), func(c *gin.Context) { c.Status(http.StatusOK) })

	// 1. Authenticated request for unconfigured model -> 404 logged to DB with group + model + token.
	w1 := httptest.NewRecorder()
	r1 := httptest.NewRequest(http.MethodPost, "/v1/images/edits", strings.NewReader(`{"model":"gpt-image-2.5-sunburst"}`))
	r1.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(w1, r1)
	assert.Equal(t, http.StatusNotFound, w1.Code)

	var logs []model.Log
	require.NoError(t, database.Order("id asc").Find(&logs).Error)
	require.Len(t, logs, 1)
	assert.Equal(t, model.LogTypeError, logs[0].Type)
	assert.Equal(t, 11, logs[0].TokenId)
	assert.Equal(t, "测试", logs[0].TokenName)
	assert.Equal(t, "default", logs[0].Group)
	assert.Equal(t, "gpt-image-2.5-sunburst", logs[0].ModelName)
	assert.Contains(t, logs[0].Content, "status_code=404")
	assert.Contains(t, logs[0].Content, "default")
	assert.Contains(t, logs[0].Other, `"request_path":"/v1/images/edits"`)

	// 2. Unauthenticated 401 token rejection -> must NOT write DB error log.
	anonRouter := gin.New()
	anonRouter.GET("/v1/models", middleware.TokenAuth(), func(c *gin.Context) { c.Status(http.StatusOK) })
	w2 := httptest.NewRecorder()
	r2 := httptest.NewRequest(http.MethodGet, "/v1/models", nil)
	r2.Header.Set("Authorization", "Bearer sk-invalid-token-xyz")
	anonRouter.ServeHTTP(w2, r2)
	assert.Equal(t, http.StatusUnauthorized, w2.Code)
	require.NoError(t, database.Find(&logs).Error)
	assert.Len(t, logs, 1, "unauthenticated 401 scanner traffic must not spam logs table")
}
