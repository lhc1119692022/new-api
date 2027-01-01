package service

import (
	"slices"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/stretchr/testify/require"
)

func TestSplitCacheUsageByAccountSwitch(t *testing.T) {
	require.Nil(t, SplitCacheUsageByAccountSwitch(nil))
	records := []CacheUsageRecord{
		{StartedAt: 6, SessionFingerprint: "a", AccountFingerprint: "two"},
		{StartedAt: 1, SessionFingerprint: "a", AccountFingerprint: "one", CachedTokens: 50},
		{StartedAt: 2, SessionFingerprint: "b", AccountFingerprint: "three"},
		{StartedAt: 3, SessionFingerprint: "a", AccountFingerprint: "one"},
		{StartedAt: 4, SessionFingerprint: "a"},
		{StartedAt: 5, AccountFingerprint: "other"},
		{StartedAt: 6, SessionFingerprint: "a", AccountFingerprint: "two", CachedTokens: 52},
		{StartedAt: 7, SessionFingerprint: "b", AccountFingerprint: "four"},
	}
	original := slices.Clone(records)
	segments := SplitCacheUsageByAccountSwitch(records)
	require.Len(t, segments, 3)
	require.Equal(t, records[1:6], segments[0])
	require.Equal(t, []CacheUsageRecord{records[0], records[6]}, segments[1])
	require.Equal(t, records[7:], segments[2])
	require.Equal(t, original, records)
	require.Nil(t, cacheUsageSegments(records))
}

func TestCacheAccountEvidenceAndStats(t *testing.T) {
	rule, fp := affinityTestKeys(t)
	ctx := buildChannelAffinityStatsContextForTest(rule, "default", fp)
	meta, ok := getChannelAffinityMeta(ctx)
	require.True(t, ok)
	meta.KeySourceType, meta.KeySourceKey = "request_header", "X-Session-Id"
	setChannelAffinityContext(ctx, meta)
	info := &relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{ChannelType: constant.ChannelTypeCodex}, UserId: 1, TokenId: 2, OriginModelName: "public"}
	for _, sample := range []struct {
		at      int64
		account string
		read    int
	}{{1, "first", 90}, {4, "second", 10}, {2, "first", 0}, {3, "", 0}} {
		info.StartTime = time.Unix(sample.at, 0)
		RecordCacheAccountEvidence(ctx, info, sample.account)
		usage := &dto.Usage{PromptTokens: 100, PromptTokensDetails: dto.InputTokenDetails{CachedTokens: sample.read, CacheReadZeroReported: sample.read == 0}}
		ObserveChannelAffinityUsageCacheByRelayFormat(ctx, usage, types.RelayFormatOpenAIResponses)
	}
	for _, usage := range []*dto.Usage{
		{EstimatedPrompt: true}, {EstimatedCompletion: true}, {BillingUsage: &dto.BillingUsage{Estimated: true}},
	} {
		usage.PromptTokens = 100
		usage.PromptTokensDetails.CachedTokens = 3
		ObserveChannelAffinityUsageCacheByRelayFormat(ctx, usage, types.RelayFormatOpenAIResponses)
	}
	ObserveChannelAffinityUsageCacheByRelayFormat(ctx, &dto.Usage{PromptTokens: 100, PromptTokensDetails: dto.InputTokenDetails{CachedTokens: 101}}, types.RelayFormatOpenAIResponses)
	stats := GetChannelAffinityUsageCacheStats(rule, "default", fp)
	require.EqualValues(t, 4, stats.Total)
	encoded, err := common.Marshal(stats)
	require.NoError(t, err)
	var visible struct {
		Segments []CacheUsageSegment `json:"account_segments"`
	}
	require.NoError(t, common.Unmarshal(encoded, &visible))
	require.Equal(t, []CacheUsageSegment{{Requests: 2, InputTokens: 200, CachedTokens: 90}, {Requests: 1, InputTokens: 100, CachedTokens: 10}}, visible.Segments)
	require.NotContains(t, string(encoded), "first")
	require.NotContains(t, string(encoded), `"second"`)
	require.NotContains(t, string(encoded), "started_at")
	info.ChannelType = constant.ChannelTypeOpenAI
	RecordCacheAccountEvidence(ctx, info, "not-an-account")
	require.Nil(t, ctx.MustGet(cacheAccountEvidenceKey))
	info.ChannelType = constant.ChannelTypeCodex
	meta.KeySourceKey = "X-Tenant"
	setChannelAffinityContext(ctx, meta)
	RecordCacheAccountEvidence(ctx, info, "third")
	require.Nil(t, ctx.MustGet(cacheAccountEvidenceKey))
}
