package codex

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestCacheAccountEvidenceRequiresUnmodifiedAdaptorIdentity(t *testing.T) {
	service.InitHttpClient()
	settings := operation_setting.GetChannelAffinitySetting()
	previous := *settings
	t.Cleanup(func() { *settings = previous })
	*settings = operation_setting.ChannelAffinitySetting{
		Enabled: true, DefaultTTLSeconds: 60, MaxEntries: 100,
		Rules: []operation_setting.ChannelAffinityRule{{
			Name: t.Name(), ModelRegex: []string{"^gpt-.*$"}, SessionMode: "prefer",
			KeySources: []operation_setting.ChannelAffinityKeySource{{Type: "request_header", Key: "X-Session-Id"}},
		}},
	}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Chatgpt-Account-Id", "response-is-not-evidence")
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()
	var stats service.ChannelAffinityUsageCacheStats
	session := common.NewRequestId()
	for i, sample := range []struct{ account, override string }{
		{"a", ""}, {"b", "Chatgpt-Account-Id"}, {"b", "Authorization"}, {"a", ""}, {"b", ""},
	} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
		c.Request.Header.Set("X-Session-Id", session)
		c.Request.Header.Set("Chatgpt-Account-Id", "untrusted")
		service.GetPreferredChannelByAffinity(c, "gpt-test", "default")
		meta, ok := service.GetChannelAffinityStatsContext(c)
		require.True(t, ok)
		info := &relaycommon.RelayInfo{
			ChannelMeta: &relaycommon.ChannelMeta{ChannelType: constant.ChannelTypeCodex, ChannelBaseUrl: upstream.URL,
				ApiKey: fmt.Sprintf(`{"access_token":"synthetic","account_id":%q}`, sample.account)},
			RelayMode: relayconstant.RelayModeResponses, UserId: 7, TokenId: 11, OriginModelName: "gpt-test", StartTime: time.Unix(int64(i+1), 0),
		}
		if sample.override != "" {
			info.HeadersOverride = map[string]any{sample.override: "changed"}
		}
		resp, err := (&Adaptor{}).DoRequest(c, info, strings.NewReader(`{}`))
		require.NoError(t, err)
		require.NoError(t, resp.(*http.Response).Body.Close())
		service.ObserveChannelAffinityUsageCacheByRelayFormat(c, &dto.Usage{
			PromptTokens: 100, PromptTokensDetails: dto.InputTokenDetails{CachedTokens: 80},
		}, types.RelayFormatOpenAIResponses)
		stats = service.GetChannelAffinityUsageCacheStats(meta.RuleName, meta.UsingGroup, meta.KeyFingerprint)
	}
	require.EqualValues(t, 5, stats.Total)
	require.Equal(t, []service.CacheUsageSegment{{Requests: 2, InputTokens: 200, CachedTokens: 160}, {Requests: 1, InputTokens: 100, CachedTokens: 80}}, stats.AccountSegments)
}
