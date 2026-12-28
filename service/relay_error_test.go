package service

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/system_setting"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestShouldRetryRelayErrorHonorsChannelPinOnChannelError(t *testing.T) {
	err := types.NewError(errors.New("channel failed"), types.ErrorCodeChannelNoAvailableKey)
	for _, test := range []struct {
		name      string
		pin       *dto.ChannelPin
		wantRetry bool
	}{
		{name: "unrestricted channel error", wantRetry: true},
		{
			name: "single attempt pin suppresses channel error retry",
			pin: &dto.ChannelPin{
				ChannelId: 1, Source: dto.PinSourceToken, Rank: dto.PinRankToken, RetryMode: dto.PinRetrySingleAttempt,
			},
			wantRetry: false,
		},
		{
			name: "origin task pin permits retry on the same channel",
			pin: &dto.ChannelPin{
				ChannelId: 1, Source: dto.PinSourceOriginTask, Rank: dto.PinRankOriginTask, RetryMode: dto.PinRetrySameChannel,
			},
			wantRetry: true,
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			if test.pin != nil {
				GetChannelConstraints(c).AddPin(*test.pin)
			}
			assert.Equal(t, test.wantRetry, ShouldRetryRelayError(c, err, 1))
		})
	}
}

func TestProcessChannelErrorMasksDisableReasonAndNotification(t *testing.T) {
	previousDB, previousType := model.DB, common.MainDatabaseType()
	previousCache, previousRedis := common.MemoryCacheEnabled, common.RedisEnabled
	previousAutoDisable, previousErrorLog := common.AutomaticDisableChannelEnabled, constant.ErrorLogEnabled
	previousNotifyLimit := constant.NotifyLimitCount
	previousClient, previousWorker := httpClient, system_setting.WorkerUrl
	fetch := system_setting.GetFetchSetting()
	previousFetch := *fetch
	monitorSetting := operation_setting.GetMonitorSetting()
	previousMonitor := *monitorSetting
	ResetChannelNotifyCooldownForTest()
	ResetChannelAlertDigestStateForTest()
	t.Cleanup(func() {
		model.DB = previousDB
		common.SetMainDatabaseType(previousType)
		common.MemoryCacheEnabled, common.RedisEnabled = previousCache, previousRedis
		common.AutomaticDisableChannelEnabled, constant.ErrorLogEnabled = previousAutoDisable, previousErrorLog
		constant.NotifyLimitCount = previousNotifyLimit
		httpClient, system_setting.WorkerUrl = previousClient, previousWorker
		*fetch = previousFetch
		*monitorSetting = previousMonitor
		ResetChannelNotifyCooldownForTest()
		ResetChannelAlertDigestStateForTest()
	})
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := database.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	require.NoError(t, database.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.User{}))
	model.DB = database
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	common.MemoryCacheEnabled, common.RedisEnabled = false, false
	common.AutomaticDisableChannelEnabled, constant.ErrorLogEnabled = true, false
	constant.NotifyLimitCount = 10
	channel := &model.Channel{Name: "relay-review", Key: "fixture-key", Type: 1, Status: common.ChannelStatusEnabled, Group: "default", Models: "test-model"}
	require.NoError(t, channel.Insert())
	notifications := make(chan []byte, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		notifications <- body
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(server.Close)
	httpClient, system_setting.WorkerUrl = server.Client(), ""
	fetch.EnableSSRFProtection = false
	monitorSetting.ChannelNotifyOnlyCritical = false
	monitorSetting.ChannelNotifyOnEnable = true
	monitorSetting.ChannelNotifyCooldownMinutes = 0
	monitorSetting.ChannelNotifyGraceMinutes = 0
	settings, err := common.Marshal(kitdto.UserSetting{NotifyType: kitdto.NotifyTypeWebhook, WebhookUrl: server.URL})
	require.NoError(t, err)
	root := &model.User{Username: "notification-test-root", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Setting: string(settings)}
	require.NoError(t, database.Create(root).Error)
	notifyKey := fmt.Sprintf("%d:%s:%s", root.Id, formatNotifyType(channel.Id, common.ChannelStatusAutoDisabled), time.Now().Format("2006010215"))
	notifyLimitStore.Delete(notifyKey)
	t.Cleanup(func() { notifyLimitStore.Delete(notifyKey) })
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, "https://private.example.com")
	apiErr := types.NewErrorWithStatusCode(errors.New("upstream https://private.example.com/path?token=review-token api_key:review-secret"), types.ErrorCodeChannelNoAvailableKey, http.StatusUnauthorized)
	ProcessChannelError(c, types.ChannelError{ChannelId: channel.Id, ChannelName: channel.Name, AutoBan: true}, apiErr, nil)
	var notification WebhookPayload
	select {
	case payload := <-notifications:
		require.NoError(t, common.Unmarshal(payload, &notification))
	case <-time.After(5 * time.Second):
		t.Fatal("automatic channel-disable notification was not delivered")
	}
	loaded, err := model.GetChannelById(channel.Id, true)
	require.NoError(t, err)
	assert.Equal(t, common.ChannelStatusAutoDisabled, loaded.Status)
	wantReason := "status_code=401, upstream https://***.com/***?token=*** api_key:***"
	assert.Equal(t, wantReason, loaded.GetOtherInfo()["status_reason"])
	assert.Contains(t, notification.Content, wantReason)
	assert.NotContains(t, notification.Content, "review-token")
	assert.NotContains(t, notification.Content, "review-secret")
	assert.Equal(t, http.StatusUnauthorized, apiErr.StatusCode)
}

// Only addresses the admin configured are masked: a channel on the base URL
// new-api presets reaches a public official endpoint, and so do adaptors that
// build official endpoints themselves.
func TestUpstreamAddressesMaskOnlyConfiguredAddresses(t *testing.T) {
	for _, tc := range []struct {
		name        string
		channelType int
		baseURL     string
		origin      string
		proxyEnv    string
		message     string
		want        string
	}{
		{
			name:        "preset base URL stays readable",
			channelType: constant.ChannelTypeAnthropic,
			baseURL:     "https://api.anthropic.com",
			origin:      "https://api.anthropic.com",
			message:     "request to https://api.anthropic.com/v1/messages failed, see https://platform.claude.com/docs/en/build-with-claude/task-budgets",
			want:        "request to https://api.anthropic.com/v1/messages failed, see https://platform.claude.com/docs/en/build-with-claude/task-budgets",
		},
		{
			name:        "official endpoint built by the adaptor stays readable",
			channelType: constant.ChannelTypeVertexAi,
			origin:      "https://us-central1-aiplatform.googleapis.com",
			message:     "request to https://us-central1-aiplatform.googleapis.com/v1/projects failed",
			want:        "request to https://us-central1-aiplatform.googleapis.com/v1/projects failed",
		},
		{
			name:        "configured base URL is masked",
			channelType: constant.ChannelTypeOpenAI,
			baseURL:     "https://relay.private.example",
			origin:      "https://relay.private.example",
			message:     "request to https://relay.private.example/v1/chat/completions failed",
			want:        "request to https://***.example/***/***/*** failed",
		},
		{
			name:        "absolute Advanced Custom route is masked",
			channelType: constant.ChannelTypeAdvancedCustom,
			origin:      "https://route.private.example",
			message:     "dial tcp: lookup route.private.example: no such host",
			want:        "dial tcp: lookup ***.***.example: no such host",
		},
		{
			name:        "environment proxy is masked on a preset channel",
			channelType: constant.ChannelTypeAnthropic,
			baseURL:     "https://api.anthropic.com",
			proxyEnv:    "http://egress.private.invalid:8080",
			message:     "proxyconnect tcp: dial tcp: lookup egress.private.invalid: no such host",
			want:        "proxyconnect tcp: dial tcp: lookup ***.***.invalid: no such host",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("HTTPS_PROXY", tc.proxyEnv)
			t.Setenv("HTTP_PROXY", "")
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			common.SetContextKey(c, constant.ContextKeyChannelType, tc.channelType)
			common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, tc.baseURL)
			common.SetContextKey(c, constant.ContextKeyUpstreamRequestOrigin, tc.origin)
			apiErr := types.NewErrorWithStatusCode(errors.New(tc.message), types.ErrorCodeBadResponseStatusCode, http.StatusBadGateway)

			assert.Equal(t, tc.want, apiErr.ToOpenAIError(common.UpstreamAddresses(c)...).Message)
		})
	}
}

func TestDecideRelayRetryReasons(t *testing.T) {
	upstream := func(status int) *types.NewAPIError {
		return types.NewOpenAIError(errors.New("upstream"), types.ErrorCodeBadResponseStatusCode, status)
	}
	for _, tc := range []struct {
		name    string
		err     *types.NewAPIError
		retries int
		setup   func(*gin.Context)
		want    PolicyDecision
	}{
		{name: "retry status matched", err: upstream(http.StatusTooManyRequests), retries: 1, want: PolicyDecision{Action: "retry", Reason: "retry_status_matched", Source: "global"}},
		{name: "status outside retry rules", err: upstream(http.StatusBadRequest), retries: 1, want: PolicyDecision{Action: "stop", Reason: "status_not_retryable", Source: "global"}},
		{name: "attempt budget exhausted", err: upstream(http.StatusTooManyRequests), retries: 0, want: PolicyDecision{Action: "stop", Reason: "attempt_budget_exhausted", Source: "global"}},
		{name: "always skipped status", err: upstream(http.StatusGatewayTimeout), retries: 1, want: PolicyDecision{Action: "stop", Reason: "system_retry_exclusion", Source: "system"}},
		{name: "image reply interrupted", err: types.NewOpenAIError(io.ErrUnexpectedEOF, types.ErrorCodeReadResponseBodyFailed, 502), retries: 1, setup: func(c *gin.Context) {
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil)
		}, want: PolicyDecision{Action: "stop", Reason: "image_retry_blocked", Source: "upstream"}},
		{name: "native image reply interrupted", err: types.NewOpenAIError(io.ErrUnexpectedEOF, types.ErrorCodeReadResponseBodyFailed, 502), retries: 1, setup: func(c *gin.Context) {
			c.Set("original_model", "gemini-nano-banana-3")
		}, want: PolicyDecision{Action: "stop", Reason: "image_retry_blocked", Source: "upstream"}},
		{name: "chat read errors keep normal retry rules", err: types.NewOpenAIError(io.ErrUnexpectedEOF, types.ErrorCodeReadResponseBodyFailed, 502), retries: 1, setup: func(c *gin.Context) {
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		}, want: PolicyDecision{Action: "retry", Reason: "retry_status_matched", Source: "global"}},
		{name: "image upstream 504 retries", err: upstream(http.StatusGatewayTimeout), retries: 1, setup: func(c *gin.Context) {
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil)
		}, want: PolicyDecision{Action: "retry", Reason: "image_upstream_timeout", Source: "system"}},
		{name: "native image upstream 524 retries", err: upstream(524), retries: 1, setup: func(c *gin.Context) {
			c.Set("original_model", "gemini-nano-banana-3")
		}, want: PolicyDecision{Action: "retry", Reason: "image_upstream_timeout", Source: "system"}},
		{name: "image upstream 504 respects skip retry", err: types.NewOpenAIError(errors.New("poll timeout"), types.ErrorCodeBadResponseStatusCode, http.StatusGatewayTimeout, types.ErrOptionWithSkipRetry()), retries: 1, setup: func(c *gin.Context) {
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil)
		}, want: PolicyDecision{Action: "stop", Reason: "non_retryable_error", Source: "system"}},
		{name: "image upstream 504 respects time budget", err: upstream(http.StatusGatewayTimeout), retries: 1, setup: func(c *gin.Context) {
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil)
			common.SetContextKey(c, constant.ContextKeyRequestStartTime, time.Now().Add(-400*time.Second))
		}, want: PolicyDecision{Action: "stop", Reason: "retry_time_budget_exhausted", Source: "global"}},
		{name: "success status never retries", err: upstream(http.StatusOK), retries: 1, want: PolicyDecision{Action: "stop", Reason: "system_retry_exclusion", Source: "system"}},
		{name: "skip retry error", err: types.NewErrorWithStatusCode(errors.New("local"), types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry()), retries: 1, want: PolicyDecision{Action: "stop", Reason: "non_retryable_error", Source: "system"}},
		{name: "channel error retries without budget", err: types.NewError(errors.New("no key"), types.ErrorCodeChannelNoAvailableKey), retries: 0, want: PolicyDecision{Action: "retry", Reason: "channel_error", Source: "system"}},
		{name: "single attempt pin", err: upstream(http.StatusTooManyRequests), retries: 1, setup: func(c *gin.Context) {
			GetChannelConstraints(c).AddPin(dto.ChannelPin{ChannelId: 1, Source: dto.PinSourceToken, Rank: dto.PinRankToken, RetryMode: dto.PinRetrySingleAttempt})
		}, want: PolicyDecision{Action: "stop", Reason: "pinned_channel", Source: "channel_constraint"}},
		{name: "strict session", err: upstream(http.StatusTooManyRequests), retries: 1, setup: func(c *gin.Context) {
			c.Set(ginKeyChannelAffinitySkipRetry, true)
			RequestPolicy(c).SessionModeSource = "global"
		}, want: PolicyDecision{Action: "stop", Reason: "strict_session", Source: "global"}},
		{name: "nil error", retries: 1, want: PolicyDecision{Action: "stop", Reason: "request_completed", Source: "system"}},
		{name: "image request refused by one upstream", err: upstream(http.StatusBadRequest), retries: 1, setup: func(c *gin.Context) {
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil)
		}, want: PolicyDecision{Action: "retry", Reason: "image_request_refused", Source: "system"}},
		{name: "native image request refused by one upstream", err: upstream(http.StatusBadRequest), retries: 1, setup: func(c *gin.Context) {
			c.Set("original_model", "gemini-nano-banana-3")
		}, want: PolicyDecision{Action: "retry", Reason: "image_request_refused", Source: "system"}},
		{name: "image content refused", err: types.NewOpenAIError(errors.New("rejected by the safety system"), types.ErrorCodeBadResponseStatusCode, http.StatusBadRequest), retries: 1, setup: func(c *gin.Context) {
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil)
		}, want: PolicyDecision{Action: "stop", Reason: "status_not_retryable", Source: "global"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			if tc.setup != nil {
				tc.setup(c)
			}
			decision := DecideRelayRetry(c, tc.err, tc.retries)
			assert.Equal(t, tc.want, decision)
			assert.Equal(t, tc.want.Action == "retry", ShouldRetryRelayError(c, tc.err, tc.retries))
		})
	}
}

func TestRequestPolicyEventsReachLogAdminInfo(t *testing.T) {
	previousAutoDisable := common.AutomaticDisableChannelEnabled
	common.AutomaticDisableChannelEnabled = true
	t.Cleanup(func() { common.AutomaticDisableChannelEnabled = previousAutoDisable })
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	c.Set("auto_ban", true)
	c.Set("channel_id", 7)
	state := RequestPolicy(c)
	state.BeginAttempt(&model.Channel{Id: 7}, "default")
	apiErr := types.NewOpenAIError(errors.New("invalid credential"), types.ErrorCodeBadResponseStatusCode, http.StatusUnauthorized)
	RecordPolicyFailure(c, 7, apiErr, DecideRelayRetry(c, apiErr, 0))

	failed := model.NewLogOther()
	AppendRelayLogAdminInfo(c, nil, failed)
	events, ok := failed.Snapshot()["admin_info"].(map[string]any)["request_policy"].([]PolicyEvent)
	require.True(t, ok, "a failed relay exposes its decision events to administrators")
	require.Len(t, events, 3)
	assert.Equal(t, PolicyDecision{Action: "attempt", Reason: "channel_selected", Source: "routing"}, events[0].Decision)
	assert.Equal(t, "default", events[0].Group)
	assert.Equal(t, PolicyDecision{Action: "failure", Reason: "upstream_failure", Source: "upstream"}, events[1].Decision)
	assert.Equal(t, http.StatusUnauthorized, events[1].Status)
	assert.Equal(t, PolicyDecision{Action: "stop", Reason: "attempt_budget_exhausted", Source: "global"}, events[2].Decision)
	assert.Equal(t, "channel_disable_requested", events[2].Health, "the health entry follows the automatic disable rules")
	common.SetContextKey(c, constant.ContextKeyChannelIsMultiKey, true)
	RecordPolicyFailure(c, 7, apiErr, DecideRelayRetry(c, apiErr, 0))
	assert.Equal(t, "key_disable_requested", state.Events()[4].Health)

	state.BeginAttempt(&model.Channel{Id: 8}, "default")
	c.Set("channel_id", 8)
	MarkRequestPolicySuccess(c, nil)
	MarkRequestPolicySuccess(c, nil)
	succeeded := model.NewLogOther()
	AppendRelayLogAdminInfo(c, nil, succeeded)
	events, ok = succeeded.Snapshot()["admin_info"].(map[string]any)["request_policy"].([]PolicyEvent)
	require.True(t, ok, "a successful relay exposes its decision events to administrators")
	require.Len(t, events, 7, "the outcome is recorded once")
	assert.Equal(t, PolicyDecision{Action: "success", Reason: "request_completed", Source: "upstream"}, events[6].Decision)
	assert.Equal(t, 8, events[6].ChannelID)
	assert.Equal(t, 2, events[6].Attempt)
	assert.True(t, state.Successful)

	untouched, _ := gin.CreateTestContext(httptest.NewRecorder())
	other := model.NewLogOther()
	AppendRelayLogAdminInfo(untouched, nil, other)
	assert.NotContains(t, other.Snapshot()["admin_info"], "request_policy", "requests without decisions do not carry an empty record")
}

// Automatic disabling only reacts to failures that say something about the
// channel. Errors new-api raised itself before or without an upstream answer
// never disable it, even when their text matches a disable keyword, while
// upstream credential failures and channel errors still do.
func TestShouldDisableChannelIgnoresLocalErrors(t *testing.T) {
	previousAutoDisable := common.AutomaticDisableChannelEnabled
	common.AutomaticDisableChannelEnabled = true
	t.Cleanup(func() { common.AutomaticDisableChannelEnabled = previousAutoDisable })
	upstreamKeyErr := types.WithOpenAIError(types.OpenAIError{Message: "Incorrect API key provided", Type: "invalid_request_error", Code: "invalid_api_key"}, http.StatusUnauthorized)
	for _, tc := range []struct {
		name        string
		err         *types.NewAPIError
		source      string
		wantDisable bool
		wantRetry   bool
	}{
		{name: "upstream invalid key", err: upstreamKeyErr, source: "upstream", wantDisable: true, wantRetry: true},
		{name: "upstream keyword in a 403 response", err: types.NewOpenAIError(errors.New("Permission denied"), types.ErrorCodeBadResponseStatusCode, http.StatusForbidden), source: "upstream", wantDisable: true, wantRetry: true},
		{name: "upstream keyword in an adaptor-parsed body", err: types.NewError(errors.New("Your credit balance is too low"), types.ErrorCodeBadResponseBody), source: "upstream", wantDisable: true, wantRetry: false},
		{name: "channel key error", err: types.NewError(errors.New("invalid auth"), types.ErrorCodeChannelInvalidKey), source: "channel", wantDisable: true, wantRetry: true},
		{name: "channel model mapping error", err: types.NewError(errors.New("bad mapping"), types.ErrorCodeChannelModelMappedError, types.ErrOptionWithSkipRetry()), source: "channel", wantDisable: true, wantRetry: true},
		{name: "local 401 from request conversion", err: types.NewErrorWithStatusCode(errors.New("bad image"), types.ErrorCodeConvertRequestFailed, http.StatusUnauthorized), source: "local", wantDisable: false, wantRetry: true},
		{name: "local error carrying a disable keyword from client input", err: types.NewError(errors.New("fetch https://x.invalid/Permission denied failed"), types.ErrorCodeConvertRequestFailed), source: "local", wantDisable: false, wantRetry: true},
		{name: "override condition type mismatch", err: types.NewErrorWithStatusCode(errors.New("comparison failed for path temperature"), types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry()), source: "local", wantDisable: false, wantRetry: false},
		{name: "local wrapper around an upstream key error", err: types.NewErrorWithStatusCode(upstreamKeyErr, types.ErrorCodeInvalidRequest, http.StatusUnauthorized), source: "upstream", wantDisable: true, wantRetry: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			assert.Equal(t, tc.source, RelayErrorSource(tc.err))
			assert.Equal(t, tc.wantDisable, ShouldDisableChannel(tc.err))
			assert.Equal(t, tc.wantRetry, DecideRelayRetry(c, tc.err, 1).Action == "retry")

			c.Set("auto_ban", true)
			RecordPolicyFailure(c, 7, tc.err, DecideRelayRetry(c, tc.err, 1))
			events := RequestPolicy(c).Events()
			require.Len(t, events, 2)
			assert.Equal(t, tc.source, events[0].ErrorSource)
			wantHealth := "unchanged"
			if tc.wantDisable {
				wantHealth = "channel_disable_requested"
			}
			assert.Equal(t, wantHealth, events[1].Health, "the logged health matches the disable decision")
		})
	}
}

func TestUpstreamBalanceDisableRule(t *testing.T) {
	previous := common.AutomaticDisableChannelEnabled
	common.AutomaticDisableChannelEnabled = true
	t.Cleanup(func() { common.AutomaticDisableChannelEnabled = previous })
	for _, tc := range []struct {
		code, message string
		status        int
		want          bool
	}{
		{"insufficient_balance", "Account unavailable", 400, true},
		{"insufficient_quota", "Billing quota exhausted", 429, true},
		{"billing_hard_limit_reached", "Billing hard limit reached", 400, true},
		{"", "上游账户余额不足", 402, true},
		{"rate_limit_exceeded", "Too many requests", 429, false},
		{"resource_exhausted", "Daily rate exceeded", 429, false},
		{"invalid_request_error", "invalid prompt: insufficient balance", 400, false},
	} {
		err := types.WithOpenAIError(types.OpenAIError{Code: tc.code, Message: tc.message}, tc.status)
		assert.Equal(t, tc.want, ShouldDisableChannel(err), tc.message)
	}
	assert.False(t, ShouldDisableChannel(types.NewErrorWithStatusCode(errors.New("insufficient balance"), types.ErrorCodeInvalidRequest, 402)))
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil)
	c.Set("auto_ban", true)
	for _, status := range []int{402, 429} {
		err := types.WithOpenAIError(types.OpenAIError{Code: "insufficient_balance"}, status)
		decision := DecideRelayRetry(c, err, 1)
		require.Equal(t, PolicyDecision{Action: "retry", Reason: "upstream_budget_exhausted", Source: "upstream"}, decision)
		RecordPolicyFailure(c, status, err, decision)
		assert.True(t, RepeatsChannelRejection(c, &model.Channel{Id: status}))
		assert.False(t, RepeatsChannelRejection(c, &model.Channel{Id: status + 1}))
		assert.Equal(t, "stop", DecideRelayRetry(c, err, 0).Action)
	}
	noRetry := types.WithOpenAIError(types.OpenAIError{Code: "insufficient_balance"}, 402, types.ErrOptionWithSkipRetry())
	assert.Equal(t, "stop", DecideRelayRetry(c, noRetry, 1).Action)
	RequestPolicy(c).imageRetryBlocked = true
	accepted := types.WithOpenAIError(types.OpenAIError{Code: "insufficient_quota"}, 429)
	assert.Equal(t, "image_retry_blocked", DecideRelayRetry(c, accepted, 1).Reason)
	typeOnly := types.WithOpenAIError(types.OpenAIError{Type: "insufficient_quota", Message: "Billing quota exhausted"}, 402)
	assert.True(t, ShouldDisableChannel(typeOnly))
}

func TestDecideRelayRetryStopsOnClientCancelTimeoutAndTimeBudget(t *testing.T) {
	previousMaxElapsed := common.RelayRetryMaxElapsed
	common.RelayRetryMaxElapsed = 180
	t.Cleanup(func() { common.RelayRetryMaxElapsed = previousMaxElapsed })

	upstream502 := types.NewOpenAIError(errors.New("Upstream service temporarily unavailable"), types.ErrorCodeBadResponseStatusCode, http.StatusBadGateway)

	t.Run("client canceled stops immediately", func(t *testing.T) {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		reqCtx, cancel := context.WithCancel(context.Background())
		cancel()
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil).WithContext(reqCtx)

		assert.Equal(t, PolicyDecision{Action: "stop", Reason: "client_disconnected", Source: "client"}, DecideRelayRetry(c, upstream502, 2))
	})

	t.Run("request deadline exceeded stops immediately", func(t *testing.T) {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		reqCtx, cancel := context.WithDeadline(context.Background(), time.Now().Add(-time.Second))
		defer cancel()
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil).WithContext(reqCtx)

		assert.Equal(t, PolicyDecision{Action: "stop", Reason: "request_timeout", Source: "system"}, DecideRelayRetry(c, upstream502, 2))
	})

	t.Run("elapsed time budget stops cascading slow retries", func(t *testing.T) {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		common.SetContextKey(c, constant.ContextKeyRequestStartTime, time.Now().Add(-250*time.Second))

		assert.Equal(t, PolicyDecision{Action: "stop", Reason: "retry_time_budget_exhausted", Source: "global"}, DecideRelayRetry(c, upstream502, 2))

		// Fast failure well within budget still retries.
		common.SetContextKey(c, constant.ContextKeyRequestStartTime, time.Now().Add(-3*time.Second))
		assert.Equal(t, PolicyDecision{Action: "retry", Reason: "retry_status_matched", Source: "global"}, DecideRelayRetry(c, upstream502, 2))
	})

	t.Run("image generation has a longer time budget", func(t *testing.T) {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil)
		common.SetContextKey(c, constant.ContextKeyRequestStartTime, time.Now().Add(-250*time.Second))
		assert.Equal(t, PolicyDecision{Action: "retry", Reason: "retry_status_matched", Source: "global"}, DecideRelayRetry(c, upstream502, 2))

		common.SetContextKey(c, constant.ContextKeyRequestStartTime, time.Now().Add(-400*time.Second))
		assert.Equal(t, PolicyDecision{Action: "stop", Reason: "retry_time_budget_exhausted", Source: "global"}, DecideRelayRetry(c, upstream502, 2))
	})

	t.Run("zero time budget disables elapsed cap", func(t *testing.T) {
		common.RelayRetryMaxElapsed = 0
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil)
		common.SetContextKey(c, constant.ContextKeyRequestStartTime, time.Now().Add(-500*time.Second))

		assert.Equal(t, PolicyDecision{Action: "retry", Reason: "retry_status_matched", Source: "global"}, DecideRelayRetry(c, upstream502, 2))
	})
}

func TestRepeatsChannelRejection(t *testing.T) {
	refusing, broken, timedOut504, timedOut524 := &model.Channel{Id: 7}, &model.Channel{Id: 8}, &model.Channel{Id: 9}, &model.Channel{Id: 10}
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	fail := func(channel *model.Channel, status int) {
		RequestPolicy(c).BeginAttempt(channel, "default")
		err := types.NewOpenAIError(errors.New("upstream"), types.ErrorCodeBadResponseStatusCode, status)
		RecordPolicyFailure(c, channel.Id, err, DecideRelayRetry(c, err, 1))
	}
	assert.False(t, RepeatsChannelRejection(c, refusing))
	fail(refusing, http.StatusForbidden)
	fail(broken, http.StatusBadGateway)
	fail(timedOut504, http.StatusGatewayTimeout)
	fail(timedOut524, 524)
	assert.True(t, RepeatsChannelRejection(c, refusing))
	assert.False(t, RepeatsChannelRejection(c, broken), "a gateway error may pass on the next try")
	assert.False(t, RepeatsChannelRejection(c, &model.Channel{Id: 7, ChannelInfo: model.ChannelInfo{IsMultiKey: true}}), "another key may be accepted")
	assert.True(t, RepeatsChannelRejection(c, timedOut504))
	assert.True(t, RepeatsChannelRejection(c, &model.Channel{Id: 9, ChannelInfo: model.ChannelInfo{IsMultiKey: true}}), "504 must not retry same multi-key channel")
	assert.True(t, RepeatsChannelRejection(c, timedOut524))
	assert.True(t, RepeatsChannelRejection(c, &model.Channel{Id: 10, ChannelInfo: model.ChannelInfo{IsMultiKey: true}}), "524 must not retry same multi-key channel")
}

func TestClientCanceledErrorNeverTriggersAutoDisable(t *testing.T) {
	previousAutoDisable := common.AutomaticDisableChannelEnabled
	previousDisableCodes := operation_setting.AutomaticDisableStatusCodesToString()
	common.AutomaticDisableChannelEnabled = true
	require.NoError(t, operation_setting.AutomaticDisableStatusCodesFromString("500"))
	t.Cleanup(func() {
		common.AutomaticDisableChannelEnabled = previousAutoDisable
		require.NoError(t, operation_setting.AutomaticDisableStatusCodesFromString(previousDisableCodes))
	})

	reqCtx, cancel := context.WithCancel(context.Background())
	cancel()
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil).WithContext(reqCtx)
	c.Set("auto_ban", true)

	canceledTransportErr := types.NewOpenAIError(context.Canceled, types.ErrorCodeDoRequestFailed, http.StatusInternalServerError)
	channelErr := types.ChannelError{ChannelId: 102, ChannelType: 1, ChannelName: "test-ch", AutoBan: true}

	disabled := HandleChannelErrorAndReportDisable(c, channelErr, canceledTransportErr)
	assert.False(t, disabled, "client cancellation must never auto-disable a channel")

	RecordPolicyFailure(c, 102, canceledTransportErr, DecideRelayRetry(c, canceledTransportErr, 2))
	events := RequestPolicy(c).Events()
	require.Len(t, events, 2)
	assert.Equal(t, "unchanged", events[1].Health)
	assert.Equal(t, PolicyDecision{Action: "stop", Reason: "client_disconnected", Source: "client"}, events[1].Decision)
}

func setupRelayErrorLogRequest(t *testing.T) (*gorm.DB, *gin.Context) {
	t.Helper()
	previousDB, previousLogDB := model.DB, model.LOG_DB
	previousRedisEnabled := common.RedisEnabled
	previousMainType, previousLogType := common.MainDatabaseType(), common.LogDatabaseType()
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
		common.SetDatabaseTypes(previousMainType, previousLogType)
		constant.ErrorLogEnabled = previousErrorLogEnabled
		require.NoError(t, sqlDB.Close())
	})

	require.NoError(t, database.Create(&model.User{Id: 9, Username: "auto-user", Group: "default"}).Error)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil)
	c.Set("id", 9)
	c.Set("username", "auto-user")
	c.Set("token_name", "auto-token")
	c.Set("token_id", 19)
	c.Set("original_model", "gpt-image-2.5-sunburst")
	c.Set("group", "auto")
	common.SetContextKey(c, constant.ContextKeyAutoGroup, "测试")
	common.SetContextKey(c, constant.ContextKeyRequestStartTime, time.Now().Add(-time.Second))
	return database, c
}

func TestRecordRelayErrorLogPrefersResolvedAutoGroup(t *testing.T) {
	database, c := setupRelayErrorLogRequest(t)
	common.SetContextKey(c, constant.ContextKeyRejectedRequest, `{"size":"4096x4096"}`)

	relayInfo := &relaycommon.RelayInfo{UsingGroup: "测试"}
	apiErr := types.NewOpenAIError(errors.New("Upstream service temporarily unavailable"), types.ErrorCodeBadResponseStatusCode, http.StatusBadGateway)
	RecordRelayErrorLog(c, 102, apiErr, relayInfo)

	var stored model.Log
	require.NoError(t, database.First(&stored).Error)
	assert.Equal(t, "测试", stored.Group, "error log must record the resolved group instead of raw 'auto'")
	var other struct {
		AdminInfo struct {
			UpstreamRequest string `json:"upstream_request"`
		} `json:"admin_info"`
	}
	require.NoError(t, common.UnmarshalJsonStr(stored.Other, &other))
	assert.Equal(t, `{"size":"4096x4096"}`, other.AdminInfo.UpstreamRequest)
}

func TestWatchClientDisconnect(t *testing.T) {
	previousDelay := clientLeftLogDelay
	t.Cleanup(func() { clientLeftLogDelay = previousDelay })
	database, c := setupRelayErrorLogRequest(t)
	request := c.Request
	c.Set("channel_id", 102)
	watch := func(delay time.Duration) (leave context.CancelFunc, stop func()) {
		clientLeftLogDelay = delay
		ctx, cancel := context.WithCancel(context.Background())
		c.Request = request.WithContext(ctx)
		return cancel, WatchClientDisconnect(c)
	}
	logs := func() (stored []model.Log) {
		require.NoError(t, database.Find(&stored).Error)
		return stored
	}

	leave, stop := watch(0)
	stop()
	leave()
	assert.Empty(t, logs(), "a client that leaves after the answer is not logged")

	leave, stop = watch(time.Hour)
	leave()
	stop()
	assert.Empty(t, logs(), "the upstream finished right after the client left")

	leave, stop = watch(0)
	leave()
	require.Eventually(t, func() bool { return len(logs()) == 1 }, 5*time.Second, 5*time.Millisecond, "the request shows up while the upstream is still working")
	stop()
	stored := logs()
	require.Len(t, stored, 1)
	assert.Equal(t, model.LogTypeError, stored[0].Type)
	assert.Equal(t, ClientLeftLogContent, stored[0].Content)
	assert.Equal(t, 102, stored[0].ChannelId)
	assert.Equal(t, "测试", stored[0].Group)
	assert.Contains(t, stored[0].Other, `"status_code":499`)
	assert.Contains(t, stored[0].Other, `"content_parts":[{"key":"`+ClientLeftLogContent+`"}]`)
}
