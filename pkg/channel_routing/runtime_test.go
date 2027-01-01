package channelrouting

import (
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSelectCandidatePrefersFasterChannelUnderPeakEWMA(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)

	base := time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC)
	nowFunc = func() time.Time { return base }

	RecordAttempt(10, AttemptSample{TtftMs: 700, LatencyMs: 1200, Success: true})
	RecordAttempt(10, AttemptSample{TtftMs: 800, LatencyMs: 1300, Success: true})
	RecordAttempt(20, AttemptSample{TtftMs: 4200, LatencyMs: 5000, Success: true})
	RecordAttempt(20, AttemptSample{TtftMs: 4500, LatencyMs: 5200, Success: true})

	candidates := []Candidate{
		{ChannelID: 10, Weight: 100},
		{ChannelID: 20, Weight: 100},
	}
	// Always skip exploration branch (rngFloat64 = 0.99); P2C compares both candidates.
	for range 20 {
		idx := selectCandidateWithRNG(candidates, "", func(n int) int { return 0 }, func() float64 { return 0.99 })
		assert.Equal(t, 0, idx, "faster channel should win P2C comparison")
	}
}

func TestSelectCandidateAccountsForInFlightLoad(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)

	base := time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC)
	nowFunc = func() time.Time { return base }

	RecordAttempt(10, AttemptSample{TtftMs: 1000, LatencyMs: 1200, Success: true})
	RecordAttempt(20, AttemptSample{TtftMs: 1200, LatencyMs: 1400, Success: true})

	release1 := AcquireInFlight(10, "")
	release2 := AcquireInFlight(10, "")
	defer release1()
	defer release2()

	candidates := []Candidate{
		{ChannelID: 10, Weight: 100},
		{ChannelID: 20, Weight: 100},
	}
	idx := selectCandidateWithRNG(candidates, "", func(n int) int { return 0 }, func() float64 { return 0.99 })
	assert.Equal(t, 1, idx, "channel with fewer in-flight requests should win")
}

func TestSoftDemotionAndRecovery(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)

	current := time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC)
	nowFunc = func() time.Time { return current }

	RecordAttempt(10, AttemptSample{TtftMs: 800, LatencyMs: 1000, Success: true})
	peerMedian := PeerMedianTtftMs([]int{10, 20})
	require.Equal(t, int64(800), peerMedian)

	// Consecutive slow but successful attempts record latency telemetry without soft-demoting the channel.
	for range 3 {
		RecordAttempt(20, AttemptSample{TtftMs: 9000, LatencyMs: 9500, Success: true, PeerMedianMs: peerMedian})
	}

	snap, ok := GetSnapshot(20)
	require.True(t, ok)
	assert.False(t, snap.SoftDemoted)
	assert.Equal(t, int64(9000), snap.P50TtftMs)
	assert.Equal(t, int64(9000), snap.P95TtftMs)

	candidates := []Candidate{
		{ChannelID: 10, Weight: 100},
		{ChannelID: 20, Weight: 100},
	}
	// Equal-priority P2C comparison still favors the faster peer without demoting the slow channel.
	assert.Equal(t, 0, selectCandidateWithRNG(candidates, "", func(n int) int { return 0 }, func() float64 { return 0.50 }))

	// Consecutive failures soft-demote the channel. No live request is spent on it, not even on an exploration roll.
	for range 2 {
		RecordAttempt(20, AttemptSample{TtftMs: 0, LatencyMs: 2500, Success: false, PeerMedianMs: peerMedian})
	}
	snap, ok = GetSnapshot(20)
	require.True(t, ok)
	assert.True(t, snap.SoftDemoted)
	assert.Equal(t, 0, selectCandidateWithRNG(candidates, "", func(n int) int { return 0 }, func() float64 { return 0.50 }))
	assert.Equal(t, 0, selectCandidateWithRNG(candidates, "", func(n int) int { return 0 }, func() float64 { return 0.01 }))

	RecordAttempt(20, AttemptSample{TtftMs: 18000, LatencyMs: 19000, Success: true, PeerMedianMs: peerMedian})
	snap, ok = GetSnapshot(20)
	require.True(t, ok)
	assert.False(t, snap.SoftDemoted)
}

func TestTimeoutTriggersSoftDemotionFaster(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)

	base := time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC)
	nowFunc = func() time.Time { return base }

	RecordAttempt(30, AttemptSample{LatencyMs: 5000, Success: false, IsTimeout: true})
	snap, ok := GetSnapshot(30)
	require.True(t, ok)
	assert.True(t, snap.SoftDemoted)
	assert.Greater(t, snap.ErrorRate, 0.5)

	// Any failure that kept the request waiting is as costly as a timeout.
	RecordAttempt(31, AttemptSample{LatencyMs: 200000, Success: false})
	assert.True(t, IsSoftDemoted(31, ""))

	// A stream that broke after its first output did not keep anyone waiting.
	RecordAttempt(32, AttemptSample{TtftMs: 900, LatencyMs: 200000, Success: false})
	assert.False(t, IsSoftDemoted(32, ""))
}

func TestLongInterruptedStreamFallsBackPerModel(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)
	base := time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC)
	nowFunc = func() time.Time { return base }
	peers := []TieredCandidate{{ChannelID: 10, Priority: 20, Weight: 1}, {ChannelID: 20, Priority: 10, Weight: 1}}
	sample := AttemptSample{Model: "agent", TtftMs: 4800, LatencyMs: 902000, FailureKind: FailureUpstream, InterruptedStream: true}
	RecordAttempt(10, sample)
	assert.Equal(t, 1, SelectTieredCandidate(peers, 0, "agent"))
	assert.Equal(t, 0, SelectTieredCandidate(peers, 0, "other"))
	assert.Equal(t, 0, SelectTieredCandidate(peers[:1], 0, "agent"))
	sample.LatencyMs = slowFailureMs - 1
	RecordAttempt(20, sample)
	assert.False(t, IsSoftDemoted(20, "agent"))
	base = base.Add(firstDemoteCooldown + time.Second)
	assert.Equal(t, 0, SelectTieredCandidate(peers, 0, "agent"))
}

func TestColdFallbackPreservesWeightedRandom(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)

	candidates := []Candidate{
		{ChannelID: 10, Weight: 10},
		{ChannelID: 20, Weight: 90},
	}
	assert.Equal(t, 0, selectCandidateWithRNG(candidates, "", func(n int) int { return 5 }, func() float64 { return 0.5 }))
	assert.Equal(t, 1, selectCandidateWithRNG(candidates, "", func(n int) int { return 50 }, func() float64 { return 0.5 }))
}

func TestChannelRoutingConcurrentSelectAndRecordRaceFree(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)

	candidates := []Candidate{
		{ChannelID: 101, Weight: 100},
		{ChannelID: 102, Weight: 100},
		{ChannelID: 103, Weight: 100},
	}
	peerIDs := []int{101, 102, 103}

	var workers sync.WaitGroup
	for workerIdx := range 16 {
		workers.Add(1)
		go func(id int) {
			defer workers.Done()
			for step := range 100 {
				selected := SelectCandidate(candidates, "")
				assert.GreaterOrEqual(t, selected, 0)
				assert.Less(t, selected, len(candidates))

				channelID := candidates[selected].ChannelID
				release := AcquireInFlight(channelID, "")
				peerMedian := PeerMedianTtftMs(peerIDs)
				RecordAttempt(channelID, AttemptSample{
					TtftMs:       int64(200 + (id+step)%400),
					LatencyMs:    int64(500 + (id+step)%800),
					Success:      step%7 != 0,
					IsTimeout:    step%19 == 0,
					PeerMedianMs: peerMedian,
				})
				release()
				release()
				_, _ = GetSnapshot(channelID)
			}
		}(workerIdx)
	}
	workers.Wait()

	for _, channelID := range peerIDs {
		snap, ok := GetSnapshot(channelID)
		require.True(t, ok)
		assert.Equal(t, int64(0), snap.InFlight)
		assert.Greater(t, snap.SampleCount, int64(0))
	}
}

func TestConsecutiveNonTimeoutFailuresTriggerSoftDemotionAndRecover(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)

	current := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	nowFunc = func() time.Time { return current }

	RecordAttempt(40, AttemptSample{LatencyMs: 200, Success: false})
	assert.False(t, IsSoftDemoted(40, ""))

	RecordAttempt(40, AttemptSample{LatencyMs: 200, Success: false})
	assert.True(t, IsSoftDemoted(40, ""))

	// Cooldown expires after 10m and exposes channel for recovery probe.
	current = current.Add(firstDemoteCooldown + time.Second)
	assert.False(t, IsSoftDemoted(40, ""))

	// A failed recovery probe immediately re-demotes with the 2nd-tier cooldown (1h).
	RecordAttempt(40, AttemptSample{LatencyMs: 200, Success: false})
	assert.True(t, IsSoftDemoted(40, ""))
	current = current.Add(time.Hour - time.Second)
	assert.True(t, IsSoftDemoted(40, ""))
	current = current.Add(time.Second)
	assert.False(t, IsSoftDemoted(40, ""))

	// A healthy non-slow success clears failure soft demotion even for slower image models.
	RecordAttempt(40, AttemptSample{LatencyMs: 9000, Success: true})
	assert.False(t, IsSoftDemoted(40, ""))
}

func TestSkipLatencyDemotionAllowsHealthySlowImagesButDemotesTimeouts(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)

	base := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	nowFunc = func() time.Time { return base }

	for range 5 {
		RecordAttempt(41, AttemptSample{LatencyMs: 22000, Success: true, SkipLatencyDemotion: true})
	}
	assert.False(t, IsSoftDemoted(41, ""))

	RecordAttempt(41, AttemptSample{LatencyMs: 60000, Success: false, IsTimeout: true, SkipLatencyDemotion: true})
	assert.True(t, IsSoftDemoted(41, ""))

	// A normal slow image success clears timeout demotion immediately.
	RecordAttempt(41, AttemptSample{LatencyMs: 18000, Success: true, SkipLatencyDemotion: true})
	assert.False(t, IsSoftDemoted(41, ""))
}

func TestSelectTieredCandidateFailsOverAcrossPrioritiesAndRecovers(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)

	current := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	nowFunc = func() time.Time { return current }

	candidates := []TieredCandidate{
		{ChannelID: 85, Priority: 100, Weight: 100},
		{ChannelID: 86, Priority: 50, Weight: 100},
		{ChannelID: 87, Priority: 10, Weight: 100},
	}

	assert.Equal(t, 0, selectTieredCandidateWithRNG(candidates, 0, "", func(n int) int { return 0 }, func() float64 { return 0.5 }))

	// One 504 timeout soft-demotes tier 0 (#85), routing new traffic to tier 1 (#86).
	RecordAttempt(85, AttemptSample{LatencyMs: 60000, Success: false, IsTimeout: true})
	for range 10 {
		assert.Equal(t, 1, selectTieredCandidateWithRNG(candidates, 0, "", func(n int) int { return 0 }, func() float64 { return 0.0 }))
	}

	// When tier 1 (#86) also degrades via repeated 5xx failures, traffic moves to tier 2 (#87).
	for range 2 {
		RecordAttempt(86, AttemptSample{LatencyMs: 300, Success: false})
	}
	assert.Equal(t, 2, selectTieredCandidateWithRNG(candidates, 0, "", func(n int) int { return 0 }, func() float64 { return 0.5 }))

	// With every tier demoted at the same time (all 10m cooldown), tie-break stays on highest priority (#85).
	RecordAttempt(87, AttemptSample{LatencyMs: 60000, Success: false, IsTimeout: true})
	assert.Equal(t, 0, selectTieredCandidateWithRNG(candidates, 0, "", func(n int) int { return 0 }, func() float64 { return 0.5 }))

	// When tier 0 (#85) expires later than tier 1 (#86), the channel whose cooldown ends first is used.
	current = current.Add(time.Second)
	MarkPendingDisable(86, 30*time.Second)
	assert.Equal(t, 0, selectTieredCandidateWithRNG(candidates, 0, "", func(n int) int { return 0 }, func() float64 { return 0.5 }))
	ClearPendingDisable(86)

	// Once cooldown expires, traffic automatically probes tier 0 (#85) again.
	current = current.Add(firstDemoteCooldown + time.Second)
	assert.Equal(t, 0, selectTieredCandidateWithRNG(candidates, 0, "", func(n int) int { return 0 }, func() float64 { return 0.5 }))
}

func TestPrioritySelectionHonorsRecoveryOrder(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)
	current := time.Date(2026, 12, 31, 12, 0, 0, 0, time.UTC)
	nowFunc = func() time.Time { return current }
	channels := []Channel{
		{ID: 12, Priority: 100, Weight: 2, Available: true},
		{ID: 10, Priority: 100, Weight: 2, Available: true},
		{ID: 9, Priority: 100, Weight: 1, Available: true},
		{ID: 20, Priority: 50, Weight: 3, Available: true},
	}
	choose := func(model string, retry int) int {
		for i := range channels {
			channels[i].Healthy = !IsDegraded(channels[i].ID, model)
		}
		return SelectChannelByPriority(channels, ModelRequest{Model: model, Retry: retry}).ID
	}
	require.Equal(t, 10, choose("photo", 0))
	assert.Equal(t, 20, choose("photo", 1))
	for _, id := range []int{20, 12, 9, 10} {
		RecordAttempt(id, AttemptSample{Model: "photo", LatencyMs: 60000, IsTimeout: true})
		current = current.Add(time.Second)
	}
	assert.Equal(t, 20, choose("photo", 0), "probe the earliest recovering route")
	MarkPendingDisable(20, 30*time.Second)
	assert.Equal(t, 12, choose("photo", 0), "do not probe a pending disable ahead of a recoverable peer")
	assert.Equal(t, 10, choose("text", 0), "a healthy model keeps the deterministic order")
	current = current.Add(firstDemoteCooldown)
	assert.Equal(t, 10, choose("photo", 0))
}

func TestSoftDemotionIsKeptPerModel(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)

	for range 2 {
		RecordAttempt(50, AttemptSample{Model: "image", LatencyMs: 300, Success: false})
		RecordAttempt(50, AttemptSample{Model: "banana", LatencyMs: 300, Success: false})
		// The channel keeps serving its chat model in between.
		RecordAttempt(50, AttemptSample{Model: "chat", LatencyMs: 300, Success: true})
	}
	assert.True(t, IsDegraded(50, "image"))
	assert.False(t, IsDegraded(50, "chat"))
	snap, ok := GetSnapshot(50)
	require.True(t, ok)
	assert.Equal(t, []string{"banana", "image"}, snap.SoftDemotedModels)

	// A passing health check speaks for the tested model only.
	ClearModelSoftDemotion(50, "chat")
	assert.True(t, IsDegraded(50, "image"))
	ClearModelSoftDemotion(50, "image")
	assert.False(t, IsDegraded(50, "image"))
	assert.True(t, IsDegraded(50, "banana"))
	ClearSoftDemotion(50)
	assert.False(t, IsDegraded(50, "banana"))
}

func TestDemotedChannelRecoversThroughOneProbe(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)

	current := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	nowFunc = func() time.Time { return current }

	// Requests that were sent together and fail together are one outage, not ten failed probes.
	for range 10 {
		RecordAttempt(60, AttemptSample{LatencyMs: 40000, Success: false})
	}
	current = current.Add(firstDemoteCooldown - time.Second)
	assert.True(t, IsDegraded(60, ""))
	current = current.Add(time.Second)
	assert.False(t, IsDegraded(60, ""), "the cooldown is over and a probe may start")

	release := AcquireInFlight(60, "")
	assert.True(t, IsDegraded(60, ""), "other requests wait for the probe's outcome")
	current = current.Add(50 * time.Second)
	RecordAttempt(60, AttemptSample{LatencyMs: 50000, Success: false})
	release()
	current = current.Add(time.Hour - time.Second)
	assert.True(t, IsDegraded(60, ""), "a failed probe lengthens the cooldown to 1h")

	// Failing probes step up hourly: 2h, 3h, 4h, 5h, 6h cap.
	for _, wantCooldown := range []time.Duration{2 * time.Hour, 3 * time.Hour, 4 * time.Hour, 5 * time.Hour, 6 * time.Hour, 6 * time.Hour} {
		current = current.Add(time.Second)
		assert.False(t, IsDegraded(60, ""))
		current = current.Add(200 * time.Millisecond)
		RecordAttempt(60, AttemptSample{LatencyMs: 200, Success: false})
		current = current.Add(wantCooldown - time.Second)
		assert.True(t, IsDegraded(60, ""), "expected cooldown %s", wantCooldown)
	}
	current = current.Add(time.Second)
	assert.False(t, IsDegraded(60, ""))

	// Old failures no longer count: one ordinary failure is not a repeated one.
	current = current.Add(failureMemoryWindow)
	RecordAttempt(60, AttemptSample{LatencyMs: 200, Success: false})
	assert.False(t, IsDegraded(60, ""))
}

func TestDemotionThresholdsAndCooldownLadder(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)

	current := time.Date(2026, 12, 22, 12, 0, 0, 0, time.UTC)
	nowFunc = func() time.Time { return current }

	// Cooldown ladder helper: 10m -> 1h -> 2h -> 3h -> 4h -> 5h -> 6h -> 6h.
	assert.Equal(t, 10*time.Minute, demoteCooldown(1))
	assert.Equal(t, time.Hour, demoteCooldown(2))
	assert.Equal(t, 2*time.Hour, demoteCooldown(3))
	assert.Equal(t, 3*time.Hour, demoteCooldown(4))
	assert.Equal(t, 4*time.Hour, demoteCooldown(5))
	assert.Equal(t, 5*time.Hour, demoteCooldown(6))
	assert.Equal(t, 6*time.Hour, demoteCooldown(7))
	assert.Equal(t, 6*time.Hour, demoteCooldown(10))

	// Pure timeout: 1 hit demotes for 10m.
	RecordAttempt(201, AttemptSample{Model: "m", LatencyMs: 5000, Success: false, FailureKind: FailureTimeout})
	assert.True(t, IsSoftDemoted(201, "m"))
	current = current.Add(10*time.Minute - time.Second)
	assert.True(t, IsSoftDemoted(201, "m"))
	current = current.Add(time.Second)
	assert.False(t, IsSoftDemoted(201, "m"))

	// Access rejection: 1 hit demotes for 10m.
	RecordAttempt(202, AttemptSample{Model: "m", LatencyMs: 200, Success: false, FailureKind: FailureAccessRejection})
	assert.True(t, IsSoftDemoted(202, "m"))

	// Upstream async: 1st hit (even success) does NOT demote; 2nd consecutive hit demotes 10m;
	// sync success resets streak; 3rd hit after cooldown extends to 1h.
	RecordAttempt(203, AttemptSample{Model: "img", LatencyMs: 40000, Success: true, FailureKind: FailureUpstreamAsync, SkipLatencyDemotion: true})
	assert.False(t, IsSoftDemoted(203, "img"))
	RecordAttempt(203, AttemptSample{Model: "img", LatencyMs: 1000, Success: true, SkipLatencyDemotion: true})
	RecordAttempt(203, AttemptSample{Model: "img", LatencyMs: 40000, Success: true, FailureKind: FailureUpstreamAsync, SkipLatencyDemotion: true})
	assert.False(t, IsSoftDemoted(203, "img"), "sync success clears upstream-async streak")
	RecordAttempt(203, AttemptSample{Model: "img", LatencyMs: 40000, Success: false, FailureKind: FailureUpstreamAsync, SkipLatencyDemotion: true})
	assert.True(t, IsSoftDemoted(203, "img"), "2 consecutive upstream-async triggers demote")
	current = current.Add(10 * time.Minute)
	assert.False(t, IsSoftDemoted(203, "img"))
	current = current.Add(40 * time.Second)
	RecordAttempt(203, AttemptSample{Model: "img", LatencyMs: 40000, Success: true, FailureKind: FailureUpstreamAsync, SkipLatencyDemotion: true})
	current = current.Add(time.Hour - time.Second)
	assert.True(t, IsSoftDemoted(203, "img"), "failed recovery probe extends cooldown to 1h")

	// Rate limit & slow image 502: require 2 consecutive hits.
	RecordAttempt(204, AttemptSample{Model: "img", LatencyMs: 60000, Success: false, FailureKind: FailureUpstream, SkipLatencyDemotion: true})
	assert.False(t, IsSoftDemoted(204, "img"), "slow non-timeout image 502 waits for 2nd consecutive failure")
	RecordAttempt(204, AttemptSample{Model: "img", LatencyMs: 60000, Success: false, FailureKind: FailureUpstream, SkipLatencyDemotion: true})
	assert.True(t, IsSoftDemoted(204, "img"))

	// 502 -> Async (succeeded) -> 502 does not treat the two 502s as consecutive failures.
	RecordAttempt(206, AttemptSample{Model: "img", LatencyMs: 500, Success: false, FailureKind: FailureUpstream, SkipLatencyDemotion: true})
	RecordAttempt(206, AttemptSample{Model: "img", LatencyMs: 40000, Success: true, FailureKind: FailureUpstreamAsync, SkipLatencyDemotion: true})
	RecordAttempt(206, AttemptSample{Model: "img", LatencyMs: 500, Success: false, FailureKind: FailureUpstream, SkipLatencyDemotion: true})
	assert.False(t, IsSoftDemoted(206, "img"), "successful upstream async resets consecutive failure count")

	RecordAttempt(205, AttemptSample{Model: "chat", LatencyMs: 100, Success: false, FailureKind: FailureRateLimit})
	assert.False(t, IsSoftDemoted(205, "chat"))
	RecordAttempt(205, AttemptSample{Model: "chat", LatencyMs: 100, Success: false, FailureKind: FailureRateLimit})
	assert.True(t, IsSoftDemoted(205, "chat"))
}

func TestFastRejectionsDoNotMakeAChannelLookFast(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)

	RecordAttempt(70, AttemptSample{LatencyMs: 40, Success: false})
	RecordAttempt(71, AttemptSample{LatencyMs: 30000, Success: true})
	candidates := []Candidate{{ChannelID: 70, Weight: 100}, {ChannelID: 71, Weight: 100}}
	assert.Equal(t, 1, selectCandidateWithRNG(candidates, "", func(n int) int { return 0 }, func() float64 { return 0.99 }))
}

func TestSelectCandidateStrictlyAvoidsPendingDisablePeer(t *testing.T) {
	ResetForTest()
	t.Cleanup(ResetForTest)

	MarkPendingDisable(10, 30*time.Second)
	candidates := []Candidate{
		{ChannelID: 10, Weight: 100},
		{ChannelID: 20, Weight: 100},
	}
	// Even on exploration roll (< 0.05), pending-disable channel must not be picked.
	assert.Equal(t, 1, selectCandidateWithRNG(candidates, "", func(n int) int { return 0 }, func() float64 { return 0.0 }))
}
