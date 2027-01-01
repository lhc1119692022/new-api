package service

import (
	"cmp"
	"fmt"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
)

// CacheUsageRecord 使用请求开始时间和不可逆指纹。未确认的账号留空，不能用渠道或密钥序号代替。
type CacheUsageRecord struct {
	StartedAt          int64  `json:"started_at"`
	SessionFingerprint string `json:"session"`
	AccountFingerprint string `json:"account,omitempty"`
	InputTokens        int64  `json:"input_tokens"`
	CachedTokens       int64  `json:"cached_tokens"`
}

// SplitCacheUsageByAccountSwitch 按请求时间稳定排序。只在同一会话两次确证的账号不同处切分；
// 中间缺少标识的请求保持未知，不把切换时间倒推到第一次未命中。
func SplitCacheUsageByAccountSwitch(records []CacheUsageRecord) [][]CacheUsageRecord {
	if len(records) == 0 {
		return nil
	}
	ordered := slices.Clone(records)
	slices.SortStableFunc(ordered, func(a, b CacheUsageRecord) int { return cmp.Compare(a.StartedAt, b.StartedAt) })
	last := make(map[string]string)
	var segments [][]CacheUsageRecord
	start := 0
	for i, record := range ordered {
		session, account := strings.TrimSpace(record.SessionFingerprint), strings.TrimSpace(record.AccountFingerprint)
		if session == "" || account == "" {
			continue
		}
		if previous := last[session]; previous != "" && account != previous {
			segments = append(segments, ordered[start:i:i])
			start = i
		}
		last[session] = account
	}
	return append(segments, ordered[start:])
}

const cacheAccountEvidenceKey = "relay_confirmed_cache_account"

// RecordCacheAccountEvidence 只接收适配器核验过且实际使用的直连账号，不信任透传头或网关编号。
func RecordCacheAccountEvidence(c *gin.Context, info *relaycommon.RelayInfo, accountID string) {
	if c == nil {
		return
	}
	// 重试到另一条渠道时，不能复用先前尝试的证据。
	if _, present := c.Get(cacheAccountEvidenceKey); present {
		c.Set(cacheAccountEvidenceKey, nil)
	}
	if !info.HasChannelMeta() || info.ChannelType != constant.ChannelTypeCodex || info.StartTime.IsZero() ||
		info.UserId <= 0 || info.TokenId <= 0 || info.OriginModelName == "" || strings.TrimSpace(accountID) == "" {
		return
	}
	meta, ok := getChannelAffinityMeta(c)
	if !ok || meta.CacheKey == "" {
		return
	}
	// 自定义规则可能按租户、IP、用户等聚合；只有会话级规则可用于比较账号。
	switch meta.KeySourceType {
	case "request_header":
		if !relaycommon.IsPromptCacheSessionHeader(meta.KeySourceKey) {
			return
		}
	case "gjson":
		if meta.KeySourcePath != "prompt_cache_key" {
			return
		}
	default:
		return
	}
	session := common.GenerateHMAC(fmt.Sprintf("cache-session:v1:%d:%d:%q:%q", info.UserId, info.TokenId, info.OriginModelName, meta.CacheKey))[:32]
	c.Set(cacheAccountEvidenceKey, CacheUsageRecord{
		StartedAt:          info.StartTime.UnixNano(),
		SessionFingerprint: session,
		AccountFingerprint: common.GenerateHMAC("cache-codex-account:v1:" + accountID)[:32],
	})
}

// CacheUsageSegment 是管理员可见的最近确证样本统计，不含账号、会话或请求的标识。
type CacheUsageSegment struct {
	Requests     int   `json:"requests"`
	InputTokens  int64 `json:"input_tokens"`
	CachedTokens int64 `json:"cached_tokens"`
}

// 聚合缓存可能共用相同的短指纹。按完整隔离维度分开，避免串用户、串模型计算。
func cacheUsageSegments(records []CacheUsageRecord) []CacheUsageSegment {
	if len(records) == 0 {
		return nil
	}
	session := records[0].SessionFingerprint
	for _, record := range records {
		if session == "" || record.SessionFingerprint != session || record.AccountFingerprint == "" {
			return nil
		}
	}
	var result []CacheUsageSegment
	for _, segment := range SplitCacheUsageByAccountSwitch(records) {
		summary := CacheUsageSegment{Requests: len(segment)}
		for _, record := range segment {
			summary.InputTokens += record.InputTokens
			summary.CachedTokens += record.CachedTokens
		}
		result = append(result, summary)
	}
	return result
}
