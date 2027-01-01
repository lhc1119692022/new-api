package controller

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

// 对同一合成请求逐项核对收到的 SSE、扣费、原始日志和用户视图，避免只验证 DTO。
func TestCacheSettlementResponsesLoop(t *testing.T) {
	previousRatio := ratio_setting.ModelRatio2JSONString()
	previousTimeout := constant.StreamingTimeout
	previousBatch, previousLogs := common.BatchUpdateEnabled, common.LogConsumeEnabled
	t.Cleanup(func() {
		require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(previousRatio))
		constant.StreamingTimeout = previousTimeout
		common.BatchUpdateEnabled, common.LogConsumeEnabled = previousBatch, previousLogs
	})
	constant.StreamingTimeout = 30
	common.BatchUpdateEnabled, common.LogConsumeEnabled = false, true
	for _, tc := range []struct {
		name, usage, path string
		input, read       int
		reported, enabled bool
	}{
		{"read one", `{"input_tokens":16441,"output_tokens":7,"input_tokens_details":{"cached_tokens":1}}`, "upstream", 16441, 1, true, false},
		{"reported zero", `{"input_tokens":21905,"output_tokens":7,"input_tokens_details":{"cached_tokens":0}}`, "upstream", 21905, 0, true, true},
		{"unknown", `{"input_tokens":22818,"output_tokens":7}`, "upstream", 22818, 0, false, false},
		{"null", `{"input_tokens":22818,"output_tokens":7,"input_tokens_details":{"cached_tokens":null}}`, "upstream", 22818, 0, false, true},
		{"read exceeds input", `{"input_tokens":16000,"output_tokens":7,"input_tokens_details":{"cached_tokens":16001}}`, "upstream", 16000, 16001, true, false},
		{"compatibility", `{"prompt_tokens":20000,"completion_tokens":7,"prompt_tokens_details":{"cached_tokens":16000}}`, "upstream", 20000, 16000, true, true},
		{"native override", `{"input_tokens":20200,"output_tokens":7,"billing_usage":{"semantic":"openai","openai_usage":{"input_tokens":20000,"output_tokens":7,"input_tokens_details":{"cached_tokens":15360}}}}`, "billing-usage-openai", 20000, 15360, true, false},
		{"partial", `{"input_tokens":20000,"input_tokens_details":{"cached_tokens":15360}}`, "mixed", 20000, 15360, true, true},
		{"unmeasured", `{}`, "local", 0, 0, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var calls atomic.Int32
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				body, err := io.ReadAll(r.Body)
				if err != nil || gjson.GetBytes(body, "prompt_cache_key").Exists() != tc.enabled {
					t.Error("unexpected outbound cache policy")
				}
				w.Header().Set("Content-Type", "text/event-stream")
				fmt.Fprint(w, "data: {\"type\":\"response.output_text.delta\",\"delta\":\"hello\"}\n\n")
				fmt.Fprintf(w, "data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\",\"usage\":%s}}\n\n", tc.usage)
			}))
			defer upstream.Close()
			db, ch := setupRelayLoopErrorLogTestEnv(t, upstream.URL)
			require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"stream-test":1}`))
			ch.Models = "stream-test"
			ch.SetSetting(dto.ChannelSettings{ResponsesCacheKeyEnabled: tc.enabled})
			const balance = 1000000
			require.NoError(t, db.Model(&model.Token{}).Where("id = ?", 11).Updates(map[string]any{"unlimited_quota": false, "remain_quota": balance}).Error)
			c, rec := newRelayLoopContext(t, t.Context(), ch, "/v1/responses", ch.Models, `{"model":"stream-test","input":"synthetic input","stream":true,"max_output_tokens":128}`)
			common.SetContextKey(c, constant.ContextKeyTokenKey, "sk-test")
			common.SetContextKey(c, constant.ContextKeyTokenUnlimited, false)
			c.Set("token_quota", balance)
			c.Request.Header.Set("X-Session-Id", "synthetic-session")
			Relay(c, types.RelayFormatOpenAIResponses)
			require.NoError(t, service.WaitPendingBillingRefunds(t.Context()))
			require.EqualValues(t, 1, calls.Load())
			require.Equal(t, http.StatusOK, rec.Code)
			require.Equal(t, 1, strings.Count(rec.Body.String(), `"type":"response.completed"`))
			var logs []model.Log
			require.NoError(t, db.Find(&logs).Error)
			require.Len(t, logs, 1)
			log := logs[0]
			require.Equal(t, model.LogTypeConsume, log.Type)
			require.Positive(t, log.Quota)
			var token model.Token
			var user model.User
			require.NoError(t, db.First(&token, 11).Error)
			require.NoError(t, db.First(&user, 1).Error)
			require.Equal(t, log.Quota, token.UsedQuota)
			require.Equal(t, balance-log.Quota, token.RemainQuota)
			require.Equal(t, 1000000000-log.Quota, user.Quota)
			admin := gjson.Get(log.Other, "admin_info")
			require.Equal(t, tc.path, admin.Get("usage_billing_path").String())
			require.Equal(t, tc.reported, admin.Get("cache_read_reported").Value())
			require.Equal(t, tc.enabled, admin.Get("prompt_cache.enabled").Value())
			require.Equal(t, tc.path == "local", admin.Get("usage_estimate_inputs").Bool())
			require.Equal(t, tc.path == "mixed" || tc.path == "local", admin.Get("usage_estimate_outputs").Bool())
			require.NotContains(t, log.Other, "synthetic-session")
			if tc.input != 0 {
				require.Equal(t, tc.input, log.PromptTokens)
				require.EqualValues(t, tc.input, gjson.Get(log.Other, "input_tokens_total").Int())
			}
			require.EqualValues(t, tc.read, gjson.Get(log.Other, "cache_tokens").Int())
			userLogs, count, err := model.GetUserLogs(1, model.LogFilter{Type: model.LogTypeConsume}, 0, 10)
			require.NoError(t, err)
			require.EqualValues(t, 1, count)
			require.Len(t, userLogs, 1)
			require.NotContains(t, userLogs[0].Other, "admin_info")
			require.NotContains(t, userLogs[0].Other, "prompt_cache")
			require.Equal(t, !tc.reported, gjson.Get(userLogs[0].Other, "cache_read_reported").Exists())
			if tc.path == "mixed" {
				require.Equal(t, false, gjson.Get(userLogs[0].Other, "cache_rate_available").Value())
				require.EqualValues(t, tc.read, gjson.Get(userLogs[0].Other, "cache_tokens").Int())
			} else if tc.path == "upstream" {
				require.False(t, gjson.Get(userLogs[0].Other, "cache_rate_available").Exists())
			}
			require.NotContains(t, userLogs[0].Other, "usage_estimate")
			require.NotContains(t, userLogs[0].Other, "usage_billing_path")
		})
	}
}
