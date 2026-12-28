package model

import (
	"testing"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestGenerationAcceptance(t *testing.T) {
	previous := DB
	DB = nil
	t.Cleanup(func() { DB = previous })
	const name = "video-first-frame"
	target := GenerationScope{ChannelID: 37, Supplier: "upstream-A"}
	verified := DirectGenerationEvidence{
		ChannelID: target.ChannelID, Supplier: target.Supplier, ModelName: name, Group: "test",
		TaskID: "order-1", CompletedAt: 3750, Succeeded: true, DeliveryVerified: true,
	}
	for _, tc := range []struct {
		name   string
		change func(*DirectGenerationEvidence)
		want   GenerationDecision
	}{
		{"confirmed", func(*DirectGenerationEvidence) {}, GenerationVerified},
		{"inclusive start", func(e *DirectGenerationEvidence) { e.CompletedAt = 3700 }, GenerationVerified},
		{"inclusive end", func(e *DirectGenerationEvidence) { e.CompletedAt = 3800 }, GenerationVerified},
		{"earlier same hour", func(e *DirectGenerationEvidence) { e.CompletedAt = 3699 }, GenerationUnverified},
		{"later same hour", func(e *DirectGenerationEvidence) { e.CompletedAt = 3801 }, GenerationUnverified},
		{"wrong channel", func(e *DirectGenerationEvidence) { e.ChannelID++ }, GenerationUnverified},
		{"wrong model", func(e *DirectGenerationEvidence) { e.ModelName += "-other" }, GenerationUnverified},
		{"wrong supplier", func(e *DirectGenerationEvidence) { e.Supplier = "upstream-B" }, GenerationUnverified},
		{"no order", func(e *DirectGenerationEvidence) { e.TaskID = " " }, GenerationUnverified},
		{"failed", func(e *DirectGenerationEvidence) { e.Succeeded = false }, GenerationUnverified},
		{"missing delivery", func(e *DirectGenerationEvidence) { e.DeliveryVerified = false }, GenerationUnverified},
	} {
		t.Run(tc.name, func(t *testing.T) {
			scope, e := target, verified
			tc.change(&e)
			scope.Evidence = &e
			decision, err := EvaluateGenerationAcceptance(name, 3700, 3800, scope, "")
			require.NoError(t, err)
			require.Equal(t, tc.want, decision)
			if decision == GenerationUnverified {
				decision, err = EvaluateGenerationAcceptance(name, 3700, 3800, scope, target.Supplier)
				require.NoError(t, err)
				require.Equal(t, GenerationUnverified, decision, "a waiver must not mask invalid or failed evidence")
			}
		})
	}
	for _, waiver := range []string{"", "upstream-B", "upstream", "*", target.Supplier} {
		decision, err := EvaluateGenerationAcceptance(name, 3700, 3800, target, waiver)
		require.NoError(t, err)
		if waiver == target.Supplier {
			require.Equal(t, GenerationExempt, decision)
		} else {
			require.Equal(t, GenerationUnverified, decision)
		}
	}
	for _, bad := range []GenerationScope{{}, {Supplier: target.Supplier}, {ChannelID: 37, Supplier: " "}} {
		decision, err := EvaluateGenerationAcceptance(name, 3700, 3800, bad, bad.Supplier)
		require.Error(t, err)
		require.Equal(t, GenerationUnverified, decision)
	}
	decision, err := EvaluateGenerationAcceptance(name, 3800, 3700, target, target.Supplier)
	require.Error(t, err)
	require.Equal(t, GenerationUnverified, decision)
	buckets, err := GetRecentPerfMetricSuccessBuckets(name, 3700, 3800, nil, 1)
	require.NoError(t, err)
	require.Empty(t, buckets)
	target.Evidence = &verified
	for _, groups := range [][]string{{}, {"other"}} {
		buckets, err := GetRecentPerfMetricSuccessBuckets(name, 3700, 3800, groups, 1, target)
		require.NoError(t, err)
		require.Empty(t, buckets)
	}
	buckets, err = GetRecentPerfMetricSuccessBuckets(name, 3700, 3800, []string{"test"}, 1, target)
	require.NoError(t, err)
	require.Equal(t, []PerfMetricSummaryBucket{{ModelName: name, BucketTs: 3600, RequestCount: 1, SuccessCount: 1}}, buckets)
	verified.DeliveryVerified = false
	buckets, err = GetRecentPerfMetricSuccessBuckets(name, 3700, 3800, nil, 1, target)
	require.NoError(t, err)
	require.Equal(t, []PerfMetricSummaryBucket{{ModelName: name, BucketTs: 3600, RequestCount: 1}}, buckets)
}

func TestGenerationScopeDoesNotUseAggregateMetrics(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	previous, previousGroup := DB, commonGroupCol
	DB, commonGroupCol = db, "`group`"
	t.Cleanup(func() {
		DB, commonGroupCol = previous, previousGroup
		require.NoError(t, sqlDB.Close())
	})
	require.NoError(t, db.AutoMigrate(&PerfMetric{}))
	const name = "shared-model"
	require.NoError(t, db.Create(&[]PerfMetric{
		{ModelName: name, Group: "a", BucketTs: 3600, RequestCount: 2, SuccessCount: 1},
		{ModelName: name, Group: "a", BucketTs: 7200, RequestCount: 5, SuccessCount: 5},
		{ModelName: name, Group: "b", BucketTs: 7500, RequestCount: 3, SuccessCount: 2},
	}).Error)
	buckets, err := GetRecentPerfMetricSuccessBuckets(name, 3600, 7600, nil, 1)
	require.NoError(t, err)
	require.Equal(t, []PerfMetricSummaryBucket{{ModelName: name, BucketTs: 7200, RequestCount: 8, SuccessCount: 7}}, buckets)
	buckets, err = GetRecentPerfMetricSuccessBuckets(name, 3600, 7600, []string{"a"}, 2)
	require.NoError(t, err)
	require.Equal(t, []PerfMetricSummaryBucket{
		{ModelName: name, BucketTs: 7200, RequestCount: 5, SuccessCount: 5},
		{ModelName: name, BucketTs: 3600, RequestCount: 2, SuccessCount: 1},
	}, buckets)
	scope := GenerationScope{ChannelID: 12, Supplier: "upstream"}
	for _, waiver := range []string{"", scope.Supplier} {
		decision, err := EvaluateGenerationAcceptance(name, 3600, 7600, scope, waiver)
		require.NoError(t, err)
		require.NotEqual(t, GenerationVerified, decision)
		buckets, err := GetRecentPerfMetricSuccessBuckets(name, 3600, 7600, nil, 1, scope)
		require.NoError(t, err)
		require.Empty(t, buckets)
	}
	_, err = GetRecentPerfMetricSuccessBuckets(name, 3600, 7600, nil, 1, scope, scope)
	require.Error(t, err)
}
