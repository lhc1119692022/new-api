package controller

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	channelrouting "github.com/QuantumNous/new-api/pkg/channel_routing"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSiteOverviewPermissionsAndRuntimeVisibility(t *testing.T) {
	gin.SetMode(gin.TestMode)
	admin, _ := setupAccessTokenAudit(t)
	require.NoError(t, model.DB.AutoMigrate(
		&model.Option{},
		&model.TopUp{},
		&model.SubscriptionOrder{},
		&model.QuotaData{},
		&model.Channel{},
		&model.PerfMetric{},
	))

	_, adminSession := createAccessTokenTestSession(t, admin.Id, "overview-admin")
	root := &model.User{
		Username:    "overview-root",
		Role:        common.RoleRootUser,
		Status:      common.UserStatusEnabled,
		AuthVersion: 1,
		AffCode:     "ov-root",
	}
	require.NoError(t, model.DB.Create(root).Error)
	_, rootSession := createAccessTokenTestSession(t, root.Id, "overview-root")

	normalUser := &model.User{
		Username:    "overview-user",
		Role:        common.RoleCommonUser,
		Status:      common.UserStatusEnabled,
		AuthVersion: 1,
		AffCode:     "ov-user",
	}
	require.NoError(t, model.DB.Create(normalUser).Error)
	_, userSession := createAccessTokenTestSession(t, normalUser.Id, "overview-user")

	logReader, _ := createScopedAccessToken(t, admin.Id, 0, "log:read")
	usageReader, _ := createScopedAccessToken(t, admin.Id, 0, "usage:read")

	router := gin.New()
	router.GET("/api/data/site-overview", middleware.AdminAuth(), GetSiteOverview)

	router.GET("/api/data/", middleware.AdminAuth(), GetAllQuotaDates)
	for _, tc := range []struct {
		name, path, credential string
		status                 int
	}{
		{"anonymous rejected", "/api/data/site-overview", "", http.StatusUnauthorized},
		{"normal user forbidden", "/api/data/site-overview", userSession, http.StatusForbidden},
		{"normal user cannot request site usage", "/api/data/", userSession, http.StatusForbidden},
		{"personal usage scope cannot request site usage", "/api/data/", usageReader, http.StatusForbidden},
		{"usage:read PAT forbidden", "/api/data/site-overview", usageReader, http.StatusForbidden},
		{"admin session allowed", "/api/data/site-overview", adminSession, http.StatusOK},
		{"log:read PAT allowed", "/api/data/site-overview", logReader, http.StatusOK},
		{"root session allowed", "/api/data/site-overview", rootSession, http.StatusOK},
		{"admin cannot poll host resources", "/api/data/site-overview?section=resources", adminSession, http.StatusForbidden},
		{"invalid exclude_admins rejected", "/api/data/site-overview?exclude_admins=maybe", adminSession, http.StatusBadRequest},
	} {
		t.Run(tc.name, func(t *testing.T) {
			resp := accessTokenRequest(router, http.MethodGet, tc.path, tc.credential, "", "")
			require.Equal(t, tc.status, resp.Code, resp.Body.String())
		})
	}

	t.Run("resource refresh returns only host and protection readings", func(t *testing.T) {
		previous := common.GetPerformanceMonitorConfig()
		common.SetPerformanceMonitorConfig(common.PerformanceMonitorConfig{Enabled: false})
		t.Cleanup(func() { common.SetPerformanceMonitorConfig(previous) })
		resp := accessTokenRequest(router, http.MethodGet, "/api/data/site-overview?section=resources", rootSession, "", "")
		require.Equal(t, http.StatusOK, resp.Code)
		var body struct {
			Data map[string]any `json:"data"`
		}
		require.NoError(t, common.Unmarshal(resp.Body.Bytes(), &body))
		host, ok := body.Data["host"].(map[string]any)
		require.True(t, ok)
		assert.Contains(t, host, "disk")
		assert.Nil(t, host["cpu_usage"])
		assert.Equal(t, false, body.Data["monitor_sampled"])
		assert.Equal(t, false, body.Data["memory_overloaded"])
		assert.NotContains(t, body.Data, "finance")
		assert.NotContains(t, body.Data, "db_log_total_count")
	})

	t.Run("runtime snapshot exposed only to root", func(t *testing.T) {
		logDir := t.TempDir()
		require.NoError(t, os.WriteFile(filepath.Join(logDir, "oneapi-20261128.log"), []byte("line1\nline2\n"), 0o600))
		prevLogDir := *common.LogDir
		*common.LogDir = logDir
		t.Cleanup(func() { *common.LogDir = prevLogDir })

		adminResp := accessTokenRequest(router, http.MethodGet, "/api/data/site-overview?range=24h", adminSession, "", "")
		require.Equal(t, http.StatusOK, adminResp.Code)
		var adminBody struct {
			Success bool                 `json:"success"`
			Data    SiteOverviewResponse `json:"data"`
		}
		require.NoError(t, common.Unmarshal(adminResp.Body.Bytes(), &adminBody))
		assert.True(t, adminBody.Success)
		assert.Nil(t, adminBody.Data.Runtime)

		rootResp := accessTokenRequest(router, http.MethodGet, "/api/data/site-overview?range=24h", rootSession, "", "")
		require.Equal(t, http.StatusOK, rootResp.Code)
		var rootBody struct {
			Success bool                 `json:"success"`
			Data    SiteOverviewResponse `json:"data"`
		}
		require.NoError(t, common.Unmarshal(rootResp.Body.Bytes(), &rootBody))
		assert.True(t, rootBody.Success)
		require.NotNil(t, rootBody.Data.Runtime)
		assert.Greater(t, rootBody.Data.Runtime.NumGoroutine, 0)
		assert.True(t, rootBody.Data.Runtime.LogFilesEnabled)
		assert.Equal(t, 1, rootBody.Data.Runtime.LogFileCount)
		assert.Equal(t, int64(len("line1\nline2\n")), rootBody.Data.Runtime.LogFilesTotalBytes)
	})
}

func TestSiteOverviewAggregationDatabaseMatrix(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, dialect := range []struct{ kind, env string }{
		{"sqlite", ""},
		{"mysql", "TEST_MYSQL_DSN"},
		{"postgres", "TEST_POSTGRES_DSN"},
	} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env + " to run this database")
			}

			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			prevLogDB := model.LOG_DB
			model.LOG_DB = db
			t.Cleanup(func() {
				model.LOG_DB = prevLogDB
				channelrouting.ResetForTest()
			})
			channelrouting.ResetForTest()

			require.NoError(t, db.AutoMigrate(
				&model.UserSession{},
				&model.TopUp{},
				&model.SubscriptionOrder{},
				&model.UserSubscription{},
				&model.SubscriptionPlan{},
				&model.Redemption{},
				&model.Checkin{},
				&model.QuotaData{},
				&model.PerfMetric{},
				&model.Log{},
			))

			admin := &model.User{
				Username:    "overview-admin",
				Role:        common.RoleAdminUser,
				Status:      common.UserStatusEnabled,
				Group:       "default",
				AuthVersion: 1,
				AffCode:     "ov-admin",
			}
			require.NoError(t, db.Create(admin).Error)

			// Site overview uses Shanghai business days regardless of the test host's zone.
			now := time.Now().In(time.FixedZone("CST", 8*60*60))
			todayStart := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
			todayAt := func(ago time.Duration) int64 {
				return max(todayStart.Unix(), now.Add(-ago).Unix())
			}
			currentBucket := now.Unix() - (now.Unix() % 3600)
			prevWindowBucket := todayStart.AddDate(0, 0, -9).Unix()
			prevWindowBucket -= prevWindowBucket % 3600

			oldUser := &model.User{
				Username:    "alice",
				DisplayName: "Alice",
				Role:        common.RoleCommonUser,
				Status:      common.UserStatusEnabled,
				Group:       "vip",
				Quota:       2_000_000,
				CreatedAt:   todayStart.AddDate(0, 0, -20).Unix(),
				LastLoginAt: now.Add(-2 * time.Hour).Unix(),
				AuthVersion: 1,
				AffCode:     "ov-alice",
			}
			require.NoError(t, db.Create(oldUser).Error)

			newUser := &model.User{
				Username:    "bob",
				DisplayName: "Bob",
				Role:        common.RoleCommonUser,
				Status:      common.UserStatusEnabled,
				Group:       "default",
				Quota:       500_000,
				CreatedAt:   todayStart.Unix(),
				LastLoginAt: now.Add(-30 * time.Minute).Unix(),
				AuthVersion: 1,
				AffCode:     "ov-bob",
			}
			require.NoError(t, db.Create(newUser).Error)

			disabledUser := &model.User{
				Username:    "charlie",
				Role:        common.RoleCommonUser,
				Status:      common.UserStatusDisabled,
				Group:       "default",
				Quota:       100_000,
				CreatedAt:   todayStart.AddDate(0, 0, -10).Unix(),
				AuthVersion: 1,
				AffCode:     "ov-charlie",
			}
			require.NoError(t, db.Create(disabledUser).Error)

			deletedUser := &model.User{
				Username:    "deleted-dave",
				Role:        common.RoleCommonUser,
				Status:      common.UserStatusEnabled,
				Group:       "default",
				CreatedAt:   todayStart.AddDate(0, 0, -15).Unix(),
				AuthVersion: 1,
				AffCode:     "ov-dave",
			}
			require.NoError(t, db.Create(deletedUser).Error)
			require.NoError(t, db.Delete(deletedUser).Error)

			quotaRows := []model.QuotaData{
				{
					UserID:              oldUser.Id,
					Username:            oldUser.Username,
					ModelName:           "gpt-4o",
					UseGroup:            "vip",
					CreatedAt:           currentBucket,
					Count:               20,
					Quota:               1_000_000,
					TokenUsed:           100_000,
					CacheReadTokens:     25_000,
					CacheCreationTokens: 5_000,
				},
				{
					UserID:    newUser.Id,
					Username:  newUser.Username,
					ModelName: "claude-sonnet",
					UseGroup:  "default",
					CreatedAt: currentBucket,
					Count:     10,
					Quota:     500_000,
					TokenUsed: 50_000,
				},
				{
					UserID:    admin.Id,
					Username:  admin.Username,
					ModelName: "gpt-4o",
					UseGroup:  "default",
					CreatedAt: currentBucket,
					Count:     50,
					Quota:     5_000_000,
					TokenUsed: 500_000,
				},
				{
					UserID:    oldUser.Id,
					Username:  oldUser.Username,
					ModelName: "gpt-4o",
					UseGroup:  "vip",
					CreatedAt: prevWindowBucket,
					Count:     10,
					Quota:     500_000,
					TokenUsed: 50_000,
				},
			}
			for idx := range quotaRows {
				require.NoError(t, db.Create(&quotaRows[idx]).Error)
			}

			require.NoError(t, db.Create(&model.TopUp{
				UserId:        oldUser.Id,
				TradeNo:       "ov-topup-1-" + dialect.kind,
				PaymentMethod: "alipay",
				Money:         50,
				Amount:        10,
				Status:        common.TopUpStatusSuccess,
				CreateTime:    todayAt(time.Hour),
				CompleteTime:  todayAt(time.Hour),
			}).Error)
			require.NoError(t, db.Create(&model.TopUp{
				UserId:        oldUser.Id,
				TradeNo:       "ov-topup-prev-" + dialect.kind,
				PaymentMethod: "alipay",
				Money:         40,
				Amount:        8,
				Status:        common.TopUpStatusSuccess,
				CreateTime:    prevWindowBucket,
				CompleteTime:  prevWindowBucket,
			}).Error)
			require.NoError(t, db.Create(&model.TopUp{
				UserId:        admin.Id,
				TradeNo:       "ov-topup-admin-" + dialect.kind,
				PaymentMethod: "alipay",
				Money:         200,
				Amount:        40,
				Status:        common.TopUpStatusSuccess,
				CreateTime:    now.Add(-30 * time.Minute).Unix(),
				CompleteTime:  now.Add(-30 * time.Minute).Unix(),
			}).Error)
			subTradeNo := "ov-sub-1-" + dialect.kind
			require.NoError(t, db.Create(&model.SubscriptionOrder{
				UserId:        newUser.Id,
				PlanId:        1,
				TradeNo:       subTradeNo,
				PaymentMethod: "wxpay",
				Money:         30,
				Status:        common.TopUpStatusSuccess,
				CreateTime:    todayAt(45 * time.Minute),
				CompleteTime:  todayAt(45 * time.Minute),
			}).Error)
			require.NoError(t, db.Create(&model.TopUp{
				UserId:        newUser.Id,
				TradeNo:       subTradeNo,
				PaymentMethod: "wxpay",
				Money:         30,
				Amount:        0,
				Status:        common.TopUpStatusSuccess,
				CreateTime:    todayAt(45 * time.Minute),
				CompleteTime:  todayAt(45 * time.Minute),
			}).Error)
			require.NoError(t, db.Create(&model.SubscriptionOrder{
				UserId:        oldUser.Id,
				PlanId:        1,
				TradeNo:       "ov-sub-bal-" + dialect.kind,
				PaymentMethod: model.PaymentMethodBalance,
				Money:         15,
				Status:        common.TopUpStatusSuccess,
				CreateTime:    todayAt(20 * time.Minute),
				CompleteTime:  todayAt(20 * time.Minute),
			}).Error)

			perfRows := []model.PerfMetric{
				{
					ModelName:      "gpt-4o",
					Group:          "vip",
					BucketTs:       currentBucket,
					RequestCount:   20,
					SuccessCount:   19,
					TotalLatencyMs: 24_000,
					TtftSumMs:      6_000,
					TtftCount:      20,
					OutputTokens:   10_000,
					GenerationMs:   200_000,
					TpsCount:       20,
				},
				{
					ModelName:      "claude-sonnet",
					Group:          "default",
					BucketTs:       currentBucket,
					RequestCount:   10,
					SuccessCount:   10,
					TotalLatencyMs: 20_000,
					TtftSumMs:      4_000,
					TtftCount:      10,
					OutputTokens:   4_000,
					GenerationMs:   100_000,
					TpsCount:       10,
				},
				{
					ModelName:      "admin-only-test-model",
					Group:          "default",
					BucketTs:       currentBucket,
					RequestCount:   15,
					SuccessCount:   3,
					TotalLatencyMs: 45_000,
					TtftSumMs:      15_000,
					TtftCount:      15,
				},
				{
					ModelName:      "gpt-4o",
					Group:          "vip",
					BucketTs:       prevWindowBucket,
					RequestCount:   10,
					SuccessCount:   10,
					TotalLatencyMs: 10_000,
					TtftSumMs:      2_000,
					TtftCount:      10,
				},
			}
			for idx := range perfRows {
				require.NoError(t, db.Create(&perfRows[idx]).Error)
			}

			priority := int64(5)
			channels := []model.Channel{
				{Name: "primary-openai", Type: 1, Key: "k1", Status: common.ChannelStatusEnabled, Group: "vip", Priority: &priority},
				{Name: "broken-claude", Type: 14, Key: "k2", Status: common.ChannelStatusAutoDisabled, Group: "default", ResponseTime: 5200, Priority: &priority},
				{Name: "paused-backup", Type: 1, Key: "k3", Status: common.ChannelStatusManuallyDisabled, Group: "default", Priority: &priority},
			}
			for idx := range channels {
				require.NoError(t, db.Create(&channels[idx]).Error)
			}
			primaryChannelID := channels[0].Id

			// Legacy exports combined this probe and a real tokenless Playground call.
			require.NoError(t, db.Create(&model.QuotaData{
				UserID: admin.Id, Username: admin.Username, ModelName: "shared-probe", CreatedAt: currentBucket,
				UseGroup: "default", ChannelID: primaryChannelID, Count: 2, Quota: 150000, TokenUsed: 60,
			}).Error)
			// A real key can also be named "Model test". A failed or out-of-range
			// probe must not add to the period's recorded consumption.
			logRows := []model.Log{
				{UserId: admin.Id, Username: admin.Username, CreatedAt: currentBucket, Type: model.LogTypeConsume, ChannelId: primaryChannelID, Group: "default", ModelName: "shared-probe", TokenName: "Model test", Quota: 100000, PromptTokens: 30, CompletionTokens: 10},
				{UserId: admin.Id, Username: admin.Username, CreatedAt: currentBucket, Type: model.LogTypeConsume, ChannelId: primaryChannelID, Group: "default", ModelName: "shared-probe", TokenName: "playground-default", Quota: 50000, PromptTokens: 10, CompletionTokens: 10},
				{UserId: admin.Id, Username: admin.Username, CreatedAt: currentBucket, Type: model.LogTypeConsume, ChannelId: primaryChannelID, Group: "default", ModelName: "gpt-4o", TokenName: "Model test", TokenId: 9, Quota: 200000},
				{UserId: admin.Id, Username: admin.Username, CreatedAt: prevWindowBucket, Type: model.LogTypeConsume, ChannelId: primaryChannelID, Group: "default", ModelName: "shared-probe", TokenName: "Model test", Quota: 300000},
				{UserId: admin.Id, Username: admin.Username, CreatedAt: todayStart.AddDate(0, 0, -3).Unix(), Type: model.LogTypeConsume, ChannelId: primaryChannelID, Group: "default", ModelName: "archived-probe", TokenName: "Model test", Quota: 50000},
				{UserId: oldUser.Id, Username: oldUser.Username, CreatedAt: now.Add(-15 * time.Minute).Unix(), Type: model.LogTypeError, ChannelId: primaryChannelID, ModelName: "gpt-4o", Content: "upstream 502"},
				{UserId: newUser.Id, Username: newUser.Username, CreatedAt: now.Add(-10 * time.Minute).Unix(), Type: model.LogTypeError, ChannelId: primaryChannelID, ModelName: "gpt-4o", Content: "upstream timeout"},
				{UserId: admin.Id, Username: admin.Username, CreatedAt: now.Add(-5 * time.Minute).Unix(), Type: model.LogTypeError, ChannelId: primaryChannelID, ModelName: "admin-only-test-model", TokenName: "Model test", Content: "admin test error", Quota: 400000},
				{UserId: oldUser.Id, Username: oldUser.Username, CreatedAt: now.AddDate(0, 0, -45).Unix(), Type: model.LogTypeConsume, ChannelId: primaryChannelID, ModelName: "gpt-4o"},
			}
			for idx := range logRows {
				require.NoError(t, db.Create(&logRows[idx]).Error)
			}
			channelrouting.RecordAttempt(primaryChannelID, channelrouting.AttemptSample{TtftMs: 1200, LatencyMs: 2400, Success: false})

			rootUser := &model.User{
				Username:    "overview-root-" + dialect.kind,
				Role:        common.RoleRootUser,
				Status:      common.UserStatusEnabled,
				Group:       "default",
				AuthVersion: 1,
				AffCode:     "ov-root-" + dialect.kind,
			}
			require.NoError(t, db.Create(rootUser).Error)
			_, rootSession := createAccessTokenTestSession(t, rootUser.Id, "overview-root-"+dialect.kind)

			_, adminSession := createAccessTokenTestSession(t, admin.Id, "overview-admin-"+dialect.kind)
			router := gin.New()
			router.GET("/api/data/site-overview", middleware.AdminAuth(), GetSiteOverview)
			router.GET("/api/data/", middleware.AdminAuth(), GetAllQuotaDates)
			router.GET("/api/data/self", middleware.UserAuth(), GetUserQuotaDates)
			window := fmt.Sprintf("/api/data/?start_timestamp=%d&end_timestamp=%d", currentBucket, now.Unix())
			var adminUsage struct {
				Data   []model.QuotaData  `json:"data"`
				Probes []model.ProbeUsage `json:"probes"`
			}
			adminReport := accessTokenRequest(router, http.MethodGet, window+"&username="+admin.Username, adminSession, "", "")
			require.NoError(t, common.Unmarshal(adminReport.Body.Bytes(), &adminUsage))
			require.Len(t, adminUsage.Probes, 1)
			assert.EqualValues(t, 100000, adminUsage.Probes[0].Quota)
			require.Len(t, adminUsage.Data, 2)
			assert.EqualValues(t, 5050000, adminUsage.Data[0].Quota+adminUsage.Data[1].Quota)
			// The console counts an administrator's probe with their other calls.
			var own struct {
				Data []struct {
					ModelName string `json:"model_name"`
					Count     int64  `json:"count"`
					Quota     int64  `json:"quota"`
				} `json:"data"`
			}
			ownUsage := accessTokenRequest(router, http.MethodGet, fmt.Sprintf("/api/data/self?start_timestamp=%d&end_timestamp=%d", currentBucket, now.Unix()), adminSession, "", "")
			require.Equal(t, http.StatusOK, ownUsage.Code)
			require.NoError(t, common.Unmarshal(ownUsage.Body.Bytes(), &own))
			require.Len(t, own.Data, 2)
			for _, row := range own.Data {
				if row.ModelName == "shared-probe" {
					assert.EqualValues(t, 2, row.Count)
					assert.EqualValues(t, 150000, row.Quota)
				}
			}
			userRows, err := model.GetQuotaDataGroupByUser(currentBucket, now.Unix())
			require.NoError(t, err)
			require.Len(t, userRows, 3)
			assert.Equal(t, 6550000, userRows[0].Quota+userRows[1].Quota+userRows[2].Quota)

			resp := accessTokenRequest(router, http.MethodGet, "/api/data/site-overview?range=7d&exclude_admins=true", rootSession, "", "")
			require.Equal(t, http.StatusOK, resp.Code, resp.Body.String())

			var body struct {
				Success bool                 `json:"success"`
				Data    SiteOverviewResponse `json:"data"`
			}
			require.NoError(t, common.Unmarshal(resp.Body.Bytes(), &body))
			require.True(t, body.Success)

			data := body.Data
			assert.Equal(t, "7d", data.Meta.Range)
			assert.Equal(t, "day", data.Meta.BucketUnit)
			assert.True(t, data.Meta.ExcludeAdminUsers)
			assert.GreaterOrEqual(t, data.Meta.ExcludedAdminCount, 1)

			assert.Equal(t, int64(30), data.Usage.TotalRequests)
			assert.Equal(t, int64(10), data.Usage.PrevRequests)
			require.NotNil(t, data.Usage.RequestsChangePct)
			assert.InDelta(t, 200.0, *data.Usage.RequestsChangePct, 0.1)
			assert.Equal(t, int64(1_500_000), data.Usage.TotalQuota)
			assert.EqualValues(t, 2, data.Usage.ProbeRequests)
			assert.EqualValues(t, 150000, data.Usage.ProbeQuota)
			assert.InDelta(t, 150000/data.Meta.Currency.QuotaPerUnit*data.Meta.Currency.USDToCurrencyRate, data.Usage.ProbeLocal, 1e-9)
			assert.Equal(t, int64(150_000), data.Usage.TotalTokens)
			assert.Equal(t, int64(25_000), data.Usage.CacheReadTokens)

			assert.Equal(t, int64(3), data.Users.TotalUsers)
			assert.Equal(t, int64(2), data.Users.EnabledUsers)
			assert.Equal(t, int64(1), data.Users.DisabledUsers)
			assert.Equal(t, int64(1), data.Users.NewUsers)
			assert.Equal(t, int64(1), data.Users.TodayNewUsers)
			assert.Equal(t, int64(1), data.Users.DeletedUsers)
			assert.Equal(t, int64(0), data.Users.NetUserChange)
			assert.Equal(t, int64(2), data.Users.ActiveUsers)
			assert.Equal(t, int64(1), data.Users.PrevActiveUsers)
			assert.Equal(t, int64(2), data.Users.DAU)
			assert.Equal(t, int64(2), data.Users.WAU)
			assert.Equal(t, int64(2), data.Users.MAU)
			assert.Equal(t, int64(2), data.Users.LoginActiveUsers)
			assert.Equal(t, int64(2), data.Users.PayingUsers)
			assert.Len(t, data.Trend, 7)
			assert.Equal(t, int64(1), data.Trend[len(data.Trend)-1].DeletedUsers)
			assert.Equal(t, int64(3), data.Trend[len(data.Trend)-1].CumulativeUsers)
			assert.InDelta(t, 80.0, data.Trend[len(data.Trend)-1].CashRevenue, 0.01)
			assert.Equal(t, int64(2), data.Trend[len(data.Trend)-1].PaidOrders)

			assert.InDelta(t, 80.0, data.Finance.CashRevenue, 0.01)
			assert.InDelta(t, 40.0, data.Finance.PrevCashRevenue, 0.01)
			require.NotNil(t, data.Finance.CashRevenueChangePct)
			assert.InDelta(t, 100.0, *data.Finance.CashRevenueChangePct, 0.1)
			assert.InDelta(t, 50.0, data.Finance.WalletTopUpMoney, 0.01)
			assert.Equal(t, int64(1), data.Finance.WalletTopUpOrders)
			assert.InDelta(t, 30.0, data.Finance.SubscriptionDirectMoney, 0.01)
			assert.Equal(t, int64(1), data.Finance.SubscriptionDirectOrders)
			assert.InDelta(t, 15.0, data.Finance.SubscriptionBalanceMoney, 0.01)
			assert.Equal(t, int64(1), data.Finance.SubscriptionBalanceOrders)
			assert.Equal(t, int64(2), data.Finance.TotalPaidOrders)
			assert.InDelta(t, data.Finance.CashRevenue-data.Finance.TotalEstimatedCost, data.Finance.CashNetProfit, 0.02)
			assert.InDelta(t, data.Usage.BilledLocal, data.Finance.PendingBilled, 0.02)
			assert.InDelta(t, data.Usage.BilledLocal-data.Finance.PendingBilled-data.Finance.UpstreamVariableCost, data.Finance.BilledGrossProfit, 0.02)

			assert.True(t, data.Performance.HasData)
			assert.Equal(t, int64(30), data.Performance.TotalRequests)
			assert.Equal(t, int64(29), data.Performance.SuccessRequests)
			assert.Equal(t, int64(1), data.Performance.FailedRequests)
			assert.InDelta(t, 96.67, data.Performance.SuccessRate, 0.05)
			assert.Equal(t, int64(1466), data.Performance.AvgLatencyMs)
			assert.Equal(t, int64(333), data.Performance.AvgTtftMs)
			require.NotNil(t, data.Performance.PrevAvgLatencyMs)
			assert.Equal(t, int64(1000), *data.Performance.PrevAvgLatencyMs)
			for _, alert := range data.PerfAlerts {
				assert.NotEqual(t, "admin-only-test-model", alert.ModelName, "admin-only tested model must be excluded from PerfAlerts")
			}

			assert.Equal(t, int64(3), data.Channels.Total)
			assert.Equal(t, int64(1), data.Channels.Enabled)
			assert.Equal(t, int64(1), data.Channels.AutoDisabled)
			assert.Equal(t, int64(1), data.Channels.ManuallyDisabled)
			assert.Equal(t, int64(1), data.Channels.Degraded)
			assert.Equal(t, int64(2), data.Channels.PeriodErrorLogs)
			assert.Len(t, data.Channels.DisabledChannels, 2)
			assert.Equal(t, "broken-claude", data.Channels.DisabledChannels[0].Name)
			require.Len(t, data.Channels.UnstableChannels, 3)
			assert.Equal(t, "auto_disabled", data.Channels.UnstableChannels[0].IssueKind)
			assert.Equal(t, "high_error", data.Channels.UnstableChannels[1].IssueKind)
			assert.Equal(t, "primary-openai", data.Channels.UnstableChannels[1].Name)
			assert.Equal(t, int64(2), data.Channels.UnstableChannels[1].ErrorCount)

			require.NotNil(t, data.Runtime)
			assert.True(t, data.Runtime.DBLogStatsReady)
			assert.Equal(t, int64(9), data.Runtime.DBLogTotalCount)
			assert.Equal(t, int64(1), data.Runtime.DBLogOlder30dCount)

			require.Len(t, data.TopModels, 2)
			assert.Equal(t, "gpt-4o", data.TopModels[0].ModelName)
			require.NotNil(t, data.TopModels[0].AvgLatencyMs)
			assert.Equal(t, int64(1200), *data.TopModels[0].AvgLatencyMs)

			require.Len(t, data.TopUsers, 2)
			assert.Equal(t, "alice", data.TopUsers[0].Username)
			assert.Equal(t, "vip", data.TopUsers[0].Group)

			inclResp := accessTokenRequest(router, http.MethodGet, "/api/data/site-overview?range=24h&exclude_admins=false", adminSession, "", "")
			require.Equal(t, http.StatusOK, inclResp.Code, inclResp.Body.String())
			var inclBody struct {
				Success bool                 `json:"success"`
				Data    SiteOverviewResponse `json:"data"`
			}
			require.NoError(t, common.Unmarshal(inclResp.Body.Bytes(), &inclBody))
			assert.Equal(t, "24h", inclBody.Data.Meta.Range)
			assert.Equal(t, "hour", inclBody.Data.Meta.BucketUnit)
			assert.Len(t, inclBody.Data.Trend, 24)
			assert.Equal(t, int64(81), inclBody.Data.Usage.TotalRequests)
			assert.EqualValues(t, 6_550_000, inclBody.Data.Usage.TotalQuota)
			assert.EqualValues(t, 650020, inclBody.Data.Usage.TotalTokens)
			assert.EqualValues(t, 1, inclBody.Data.Usage.ProbeRequests)
			assert.EqualValues(t, 100000, inclBody.Data.Usage.ProbeQuota)
			assert.EqualValues(t, 100000, inclBody.Data.Trend[23].ProbeQuota)
			assert.EqualValues(t, 6_550_000, inclBody.Data.Trend[23].Quota)
			require.Len(t, inclBody.Data.TopModels, 3)
			assert.EqualValues(t, 50000, inclBody.Data.TopModels[2].Quota)
			assert.EqualValues(t, 5_050_000, inclBody.Data.TopUsers[0].Quota)
			assert.EqualValues(t, 5_550_000, inclBody.Data.Groups[0].Quota)
			profit, err := model.GetProfitAnalytics(currentBucket, now.Unix(), model.ProfitAnalyticsOptions{ExcludeAdminUsers: common.GetPointer(false)})
			require.NoError(t, err)
			assert.EqualValues(t, 6_550_000, profit.Summary.BilledQuota)
			assert.EqualValues(t, 81, profit.Summary.TotalRequests)
			assert.Equal(t, int64(3), inclBody.Data.Users.ActiveUsers)
			assert.InDelta(t, 280.0, inclBody.Data.Finance.CashRevenue, 0.01)
			assert.Equal(t, int64(3), inclBody.Data.Channels.PeriodErrorLogs)
			foundAdminModel := false
			for _, alert := range inclBody.Data.PerfAlerts {
				if alert.ModelName == "admin-only-test-model" {
					foundAdminModel = true
					break
				}
			}
			assert.True(t, foundAdminModel, "admin-only model should appear when exclude_admins=false")
		})
	}
}
