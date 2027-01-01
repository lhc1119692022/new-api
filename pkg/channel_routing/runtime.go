package channelrouting

import (
	"cmp"
	"math"
	"math/rand/v2"
	"slices"
	"sync"
	"sync/atomic"
	"time"
)

const (
	ewmaAlpha              = 0.30
	errRateAlpha           = 0.25
	staleTelemetryWindow   = 15 * time.Minute
	recentSampleRingSize   = 32
	explorationProbability = 0.05
	defaultColdBaselineMs  = 1000.0
	minScoreLatencyMs      = 50.0
)

type Candidate struct {
	ChannelID int
	Weight    int
}

type TieredCandidate struct {
	ChannelID int
	Priority  int64
	Weight    int
}

type AttemptSample struct {
	// Model is the requested model; failures are remembered per model.
	Model               string
	TtftMs              int64
	LatencyMs           int64
	Success             bool
	IsTimeout           bool
	FailureKind         FailureKind
	PeerMedianMs        int64
	SkipLatencyDemotion bool
	// InterruptedStream means a required terminal was lost, not a client cancellation.
	InterruptedStream bool
}

type RuntimeSnapshot struct {
	ChannelID         int      `json:"channel_id"`
	EwmaTtftMs        int64    `json:"ewma_ttft_ms"`
	EwmaLatencyMs     int64    `json:"ewma_latency_ms"`
	P50TtftMs         int64    `json:"p50_ttft_ms"`
	P95TtftMs         int64    `json:"p95_ttft_ms"`
	InFlight          int64    `json:"in_flight"`
	SampleCount       int64    `json:"sample_count"`
	ErrorRate         float64  `json:"error_rate"`
	SoftDemoted       bool     `json:"soft_demoted"`
	SoftDemotedModels []string `json:"soft_demoted_models,omitempty"`
	SoftDemotedUntil  int64    `json:"soft_demoted_until,omitempty"`
	LastUpdated       int64    `json:"last_updated,omitempty"`
}

type channelTelemetrySnapshot struct {
	ewmaTtftMs          float64
	ewmaErrRate         float64
	sampleCount         int64
	pendingDisableUntil time.Time
	lastUpdated         time.Time
}

type channelState struct {
	inFlight  atomic.Int64
	telemetry atomic.Pointer[channelTelemetrySnapshot]

	mu                  sync.Mutex
	ewmaTtftMs          float64
	ewmaLatencyMs       float64
	ewmaErrRate         float64
	sampleCount         int64
	ring                [recentSampleRingSize]int64
	ringLen             int
	ringNext            int
	pendingDisableUntil time.Time
	lastUpdated         time.Time
}

func (s *channelState) storeTelemetryLocked() {
	s.telemetry.Store(&channelTelemetrySnapshot{
		ewmaTtftMs:          s.ewmaTtftMs,
		ewmaErrRate:         s.ewmaErrRate,
		sampleCount:         s.sampleCount,
		pendingDisableUntil: s.pendingDisableUntil,
		lastUpdated:         s.lastUpdated,
	})
}

type candidateView struct {
	index          int
	channelID      int
	weight         int
	hasFresh       bool
	ewmaMs         float64
	errRate        float64
	inFlight       int64
	sampleCount    int64
	softDemoted    bool
	pendingDisable bool
}

var (
	channelStates sync.Map // map[int]*channelState
	nowFunc       = time.Now
)

func getOrCreateState(channelID int) *channelState {
	if existing, ok := channelStates.Load(channelID); ok {
		return existing.(*channelState)
	}
	created := &channelState{}
	actual, _ := channelStates.LoadOrStore(channelID, created)
	return actual.(*channelState)
}

func loadState(channelID int) (*channelState, bool) {
	existing, ok := channelStates.Load(channelID)
	if !ok {
		return nil, false
	}
	return existing.(*channelState), true
}

// AcquireInFlight tracks an active upstream attempt for model on channelID and
// returns an idempotent release function.
func AcquireInFlight(channelID int, model string) func() {
	if channelID <= 0 {
		return func() {}
	}
	state := getOrCreateState(channelID)
	state.inFlight.Add(1)
	health := loadHealth(channelID, model)
	if health != nil {
		health.inFlight.Add(1)
	}
	var once sync.Once
	return func() {
		once.Do(func() {
			if health != nil {
				health.inFlight.Add(-1)
			}
			for {
				current := state.inFlight.Load()
				if current <= 0 {
					return
				}
				if state.inFlight.CompareAndSwap(current, current-1) {
					return
				}
			}
		})
	}
}

// RecordAttempt records a completed relay attempt's timing and health outcome
// into the channel's rolling EWMA and percentile window, and into the failure
// record of the channel for the requested model.
func RecordAttempt(channelID int, sample AttemptSample) {
	if channelID <= 0 {
		return
	}
	now := nowFunc()
	state := getOrCreateState(channelID)

	// A failure has no useful speed: a channel that rejects everything within
	// milliseconds must not look like the fastest one.
	kind := effectiveFailureKind(sample)
	var observedMs, latencyMs int64
	switch {
	case sample.Success && kind == FailureNone:
		healthStates.Delete(healthKey{channelID, sample.Model})
		latencyMs = max(sample.LatencyMs, 0)
		observedMs = sample.TtftMs
		if observedMs <= 0 {
			observedMs = latencyMs
		}
	case kind == FailureUpstreamAsync:
		recordModelOutcome(channelID, sample, kind, now)
		if sample.Success {
			latencyMs = max(sample.LatencyMs, 0)
			observedMs = sample.TtftMs
			if observedMs <= 0 {
				observedMs = latencyMs
			}
		}
	default:
		recordModelOutcome(channelID, sample, kind, now)
	}

	state.mu.Lock()
	defer state.mu.Unlock()

	if !state.lastUpdated.IsZero() && now.Sub(state.lastUpdated) > staleTelemetryWindow {
		state.ewmaTtftMs = 0
		state.ewmaLatencyMs = 0
		state.ewmaErrRate = 0
		state.ringLen = 0
		state.ringNext = 0
	}

	if observedMs > 0 {
		if state.ewmaTtftMs <= 0 {
			state.ewmaTtftMs = float64(observedMs)
		} else {
			state.ewmaTtftMs = ewmaAlpha*float64(observedMs) + (1-ewmaAlpha)*state.ewmaTtftMs
		}
		state.ring[state.ringNext] = observedMs
		state.ringNext = (state.ringNext + 1) % recentSampleRingSize
		if state.ringLen < recentSampleRingSize {
			state.ringLen++
		}
	}
	if latencyMs > 0 {
		if state.ewmaLatencyMs <= 0 {
			state.ewmaLatencyMs = float64(latencyMs)
		} else {
			state.ewmaLatencyMs = ewmaAlpha*float64(latencyMs) + (1-ewmaAlpha)*state.ewmaLatencyMs
		}
	}

	errValue := 0.0
	if !sample.Success {
		errValue = 1.0
	}
	if state.sampleCount == 0 {
		state.ewmaErrRate = errValue
	} else {
		state.ewmaErrRate = errRateAlpha*errValue + (1-errRateAlpha)*state.ewmaErrRate
	}
	state.sampleCount++
	state.lastUpdated = now

	state.storeTelemetryLocked()
}

// MarkPendingDisable isolates channelID from routing for ttl while an
// asynchronous auto-disable update is in flight.
func MarkPendingDisable(channelID int, ttl time.Duration) {
	if channelID <= 0 || ttl <= 0 {
		return
	}
	now := nowFunc()
	state := getOrCreateState(channelID)
	state.mu.Lock()
	state.pendingDisableUntil = now.Add(ttl)
	state.storeTelemetryLocked()
	state.mu.Unlock()
}

// ClearPendingDisable removes any active pending-disable isolation marker.
func ClearPendingDisable(channelID int) {
	if channelID <= 0 {
		return
	}
	state, ok := loadState(channelID)
	if !ok {
		return
	}
	state.mu.Lock()
	state.pendingDisableUntil = time.Time{}
	state.storeTelemetryLocked()
	state.mu.Unlock()
}

// IsPendingDisable reports whether channelID is currently marked pending disable.
func IsPendingDisable(channelID int) bool {
	if channelID <= 0 {
		return false
	}
	state, ok := loadState(channelID)
	if !ok {
		return false
	}
	snap := state.telemetry.Load()
	return snap != nil && !snap.pendingDisableUntil.IsZero() && nowFunc().Before(snap.pendingDisableUntil)
}

// PeerMedianTtftMs returns the median fresh EWMA TTFT across the given sibling
// channels, or 0 if no sibling has fresh latency data.
func PeerMedianTtftMs(channelIDs []int) int64 {
	if len(channelIDs) == 0 {
		return 0
	}
	now := nowFunc()
	values := make([]float64, 0, len(channelIDs))
	for _, channelID := range channelIDs {
		state, ok := loadState(channelID)
		if !ok {
			continue
		}
		snap := state.telemetry.Load()
		if snap != nil && !snap.lastUpdated.IsZero() && now.Sub(snap.lastUpdated) <= staleTelemetryWindow && snap.ewmaTtftMs > 0 {
			values = append(values, snap.ewmaTtftMs)
		}
	}
	return int64(math.Round(medianFloat64InPlace(values)))
}

// SelectCandidate picks one candidate index for model using static weights when
// no fresh runtime telemetry exists, or Peak-EWMA + P2C once live traffic
// observations are present. Degraded candidates are left out while a healthy
// one exists.
func SelectCandidate(candidates []Candidate, model string) int {
	return selectCandidateWithRNG(candidates, model, rand.IntN, rand.Float64)
}

// recoveryTime orders only degraded peers. Pending disables are not probes.
func recoveryTime(channelID int, model string) (int64, bool) {
	if IsPendingDisable(channelID) {
		return 0, false
	}
	if health := loadHealth(channelID, model); health != nil {
		return health.demotedUntil.Load(), true
	}
	return 0, true
}

// SelectTieredCandidate selects one candidate index for model across descending
// priority tiers starting at startTierIdx (clamped to available tiers). When
// every channel in the starting tier is degraded (soft-demoted or pending
// disable), selection fails over to the highest lower-priority tier that still
// has a healthy channel.
func SelectTieredCandidate(candidates []TieredCandidate, startTierIdx int, model string) int {
	return selectTieredCandidateWithRNG(candidates, startTierIdx, model, rand.IntN, rand.Float64)
}

func selectTieredCandidateWithRNG(
	candidates []TieredCandidate,
	startTierIdx int,
	model string,
	rngIntN func(int) int,
	rngFloat64 func() float64,
) int {
	if len(candidates) == 0 {
		return -1
	}
	if len(candidates) == 1 {
		return 0
	}

	uniquePriorities := make([]int64, 0, len(candidates))
	for _, candidate := range candidates {
		if !slices.Contains(uniquePriorities, candidate.Priority) {
			uniquePriorities = append(uniquePriorities, candidate.Priority)
		}
	}
	slices.SortFunc(uniquePriorities, func(a, b int64) int {
		return cmp.Compare(b, a)
	})

	startTierIdx = max(0, min(startTierIdx, len(uniquePriorities)-1))

	tiers := make([][]int, len(uniquePriorities))
	for idx, candidate := range candidates {
		for tierIdx, priority := range uniquePriorities {
			if candidate.Priority == priority {
				tiers[tierIdx] = append(tiers[tierIdx], idx)
				break
			}
		}
	}

	chosenTierIdx := -1
	for tierIdx := startTierIdx; tierIdx < len(tiers); tierIdx++ {
		if slices.ContainsFunc(tiers[tierIdx], func(idx int) bool {
			return !IsDegraded(candidates[idx].ChannelID, model)
		}) {
			chosenTierIdx = tierIdx
			break
		}
	}
	if chosenTierIdx < 0 {
		// Nothing healthy is left. Take the channel whose cooldown ends first,
		// so that requests move through the demoted channels instead of all
		// failing on the highest tier.
		selected, earliest := -1, int64(0)
		for _, tier := range tiers[startTierIdx:] {
			for _, idx := range tier {
				until, ok := recoveryTime(candidates[idx].ChannelID, model)
				if !ok {
					continue
				}
				if selected < 0 || until < earliest {
					selected, earliest = idx, until
				}
			}
		}
		if selected >= 0 {
			return selected
		}
		chosenTierIdx = startTierIdx
	}

	chosenIndices := tiers[chosenTierIdx]
	if len(chosenIndices) == 1 {
		return chosenIndices[0]
	}
	tierCandidates := make([]Candidate, len(chosenIndices))
	for i, idx := range chosenIndices {
		tierCandidates[i] = Candidate{
			ChannelID: candidates[idx].ChannelID,
			Weight:    candidates[idx].Weight,
		}
	}
	selected := selectCandidateWithRNG(tierCandidates, model, rngIntN, rngFloat64)
	if selected >= 0 && selected < len(chosenIndices) {
		return chosenIndices[selected]
	}
	return chosenIndices[0]
}

func selectCandidateWithRNG(
	candidates []Candidate,
	model string,
	rngIntN func(int) int,
	rngFloat64 func() float64,
) int {
	if len(candidates) <= 1 {
		return 0
	}
	now := nowFunc()
	views := make([]candidateView, len(candidates))
	hasAnyTelemetry := false
	freshLatencies := make([]float64, 0, len(candidates))

	for i, candidate := range candidates {
		weight := max(candidate.Weight, 0)
		view := candidateView{
			index:     i,
			channelID: candidate.ChannelID,
			weight:    weight,
		}
		if IsSoftDemoted(candidate.ChannelID, model) {
			view.softDemoted = true
			hasAnyTelemetry = true
		}
		if state, ok := loadState(candidate.ChannelID); ok {
			view.inFlight = state.inFlight.Load()
			if snap := state.telemetry.Load(); snap != nil {
				view.pendingDisable = !snap.pendingDisableUntil.IsZero() && now.Before(snap.pendingDisableUntil)
				if !snap.lastUpdated.IsZero() && now.Sub(snap.lastUpdated) <= staleTelemetryWindow {
					view.hasFresh = snap.ewmaTtftMs > 0 || snap.sampleCount > 0
					view.ewmaMs = snap.ewmaTtftMs
					view.errRate = snap.ewmaErrRate
					view.sampleCount = snap.sampleCount
				}
			}
			if view.hasFresh || view.inFlight > 0 || view.pendingDisable {
				hasAnyTelemetry = true
			}
			if view.hasFresh && view.ewmaMs > 0 {
				freshLatencies = append(freshLatencies, view.ewmaMs)
			}
		}
		views[i] = view
	}

	if !hasAnyTelemetry {
		return weightedPickView(views, rngIntN).index
	}

	peerMedianMs := medianFloat64InPlace(freshLatencies)
	baselineMs := peerMedianMs
	if baselineMs <= 0 {
		baselineMs = defaultColdBaselineMs
	}

	preferred := make([]candidateView, 0, len(views))
	demoted := make([]candidateView, 0, len(views))
	for _, view := range views {
		if view.pendingDisable {
			continue
		}
		if view.softDemoted {
			demoted = append(demoted, view)
		} else {
			preferred = append(preferred, view)
		}
	}

	pool := views
	switch {
	case len(preferred) > 0:
		pool = preferred
	case len(demoted) > 0:
		pool = demoted
	}

	if len(pool) == 1 {
		return pool[0].index
	}

	if rngFloat64() < explorationProbability {
		return weightedPickView(pool, rngIntN).index
	}

	first := weightedPickView(pool, rngIntN)
	second, ok := weightedPickDistinctView(pool, first.index, rngIntN)
	if !ok {
		return first.index
	}

	if candidateCost(second, baselineMs) < candidateCost(first, baselineMs) {
		return second.index
	}
	return first.index
}

func candidateCost(view candidateView, baselineMs float64) float64 {
	latency := view.ewmaMs
	if latency <= 0 {
		latency = baselineMs
	}
	latency = max(latency, minScoreLatencyMs)
	errMultiplier := 1.0 + 4.0*math.Max(0, min(view.errRate, 1.0))
	return latency * float64(view.inFlight+1) * errMultiplier
}

func effectiveWeight(views []candidateView) (int, int, int) {
	sumWeight := 0
	for _, view := range views {
		sumWeight += view.weight
	}
	smoothingFactor := 1
	smoothingAdjustment := 0
	if sumWeight == 0 {
		sumWeight = len(views) * 100
		smoothingAdjustment = 100
	} else if sumWeight/len(views) < 10 {
		smoothingFactor = 100
	}
	return sumWeight * smoothingFactor, smoothingFactor, smoothingAdjustment
}

func weightedPickView(views []candidateView, rngIntN func(int) int) candidateView {
	if len(views) == 1 {
		return views[0]
	}
	totalWeight, factor, adjustment := effectiveWeight(views)
	if totalWeight <= 0 {
		return views[0]
	}
	pick := rngIntN(totalWeight)
	for _, view := range views {
		pick -= view.weight*factor + adjustment
		if pick < 0 {
			return view
		}
	}
	return views[len(views)-1]
}

func weightedPickDistinctView(views []candidateView, excludeIndex int, rngIntN func(int) int) (candidateView, bool) {
	filtered := make([]candidateView, 0, len(views)-1)
	for _, view := range views {
		if view.index != excludeIndex {
			filtered = append(filtered, view)
		}
	}
	if len(filtered) == 0 {
		return candidateView{}, false
	}
	return weightedPickView(filtered, rngIntN), true
}

func GetSnapshot(channelID int) (RuntimeSnapshot, bool) {
	state, ok := loadState(channelID)
	if !ok {
		return RuntimeSnapshot{}, false
	}
	now := nowFunc()
	inFlight := state.inFlight.Load()
	demotedModels, demotedUntil := softDemotion(channelID, now)

	state.mu.Lock()
	defer state.mu.Unlock()

	if state.lastUpdated.IsZero() || now.Sub(state.lastUpdated) > staleTelemetryWindow {
		if inFlight == 0 && len(demotedModels) == 0 {
			return RuntimeSnapshot{}, false
		}
		return RuntimeSnapshot{
			ChannelID:         channelID,
			InFlight:          inFlight,
			SoftDemoted:       len(demotedModels) > 0,
			SoftDemotedModels: demotedModels,
			SoftDemotedUntil:  demotedUntil,
		}, true
	}

	samples := make([]int64, state.ringLen)
	copy(samples, state.ring[:state.ringLen])
	slices.Sort(samples)

	return RuntimeSnapshot{
		ChannelID:         channelID,
		EwmaTtftMs:        int64(math.Round(state.ewmaTtftMs)),
		EwmaLatencyMs:     int64(math.Round(state.ewmaLatencyMs)),
		P50TtftMs:         percentileInt64(samples, 0.50),
		P95TtftMs:         percentileInt64(samples, 0.95),
		InFlight:          inFlight,
		SampleCount:       state.sampleCount,
		ErrorRate:         math.Round(state.ewmaErrRate*10000) / 10000,
		SoftDemoted:       len(demotedModels) > 0,
		SoftDemotedModels: demotedModels,
		SoftDemotedUntil:  demotedUntil,
		LastUpdated:       state.lastUpdated.Unix(),
	}, true
}

func GetSnapshots(channelIDs []int) map[int]RuntimeSnapshot {
	result := make(map[int]RuntimeSnapshot, len(channelIDs))
	for _, channelID := range channelIDs {
		if snap, ok := GetSnapshot(channelID); ok {
			result[channelID] = snap
		}
	}
	return result
}

func ResetForTest() {
	channelStates.Range(func(key, _ any) bool {
		channelStates.Delete(key)
		return true
	})
	healthStates.Clear()
	nowFunc = time.Now
}

func medianFloat64InPlace(values []float64) float64 {
	if len(values) == 0 {
		return 0
	}
	slices.Sort(values)
	mid := len(values) / 2
	if len(values)%2 == 1 {
		return values[mid]
	}
	return (values[mid-1] + values[mid]) / 2
}

func percentileInt64(sorted []int64, p float64) int64 {
	if len(sorted) == 0 {
		return 0
	}
	if p <= 0 {
		return sorted[0]
	}
	if p >= 1 {
		return sorted[len(sorted)-1]
	}
	idx := int(math.Ceil(p*float64(len(sorted)))) - 1
	idx = max(0, min(idx, len(sorted)-1))
	return sorted[idx]
}
