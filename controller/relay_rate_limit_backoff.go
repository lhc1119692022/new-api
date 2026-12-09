package controller

import (
	"context"
	"math/rand/v2"
	"net/http"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

type rateLimitRetryTarget struct {
	channelID int
	key       string
}

type rateLimitRetryBackoff struct {
	hits map[rateLimitRetryTarget]int
}

var waitForRateLimitBackoff = defaultWaitForRateLimitBackoff

func (backoff *rateLimitRetryBackoff) record(channelID int, key string, statusCode int) {
	target := rateLimitRetryTarget{channelID: channelID, key: key}
	if statusCode == http.StatusTooManyRequests {
		if backoff.hits == nil {
			backoff.hits = make(map[rateLimitRetryTarget]int, 1)
		}
		backoff.hits[target]++
		return
	}
	if backoff.hits != nil {
		delete(backoff.hits, target)
	}
}

func (backoff *rateLimitRetryBackoff) delayFor(channelID int, key string) time.Duration {
	if backoff == nil || len(backoff.hits) == 0 {
		return 0
	}
	hitCount := backoff.hits[rateLimitRetryTarget{channelID: channelID, key: key}]
	return computeRateLimitRetryDelay(hitCount, common.RelayRateLimitRetryMinDelay, common.RelayRateLimitRetryMaxDelay)
}

func computeRateLimitRetryDelay(hitCount, minSeconds, maxSeconds int) time.Duration {
	if hitCount <= 0 || minSeconds <= 0 {
		return 0
	}
	if maxSeconds < minSeconds {
		maxSeconds = minSeconds
	}
	minDelay := time.Duration(minSeconds) * time.Second
	maxDelay := time.Duration(maxSeconds) * time.Second
	if minDelay == maxDelay {
		return minDelay
	}
	band := min(hitCount-1, 2)
	span := maxDelay - minDelay
	low := minDelay + span*time.Duration(band)/3
	high := minDelay + span*time.Duration(band+1)/3
	if high <= low {
		return low
	}
	return low + time.Duration(rand.Int64N(int64(high-low)+1))
}

func (backoff *rateLimitRetryBackoff) wait(c *gin.Context, channelID int, key string, retryIndex int) (waited bool, budgetExceeded bool, ctxErr error) {
	delay := backoff.delayFor(channelID, key)
	if delay <= 0 {
		return false, false, nil
	}
	if remaining, limited := service.RemainingRetryTimeBudget(c); limited && remaining <= delay {
		return false, true, nil
	}
	logger.LogInfo(c, common.LogText("channel #%d returned 429, waiting %s before retry %d", channelID, delay.Round(time.Millisecond), retryIndex))
	reqCtx := context.Background()
	if c != nil && c.Request != nil {
		reqCtx = c.Request.Context()
	}
	if err := waitForRateLimitBackoff(reqCtx, delay); err != nil {
		return true, false, err
	}
	return true, false, nil
}

func defaultWaitForRateLimitBackoff(ctx context.Context, delay time.Duration) error {
	if delay <= 0 {
		return nil
	}
	if ctx == nil {
		ctx = context.Background()
	}
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func recordRetryTimeBudgetExhaustedPolicy(c *gin.Context, channelID int, apiErr *types.NewAPIError) {
	if c == nil {
		return
	}
	event := service.PolicyEvent{
		ChannelID: channelID,
		Decision:  service.PolicyDecision{Action: "stop", Reason: "retry_time_budget_exhausted", Source: "global"},
		Health:    "unchanged",
	}
	if apiErr != nil {
		event.Status = apiErr.StatusCode
		event.ErrorCode = string(apiErr.GetErrorCode())
		event.ErrorSource = service.RelayErrorSource(apiErr)
	}
	service.RequestPolicy(c).AddEvent(event)
}
