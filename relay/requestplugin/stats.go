package requestplugin

import (
	"sync"
	"sync/atomic"
)

type InstanceRuntimeStats struct {
	TotalRuns       uint64  `json:"total_runs"`
	RejectedCount   uint64  `json:"rejected_count"`
	FailOpenCount   uint64  `json:"fail_open_count"`
	ErrorCount      uint64  `json:"error_count"`
	TotalDurationMS uint64  `json:"total_duration_ms"`
	AvgDurationMS   float64 `json:"avg_duration_ms"`
}

type instanceCounters struct {
	totalRuns       atomic.Uint64
	rejectedCount   atomic.Uint64
	failOpenCount   atomic.Uint64
	errorCount      atomic.Uint64
	totalDurationMS atomic.Uint64
}

var instanceRuntimeStats sync.Map // map[string]*instanceCounters

func recordInstanceStep(instanceID string, step Step) {
	if instanceID == "" {
		return
	}
	raw, ok := instanceRuntimeStats.Load(instanceID)
	if !ok {
		raw, _ = instanceRuntimeStats.LoadOrStore(instanceID, &instanceCounters{})
	}
	counters := raw.(*instanceCounters)
	counters.totalRuns.Add(1)
	if step.DurationMS > 0 {
		counters.totalDurationMS.Add(uint64(step.DurationMS))
	}
	switch step.Action {
	case "reject", "stop":
		counters.rejectedCount.Add(1)
	case "fail":
		counters.errorCount.Add(1)
	}
	for _, finding := range step.Findings {
		if finding.Rule == "fail_open" {
			counters.failOpenCount.Add(1)
			break
		}
	}
}

func GetInstanceRuntimeStats() map[string]InstanceRuntimeStats {
	out := make(map[string]InstanceRuntimeStats)
	instanceRuntimeStats.Range(func(key, value any) bool {
		id := key.(string)
		counters := value.(*instanceCounters)
		total := counters.totalRuns.Load()
		duration := counters.totalDurationMS.Load()
		avg := 0.0
		if total > 0 {
			avg = float64(duration) / float64(total)
		}
		out[id] = InstanceRuntimeStats{
			TotalRuns:       total,
			RejectedCount:   counters.rejectedCount.Load(),
			FailOpenCount:   counters.failOpenCount.Load(),
			ErrorCount:      counters.errorCount.Load(),
			TotalDurationMS: duration,
			AvgDurationMS:   avg,
		}
		return true
	})
	return out
}

func ResetInstanceRuntimeStatsForTest() {
	instanceRuntimeStats.Clear()
}
