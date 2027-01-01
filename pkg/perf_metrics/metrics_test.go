package perfmetrics

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/samber/lo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestClassifyRelayOutcome(t *testing.T) {
	canceled, cancel := context.WithCancel(context.Background())
	cancel()
	for _, tc := range []struct {
		name string
		ctx  context.Context
		err  *types.NewAPIError
		want Outcome
	}{
		{"success", context.Background(), nil, OutcomeSuccess},
		{"upstream bad request", context.Background(), types.InitOpenAIError("unknown", 400), OutcomeIgnored},
		{"upstream credentials returned as 400", context.Background(), types.InitOpenAIError("invalid_api_key", 400), OutcomeFailure},
		{"wrapped credentials keep their cause", context.Background(), types.NewErrorWithStatusCode(types.InitOpenAIError("invalid_api_key", 400), types.ErrorCodeInvalidRequest, 400), OutcomeFailure},
		{"upstream context limit returned as 500", context.Background(), types.InitOpenAIError("context_length_exceeded", 500), OutcomeIgnored},
		{"local rate limit", context.Background(), types.NewErrorWithStatusCode(errors.New("limited"), types.ErrorCodeInvalidRequest, 429), OutcomeIgnored},
		{"upstream rate limit", context.Background(), types.InitOpenAIError("rate_limit_exceeded", 429), OutcomeFailure},
		{"local quota", context.Background(), types.NewError(errors.New("quota"), types.ErrorCodeInsufficientUserQuota), OutcomeIgnored},
		{"local violation fee", context.Background(), types.NewError(errors.New("csam"), types.ErrorCodeViolationFeeGrokCSAM), OutcomeIgnored},
		{"upstream quota", context.Background(), types.InitOpenAIError("insufficient_quota", 429), OutcomeFailure},
		{"upstream gateway quota", context.Background(), types.InitOpenAIError(types.ErrorCodeInsufficientUserQuota, 403), OutcomeFailure},
		{"unavailable channel", context.Background(), types.NewErrorWithStatusCode(errors.New("disabled"), types.ErrorCodeGetChannelFailed, 403), OutcomeFailure},
		{"empty upstream response", context.Background(), types.NewError(errors.New("empty"), types.ErrorCodeEmptyResponse), OutcomeFailure},
		{"network failure", context.Background(), types.NewOpenAIError(errors.New("connection refused"), types.ErrorCodeDoRequestFailed, 500), OutcomeFailure},
		{"connection closed after non-stream response", canceled, nil, OutcomeSuccess},
		{"client cancellation", canceled, types.NewOpenAIError(errors.New("context canceled"), types.ErrorCodeDoRequestFailed, 500), OutcomeIgnored},
		{"upstream deadline", context.Background(), types.NewOpenAIError(context.DeadlineExceeded, types.ErrorCodeDoRequestFailed, 504), OutcomeFailure},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, ClassifyRelayOutcome(tc.ctx, &relaycommon.RelayInfo{}, tc.err))
		})
	}
	assert.Equal(t, OutcomeIgnored, ClassifyRelayOutcome(context.Background(), &relaycommon.RelayInfo{PerformanceBusinessRejection: true}, nil))
}

func TestStreamOutcomeClassification(t *testing.T) {
	for _, tc := range []struct {
		name string
		mark func(*relaycommon.StreamStatus)
		end  relaycommon.StreamEndReason
		want Outcome
	}{
		{"completed", (*relaycommon.StreamStatus).MarkCompleted, relaycommon.StreamEndReasonEOF, OutcomeSuccess},
		{"business rejection", func(s *relaycommon.StreamStatus) { s.MarkFailed("context_length_exceeded", "", 0) }, relaycommon.StreamEndReasonEOF, OutcomeIgnored},
		{"service error", func(s *relaycommon.StreamStatus) { s.MarkFailed("server_error", "", 0) }, relaycommon.StreamEndReasonEOF, OutcomeFailure},
		{"error after completion", func(s *relaycommon.StreamStatus) { s.MarkCompleted(); s.MarkFailed("", "server_error", 0) }, relaycommon.StreamEndReasonEOF, OutcomeFailure},
		{"output limit", func(s *relaycommon.StreamStatus) { s.MarkIncomplete("max_output_tokens") }, relaycommon.StreamEndReasonEOF, OutcomeSuccess},
		{"content filter", func(s *relaycommon.StreamStatus) { s.MarkIncomplete("content_filter") }, relaycommon.StreamEndReasonEOF, OutcomeIgnored},
		{"client cancel", (*relaycommon.StreamStatus).MarkCancelled, relaycommon.StreamEndReasonEOF, OutcomeIgnored},
		{"client gone", nil, relaycommon.StreamEndReasonClientGone, OutcomeIgnored},
		{"timeout", nil, relaycommon.StreamEndReasonTimeout, OutcomeFailure},
		{"missing terminal", nil, relaycommon.StreamEndReasonEOF, OutcomeFailure},
		{"done marker without terminal", nil, relaycommon.StreamEndReasonDone, OutcomeSuccess},
		{"responses done marker without result", (*relaycommon.StreamStatus).RequireResponsesTerminal, relaycommon.StreamEndReasonDone, OutcomeFailure},
	} {
		t.Run(tc.name, func(t *testing.T) {
			stream := relaycommon.NewStreamStatus()
			stream.RequireTerminal()
			if tc.mark != nil {
				tc.mark(stream)
			}
			stream.SetEndReason(tc.end, nil)
			assert.Equal(t, tc.want, ClassifyRelayOutcome(context.Background(), &relaycommon.RelayInfo{StreamStatus: stream}, nil))
		})
	}
}

func TestClientCancellationDuringUpstreamRead(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	stream := relaycommon.NewStreamStatus()
	stream.RequireTerminal()
	stream.SetEndReason(relaycommon.StreamEndReasonScannerErr, errors.New("reader closed"))
	assert.Equal(t, OutcomeIgnored, ClassifyRelayOutcome(ctx, &relaycommon.RelayInfo{StreamStatus: stream}, nil))

	deadline := relaycommon.NewStreamStatus()
	deadline.SetEndReason(relaycommon.StreamEndReasonClientGone, context.DeadlineExceeded)
	assert.Equal(t, OutcomeFailure, ClassifyRelayOutcome(context.Background(), &relaycommon.RelayInfo{StreamStatus: deadline}, nil))
}

func TestPerformanceWindowIncludesCurrentHour(t *testing.T) {
	now := time.Date(2026, 9, 14, 12, 37, 0, 0, time.UTC)
	start, end := queryWindow(now, 24)
	assert.Equal(t, time.Date(2026, 9, 13, 13, 0, 0, 0, time.UTC).Unix(), start)
	assert.Equal(t, now.Unix(), end)
}

func TestHourlySuccessSeriesWeightsSmallerBuckets(t *testing.T) {
	points := recentSuccessSeries(map[int64]counters{
		3600: {requestCount: 100, successCount: 100},
		3900: {requestCount: 1},
		7200: {requestCount: 1, successCount: 1},
	})
	assert.Equal(t, []SuccessRatePoint{{Ts: 3600, SuccessRate: 99.01}, {Ts: 7200, SuccessRate: 100}}, points)
}

func TestRecentHistoryRejectsOversizedModelLists(t *testing.T) {
	_, err := QuerySummaryAll(24, nil, make([]string, 51)...)
	require.EqualError(t, err, "Invalid parameters")
}

// Terminal task sampling: success/failure counts, end-to-end latency, and
// token throughput only for successful tasks that report tokens.
func TestRecordTaskResultSamplesTerminalTasks(t *testing.T) {
	hotBuckets.Clear()
	t.Cleanup(func() { hotBuckets.Clear() })
	now := time.Now().Unix()
	RecordTaskResult(&model.Task{
		Status:     model.TaskStatusSuccess,
		Group:      "a",
		SubmitTime: now - 120,
		StartTime:  now - 100,
		FinishTime: now,
		Properties: model.Properties{OriginModelName: "video-model"},
	}, &relaycommon.TaskInfo{TotalTokens: 5000})
	RecordTaskResult(&model.Task{
		Status:     model.TaskStatusFailure,
		Group:      "a",
		SubmitTime: now - 60,
		FinishTime: now,
		Properties: model.Properties{OriginModelName: "video-model"},
	}, relaycommon.FailTaskInfo("boom"))
	RecordTaskResult(&model.Task{Status: model.TaskStatusSuccess, FinishTime: now}, nil)

	assert.Equal(t, map[bucketKey]counters{
		{model: "video-model", group: "a"}: {
			requestCount:   2,
			successCount:   1,
			totalLatencyMs: 180000,
			outputTokens:   5000,
			generationMs:   100000,
			tpsCount:       1,
		},
	}, mergedHotBuckets())
}

// Immediate submit results: only successes are sampled, timed from relay start.
func TestRecordImmediateTaskResultSamplesSuccessOnly(t *testing.T) {
	hotBuckets.Clear()
	t.Cleanup(func() { hotBuckets.Clear() })
	info := &relaycommon.RelayInfo{OriginModelName: "image-model", UsingGroup: "a", StartTime: time.Now().Add(-2 * time.Second)}
	RecordImmediateTaskResult(info, &relaycommon.TaskInfo{Status: model.TaskStatusSuccess, TotalTokens: 4096})
	RecordImmediateTaskResult(info, relaycommon.FailTaskInfo("boom"))
	RecordImmediateTaskResult(info, &relaycommon.TaskInfo{Status: model.TaskStatusInProgress})
	RecordImmediateTaskResult(info, nil)

	merged := mergedHotBuckets()
	require.Len(t, merged, 1)
	got := merged[bucketKey{model: "image-model", group: "a"}]
	assert.GreaterOrEqual(t, got.totalLatencyMs, int64(2000))
	assert.Equal(t, counters{
		requestCount:   1,
		successCount:   1,
		totalLatencyMs: got.totalLatencyMs,
		outputTokens:   4096,
		generationMs:   got.totalLatencyMs,
		tpsCount:       1,
	}, got)
}

func TestRecordRelayResultThroughputQualification(t *testing.T) {
	hotBuckets.Clear()
	t.Cleanup(func() { hotBuckets.Clear() })

	now := time.Now()
	// 1. Short streaming probe ("Reply with only OK", 2 tokens): availability & TTFT
	// recorded, but must not pollute throughput counters.
	RecordRelayResult(context.Background(), &relaycommon.RelayInfo{
		OriginModelName:         "claude-sonnet-5-5",
		UsingGroup:              "kiro",
		IsStream:                true,
		StartTime:               now.Add(-7 * time.Second),
		FirstResponseTime:       now.Add(-1 * time.Second),
		LastResponseTime:        now.Add(-500 * time.Millisecond),
		StreamFirstTokenTime:    now.Add(-1 * time.Second),
		StreamLastTokenTime:     now.Add(-500 * time.Millisecond),
		StreamOutputChunks:      2,
		PerformanceOutputTokens: 2,
	}, nil)

	// 2. Non-streaming response (even with 200 output tokens) mixes prefill/TTFT
	// into total latency and must not pollute streaming decode throughput.
	RecordRelayResult(context.Background(), &relaycommon.RelayInfo{
		OriginModelName:         "claude-sonnet-5-5",
		UsingGroup:              "kiro",
		IsStream:                false,
		StartTime:               now.Add(-5 * time.Second),
		PerformanceOutputTokens: 200,
	}, nil)

	// 3. Single-chunk streaming burst must not pollute throughput.
	RecordRelayResult(context.Background(), &relaycommon.RelayInfo{
		OriginModelName:         "claude-sonnet-5-5",
		UsingGroup:              "kiro",
		IsStream:                true,
		StartTime:               now.Add(-3 * time.Second),
		FirstResponseTime:       now.Add(-1 * time.Second),
		StreamFirstTokenTime:    now.Add(-1 * time.Second),
		StreamLastTokenTime:     now.Add(-1 * time.Second),
		StreamOutputChunks:      1,
		PerformanceOutputTokens: 120,
	}, nil)

	// 4. Sustained streaming generation: 200 tokens over 2.0s decode window,
	// with 800ms post-stream billing delay excluded from generationMs.
	RecordRelayResult(context.Background(), &relaycommon.RelayInfo{
		OriginModelName:         "claude-sonnet-5-5",
		UsingGroup:              "kiro",
		IsStream:                true,
		StartTime:               now.Add(-4 * time.Second),
		FirstResponseTime:       now.Add(-3200 * time.Millisecond),
		StreamFirstTokenTime:    now.Add(-2800 * time.Millisecond),
		StreamLastTokenTime:     now.Add(-800 * time.Millisecond),
		LastResponseTime:        now.Add(-750 * time.Millisecond),
		StreamOutputChunks:      24,
		PerformanceOutputTokens: 200,
	}, nil)

	merged := mergedHotBuckets()
	got := merged[bucketKey{model: "claude-sonnet-5-5", group: "kiro"}]
	assert.Equal(t, int64(4), got.requestCount)
	assert.Equal(t, int64(4), got.successCount)
	assert.Equal(t, int64(1), got.tpsCount)
	assert.Equal(t, int64(200), got.outputTokens)
	assert.Equal(t, int64(2000), got.generationMs)
}

func mergedHotBuckets() map[bucketKey]counters {
	merged := map[bucketKey]counters{}
	hotBuckets.Range(func(key, value any) bool {
		k := key.(bucketKey)
		k.bucketTs = 0
		mergeCounters(merged, k, value.(*atomicBucket).snapshot())
		return true
	})
	return merged
}

// TEST_PERF_MYSQL_DSN / TEST_PERF_POSTGRES_DSN optionally run the aggregation
// against isolated real MySQL/PostgreSQL databases.
func TestPerformanceAggregationAndFlush(t *testing.T) {
	for _, dialect := range []struct{ name, env string }{
		{"sqlite", ""}, {"mysql", "TEST_PERF_MYSQL_DSN"}, {"postgres", "TEST_PERF_POSTGRES_DSN"},
	} {
		t.Run(dialect.name, func(t *testing.T) {
			dsn := ""
			if dialect.env != "" {
				dsn = os.Getenv(dialect.env)
				if dsn == "" {
					t.Skip("isolated test database DSN is not configured")
				}
			}
			t.Setenv("SQL_DSN", dsn)
			oldDB, oldPath, oldMaster, oldRedis := model.DB, common.SQLitePath, common.IsMasterNode, common.RedisEnabled
			oldType, oldLogType := common.MainDatabaseType(), common.LogDatabaseType()
			common.SQLitePath, common.IsMasterNode, common.RedisEnabled = filepath.Join(t.TempDir(), "perf.db"), false, false
			hotBuckets.Clear()
			ResetLatestSamplesForTest()
			t.Cleanup(func() {
				model.DB, common.SQLitePath, common.IsMasterNode, common.RedisEnabled = oldDB, oldPath, oldMaster, oldRedis
				common.SetDatabaseTypes(oldType, oldLogType)
				hotBuckets.Clear()
				ResetLatestSamplesForTest()
			})
			require.NoError(t, model.InitDB())
			db := model.DB
			sqlDB, err := db.DB()
			require.NoError(t, err)
			t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
			require.NoError(t, db.Migrator().DropTable(&model.PerfMetric{}))
			require.NoError(t, db.AutoMigrate(&model.PerfMetric{}))
			versionQuery := "SELECT version()"
			if dialect.name == "sqlite" {
				versionQuery = "SELECT sqlite_version()"
			}
			var version string
			require.NoError(t, db.Raw(versionQuery).Scan(&version).Error)
			t.Logf("database version: %s", version)

			now := time.Now()
			start, _ := queryWindow(now, 24)
			hour := now.Unix() - now.Unix()%3600 - 3600
			// Historical counters remain usable without reclassification or migration.
			for _, row := range []model.PerfMetric{
				{ModelName: "test-model", Group: "a", BucketTs: hour, RequestCount: 100, SuccessCount: 100, TotalLatencyMs: 100000, TtftCount: 100, TtftSumMs: 10000, OutputTokens: 200, GenerationMs: 40000, TpsCount: MinThroughputSamples},
				{ModelName: "test-model", Group: "inactive", BucketTs: hour, RequestCount: 100},
				{ModelName: "test-model", Group: "a", BucketTs: start - 3600, RequestCount: 100},
			} {
				require.NoError(t, model.UpsertPerfMetric(&row))
			}
			groups := []string{"a", "b"}

			RecordRelayResult(context.Background(), &relaycommon.RelayInfo{OriginModelName: "test-model", UsingGroup: "b", StartTime: now}, types.InitOpenAIError("unknown", 400))
			businessRejected, err := QuerySummaryAll(24, groups)
			require.NoError(t, err)
			require.NotNil(t, businessRejected.Summary)
			assert.Equal(t, 100.0, businessRejected.Summary.SuccessRate)

			failure := &atomicBucket{}
			failure.add(Sample{LatencyMs: 2000})
			hotBuckets.Store(bucketKey{model: "test-model", group: "b", bucketTs: hour}, failure)
			before, err := Query(QueryParams{Model: "test-model", Hours: 24, AllowedGroups: groups})
			require.NoError(t, err)
			require.NotNil(t, before.Summary)
			assert.Equal(t, Summary{SuccessRate: 99.01, AvgLatencyMs: 1009, LastLatencyMs: 1009, LastSampleAt: hour, AvgTps: 5}, *before.Summary)
			assert.Equal(t, start, before.WindowStart)
			require.Len(t, before.Series, 1)
			assert.Equal(t, hour, before.Series[0].Ts)
			assert.InDelta(t, 99.01, before.Series[0].SuccessRate, 0.01)
			require.Len(t, before.Groups, 2)

			summary, err := QuerySummaryAll(24, groups)
			require.NoError(t, err)
			require.NotNil(t, summary.Summary)
			assert.Equal(t, before.Summary.SuccessRate, summary.Summary.SuccessRate)
			assert.Equal(t, before.Summary.AvgLatencyMs, summary.Summary.AvgLatencyMs)
			assert.Equal(t, before.Summary.AvgTps, summary.Summary.AvgTps)
			assert.Equal(t, before.Summary.TpsInsufficient, summary.Summary.TpsInsufficient)
			assert.Equal(t, before.Summary.CacheHitRate, summary.Summary.CacheHitRate)
			require.Len(t, summary.Models, 1)
			assert.Equal(t, 99.01, summary.Models[0].SuccessRate)
			assert.Equal(t, 99.01, summary.Models[0].RecentSuccessSeries[0].SuccessRate)
			encoded, err := common.Marshal(summary)
			require.NoError(t, err)
			assert.NotContains(t, string(encoded), "request_count")
			assert.NotContains(t, string(encoded), "success_count")
			assert.NotContains(t, string(encoded), "tps_count")

			flushCompletedBuckets()
			flushCompletedBuckets()
			after, err := Query(QueryParams{Model: "test-model", Hours: 24, AllowedGroups: groups})
			require.NoError(t, err)
			assert.Equal(t, before.Summary, after.Summary)
			assert.Equal(t, before.Series, after.Series)

			RecordRelayResult(context.Background(), &relaycommon.RelayInfo{OriginModelName: "test-model", UsingGroup: "a", StartTime: now}, types.InitOpenAIError("context_length_exceeded", 400))
			after, err = Query(QueryParams{Model: "test-model", Hours: 24, AllowedGroups: groups})
			require.NoError(t, err)
			assert.Equal(t, before.Summary, after.Summary)
			onlyA, err := Query(QueryParams{Model: "test-model", Group: "a", Hours: 24, AllowedGroups: groups})
			require.NoError(t, err)
			assert.Equal(t, 100.0, onlyA.Summary.SuccessRate)
			empty, err := Query(QueryParams{Model: "missing", Hours: 24, AllowedGroups: groups})
			require.NoError(t, err)
			assert.Nil(t, empty.Summary)
			assert.Empty(t, empty.Series)

			require.NoError(t, model.UpsertPerfMetric(&model.PerfMetric{ModelName: "second-model", Group: "a", BucketTs: hour, RequestCount: 1}))
			combined, err := QuerySummaryAll(24, groups)
			require.NoError(t, err)
			assert.Equal(t, 98.04, combined.Summary.SuccessRate)
			assert.Equal(t, 99.01, combined.Models[0].SuccessRate)

			t.Run("recent models are summarized over their status sample hours", func(t *testing.T) {
				for i := range 26 {
					require.NoError(t, model.UpsertPerfMetric(&model.PerfMetric{
						ModelName: "history-model", Group: "a", BucketTs: hour - int64(i+1)*6*3600,
						RequestCount: 1, SuccessCount: 1,
					}))
				}
				for _, row := range []model.PerfMetric{
					{ModelName: "history-model", Group: "a", BucketTs: hour + 60, RequestCount: 100, SuccessCount: 100},
					{ModelName: "history-model", Group: "inactive", BucketTs: hour + 120, RequestCount: 100},
					{ModelName: "history-model", Group: "a", BucketTs: hour + 2*3600, RequestCount: 1},
					{ModelName: "history-idle", Group: "a", BucketTs: hour - 3*24*3600, RequestCount: 1},
					{ModelName: "history-hidden", Group: "inactive", BucketTs: hour - 3*24*3600, RequestCount: 1},
				} {
					require.NoError(t, model.UpsertPerfMetric(&row))
				}
				require.NoError(t, db.Create(&model.PerfMetric{ModelName: "history-model", Group: "a", BucketTs: hour - 3600}).Error)
				hotFailure := &atomicBucket{}
				hotFailure.add(Sample{})
				hotBuckets.Store(bucketKey{model: "history-model", group: "b", bucketTs: hour + 120}, hotFailure)
				hotSuccess := &atomicBucket{}
				hotSuccess.add(Sample{Success: true})
				hotBuckets.Store(bucketKey{model: "history-hot", group: "a", bucketTs: hour}, hotSuccess)
				hiddenFailure := &atomicBucket{}
				hiddenFailure.add(Sample{})
				hotBuckets.Store(bucketKey{model: "history-hidden", group: "inactive", bucketTs: hour}, hiddenFailure)

				window, err := QuerySummaryAll(24, groups)
				require.NoError(t, err)
				history, err := QuerySummaryAll(24, groups, "history-model", "history-idle", "history-hidden", "history-hot", "missing")
				require.NoError(t, err)
				assert.Equal(t, window.WindowStart, history.WindowStart)
				summaries := lo.KeyBy(history.Models, func(m ModelSummary) string { return m.ModelName })
				assert.Equal(t, int64(124), summaries["history-model"].RequestCount)
				assert.Equal(t, 99.19, summaries["history-model"].SuccessRate)
				assert.Equal(t, int64(1), summaries["history-idle"].RequestCount)
				assert.Equal(t, 0.0, summaries["history-idle"].SuccessRate)
				assert.NotContains(t, summaries, "history-hidden")
				points := history.RecentSuccessSeries["history-model"]
				require.Len(t, points, 24)
				expected := make([]SuccessRatePoint, 0, 24)
				for i := 23; i > 0; i-- {
					expected = append(expected, SuccessRatePoint{Ts: hour - int64(i)*6*3600, SuccessRate: 100})
				}
				expected = append(expected, SuccessRatePoint{Ts: hour, SuccessRate: 99.01})
				assert.Equal(t, expected, points)
				assert.Equal(t, []SuccessRatePoint{{Ts: hour - 3*24*3600, SuccessRate: 0}}, history.RecentSuccessSeries["history-idle"])
				assert.Equal(t, []SuccessRatePoint{{Ts: hour, SuccessRate: 100}}, history.RecentSuccessSeries["history-hot"])
				assert.Empty(t, history.RecentSuccessSeries["history-hidden"])
				assert.Empty(t, history.RecentSuccessSeries["missing"])

				denied, err := QuerySummaryAll(24, []string{}, "history-model", "history-hidden")
				require.NoError(t, err)
				assert.Empty(t, denied.RecentSuccessSeries)
				flushCompletedBuckets()
				persisted, err := QuerySummaryAll(24, groups, "history-model", "history-hot")
				require.NoError(t, err)
				assert.Equal(t, points, persisted.RecentSuccessSeries["history-model"])
				assert.Equal(t, history.RecentSuccessSeries["history-hot"], persisted.RecentSuccessSeries["history-hot"])
			})

			t.Run("recent history stops at the 7 day boundary even with fewer than 24 samples", func(t *testing.T) {
				historyStart, _ := queryWindow(now, 7*24)
				for _, row := range []model.PerfMetric{
					{ModelName: "history-boundary", Group: "a", BucketTs: historyStart, RequestCount: 1, SuccessCount: 1},
					{ModelName: "history-boundary", Group: "a", BucketTs: historyStart - 3600, RequestCount: 1},
					{ModelName: "history-expired", Group: "a", BucketTs: historyStart - 3600, RequestCount: 1},
				} {
					require.NoError(t, model.UpsertPerfMetric(&row))
				}
				hotExpired := &atomicBucket{}
				hotExpired.add(Sample{Success: true})
				hotBuckets.Store(bucketKey{model: "history-hot-expired", group: "a", bucketTs: historyStart - 3600}, hotExpired)
				hotBoundary := &atomicBucket{}
				hotBoundary.add(Sample{Success: true})
				hotBuckets.Store(bucketKey{model: "history-hot-boundary", group: "a", bucketTs: historyStart}, hotBoundary)

				history, err := QuerySummaryAll(24, groups, "history-boundary", "history-expired", "history-hot-expired", "history-hot-boundary")
				require.NoError(t, err)
				assert.Equal(t, []SuccessRatePoint{{Ts: historyStart, SuccessRate: 100}}, history.RecentSuccessSeries["history-boundary"])
				assert.Equal(t, []SuccessRatePoint{{Ts: historyStart, SuccessRate: 100}}, history.RecentSuccessSeries["history-hot-boundary"])
				assert.Empty(t, history.RecentSuccessSeries["history-expired"])
				assert.Empty(t, history.RecentSuccessSeries["history-hot-expired"])
			})

			t.Run("tracks weighted per-group and summary cache hit rates and leaves unmeasured traffic nil", func(t *testing.T) {
				previousHour := hour - 3600
				require.NoError(t, model.UpsertPerfMetric(&model.PerfMetric{
					ModelName:      "cache-model",
					Group:          "a",
					BucketTs:       previousHour,
					RequestCount:   2,
					SuccessCount:   2,
					TotalLatencyMs: 2000,
					PromptTokens:   1000,
					CachedTokens:   600,
				}))
				RecordRelayResult(context.Background(), &relaycommon.RelayInfo{
					OriginModelName:         "cache-model",
					UsingGroup:              "a",
					StartTime:               now.Add(-500 * time.Millisecond),
					PerformanceOutputTokens: 50,
					PerformancePromptTokens: 1000,
					PerformanceCachedTokens: 200,
				}, nil)
				RecordRelayResult(context.Background(), &relaycommon.RelayInfo{
					OriginModelName:         "cache-model",
					UsingGroup:              "b",
					StartTime:               now.Add(-400 * time.Millisecond),
					PerformanceOutputTokens: 40,
					PerformancePromptTokens: 0,
					PerformanceCachedTokens: 0,
				}, nil)

				result, err := Query(QueryParams{Model: "cache-model", Hours: 24, AllowedGroups: groups})
				require.NoError(t, err)
				require.NotNil(t, result.Summary)
				require.NotNil(t, result.Summary.CacheHitRate)
				assert.Equal(t, 40.0, *result.Summary.CacheHitRate)

				byGroup := lo.KeyBy(result.Groups, func(g GroupResult) string { return g.Group })
				require.NotNil(t, byGroup["a"].CacheHitRate)
				assert.Equal(t, 40.0, *byGroup["a"].CacheHitRate)
				assert.Nil(t, byGroup["b"].CacheHitRate)

				summaryAll, err := QuerySummaryAll(24, groups)
				require.NoError(t, err)
				modelsByName := lo.KeyBy(summaryAll.Models, func(m ModelSummary) string { return m.ModelName })
				require.NotNil(t, modelsByName["cache-model"].CacheHitRate)
				assert.Equal(t, 40.0, *modelsByName["cache-model"].CacheHitRate)
			})

			t.Run("best group availability and throughput sample sufficiency", func(t *testing.T) {
				h1 := hour - 2*3600
				h2 := hour - 3600
				for _, row := range []model.PerfMetric{
					// Group "aws" is degraded (60%) with insufficient TPS samples (2 < 5).
					{ModelName: "claude-sonnet-5-5", Group: "aws", BucketTs: h1, RequestCount: 6, SuccessCount: 6, TotalLatencyMs: 54000, OutputTokens: 160, GenerationMs: 20000, TpsCount: 2},
					{ModelName: "claude-sonnet-5-5", Group: "aws", BucketTs: h2, RequestCount: 4, SuccessCount: 0, TotalLatencyMs: 36000},
					// Group "kiro" is 100% across 2 hours, 0 qualified TPS samples (probes only).
					{ModelName: "claude-sonnet-5-5", Group: "kiro", BucketTs: h1, RequestCount: 7, SuccessCount: 7, TotalLatencyMs: 56000},
					{ModelName: "claude-sonnet-5-5", Group: "kiro", BucketTs: h2, RequestCount: 7, SuccessCount: 7, TotalLatencyMs: 56000},
					// Group "max" is 100% across 1 hour with sufficient TPS samples (5).
					{ModelName: "claude-sonnet-5-5", Group: "max", BucketTs: h1, RequestCount: 5, SuccessCount: 5, TotalLatencyMs: 35000, OutputTokens: 1500, GenerationMs: 20000, TpsCount: MinThroughputSamples},
					// Media model has traffic without TPS samples: must not be marked insufficient.
					{ModelName: "gpt-image-1", Group: "aws", BucketTs: h1, RequestCount: 10, SuccessCount: 10, TotalLatencyMs: 50000},
				} {
					require.NoError(t, model.UpsertPerfMetric(&row))
				}

				best, err := QuerySummaryAllBestGroup(24, []string{"aws", "kiro", "max"})
				require.NoError(t, err)
				bestByModel := lo.KeyBy(best.Models, func(m ModelSummary) string { return m.ModelName })
				sonnet := bestByModel["claude-sonnet-5-5"]
				assert.Equal(t, "kiro", sonnet.BestGroup)
				assert.Equal(t, 100.0, sonnet.SuccessRate)
				assert.Equal(t, 0.0, sonnet.AvgTps)
				assert.True(t, sonnet.TpsInsufficient)
				require.Len(t, sonnet.RecentSuccessSeries, 2)
				assert.Equal(t, 100.0, sonnet.RecentSuccessSeries[0].SuccessRate)
				assert.Equal(t, 100.0, sonnet.RecentSuccessSeries[1].SuccessRate)

				imageSummary := bestByModel["gpt-image-1"]
				assert.Equal(t, 0.0, imageSummary.AvgTps)
				assert.False(t, imageSummary.TpsInsufficient)

				encodedBest, err := common.Marshal(best)
				require.NoError(t, err)
				assert.NotContains(t, string(encodedBest), "request_count")
				assert.NotContains(t, string(encodedBest), "success_count")
				assert.NotContains(t, string(encodedBest), "tps_count")

				// Scoped to a single group returns that group's metrics directly.
				awsOnly, err := QuerySummaryAllBestGroup(24, []string{"aws"})
				require.NoError(t, err)
				awsModels := lo.KeyBy(awsOnly.Models, func(m ModelSummary) string { return m.ModelName })
				assert.Equal(t, "aws", awsModels["claude-sonnet-5-5"].BestGroup)
				assert.Equal(t, 60.0, awsModels["claude-sonnet-5-5"].SuccessRate)
				assert.Equal(t, 0.0, awsModels["claude-sonnet-5-5"].AvgTps)
				assert.True(t, awsModels["claude-sonnet-5-5"].TpsInsufficient)

				// Per-model Query reports per-group TPS sufficiency accurately.
				detail, err := Query(QueryParams{Model: "claude-sonnet-5-5", Hours: 24, AllowedGroups: []string{"aws", "kiro", "max"}})
				require.NoError(t, err)
				detailByGroup := lo.KeyBy(detail.Groups, func(g GroupResult) string { return g.Group })
				assert.Equal(t, 0.0, detailByGroup["aws"].AvgTps)
				assert.True(t, detailByGroup["aws"].TpsInsufficient)
				assert.Equal(t, 0.0, detailByGroup["kiro"].AvgTps)
				assert.True(t, detailByGroup["kiro"].TpsInsufficient)
				assert.Equal(t, 75.0, detailByGroup["max"].AvgTps)
				assert.False(t, detailByGroup["max"].TpsInsufficient)
				require.NotNil(t, detail.Summary)
				assert.False(t, detail.Summary.TpsInsufficient)
				assert.Equal(t, 41.5, detail.Summary.AvgTps)
			})
		})
	}
}
