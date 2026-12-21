package model

import (
	"cmp"
	"errors"
	"maps"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	channelrouting "github.com/QuantumNous/new-api/pkg/channel_routing"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
)

type SiteOverviewOptions struct {
	Range             string
	ExcludeAdminUsers *bool
	Now               time.Time
}

type SiteOverviewMeta struct {
	Range              string             `json:"range"`
	BucketUnit         string             `json:"bucket_unit"`
	StartTime          int64              `json:"start_time"`
	EndTime            int64              `json:"end_time"`
	PrevStartTime      int64              `json:"prev_start_time"`
	PrevEndTime        int64              `json:"prev_end_time"`
	GeneratedAt        int64              `json:"generated_at"`
	ExcludeAdminUsers  bool               `json:"exclude_admin_users"`
	ExcludedAdminCount int                `json:"excluded_admin_count"`
	Currency           ProfitCurrencyMeta `json:"currency"`
}

type SiteOverviewUsageSummary struct {
	ProbeRequests       int64    `json:"probe_requests"`
	ProbeQuota          int64    `json:"probe_quota"`
	ProbeLocal          float64  `json:"probe_local"`
	TotalRequests       int64    `json:"total_requests"`
	PrevRequests        int64    `json:"prev_requests"`
	RequestsChangePct   *float64 `json:"requests_change_pct,omitempty"`
	TotalQuota          int64    `json:"total_quota"`
	BilledUSD           float64  `json:"billed_usd"`
	BilledLocal         float64  `json:"billed_local"`
	PrevQuota           int64    `json:"prev_quota"`
	QuotaChangePct      *float64 `json:"quota_change_pct,omitempty"`
	TotalTokens         int64    `json:"total_tokens"`
	PrevTokens          int64    `json:"prev_tokens"`
	TokensChangePct     *float64 `json:"tokens_change_pct,omitempty"`
	CacheReadTokens     int64    `json:"cache_read_tokens"`
	CacheCreationTokens int64    `json:"cache_creation_tokens"`
	CacheHitRate        float64  `json:"cache_hit_rate"`
	AvgRPM              float64  `json:"avg_rpm"`
	AvgTPM              float64  `json:"avg_tpm"`
}

type SiteOverviewFinanceSummary struct {
	ProfitCoverage
	CashRevenue               float64  `json:"cash_revenue"`
	PrevCashRevenue           float64  `json:"prev_cash_revenue"`
	CashRevenueChangePct      *float64 `json:"cash_revenue_change_pct,omitempty"`
	WalletTopUpMoney          float64  `json:"wallet_topup_money"`
	WalletTopUpOrders         int64    `json:"wallet_topup_orders"`
	SubscriptionDirectMoney   float64  `json:"subscription_direct_money"`
	SubscriptionDirectOrders  int64    `json:"subscription_direct_orders"`
	SubscriptionBalanceMoney  float64  `json:"subscription_balance_money"`
	SubscriptionBalanceOrders int64    `json:"subscription_balance_orders"`
	TotalPaidOrders           int64    `json:"total_paid_orders"`
	PaymentFeeCost            float64  `json:"payment_fee_cost"`
	NetCashInflow             float64  `json:"net_cash_inflow"`
	UpstreamVariableCost      float64  `json:"upstream_variable_cost"`
	ChannelFixedCost          float64  `json:"channel_fixed_cost"`
	PlatformFixedCost         float64  `json:"platform_fixed_cost"`
	TotalEstimatedCost        float64  `json:"total_estimated_cost"`
	CashNetProfit             float64  `json:"cash_net_profit"`
	CashNetMargin             float64  `json:"cash_net_margin"`
	BilledGrossProfit         float64  `json:"billed_gross_profit"`
	BilledGrossMargin         float64  `json:"billed_gross_margin"`
	BilledNetProfit           float64  `json:"billed_net_profit"`
	BilledNetMargin           float64  `json:"billed_net_margin"`
	DefaultCostRatio          float64  `json:"default_cost_ratio"`
}

type SiteOverviewUsersSummary struct {
	TotalUsers           int64    `json:"total_users"`
	EnabledUsers         int64    `json:"enabled_users"`
	DisabledUsers        int64    `json:"disabled_users"`
	NewUsers             int64    `json:"new_users"`
	PrevNewUsers         int64    `json:"prev_new_users"`
	NewUsersChangePct    *float64 `json:"new_users_change_pct,omitempty"`
	TodayNewUsers        int64    `json:"today_new_users"`
	DeletedUsers         int64    `json:"deleted_users"`
	NetUserChange        int64    `json:"net_user_change"`
	ActiveUsers          int64    `json:"active_users"`
	PrevActiveUsers      int64    `json:"prev_active_users"`
	ActiveUsersChangePct *float64 `json:"active_users_change_pct,omitempty"`
	DAU                  int64    `json:"dau"`
	WAU                  int64    `json:"wau"`
	MAU                  int64    `json:"mau"`
	LoginActiveUsers     int64    `json:"login_active_users"`
	PayingUsers          int64    `json:"paying_users"`
	ActiveRate           float64  `json:"active_rate"`
	TotalRemainingQuota  int64    `json:"total_remaining_quota"`
	TotalRemainingUSD    float64  `json:"total_remaining_usd"`
	TotalRemainingLocal  float64  `json:"total_remaining_local"`
}

type SiteOverviewChannelAlert struct {
	Id           int    `json:"id"`
	Name         string `json:"name"`
	Type         int    `json:"type"`
	Group        string `json:"group"`
	Status       int    `json:"status"`
	ResponseTime int    `json:"response_time"`
	TestTime     int64  `json:"test_time"`
	Priority     int64  `json:"priority"`
}

type SiteOverviewChannelIssue struct {
	Id           int     `json:"id"`
	Name         string  `json:"name"`
	Type         int     `json:"type"`
	Group        string  `json:"group"`
	Status       int     `json:"status"`
	IssueKind    string  `json:"issue_kind"`
	ErrorCount   int64   `json:"error_count"`
	Requests     int64   `json:"requests"`
	ErrorRatePct float64 `json:"error_rate_pct"`
	AvgLatencyMs int64   `json:"avg_latency_ms"`
	SoftDemoted  bool    `json:"soft_demoted"`
	ResponseTime int     `json:"response_time"`
	TestTime     int64   `json:"test_time"`
	LastErrorAt  int64   `json:"last_error_at,omitempty"`
}

type SiteOverviewChannelsSummary struct {
	Total            int64                      `json:"total"`
	Enabled          int64                      `json:"enabled"`
	ManuallyDisabled int64                      `json:"manually_disabled"`
	AutoDisabled     int64                      `json:"auto_disabled"`
	Unknown          int64                      `json:"unknown"`
	Degraded         int64                      `json:"degraded"`
	PeriodErrorLogs  int64                      `json:"period_error_logs"`
	DisabledChannels []SiteOverviewChannelAlert `json:"disabled_channels"`
	UnstableChannels []SiteOverviewChannelIssue `json:"unstable_channels"`
}

type SiteOverviewTrendPoint struct {
	ProfitCoverage
	Ts                  int64   `json:"ts"`
	ProbeQuota          int64   `json:"probe_quota"`
	ProbeLocal          float64 `json:"probe_local"`
	Label               string  `json:"label"`
	Requests            int64   `json:"requests"`
	Quota               int64   `json:"quota"`
	BilledUSD           float64 `json:"billed_usd"`
	BilledLocal         float64 `json:"billed_local"`
	CashRevenue         float64 `json:"cash_revenue"`
	EstimatedCost       float64 `json:"estimated_cost"`
	CashNetProfit       float64 `json:"cash_net_profit"`
	BilledGrossProfit   float64 `json:"billed_gross_profit"`
	PaidOrders          int64   `json:"paid_orders"`
	Tokens              int64   `json:"tokens"`
	CacheReadTokens     int64   `json:"cache_read_tokens"`
	CacheCreationTokens int64   `json:"cache_creation_tokens"`
	ActiveUsers         int64   `json:"active_users"`
	NewUsers            int64   `json:"new_users"`
	DeletedUsers        int64   `json:"deleted_users"`
	CumulativeUsers     int64   `json:"cumulative_users"`
	PerfRequests        int64   `json:"perf_requests"`
	SuccessRate         float64 `json:"success_rate"`
	AvgLatencyMs        int64   `json:"avg_latency_ms"`
	AvgTtftMs           int64   `json:"avg_ttft_ms"`
	AvgTps              float64 `json:"avg_tps"`
}

type SiteOverviewModelItem struct {
	ModelName       string   `json:"model_name"`
	Requests        int64    `json:"requests"`
	Quota           int64    `json:"quota"`
	BilledUSD       float64  `json:"billed_usd"`
	BilledLocal     float64  `json:"billed_local"`
	Tokens          int64    `json:"tokens"`
	SharePct        float64  `json:"share_pct"`
	SuccessRate     *float64 `json:"success_rate,omitempty"`
	AvgLatencyMs    *int64   `json:"avg_latency_ms,omitempty"`
	AvgTtftMs       *int64   `json:"avg_ttft_ms,omitempty"`
	AvgTps          *float64 `json:"avg_tps,omitempty"`
	TpsInsufficient bool     `json:"tps_insufficient,omitempty"`
}

type SiteOverviewGroupItem struct {
	Group           string   `json:"group"`
	Requests        int64    `json:"requests"`
	Quota           int64    `json:"quota"`
	BilledUSD       float64  `json:"billed_usd"`
	BilledLocal     float64  `json:"billed_local"`
	Tokens          int64    `json:"tokens"`
	ActiveUsers     int64    `json:"active_users"`
	SuccessRate     *float64 `json:"success_rate,omitempty"`
	AvgLatencyMs    *int64   `json:"avg_latency_ms,omitempty"`
	AvgTtftMs       *int64   `json:"avg_ttft_ms,omitempty"`
	AvgTps          *float64 `json:"avg_tps,omitempty"`
	TpsInsufficient bool     `json:"tps_insufficient,omitempty"`
}

type SiteOverviewUserItem struct {
	UserId         int     `json:"user_id"`
	Username       string  `json:"username"`
	DisplayName    string  `json:"display_name,omitempty"`
	Group          string  `json:"group"`
	Status         int     `json:"status"`
	Requests       int64   `json:"requests"`
	Quota          int64   `json:"quota"`
	BilledUSD      float64 `json:"billed_usd"`
	BilledLocal    float64 `json:"billed_local"`
	Tokens         int64   `json:"tokens"`
	RemainingQuota int64   `json:"remaining_quota"`
	RemainingLocal float64 `json:"remaining_local"`
	LastLoginAt    int64   `json:"last_login_at"`
	CreatedAt      int64   `json:"created_at"`
}

type SiteOverviewBaseReport struct {
	Meta               SiteOverviewMeta            `json:"meta"`
	Usage              SiteOverviewUsageSummary    `json:"usage"`
	Finance            SiteOverviewFinanceSummary  `json:"finance"`
	Users              SiteOverviewUsersSummary    `json:"users"`
	Channels           SiteOverviewChannelsSummary `json:"channels"`
	Trend              []SiteOverviewTrendPoint    `json:"trend"`
	TopModels          []SiteOverviewModelItem     `json:"top_models"`
	Groups             []SiteOverviewGroupItem     `json:"groups"`
	TopUsers           []SiteOverviewUserItem      `json:"top_users"`
	Location           *time.Location              `json:"-"`
	AllowedPerfModels  map[string]struct{}         `json:"-"`
	DBLogStatsReady    bool                        `json:"-"`
	DBLogTotalCount    int64                       `json:"-"`
	DBLogOlder30dCount int64                       `json:"-"`
}

func normalizeSiteOverviewRange(raw string) (string, string, int) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "24h", "1d":
		return "24h", "hour", 1
	case "30d":
		return "30d", "day", 30
	case "90d":
		return "90d", "day", 90
	default:
		return "7d", "day", 7
	}
}

func siteOverviewPctChange(current float64, previous float64) *float64 {
	if previous <= 0 {
		return nil
	}
	delta := roundPercent((current - previous) / previous * 100)
	return &delta
}

func siteOverviewBucketLabel(ts int64, bucketUnit string, loc *time.Location) string {
	tm := time.Unix(ts, 0).In(loc)
	if bucketUnit == "hour" {
		return tm.Format("2006-01-02 15:00")
	}
	return tm.Format("2006-01-02")
}

func GetSiteOverviewBase(opts SiteOverviewOptions) (*SiteOverviewBaseReport, error) {
	if DB == nil {
		return nil, errors.New("database is not initialized")
	}

	loc := loadProfitLocation()
	now := opts.Now
	if now.IsZero() {
		now = time.Now()
	}
	now = now.In(loc)
	nowUnix := now.Unix()

	rangeKey, bucketUnit, rangeDays := normalizeSiteOverviewRange(opts.Range)
	currency := profitCurrencyMeta()
	costCfg := operation_setting.GetProfitAnalyticsSettingSnapshot()

	excludeAdmins := costCfg.ExcludeAdminUsers
	if opts.ExcludeAdminUsers != nil {
		excludeAdmins = *opts.ExcludeAdminUsers
	}

	var adminUserIDs []int
	var adminUsernames []string
	adminUserIDSet := make(map[int]struct{})
	if excludeAdmins {
		type adminUserRow struct {
			Id       int
			Username string
		}
		var adminRows []adminUserRow
		if err := DB.Unscoped().Model(&User{}).
			Select("id, username").
			Where("role >= ?", common.RoleAdminUser).
			Scan(&adminRows).Error; err != nil {
			return nil, err
		}
		adminUserIDs = make([]int, 0, len(adminRows))
		adminUsernames = make([]string, 0, len(adminRows))
		for _, row := range adminRows {
			adminUserIDs = append(adminUserIDs, row.Id)
			adminUserIDSet[row.Id] = struct{}{}
			if trimmed := strings.TrimSpace(row.Username); trimmed != "" {
				adminUsernames = append(adminUsernames, trimmed)
			}
		}
	}
	isExcludedAdmin := func(userID int) bool {
		if !excludeAdmins || userID <= 0 {
			return false
		}
		_, excluded := adminUserIDSet[userID]
		return excluded
	}
	hasExcludedAdmins := excludeAdmins && len(adminUserIDs) > 0
	adminUserSubQuery := func() *gorm.DB {
		return DB.Unscoped().Model(&User{}).Select("id").Where("role >= ?", common.RoleAdminUser)
	}
	applyUserRoleFilter := func(tx *gorm.DB) *gorm.DB {
		if excludeAdmins {
			return tx.Where("role < ?", common.RoleAdminUser)
		}
		return tx
	}
	applyQuotaAdminFilter := func(tx *gorm.DB) *gorm.DB {
		if hasExcludedAdmins {
			tx = tx.Where("user_id NOT IN (?)", adminUserSubQuery())
			if len(adminUsernames) > 0 {
				tx = tx.Where("(user_id > 0 OR username NOT IN ?)", adminUsernames)
			}
			return tx
		}
		return tx
	}
	applyLogAdminFilter := func(tx *gorm.DB) *gorm.DB {
		if hasExcludedAdmins {
			tx = tx.Where("user_id NOT IN ?", adminUserIDs)
			if len(adminUsernames) > 0 {
				tx = tx.Where("(user_id > 0 OR username NOT IN ?)", adminUsernames)
			}
		}
		return tx
	}

	todayStart := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, loc)
	var startTs, endTs, prevStartTs, prevEndTs int64
	endTs = nowUnix

	trendOrder := make([]string, 0, 96)
	trendMap := make(map[string]*SiteOverviewTrendPoint, 96)

	if bucketUnit == "hour" {
		endHour := time.Date(now.Year(), now.Month(), now.Day(), now.Hour(), 0, 0, 0, loc)
		startHour := endHour.Add(-23 * time.Hour)
		startTs = startHour.Unix()
		prevStartTs = startHour.Add(-24 * time.Hour).Unix()
		prevEndTs = startTs - 1
		for cursor := startHour; !cursor.After(endHour); cursor = cursor.Add(time.Hour) {
			label := cursor.Format("2006-01-02 15:00")
			trendOrder = append(trendOrder, label)
			trendMap[label] = &SiteOverviewTrendPoint{
				Ts:    cursor.Unix(),
				Label: label,
			}
		}
	} else {
		startDay := todayStart.AddDate(0, 0, -(rangeDays - 1))
		startTs = startDay.Unix()
		prevStartTs = startDay.AddDate(0, 0, -rangeDays).Unix()
		prevEndTs = startTs - 1
		for cursor := startDay; !cursor.After(todayStart); cursor = cursor.AddDate(0, 0, 1) {
			label := cursor.Format("2006-01-02")
			trendOrder = append(trendOrder, label)
			trendMap[label] = &SiteOverviewTrendPoint{
				Ts:    cursor.Unix(),
				Label: label,
			}
		}
	}

	startBucket := startTs - (startTs % 3600)
	prevStartBucket := prevStartTs - (prevStartTs % 3600)
	prevEndBucket := startBucket - 1
	if prevEndBucket < prevStartBucket {
		prevEndBucket = prevEndTs
	}

	// 1. Quota & usage trend in current range.
	var overviewChannelRows []Channel
	if err := DB.Model(&Channel{}).Select("id", "group", "setting", "type", "base_url", "model_mapping").Find(&overviewChannelRows).Error; err != nil {
		return nil, err
	}
	groupRatios, defaultGroupRatio := loadProfitGroupRatios()

	// Probe logs are operational, not the executing administrator's personal spend.
	probes, err := loadProbeReport(min(prevStartBucket, todayStart.AddDate(0, 0, -29).Unix()), endTs, "")
	if err != nil {
		return nil, err
	}
	quotaTrendRows, err := probes.billedRows(applyQuotaAdminFilter(DB.Model(&QuotaData{})), startBucket, endTs)
	if err != nil {
		return nil, err
	}
	pricing := ProfitPricingReference{GroupRatios: groupRatios, DefaultGroupRatio: defaultGroupRatio}
	book, err := loadProfitPriceBook(costCfg, overviewChannelRows, pricing, currency.USDToCurrencyRate)
	if err != nil {
		return nil, err
	}
	var coverage ProfitCoverage
	quantities, err := profitQuantities(book, quotaTrendRows, startBucket, endTs)
	if err != nil {
		return nil, err
	}

	var usage SiteOverviewUsageSummary
	for _, entry := range probes.usage {
		if entry.CreatedAt < startTs {
			continue
		}
		usage.ProbeRequests += entry.Count
		usage.ProbeQuota += entry.Quota
		if point := trendMap[siteOverviewBucketLabel(entry.CreatedAt, bucketUnit, loc)]; point != nil {
			point.ProbeQuota += entry.Quota
		}
	}
	_, usage.ProbeLocal = quotaToUSDAndLocal(usage.ProbeQuota, currency)
	var upstreamVariableCost float64
	bucketUpstreamCost := make(map[string]float64, len(trendOrder))
	channelRequests := make(map[int]int64)
	for _, row := range quotaTrendRows {
		usage.TotalRequests += row.Count
		usage.TotalQuota += row.Quota
		usage.TotalTokens += row.TokenUsed
		usage.CacheReadTokens += row.CacheReadTokens
		usage.CacheCreationTokens += row.CacheCreationTokens
		if row.ChannelID > 0 {
			channelRequests[row.ChannelID] += row.Count
		}

		_, rowLocal := quotaToUSDAndLocal(row.Quota, currency)
		rowVarCost, pending := row.upstreamCost(book, rowLocal, quantities)
		coverage.addPending(pending)
		upstreamVariableCost += rowVarCost

		label := siteOverviewBucketLabel(row.CreatedAt, bucketUnit, loc)
		if point, ok := trendMap[label]; ok {
			point.Requests += row.Count
			point.Quota += row.Quota
			point.Tokens += row.TokenUsed
			point.CacheReadTokens += row.CacheReadTokens
			point.CacheCreationTokens += row.CacheCreationTokens
			bucketUpstreamCost[label] += rowVarCost
			point.addPending(pending)
		}
	}

	// Previous period usage summary for period-over-period delta.
	type quotaSummaryRow struct {
		Requests int64
		Quota    int64
		Tokens   int64
	}
	var prevUsage quotaSummaryRow
	if err := applyQuotaAdminFilter(DB.Model(&QuotaData{})).
		Select("COALESCE(SUM(count), 0) AS requests, COALESCE(SUM(quota), 0) AS quota, COALESCE(SUM(token_used), 0) AS tokens").
		Where("created_at >= ? AND created_at <= ?", prevStartBucket, prevEndBucket).
		Scan(&prevUsage).Error; err != nil {
		return nil, err
	}
	for _, probe := range probes.legacy {
		if probe.CreatedAt >= prevStartBucket && probe.CreatedAt <= prevEndBucket && !isExcludedAdmin(probe.UserID) {
			prevUsage.Requests -= probe.Count
			prevUsage.Quota -= probe.Quota
			prevUsage.Tokens -= probe.TokenUsed
		}
	}
	usage.PrevRequests = prevUsage.Requests
	usage.PrevQuota = prevUsage.Quota
	usage.PrevTokens = prevUsage.Tokens
	usage.RequestsChangePct = siteOverviewPctChange(float64(usage.TotalRequests), float64(usage.PrevRequests))
	usage.QuotaChangePct = siteOverviewPctChange(float64(usage.TotalQuota), float64(usage.PrevQuota))
	usage.TokensChangePct = siteOverviewPctChange(float64(usage.TotalTokens), float64(usage.PrevTokens))

	billedUSD, billedLocal := quotaToUSDAndLocal(usage.TotalQuota, currency)
	usage.BilledUSD = roundMoney(billedUSD)
	usage.BilledLocal = roundMoney(billedLocal)
	if usage.TotalTokens > 0 {
		usage.CacheHitRate = roundPercent(float64(usage.CacheReadTokens) / float64(usage.TotalTokens) * 100)
	}
	minutes := math.Max(1, float64(endTs-startTs)/60.0)
	usage.AvgRPM = roundPercent(float64(usage.TotalRequests) / minutes)
	usage.AvgTPM = roundPercent(float64(usage.TotalTokens) / minutes)

	// 2. Active users per bucket and overall / DAU / WAU / MAU.
	var usersSummary SiteOverviewUsersSummary
	rangeActiveSet := make(map[int]struct{})
	bucketActiveSets := make(map[string]map[int]struct{}, len(trendOrder))
	for _, row := range quotaTrendRows {
		if row.UserID <= 0 {
			continue
		}
		rangeActiveSet[row.UserID] = struct{}{}
		label := siteOverviewBucketLabel(row.CreatedAt, bucketUnit, loc)
		if _, exists := trendMap[label]; exists {
			set := bucketActiveSets[label]
			if set == nil {
				set = make(map[int]struct{})
				bucketActiveSets[label] = set
			}
			set[row.UserID] = struct{}{}
		}
	}
	usersSummary.ActiveUsers = int64(len(rangeActiveSet))
	for label, set := range bucketActiveSets {
		if point, ok := trendMap[label]; ok {
			point.ActiveUsers = int64(len(set))
		}
	}

	countActive := func(start, end int64) (int64, error) {
		query := applyQuotaAdminFilter(DB.Model(&QuotaData{})).Where("created_at >= ? AND created_at <= ?", start, end)
		var count int64
		if len(probes.legacy) == 0 {
			err := query.Distinct("user_id").Count(&count).Error
			return count, err
		}
		type activity struct {
			UserID   int
			Requests int64
		}
		var users []activity
		if err := query.Select("user_id, SUM(count) AS requests").Group("user_id").Scan(&users).Error; err != nil {
			return 0, err
		}
		tests := make(map[int]int64)
		for _, probe := range probes.legacy {
			if probe.CreatedAt >= start && probe.CreatedAt <= end {
				tests[probe.UserID] += probe.Count
			}
		}
		for _, user := range users {
			if user.Requests > tests[user.UserID] {
				count++
			}
		}
		return count, nil
	}
	prevActiveUsers, err := countActive(prevStartBucket, prevEndBucket)
	if err != nil {
		return nil, err
	}
	usersSummary.PrevActiveUsers = prevActiveUsers
	usersSummary.ActiveUsersChangePct = siteOverviewPctChange(float64(usersSummary.ActiveUsers), float64(usersSummary.PrevActiveUsers))

	countActiveSince := func(sinceTs int64) (int64, error) {
		return countActive(sinceTs-sinceTs%3600, endTs)
	}
	dau, err := countActiveSince(todayStart.Unix())
	if err != nil {
		return nil, err
	}
	wau, err := countActiveSince(todayStart.AddDate(0, 0, -6).Unix())
	if err != nil {
		return nil, err
	}
	mau, err := countActiveSince(todayStart.AddDate(0, 0, -29).Unix())
	if err != nil {
		return nil, err
	}
	usersSummary.DAU = dau
	usersSummary.WAU = wau
	usersSummary.MAU = mau

	// 3. User counts, growth, deletions, login activity, and balance stock.
	type userStatusRow struct {
		Status     int
		Cnt        int64
		TotalQuota int64
	}
	var userStatusRows []userStatusRow
	if err := applyUserRoleFilter(DB.Model(&User{})).
		Select("status, COUNT(*) AS cnt, COALESCE(SUM(quota), 0) AS total_quota").
		Group("status").
		Scan(&userStatusRows).Error; err != nil {
		return nil, err
	}
	for _, row := range userStatusRows {
		usersSummary.TotalUsers += row.Cnt
		usersSummary.TotalRemainingQuota += row.TotalQuota
		switch row.Status {
		case common.UserStatusEnabled:
			usersSummary.EnabledUsers += row.Cnt
		case common.UserStatusDisabled:
			usersSummary.DisabledUsers += row.Cnt
		}
	}
	remUSD, remLocal := quotaToUSDAndLocal(usersSummary.TotalRemainingQuota, currency)
	usersSummary.TotalRemainingUSD = roundMoney(remUSD)
	usersSummary.TotalRemainingLocal = roundMoney(remLocal)

	var newUserTimestamps []int64
	if err := applyUserRoleFilter(DB.Unscoped().Model(&User{})).
		Where("created_at >= ? AND created_at <= ?", startTs, endTs).
		Pluck("created_at", &newUserTimestamps).Error; err != nil {
		return nil, err
	}
	usersSummary.NewUsers = int64(len(newUserTimestamps))
	for _, createdAt := range newUserTimestamps {
		label := siteOverviewBucketLabel(createdAt, bucketUnit, loc)
		if point, ok := trendMap[label]; ok {
			point.NewUsers++
		}
	}

	var baselineUsers int64
	if err := applyUserRoleFilter(DB.Model(&User{})).
		Where("created_at < ?", startTs).
		Count(&baselineUsers).Error; err != nil {
		return nil, err
	}

	var prevNewUsers int64
	if err := applyUserRoleFilter(DB.Unscoped().Model(&User{})).
		Where("created_at >= ? AND created_at <= ?", prevStartTs, prevEndTs).
		Count(&prevNewUsers).Error; err != nil {
		return nil, err
	}
	usersSummary.PrevNewUsers = prevNewUsers
	usersSummary.NewUsersChangePct = siteOverviewPctChange(float64(usersSummary.NewUsers), float64(usersSummary.PrevNewUsers))

	var todayNewUsers int64
	if err := applyUserRoleFilter(DB.Unscoped().Model(&User{})).
		Where("created_at >= ? AND created_at <= ?", todayStart.Unix(), endTs).
		Count(&todayNewUsers).Error; err != nil {
		return nil, err
	}
	usersSummary.TodayNewUsers = todayNewUsers

	type deletedUserRow struct {
		CreatedAt int64
		DeletedAt gorm.DeletedAt
	}
	var deletedRows []deletedUserRow
	// Pad SQL bounds by 24h so SQLite text timestamps with mixed offsets never drop boundary rows, then filter exact Unix seconds in Go.
	if err := applyUserRoleFilter(DB.Unscoped().Model(&User{})).
		Select("created_at, deleted_at").
		Where("deleted_at IS NOT NULL AND deleted_at >= ? AND deleted_at <= ?", time.Unix(startTs-86400, 0), time.Unix(endTs+86400, 0)).
		Scan(&deletedRows).Error; err != nil {
		return nil, err
	}
	var deletedUsers int64
	for _, row := range deletedRows {
		if !row.DeletedAt.Valid {
			continue
		}
		delTs := row.DeletedAt.Time.Unix()
		if delTs < startTs || delTs > endTs {
			continue
		}
		deletedUsers++
		if row.CreatedAt < startTs {
			baselineUsers++
		}
		label := siteOverviewBucketLabel(delTs, bucketUnit, loc)
		if point, ok := trendMap[label]; ok {
			point.DeletedUsers++
		}
	}
	usersSummary.DeletedUsers = deletedUsers
	usersSummary.NetUserChange = usersSummary.NewUsers - usersSummary.DeletedUsers

	runningUsers := baselineUsers
	for _, label := range trendOrder {
		point := trendMap[label]
		runningUsers += point.NewUsers - point.DeletedUsers
		if runningUsers < 0 {
			runningUsers = 0
		}
		point.CumulativeUsers = runningUsers
	}

	var loginActiveUsers int64
	if err := applyUserRoleFilter(DB.Model(&User{})).
		Where("last_login_at >= ? AND last_login_at <= ?", startTs, endTs).
		Count(&loginActiveUsers).Error; err != nil {
		return nil, err
	}
	usersSummary.LoginActiveUsers = loginActiveUsers

	if usersSummary.TotalUsers > 0 {
		usersSummary.ActiveRate = roundPercent(float64(usersSummary.ActiveUsers) / float64(usersSummary.TotalUsers) * 100)
	}

	// Paying users, cash revenue, payment fees, and profit summary (reusing profit analytics rules).
	finance := SiteOverviewFinanceSummary{
		ProfitCoverage:   coverage,
		DefaultCostRatio: costCfg.DefaultCostRatio,
	}
	payingSet := make(map[int]struct{})
	bucketPaymentFee := make(map[string]float64, len(trendOrder))
	hasSubOrdersTable := DB.Migrator().HasTable(&SubscriptionOrder{})
	hasTopUpTable := DB.Migrator().HasTable(&TopUp{})

	var subOrders []SubscriptionOrder
	if hasSubOrdersTable {
		if err := DB.Where(
			"status = ? AND ((complete_time > 0 AND complete_time >= ? AND complete_time <= ?) OR (complete_time = 0 AND create_time >= ? AND create_time <= ?))",
			common.TopUpStatusSuccess, prevStartTs, endTs, prevStartTs, endTs,
		).Find(&subOrders).Error; err != nil {
			return nil, err
		}
	}

	var topUps []TopUp
	if hasTopUpTable {
		if err := DB.Where(
			"status = ? AND ((complete_time > 0 AND complete_time >= ? AND complete_time <= ?) OR (complete_time = 0 AND create_time >= ? AND create_time <= ?))",
			common.TopUpStatusSuccess, prevStartTs, endTs, prevStartTs, endTs,
		).Find(&topUps).Error; err != nil {
			return nil, err
		}
	}

	subTradeNos := make(map[string]struct{}, len(subOrders))
	for _, order := range subOrders {
		if order.TradeNo != "" {
			subTradeNos[order.TradeNo] = struct{}{}
		}
	}
	if hasSubOrdersTable && len(topUps) > 0 {
		candidateTradeNos := make([]string, 0, len(topUps))
		for _, topUp := range topUps {
			if topUp.TradeNo != "" {
				if _, known := subTradeNos[topUp.TradeNo]; !known {
					candidateTradeNos = append(candidateTradeNos, topUp.TradeNo)
				}
			}
		}
		if len(candidateTradeNos) > 0 {
			var mirroredTradeNos []string
			if err := DB.Model(&SubscriptionOrder{}).
				Where("trade_no IN ?", candidateTradeNos).
				Pluck("trade_no", &mirroredTradeNos).Error; err != nil {
				return nil, err
			}
			for _, tradeNo := range mirroredTradeNos {
				subTradeNos[tradeNo] = struct{}{}
			}
		}
	}

	for _, topUp := range topUps {
		if _, isSubMirror := subTradeNos[topUp.TradeNo]; isSubMirror {
			continue
		}
		if isExcludedAdmin(topUp.UserId) {
			continue
		}
		ts := topUp.CompleteTime
		if ts <= 0 {
			ts = topUp.CreateTime
		}
		if ts >= startTs && ts <= endTs {
			fee := topUp.Money * costCfg.EffectivePaymentFeeRate(topUp.PaymentMethod)
			finance.WalletTopUpMoney += topUp.Money
			finance.WalletTopUpOrders++
			finance.PaymentFeeCost += fee
			if topUp.UserId > 0 {
				payingSet[topUp.UserId] = struct{}{}
			}
			label := siteOverviewBucketLabel(ts, bucketUnit, loc)
			if point, ok := trendMap[label]; ok {
				point.CashRevenue += topUp.Money
				point.PaidOrders++
				bucketPaymentFee[label] += fee
			}
		} else if ts >= prevStartTs && ts <= prevEndTs {
			finance.PrevCashRevenue += topUp.Money
		}
	}

	for _, order := range subOrders {
		if isExcludedAdmin(order.UserId) {
			continue
		}
		ts := order.CompleteTime
		if ts <= 0 {
			ts = order.CreateTime
		}
		isBalance := strings.EqualFold(strings.TrimSpace(order.PaymentMethod), PaymentMethodBalance)
		if ts >= startTs && ts <= endTs {
			if isBalance {
				finance.SubscriptionBalanceMoney += order.Money
				finance.SubscriptionBalanceOrders++
				continue
			}
			fee := order.Money * costCfg.EffectivePaymentFeeRate(order.PaymentMethod)
			finance.SubscriptionDirectMoney += order.Money
			finance.SubscriptionDirectOrders++
			finance.PaymentFeeCost += fee
			if order.UserId > 0 {
				payingSet[order.UserId] = struct{}{}
			}
			label := siteOverviewBucketLabel(ts, bucketUnit, loc)
			if point, ok := trendMap[label]; ok {
				point.CashRevenue += order.Money
				point.PaidOrders++
				bucketPaymentFee[label] += fee
			}
		} else if !isBalance && ts >= prevStartTs && ts <= prevEndTs {
			finance.PrevCashRevenue += order.Money
		}
	}
	usersSummary.PayingUsers = int64(len(payingSet))

	amortizeFactor := float64(rangeDays) / 30.0
	for _, cfg := range costCfg.ChannelCosts {
		if cfg.MonthlyFixedCost > 0 {
			finance.ChannelFixedCost += cfg.MonthlyFixedCost * amortizeFactor
		}
	}
	for _, item := range costCfg.ExtraFixedCosts {
		if item.Enabled && item.MonthlyCost > 0 {
			finance.PlatformFixedCost += item.MonthlyCost * amortizeFactor
		}
	}
	totalFixedCost := finance.ChannelFixedCost + finance.PlatformFixedCost
	bucketFixedCost := totalFixedCost / float64(max(1, len(trendOrder)))

	finance.CashRevenue = finance.WalletTopUpMoney + finance.SubscriptionDirectMoney
	finance.TotalPaidOrders = finance.WalletTopUpOrders + finance.SubscriptionDirectOrders
	finance.NetCashInflow = finance.CashRevenue - finance.PaymentFeeCost
	finance.UpstreamVariableCost = upstreamVariableCost
	finance.TotalEstimatedCost = upstreamVariableCost + totalFixedCost + finance.PaymentFeeCost
	finance.CashNetProfit = finance.CashRevenue - finance.TotalEstimatedCost
	if finance.CashRevenue > 0 {
		finance.CashNetMargin = roundPercent((finance.CashNetProfit / finance.CashRevenue) * 100)
	}
	covered := billedLocal - coverage.PendingBilled
	finance.BilledGrossProfit = covered - upstreamVariableCost
	if covered > 0 {
		finance.BilledGrossMargin = roundPercent((finance.BilledGrossProfit / covered) * 100)
	}
	finance.BilledNetProfit = covered - upstreamVariableCost - totalFixedCost
	if covered > 0 {
		finance.BilledNetMargin = roundPercent((finance.BilledNetProfit / covered) * 100)
	}
	finance.CashRevenueChangePct = siteOverviewPctChange(finance.CashRevenue, finance.PrevCashRevenue)

	finance.CashRevenue = roundMoney(finance.CashRevenue)
	finance.PrevCashRevenue = roundMoney(finance.PrevCashRevenue)
	finance.WalletTopUpMoney = roundMoney(finance.WalletTopUpMoney)
	finance.SubscriptionDirectMoney = roundMoney(finance.SubscriptionDirectMoney)
	finance.SubscriptionBalanceMoney = roundMoney(finance.SubscriptionBalanceMoney)
	finance.PaymentFeeCost = roundMoney(finance.PaymentFeeCost)
	finance.NetCashInflow = roundMoney(finance.NetCashInflow)
	finance.UpstreamVariableCost = roundMoney(finance.UpstreamVariableCost)
	finance.ChannelFixedCost = roundMoney(finance.ChannelFixedCost)
	finance.PlatformFixedCost = roundMoney(finance.PlatformFixedCost)
	finance.TotalEstimatedCost = roundMoney(finance.TotalEstimatedCost)
	finance.CashNetProfit = roundMoney(finance.CashNetProfit)
	finance.BilledGrossProfit = roundMoney(finance.BilledGrossProfit)
	finance.BilledNetProfit = roundMoney(finance.BilledNetProfit)

	// 4. Top models breakdown.
	type modelBreakdownRow struct {
		ModelName string
		Requests  int64
		Quota     int64
		Tokens    int64
	}
	modelRows := make(map[string]modelBreakdownRow)
	for _, row := range quotaTrendRows {
		item := modelRows[row.ModelName]
		item.ModelName = row.ModelName
		item.Requests += row.Count
		item.Quota += row.Quota
		item.Tokens += row.TokenUsed
		modelRows[row.ModelName] = item
	}
	topModels := make([]SiteOverviewModelItem, 0, len(modelRows))
	allowedPerfModels := make(map[string]struct{}, len(modelRows))
	for _, row := range modelRows {
		name := strings.TrimSpace(row.ModelName)
		if name == "" {
			continue
		}
		allowedPerfModels[name] = struct{}{}
		mUSD, mLocal := quotaToUSDAndLocal(row.Quota, currency)
		share := 0.0
		if usage.TotalQuota > 0 {
			share = roundPercent(float64(row.Quota) / float64(usage.TotalQuota) * 100)
		} else if usage.TotalRequests > 0 {
			share = roundPercent(float64(row.Requests) / float64(usage.TotalRequests) * 100)
		}
		topModels = append(topModels, SiteOverviewModelItem{
			ModelName:   name,
			Requests:    row.Requests,
			Quota:       row.Quota,
			BilledUSD:   roundMoney(mUSD),
			BilledLocal: roundMoney(mLocal),
			Tokens:      row.Tokens,
			SharePct:    share,
		})
	}
	slices.SortFunc(topModels, func(left, right SiteOverviewModelItem) int {
		if res := cmp.Compare(right.Quota, left.Quota); res != 0 {
			return res
		}
		if res := cmp.Compare(right.Requests, left.Requests); res != 0 {
			return res
		}
		return cmp.Compare(left.ModelName, right.ModelName)
	})
	if len(topModels) > 12 {
		topModels = topModels[:12]
	}

	// 5. Group breakdown.
	type groupBreakdownRow struct {
		GroupName   string `gorm:"column:group_name"`
		Requests    int64
		Quota       int64
		Tokens      int64
		ActiveUsers int64
	}
	groupRows := make(map[string]groupBreakdownRow)
	groupUsers := make(map[string]map[int]struct{})
	for _, row := range quotaTrendRows {
		name := cmp.Or(strings.TrimSpace(row.UseGroup), "default")
		item := groupRows[name]
		item.GroupName = name
		item.Requests += row.Count
		item.Quota += row.Quota
		item.Tokens += row.TokenUsed
		if groupUsers[name] == nil {
			groupUsers[name] = make(map[int]struct{})
		}
		groupUsers[name][row.UserID] = struct{}{}
		item.ActiveUsers = int64(len(groupUsers[name]))
		groupRows[name] = item
	}
	groups := make([]SiteOverviewGroupItem, 0, len(groupRows))
	for _, row := range groupRows {
		name := strings.TrimSpace(row.GroupName)
		if name == "" {
			name = "default"
		}
		gUSD, gLocal := quotaToUSDAndLocal(row.Quota, currency)
		groups = append(groups, SiteOverviewGroupItem{
			Group:       name,
			Requests:    row.Requests,
			Quota:       row.Quota,
			BilledUSD:   roundMoney(gUSD),
			BilledLocal: roundMoney(gLocal),
			Tokens:      row.Tokens,
			ActiveUsers: row.ActiveUsers,
		})
	}
	slices.SortFunc(groups, func(left, right SiteOverviewGroupItem) int {
		if res := cmp.Compare(right.Quota, left.Quota); res != 0 {
			return res
		}
		if res := cmp.Compare(right.Requests, left.Requests); res != 0 {
			return res
		}
		return cmp.Compare(left.Group, right.Group)
	})

	// 6. Top active/consuming users.
	type topUserRow struct {
		UserID   int
		Username string
		Requests int64
		Quota    int64
		Tokens   int64
	}
	userRows := make(map[int]topUserRow)
	for _, row := range quotaTrendRows {
		item := userRows[row.UserID]
		item.UserID = row.UserID
		item.Username = max(item.Username, row.Username)
		item.Requests += row.Count
		item.Quota += row.Quota
		item.Tokens += row.TokenUsed
		userRows[row.UserID] = item
	}
	topUserRows := slices.SortedFunc(maps.Values(userRows), func(a, b topUserRow) int {
		return cmp.Or(cmp.Compare(b.Quota, a.Quota), cmp.Compare(b.Requests, a.Requests), cmp.Compare(a.UserID, b.UserID))
	})
	topUserRows = topUserRows[:min(10, len(topUserRows))]
	topUsers := make([]SiteOverviewUserItem, 0, len(topUserRows))
	if len(topUserRows) > 0 {
		userIDs := make([]int, 0, len(topUserRows))
		for _, row := range topUserRows {
			if row.UserID > 0 {
				userIDs = append(userIDs, row.UserID)
			}
		}
		type userInfoRow struct {
			Id          int
			Username    string
			DisplayName string
			GroupName   string `gorm:"column:group_name"`
			Status      int
			Quota       int64
			LastLoginAt int64
			CreatedAt   int64
		}
		userLookup := make(map[int]userInfoRow, len(userIDs))
		if len(userIDs) > 0 {
			groupCol := perfMetricGroupCol()
			var userInfos []userInfoRow
			if err := DB.Unscoped().Model(&User{}).
				Select("id, username, display_name, "+groupCol+" AS group_name, status, quota, last_login_at, created_at").
				Where("id IN ?", userIDs).
				Scan(&userInfos).Error; err == nil {
				for _, info := range userInfos {
					userLookup[info.Id] = info
				}
			}
		}
		for _, row := range topUserRows {
			uUSD, uLocal := quotaToUSDAndLocal(row.Quota, currency)
			item := SiteOverviewUserItem{
				UserId:      row.UserID,
				Username:    row.Username,
				Requests:    row.Requests,
				Quota:       row.Quota,
				BilledUSD:   roundMoney(uUSD),
				BilledLocal: roundMoney(uLocal),
				Tokens:      row.Tokens,
			}
			if info, ok := userLookup[row.UserID]; ok {
				if info.Username != "" {
					item.Username = info.Username
				}
				item.DisplayName = info.DisplayName
				item.Group = info.GroupName
				item.Status = info.Status
				item.RemainingQuota = info.Quota
				_, remLoc := quotaToUSDAndLocal(info.Quota, currency)
				item.RemainingLocal = roundMoney(remLoc)
				item.LastLoginAt = info.LastLoginAt
				item.CreatedAt = info.CreatedAt
			}
			topUsers = append(topUsers, item)
		}
	}

	// 7. Log storage & period error telemetry (separate LOG_DB compatible).
	type channelErrorAgg struct {
		ChannelId   int
		ErrorCount  int64
		LastErrorAt int64
	}
	channelErrorMap := make(map[int]channelErrorAgg)
	var periodErrorLogs int64
	var dbLogStatsReady bool
	var dbLogTotalCount int64
	var dbLogOlder30dCount int64
	if LOG_DB != nil && (common.UsingLogDatabase(common.DatabaseTypeClickHouse) || LOG_DB.Migrator().HasTable(&Log{})) {
		var errRows []channelErrorAgg
		if err := applyLogAdminFilter(LOG_DB.Model(&Log{})).
			Select("channel_id, COUNT(*) AS error_count, MAX(created_at) AS last_error_at").
			Where("type = ? AND created_at >= ? AND created_at <= ?", LogTypeError, startTs, endTs).
			Group("channel_id").
			Scan(&errRows).Error; err == nil {
			for _, row := range errRows {
				periodErrorLogs += row.ErrorCount
				if row.ChannelId > 0 {
					channelErrorMap[row.ChannelId] = row
				}
			}
		}
		if excludeAdmins {
			var errModels []string
			if err := applyLogAdminFilter(LOG_DB.Model(&Log{})).
				Distinct("model_name").
				Where("type = ? AND created_at >= ? AND created_at <= ? AND model_name <> ?", LogTypeError, startTs, endTs, "").
				Pluck("model_name", &errModels).Error; err == nil {
				for _, modelName := range errModels {
					if trimmed := strings.TrimSpace(modelName); trimmed != "" {
						allowedPerfModels[trimmed] = struct{}{}
					}
				}
			}
		}
		var totalCnt int64
		if err := LOG_DB.Model(&Log{}).Count(&totalCnt).Error; err == nil {
			var oldCnt int64
			olderCutoff := now.AddDate(0, 0, -30).Unix()
			if oldErr := LOG_DB.Model(&Log{}).Where("created_at < ?", olderCutoff).Count(&oldCnt).Error; oldErr == nil {
				dbLogStatsReady = true
				dbLogTotalCount = totalCnt
				dbLogOlder30dCount = oldCnt
			}
		}
	}

	// 8. Channels health snapshot (status, live runtime routing telemetry, and period upstream errors).
	channelsSummary := SiteOverviewChannelsSummary{
		PeriodErrorLogs:  periodErrorLogs,
		DisabledChannels: make([]SiteOverviewChannelAlert, 0),
		UnstableChannels: make([]SiteOverviewChannelIssue, 0),
	}
	if DB.Migrator().HasTable(&Channel{}) {
		type channelOverviewRow struct {
			Id           int
			Name         string
			Type         int
			GroupName    string `gorm:"column:group_name"`
			Status       int
			ResponseTime int
			TestTime     int64
			Priority     *int64
		}
		var allChannels []channelOverviewRow
		groupCol := perfMetricGroupCol()
		if err := DB.Model(&Channel{}).
			Select("id, name, type, " + groupCol + " AS group_name, status, response_time, test_time, priority").
			Scan(&allChannels).Error; err != nil {
			return nil, err
		}

		channelIDs := make([]int, 0, len(allChannels))
		for _, row := range allChannels {
			channelIDs = append(channelIDs, row.Id)
			channelsSummary.Total++
			switch row.Status {
			case common.ChannelStatusEnabled:
				channelsSummary.Enabled++
			case common.ChannelStatusManuallyDisabled:
				channelsSummary.ManuallyDisabled++
			case common.ChannelStatusAutoDisabled:
				channelsSummary.AutoDisabled++
			default:
				channelsSummary.Unknown++
			}
		}
		runtimeSnapshots := channelrouting.GetSnapshots(channelIDs)

		disabledRows := make([]SiteOverviewChannelAlert, 0)
		unstableRows := make([]SiteOverviewChannelIssue, 0)
		for _, row := range allChannels {
			snap, hasSnap := runtimeSnapshots[row.Id]
			errAgg := channelErrorMap[row.Id]
			reqCount := channelRequests[row.Id]

			var errRatePct float64
			totalAttempts := reqCount + errAgg.ErrorCount
			if totalAttempts > 0 && errAgg.ErrorCount > 0 {
				errRatePct = roundPercent(float64(errAgg.ErrorCount) / float64(totalAttempts) * 100)
			} else if hasSnap && snap.SampleCount > 0 && snap.ErrorRate > 0 {
				errRatePct = roundPercent(snap.ErrorRate * 100)
			}

			avgLatencyMs := int64(row.ResponseTime)
			if hasSnap {
				if snap.EwmaLatencyMs > 0 {
					avgLatencyMs = snap.EwmaLatencyMs
				} else if snap.EwmaTtftMs > 0 {
					avgLatencyMs = snap.EwmaTtftMs
				}
			}

			if row.Status == common.ChannelStatusAutoDisabled || row.Status == common.ChannelStatusManuallyDisabled {
				var priority int64
				if row.Priority != nil {
					priority = *row.Priority
				}
				disabledRows = append(disabledRows, SiteOverviewChannelAlert{
					Id:           row.Id,
					Name:         row.Name,
					Type:         row.Type,
					Group:        row.GroupName,
					Status:       row.Status,
					ResponseTime: row.ResponseTime,
					TestTime:     row.TestTime,
					Priority:     priority,
				})
			}

			issueKind := ""
			switch row.Status {
			case common.ChannelStatusAutoDisabled:
				issueKind = "auto_disabled"
			case common.ChannelStatusEnabled:
				if hasSnap && snap.SoftDemoted {
					issueKind = "soft_demoted"
					channelsSummary.Degraded++
				} else if errAgg.ErrorCount > 0 || (hasSnap && snap.SampleCount > 0 && snap.ErrorRate >= 0.1) {
					issueKind = "high_error"
					channelsSummary.Degraded++
				}
			case common.ChannelStatusManuallyDisabled:
				issueKind = "manual_disabled"
			}
			if issueKind != "" {
				unstableRows = append(unstableRows, SiteOverviewChannelIssue{
					Id:           row.Id,
					Name:         row.Name,
					Type:         row.Type,
					Group:        row.GroupName,
					Status:       row.Status,
					IssueKind:    issueKind,
					ErrorCount:   errAgg.ErrorCount,
					Requests:     reqCount,
					ErrorRatePct: errRatePct,
					AvgLatencyMs: avgLatencyMs,
					SoftDemoted:  hasSnap && snap.SoftDemoted,
					ResponseTime: row.ResponseTime,
					TestTime:     row.TestTime,
					LastErrorAt:  errAgg.LastErrorAt,
				})
			}
		}

		slices.SortFunc(disabledRows, func(left, right SiteOverviewChannelAlert) int {
			if res := cmp.Compare(right.Status, left.Status); res != 0 {
				return res
			}
			return cmp.Compare(right.Id, left.Id)
		})
		if len(disabledRows) > 8 {
			disabledRows = disabledRows[:8]
		}
		channelsSummary.DisabledChannels = disabledRows

		issueRank := func(kind string) int {
			switch kind {
			case "auto_disabled":
				return 0
			case "soft_demoted":
				return 1
			case "high_error":
				return 2
			default:
				return 3
			}
		}
		slices.SortFunc(unstableRows, func(left, right SiteOverviewChannelIssue) int {
			if res := cmp.Compare(issueRank(left.IssueKind), issueRank(right.IssueKind)); res != 0 {
				return res
			}
			if res := cmp.Compare(right.ErrorCount, left.ErrorCount); res != 0 {
				return res
			}
			if res := cmp.Compare(right.ErrorRatePct, left.ErrorRatePct); res != 0 {
				return res
			}
			return cmp.Compare(right.Id, left.Id)
		})
		if len(unstableRows) > 10 {
			unstableRows = unstableRows[:10]
		}
		channelsSummary.UnstableChannels = unstableRows
	}

	// Finalize trend slice with currency conversions.
	trend := make([]SiteOverviewTrendPoint, 0, len(trendOrder))
	for _, label := range trendOrder {
		point := trendMap[label]
		pUSD, pLocal := quotaToUSDAndLocal(point.Quota, currency)
		pUpstream := bucketUpstreamCost[label]
		pFee := bucketPaymentFee[label]
		pTotalCost := pUpstream + bucketFixedCost + pFee
		pCashRevenue := point.CashRevenue
		_, point.ProbeLocal = quotaToUSDAndLocal(point.ProbeQuota, currency)
		point.BilledUSD = roundMoney(pUSD)
		point.BilledLocal = roundMoney(pLocal)
		point.CashRevenue = roundMoney(pCashRevenue)
		point.EstimatedCost = roundMoney(pTotalCost)
		point.CashNetProfit = roundMoney(pCashRevenue - pTotalCost)
		point.BilledGrossProfit = roundMoney(pLocal - point.PendingBilled - pUpstream)
		trend = append(trend, *point)
	}

	return &SiteOverviewBaseReport{
		Meta: SiteOverviewMeta{
			Range:              rangeKey,
			BucketUnit:         bucketUnit,
			StartTime:          startTs,
			EndTime:            endTs,
			PrevStartTime:      prevStartTs,
			PrevEndTime:        prevEndTs,
			GeneratedAt:        nowUnix,
			ExcludeAdminUsers:  excludeAdmins,
			ExcludedAdminCount: len(adminUserIDs),
			Currency:           currency,
		},
		Usage:              usage,
		Finance:            finance,
		Users:              usersSummary,
		Channels:           channelsSummary,
		Trend:              trend,
		TopModels:          topModels,
		Groups:             groups,
		TopUsers:           topUsers,
		Location:           loc,
		AllowedPerfModels:  allowedPerfModels,
		DBLogStatsReady:    dbLogStatsReady,
		DBLogTotalCount:    dbLogTotalCount,
		DBLogOlder30dCount: dbLogOlder30dCount,
	}, nil
}
