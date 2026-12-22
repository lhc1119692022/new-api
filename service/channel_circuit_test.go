package service

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	channelrouting "github.com/QuantumNous/new-api/pkg/channel_routing"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestIsConsecutiveDisableEligibleError(t *testing.T) {
	tests := []struct {
		name string
		err  *types.NewAPIError
		want bool
	}{
		{
			name: "upstream 502 bad gateway",
			err:  types.NewOpenAIError(errors.New("Upstream service is temporarily unavailable"), types.ErrorCodeBadResponseStatusCode, http.StatusBadGateway),
			want: true,
		},
		{
			name: "upstream 503 service unavailable",
			err:  types.NewOpenAIError(errors.New("Service unavailable"), types.ErrorCodeBadResponseStatusCode, http.StatusServiceUnavailable),
			want: true,
		},
		{
			name: "upstream 504 gateway timeout",
			err:  types.NewOpenAIError(errors.New("Gateway timeout"), types.ErrorCodeBadResponseStatusCode, http.StatusGatewayTimeout),
			want: true,
		},
		{
			name: "upstream 524 cloudflare timeout",
			err:  types.NewOpenAIError(errors.New("A timeout occurred"), types.ErrorCodeBadResponseStatusCode, 524),
			want: true,
		},
		{
			name: "transport do request failed",
			err:  types.NewOpenAIError(errors.New("dial tcp timeout"), types.ErrorCodeDoRequestFailed, http.StatusInternalServerError),
			want: true,
		},
		{
			name: "transport deadline exceeded",
			err:  types.NewOpenAIError(context.DeadlineExceeded, types.ErrorCodeDoRequestFailed, http.StatusInternalServerError),
			want: true,
		},
		{
			name: "transport client canceled excluded",
			err:  types.NewOpenAIError(context.Canceled, types.ErrorCodeDoRequestFailed, http.StatusInternalServerError),
			want: false,
		},
		{
			name: "upstream 400 bad request excluded",
			err:  types.NewOpenAIError(errors.New("invalid_request"), types.ErrorCodeBadResponseStatusCode, http.StatusBadRequest),
			want: false,
		},
		{
			name: "upstream 429 rate limit excluded",
			err:  types.NewOpenAIError(errors.New("rate limited"), types.ErrorCodeBadResponseStatusCode, http.StatusTooManyRequests),
			want: false,
		},
		{
			name: "local error excluded",
			err:  types.NewErrorWithStatusCode(errors.New("bad input"), types.ErrorCodeConvertRequestFailed, http.StatusInternalServerError),
			want: false,
		},
		{
			name: "skip retry error excluded",
			err:  types.NewOpenAIError(errors.New("violation"), types.ErrorCodeBadResponseStatusCode, http.StatusBadGateway, types.ErrOptionWithSkipRetry()),
			want: false,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, IsConsecutiveDisableEligibleError(tc.err))
		})
	}
}

func TestChannelFailureStreakStalenessAndMultiKeyIsolation(t *testing.T) {
	ResetAllChannelFailureCountsForTest()
	now := time.Date(2026, 11, 27, 9, 0, 0, 0, time.UTC)
	prevNow := channelCircuitNow
	channelCircuitNow = func() time.Time { return now }
	t.Cleanup(func() {
		channelCircuitNow = prevNow
		ResetAllChannelFailureCountsForTest()
	})

	assert.Equal(t, 1, RecordChannelFailure(34, false, "k1"))
	now = now.Add(time.Hour)
	assert.Equal(t, 2, RecordChannelFailure(34, false, "k1"))
	now = now.Add(7 * time.Hour)
	assert.Equal(t, 1, RecordChannelFailure(34, false, "k1"), "stale failure streak resets after window")

	assert.Equal(t, 1, RecordChannelFailure(50, true, "key-a"))
	assert.Equal(t, 1, RecordChannelFailure(50, true, "key-b"))
	assert.Equal(t, 2, RecordChannelFailure(50, true, "key-a"))
	ResetChannelFailureCount(50, "key-a")
	assert.Equal(t, 0, GetChannelFailureCount(50, true, "key-a"))
	assert.Equal(t, 1, GetChannelFailureCount(50, true, "key-b"))

	ResetChannelFailureCount(50, "")
	assert.Equal(t, 0, GetChannelFailureCount(50, true, "key-b"))
}

func TestHandleChannelErrorDisablesAfterConsecutive5xxAndResetsOnSuccess(t *testing.T) {
	gin.SetMode(gin.TestMode)
	ResetAllChannelFailureCountsForTest()

	prevDB := model.DB
	prevCache := common.MemoryCacheEnabled
	prevAutoDisable := common.AutomaticDisableChannelEnabled
	prevThreshold := operation_setting.GetMonitorSetting().ConsecutiveFailureDisableThreshold
	db, err := gorm.Open(sqlite.Open("file:channel_circuit_test?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.User{}))

	model.DB = db
	common.MemoryCacheEnabled = false
	common.AutomaticDisableChannelEnabled = true
	operation_setting.GetMonitorSetting().ConsecutiveFailureDisableThreshold = 3
	t.Cleanup(func() {
		model.DB = prevDB
		common.MemoryCacheEnabled = prevCache
		common.AutomaticDisableChannelEnabled = prevAutoDisable
		operation_setting.GetMonitorSetting().ConsecutiveFailureDisableThreshold = prevThreshold
		ResetAllChannelFailureCountsForTest()
	})

	channel := &model.Channel{
		Name:    "test-502-channel",
		Status:  common.ChannelStatusEnabled,
		Models:  "gpt-6-sol",
		Group:   "default",
		Key:     "sk-test",
		AutoBan: common.GetPointer(1),
	}
	require.NoError(t, db.Create(channel).Error)

	err502 := types.NewOpenAIError(errors.New("Upstream service is temporarily unavailable"), types.ErrorCodeBadResponseStatusCode, http.StatusBadGateway)
	err400 := types.NewOpenAIError(errors.New("invalid_request"), types.ErrorCodeBadResponseStatusCode, http.StatusBadRequest)
	chErr := types.ChannelError{ChannelId: channel.Id, ChannelName: channel.Name, AutoBan: true}

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

	// 2 consecutive 502s should not disable yet; 400 does not count; success resets streak.
	HandleChannelError(c, chErr, err502)
	HandleChannelError(c, chErr, err502)
	HandleChannelError(c, chErr, err400)
	assert.Equal(t, 2, GetChannelFailureCount(channel.Id, false, ""))

	c.Set("channel_id", channel.Id)
	MarkRequestPolicySuccess(c, nil)
	assert.Equal(t, 0, GetChannelFailureCount(channel.Id, false, ""))

	// Client-canceled request should never increment streak.
	canceledCtx, cancel := context.WithCancel(context.Background())
	cancel()
	canceledGin, _ := gin.CreateTestContext(httptest.NewRecorder())
	canceledGin.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil).WithContext(canceledCtx)
	HandleChannelError(canceledGin, chErr, err502)
	assert.Equal(t, 0, GetChannelFailureCount(channel.Id, false, ""))

	// 3 consecutive 502s should transition channel to AutoDisabled (status=3).
	assert.False(t, HandleChannelErrorAndReportDisable(c, chErr, err502))
	assert.False(t, HandleChannelErrorAndReportDisable(c, chErr, err502))
	assert.True(t, HandleChannelErrorAndReportDisable(c, chErr, err502))

	require.Eventually(t, func() bool {
		var stored model.Channel
		if err := db.First(&stored, channel.Id).Error; err != nil {
			return false
		}
		return stored.Status == common.ChannelStatusAutoDisabled
	}, 2*time.Second, 20*time.Millisecond)

	var stored model.Channel
	require.NoError(t, db.First(&stored, channel.Id).Error)
	assert.Contains(t, stored.GetOtherInfo()["status_reason"], "consecutive upstream failures (3/3)")
	assert.Equal(t, 0, GetChannelFailureCount(channel.Id, false, ""))
}

func TestClassifyChannelAttemptOutcome(t *testing.T) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

	res := ClassifyChannelAttemptOutcome(c, nil)
	assert.False(t, res.Ignore)
	assert.True(t, res.Success)
	assert.Equal(t, channelrouting.FailureNone, res.FailureKind)

	badReq := types.NewOpenAIError(errors.New("invalid prompt"), types.ErrorCodeInvalidRequest, http.StatusBadRequest)
	res = ClassifyChannelAttemptOutcome(c, badReq)
	assert.True(t, res.Ignore)
	assert.False(t, res.Success)
	assert.Equal(t, channelrouting.FailureNone, res.FailureKind)

	timeoutParamBadReq := types.NewOpenAIError(errors.New("timeout parameter must be <= 60"), types.ErrorCodeInvalidRequest, http.StatusBadRequest)
	res = ClassifyChannelAttemptOutcome(c, timeoutParamBadReq)
	assert.True(t, res.Ignore)
	assert.False(t, res.Success)
	assert.Equal(t, channelrouting.FailureNone, res.FailureKind)

	timeoutErr := types.NewOpenAIError(context.DeadlineExceeded, types.ErrorCodeDoRequestFailed, http.StatusGatewayTimeout)
	res = ClassifyChannelAttemptOutcome(c, timeoutErr)
	assert.False(t, res.Ignore)
	assert.False(t, res.Success)
	assert.Equal(t, channelrouting.FailureTimeout, res.FailureKind)

	canceledCtx, cancel := context.WithCancel(context.Background())
	cancel()
	canceledGin, _ := gin.CreateTestContext(httptest.NewRecorder())
	canceledGin.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil).WithContext(canceledCtx)
	err502 := types.NewOpenAIError(errors.New("bad gateway"), types.ErrorCodeBadResponseStatusCode, http.StatusBadGateway)
	res = ClassifyChannelAttemptOutcome(canceledGin, err502)
	assert.True(t, res.Ignore)

	// The upstream request outlives a non-streaming client, so what the
	// upstream answers afterwards still counts.
	common.SetContextKey(canceledGin, constant.ContextKeyUpstreamDetached, true)
	res = ClassifyChannelAttemptOutcome(canceledGin, err502)
	assert.False(t, res.Ignore)
	assert.False(t, res.Success)
	assert.Equal(t, channelrouting.FailureUpstream, res.FailureKind)
	canceled := types.NewOpenAIError(context.Canceled, types.ErrorCodeDoRequestFailed, http.StatusInternalServerError)
	res = ClassifyChannelAttemptOutcome(canceledGin, canceled)
	assert.True(t, res.Ignore, "a request canceled on this side says nothing about the channel")

	// Upstream async success & poll timeout are both classified as FailureUpstreamAsync.
	asyncGin, _ := gin.CreateTestContext(httptest.NewRecorder())
	asyncGin.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil)
	common.SetContextKey(asyncGin, constant.ContextKeyUpstreamAsync, true)
	res = ClassifyChannelAttemptOutcome(asyncGin, nil)
	assert.False(t, res.Ignore)
	assert.True(t, res.Success)
	assert.Equal(t, channelrouting.FailureUpstreamAsync, res.FailureKind)
	res = ClassifyChannelAttemptOutcome(asyncGin, timeoutErr)
	assert.False(t, res.Ignore)
	assert.False(t, res.Success)
	assert.Equal(t, channelrouting.FailureUpstreamAsync, res.FailureKind)

	// Rate limit 429 & local error classification.
	err429 := types.NewOpenAIError(errors.New("rate limit"), types.ErrorCodeBadResponseStatusCode, http.StatusTooManyRequests)
	res = ClassifyChannelAttemptOutcome(c, err429)
	assert.False(t, res.Ignore)
	assert.Equal(t, channelrouting.FailureRateLimit, res.FailureKind)

	localErr := types.NewErrorWithStatusCode(errors.New("bad input"), types.ErrorCodeConvertRequestFailed, http.StatusInternalServerError)
	res = ClassifyChannelAttemptOutcome(c, localErr)
	assert.True(t, res.Ignore)

	for _, tc := range []struct {
		status  int
		message string
		counts  bool
	}{
		{http.StatusForbidden, "This group has no access to the model", true},
		{http.StatusPaymentRequired, "Insufficient account balance", true},
		{http.StatusNotFound, "The model gpt-image-2.5 does not exist", true},
		{http.StatusForbidden, "Your request was rejected by our content policy", false},
		{http.StatusNotFound, "Item with id 'rs_1' not found", false},
		{http.StatusNotFound, "previous_response_id not found", false},
	} {
		refused := types.NewOpenAIError(errors.New(tc.message), types.ErrorCodeBadResponseStatusCode, tc.status)
		res = ClassifyChannelAttemptOutcome(c, refused)
		assert.Equal(t, !tc.counts, res.Ignore, tc.message)
		assert.False(t, res.Success, tc.message)
		if tc.counts {
			assert.Equal(t, channelrouting.FailureAccessRejection, res.FailureKind, tc.message)
		}
		assert.Equal(t, tc.counts, IsAffinityEvictableError(c, refused), tc.message)
	}
}

func TestChannelCircuitConcurrentHighThroughputSafety(t *testing.T) {
	ResetAllChannelFailureCountsForTest()
	t.Cleanup(ResetAllChannelFailureCountsForTest)

	var workers sync.WaitGroup
	for workerIdx := range 16 {
		workers.Add(1)
		go func(id int) {
			defer workers.Done()
			for step := range 100 {
				healthyID := 1000 + (id % 4)
				ResetChannelFailureCount(healthyID, "")
				assert.Equal(t, 0, GetChannelFailureCount(healthyID, false, ""))

				flakyID := 2000 + (id % 3)
				keyName := fmt.Sprintf("key-%d", step%3)
				RecordChannelFailure(flakyID, true, keyName)
				_ = GetChannelFailureCount(flakyID, true, keyName)
				if step%2 == 0 {
					ResetChannelFailureCount(flakyID, keyName)
				} else {
					ResetChannelFailureCount(flakyID, "")
				}
			}
		}(workerIdx)
	}
	workers.Wait()

	ResetChannelFailureCount(2000, "")
	ResetChannelFailureCount(2001, "")
	ResetChannelFailureCount(2002, "")
	assert.Equal(t, 0, GetChannelFailureCount(2000, true, "key-0"))
	assert.Equal(t, 0, GetChannelFailureCount(2001, true, "key-1"))
	assert.Equal(t, 0, GetChannelFailureCount(2002, true, "key-2"))
}

func TestChannelCircuitUpstreamContextCanceledAndStreamFailures(t *testing.T) {
	ResetAllChannelFailureCountsForTest()
	t.Cleanup(ResetAllChannelFailureCountsForTest)

	liveGin, _ := gin.CreateTestContext(httptest.NewRecorder())
	liveGin.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)

	upstreamCanceled := types.NewOpenAIError(errors.New("upstream gateway: context canceled"), types.ErrorCodeBadResponseStatusCode, http.StatusBadGateway)
	assert.True(t, isConsecutiveDisableEligibleErrorForContext(liveGin, upstreamCanceled))
	assert.True(t, IsAffinityEvictableError(liveGin, upstreamCanceled))

	canceledCtx, cancel := context.WithCancel(context.Background())
	cancel()
	canceledGin, _ := gin.CreateTestContext(httptest.NewRecorder())
	canceledGin.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil).WithContext(canceledCtx)
	assert.False(t, isConsecutiveDisableEligibleErrorForContext(canceledGin, upstreamCanceled))
	assert.False(t, IsAffinityEvictableError(canceledGin, upstreamCanceled))

	scannerStream := relaycommon.NewStreamStatus()
	scannerStream.SetEndReason(relaycommon.StreamEndReasonScannerErr, errors.New("unexpected EOF"))
	res := ClassifyChannelAttemptWithStream(liveGin, nil, scannerStream)
	assert.False(t, res.Ignore)
	assert.False(t, res.Success)
	assert.Equal(t, channelrouting.FailureUpstream, res.FailureKind)
	synthetic := SyntheticStreamFailureError(scannerStream)
	require.NotNil(t, synthetic)
	assert.Equal(t, http.StatusBadGateway, synthetic.StatusCode)
	assert.True(t, IsAffinityEvictableError(liveGin, synthetic))

	timeoutStream := relaycommon.NewStreamStatus()
	timeoutStream.SetEndReason(relaycommon.StreamEndReasonTimeout, context.DeadlineExceeded)
	res = ClassifyChannelAttemptWithStream(liveGin, nil, timeoutStream)
	assert.False(t, res.Ignore)
	assert.False(t, res.Success)
	assert.Equal(t, channelrouting.FailureTimeout, res.FailureKind)
	timeoutSynthetic := SyntheticStreamFailureError(timeoutStream)
	require.NotNil(t, timeoutSynthetic)
	assert.Equal(t, http.StatusGatewayTimeout, timeoutSynthetic.StatusCode)

	clientGoneStream := relaycommon.NewStreamStatus()
	clientGoneStream.SetEndReason(relaycommon.StreamEndReasonClientGone, context.Canceled)
	res = ClassifyChannelAttemptWithStream(liveGin, nil, clientGoneStream)
	assert.True(t, res.Ignore)
	assert.False(t, res.Success)
	assert.Equal(t, channelrouting.FailureNone, res.FailureKind)
	assert.Nil(t, SyntheticStreamFailureError(clientGoneStream))

	normalStream := relaycommon.NewStreamStatus()
	normalStream.SetEndReason(relaycommon.StreamEndReasonDone, nil)
	assert.Nil(t, SyntheticStreamFailureError(normalStream))

	assert.False(t, IsChannelPendingDisable(9901))
	assert.True(t, MarkChannelPendingDisable(9901))
	assert.False(t, MarkChannelPendingDisable(9901))
	assert.True(t, IsChannelPendingDisable(9901))
	assert.True(t, channelrouting.IsPendingDisable(9901))
	ClearChannelPendingDisable(9901)
	assert.False(t, IsChannelPendingDisable(9901))
	assert.False(t, channelrouting.IsPendingDisable(9901))

	prevAutoDisable := common.AutomaticDisableChannelEnabled
	common.AutomaticDisableChannelEnabled = false
	t.Cleanup(func() { common.AutomaticDisableChannelEnabled = prevAutoDisable })

	err524 := types.NewOpenAIError(errors.New("origin error"), types.ErrorCodeBadResponseStatusCode, 524)
	res = ClassifyChannelAttemptWithStream(liveGin, err524, nil)
	assert.False(t, res.Ignore)
	assert.False(t, res.Success)
	assert.Equal(t, channelrouting.FailureTimeout, res.FailureKind)

	err401 := types.NewOpenAIError(errors.New("invalid api key"), types.ErrorCodeBadResponseStatusCode, http.StatusUnauthorized)
	res = ClassifyChannelAttemptWithStream(liveGin, err401, nil)
	assert.False(t, res.Ignore)
	assert.False(t, res.Success)
	assert.Equal(t, channelrouting.FailureAccessRejection, res.FailureKind)
	assert.True(t, IsAffinityEvictableError(liveGin, err401))

	errQuotaKeyword := types.NewOpenAIError(errors.New("Your credit balance is too low"), types.ErrorCodeBadResponseStatusCode, http.StatusForbidden)
	res = ClassifyChannelAttemptWithStream(liveGin, errQuotaKeyword, nil)
	assert.False(t, res.Ignore)
	assert.False(t, res.Success)
	assert.Equal(t, channelrouting.FailureAccessRejection, res.FailureKind)
	assert.True(t, IsAffinityEvictableError(liveGin, errQuotaKeyword))

	assert.False(t, HasChannelFailureCount(9902))
	RecordChannelFailure(9902, false, "")
	assert.True(t, HasChannelFailureCount(9902))
	ResetChannelFailureCount(9902, "")
	assert.False(t, HasChannelFailureCount(9902))
}

func TestSingleRequestRetriesCountAtMostOneConsecutiveFailurePerChannel(t *testing.T) {
	gin.SetMode(gin.TestMode)
	ResetAllChannelFailureCountsForTest()

	prevDB := model.DB
	prevCache := common.MemoryCacheEnabled
	prevAutoDisable := common.AutomaticDisableChannelEnabled
	prevThreshold := operation_setting.GetMonitorSetting().ConsecutiveFailureDisableThreshold
	db, err := gorm.Open(sqlite.Open("file:single_req_circuit_test?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.User{}))

	model.DB = db
	common.MemoryCacheEnabled = false
	common.AutomaticDisableChannelEnabled = true
	operation_setting.GetMonitorSetting().ConsecutiveFailureDisableThreshold = 3
	t.Cleanup(func() {
		model.DB = prevDB
		common.MemoryCacheEnabled = prevCache
		common.AutomaticDisableChannelEnabled = prevAutoDisable
		operation_setting.GetMonitorSetting().ConsecutiveFailureDisableThreshold = prevThreshold
		ResetAllChannelFailureCountsForTest()
	})

	ch1 := &model.Channel{Name: "solo-ch", Status: common.ChannelStatusEnabled, Models: "gpt-image-1", Group: "default", Key: "sk-1", AutoBan: common.GetPointer(1)}
	ch2 := &model.Channel{Name: "peer-ch", Status: common.ChannelStatusEnabled, Models: "gpt-image-1", Group: "default", Key: "sk-2", AutoBan: common.GetPointer(1)}
	require.NoError(t, db.Create(ch1).Error)
	require.NoError(t, db.Create(ch2).Error)

	err502 := types.NewOpenAIError(errors.New("Upstream service unavailable"), types.ErrorCodeBadResponseStatusCode, http.StatusBadGateway)
	ch1Err := types.ChannelError{ChannelId: ch1.Id, ChannelName: ch1.Name, AutoBan: true}
	ch2Err := types.ChannelError{ChannelId: ch2.Id, ChannelName: ch2.Name, AutoBan: true}

	// One request retrying ch1 three times counts ch1 once, while failing over to ch2 counts ch2 once.
	req1, _ := gin.CreateTestContext(httptest.NewRecorder())
	req1.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil)
	RequestPolicy(req1).BeginAttempt(ch1, "default")
	assert.False(t, HandleChannelErrorAndReportDisable(req1, ch1Err, err502))
	RequestPolicy(req1).BeginAttempt(ch1, "default")
	assert.False(t, HandleChannelErrorAndReportDisable(req1, ch1Err, err502))
	RequestPolicy(req1).BeginAttempt(ch1, "default")
	assert.False(t, HandleChannelErrorAndReportDisable(req1, ch1Err, err502))
	assert.Equal(t, 1, GetChannelFailureCount(ch1.Id, false, ""))

	RequestPolicy(req1).BeginAttempt(ch2, "default")
	assert.False(t, HandleChannelErrorAndReportDisable(req1, ch2Err, err502))
	assert.Equal(t, 1, GetChannelFailureCount(ch2.Id, false, ""))

	// Two additional distinct requests hitting ch1 reach 3/3 and auto-disable it.
	req2, _ := gin.CreateTestContext(httptest.NewRecorder())
	req2.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil)
	RequestPolicy(req2).BeginAttempt(ch1, "default")
	assert.False(t, HandleChannelErrorAndReportDisable(req2, ch1Err, err502))
	assert.Equal(t, 2, GetChannelFailureCount(ch1.Id, false, ""))

	req3, _ := gin.CreateTestContext(httptest.NewRecorder())
	req3.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil)
	RequestPolicy(req3).BeginAttempt(ch1, "default")
	assert.True(t, HandleChannelErrorAndReportDisable(req3, ch1Err, err502))
	require.Eventually(t, func() bool {
		var stored model.Channel
		return db.First(&stored, ch1.Id).Error == nil && stored.Status == common.ChannelStatusAutoDisabled
	}, 2*time.Second, 20*time.Millisecond)
}
