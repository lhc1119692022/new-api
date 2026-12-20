package perfmetrics

import "sync/atomic"

type Store interface {
	Record(sample Sample)
	Query(params QueryParams) (QueryResult, error)
}

type Sample struct {
	TaskKind     string
	Model        string
	Group        string
	Timestamp    int64
	LatencyMs    int64
	TtftMs       int64
	HasTtft      bool
	Success      bool
	OutputTokens int64
	GenerationMs int64
	PromptTokens int64
	CachedTokens int64
}

type QueryParams struct {
	Model string
	Group string
	Hours int
	// AllowedGroups restricts both the per-group results and the model summary;
	// nil allows every group.
	AllowedGroups []string
}

// Summary is the request-weighted aggregate over every bucket in the window.
type Summary struct {
	AvgLatencyMs    int64    `json:"avg_latency_ms"`
	LastLatencyMs   int64    `json:"last_latency_ms,omitempty"`
	LastSampleAt    int64    `json:"last_sample_at,omitempty"`
	SuccessRate     float64  `json:"success_rate"`
	AvgTps          float64  `json:"avg_tps"`
	TpsInsufficient bool     `json:"tps_insufficient,omitempty"`
	CacheHitRate    *float64 `json:"cache_hit_rate,omitempty"`
}

type BucketPoint struct {
	Ts           int64    `json:"ts"`
	AvgTtftMs    int64    `json:"avg_ttft_ms"`
	AvgLatencyMs int64    `json:"avg_latency_ms"`
	SuccessRate  float64  `json:"success_rate"`
	AvgTps       float64  `json:"avg_tps"`
	CacheHitRate *float64 `json:"cache_hit_rate,omitempty"`
}

type GroupResult struct {
	Group           string        `json:"group"`
	AvgTtftMs       int64         `json:"avg_ttft_ms"`
	AvgLatencyMs    int64         `json:"avg_latency_ms"`
	LastLatencyMs   int64         `json:"last_latency_ms,omitempty"`
	LastSampleAt    int64         `json:"last_sample_at,omitempty"`
	SuccessRate     float64       `json:"success_rate"`
	AvgTps          float64       `json:"avg_tps"`
	TpsInsufficient bool          `json:"tps_insufficient,omitempty"`
	CacheHitRate    *float64      `json:"cache_hit_rate,omitempty"`
	Series          []BucketPoint `json:"series"`
}

type QueryResult struct {
	ModelName    string        `json:"model_name"`
	SeriesSchema string        `json:"series_schema"`
	Summary      *Summary      `json:"summary"`
	Series       []BucketPoint `json:"series"`
	WindowStart  int64         `json:"window_start"`
	WindowEnd    int64         `json:"window_end"`
	Groups       []GroupResult `json:"groups"`
}

type SuccessRatePoint struct {
	Ts          int64   `json:"ts"`
	SuccessRate float64 `json:"success_rate"`
}

type ModelSummary struct {
	ModelName           string             `json:"model_name"`
	BestGroup           string             `json:"best_group,omitempty"`
	AvgLatencyMs        int64              `json:"avg_latency_ms"`
	SuccessRate         float64            `json:"success_rate"`
	AvgTps              float64            `json:"avg_tps"`
	TpsInsufficient     bool               `json:"tps_insufficient,omitempty"`
	CacheHitRate        *float64           `json:"cache_hit_rate,omitempty"`
	RecentSuccessSeries []SuccessRatePoint `json:"recent_success_series,omitempty"`
	RequestCount        int64              `json:"-"`
}

type SummaryAllResult struct {
	Summary     *Summary       `json:"summary"`
	WindowStart int64          `json:"window_start"`
	WindowEnd   int64          `json:"window_end"`
	Models      []ModelSummary `json:"models"`
	// RecentSuccessSeries contains up to 24 nonempty hours from the last 7 days,
	// including requested models with no traffic in the summary window.
	RecentSuccessSeries map[string][]SuccessRatePoint `json:"recent_success_series,omitempty"`
}

type bucketKey struct {
	taskKind string
	model    string
	group    string
	bucketTs int64
}

type latestSampleKey struct {
	model string
	group string
}

type latestSample struct {
	timestamp int64
	latencyMs int64
}

type atomicLatestSample struct {
	value atomic.Pointer[latestSample]
}

func (a *atomicLatestSample) update(ts int64, latencyMs int64) {
	if ts <= 0 {
		return
	}
	for {
		prev := a.value.Load()
		var next latestSample
		if prev == nil {
			next = latestSample{timestamp: ts, latencyMs: latencyMs}
		} else if ts < prev.timestamp {
			return
		} else if ts == prev.timestamp {
			if latencyMs <= 0 || latencyMs == prev.latencyMs {
				return
			}
			next = latestSample{timestamp: ts, latencyMs: latencyMs}
		} else {
			nextLatency := latencyMs
			if nextLatency <= 0 && prev.latencyMs > 0 {
				nextLatency = prev.latencyMs
			}
			next = latestSample{timestamp: ts, latencyMs: nextLatency}
		}
		if a.value.CompareAndSwap(prev, &next) {
			return
		}
	}
}

func (a *atomicLatestSample) load() latestSample {
	if ptr := a.value.Load(); ptr != nil {
		return *ptr
	}
	return latestSample{}
}

func pickNewerSample(current latestSample, candidate latestSample) latestSample {
	if candidate.timestamp <= 0 {
		return current
	}
	if candidate.timestamp > current.timestamp {
		if candidate.latencyMs <= 0 && current.latencyMs > 0 {
			candidate.latencyMs = current.latencyMs
		}
		return candidate
	}
	if candidate.timestamp == current.timestamp && candidate.latencyMs > 0 && current.latencyMs <= 0 {
		return candidate
	}
	return current
}

type counters struct {
	requestCount   int64
	successCount   int64
	totalLatencyMs int64
	ttftSumMs      int64
	ttftCount      int64
	outputTokens   int64
	generationMs   int64
	tpsCount       int64
	promptTokens   int64
	cachedTokens   int64
}

type atomicBucket struct {
	requestCount   atomic.Int64
	successCount   atomic.Int64
	totalLatencyMs atomic.Int64
	ttftSumMs      atomic.Int64
	ttftCount      atomic.Int64
	outputTokens   atomic.Int64
	generationMs   atomic.Int64
	tpsCount       atomic.Int64
	promptTokens   atomic.Int64
	cachedTokens   atomic.Int64
}

func (b *atomicBucket) add(sample Sample) {
	b.requestCount.Add(1)
	if sample.Success {
		b.successCount.Add(1)
	}
	if sample.LatencyMs > 0 {
		b.totalLatencyMs.Add(sample.LatencyMs)
	}
	if sample.HasTtft && sample.TtftMs >= 0 {
		b.ttftSumMs.Add(sample.TtftMs)
		b.ttftCount.Add(1)
	}
	if sample.OutputTokens > 0 && sample.GenerationMs > 0 {
		b.outputTokens.Add(sample.OutputTokens)
		b.generationMs.Add(sample.GenerationMs)
		b.tpsCount.Add(1)
	}
	if sample.PromptTokens > 0 {
		cached := min(max(sample.CachedTokens, 0), sample.PromptTokens)
		b.promptTokens.Add(sample.PromptTokens)
		if cached > 0 {
			b.cachedTokens.Add(cached)
		}
	}
}

func (b *atomicBucket) snapshot() counters {
	return counters{
		requestCount:   b.requestCount.Load(),
		successCount:   b.successCount.Load(),
		totalLatencyMs: b.totalLatencyMs.Load(),
		ttftSumMs:      b.ttftSumMs.Load(),
		ttftCount:      b.ttftCount.Load(),
		outputTokens:   b.outputTokens.Load(),
		generationMs:   b.generationMs.Load(),
		tpsCount:       b.tpsCount.Load(),
		promptTokens:   b.promptTokens.Load(),
		cachedTokens:   b.cachedTokens.Load(),
	}
}

func (b *atomicBucket) drain() counters {
	return counters{
		requestCount:   b.requestCount.Swap(0),
		successCount:   b.successCount.Swap(0),
		totalLatencyMs: b.totalLatencyMs.Swap(0),
		ttftSumMs:      b.ttftSumMs.Swap(0),
		ttftCount:      b.ttftCount.Swap(0),
		outputTokens:   b.outputTokens.Swap(0),
		generationMs:   b.generationMs.Swap(0),
		tpsCount:       b.tpsCount.Swap(0),
		promptTokens:   b.promptTokens.Swap(0),
		cachedTokens:   b.cachedTokens.Swap(0),
	}
}

func (b *atomicBucket) addCounters(c counters) {
	if c.requestCount != 0 {
		b.requestCount.Add(c.requestCount)
	}
	if c.successCount != 0 {
		b.successCount.Add(c.successCount)
	}
	if c.totalLatencyMs != 0 {
		b.totalLatencyMs.Add(c.totalLatencyMs)
	}
	if c.ttftSumMs != 0 {
		b.ttftSumMs.Add(c.ttftSumMs)
	}
	if c.ttftCount != 0 {
		b.ttftCount.Add(c.ttftCount)
	}
	if c.outputTokens != 0 {
		b.outputTokens.Add(c.outputTokens)
	}
	if c.generationMs != 0 {
		b.generationMs.Add(c.generationMs)
	}
	if c.tpsCount != 0 {
		b.tpsCount.Add(c.tpsCount)
	}
	if c.promptTokens != 0 {
		b.promptTokens.Add(c.promptTokens)
	}
	if c.cachedTokens != 0 {
		b.cachedTokens.Add(c.cachedTokens)
	}
}
