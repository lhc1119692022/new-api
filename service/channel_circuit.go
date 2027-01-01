package service

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	channelrouting "github.com/QuantumNous/new-api/pkg/channel_routing"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
)

const channelFailureStaleWindow = 6 * time.Hour
const channelFailurePruneThreshold = 256
const channelPendingDisableTTL = 30 * time.Second

type channelFailureState struct {
	count    int
	lastFail time.Time
}

var (
	channelFailureMu         sync.Mutex
	channelFailureStates     = make(map[int]map[string]channelFailureState)
	channelFailureActiveIDs  sync.Map
	channelPendingDisableEnd = make(map[int]time.Time)
	channelCircuitNow        = time.Now
)

func normalizeChannelFailureUsingKey(isMultiKey bool, usingKey string) string {
	if !isMultiKey {
		return ""
	}
	return usingKey
}

func pruneStaleChannelFailuresLocked(now time.Time) {
	for chID, keyStates := range channelFailureStates {
		for keyName, entry := range keyStates {
			if !entry.lastFail.IsZero() && now.Sub(entry.lastFail) > channelFailureStaleWindow {
				delete(keyStates, keyName)
			}
		}
		if len(keyStates) == 0 {
			delete(channelFailureStates, chID)
			channelFailureActiveIDs.Delete(chID)
		}
	}
}

func isClientRequestCanceled(c *gin.Context, err *types.NewAPIError) bool {
	if c != nil && c.Request != nil && errors.Is(c.Request.Context().Err(), context.Canceled) {
		return true
	}
	if err == nil {
		return false
	}
	if c != nil && c.Request != nil && c.Request.Context().Err() == nil && RelayErrorSource(err) == "upstream" {
		return false
	}
	return isContextCanceledError(err)
}

func isContextCanceledError(err *types.NewAPIError) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, context.Canceled) {
		return true
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "context canceled") || strings.Contains(msg, "client disconnected")
}

// IsConsecutiveDisableEligibleError reports whether an error reflects an
// upstream/transport availability failure (5xx, timeout, dial/network error)
// that should count toward consecutive-failure auto-isolation. Client/local
// errors, non-retryable rejections, and 4xx validation/rate-limit errors are
// excluded.
func IsConsecutiveDisableEligibleError(err *types.NewAPIError) bool {
	return isConsecutiveDisableEligibleErrorForContext(nil, err)
}

func isConsecutiveDisableEligibleErrorForContext(c *gin.Context, err *types.NewAPIError) bool {
	if err == nil {
		return false
	}
	if types.IsSkipRetryError(err) || isClientRequestCanceled(c, err) {
		return false
	}
	switch RelayErrorSource(err) {
	case "transport":
		return true
	case "upstream":
		if err.StatusCode >= http.StatusInternalServerError && err.StatusCode <= 599 {
			return true
		}
		if err.StatusCode == http.StatusRequestTimeout {
			return true
		}
		return false
	default:
		return false
	}
}

// isChannelAccessRejection reports whether the upstream refused the channel's
// account, group, balance or model. The next request for the same model would
// be refused as well, unlike a refusal of this request's content or of an
// object it refers to.
func isChannelAccessRejection(err *types.NewAPIError) bool {
	if err == nil || types.IsSkipRetryError(err) || RelayErrorSource(err) != "upstream" {
		return false
	}
	switch err.StatusCode {
	case http.StatusUnauthorized, http.StatusPaymentRequired, http.StatusForbidden:
		return !IsContentPolicyRejection(err)
	case http.StatusNotFound:
		message := strings.ToLower(err.Error())
		return !strings.Contains(message, "with id") && !strings.Contains(message, "previous_response")
	}
	return false
}

// AttemptClassification describes how one completed upstream attempt affects
// per-(channel, model) health tracking and demotion.
type AttemptClassification struct {
	Ignore            bool
	Success           bool
	FailureKind       channelrouting.FailureKind
	InterruptedStream bool
}

// ClassifyChannelAttemptOutcome classifies one completed upstream attempt for
// per-channel runtime routing telemetry. Client cancellations and non-channel
// 4xx client validation rejections are ignored so they never penalize healthy
// channels.
func ClassifyChannelAttemptOutcome(c *gin.Context, err *types.NewAPIError) AttemptClassification {
	return ClassifyChannelAttemptWithStream(c, err, nil)
}

// ClassifyChannelAttemptWithStream extends ClassifyChannelAttemptOutcome with
// mid-stream outcome inspection and upstream-async detection.
func ClassifyChannelAttemptWithStream(c *gin.Context, err *types.NewAPIError, stream *relaycommon.StreamStatus) AttemptClassification {
	upstreamAsync := c != nil && common.GetContextKeyBool(c, constant.ContextKeyUpstreamAsync)
	if err == nil {
		if stream == nil {
			if upstreamAsync {
				return AttemptClassification{Success: true, FailureKind: channelrouting.FailureUpstreamAsync}
			}
			if _, disconnected := GetClientDisconnectInfo(c); disconnected {
				return AttemptClassification{Ignore: true}
			}
			return AttemptClassification{Success: true}
		}
		if stream.EndReason == relaycommon.StreamEndReasonClientGone {
			return AttemptClassification{Ignore: true}
		}
		if failed, streamTimeout, statusCode, _ := stream.UpstreamFailure(); failed {
			kind := channelrouting.FailureUpstream
			if streamTimeout {
				kind = channelrouting.FailureTimeout
			} else if statusCode == http.StatusTooManyRequests {
				kind = channelrouting.FailureRateLimit
			}
			return AttemptClassification{FailureKind: kind, InterruptedStream: stream.MissingTerminal()}
		}
		if !stream.IsNormalEnd() || stream.HasErrors() || stream.ResponseFailed() {
			outcome := stream.OutcomeSnapshot()
			switch {
			case outcome.ErrorStatus == http.StatusTooManyRequests:
				return AttemptClassification{FailureKind: channelrouting.FailureRateLimit}
			case outcome.ErrorStatus == http.StatusRequestTimeout:
				return AttemptClassification{FailureKind: channelrouting.FailureTimeout}
			case outcome.ErrorStatus >= http.StatusBadRequest && outcome.ErrorStatus < http.StatusInternalServerError:
				return AttemptClassification{Ignore: true}
			default:
				return AttemptClassification{FailureKind: channelrouting.FailureUpstream}
			}
		}
		if upstreamAsync {
			return AttemptClassification{Success: true, FailureKind: channelrouting.FailureUpstreamAsync}
		}
		return AttemptClassification{Success: true}
	}
	// A detached upstream request ends on its own after the client has left,
	// so its failure still tells how the channel performs. Slow channels fail
	// this way most of the time.
	detachedFailure := c != nil && common.GetContextKeyBool(c, constant.ContextKeyUpstreamDetached) &&
		(RelayErrorSource(err) == "upstream" || !isContextCanceledError(err))
	if isClientRequestCanceled(c, err) && !detachedFailure {
		return AttemptClassification{Ignore: true}
	}
	source := RelayErrorSource(err)
	if source == "local" || IsContentPolicyRejection(err) {
		return AttemptClassification{Ignore: true}
	}
	if upstreamAsync {
		// Task-induced async failures/timeouts count as upstream async (2 consecutive to demote),
		// never as a 1-hit pure timeout.
		return AttemptClassification{FailureKind: channelrouting.FailureUpstreamAsync}
	}
	if errors.Is(err, context.DeadlineExceeded) ||
		err.StatusCode == http.StatusRequestTimeout ||
		err.StatusCode == http.StatusGatewayTimeout ||
		err.StatusCode == 524 {
		return AttemptClassification{FailureKind: channelrouting.FailureTimeout}
	}
	if source == "transport" || err.StatusCode == 0 || err.StatusCode >= http.StatusInternalServerError || err.StatusCode == http.StatusRequestTimeout {
		lowerMsg := strings.ToLower(err.Error())
		if strings.Contains(lowerMsg, "timeout") || strings.Contains(lowerMsg, "timed out") || strings.Contains(lowerMsg, "deadline exceeded") {
			return AttemptClassification{FailureKind: channelrouting.FailureTimeout}
		}
	}
	if types.IsChannelError(err) || matchesChannelDisableRule(err) || isChannelAccessRejection(err) {
		return AttemptClassification{FailureKind: channelrouting.FailureAccessRejection}
	}
	if err.StatusCode == http.StatusTooManyRequests {
		return AttemptClassification{FailureKind: channelrouting.FailureRateLimit}
	}
	if err.StatusCode >= http.StatusBadRequest && err.StatusCode < http.StatusInternalServerError {
		return AttemptClassification{Ignore: true}
	}
	if source == "transport" || source == "upstream" {
		return AttemptClassification{FailureKind: channelrouting.FailureUpstream}
	}
	return AttemptClassification{Ignore: true}
}

const streamInterruptedCode types.ErrorCode = "stream_interrupted"

// SyntheticStreamFailureError turns an upstream mid-stream failure into a
// synthetic retry-eligible NewAPIError so circuit breaking and affinity
// eviction treat mid-stream upstream outages consistently with pre-header 5xx.
func SyntheticStreamFailureError(stream *relaycommon.StreamStatus) *types.NewAPIError {
	if stream == nil {
		return nil
	}
	failed, isTimeout, statusCode, streamErr := stream.UpstreamFailure()
	if !failed || streamErr == nil {
		return nil
	}
	code := types.ErrorCodeDoRequestFailed
	if !isTimeout && statusCode >= http.StatusInternalServerError {
		if stream.ResponseFailed() {
			code = types.ErrorCodeBadResponseStatusCode
		} else if stream.MissingTerminal() {
			code = streamInterruptedCode
		}
	}
	if statusCode == 0 {
		statusCode = http.StatusBadGateway
	}
	return types.NewOpenAIError(streamErr, code, statusCode)
}

// IsAffinityEvictableError reports whether an error reflects an upstream or
// channel health failure where keeping the broken session-affinity binding
// would trap subsequent client reconnects on the failing channel.
func IsAffinityEvictableError(c *gin.Context, err *types.NewAPIError) bool {
	if err == nil || isClientRequestCanceled(c, err) {
		return false
	}
	return isConsecutiveDisableEligibleErrorForContext(c, err) || types.IsChannelError(err) || matchesChannelDisableRule(err) || isChannelAccessRejection(err)
}

// MarkChannelPendingDisable records that a channel has just been queued for
// asynchronous auto-disable so concurrent requests stop routing to it before
// the database update completes. Returns false if it was already marked.
func MarkChannelPendingDisable(channelID int) bool {
	if channelID <= 0 {
		return false
	}
	now := channelCircuitNow()
	channelFailureMu.Lock()
	if until, ok := channelPendingDisableEnd[channelID]; ok && now.Before(until) {
		channelFailureMu.Unlock()
		return false
	}
	channelPendingDisableEnd[channelID] = now.Add(channelPendingDisableTTL)
	channelFailureMu.Unlock()
	channelrouting.MarkPendingDisable(channelID, channelPendingDisableTTL)
	return true
}

func ClearChannelPendingDisable(channelID int) {
	if channelID <= 0 {
		return
	}
	channelFailureMu.Lock()
	delete(channelPendingDisableEnd, channelID)
	channelFailureMu.Unlock()
	channelrouting.ClearPendingDisable(channelID)
}

func IsChannelPendingDisable(channelID int) bool {
	if channelID <= 0 {
		return false
	}
	now := channelCircuitNow()
	channelFailureMu.Lock()
	defer channelFailureMu.Unlock()
	until, ok := channelPendingDisableEnd[channelID]
	if !ok {
		return false
	}
	if !now.Before(until) {
		delete(channelPendingDisableEnd, channelID)
		return false
	}
	return true
}

// HasChannelFailureCount reports whether the channel currently has any active
// non-stale consecutive failure count across its keys.
func HasChannelFailureCount(channelID int) bool {
	if channelID <= 0 {
		return false
	}
	if _, active := channelFailureActiveIDs.Load(channelID); !active {
		return false
	}
	now := channelCircuitNow()
	channelFailureMu.Lock()
	defer channelFailureMu.Unlock()
	keyStates, exists := channelFailureStates[channelID]
	if !exists {
		channelFailureActiveIDs.Delete(channelID)
		return false
	}
	for keyName, state := range keyStates {
		if !state.lastFail.IsZero() && now.Sub(state.lastFail) > channelFailureStaleWindow {
			delete(keyStates, keyName)
			continue
		}
		if state.count > 0 {
			return true
		}
	}
	if len(keyStates) == 0 {
		delete(channelFailureStates, channelID)
		channelFailureActiveIDs.Delete(channelID)
	}
	return false
}

func RecordChannelFailure(channelID int, isMultiKey bool, usingKey string) int {
	if channelID <= 0 {
		return 0
	}
	keyName := normalizeChannelFailureUsingKey(isMultiKey, usingKey)
	now := channelCircuitNow()

	channelFailureMu.Lock()
	defer channelFailureMu.Unlock()

	if len(channelFailureStates) > channelFailurePruneThreshold {
		pruneStaleChannelFailuresLocked(now)
	}
	keyStates := channelFailureStates[channelID]
	if keyStates == nil {
		keyStates = make(map[string]channelFailureState)
		channelFailureStates[channelID] = keyStates
	}
	state := keyStates[keyName]
	if state.count > 0 && !state.lastFail.IsZero() && now.Sub(state.lastFail) > channelFailureStaleWindow {
		state.count = 0
	}
	state.count++
	state.lastFail = now
	keyStates[keyName] = state
	channelFailureActiveIDs.Store(channelID, struct{}{})
	return state.count
}

func ResetChannelFailureCount(channelID int, usingKey string) {
	if channelID <= 0 {
		return
	}
	if _, active := channelFailureActiveIDs.Load(channelID); !active {
		return
	}
	channelFailureMu.Lock()
	defer channelFailureMu.Unlock()

	keyStates, exists := channelFailureStates[channelID]
	if !exists {
		channelFailureActiveIDs.Delete(channelID)
		return
	}
	if usingKey == "" {
		delete(channelFailureStates, channelID)
		channelFailureActiveIDs.Delete(channelID)
		return
	}
	delete(keyStates, usingKey)
	delete(keyStates, "")
	if len(keyStates) == 0 {
		delete(channelFailureStates, channelID)
		channelFailureActiveIDs.Delete(channelID)
	}
}

func GetChannelFailureCount(channelID int, isMultiKey bool, usingKey string) int {
	if channelID <= 0 {
		return 0
	}
	if _, active := channelFailureActiveIDs.Load(channelID); !active {
		return 0
	}
	keyName := normalizeChannelFailureUsingKey(isMultiKey, usingKey)
	now := channelCircuitNow()

	channelFailureMu.Lock()
	defer channelFailureMu.Unlock()

	keyStates, exists := channelFailureStates[channelID]
	if !exists {
		channelFailureActiveIDs.Delete(channelID)
		return 0
	}
	state, exists := keyStates[keyName]
	if !exists {
		return 0
	}
	if !state.lastFail.IsZero() && now.Sub(state.lastFail) > channelFailureStaleWindow {
		delete(keyStates, keyName)
		if len(keyStates) == 0 {
			delete(channelFailureStates, channelID)
			channelFailureActiveIDs.Delete(channelID)
		}
		return 0
	}
	return state.count
}

func ResetAllChannelFailureCountsForTest() {
	channelFailureMu.Lock()
	pendingIDs := make([]int, 0, len(channelPendingDisableEnd))
	for channelID := range channelPendingDisableEnd {
		pendingIDs = append(pendingIDs, channelID)
	}
	clear(channelFailureStates)
	clear(channelPendingDisableEnd)
	channelFailureActiveIDs.Range(func(key, _ any) bool {
		channelFailureActiveIDs.Delete(key)
		return true
	})
	channelFailureMu.Unlock()
	for _, channelID := range pendingIDs {
		channelrouting.ClearPendingDisable(channelID)
	}
}
