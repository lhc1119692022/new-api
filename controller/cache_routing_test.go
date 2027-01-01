package controller

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relay"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/model_setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestPromptCacheRolloutDatabaseMatrix(t *testing.T) {
	for _, kind := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(kind, func(t *testing.T) {
			dsn := os.Getenv("TEST_" + strings.ToUpper(kind) + "_DSN")
			if kind != "sqlite" && dsn == "" {
				t.Skip("isolated database not configured")
			}
			db := modelManagementDB(t, kind, dsn)
			require.NoError(t, db.AutoMigrate(&model.SystemTask{}))
			global := model_setting.GetGlobalSettings()
			wasRaw := global.PassThroughRequestEnabled
			t.Cleanup(func() { global.PassThroughRequestEnabled = wasRaw })
			global.PassThroughRequestEnabled = false
			const untouched = `{"future":{"id":9007199254740993},"upstream_group_ratio":0.035}`
			const customChat = `{"advanced_custom":{"advanced_routes":[{"incoming_path":"/v1/messages","upstream_path":"/v1/chat/completions","converter":"anthropic_messages_to_openai_chat_completions"}]}}`
			const customRaw = `{"advanced_custom":{"advanced_routes":[{"incoming_path":"/v1/responses","upstream_path":"/v1/responses","pass_through_body_enabled":true}]}}`
			const customClaude = `{"advanced_custom":{"advanced_routes":[{"incoming_path":"/v1/chat/completions","upstream_path":"/v1/messages","converter":"openai_chat_completions_to_anthropic_messages"}]}}`
			for i, tc := range []struct {
				kind                 int
				name, setting, other string
			}{
				{constant.ChannelTypeOpenAI, "gpt-6.3-astra", untouched, ""},
				{constant.ChannelTypeSub2API, "gpt-6.2-astra", "", ""},
				{constant.ChannelTypeNewAPI, "glm-5.3-flash", `{"responses_cache_key_enabled":false}`, ""},
				{constant.ChannelTypeAdvancedCustom, "gpt-6.3-astra", "{}", customChat},
				{constant.ChannelTypeAdvancedCustom, "gpt-6.3-astra", "{}", customRaw},
				{constant.ChannelTypeAdvancedCustom, "gpt-6.3-astra", "{}", customClaude},
				{constant.ChannelTypeOpenAI, "gpt-6.3-astra", `{"pass_through_body_enabled":true}`, ""},
				{constant.ChannelTypeOpenAI, "gpt-6.3-astra", `{"responses_cache_key_enabled":true}`, ""},
				{constant.ChannelTypeOpenAI, "gpt-image-2.6-sunburst", untouched, ""},
				{constant.ChannelTypeOpenAI, "gpt-6.3-astra", "{}", ""},
				{constant.ChannelTypeAnthropic, "claude-test", "{}", ""},
				{constant.ChannelTypeOpenAI, "gpt-6.3-astra", "{}", ""},
			} {
				ch := model.Channel{Id: i + 1, Type: tc.kind, Key: "synthetic", Group: "default", Models: tc.name, Setting: &tc.setting, OtherSettings: tc.other, Status: common.ChannelStatusEnabled}
				if i == 9 {
					ch.Status = common.ChannelStatusManuallyDisabled
				}
				require.NoError(t, db.Create(&ch).Error)
				if i != 11 {
					require.NoError(t, ch.AddAbilities(db))
				}
			}
			common.MemoryCacheEnabled = true
			model.InitChannelCache()
			preview, err := service.RolloutPromptCache("")
			require.NoError(t, err)
			require.Equal(t, []int{1, 2, 3, 4}, preview.IDs)
			global.PassThroughRequestEnabled = true
			_, err = service.RolloutPromptCache(preview.Version)
			require.Error(t, err)
			global.PassThroughRequestEnabled = false
			var before model.Channel
			require.NoError(t, db.First(&before, 1).Error)
			require.Equal(t, untouched, *before.Setting)
			applied, err := service.RolloutPromptCache(preview.Version)
			require.NoError(t, err)
			require.True(t, applied.Applied)
			for _, id := range applied.IDs {
				ch, err := model.CacheGetChannel(id)
				require.NoError(t, err)
				require.True(t, ch.GetSetting().ResponsesCacheKeyEnabled)
				require.Equal(t, "synthetic", ch.Key)
				if id == 1 {
					require.Contains(t, *ch.Setting, `"future":{"id":9007199254740993}`)
					require.Contains(t, *ch.Setting, `"upstream_group_ratio":0.035`)
				}
			}
			again, err := service.RolloutPromptCache("")
			require.NoError(t, err)
			require.Empty(t, again.IDs)
			_, err = service.RolloutPromptCache(again.Version)
			require.NoError(t, err)
			var count int64
			require.NoError(t, db.Model(&model.SystemTask{}).Where("type = ?", model.SyncTaskType(model.SyncTopicChannels)).Count(&count).Error)
			require.EqualValues(t, 1, count)
		})
	}
}

// 固定渠道会跳过亲和模板。不能把固定请求观察到的头部当成普通选路的行为。
func TestCacheRoutingResponsesWire(t *testing.T) {
	require.NoError(t, i18n.Init())
	service.InitHttpClient()
	db := modelManagementDB(t, "sqlite", "")
	common.MemoryCacheEnabled = false
	settings := model_setting.GetGlobalSettings()
	wasRaw := settings.PassThroughRequestEnabled
	settings.PassThroughRequestEnabled = false
	affinity := operation_setting.GetChannelAffinitySetting()
	previous := *affinity
	t.Cleanup(func() { *affinity = previous; settings.PassThroughRequestEnabled = wasRaw })
	const name = "gpt-6.3-astra"
	*affinity = operation_setting.ChannelAffinitySetting{
		Enabled: true, DefaultTTLSeconds: 60, MaxEntries: 100, SwitchOnSuccess: true,
		Rules: []operation_setting.ChannelAffinityRule{{
			Name: t.Name(), ModelRegex: []string{"^gpt-.*$"}, PathRegex: []string{"/v1/responses"}, SessionMode: "prefer",
			KeySources:            []operation_setting.ChannelAffinityKeySource{{Type: "gjson", Path: "prompt_cache_key"}, {Type: "request_header", Key: "X-Session-Id"}},
			ParamOverrideTemplate: map[string]any{"operations": []any{map[string]any{"mode": "pass_headers", "keep_origin": true, "value": []any{"X-Session-Id"}}}},
		}},
	}
	type capture struct{ session, key, prefix, effort string }
	var sent []capture
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		if err != nil {
			t.Error(err)
		}
		sent = append(sent, capture{r.Header.Get("X-Session-Id"), gjson.GetBytes(body, "prompt_cache_key").Str, gjson.GetBytes(body, "instructions").Str, gjson.GetBytes(body, "reasoning.effort").Str})
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"id":"synthetic","object":"response","status":"completed"}`))
	}))
	t.Cleanup(upstream.Close)
	var prefix strings.Builder
	for i := 0; i < 1400; i++ {
		fmt.Fprintf(&prefix, "func row%d() int { return %d }\n", i, i+1)
	}
	for _, enabled := range []bool{false, true} {
		group := fmt.Sprintf("cache-%t", enabled)
		ch := model.Channel{Name: group, Key: "test-only", Status: common.ChannelStatusEnabled, Type: constant.ChannelTypeOpenAI, Group: group, Models: name, BaseURL: &upstream.URL}
		ch.SetSetting(kitdto.ChannelSettings{ResponsesCacheKeyEnabled: enabled})
		require.NoError(t, db.Create(&ch).Error)
		require.NoError(t, ch.AddAbilities(db))
		for _, explicit := range []bool{false, true} {
			session := fmt.Sprintf("synthetic-%t-%t", enabled, explicit)
			var stable string
			for _, pinned := range []bool{false, true} {
				for turn := 0; turn < 3; turn++ {
					payload := map[string]any{"model": name, "input": strings.Repeat("review\n", turn+1), "instructions": prefix.String(), "reasoning": map[string]any{"effort": "max"}}
					if explicit {
						payload["prompt_cache_key"] = session + "-explicit"
					}
					raw, err := common.Marshal(payload)
					require.NoError(t, err)
					c := newPinRetryContext()
					c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader(string(raw)))
					c.Request.Header.Set("Content-Type", "application/json")
					c.Request.Header.Set("X-Session-Id", session)
					common.SetContextKey(c, constant.ContextKeyUserId, 17)
					common.SetContextKey(c, constant.ContextKeyTokenId, 31)
					common.SetContextKey(c, constant.ContextKeyUserGroup, group)
					common.SetContextKey(c, constant.ContextKeyUsingGroup, group)
					if pinned {
						service.GetChannelConstraints(c).AddPin(dto.ChannelPin{ChannelId: ch.Id, Source: dto.PinSourceToken, Rank: dto.PinRankToken, RetryMode: dto.PinRetrySingleAttempt})
					}
					_, err = common.GetBodyStorage(c)
					require.NoError(t, err)
					selected, _, selectErr := service.SelectChannelForRequest(c, name, &service.RetryParam{Ctx: c, TokenGroup: group, ModelName: name})
					require.Nil(t, selectErr)
					require.NotNil(t, selected)
					require.Equal(t, ch.Id, selected.Id)
					require.Nil(t, middleware.SetupContextForSelectedChannel(c, selected, name))
					var req kitdto.OpenAIResponsesRequest
					require.NoError(t, common.Unmarshal(raw, &req))
					info := relaycommon.GenRelayInfoResponses(c, &req)
					a, body, closer, apiErr := relay.PrepareResponsesRequest(c, info, &req)
					require.Nil(t, apiErr)
					before := len(sent)
					resp, err := a.DoRequest(c, info, body)
					require.NoError(t, err)
					require.NoError(t, resp.(*http.Response).Body.Close())
					require.NoError(t, closer.Close())
					common.CleanupBodyStorage(c)
					require.Len(t, sent, before+1)
					got := sent[before]
					require.Equal(t, prefix.String(), got.prefix)
					require.Equal(t, "max", got.effort)
					if pinned {
						require.Empty(t, got.session)
					} else {
						require.Equal(t, session, got.session)
						service.RecordChannelAffinity(c, ch.Id)
						t.Cleanup(func() { service.ClearCurrentChannelAffinityCache(c) })
					}
					require.NotNil(t, info.PromptCache)
					require.Equal(t, enabled, info.PromptCache.Enabled)
					switch {
					case explicit:
						require.Equal(t, session+"-explicit", got.key)
						require.Equal(t, "client", info.PromptCache.Source)
					case enabled:
						require.Len(t, got.key, 64)
						require.Equal(t, "generated", info.PromptCache.Source)
					default:
						require.Empty(t, got.key)
						require.Equal(t, "missing", info.PromptCache.Source)
					}
					if !pinned && turn == 0 {
						stable = got.key
					}
					require.Equal(t, stable, got.key)
				}
			}
		}
	}
	require.Len(t, sent, 24)
}

func TestCacheProbeNormalRouteSingleAttempt(t *testing.T) {
	const header = "X-MagiRouter-Expect-Channel"
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Header.Get(header) != "" || r.Header.Get("X-Session-Id") == "" {
			t.Error("the probe must preserve the session template, not forward the guard")
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadGateway)
		_, _ = io.WriteString(w, `{"error":{"message":"synthetic failure","type":"upstream_error"}}`)
	}))
	defer server.Close()
	previousRatio := ratio_setting.ModelRatio2JSONString()
	t.Cleanup(func() { require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(previousRatio)) })
	db, ch := setupRelayLoopErrorLogTestEnv(t, server.URL)
	require.NoError(t, db.AutoMigrate(&model.Model{}))
	require.NoError(t, db.Model(&model.User{}).Where("id = ?", 1).Update("role", common.RoleRootUser).Error)
	require.NoError(t, db.Create(&model.User{Id: 2, Username: "user", AffCode: "cache-user", Role: common.RoleCommonUser, Status: common.UserStatusEnabled}).Error)
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"gpt-test":1}`))
	ch.Models = "gpt-test"
	require.NoError(t, db.Save(ch).Error)
	require.NoError(t, ch.AddAbilities(db))
	model.InitChannelCache()
	common.RetryTimes = 2
	affinity := operation_setting.GetChannelAffinitySetting()
	prior := *affinity
	t.Cleanup(func() { *affinity = prior })
	*affinity = operation_setting.ChannelAffinitySetting{Enabled: true, DefaultTTLSeconds: 60, Rules: []operation_setting.ChannelAffinityRule{{
		Name: t.Name(), ModelRegex: []string{"^gpt-.*$"}, SessionMode: "prefer",
		KeySources:            []operation_setting.ChannelAffinityKeySource{{Type: "request_header", Key: "X-Session-Id"}},
		ParamOverrideTemplate: map[string]any{"operations": []any{map[string]any{"mode": "pass_headers", "value": []any{"X-Session-Id"}}}},
	}}}
	for _, tc := range []struct {
		name         string
		user, status int
		values       []string
		wantUpstream bool
	}{
		{"non admin", 2, http.StatusForbidden, []string{"102"}, false},
		{"wrong route", 1, http.StatusConflict, []string{"103"}, false},
		{"duplicate", 1, http.StatusBadRequest, []string{"102", "102"}, false},
		{"invalid", 1, http.StatusBadRequest, []string{"0"}, false},
		{"correct route", 1, http.StatusBadGateway, []string{"102"}, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			before := calls.Load()
			rec := httptest.NewRecorder()
			engine := gin.New()
			engine.POST("/v1/responses", func(c *gin.Context) {
				c.Set("id", tc.user)
				c.Set("token_id", 11)
				c.Set("token_unlimited_quota", true)
				c.Set(common.RequestIdKey, common.NewRequestId())
				common.SetContextKey(c, constant.ContextKeyTokenGroup, ch.Group)
				common.SetContextKey(c, constant.ContextKeyUsingGroup, ch.Group)
				common.SetContextKey(c, constant.ContextKeyUserGroup, "default")
				common.SetContextKey(c, constant.ContextKeyUserQuota, 1000000000)
				defer common.CleanupBodyStorage(c)
				c.Next()
			}, middleware.Distribute(), func(c *gin.Context) {
				require.Empty(t, c.GetHeader(header))
				_, pinned, _ := service.GetChannelConstraints(c).ResolvedPin()
				require.False(t, pinned)
				require.True(t, service.GetChannelConstraints(c).SuppressesRetry())
				Relay(c, types.RelayFormatOpenAIResponses)
			})
			req := httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader(`{"model":"gpt-test","input":"test"}`))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("X-Session-Id", t.Name())
			for _, value := range tc.values {
				req.Header.Add(header, value)
			}
			engine.ServeHTTP(rec, req)
			require.Equal(t, tc.status, rec.Code)
			if tc.wantUpstream {
				require.EqualValues(t, 1, calls.Load()-before)
			} else {
				require.Equal(t, before, calls.Load())
			}
		})
	}
}
