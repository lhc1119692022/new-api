package perfmetrics

import (
	"path/filepath"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/stretchr/testify/require"
)

func TestSampleKindFromActualOperation(t *testing.T) {
	info := &relaycommon.RelayInfo{OriginModelName: "omni", RelayMode: relayconstant.RelayModeChatCompletions}
	info.ResponsesUsageInfo = &relaycommon.ResponsesUsageInfo{BuiltInTools: map[string]*relaycommon.BuildInToolInfo{dto.BuildInToolImageGeneration: {}}}
	require.Equal(t, ModelKindText, relaySampleKind(info))
	info.BuiltInTools[dto.BuildInToolImageGeneration].CallCount = 1
	require.Equal(t, ModelKindImage, relaySampleKind(info))
	info.ResponsesUsageInfo = nil
	info.Request = &dto.GeneralOpenAIRequest{Modalities: []byte(`["text","audio"]`)}
	require.Equal(t, ModelKindAudio, relaySampleKind(info))
	info.Request = &dto.GeminiChatRequest{GenerationConfig: dto.GeminiChatGenerationConfig{ResponseModalities: []string{"TEXT", "IMAGE"}}}
	require.Equal(t, ModelKindImage, relaySampleKind(info))
	require.Equal(t, ModelKindTranscription, relaySampleKind(&relaycommon.RelayInfo{RequestURLPath: "/v1/audio/transcriptions"}))
	require.Equal(t, ModelKindVideo, terminalSampleKind(&model.Task{Action: constant.TaskActionImageToVideo}))
	require.Equal(t, ModelKindAudio, terminalSampleKind(&model.Task{Platform: constant.TaskPlatformSuno}))
	require.Equal(t, "", terminalSampleKind(&model.Task{}))
}

func TestTaskHistorySurvivesFlushWithoutDuplicatingCombinedMetrics(t *testing.T) {
	t.Setenv("SQL_DSN", "")
	oldDB, oldPath, oldMaster, oldRedis := model.DB, common.SQLitePath, common.IsMasterNode, common.RedisEnabled
	oldType, oldLogType := common.MainDatabaseType(), common.LogDatabaseType()
	common.SQLitePath, common.IsMasterNode, common.RedisEnabled = filepath.Join(t.TempDir(), "tasks.db"), false, false
	hotBuckets.Clear()
	ResetLatestSamplesForTest()
	t.Cleanup(func() {
		model.DB, common.SQLitePath, common.IsMasterNode, common.RedisEnabled = oldDB, oldPath, oldMaster, oldRedis
		common.SetDatabaseTypes(oldType, oldLogType)
		hotBuckets.Clear()
		ResetLatestSamplesForTest()
	})
	require.NoError(t, model.InitDB())
	db, err := model.DB.DB()
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, db.Close()) })
	require.NoError(t, model.DB.AutoMigrate(&model.PerfMetric{}))
	ts := bucketStart(time.Now().Add(-time.Hour).Unix())
	require.NoError(t, model.UpsertPerfMetric(&model.PerfMetric{ModelName: "omni", Group: "studio", BucketTs: ts, RequestCount: 1, SuccessCount: 1, TotalLatencyMs: 2000}))
	for _, sample := range []Sample{
		{TaskKind: ModelKindText, LatencyMs: 200, Success: true},
		{TaskKind: ModelKindAudio, LatencyMs: 3000, Success: true},
		{TaskKind: ModelKindVideo, LatencyMs: 60000},
	} {
		sample.Model, sample.Group, sample.Timestamp = "omni", "studio", ts
		Record(sample)
	}
	check := func() {
		t.Helper()
		result, err := QueryGroupStatusWithModelHistory(24, []string{"studio"}, map[string][]string{"studio": {"omni"}}, 24)
		require.NoError(t, err)
		group := result.Groups["studio"]
		require.Equal(t, int64(4), group.RequestCount)
		require.Len(t, group.TopModels, 1)
		tasks := group.TopModels[0].TaskMetrics
		require.Len(t, tasks, 3)
		require.Equal(t, ModelKindText, tasks[0].ModelKind)
		require.Equal(t, int64(200), tasks[0].AvgLatencyMs)
		require.Equal(t, ModelKindVideo, tasks[1].ModelKind)
		require.Zero(t, tasks[1].Series[0].SuccessCount)
		require.Equal(t, ModelKindAudio, tasks[2].ModelKind)
		require.Equal(t, int64(3000), tasks[2].Series[0].AvgLatencyMs)
		all, err := Query(QueryParams{Model: "omni", Group: "studio", Hours: 24})
		require.NoError(t, err)
		require.Equal(t, 75.0, all.Groups[0].SuccessRate)
	}
	check()
	flushCompletedBuckets()
	hotBuckets.Clear()
	check()
}
