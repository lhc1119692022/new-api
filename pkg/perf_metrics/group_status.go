package perfmetrics

import (
	"math"
	"sort"
	"time"

	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/perf_metrics_setting"
)

const maxTopModelsPerGroup = 50

// RecentHealthBuckets is the number of unmerged samples needed by the status classifier.
const RecentHealthBuckets = 3

type modelHistory struct {
	tasks  map[string]*modelHistory
	slots  map[int64]counters
	recent [RecentHealthBuckets]GroupBucketPoint
}

func (h *modelHistory) addTask(kind string, ts, slot int64, sample counters) {
	if !validCapabilitySet[kind] || sample.requestCount == 0 {
		return
	}
	if h.tasks == nil {
		h.tasks = make(map[string]*modelHistory)
	}
	if h.tasks[kind] == nil {
		h.tasks[kind] = &modelHistory{slots: make(map[int64]counters)}
	}
	h.tasks[kind].add(ts, slot, sample)
}

func (h *modelHistory) add(ts, slot int64, sample counters) {
	h.slots[slot] = addCounters(h.slots[slot], sample)
	// Persisted and hot samples can arrive out of order or share a timestamp.
	// Keep the newest source buckets for health independently of chart resolution.
	point := GroupBucketPoint{Ts: ts, RequestCount: sample.requestCount, SuccessCount: sample.successCount}
	for i := len(h.recent) - 1; i >= 0; i-- {
		if point.Ts == h.recent[i].Ts {
			h.recent[i].RequestCount += point.RequestCount
			h.recent[i].SuccessCount += point.SuccessCount
			return
		}
		if point.Ts > h.recent[i].Ts {
			point, h.recent[i] = h.recent[i], point
		}
	}
}

type GroupBucketPoint struct {
	Ts           int64   `json:"ts"`
	RequestCount int64   `json:"request_count"`
	SuccessCount int64   `json:"success_count"`
	SuccessRate  float64 `json:"success_rate"`
	AvgLatencyMs int64   `json:"avg_latency_ms"`
	AvgTtftMs    int64   `json:"avg_ttft_ms"`
	AvgTps       float64 `json:"avg_tps"`
}

type GroupModelMetric struct {
	TaskMetrics     []GroupModelMetric `json:"task_metrics,omitempty"`
	RecentBuckets   []GroupBucketPoint `json:"-"`
	Status          string             `json:"status,omitempty"`
	Series          []GroupBucketPoint `json:"series,omitempty"`
	ModelName       string             `json:"model_name"`
	ModelKind       string             `json:"model_kind"`
	Capabilities    []string           `json:"capabilities,omitempty"`
	MetricFocus     string             `json:"metric_focus"`
	RequestCount    int64              `json:"request_count"`
	SuccessCount    int64              `json:"success_count"`
	SuccessRate     float64            `json:"success_rate"`
	AvgLatencyMs    int64              `json:"avg_latency_ms"`
	LastLatencyMs   int64              `json:"last_latency_ms,omitempty"`
	LastSampleAt    int64              `json:"last_sample_at,omitempty"`
	AvgTtftMs       int64              `json:"avg_ttft_ms"`
	AvgTps          float64            `json:"avg_tps"`
	TpsInsufficient bool               `json:"tps_insufficient,omitempty"`
	CacheHitRate    *float64           `json:"cache_hit_rate,omitempty"`
}

type GroupMetricsSnapshot struct {
	Group           string             `json:"group"`
	RequestCount    int64              `json:"request_count"`
	SuccessCount    int64              `json:"success_count"`
	SuccessRate     float64            `json:"success_rate"`
	AvgLatencyMs    int64              `json:"avg_latency_ms"`
	LastLatencyMs   int64              `json:"last_latency_ms,omitempty"`
	LastSampleAt    int64              `json:"last_sample_at,omitempty"`
	AvgTtftMs       int64              `json:"avg_ttft_ms"`
	AvgTps          float64            `json:"avg_tps"`
	TpsInsufficient bool               `json:"tps_insufficient,omitempty"`
	CacheHitRate    *float64           `json:"cache_hit_rate,omitempty"`
	Series          []GroupBucketPoint `json:"series"`
	TopModels       []GroupModelMetric `json:"top_models"`
}

type GroupStatusQueryResult struct {
	WindowHours        int                             `json:"window_hours"`
	WindowStart        int64                           `json:"window_start"`
	WindowEnd          int64                           `json:"window_end"`
	BucketSeconds      int64                           `json:"bucket_seconds"`
	ModelBucketSeconds int64                           `json:"model_bucket_seconds,omitempty"`
	Total              counters                        `json:"-"`
	Groups             map[string]GroupMetricsSnapshot `json:"groups"`
}

func addCounters(dst counters, src counters) counters {
	dst.requestCount += src.requestCount
	dst.successCount += src.successCount
	dst.totalLatencyMs += src.totalLatencyMs
	dst.ttftSumMs += src.ttftSumMs
	dst.ttftCount += src.ttftCount
	dst.outputTokens += src.outputTokens
	dst.generationMs += src.generationMs
	dst.tpsCount += src.tpsCount
	dst.promptTokens += src.promptTokens
	dst.cachedTokens += src.cachedTokens
	return dst
}

func QueryGroupStatus(hours int, allowedGroups []string) (GroupStatusQueryResult, error) {
	return QueryGroupStatusForModels(hours, allowedGroups, nil)
}

func QueryGroupStatusForModels(hours int, allowedGroups []string, allowedModelsByGroup map[string][]string) (GroupStatusQueryResult, error) {
	return QueryGroupStatusWithModelHistory(hours, allowedGroups, allowedModelsByGroup, 0)
}

// QueryGroupStatusWithModelHistory adds bounded, per-model history to the same
// filtered snapshot. Zero keeps the lightweight top-model response for existing callers.
func QueryGroupStatusWithModelHistory(hours int, allowedGroups []string, allowedModelsByGroup map[string][]string, maxSlots int) (GroupStatusQueryResult, error) {
	if hours <= 0 {
		hours = 24
	}
	hours = min(hours, 24*30)
	startTs, endTs := queryWindow(time.Now(), hours)
	allowedSet := allowedGroupSet(allowedGroups)
	var allowedModelSets map[string]map[string]struct{}
	if allowedModelsByGroup != nil {
		allowedModelSets = make(map[string]map[string]struct{}, len(allowedModelsByGroup))
		for groupName, models := range allowedModelsByGroup {
			modelSet := make(map[string]struct{}, len(models))
			for _, modelName := range models {
				if modelName != "" {
					modelSet[modelName] = struct{}{}
				}
			}
			allowedModelSets[groupName] = modelSet
		}
	}
	isModelAllowed := func(groupName string, modelName string) bool {
		if allowedModelSets == nil {
			return true
		}
		modelSet := allowedModelSets[groupName]
		if len(modelSet) == 0 {
			return false
		}
		_, ok := modelSet[modelName]
		return ok
	}

	bucketSeconds := perf_metrics_setting.GetBucketSeconds()
	if bucketSeconds <= 0 {
		bucketSeconds = 3600
	}

	groupBuckets := map[string]map[int64]counters{}
	groupModels := map[string]map[string]counters{}
	var modelBucketSeconds int64
	modelBuckets := make(map[latestSampleKey]*modelHistory)
	if maxSlots > 0 && allowedModelSets != nil {
		// Use whole source buckets and align all models to the start of the selected window.
		count := (endTs-startTs)/bucketSeconds + 1
		modelBucketSeconds = bucketSeconds * ((count + int64(maxSlots) - 1) / int64(maxSlots))
	}

	addGroupBucket := func(group string, ts int64, value counters) {
		if group == "" || value.requestCount <= 0 {
			return
		}
		if allowedSet != nil {
			if _, ok := allowedSet[group]; !ok {
				return
			}
		}
		if _, exists := groupBuckets[group]; !exists {
			groupBuckets[group] = map[int64]counters{}
		}
		groupBuckets[group][ts] = addCounters(groupBuckets[group][ts], value)
	}

	addGroupModel := func(group string, modelName string, ts int64, value counters, taskKind string, breakdown map[string]model.PerfTaskCounters) {
		if group == "" || modelName == "" || value.requestCount <= 0 {
			return
		}
		if allowedSet != nil {
			if _, ok := allowedSet[group]; !ok {
				return
			}
		}
		if _, exists := groupModels[group]; !exists {
			groupModels[group] = map[string]counters{}
		}
		groupModels[group][modelName] = addCounters(groupModels[group][modelName], value)
		if modelBucketSeconds > 0 {
			key := latestSampleKey{group: group, model: modelName}
			if modelBuckets[key] == nil {
				modelBuckets[key] = &modelHistory{slots: make(map[int64]counters)}
			}
			slot := startTs + (ts-startTs)/modelBucketSeconds*modelBucketSeconds
			history := modelBuckets[key]
			history.add(ts, slot, value)
			history.addTask(taskKind, ts, slot, value)
			for kind, task := range breakdown {
				history.addTask(kind, ts, slot, counters{
					requestCount: task.Requests, successCount: task.Successes, totalLatencyMs: task.LatencyMs,
					ttftSumMs: task.TtftSumMs, ttftCount: task.TtftCount,
					outputTokens: task.OutputTokens, generationMs: task.GenerationMs, tpsCount: task.TpsCount,
					promptTokens: task.PromptTokens, cachedTokens: task.CachedTokens,
				})
			}
		}
	}

	if allowedModelSets != nil {
		rows, err := model.GetPerfMetricsGroupModelBuckets(startTs, endTs, allowedGroups)
		if err != nil {
			return GroupStatusQueryResult{}, err
		}
		for _, row := range rows {
			if !isModelAllowed(row.Group, row.ModelName) {
				continue
			}
			sample := counters{
				requestCount:   row.RequestCount,
				successCount:   row.SuccessCount,
				totalLatencyMs: row.TotalLatencyMs,
				ttftSumMs:      row.TtftSumMs,
				ttftCount:      row.TtftCount,
				outputTokens:   row.OutputTokens,
				generationMs:   row.GenerationMs,
				tpsCount:       row.TpsCount,
				promptTokens:   row.PromptTokens,
				cachedTokens:   row.CachedTokens,
			}
			addGroupBucket(row.Group, row.BucketTs, sample)
			addGroupModel(row.Group, row.ModelName, row.BucketTs, sample, "", row.TaskMetrics)
		}
	} else {
		bucketRows, err := model.GetPerfMetricsGroupBuckets(startTs, endTs, allowedGroups)
		if err != nil {
			return GroupStatusQueryResult{}, err
		}
		for _, row := range bucketRows {
			addGroupBucket(row.Group, row.BucketTs, counters{
				requestCount:   row.RequestCount,
				successCount:   row.SuccessCount,
				totalLatencyMs: row.TotalLatencyMs,
				ttftSumMs:      row.TtftSumMs,
				ttftCount:      row.TtftCount,
				outputTokens:   row.OutputTokens,
				generationMs:   row.GenerationMs,
				tpsCount:       row.TpsCount,
				promptTokens:   row.PromptTokens,
				cachedTokens:   row.CachedTokens,
			})
		}

		modelRows, err := model.GetPerfMetricsGroupModelSummaries(startTs, endTs, allowedGroups)
		if err != nil {
			return GroupStatusQueryResult{}, err
		}
		for _, row := range modelRows {
			addGroupModel(row.Group, row.ModelName, 0, counters{
				requestCount:   row.RequestCount,
				successCount:   row.SuccessCount,
				totalLatencyMs: row.TotalLatencyMs,
				ttftSumMs:      row.TtftSumMs,
				ttftCount:      row.TtftCount,
				outputTokens:   row.OutputTokens,
				generationMs:   row.GenerationMs,
				tpsCount:       row.TpsCount,
				promptTokens:   row.PromptTokens,
				cachedTokens:   row.CachedTokens,
			}, "", nil)
		}
	}

	hotBuckets.Range(func(key, value any) bool {
		bucket := key.(bucketKey)
		if bucket.bucketTs < startTs || bucket.bucketTs > endTs {
			return true
		}
		if !isModelAllowed(bucket.group, bucket.model) {
			return true
		}
		snap := value.(*atomicBucket).snapshot()
		if snap.requestCount <= 0 {
			return true
		}
		addGroupBucket(bucket.group, bucket.bucketTs, snap)
		addGroupModel(bucket.group, bucket.model, bucket.bucketTs, snap, bucket.taskKind, nil)
		return true
	})

	groupLatest := map[string]latestSample{}
	groupModelLatest := map[string]map[string]latestSample{}
	latestSamples.Range(func(key, value any) bool {
		k := key.(latestSampleKey)
		if allowedSet != nil {
			if _, ok := allowedSet[k.group]; !ok {
				return true
			}
		}
		if !isModelAllowed(k.group, k.model) {
			return true
		}
		snap := value.(*atomicLatestSample).load()
		if snap.timestamp < startTs || snap.timestamp > endTs {
			return true
		}
		groupLatest[k.group] = pickNewerSample(groupLatest[k.group], snap)
		if _, exists := groupModelLatest[k.group]; !exists {
			groupModelLatest[k.group] = map[string]latestSample{}
		}
		groupModelLatest[k.group][k.model] = pickNewerSample(groupModelLatest[k.group][k.model], snap)
		return true
	})

	result := GroupStatusQueryResult{
		WindowHours:        hours,
		WindowStart:        startTs,
		WindowEnd:          endTs,
		BucketSeconds:      bucketSeconds,
		ModelBucketSeconds: modelBucketSeconds,
		Groups:             make(map[string]GroupMetricsSnapshot, len(groupBuckets)),
	}

	buildSeries := func(buckets map[int64]counters) ([]GroupBucketPoint, counters) {
		timestamps := make([]int64, 0, len(buckets))
		for ts := range buckets {
			timestamps = append(timestamps, ts)
		}
		sort.Slice(timestamps, func(i, j int) bool {
			return timestamps[i] < timestamps[j]
		})

		total := counters{}
		series := make([]GroupBucketPoint, 0, len(timestamps))
		for _, ts := range timestamps {
			val := buckets[ts]
			total = addCounters(total, val)
			series = append(series, GroupBucketPoint{
				Ts:           ts,
				RequestCount: val.requestCount,
				SuccessCount: val.successCount,
				SuccessRate:  math.Round(successRate(val)*100) / 100,
				AvgLatencyMs: avg(val.totalLatencyMs, val.requestCount),
				AvgTtftMs:    avg(val.ttftSumMs, val.ttftCount),
				AvgTps:       math.Round(avgTps(val)*100) / 100,
			})
		}

		return series, total
	}

	buildModel := func(modelName, kind string, val counters, detail *modelHistory, modelLatest latestSample) GroupModelMetric {
		focus := MetricFocusDuration
		if kind == ModelKindText {
			focus = MetricFocusCacheRate
		}
		var history, recent []GroupBucketPoint
		if detail != nil {
			history, val = buildSeries(detail.slots)
			recent = detail.recent[:]
		}
		return GroupModelMetric{
			Series:          history,
			RecentBuckets:   recent,
			ModelName:       modelName,
			ModelKind:       kind,
			MetricFocus:     focus,
			RequestCount:    val.requestCount,
			SuccessCount:    val.successCount,
			SuccessRate:     math.Round(successRate(val)*100) / 100,
			AvgLatencyMs:    avg(val.totalLatencyMs, val.requestCount),
			LastLatencyMs:   modelLatest.latencyMs,
			LastSampleAt:    modelLatest.timestamp,
			AvgTtftMs:       avg(val.ttftSumMs, val.ttftCount),
			AvgTps:          math.Round(avgTps(val)*100) / 100,
			TpsInsufficient: isThroughputInsufficient(val, modelName),
			CacheHitRate:    cacheHitRate(val),
		}
	}

	for group, buckets := range groupBuckets {
		series, total := buildSeries(buckets)
		result.Total = addCounters(result.Total, total)

		modelsMap := groupModels[group]
		topModels := make([]GroupModelMetric, 0, len(modelsMap))
		for modelName, val := range modelsMap {
			key := latestSampleKey{group: group, model: modelName}
			detail := modelBuckets[key]
			metric := buildModel(modelName, ClassifyModelKind(modelName), val, detail, groupModelLatest[group][modelName])
			if detail != nil {
				for _, kind := range CanonicalCapabilities {
					if task := detail.tasks[kind]; task != nil {
						metric.TaskMetrics = append(metric.TaskMetrics, buildModel(modelName, kind, counters{}, task, latestSample{}))
					}
				}
			}
			topModels = append(topModels, metric)
		}
		sort.Slice(topModels, func(i, j int) bool {
			if topModels[i].RequestCount != topModels[j].RequestCount {
				return topModels[i].RequestCount > topModels[j].RequestCount
			}
			return topModels[i].ModelName < topModels[j].ModelName
		})
		if modelBucketSeconds == 0 && len(topModels) > maxTopModelsPerGroup {
			topModels = topModels[:maxTopModelsPerGroup]
		}

		latest := groupLatest[group]
		if latest.timestamp <= 0 && len(series) > 0 {
			last := series[len(series)-1]
			latest = latestSample{timestamp: last.Ts, latencyMs: last.AvgLatencyMs}
		} else if latest.latencyMs <= 0 && len(series) > 0 {
			latest.latencyMs = series[len(series)-1].AvgLatencyMs
		}

		result.Groups[group] = GroupMetricsSnapshot{
			Group:           group,
			RequestCount:    total.requestCount,
			SuccessCount:    total.successCount,
			SuccessRate:     math.Round(successRate(total)*100) / 100,
			AvgLatencyMs:    avg(total.totalLatencyMs, total.requestCount),
			LastLatencyMs:   latest.latencyMs,
			LastSampleAt:    latest.timestamp,
			AvgTtftMs:       avg(total.ttftSumMs, total.ttftCount),
			AvgTps:          math.Round(avgTps(total)*100) / 100,
			TpsInsufficient: isThroughputInsufficient(total, ""),
			CacheHitRate:    cacheHitRate(total),
			Series:          series,
			TopModels:       topModels,
		}
	}

	return result, nil
}
