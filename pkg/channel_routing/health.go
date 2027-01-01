package channelrouting

import (
	"slices"
	"sync"
	"sync/atomic"
	"time"
)

// FailureKind classifies the outcome of an upstream attempt for per-(channel, model)
// demotion decisions.
type FailureKind uint8

const (
	FailureNone FailureKind = iota
	FailureTimeout
	FailureUpstreamAsync
	FailureAccessRejection
	FailureUpstream
	FailureRateLimit
)

const (
	// Transient upstream failures, rate limits, and task-induced upstream async
	// responses demote after two consecutive occurrences. Pure timeouts and
	// channel/model access rejections demote on the first occurrence.
	failureDemoteThreshold = 2
	asyncDemoteThreshold   = 2
	slowFailureMs          = 30_000

	firstDemoteCooldown = 10 * time.Minute
	cooldownStep        = time.Hour
	maxDemoteCooldown   = 6 * time.Hour

	// failureMemoryWindow is long enough for a model that is requested a few
	// times a day to keep learning from its earlier failures.
	failureMemoryWindow = 72 * time.Hour
)

// demoteCooldown returns the cooldown duration for the given demotion streak:
// 1st -> 10m, 2nd -> 1h, 3rd -> 2h, 4th -> 3h, 5th -> 4h, 6th -> 5h, 7th+ -> 6h cap.
func demoteCooldown(streak int) time.Duration {
	if streak <= 1 {
		return firstDemoteCooldown
	}
	return min(time.Duration(streak-1)*cooldownStep, maxDemoteCooldown)
}

func effectiveFailureKind(sample AttemptSample) FailureKind {
	if sample.FailureKind != FailureNone {
		return sample.FailureKind
	}
	if sample.Success {
		return FailureNone
	}
	if sample.IsTimeout {
		return FailureTimeout
	}
	return FailureUpstream
}

type healthKey struct {
	channelID int
	model     string
}

// modelHealth is the failure record of one channel for one model. It exists
// from the first tracked failure or upstream-async trigger until a genuine
// synchronous success, so a channel can stay demoted for a model it cannot
// serve well while it keeps serving the others.
type modelHealth struct {
	// inFlight counts the attempts started since the record exists. Once the
	// cooldown is over the first of them is the recovery probe, and the
	// channel stays demoted for everyone else until it reports back.
	inFlight atomic.Int64
	// demotedUntil is a Unix time in milliseconds, 0 before the first demotion.
	demotedUntil atomic.Int64

	mu                  sync.Mutex
	consecutiveFailures int
	consecutiveAsync    int
	demoteStreak        int
	lastFailure         time.Time
}

var healthStates sync.Map // map[healthKey]*modelHealth

func loadHealth(channelID int, model string) *modelHealth {
	if entry, ok := healthStates.Load(healthKey{channelID, model}); ok {
		return entry.(*modelHealth)
	}
	return nil
}

func (h *modelHealth) degraded(now time.Time) bool {
	if h == nil {
		return false
	}
	until := h.demotedUntil.Load()
	return until > 0 && (now.UnixMilli() < until || h.inFlight.Load() > 0)
}

func recordModelOutcome(channelID int, sample AttemptSample, kind FailureKind, now time.Time) {
	if kind == FailureNone {
		return
	}
	key := healthKey{channelID, sample.Model}
	entry, known := healthStates.Load(key)
	if !known {
		healthStates.Range(func(other, value any) bool {
			record := value.(*modelHealth)
			record.mu.Lock()
			forgotten := !record.lastFailure.IsZero() && now.Sub(record.lastFailure) > failureMemoryWindow
			record.mu.Unlock()
			if forgotten {
				healthStates.Delete(other)
			}
			return true
		})
		entry, _ = healthStates.LoadOrStore(key, &modelHealth{})
	}
	health := entry.(*modelHealth)

	health.mu.Lock()
	defer health.mu.Unlock()
	if !health.lastFailure.IsZero() && now.Sub(health.lastFailure) > failureMemoryWindow {
		health.consecutiveFailures, health.consecutiveAsync, health.demoteStreak = 0, 0, 0
		health.demotedUntil.Store(0)
	}
	health.lastFailure = now

	shouldDemote := false
	switch kind {
	case FailureTimeout, FailureAccessRejection:
		health.consecutiveFailures++
		health.consecutiveAsync = 0
		shouldDemote = true
	case FailureUpstreamAsync:
		health.consecutiveAsync++
		if sample.Success {
			health.consecutiveFailures = 0
		}
		shouldDemote = health.consecutiveAsync >= asyncDemoteThreshold
	case FailureUpstream, FailureRateLimit:
		health.consecutiveFailures++
		health.consecutiveAsync = 0
		// An early first token does not make a long, truncated generation cheap.
		// Use the existing slow-failure budget, excluding image generation and
		// ordinary responses with a terminal (including business rejections).
		slowFailure := !sample.SkipLatencyDemotion && (sample.TtftMs <= 0 || sample.InterruptedStream) && sample.LatencyMs >= slowFailureMs
		shouldDemote = slowFailure || health.consecutiveFailures >= failureDemoteThreshold || health.demoteStreak > 0
	default:
		return
	}
	if !shouldDemote {
		return
	}

	// Only a failed recovery probe (or an attempt started after cooldown expiry)
	// lengthens the cooldown. Concurrent attempts from the same outage do not
	// double-increment demoteStreak.
	demotedUntil := health.demotedUntil.Load()
	if demotedUntil == 0 || now.UnixMilli()-max(sample.LatencyMs, 0) >= demotedUntil {
		health.demoteStreak++
	}
	cooldown := demoteCooldown(health.demoteStreak)
	health.demotedUntil.Store(max(demotedUntil, now.Add(cooldown).UnixMilli()))
}

// softDemotion reports the models channelID is currently demoted for and when
// the last of those demotions ends.
func softDemotion(channelID int, now time.Time) (models []string, until int64) {
	healthStates.Range(func(key, value any) bool {
		if id := key.(healthKey); id.channelID == channelID {
			if health := value.(*modelHealth); health.degraded(now) {
				models = append(models, id.model)
				until = max(until, health.demotedUntil.Load()/1000)
			}
		}
		return true
	})
	slices.Sort(models)
	return models, until
}

// ClearSoftDemotion forgets every failure of channelID after an administrator
// changed or re-enabled it.
func ClearSoftDemotion(channelID int) {
	healthStates.Range(func(key, _ any) bool {
		if key.(healthKey).channelID == channelID {
			healthStates.Delete(key)
		}
		return true
	})
	ClearPendingDisable(channelID)
}

// ClearModelSoftDemotion forgets the failures of channelID for the one model a
// health check has just seen working. The other models stay demoted: a passing
// chat model says nothing about an image model on the same channel.
func ClearModelSoftDemotion(channelID int, model string) {
	healthStates.Delete(healthKey{channelID, model})
	ClearPendingDisable(channelID)
}

// IsSoftDemoted reports whether channelID is passed over for model because of
// earlier failures.
func IsSoftDemoted(channelID int, model string) bool {
	return loadHealth(channelID, model).degraded(nowFunc())
}

// IsDegraded reports whether channelID should currently be bypassed for model
// whenever healthier peers, lower priority tiers, or fallback groups exist.
func IsDegraded(channelID int, model string) bool {
	return IsPendingDisable(channelID) || IsSoftDemoted(channelID, model)
}
