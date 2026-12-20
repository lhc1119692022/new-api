package perfmetrics

import (
	"path/filepath"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRecordChannelProbeAndSummary(t *testing.T) {
	ResetChannelProbesForTest()
	t.Cleanup(ResetChannelProbesForTest)

	now := time.Now().Unix()
	RecordChannelProbe([]string{"default", "default", "vip"}, ProbeSample{
		Timestamp: now - 120,
		Model:     "gpt-4o-mini",
		Success:   true,
		LatencyMs: 310,
	})
	RecordChannelProbe([]string{"default"}, ProbeSample{
		Timestamp: now - 60,
		Model:     "claude-sonnet-4-5",
		Success:   false,
		LatencyMs: 2400,
	})
	RecordChannelProbe([]string{"default"}, ProbeSample{
		Timestamp: now,
		Model:     "gemini-2.5-flash",
		Success:   true,
		LatencyMs: 280,
	})

	summary := GetGroupProbeSummary("default")
	require.NotNil(t, summary)
	assert.Equal(t, now, summary.LastTestedAt)
	assert.Equal(t, "gemini-2.5-flash", summary.TestedModel)
	assert.True(t, summary.Success)
	assert.Equal(t, int64(280), summary.LatencyMs)
	assert.Equal(t, 3, summary.RecentSamples)
	assert.InDelta(t, 66.67, summary.RecentSuccessRate, 0.01)
	assert.Equal(t, []string{"gemini-2.5-flash", "claude-sonnet-4-5", "gpt-4o-mini"}, summary.RecentModels)

	vipSummary := GetGroupProbeSummary("vip")
	require.NotNil(t, vipSummary)
	assert.Equal(t, 1, vipSummary.RecentSamples)
	assert.Equal(t, float64(100), vipSummary.RecentSuccessRate)
	assert.Nil(t, GetGroupProbeSummary("unknown"))

	filtered := GetGroupProbeSummaryForModels("default", []string{"gpt-4o-mini", "gemini-2.5-flash"})
	require.NotNil(t, filtered)
	assert.Equal(t, 2, filtered.RecentSamples)
	assert.Equal(t, float64(100), filtered.RecentSuccessRate)
	assert.Equal(t, []string{"gemini-2.5-flash", "gpt-4o-mini"}, filtered.RecentModels)

	assert.Nil(t, GetGroupProbeSummaryForModels("default", []string{"non-existent-model"}))
	assert.Nil(t, GetGroupProbeSummaryForModels("default", []string{}))
}

func TestClassifyModelCapabilities(t *testing.T) {
	assert.Equal(t, []string{ModelKindText}, ClassifyModelCapabilities("claude-sonnet-4-5", "", nil))
	assert.Equal(t, []string{ModelKindImage}, ClassifyModelCapabilities("gpt-image-1", "", nil))
	assert.Equal(t, []string{ModelKindVideo}, ClassifyModelCapabilities("sora-2", "", nil))
	assert.Equal(t, []string{ModelKindAudio}, ClassifyModelCapabilities("tts-1-hd", "", nil))
	assert.Equal(t, []string{ModelKindTranscription}, ClassifyModelCapabilities("whisper-1", "", nil))
	assert.Equal(t, []string{ModelKindOther}, ClassifyModelCapabilities("text-embedding-3-large", "", nil))

	// Explicit Model Management catalog tag takes precedence over name heuristic
	assert.Equal(
		t,
		[]string{ModelKindImage, ModelKindVideo},
		ClassifyModelCapabilities("custom-studio-v2", "featured,@mr:catalog:v1=video+image", nil),
	)
	// Legacy task tag also maps cleanly
	assert.Equal(
		t,
		[]string{ModelKindTranscription},
		ClassifyModelCapabilities("custom-asr", "@mr:tasks:v1=stt", nil),
	)
	// Endpoint hint enriches models with generic names
	assert.Equal(
		t,
		[]string{ModelKindVideo},
		ClassifyModelCapabilities("custom-gen-v1", "", []string{"openai-video"}),
	)
	assert.True(t, IsRandomTestExcludedByDefault("whisper-1"))
	assert.True(t, IsRandomTestExcludedByDefault("gpt-image-2.6-sunburst-备用"))
	assert.True(t, IsRandomTestExcludedByDefault("nano-banana-pro-preview"))
	assert.True(t, IsRandomTestExcludedByDefault("chatgpt-image-latest"))
	assert.True(t, IsRandomTestExcludedByDefault("grok-imagine-image"))
	assert.True(t, IsRandomTestExcludedByDefault("wan2.2-t2v"))
	assert.True(t, IsRandomTestExcludedByDefault("text-embedding-3-large"))
	assert.False(t, IsRandomTestExcludedByDefault("deepseek-v4.1-flash-1017"))

	assert.True(t, IsTextCapabilityModel("deepseek-v4.1-flash-1017", "", nil))
	assert.False(t, IsTextCapabilityModel("gpt-image-2.6-sunburst-备用", "", nil))
	assert.False(t, IsTextCapabilityModel("custom-studio-v2", "@mr:catalog:v1=image", nil))
	assert.False(t, IsTextCapabilityModel("custom-gen-v1", "", []string{"image-generation"}))
	assert.True(t, IsTextCapabilityModel("custom-chat-v1", "@mr:catalog:v1=text", nil))
}

func TestLatestSampleTrackingAndBucketFallback(t *testing.T) {
	t.Setenv("SQL_DSN", "")
	oldDB, oldPath, oldMaster, oldRedis := model.DB, common.SQLitePath, common.IsMasterNode, common.RedisEnabled
	oldType, oldLogType := common.MainDatabaseType(), common.LogDatabaseType()
	common.SQLitePath, common.IsMasterNode, common.RedisEnabled = filepath.Join(t.TempDir(), "latest.db"), false, false
	hotBuckets.Clear()
	ResetLatestSamplesForTest()
	t.Cleanup(func() {
		model.DB, common.SQLitePath, common.IsMasterNode, common.RedisEnabled = oldDB, oldPath, oldMaster, oldRedis
		common.SetDatabaseTypes(oldType, oldLogType)
		hotBuckets.Clear()
		ResetLatestSamplesForTest()
	})
	require.NoError(t, model.InitDB())
	sqlDB, err := model.DB.DB()
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	require.NoError(t, model.DB.AutoMigrate(&model.PerfMetric{}))

	now := time.Now().Unix()
	firstTs := now - 30
	secondTs := now - 5
	Record(Sample{
		Model:     "sora-2",
		Group:     "video-group",
		Timestamp: firstTs,
		LatencyMs: 30000,
		Success:   true,
	})
	Record(Sample{
		Model:     "sora-2",
		Group:     "video-group",
		Timestamp: secondTs,
		LatencyMs: 12000,
		Success:   true,
	})
	// Out-of-order older sample must not overwrite the latest latency/timestamp.
	Record(Sample{
		Model:     "sora-2",
		Group:     "video-group",
		Timestamp: firstTs - 10,
		LatencyMs: 45000,
		Success:   true,
	})

	queryResult, err := Query(QueryParams{Model: "sora-2", Hours: 24, AllowedGroups: []string{"video-group"}})
	require.NoError(t, err)
	require.NotNil(t, queryResult.Summary)
	assert.Equal(t, int64(29000), queryResult.Summary.AvgLatencyMs)
	assert.Equal(t, int64(12000), queryResult.Summary.LastLatencyMs)
	assert.Equal(t, secondTs, queryResult.Summary.LastSampleAt)
	require.Len(t, queryResult.Groups, 1)
	assert.Equal(t, int64(29000), queryResult.Groups[0].AvgLatencyMs)
	assert.Equal(t, int64(12000), queryResult.Groups[0].LastLatencyMs)
	assert.Equal(t, secondTs, queryResult.Groups[0].LastSampleAt)

	groupResult, err := QueryGroupStatusForModels(24, []string{"video-group"}, map[string][]string{"video-group": {"sora-2"}})
	require.NoError(t, err)
	snap, ok := groupResult.Groups["video-group"]
	require.True(t, ok)
	assert.Equal(t, int64(29000), snap.AvgLatencyMs)
	assert.Equal(t, int64(12000), snap.LastLatencyMs)
	assert.Equal(t, secondTs, snap.LastSampleAt)
	require.Len(t, snap.TopModels, 1)
	assert.Equal(t, int64(12000), snap.TopModels[0].LastLatencyMs)
	assert.Equal(t, secondTs, snap.TopModels[0].LastSampleAt)

	// Clearing in-memory latest samples falls back to the latest non-empty bucket.
	ResetLatestSamplesForTest()
	expectedBucketTs := bucketStart(secondTs)
	fallbackQuery, err := Query(QueryParams{Model: "sora-2", Hours: 24, AllowedGroups: []string{"video-group"}})
	require.NoError(t, err)
	require.NotNil(t, fallbackQuery.Summary)
	assert.Equal(t, int64(29000), fallbackQuery.Summary.LastLatencyMs)
	assert.Equal(t, expectedBucketTs, fallbackQuery.Summary.LastSampleAt)
	require.Len(t, fallbackQuery.Groups, 1)
	assert.Equal(t, int64(29000), fallbackQuery.Groups[0].LastLatencyMs)
	assert.Equal(t, expectedBucketTs, fallbackQuery.Groups[0].LastSampleAt)

	fallbackGroup, err := QueryGroupStatusForModels(24, []string{"video-group"}, map[string][]string{"video-group": {"sora-2"}})
	require.NoError(t, err)
	fallbackSnap := fallbackGroup.Groups["video-group"]
	assert.Equal(t, int64(29000), fallbackSnap.LastLatencyMs)
	assert.Equal(t, expectedBucketTs, fallbackSnap.LastSampleAt)
}
