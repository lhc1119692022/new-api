package model

import (
	"cmp"
	"errors"
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"gorm.io/gorm"
)

const (
	ProfitCostSourceOverride = "override"
	ProfitCostSourceChannel  = "channel"
	ProfitCostSourcePending  = "pending"
	ProfitCostSourceUpstream = "upstream"
	ProfitCostSourceMixed    = "mixed"
)

type channelUpstreamRatioInfo struct {
	Ratio      *float64
	GroupName  string
	GroupCSV   string
	PluginKeys []string
	Mapping    map[string]string
}

func parseChannelUpstreamRatio(ch *Channel) channelUpstreamRatioInfo {
	info := channelUpstreamRatioInfo{GroupCSV: ch.Group}
	if raw := ch.GetModelMapping(); raw != "" {
		if err := common.UnmarshalJsonStr(raw, &info.Mapping); err != nil {
			info.Mapping = nil
		}
	}
	setting := ch.Setting
	if setting == nil || strings.TrimSpace(*setting) == "" {
		return info
	}
	var parsed dto.ChannelSettings
	if err := common.Unmarshal([]byte(*setting), &parsed); err != nil {
		return info
	}
	if parsed.UpstreamGroupRatio != nil {
		val := *parsed.UpstreamGroupRatio
		if !math.IsNaN(val) && !math.IsInf(val, 0) && val >= 0 && val <= dto.MaxUpstreamGroupRatio {
			copied := roundRatio6(val)
			info.Ratio = &copied
		}
	}
	info.GroupName = strings.TrimSpace(parsed.UpstreamGroupName)
	info.PluginKeys = parsed.TaskPluginBindings()
	return info
}

func loadProfitGroupRatios() (map[string]float64, float64) {
	groupRatios := ratio_setting.GetGroupRatioCopy()
	defaultGroupRatio := groupRatios[ratio_setting.DefaultGroupName]
	if defaultGroupRatio <= 0 {
		defaultGroupRatio = ratio_setting.GetGroupRatio(ratio_setting.DefaultGroupName)
	}
	if defaultGroupRatio <= 0 {
		defaultGroupRatio = 1
	}
	return groupRatios, defaultGroupRatio
}

func resolveGroupRatioForChannel(
	useGroup string,
	channelGroupCSV string,
	groupRatios map[string]float64,
	defaultGroupRatio float64,
) float64 {
	trimmedUse := strings.TrimSpace(useGroup)
	if trimmedUse != "" {
		if ratio, ok := groupRatios[trimmedUse]; ok && ratio > 0 {
			return ratio
		}
	}
	if channelGroupCSV != "" {
		fallback := 0.0
		for _, rawGroup := range strings.Split(channelGroupCSV, ",") {
			gName := strings.TrimSpace(rawGroup)
			if gName == "" {
				continue
			}
			gRatio, ok := groupRatios[gName]
			if !ok || gRatio <= 0 {
				continue
			}
			if !ratio_setting.IsUserManagementGroup(gName) {
				return gRatio
			}
			if fallback <= 0 {
				fallback = gRatio
			}
		}
		if fallback > 0 {
			return fallback
		}
	}
	return defaultGroupRatio
}

type ProfitAnalyticsOptions struct {
	RecentOrderLimit  int
	ExcludeAdminUsers *bool
	RangeKey          string
	BucketUnit        string
	UserSearch        string
}

type ProfitPricingReference struct {
	DefaultGroupRatio float64            `json:"default_group_ratio"`
	GroupRatios       map[string]float64 `json:"group_ratios"`
}

type ProfitCurrencyMeta struct {
	QuotaPerUnit      float64 `json:"quota_per_unit"`
	DisplayType       string  `json:"display_type"`
	Symbol            string  `json:"symbol"`
	USDExchangeRate   float64 `json:"usd_exchange_rate"`
	USDToCurrencyRate float64 `json:"usd_to_currency_rate"`
	TopUpPrice        float64 `json:"topup_price"`
}

type ProfitSummary struct {
	ProfitCoverage
	UsageIntervalMinutes     int      `json:"usage_interval_minutes"`
	RangeDays                int      `json:"range_days"`
	RangeKey                 string   `json:"range_key,omitempty"`
	BucketUnit               string   `json:"bucket_unit,omitempty"`
	StartTime                int64    `json:"start_time"`
	EndTime                  int64    `json:"end_time"`
	ExcludeAdminUsers        bool     `json:"exclude_admin_users"`
	ExcludedAdminCount       int      `json:"excluded_admin_count"`
	CashRevenue              float64  `json:"cash_revenue"`
	PrevCashRevenue          float64  `json:"prev_cash_revenue"`
	CashRevenueChangePct     *float64 `json:"cash_revenue_change_pct,omitempty"`
	WalletTopUpMoney         float64  `json:"wallet_topup_money"`
	WalletTopUpOrders        int      `json:"wallet_topup_orders"`
	SubscriptionDirectMoney  float64  `json:"subscription_direct_money"`
	SubscriptionDirectOrders int      `json:"subscription_direct_orders"`
	SubscriptionBalanceMoney float64  `json:"subscription_balance_money"`
	SubscriptionBalanceCount int      `json:"subscription_balance_orders"`
	PaymentFeeCost           float64  `json:"payment_fee_cost"`
	NetCashInflow            float64  `json:"net_cash_inflow"`
	BilledQuota              int64    `json:"billed_quota"`
	BilledUSD                float64  `json:"billed_usd"`
	BilledLocal              float64  `json:"billed_local"`
	PrevBilledLocal          float64  `json:"prev_billed_local"`
	BilledLocalChangePct     *float64 `json:"billed_local_change_pct,omitempty"`
	TotalRequests            int64    `json:"total_requests"`
	TotalTokens              int64    `json:"total_tokens"`
	PayingUsers              int      `json:"paying_users"`
	ActiveUsers              int      `json:"active_users"`
	UpstreamVariableCost     float64  `json:"upstream_variable_cost"`
	PrevUpstreamVariableCost float64  `json:"prev_upstream_variable_cost"`
	UpstreamCostChangePct    *float64 `json:"upstream_cost_change_pct,omitempty"`
	ChannelFixedCost         float64  `json:"channel_fixed_cost"`
	PlatformFixedCost        float64  `json:"platform_fixed_cost"`
	TotalEstimatedCost       float64  `json:"total_estimated_cost"`
	PrevTotalEstimatedCost   float64  `json:"prev_total_estimated_cost"`
	CashNetProfit            float64  `json:"cash_net_profit"`
	PrevCashNetProfit        float64  `json:"prev_cash_net_profit"`
	CashNetMargin            float64  `json:"cash_net_margin"`
	BilledGrossProfit        float64  `json:"billed_gross_profit"`
	PrevBilledGrossProfit    float64  `json:"prev_billed_gross_profit"`
	BilledGrossMargin        float64  `json:"billed_gross_margin"`
	BilledNetProfit          float64  `json:"billed_net_profit"`
	BilledNetMargin          float64  `json:"billed_net_margin"`
	CashVsBilledDiff         float64  `json:"cash_vs_billed_diff"`
	CashCoverageRatio        float64  `json:"cash_coverage_ratio"`
}

type ProfitLiabilitySnapshot struct {
	UserRemainingQuota         int64   `json:"user_remaining_quota"`
	UserRemainingUSD           float64 `json:"user_remaining_usd"`
	UserRemainingLocal         float64 `json:"user_remaining_local"`
	SubscriptionRemainingQuota int64   `json:"subscription_remaining_quota"`
	SubscriptionRemainingUSD   float64 `json:"subscription_remaining_usd"`
	SubscriptionRemainingLocal float64 `json:"subscription_remaining_local"`
	RedeemedQuota              int64   `json:"redeemed_quota"`
	RedeemedUSD                float64 `json:"redeemed_usd"`
	RedeemedLocal              float64 `json:"redeemed_local"`
	RedeemedCount              int64   `json:"redeemed_count"`
	CheckinQuota               int64   `json:"checkin_quota"`
	CheckinUSD                 float64 `json:"checkin_usd"`
	CheckinLocal               float64 `json:"checkin_local"`
	CheckinCount               int64   `json:"checkin_count"`
}

type ProfitDailyTrendPoint struct {
	ProfitCoverage
	Date                    string  `json:"date"`
	CashRevenue             float64 `json:"cash_revenue"`
	WalletTopUpMoney        float64 `json:"wallet_topup_money"`
	SubscriptionDirectMoney float64 `json:"subscription_direct_money"`
	PaymentFee              float64 `json:"payment_fee"`
	BilledUSD               float64 `json:"billed_usd"`
	BilledLocal             float64 `json:"billed_local"`
	UpstreamCost            float64 `json:"upstream_cost"`
	FixedCost               float64 `json:"fixed_cost"`
	TotalCost               float64 `json:"total_cost"`
	CashNetProfit           float64 `json:"cash_net_profit"`
	BilledGrossProfit       float64 `json:"billed_gross_profit"`
	BilledNetProfit         float64 `json:"billed_net_profit"`
	Requests                int64   `json:"requests"`
	Tokens                  int64   `json:"tokens"`
	Orders                  int     `json:"orders"`
}

type ProfitChannelBreakdown struct {
	PendingRoutes []ProfitRoute `json:"pending_routes,omitempty"`
	HasExceptions bool          `json:"has_exceptions,omitempty"`
	ProfitCoverage
	CostUnits               int64    `json:"cost_units"`
	CostSeconds             float64  `json:"cost_seconds,omitempty"`
	FallbackUnits           int64    `json:"fallback_units"`
	ChannelId               int      `json:"channel_id"`
	ChannelName             string   `json:"channel_name"`
	ChannelType             int      `json:"channel_type"`
	Group                   string   `json:"group"`
	Tag                     string   `json:"tag"`
	Status                  int      `json:"status"`
	ChannelDeleted          bool     `json:"channel_deleted,omitempty"`
	Balance                 float64  `json:"balance"`
	BalanceLocal            float64  `json:"balance_local"`
	BalanceUpdatedTime      int64    `json:"balance_updated_time"`
	UsedQuotaTotal          int64    `json:"used_quota_total"`
	ActiveUsers             int      `json:"active_users"`
	Requests                int64    `json:"requests"`
	Tokens                  int64    `json:"tokens"`
	BilledQuota             int64    `json:"billed_quota"`
	BilledUSD               float64  `json:"billed_usd"`
	BilledLocal             float64  `json:"billed_local"`
	PrevBilledLocal         float64  `json:"prev_billed_local"`
	CostRatio               float64  `json:"cost_ratio"`
	CustomCostRatio         bool     `json:"custom_cost_ratio"`
	CostSource              string   `json:"cost_source,omitempty"`
	PricingMode             string   `json:"pricing_mode,omitempty"`
	UpstreamValue           *float64 `json:"upstream_value,omitempty"`
	PlatformValue           *float64 `json:"platform_value,omitempty"`
	ChannelUpstreamRatio    *float64 `json:"channel_upstream_ratio,omitempty"`
	ChannelUpstreamGroup    string   `json:"channel_upstream_group,omitempty"`
	SuggestedGroupRatio     float64  `json:"suggested_group_ratio"`
	SuggestedUnitPrice      float64  `json:"suggested_unit_price,omitempty"`
	SuggestedUnitPriceModel string   `json:"suggested_unit_price_model,omitempty"`
	VariableCost            float64  `json:"variable_cost"`
	VariableCostUSD         float64  `json:"variable_cost_usd"`
	PrevVariableCost        float64  `json:"prev_variable_cost"`
	VariableCostDelta       float64  `json:"variable_cost_delta"`
	VariableCostChangePct   *float64 `json:"variable_cost_change_pct,omitempty"`
	CostSharePct            float64  `json:"cost_share_pct"`
	EstimatedRunwayDays     *float64 `json:"estimated_runway_days,omitempty"`
	MonthlyFixedCost        float64  `json:"monthly_fixed_cost"`
	AmortizedFixedCost      float64  `json:"amortized_fixed_cost"`
	GrossProfit             float64  `json:"gross_profit"`
	NetProfit               float64  `json:"net_profit"`
	MarginRate              float64  `json:"margin_rate"`
	Note                    string   `json:"note"`
}

type ProfitChannelFinanceSummary struct {
	TotalChannels          int      `json:"total_channels"`
	ActiveChannels         int      `json:"active_channels"`
	BalanceTrackedChannels int      `json:"balance_tracked_channels"`
	TotalBalanceUSD        float64  `json:"total_balance_usd"`
	TotalBalanceLocal      float64  `json:"total_balance_local"`
	PeriodUpstreamDrainUSD float64  `json:"period_upstream_drain_usd"`
	PeriodUpstreamDrain    float64  `json:"period_upstream_drain"`
	PrevUpstreamDrain      float64  `json:"prev_upstream_drain"`
	UpstreamDrainDelta     float64  `json:"upstream_drain_delta"`
	UpstreamDrainChangePct *float64 `json:"upstream_drain_change_pct,omitempty"`
	LowBalanceChannels     int      `json:"low_balance_channels"`
	LastBalanceUpdatedAt   int64    `json:"last_balance_updated_at"`
}

type ProfitUserChannelItem struct {
	RouteModel    string   `json:"route_model,omitempty"`
	UseGroup      string   `json:"use_group,omitempty"`
	PricingMode   string   `json:"pricing_mode,omitempty"`
	CostSource    string   `json:"cost_source,omitempty"`
	UpstreamValue *float64 `json:"upstream_value,omitempty"`
	PlatformValue *float64 `json:"platform_value,omitempty"`
	ProfitCoverage
	CostUnits     int64   `json:"cost_units"`
	CostSeconds   float64 `json:"cost_seconds,omitempty"`
	FallbackUnits int64   `json:"fallback_units"`
	ChannelId     int     `json:"channel_id"`
	ChannelName   string  `json:"channel_name"`
	Requests      int64   `json:"requests"`
	BilledLocal   float64 `json:"billed_local"`
	EstimatedCost float64 `json:"estimated_cost"`
	GrossProfit   float64 `json:"gross_profit"`
	MarginRate    float64 `json:"margin_rate"`
	CostRatio     float64 `json:"cost_ratio"`
}

type ProfitUserModelItem struct {
	ProfitCoverage
	ModelName     string  `json:"model_name"`
	Requests      int64   `json:"requests"`
	BilledLocal   float64 `json:"billed_local"`
	EstimatedCost float64 `json:"estimated_cost"`
	GrossProfit   float64 `json:"gross_profit"`
	MarginRate    float64 `json:"margin_rate"`
}

type ProfitUserBreakdown struct {
	ProfitCoverage
	UserId                   int                     `json:"user_id"`
	Username                 string                  `json:"username"`
	DisplayName              string                  `json:"display_name"`
	Group                    string                  `json:"group"`
	Status                   int                     `json:"status"`
	UserDeleted              bool                    `json:"user_deleted,omitempty"`
	CashPaid                 float64                 `json:"cash_paid"`
	WalletTopUpMoney         float64                 `json:"wallet_topup_money"`
	SubscriptionDirectMoney  float64                 `json:"subscription_direct_money"`
	SubscriptionBalanceMoney float64                 `json:"subscription_balance_money"`
	PaymentFee               float64                 `json:"payment_fee"`
	NetCashPaid              float64                 `json:"net_cash_paid"`
	PaidOrders               int                     `json:"paid_orders"`
	Requests                 int64                   `json:"requests"`
	Tokens                   int64                   `json:"tokens"`
	BilledQuota              int64                   `json:"billed_quota"`
	BilledUSD                float64                 `json:"billed_usd"`
	BilledLocal              float64                 `json:"billed_local"`
	EstimatedCost            float64                 `json:"estimated_cost"`
	GrossProfit              float64                 `json:"gross_profit"`
	MarginRate               float64                 `json:"margin_rate"`
	CashNetContribution      float64                 `json:"cash_net_contribution"`
	CashVsBilledDiff         float64                 `json:"cash_vs_billed_diff"`
	RemainingWalletLocal     float64                 `json:"remaining_wallet_local"`
	RemainingSubLocal        float64                 `json:"remaining_sub_local"`
	TotalRemainingLocal      float64                 `json:"total_remaining_local"`
	RedeemedLocal            float64                 `json:"redeemed_local"`
	CheckinLocal             float64                 `json:"checkin_local"`
	TopChannels              []ProfitUserChannelItem `json:"top_channels,omitempty"`
	TopModels                []ProfitUserModelItem   `json:"top_models,omitempty"`
}

type ProfitModelBreakdown struct {
	ProfitCoverage
	ModelName     string  `json:"model_name"`
	Requests      int64   `json:"requests"`
	Tokens        int64   `json:"tokens"`
	BilledQuota   int64   `json:"billed_quota"`
	BilledUSD     float64 `json:"billed_usd"`
	BilledLocal   float64 `json:"billed_local"`
	EstimatedCost float64 `json:"estimated_cost"`
	GrossProfit   float64 `json:"gross_profit"`
	MarginRate    float64 `json:"margin_rate"`
}

type ProfitGroupBreakdown struct {
	ProfitCoverage
	Group         string  `json:"group"`
	Requests      int64   `json:"requests"`
	ActiveUsers   int     `json:"active_users"`
	Tokens        int64   `json:"tokens"`
	BilledQuota   int64   `json:"billed_quota"`
	BilledUSD     float64 `json:"billed_usd"`
	BilledLocal   float64 `json:"billed_local"`
	EstimatedCost float64 `json:"estimated_cost"`
	GrossProfit   float64 `json:"gross_profit"`
	MarginRate    float64 `json:"margin_rate"`
}

type ProfitPaymentMethodBreakdown struct {
	PaymentMethod string  `json:"payment_method"`
	OrderCount    int     `json:"order_count"`
	GrossMoney    float64 `json:"gross_money"`
	FeeRate       float64 `json:"fee_rate"`
	EstimatedFee  float64 `json:"estimated_fee"`
	NetMoney      float64 `json:"net_money"`
	IsInternal    bool    `json:"is_internal"`
}

type ProfitRecentOrderItem struct {
	OrderType       string  `json:"order_type"`
	TradeNo         string  `json:"trade_no"`
	UserId          int     `json:"user_id"`
	Username        string  `json:"username"`
	DisplayName     string  `json:"display_name"`
	UserDeleted     bool    `json:"user_deleted"`
	PaymentMethod   string  `json:"payment_method"`
	PaymentProvider string  `json:"payment_provider"`
	Money           float64 `json:"money"`
	Amount          int64   `json:"amount"`
	PlanTitle       string  `json:"plan_title,omitempty"`
	CompletedAt     int64   `json:"completed_at"`
	IsInternal      bool    `json:"is_internal"`
}

type ProfitDeletedUserOrphanSummary struct {
	UserCount            int     `json:"user_count"`
	TopUpOrders          int64   `json:"topup_orders"`
	CompletedTopUpOrders int64   `json:"completed_topup_orders"`
	CompletedTopUpMoney  float64 `json:"completed_topup_money"`
	SubscriptionOrders   int64   `json:"subscription_orders"`
	CompletedSubOrders   int64   `json:"completed_subscription_orders"`
	CompletedSubMoney    float64 `json:"completed_subscription_money"`
	QuotaDataRecords     int64   `json:"quota_data_records"`
	QuotaDataRequests    int64   `json:"quota_data_requests"`
	BilledQuota          int64   `json:"billed_quota"`
	BilledUSD            float64 `json:"billed_usd"`
	BilledLocal          float64 `json:"billed_local"`
	UserSubscriptions    int64   `json:"user_subscriptions"`
	UsedRedemptions      int64   `json:"used_redemptions"`
	Checkins             int64   `json:"checkins"`
	TotalRecords         int64   `json:"total_records"`
}

type ProfitDeletedUserOrphanUserItem struct {
	UserId               int     `json:"user_id"`
	Username             string  `json:"username"`
	DisplayName          string  `json:"display_name"`
	SoftDeleted          bool    `json:"soft_deleted"`
	TopUpOrders          int64   `json:"topup_orders"`
	CompletedTopUpOrders int64   `json:"completed_topup_orders"`
	CompletedTopUpMoney  float64 `json:"completed_topup_money"`
	SubscriptionOrders   int64   `json:"subscription_orders"`
	CompletedSubOrders   int64   `json:"completed_subscription_orders"`
	CompletedSubMoney    float64 `json:"completed_subscription_money"`
	QuotaDataRecords     int64   `json:"quota_data_records"`
	QuotaDataRequests    int64   `json:"quota_data_requests"`
	BilledQuota          int64   `json:"billed_quota"`
	BilledLocal          float64 `json:"billed_local"`
	UserSubscriptions    int64   `json:"user_subscriptions"`
	UsedRedemptions      int64   `json:"used_redemptions"`
	Checkins             int64   `json:"checkins"`
	TotalRecords         int64   `json:"total_records"`
	LatestActivityAt     int64   `json:"latest_activity_at"`
}

type ProfitDeletedUserRecordsPreview struct {
	Currency ProfitCurrencyMeta                `json:"currency"`
	Summary  ProfitDeletedUserOrphanSummary    `json:"summary"`
	Users    []ProfitDeletedUserOrphanUserItem `json:"users"`
}

type ProfitDeletedUserCleanupRequest struct {
	UserId                    int   `json:"user_id"`
	IncludeTopUps             *bool `json:"include_topups"`
	IncludeSubscriptionOrders *bool `json:"include_subscription_orders"`
	IncludeQuotaData          *bool `json:"include_quota_data"`
	IncludeUserSubscriptions  *bool `json:"include_user_subscriptions"`
	IncludeUsedRedemptions    *bool `json:"include_used_redemptions"`
	IncludeCheckins           *bool `json:"include_checkins"`
}

type ProfitDeletedUserCleanupResult struct {
	TargetUserId       int   `json:"target_user_id"`
	TopUpsDeleted      int64 `json:"topups_deleted"`
	SubOrdersDeleted   int64 `json:"subscription_orders_deleted"`
	QuotaDataDeleted   int64 `json:"quota_data_deleted"`
	UserSubsDeleted    int64 `json:"user_subscriptions_deleted"`
	RedemptionsDeleted int64 `json:"used_redemptions_deleted"`
	CheckinsDeleted    int64 `json:"checkins_deleted"`
	TotalDeleted       int64 `json:"total_deleted"`
}

type ProfitAnalyticsReport struct {
	Currency             ProfitCurrencyMeta                       `json:"currency"`
	PricingRef           ProfitPricingReference                   `json:"pricing_ref"`
	CostSettings         operation_setting.ProfitAnalyticsSetting `json:"cost_settings"`
	Summary              ProfitSummary                            `json:"summary"`
	Liability            ProfitLiabilitySnapshot                  `json:"liability"`
	ChannelFinance       ProfitChannelFinanceSummary              `json:"channel_finance"`
	OrphanedDeletedUsers ProfitDeletedUserOrphanSummary           `json:"orphaned_deleted_users"`
	DailyTrend           []ProfitDailyTrendPoint                  `json:"daily_trend"`
	Channels             []ProfitChannelBreakdown                 `json:"channels"`
	Users                []ProfitUserBreakdown                    `json:"users"`
	UserCount            int                                      `json:"user_count"`
	Models               []ProfitModelBreakdown                   `json:"models"`
	Groups               []ProfitGroupBreakdown                   `json:"groups"`
	PaymentMethods       []ProfitPaymentMethodBreakdown           `json:"payment_methods"`
	RecentOrders         []ProfitRecentOrderItem                  `json:"recent_orders"`
}

func roundMoney(value float64) float64 {
	if math.IsNaN(value) || math.IsInf(value, 0) {
		return 0
	}
	return math.Round(value*100) / 100
}

func roundPercent(value float64) float64 {
	if math.IsNaN(value) || math.IsInf(value, 0) {
		return 0
	}
	return math.Round(value*100) / 100
}

func roundRatio6(value float64) float64 {
	if math.IsNaN(value) || math.IsInf(value, 0) {
		return 0
	}
	return math.Round(value*1e6) / 1e6
}

func userProfitMetrics(billed, cost float64) (profit, margin float64) {
	profit = billed - cost
	if billed > 0 {
		margin = roundPercent(profit / billed * 100)
	}
	return roundRatio6(profit), margin
}

func (u *ProfitUserBreakdown) matchesSearch(needle string) bool {
	if needle == "" {
		return true
	}
	id := strconv.Itoa(u.UserId)
	if strings.HasPrefix(needle, "#") {
		return needle == "#"+id
	}
	return strings.Contains(id, needle) || strings.Contains(strings.ToLower(u.Username), needle) ||
		strings.Contains(strings.ToLower(u.DisplayName), needle) || strings.Contains(strings.ToLower(u.Group), needle)
}

func profitPctChange(current float64, previous float64) *float64 {
	if previous <= 0 {
		return nil
	}
	delta := roundPercent((current - previous) / previous * 100)
	return &delta
}

func loadProfitLocation() *time.Location {
	if loc, err := time.LoadLocation("Asia/Shanghai"); err == nil && loc != nil {
		return loc
	}
	return time.FixedZone("CST", 8*3600)
}

func profitCurrencyMeta() ProfitCurrencyMeta {
	quotaPerUnit := common.QuotaPerUnit
	if quotaPerUnit <= 0 {
		quotaPerUnit = 500000
	}
	displayType := operation_setting.GetQuotaDisplayType()
	symbol := operation_setting.GetCurrencySymbol()
	rate := operation_setting.GetUsdToCurrencyRate(operation_setting.USDExchangeRate)
	if rate <= 0 {
		rate = 1
	}
	if symbol == "" {
		symbol = "$"
	}
	return ProfitCurrencyMeta{
		QuotaPerUnit:      quotaPerUnit,
		DisplayType:       displayType,
		Symbol:            symbol,
		USDExchangeRate:   operation_setting.USDExchangeRate,
		USDToCurrencyRate: rate,
		TopUpPrice:        operation_setting.Price,
	}
}

func quotaToUSDAndLocal(quota int64, meta ProfitCurrencyMeta) (float64, float64) {
	usd := float64(quota) / meta.QuotaPerUnit
	return usd, usd * meta.USDToCurrencyRate
}

func GetProfitAnalytics(startTime, endTime int64, opts ProfitAnalyticsOptions) (*ProfitAnalyticsReport, error) {
	if DB == nil {
		return nil, errors.New("database is not initialized")
	}
	if endTime < startTime {
		return nil, common.NewMessage("Invalid time range")
	}
	recentOrderLimit := opts.RecentOrderLimit
	if recentOrderLimit <= 0 || recentOrderLimit > 200 {
		recentOrderLimit = 50
	}

	loc := loadProfitLocation()
	costCfg := operation_setting.GetProfitAnalyticsSettingSnapshot()
	currency := profitCurrencyMeta()
	nowUnix := time.Now().Unix()

	groupRatios, defaultGroupRatio := loadProfitGroupRatios()
	pricingRef := ProfitPricingReference{
		DefaultGroupRatio: roundRatio6(defaultGroupRatio),
		GroupRatios:       groupRatios,
	}

	excludeAdmins := costCfg.ExcludeAdminUsers
	if opts.ExcludeAdminUsers != nil {
		excludeAdmins = *opts.ExcludeAdminUsers
	}
	var adminUserIDs []int
	adminUserIDSet := make(map[int]struct{})
	if excludeAdmins {
		if err := DB.Unscoped().Model(&User{}).
			Where("role >= ?", common.RoleAdminUser).
			Pluck("id", &adminUserIDs).Error; err != nil {
			return nil, err
		}
		for _, uid := range adminUserIDs {
			adminUserIDSet[uid] = struct{}{}
		}
	}
	isExcludedAdmin := func(userID int) bool {
		if !excludeAdmins || userID <= 0 {
			return false
		}
		_, excluded := adminUserIDSet[userID]
		return excluded
	}
	adminUserSubQuery := func() *gorm.DB {
		return DB.Unscoped().Model(&User{}).Select("id").Where("role >= ?", common.RoleAdminUser)
	}

	startDate := time.Unix(startTime, 0).In(loc)
	endDate := time.Unix(endTime, 0).In(loc)
	startDay := time.Date(startDate.Year(), startDate.Month(), startDate.Day(), 0, 0, 0, 0, loc)
	endDay := time.Date(endDate.Year(), endDate.Month(), endDate.Day(), 0, 0, 0, 0, loc)

	bucketUnit := strings.ToLower(strings.TrimSpace(opts.BucketUnit))
	if bucketUnit != "hour" && bucketUnit != "day" {
		if endTime-startTime <= 48*3600 && startDay.Equal(endDay) {
			bucketUnit = "hour"
		} else {
			bucketUnit = "day"
		}
	}

	dailyOrder := make([]string, 0, 32)
	dailyMap := make(map[string]*ProfitDailyTrendPoint)
	var rangeDays int
	if bucketUnit == "hour" {
		startHour := time.Date(startDate.Year(), startDate.Month(), startDate.Day(), startDate.Hour(), 0, 0, 0, loc)
		endHour := time.Date(endDate.Year(), endDate.Month(), endDate.Day(), endDate.Hour(), 0, 0, 0, loc)
		for cursor := startHour; !cursor.After(endHour); cursor = cursor.Add(time.Hour) {
			dateKey := cursor.Format("2006-01-02 15:00")
			dailyOrder = append(dailyOrder, dateKey)
			dailyMap[dateKey] = &ProfitDailyTrendPoint{Date: dateKey}
		}
		rangeDays = max(1, int(math.Ceil(float64(max(int64(3600), endTime-startTime))/86400.0)))
	} else {
		for cursor := startDay; !cursor.After(endDay); cursor = cursor.AddDate(0, 0, 1) {
			dateKey := cursor.Format("2006-01-02")
			dailyOrder = append(dailyOrder, dateKey)
			dailyMap[dateKey] = &ProfitDailyTrendPoint{Date: dateKey}
		}
		rangeDays = max(1, len(dailyOrder))
	}

	rangeKey := strings.TrimSpace(opts.RangeKey)
	if rangeKey == "" {
		if bucketUnit == "hour" && startDay.Equal(endDay) {
			rangeKey = "today"
		} else if bucketUnit == "hour" {
			rangeKey = "24h"
		} else {
			rangeKey = strconv.Itoa(rangeDays) + "d"
		}
	}

	ensureDailyPoint := func(ts int64) *ProfitDailyTrendPoint {
		tm := time.Unix(ts, 0).In(loc)
		dateKey := tm.Format("2006-01-02")
		if bucketUnit == "hour" {
			dateKey = tm.Format("2006-01-02 15:00")
		}
		if point, ok := dailyMap[dateKey]; ok {
			return point
		}
		return nil
	}

	var prevStartTime, prevEndTime int64
	if bucketUnit == "hour" && rangeKey == "today" {
		prevStartTime = startTime - 24*3600
		prevEndTime = endTime - 24*3600
	} else if bucketUnit == "hour" {
		span := max(int64(3600), endTime-startTime+1)
		prevStartTime = startTime - span
		prevEndTime = startTime - 1
	} else {
		prevStartTime = startDay.AddDate(0, 0, -rangeDays).Unix()
		prevEndTime = startDay.Unix() - 1
	}

	// 1. Load completed subscription orders in range.
	var subOrders []SubscriptionOrder
	if err := DB.Where(
		"status = ? AND ((complete_time > 0 AND complete_time >= ? AND complete_time <= ?) OR (complete_time = 0 AND create_time >= ? AND create_time <= ?))",
		common.TopUpStatusSuccess, startTime, endTime, startTime, endTime,
	).Find(&subOrders).Error; err != nil {
		return nil, err
	}

	// 2. Load completed top-up orders in range and deduplicate mirrored subscription rows.
	var topUps []TopUp
	if err := DB.Where(
		"status = ? AND ((complete_time > 0 AND complete_time >= ? AND complete_time <= ?) OR (complete_time = 0 AND create_time >= ? AND create_time <= ?))",
		common.TopUpStatusSuccess, startTime, endTime, startTime, endTime,
	).Find(&topUps).Error; err != nil {
		return nil, err
	}

	subTradeNos := make(map[string]struct{}, len(subOrders))
	for _, order := range subOrders {
		if order.TradeNo != "" {
			subTradeNos[order.TradeNo] = struct{}{}
		}
	}
	if len(topUps) > 0 {
		candidateTradeNos := make([]string, 0, len(topUps))
		for _, topUp := range topUps {
			if topUp.TradeNo != "" {
				if _, alreadyKnown := subTradeNos[topUp.TradeNo]; !alreadyKnown {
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

	// Load plan titles for subscription orders.
	planTitles := make(map[int]string)
	if len(subOrders) > 0 {
		planIdSet := make(map[int]struct{}, len(subOrders))
		planIds := make([]int, 0, len(subOrders))
		for _, order := range subOrders {
			if order.PlanId > 0 {
				if _, seen := planIdSet[order.PlanId]; !seen {
					planIdSet[order.PlanId] = struct{}{}
					planIds = append(planIds, order.PlanId)
				}
			}
		}
		if len(planIds) > 0 {
			var plans []SubscriptionPlan
			if err := DB.Select("id, title").Where("id IN ?", planIds).Find(&plans).Error; err == nil {
				for _, plan := range plans {
					planTitles[plan.Id] = plan.Title
				}
			}
		}
	}

	summary := ProfitSummary{
		UsageIntervalMinutes: common.DataExportInterval,
		RangeDays:            rangeDays,
		RangeKey:             rangeKey,
		BucketUnit:           bucketUnit,
		StartTime:            startTime,
		EndTime:              endTime,
		ExcludeAdminUsers:    excludeAdmins,
		ExcludedAdminCount:   len(adminUserIDs),
	}
	payingUserSet := make(map[int]struct{})
	methodMap := make(map[string]*ProfitPaymentMethodBreakdown)
	userBreakdownMap := make(map[int]*ProfitUserBreakdown)
	ensureUserEntry := func(userID int) *ProfitUserBreakdown {
		if entry, ok := userBreakdownMap[userID]; ok {
			return entry
		}
		entry := &ProfitUserBreakdown{UserId: userID}
		userBreakdownMap[userID] = entry
		return entry
	}
	recordMethod := func(rawMethod string, money float64, isInternal bool) float64 {
		method := strings.ToLower(strings.TrimSpace(rawMethod))
		if method == "" {
			method = "unknown"
		}
		entry, ok := methodMap[method]
		if !ok {
			entry = &ProfitPaymentMethodBreakdown{
				PaymentMethod: method,
				FeeRate:       costCfg.EffectivePaymentFeeRate(method),
				IsInternal:    isInternal,
			}
			methodMap[method] = entry
		}
		fee := 0.0
		if !isInternal {
			fee = money * entry.FeeRate
		}
		entry.OrderCount++
		entry.GrossMoney += money
		entry.EstimatedFee += fee
		entry.NetMoney += money - fee
		return fee
	}

	recentOrders := make([]ProfitRecentOrderItem, 0, len(topUps)+len(subOrders))
	orderUserIdSet := make(map[int]struct{})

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
		fee := recordMethod(topUp.PaymentMethod, topUp.Money, false)
		summary.WalletTopUpMoney += topUp.Money
		summary.WalletTopUpOrders++
		summary.PaymentFeeCost += fee
		if topUp.UserId > 0 {
			payingUserSet[topUp.UserId] = struct{}{}
			orderUserIdSet[topUp.UserId] = struct{}{}
			uEntry := ensureUserEntry(topUp.UserId)
			uEntry.WalletTopUpMoney += topUp.Money
			uEntry.CashPaid += topUp.Money
			uEntry.PaymentFee += fee
			uEntry.NetCashPaid += topUp.Money - fee
			uEntry.PaidOrders++
		}
		if point := ensureDailyPoint(ts); point != nil {
			point.WalletTopUpMoney += topUp.Money
			point.CashRevenue += topUp.Money
			point.PaymentFee += fee
			point.Orders++
		}
		recentOrders = append(recentOrders, ProfitRecentOrderItem{
			OrderType:       "topup",
			TradeNo:         topUp.TradeNo,
			UserId:          topUp.UserId,
			PaymentMethod:   topUp.PaymentMethod,
			PaymentProvider: topUp.PaymentProvider,
			Money:           topUp.Money,
			Amount:          topUp.Amount,
			CompletedAt:     ts,
			IsInternal:      false,
		})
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
		if isBalance {
			recordMethod(PaymentMethodBalance, order.Money, true)
			summary.SubscriptionBalanceMoney += order.Money
			summary.SubscriptionBalanceCount++
			if order.UserId > 0 {
				uEntry := ensureUserEntry(order.UserId)
				uEntry.SubscriptionBalanceMoney += order.Money
			}
		} else {
			fee := recordMethod(order.PaymentMethod, order.Money, false)
			summary.SubscriptionDirectMoney += order.Money
			summary.SubscriptionDirectOrders++
			summary.PaymentFeeCost += fee
			if order.UserId > 0 {
				payingUserSet[order.UserId] = struct{}{}
				uEntry := ensureUserEntry(order.UserId)
				uEntry.SubscriptionDirectMoney += order.Money
				uEntry.CashPaid += order.Money
				uEntry.PaymentFee += fee
				uEntry.NetCashPaid += order.Money - fee
				uEntry.PaidOrders++
			}
			if point := ensureDailyPoint(ts); point != nil {
				point.SubscriptionDirectMoney += order.Money
				point.CashRevenue += order.Money
				point.PaymentFee += fee
				point.Orders++
			}
		}
		if order.UserId > 0 {
			orderUserIdSet[order.UserId] = struct{}{}
		}
		orderType := "subscription"
		if isBalance {
			orderType = "subscription_balance"
		}
		recentOrders = append(recentOrders, ProfitRecentOrderItem{
			OrderType:       orderType,
			TradeNo:         order.TradeNo,
			UserId:          order.UserId,
			PaymentMethod:   order.PaymentMethod,
			PaymentProvider: order.PaymentProvider,
			Money:           order.Money,
			PlanTitle:       planTitles[order.PlanId],
			CompletedAt:     ts,
			IsInternal:      isBalance,
		})
	}

	summary.CashRevenue = summary.WalletTopUpMoney + summary.SubscriptionDirectMoney
	summary.NetCashInflow = summary.CashRevenue - summary.PaymentFeeCost
	summary.PayingUsers = len(payingUserSet)

	// Enrich recent orders with usernames.
	slices.SortFunc(recentOrders, func(a, b ProfitRecentOrderItem) int {
		if res := cmp.Compare(b.CompletedAt, a.CompletedAt); res != 0 {
			return res
		}
		return cmp.Compare(a.TradeNo, b.TradeNo)
	})
	if len(recentOrders) > recentOrderLimit {
		recentOrders = recentOrders[:recentOrderLimit]
	}
	if len(recentOrders) > 0 {
		userIds := make([]int, 0, len(recentOrders))
		seenUsers := make(map[int]struct{}, len(recentOrders))
		for _, item := range recentOrders {
			if item.UserId > 0 {
				if _, seen := seenUsers[item.UserId]; !seen {
					seenUsers[item.UserId] = struct{}{}
					userIds = append(userIds, item.UserId)
				}
			}
		}
		if len(userIds) > 0 {
			var users []User
			if err := DB.Select("id, username, display_name").Where("id IN ?", userIds).Find(&users).Error; err == nil {
				userLookup := make(map[int]User, len(users))
				for _, user := range users {
					userLookup[user.Id] = user
				}
				missingUserIds := make([]int, 0)
				for _, uid := range userIds {
					if _, exists := userLookup[uid]; !exists {
						missingUserIds = append(missingUserIds, uid)
					}
				}
				deletedLookup := make(map[int]User, len(missingUserIds))
				if len(missingUserIds) > 0 {
					var softDeletedUsers []User
					if err := DB.Unscoped().Select("id, username, display_name").Where("id IN ?", missingUserIds).Find(&softDeletedUsers).Error; err == nil {
						for _, user := range softDeletedUsers {
							deletedLookup[user.Id] = user
						}
					}
					hardDeletedIds := make([]int, 0, len(missingUserIds))
					for _, uid := range missingUserIds {
						if _, found := deletedLookup[uid]; !found {
							hardDeletedIds = append(hardDeletedIds, uid)
						}
					}
					if len(hardDeletedIds) > 0 {
						type quotaUserNameRow struct {
							UserID   int
							Username string
						}
						var quotaNames []quotaUserNameRow
						if err := DB.Model(&QuotaData{}).
							Select("user_id, MAX(username) AS username").
							Where("user_id IN ? AND username != ''", hardDeletedIds).
							Group("user_id").
							Scan(&quotaNames).Error; err == nil {
							for _, row := range quotaNames {
								deletedLookup[row.UserID] = User{Id: row.UserID, Username: row.Username}
							}
						}
					}
				}
				for idx := range recentOrders {
					if user, ok := userLookup[recentOrders[idx].UserId]; ok {
						recentOrders[idx].Username = user.Username
						recentOrders[idx].DisplayName = user.DisplayName
					} else if recentOrders[idx].UserId > 0 {
						recentOrders[idx].UserDeleted = true
						if deletedUser, ok := deletedLookup[recentOrders[idx].UserId]; ok {
							recentOrders[idx].Username = deletedUser.Username
							recentOrders[idx].DisplayName = deletedUser.DisplayName
						}
					}
				}
			}
		}
	}

	// 3. Load channel metadata for cost & display mapping.
	var channelRows []Channel
	if err := DB.Model(&Channel{}).
		Select("id", "name", "type", "group", "models", "tag", "status", "balance", "balance_updated_time", "used_quota", "setting", "base_url", "model_mapping").
		Find(&channelRows).Error; err != nil {
		return nil, err
	}
	channelMeta := make(map[int]Channel, len(channelRows))
	book, err := loadProfitPriceBook(costCfg, channelRows, pricingRef, currency.USDToCurrencyRate)
	if err != nil {
		return nil, err
	}
	for _, row := range channelRows {
		channelMeta[row.Id] = row
	}

	// 3b. Previous period cash & channel consumption for period-over-period comparisons.
	var prevSubOrders []SubscriptionOrder
	if err := DB.Where(
		"status = ? AND ((complete_time > 0 AND complete_time >= ? AND complete_time <= ?) OR (complete_time = 0 AND create_time >= ? AND create_time <= ?))",
		common.TopUpStatusSuccess, prevStartTime, prevEndTime, prevStartTime, prevEndTime,
	).Find(&prevSubOrders).Error; err != nil {
		return nil, err
	}
	var prevTopUps []TopUp
	if err := DB.Where(
		"status = ? AND ((complete_time > 0 AND complete_time >= ? AND complete_time <= ?) OR (complete_time = 0 AND create_time >= ? AND create_time <= ?))",
		common.TopUpStatusSuccess, prevStartTime, prevEndTime, prevStartTime, prevEndTime,
	).Find(&prevTopUps).Error; err != nil {
		return nil, err
	}
	prevSubTradeNos := make(map[string]struct{}, len(prevSubOrders))
	for _, order := range prevSubOrders {
		if order.TradeNo != "" {
			prevSubTradeNos[order.TradeNo] = struct{}{}
		}
	}
	if len(prevTopUps) > 0 {
		prevCandidateTradeNos := make([]string, 0, len(prevTopUps))
		for _, topUp := range prevTopUps {
			if topUp.TradeNo != "" {
				if _, alreadyKnown := prevSubTradeNos[topUp.TradeNo]; !alreadyKnown {
					prevCandidateTradeNos = append(prevCandidateTradeNos, topUp.TradeNo)
				}
			}
		}
		if len(prevCandidateTradeNos) > 0 {
			var mirroredPrevTradeNos []string
			if err := DB.Model(&SubscriptionOrder{}).
				Where("trade_no IN ?", prevCandidateTradeNos).
				Pluck("trade_no", &mirroredPrevTradeNos).Error; err != nil {
				return nil, err
			}
			for _, tradeNo := range mirroredPrevTradeNos {
				prevSubTradeNos[tradeNo] = struct{}{}
			}
		}
	}
	var prevCashRevenue, prevPaymentFeeCost float64
	for _, topUp := range prevTopUps {
		if _, isSubMirror := prevSubTradeNos[topUp.TradeNo]; isSubMirror {
			continue
		}
		if isExcludedAdmin(topUp.UserId) {
			continue
		}
		prevCashRevenue += topUp.Money
		method := strings.ToLower(strings.TrimSpace(topUp.PaymentMethod))
		prevPaymentFeeCost += topUp.Money * costCfg.EffectivePaymentFeeRate(method)
	}
	for _, order := range prevSubOrders {
		if isExcludedAdmin(order.UserId) {
			continue
		}
		if strings.EqualFold(strings.TrimSpace(order.PaymentMethod), PaymentMethodBalance) {
			continue
		}
		prevCashRevenue += order.Money
		method := strings.ToLower(strings.TrimSpace(order.PaymentMethod))
		prevPaymentFeeCost += order.Money * costCfg.EffectivePaymentFeeRate(method)
	}

	startBucket := startTime - (startTime % 3600)
	prevStartBucket := prevStartTime - (prevStartTime % 3600)
	prevEndBucket := prevEndTime
	if prevEndTime < startTime && prevEndBucket >= startBucket {
		prevEndBucket = startBucket - 1
	}
	usageQuery := func() *gorm.DB {
		query := DB.Model(&QuotaData{})
		if excludeAdmins && len(adminUserIDs) > 0 {
			query = query.Where("user_id NOT IN (?)", adminUserSubQuery())
		}
		return query
	}
	prevQuotaRows, err := loadProfitUsage(usageQuery(), prevStartBucket, prevEndBucket)
	if err != nil {
		return nil, err
	}
	prevQuantities, err := profitQuantities(book, prevQuotaRows, prevStartBucket, prevEndBucket)
	if err != nil {
		return nil, err
	}
	var prevBilledLocal, prevUpstreamVariableCost, prevPendingBilled float64
	prevPendingChannels := make(map[int]bool)
	prevChannelBilledLocal := make(map[int]float64)
	prevChannelVarCost := make(map[int]float64)
	for _, row := range prevQuotaRows {
		_, rowLocal := quotaToUSDAndLocal(row.Quota, currency)
		rowVarCost, pending := row.upstreamCost(book, rowLocal, prevQuantities)
		if pending.PendingRequests > 0 {
			prevPendingBilled += pending.PendingBilled
			prevPendingChannels[row.ChannelID] = true
		}
		prevBilledLocal += rowLocal
		prevUpstreamVariableCost += rowVarCost
		prevChannelBilledLocal[row.ChannelID] += rowLocal
		prevChannelVarCost[row.ChannelID] += rowVarCost
	}

	// 4. Query aggregated usage from quota_data (hourly granularity, cross-DB portable).
	quotaRows, err := loadProfitUsage(usageQuery(), startBucket, endTime)
	if err != nil {
		return nil, err
	}
	quantities, err := profitQuantities(book, quotaRows, startBucket, endTime)
	if err != nil {
		return nil, err
	}

	// Distinct active user counts (total and per group).
	var activeUserCount int64
	activeUserQuery := DB.Model(&QuotaData{}).
		Where("created_at >= ? AND created_at <= ?", startBucket, endTime)
	if excludeAdmins && len(adminUserIDs) > 0 {
		activeUserQuery = activeUserQuery.Where("user_id NOT IN (?)", adminUserSubQuery())
	}
	if err := activeUserQuery.Distinct("user_id").Count(&activeUserCount).Error; err == nil {
		summary.ActiveUsers = int(activeUserCount)
	}
	type groupUserRow struct {
		UseGroup string
		Users    int64
	}
	var groupUserRows []groupUserRow
	groupActiveUsers := make(map[string]int)
	groupUserQuery := DB.Model(&QuotaData{}).
		Select("use_group, COUNT(DISTINCT user_id) AS users").
		Where("created_at >= ? AND created_at <= ?", startBucket, endTime)
	if excludeAdmins && len(adminUserIDs) > 0 {
		groupUserQuery = groupUserQuery.Where("user_id NOT IN (?)", adminUserSubQuery())
	}
	if err := groupUserQuery.Group("use_group").Scan(&groupUserRows).Error; err == nil {
		for _, row := range groupUserRows {
			groupName := strings.TrimSpace(row.UseGroup)
			if groupName == "" {
				groupName = "default"
			}
			groupActiveUsers[groupName] += int(row.Users)
		}
	}

	channelBreakdownMap := make(map[int]*ProfitChannelBreakdown)
	modelBreakdownMap := make(map[string]*ProfitModelBreakdown)
	groupBreakdownMap := make(map[string]*ProfitGroupBreakdown)
	channelGroupWeights := make(map[int]map[string]float64)
	channelModelWeights := make(map[int]map[string]float64)

	ensureChannelEntry := func(channelID int) *ProfitChannelBreakdown {
		if entry, ok := channelBreakdownMap[channelID]; ok {
			return entry
		}
		rule, source := book.resolve(ProfitRoute{ChannelID: channelID})
		var ratio float64
		if rule.CostRatio != nil {
			ratio = *rule.CostRatio
		}
		custom := source == ProfitCostSourceOverride
		chCfg := costCfg.ChannelCosts[strconv.Itoa(channelID)]
		upstreamInfo := book.upstream[channelID]
		entry := &ProfitChannelBreakdown{
			ChannelId:            channelID,
			ChannelName:          fmt.Sprintf("#%d", channelID),
			CostRatio:            ratio,
			CustomCostRatio:      custom,
			CostSource:           source,
			PricingMode:          chCfg.PricingMode,
			UpstreamValue:        chCfg.UpstreamValue,
			PlatformValue:        chCfg.PlatformValue,
			ChannelUpstreamRatio: upstreamInfo.Ratio,
			ChannelUpstreamGroup: upstreamInfo.GroupName,
			MonthlyFixedCost:     chCfg.MonthlyFixedCost,
			Note:                 chCfg.Note,
		}
		if channelID == 0 {
			entry.ChannelName = "Unattributed"
		} else if meta, ok := channelMeta[channelID]; ok {
			if strings.TrimSpace(meta.Name) != "" {
				entry.ChannelName = meta.Name
			}
			entry.ChannelType = meta.Type
			entry.Group = meta.Group
			if meta.Tag != nil {
				entry.Tag = *meta.Tag
			}
			entry.Status = meta.Status
			entry.Balance = meta.Balance
			entry.BalanceLocal = roundMoney(meta.Balance * currency.USDToCurrencyRate)
			entry.BalanceUpdatedTime = meta.BalanceUpdatedTime
			entry.UsedQuotaTotal = meta.UsedQuota
		} else {
			entry.ChannelDeleted = true
		}
		channelBreakdownMap[channelID] = entry
		return entry
	}

	channelActiveUserSets := make(map[int]map[int]struct{})
	pendingRoutes := make(map[ProfitRoute]bool)
	recordPending := func(ch *ProfitChannelBreakdown, route ProfitRoute) {
		if pendingRoutes[route] || route.ChannelID <= 0 {
			return
		}
		pendingRoutes[route] = true
		ch.PendingRoutes = append(ch.PendingRoutes, route)
	}
	userChannelMap := make(map[int]map[ProfitRoute]*ProfitUserChannelItem)
	userModelMap := make(map[int]map[string]*ProfitUserModelItem)
	for _, row := range quotaRows {
		billedUSD, billedLocal := quotaToUSDAndLocal(row.Quota, currency)
		varCost, pending := row.upstreamCost(book, billedLocal, quantities)
		route := row.route()
		quantity := quantities[row.ProfitUsageKey]

		summary.BilledQuota += row.Quota
		summary.BilledUSD += billedUSD
		summary.BilledLocal += billedLocal
		summary.TotalRequests += row.Count
		summary.TotalTokens += row.TokenUsed
		summary.UpstreamVariableCost += varCost

		if point := ensureDailyPoint(row.CreatedAt); point != nil {
			point.BilledUSD += billedUSD
			point.BilledLocal += billedLocal
			point.UpstreamCost += varCost
			point.addPending(pending)
			point.Requests += row.Count
			point.Tokens += row.TokenUsed
		}

		chEntry := ensureChannelEntry(row.ChannelID)
		rule, source := book.resolve(route)
		if chEntry.Requests == 0 {
			chEntry.CostSource = source
			chEntry.PricingMode = rule.PricingMode
			chEntry.UpstreamValue = rule.UpstreamValue
			chEntry.PlatformValue = rule.PlatformValue
		} else if chEntry.CostSource != source || (source == ProfitCostSourceOverride &&
			(chEntry.PricingMode != rule.PricingMode || !sameCostValue(chEntry.UpstreamValue, rule.UpstreamValue) || !sameCostValue(chEntry.PlatformValue, rule.PlatformValue))) {
			chEntry.CostSource = ProfitCostSourceMixed
			chEntry.PricingMode = ""
			chEntry.UpstreamValue = nil
			chEntry.PlatformValue = nil
		}
		chEntry.Requests += row.Count
		chEntry.Tokens += row.TokenUsed
		chEntry.BilledQuota += row.Quota
		chEntry.BilledUSD += billedUSD
		chEntry.BilledLocal += billedLocal
		chEntry.VariableCost += varCost
		chEntry.VariableCostUSD += varCost / currency.USDToCurrencyRate
		chEntry.CostUnits += quantity.units
		chEntry.CostSeconds += quantity.seconds
		chEntry.FallbackUnits += quantity.fallback

		modelName := strings.TrimSpace(row.ModelName)
		if modelName == "" {
			modelName = "unknown"
		}
		mEntry, ok := modelBreakdownMap[modelName]
		if !ok {
			mEntry = &ProfitModelBreakdown{ModelName: modelName}
			modelBreakdownMap[modelName] = mEntry
		}
		mEntry.Requests += row.Count
		mEntry.Tokens += row.TokenUsed
		mEntry.BilledQuota += row.Quota
		mEntry.BilledUSD += billedUSD
		mEntry.BilledLocal += billedLocal
		mEntry.EstimatedCost += varCost

		groupName := strings.TrimSpace(row.UseGroup)
		if groupName == "" {
			groupName = "default"
		}
		weight := float64(row.Quota)
		if weight <= 0 {
			weight = float64(max(int64(1), row.Count))
		}
		if channelGroupWeights[row.ChannelID] == nil {
			channelGroupWeights[row.ChannelID] = make(map[string]float64)
		}
		channelGroupWeights[row.ChannelID][groupName] += weight
		if modelName != "unknown" {
			if channelModelWeights[row.ChannelID] == nil {
				channelModelWeights[row.ChannelID] = make(map[string]float64)
			}
			channelModelWeights[row.ChannelID][modelName] += weight
		}
		gEntry, ok := groupBreakdownMap[groupName]
		if !ok {
			gEntry = &ProfitGroupBreakdown{
				Group:       groupName,
				ActiveUsers: groupActiveUsers[groupName],
			}
			groupBreakdownMap[groupName] = gEntry
		}
		gEntry.Requests += row.Count
		gEntry.Tokens += row.TokenUsed
		gEntry.BilledQuota += row.Quota
		gEntry.BilledUSD += billedUSD
		gEntry.BilledLocal += billedLocal
		gEntry.EstimatedCost += varCost
		if pending.PendingRequests > 0 {
			summary.addPending(pending)
			chEntry.addPending(pending)
			mEntry.addPending(pending)
			gEntry.addPending(pending)
			recordPending(chEntry, route)
		}

		if row.UserID <= 0 {
			continue
		}
		uEntry := ensureUserEntry(row.UserID)
		if uEntry.Username == "" && strings.TrimSpace(row.Username) != "" {
			uEntry.Username = strings.TrimSpace(row.Username)
		}
		uEntry.Requests += row.Count
		uEntry.Tokens += row.TokenUsed
		uEntry.BilledQuota += row.Quota
		uEntry.BilledUSD += billedUSD
		uEntry.BilledLocal += billedLocal
		uEntry.EstimatedCost += varCost

		if channelActiveUserSets[row.ChannelID] == nil {
			channelActiveUserSets[row.ChannelID] = make(map[int]struct{})
		}
		channelActiveUserSets[row.ChannelID][row.UserID] = struct{}{}

		if userChannelMap[row.UserID] == nil {
			userChannelMap[row.UserID] = make(map[ProfitRoute]*ProfitUserChannelItem)
		}
		chItem, ok := userChannelMap[row.UserID][route]
		if !ok {
			chName := fmt.Sprintf("#%d", row.ChannelID)
			if row.ChannelID == 0 {
				chName = "Unattributed"
			} else if meta, exists := channelMeta[row.ChannelID]; exists && strings.TrimSpace(meta.Name) != "" {
				chName = meta.Name
			}
			chItem = &ProfitUserChannelItem{
				RouteModel: route.ModelName, UseGroup: route.UseGroup, PricingMode: rule.PricingMode,
				UpstreamValue: rule.UpstreamValue, PlatformValue: rule.PlatformValue, CostSource: source,
				ChannelId:   row.ChannelID,
				ChannelName: chName,
			}
			userChannelMap[row.UserID][route] = chItem
		}
		chItem.Requests += row.Count
		chItem.BilledLocal += billedLocal
		chItem.EstimatedCost += varCost

		chItem.CostUnits += quantity.units
		chItem.CostSeconds += quantity.seconds
		chItem.FallbackUnits += quantity.fallback
		if userModelMap[row.UserID] == nil {
			userModelMap[row.UserID] = make(map[string]*ProfitUserModelItem)
		}
		mItem, ok := userModelMap[row.UserID][modelName]
		if !ok {
			mItem = &ProfitUserModelItem{ModelName: modelName}
			userModelMap[row.UserID][modelName] = mItem
		}
		mItem.Requests += row.Count
		mItem.BilledLocal += billedLocal
		mItem.EstimatedCost += varCost
		uEntry.addPending(pending)
		chItem.addPending(pending)
		mItem.addPending(pending)
	}

	// Include channels with configured fixed cost or custom cost even if they had zero traffic in range.
	for rawChannelID, cfg := range costCfg.ChannelCosts {
		if cfg.MonthlyFixedCost <= 0 && cfg.CostRatio == nil && cfg.UpstreamValue == nil {
			continue
		}
		channelID, err := strconv.Atoi(rawChannelID)
		if err != nil || channelID <= 0 {
			continue
		}
		ensureChannelEntry(channelID)
	}
	// Also include enabled channels so root can easily configure per-channel cost from the breakdown table.
	for _, row := range channelRows {
		if row.Status == common.ChannelStatusEnabled {
			ch := ensureChannelEntry(row.Id)
			var configuredSource string
			for name := range strings.SplitSeq(row.Models, ",") {
				for group := range strings.SplitSeq(row.Group, ",") {
					route := ProfitRoute{row.Id, strings.TrimSpace(name), strings.TrimSpace(group)}
					if route.ModelName == "" {
						continue
					}
					rule, source := book.resolve(route)
					if source == ProfitCostSourcePending || rule.HasPendingTier() {
						recordPending(ch, route)
					}
					if configuredSource == "" {
						configuredSource = source
						if ch.Requests == 0 {
							ch.PricingMode, ch.UpstreamValue, ch.PlatformValue = rule.PricingMode, rule.UpstreamValue, rule.PlatformValue
							ch.CostRatio = 0
							if rule.CostRatio != nil {
								ch.CostRatio = *rule.CostRatio
							}
						}
					} else if configuredSource != source || ch.Requests == 0 && source == ProfitCostSourceOverride &&
						(ch.PricingMode != rule.PricingMode || !sameCostValue(ch.UpstreamValue, rule.UpstreamValue) || !sameCostValue(ch.PlatformValue, rule.PlatformValue)) {
						configuredSource = ProfitCostSourceMixed
					}
				}
			}
			if ch.Requests == 0 && configuredSource != "" {
				ch.CostSource = configuredSource
			}
		}
	}

	amortizeFactor := float64(rangeDays) / 30.0
	elapsedDays := max(float64(endTime-startTime)/86400.0, 1.0/24.0)
	totalUpstreamVarCost := summary.UpstreamVariableCost
	channelFinance := ProfitChannelFinanceSummary{
		TotalChannels: len(channelRows),
	}
	for _, row := range channelRows {
		if row.BalanceUpdatedTime > channelFinance.LastBalanceUpdatedAt {
			channelFinance.LastBalanceUpdatedAt = row.BalanceUpdatedTime
		}
		if row.BalanceUpdatedTime > 0 || row.Balance > 0 {
			channelFinance.BalanceTrackedChannels++
		}
		if row.Balance > 0 {
			channelFinance.TotalBalanceUSD += row.Balance
		}
	}
	channelFinance.TotalBalanceUSD = roundMoney(channelFinance.TotalBalanceUSD)
	channelFinance.TotalBalanceLocal = roundMoney(channelFinance.TotalBalanceUSD * currency.USDToCurrencyRate)

	channels := make([]ProfitChannelBreakdown, 0, len(channelBreakdownMap))
	for _, entry := range channelBreakdownMap {
		for key := range book.exceptions {
			if key.ChannelID == entry.ChannelId || key.ChannelID == 0 && (key.ModelName == "" || slices.Contains(strings.Split(channelMeta[entry.ChannelId].Models, ","), key.ModelName)) {
				entry.HasExceptions = true
				break
			}
		}
		suggestedRatio := 0.0
		if weights := channelGroupWeights[entry.ChannelId]; len(weights) > 0 {
			weightedSum := 0.0
			totalWeight := 0.0
			for gName, w := range weights {
				if w <= 0 {
					continue
				}
				gRatio, ok := groupRatios[gName]
				if !ok || gRatio <= 0 {
					gRatio = defaultGroupRatio
				}
				weightedSum += gRatio * w
				totalWeight += w
			}
			if totalWeight > 0 {
				suggestedRatio = weightedSum / totalWeight
			}
		}
		if suggestedRatio <= 0 && entry.Group != "" {
			fallbackRatio := 0.0
			for _, rawGroup := range strings.Split(entry.Group, ",") {
				gName := strings.TrimSpace(rawGroup)
				if gName == "" {
					continue
				}
				gRatio, ok := groupRatios[gName]
				if !ok || gRatio <= 0 {
					continue
				}
				if !ratio_setting.IsUserManagementGroup(gName) {
					suggestedRatio = gRatio
					break
				}
				if fallbackRatio <= 0 {
					fallbackRatio = gRatio
				}
			}
			if suggestedRatio <= 0 {
				suggestedRatio = fallbackRatio
			}
		}
		if suggestedRatio <= 0 {
			suggestedRatio = defaultGroupRatio
		}
		entry.SuggestedGroupRatio = roundRatio6(suggestedRatio)
		if entry.Requests > 0 && entry.PendingRequests == entry.Requests {
			entry.CostSource = ProfitCostSourcePending
		} else if entry.Requests > 0 && len(entry.PendingRoutes) > 0 {
			entry.CostSource = ProfitCostSourceMixed
		}
		if entry.CostSource == ProfitCostSourcePending || entry.CostSource == ProfitCostSourceMixed {
			entry.CostRatio, entry.PricingMode = 0, ""
			entry.UpstreamValue, entry.PlatformValue = nil, nil
		}
		if entry.CostSource == ProfitCostSourceChannel && entry.ChannelUpstreamRatio != nil {
			upstreamVal := *entry.ChannelUpstreamRatio
			platformVal := entry.SuggestedGroupRatio
			entry.PricingMode = operation_setting.ProfitPricingModeRatio
			entry.UpstreamValue = &upstreamVal
			entry.PlatformValue = &platformVal
			if entry.BilledLocal == 0 && platformVal > 0 {
				derived := upstreamVal / platformVal
				if derived < 0 {
					derived = 0
				}
				if derived > operation_setting.MaxProfitCostRatio {
					derived = operation_setting.MaxProfitCostRatio
				}
				entry.CostRatio = roundRatio6(derived)
			}
		}

		bestModelName := ""
		bestModelWeight := 0.0
		for mName, w := range channelModelWeights[entry.ChannelId] {
			if w > bestModelWeight || (w == bestModelWeight && (bestModelName == "" || mName < bestModelName)) {
				bestModelWeight = w
				bestModelName = mName
			}
		}
		if bestModelName != "" {
			if price, ok := ratio_setting.GetModelPrice(bestModelName, false); ok && price > 0 {
				entry.SuggestedUnitPrice = roundRatio6(price * suggestedRatio * currency.USDToCurrencyRate)
				entry.SuggestedUnitPriceModel = bestModelName
			}
		}
		if entry.SuggestedUnitPrice <= 0 {
			if meta, ok := channelMeta[entry.ChannelId]; ok && strings.TrimSpace(meta.Models) != "" {
				var firstModel string
				firstPrice := 0.0
				uniform := true
				modelCount := 0
				for _, rawModel := range strings.Split(meta.Models, ",") {
					mName := strings.TrimSpace(rawModel)
					if mName == "" {
						continue
					}
					modelCount++
					price, hasPrice := ratio_setting.GetModelPrice(mName, false)
					if !hasPrice || price <= 0 {
						uniform = false
						break
					}
					if firstModel == "" {
						firstModel = mName
						firstPrice = price
					} else if math.Abs(price-firstPrice) > 1e-9 {
						uniform = false
						break
					}
				}
				if uniform && modelCount > 0 && firstPrice > 0 {
					entry.SuggestedUnitPrice = roundRatio6(firstPrice * suggestedRatio * currency.USDToCurrencyRate)
					entry.SuggestedUnitPriceModel = firstModel
				}
			}
		}

		if entry.BilledLocal > entry.PendingBilled {
			entry.CostRatio = roundRatio6(entry.VariableCost / (entry.BilledLocal - entry.PendingBilled))
		}
		entry.AmortizedFixedCost = entry.MonthlyFixedCost * amortizeFactor
		summary.ChannelFixedCost += entry.AmortizedFixedCost
		entry.GrossProfit = entry.BilledLocal - entry.PendingBilled - entry.VariableCost
		entry.NetProfit = entry.GrossProfit - entry.AmortizedFixedCost
		if entry.BilledLocal > entry.PendingBilled {
			entry.MarginRate = roundPercent((entry.NetProfit / (entry.BilledLocal - entry.PendingBilled)) * 100)
		}
		entry.ActiveUsers = len(channelActiveUserSets[entry.ChannelId])
		entry.PrevBilledLocal = roundMoney(prevChannelBilledLocal[entry.ChannelId])
		entry.PrevVariableCost = roundMoney(prevChannelVarCost[entry.ChannelId])
		if entry.PendingRequests == 0 && !prevPendingChannels[entry.ChannelId] {
			entry.VariableCostDelta = roundMoney(entry.VariableCost - prevChannelVarCost[entry.ChannelId])
			entry.VariableCostChangePct = profitPctChange(entry.VariableCost, prevChannelVarCost[entry.ChannelId])
		}
		if totalUpstreamVarCost > 0 && entry.VariableCost > 0 {
			entry.CostSharePct = roundPercent((entry.VariableCost / totalUpstreamVarCost) * 100)
		}
		if entry.Requests > 0 {
			channelFinance.ActiveChannels++
		}
		channelFinance.PeriodUpstreamDrainUSD += entry.VariableCostUSD
		if entry.PendingRequests == 0 && entry.Balance > 0 && entry.VariableCostUSD > 0 {
			dailyBurnUSD := entry.VariableCostUSD / elapsedDays
			if dailyBurnUSD > 0 {
				runway := math.Round((entry.Balance/dailyBurnUSD)*10) / 10
				entry.EstimatedRunwayDays = &runway
			}
		}
		if !entry.ChannelDeleted && entry.Requests > 0 && (entry.BalanceUpdatedTime > 0 || entry.Balance > 0) {
			if (entry.EstimatedRunwayDays != nil && *entry.EstimatedRunwayDays <= 7.0) || (entry.BalanceUpdatedTime > 0 && entry.Balance <= 10) {
				channelFinance.LowBalanceChannels++
			}
		}
		entry.BilledUSD = roundMoney(entry.BilledUSD)
		entry.BilledLocal = roundMoney(entry.BilledLocal)
		entry.VariableCost = roundMoney(entry.VariableCost)
		entry.VariableCostUSD = roundMoney(entry.VariableCostUSD)
		entry.AmortizedFixedCost = roundMoney(entry.AmortizedFixedCost)
		entry.GrossProfit = roundMoney(entry.GrossProfit)
		entry.NetProfit = roundMoney(entry.NetProfit)
		channels = append(channels, *entry)
	}
	channelFinance.PeriodUpstreamDrainUSD = roundMoney(channelFinance.PeriodUpstreamDrainUSD)
	channelFinance.PeriodUpstreamDrain = roundMoney(summary.UpstreamVariableCost)
	channelFinance.PrevUpstreamDrain = roundMoney(prevUpstreamVariableCost)
	if summary.PendingRequests == 0 && len(prevPendingChannels) == 0 {
		channelFinance.UpstreamDrainDelta = roundMoney(summary.UpstreamVariableCost - prevUpstreamVariableCost)
		channelFinance.UpstreamDrainChangePct = profitPctChange(summary.UpstreamVariableCost, prevUpstreamVariableCost)
	}
	slices.SortFunc(channels, func(a, b ProfitChannelBreakdown) int {
		if res := cmp.Compare(b.BilledLocal, a.BilledLocal); res != 0 {
			return res
		}
		if res := cmp.Compare(b.AmortizedFixedCost, a.AmortizedFixedCost); res != 0 {
			return res
		}
		return cmp.Compare(a.ChannelId, b.ChannelId)
	})

	for _, item := range costCfg.ExtraFixedCosts {
		if !item.Enabled || item.MonthlyCost <= 0 {
			continue
		}
		summary.PlatformFixedCost += item.MonthlyCost * amortizeFactor
	}

	totalFixedCost := summary.ChannelFixedCost + summary.PlatformFixedCost
	bucketFixedCost := totalFixedCost / float64(max(1, len(dailyOrder)))

	dailyTrend := make([]ProfitDailyTrendPoint, 0, len(dailyOrder))
	for _, dateKey := range dailyOrder {
		point := dailyMap[dateKey]
		point.FixedCost = bucketFixedCost
		point.TotalCost = point.UpstreamCost + point.FixedCost + point.PaymentFee
		point.CashNetProfit = point.CashRevenue - point.TotalCost
		point.BilledGrossProfit = point.BilledLocal - point.PendingBilled - point.UpstreamCost
		point.BilledNetProfit = point.BilledLocal - point.PendingBilled - point.UpstreamCost - point.FixedCost

		point.CashRevenue = roundMoney(point.CashRevenue)
		point.WalletTopUpMoney = roundMoney(point.WalletTopUpMoney)
		point.SubscriptionDirectMoney = roundMoney(point.SubscriptionDirectMoney)
		point.PaymentFee = roundMoney(point.PaymentFee)
		point.BilledUSD = roundMoney(point.BilledUSD)
		point.BilledLocal = roundMoney(point.BilledLocal)
		point.UpstreamCost = roundMoney(point.UpstreamCost)
		point.FixedCost = roundMoney(point.FixedCost)
		point.TotalCost = roundMoney(point.TotalCost)
		point.CashNetProfit = roundMoney(point.CashNetProfit)
		point.BilledGrossProfit = roundMoney(point.BilledGrossProfit)
		point.BilledNetProfit = roundMoney(point.BilledNetProfit)
		dailyTrend = append(dailyTrend, *point)
	}

	models := make([]ProfitModelBreakdown, 0, len(modelBreakdownMap))
	for _, entry := range modelBreakdownMap {
		entry.GrossProfit = entry.BilledLocal - entry.PendingBilled - entry.EstimatedCost
		if entry.BilledLocal > entry.PendingBilled {
			entry.MarginRate = roundPercent((entry.GrossProfit / (entry.BilledLocal - entry.PendingBilled)) * 100)
		}
		entry.BilledUSD = roundMoney(entry.BilledUSD)
		entry.BilledLocal = roundMoney(entry.BilledLocal)
		entry.EstimatedCost = roundMoney(entry.EstimatedCost)
		entry.GrossProfit = roundMoney(entry.GrossProfit)
		models = append(models, *entry)
	}
	slices.SortFunc(models, func(a, b ProfitModelBreakdown) int {
		if res := cmp.Compare(b.BilledLocal, a.BilledLocal); res != 0 {
			return res
		}
		return cmp.Compare(a.ModelName, b.ModelName)
	})

	groups := make([]ProfitGroupBreakdown, 0, len(groupBreakdownMap))
	for _, entry := range groupBreakdownMap {
		entry.GrossProfit = entry.BilledLocal - entry.PendingBilled - entry.EstimatedCost
		if entry.BilledLocal > entry.PendingBilled {
			entry.MarginRate = roundPercent((entry.GrossProfit / (entry.BilledLocal - entry.PendingBilled)) * 100)
		}
		entry.BilledUSD = roundMoney(entry.BilledUSD)
		entry.BilledLocal = roundMoney(entry.BilledLocal)
		entry.EstimatedCost = roundMoney(entry.EstimatedCost)
		entry.GrossProfit = roundMoney(entry.GrossProfit)
		groups = append(groups, *entry)
	}
	slices.SortFunc(groups, func(a, b ProfitGroupBreakdown) int {
		if res := cmp.Compare(b.BilledLocal, a.BilledLocal); res != 0 {
			return res
		}
		return cmp.Compare(a.Group, b.Group)
	})

	paymentMethods := make([]ProfitPaymentMethodBreakdown, 0, len(methodMap))
	for _, entry := range methodMap {
		entry.GrossMoney = roundMoney(entry.GrossMoney)
		entry.EstimatedFee = roundMoney(entry.EstimatedFee)
		entry.NetMoney = roundMoney(entry.NetMoney)
		paymentMethods = append(paymentMethods, *entry)
	}
	slices.SortFunc(paymentMethods, func(a, b ProfitPaymentMethodBreakdown) int {
		if a.IsInternal != b.IsInternal {
			if a.IsInternal {
				return 1
			}
			return -1
		}
		if res := cmp.Compare(b.GrossMoney, a.GrossMoney); res != 0 {
			return res
		}
		return cmp.Compare(a.PaymentMethod, b.PaymentMethod)
	})

	summary.TotalEstimatedCost = summary.UpstreamVariableCost + summary.ChannelFixedCost + summary.PlatformFixedCost + summary.PaymentFeeCost
	summary.CashNetProfit = summary.CashRevenue - summary.TotalEstimatedCost
	if summary.CashRevenue > 0 {
		summary.CashNetMargin = roundPercent((summary.CashNetProfit / summary.CashRevenue) * 100)
	}
	summary.BilledGrossProfit = summary.BilledLocal - summary.PendingBilled - summary.UpstreamVariableCost
	if summary.BilledLocal > summary.PendingBilled {
		summary.BilledGrossMargin = roundPercent((summary.BilledGrossProfit / (summary.BilledLocal - summary.PendingBilled)) * 100)
	}
	summary.BilledNetProfit = summary.BilledLocal - summary.PendingBilled - summary.UpstreamVariableCost - summary.ChannelFixedCost - summary.PlatformFixedCost
	if summary.BilledLocal > summary.PendingBilled {
		summary.BilledNetMargin = roundPercent((summary.BilledNetProfit / (summary.BilledLocal - summary.PendingBilled)) * 100)
	}
	prevTotalEstimatedCost := prevUpstreamVariableCost + summary.ChannelFixedCost + summary.PlatformFixedCost + prevPaymentFeeCost
	summary.PrevCashRevenue = roundMoney(prevCashRevenue)
	summary.CashRevenueChangePct = profitPctChange(summary.CashRevenue, prevCashRevenue)
	summary.PrevBilledLocal = roundMoney(prevBilledLocal)
	summary.BilledLocalChangePct = profitPctChange(summary.BilledLocal, prevBilledLocal)
	summary.PrevUpstreamVariableCost = roundMoney(prevUpstreamVariableCost)
	summary.UpstreamCostChangePct = channelFinance.UpstreamDrainChangePct
	summary.PrevTotalEstimatedCost = roundMoney(prevTotalEstimatedCost)
	summary.PrevCashNetProfit = roundMoney(prevCashRevenue - prevTotalEstimatedCost)
	summary.PrevBilledGrossProfit = roundMoney(prevBilledLocal - prevPendingBilled - prevUpstreamVariableCost)
	summary.CashVsBilledDiff = roundMoney(summary.NetCashInflow - summary.BilledLocal)
	if summary.BilledLocal > 0 {
		summary.CashCoverageRatio = roundPercent((summary.CashRevenue / summary.BilledLocal) * 100)
	}

	summary.CashRevenue = roundMoney(summary.CashRevenue)
	summary.WalletTopUpMoney = roundMoney(summary.WalletTopUpMoney)
	summary.SubscriptionDirectMoney = roundMoney(summary.SubscriptionDirectMoney)
	summary.SubscriptionBalanceMoney = roundMoney(summary.SubscriptionBalanceMoney)
	summary.PaymentFeeCost = roundMoney(summary.PaymentFeeCost)
	summary.NetCashInflow = roundMoney(summary.NetCashInflow)
	summary.BilledUSD = roundMoney(summary.BilledUSD)
	summary.BilledLocal = roundMoney(summary.BilledLocal)
	summary.UpstreamVariableCost = roundMoney(summary.UpstreamVariableCost)
	summary.ChannelFixedCost = roundMoney(summary.ChannelFixedCost)
	summary.PlatformFixedCost = roundMoney(summary.PlatformFixedCost)
	summary.TotalEstimatedCost = roundMoney(summary.TotalEstimatedCost)
	summary.CashNetProfit = roundMoney(summary.CashNetProfit)
	summary.BilledGrossProfit = roundMoney(summary.BilledGrossProfit)
	summary.BilledNetProfit = roundMoney(summary.BilledNetProfit)

	// 5. Liability & giveaway snapshot (cross-DB portable GORM queries).
	liability := ProfitLiabilitySnapshot{}
	var userQuotaSum struct {
		Total int64
	}
	userQuotaQuery := DB.Model(&User{}).
		Select("COALESCE(SUM(quota), 0) AS total").
		Where("quota > 0")
	if excludeAdmins {
		userQuotaQuery = userQuotaQuery.Where("role < ?", common.RoleAdminUser)
	}
	if err := userQuotaQuery.Scan(&userQuotaSum).Error; err == nil {
		liability.UserRemainingQuota = userQuotaSum.Total
		usd, local := quotaToUSDAndLocal(userQuotaSum.Total, currency)
		liability.UserRemainingUSD = roundMoney(usd)
		liability.UserRemainingLocal = roundMoney(local)
	}

	var subQuotaSum struct {
		Total int64
	}
	subQuotaQuery := DB.Model(&UserSubscription{}).
		Select("COALESCE(SUM(CASE WHEN amount_total > amount_used THEN amount_total - amount_used ELSE 0 END), 0) AS total").
		Where("status = ? AND (end_time = 0 OR end_time > ?)", "active", nowUnix)
	if excludeAdmins && len(adminUserIDs) > 0 {
		subQuotaQuery = subQuotaQuery.Where("user_id NOT IN (?)", adminUserSubQuery())
	}
	if err := subQuotaQuery.Scan(&subQuotaSum).Error; err == nil {
		liability.SubscriptionRemainingQuota = subQuotaSum.Total
		usd, local := quotaToUSDAndLocal(subQuotaSum.Total, currency)
		liability.SubscriptionRemainingUSD = roundMoney(usd)
		liability.SubscriptionRemainingLocal = roundMoney(local)
	}

	var redemptionSum struct {
		Total int64
		Count int64
	}
	redemptionQuery := DB.Model(&Redemption{}).
		Select("COALESCE(SUM(quota), 0) AS total, COUNT(*) AS count").
		Where("status = ? AND redeemed_time >= ? AND redeemed_time <= ?", common.RedemptionCodeStatusUsed, startTime, endTime)
	if excludeAdmins && len(adminUserIDs) > 0 {
		redemptionQuery = redemptionQuery.Where("(used_user_id IS NULL OR used_user_id NOT IN (?))", adminUserSubQuery())
	}
	if err := redemptionQuery.Scan(&redemptionSum).Error; err == nil {
		liability.RedeemedQuota = redemptionSum.Total
		liability.RedeemedCount = redemptionSum.Count
		usd, local := quotaToUSDAndLocal(redemptionSum.Total, currency)
		liability.RedeemedUSD = roundMoney(usd)
		liability.RedeemedLocal = roundMoney(local)
	}

	var checkinSum struct {
		Total int64
		Count int64
	}
	checkinQuery := DB.Model(&Checkin{}).
		Select("COALESCE(SUM(quota_awarded), 0) AS total, COUNT(*) AS count").
		Where("created_at >= ? AND created_at <= ?", startTime, endTime)
	if excludeAdmins && len(adminUserIDs) > 0 {
		checkinQuery = checkinQuery.Where("user_id NOT IN (?)", adminUserSubQuery())
	}
	if err := checkinQuery.Scan(&checkinSum).Error; err == nil {
		liability.CheckinQuota = checkinSum.Total
		liability.CheckinCount = checkinSum.Count
		usd, local := quotaToUSDAndLocal(checkinSum.Total, currency)
		liability.CheckinUSD = roundMoney(usd)
		liability.CheckinLocal = roundMoney(local)
	}

	// 5b. Enrich user-level profit breakdown with profile, remaining balances, giveaways, and top attributions.
	users := make([]ProfitUserBreakdown, 0, len(userBreakdownMap))
	if len(userBreakdownMap) > 0 {
		allUserIDs := make([]int, 0, len(userBreakdownMap))
		for uid := range userBreakdownMap {
			if uid > 0 {
				allUserIDs = append(allUserIDs, uid)
			}
		}
		if len(allUserIDs) > 0 {
			var userProfiles []User
			if err := DB.Unscoped().Model(&User{}).
				Select("id", "username", "display_name", "group", "status", "quota", "deleted_at").
				Where("id IN ?", allUserIDs).
				Find(&userProfiles).Error; err == nil {
				profileByID := make(map[int]User, len(userProfiles))
				for _, profile := range userProfiles {
					profileByID[profile.Id] = profile
				}
				for _, uid := range allUserIDs {
					entry := userBreakdownMap[uid]
					if profile, ok := profileByID[uid]; ok {
						if strings.TrimSpace(profile.Username) != "" {
							entry.Username = profile.Username
						}
						entry.DisplayName = profile.DisplayName
						entry.Group = profile.Group
						entry.Status = profile.Status
						if profile.DeletedAt.Valid {
							entry.UserDeleted = true
						} else if profile.Quota > 0 {
							_, remLocal := quotaToUSDAndLocal(int64(profile.Quota), currency)
							entry.RemainingWalletLocal = roundMoney(remLocal)
						}
					} else {
						entry.UserDeleted = true
					}
				}
			}

			type userQuotaSumRow struct {
				UserId int
				Total  int64
			}
			var userSubRemRows []userQuotaSumRow
			if err := DB.Model(&UserSubscription{}).
				Select("user_id, COALESCE(SUM(CASE WHEN amount_total > amount_used THEN amount_total - amount_used ELSE 0 END), 0) AS total").
				Where("user_id IN ? AND status = ? AND (end_time = 0 OR end_time > ?)", allUserIDs, "active", nowUnix).
				Group("user_id").
				Scan(&userSubRemRows).Error; err == nil {
				for _, row := range userSubRemRows {
					if entry, ok := userBreakdownMap[row.UserId]; ok && row.Total > 0 {
						_, remLocal := quotaToUSDAndLocal(row.Total, currency)
						entry.RemainingSubLocal = roundMoney(remLocal)
					}
				}
			}

			var userRedemptionRows []userQuotaSumRow
			if err := DB.Model(&Redemption{}).
				Select("used_user_id AS user_id, COALESCE(SUM(quota), 0) AS total").
				Where("status = ? AND redeemed_time >= ? AND redeemed_time <= ? AND used_user_id IN ?", common.RedemptionCodeStatusUsed, startTime, endTime, allUserIDs).
				Group("used_user_id").
				Scan(&userRedemptionRows).Error; err == nil {
				for _, row := range userRedemptionRows {
					if entry, ok := userBreakdownMap[row.UserId]; ok && row.Total > 0 {
						_, local := quotaToUSDAndLocal(row.Total, currency)
						entry.RedeemedLocal = roundMoney(local)
					}
				}
			}

			var userCheckinRows []userQuotaSumRow
			if err := DB.Model(&Checkin{}).
				Select("user_id, COALESCE(SUM(quota_awarded), 0) AS total").
				Where("created_at >= ? AND created_at <= ? AND user_id IN ?", startTime, endTime, allUserIDs).
				Group("user_id").
				Scan(&userCheckinRows).Error; err == nil {
				for _, row := range userCheckinRows {
					if entry, ok := userBreakdownMap[row.UserId]; ok && row.Total > 0 {
						_, local := quotaToUSDAndLocal(row.Total, currency)
						entry.CheckinLocal = roundMoney(local)
					}
				}
			}
		}

		needle := strings.ToLower(strings.TrimSpace(opts.UserSearch))
		for _, entry := range userBreakdownMap {
			if !entry.matchesSearch(needle) {
				continue
			}
			entry.GrossProfit, entry.MarginRate = userProfitMetrics(entry.BilledLocal-entry.PendingBilled, entry.EstimatedCost)
			entry.CashNetContribution = entry.NetCashPaid - entry.EstimatedCost
			entry.CashVsBilledDiff = entry.NetCashPaid - entry.BilledLocal
			entry.TotalRemainingLocal = roundMoney(entry.RemainingWalletLocal + entry.RemainingSubLocal)

			if chMap := userChannelMap[entry.UserId]; len(chMap) > 0 {
				topCh := make([]ProfitUserChannelItem, 0, len(chMap))
				for _, item := range chMap {
					// A channel can serve several groups at different cost ratios.
					if item.BilledLocal > item.PendingBilled {
						item.CostRatio = roundRatio6(item.EstimatedCost / (item.BilledLocal - item.PendingBilled))
					}
					item.GrossProfit, item.MarginRate = userProfitMetrics(item.BilledLocal-item.PendingBilled, item.EstimatedCost)
					item.BilledLocal = roundRatio6(item.BilledLocal)
					item.EstimatedCost = roundRatio6(item.EstimatedCost)
					topCh = append(topCh, *item)
				}
				slices.SortFunc(topCh, func(a, b ProfitUserChannelItem) int {
					if res := cmp.Compare(b.BilledLocal, a.BilledLocal); res != 0 {
						return res
					}
					return cmp.Compare(a.ChannelId, b.ChannelId)
				})
				entry.TopChannels = topCh
			}

			if mMap := userModelMap[entry.UserId]; len(mMap) > 0 {
				topModels := make([]ProfitUserModelItem, 0, len(mMap))
				for _, item := range mMap {
					item.GrossProfit, item.MarginRate = userProfitMetrics(item.BilledLocal-item.PendingBilled, item.EstimatedCost)
					item.BilledLocal = roundRatio6(item.BilledLocal)
					item.EstimatedCost = roundRatio6(item.EstimatedCost)
					topModels = append(topModels, *item)
				}
				slices.SortFunc(topModels, func(a, b ProfitUserModelItem) int {
					if res := cmp.Compare(b.BilledLocal, a.BilledLocal); res != 0 {
						return res
					}
					return cmp.Compare(a.ModelName, b.ModelName)
				})
				entry.TopModels = topModels
			}

			entry.CashPaid = roundMoney(entry.CashPaid)
			entry.WalletTopUpMoney = roundMoney(entry.WalletTopUpMoney)
			entry.SubscriptionDirectMoney = roundMoney(entry.SubscriptionDirectMoney)
			entry.SubscriptionBalanceMoney = roundMoney(entry.SubscriptionBalanceMoney)
			entry.PaymentFee = roundMoney(entry.PaymentFee)
			entry.NetCashPaid = roundMoney(entry.NetCashPaid)
			entry.BilledUSD = roundMoney(entry.BilledUSD)
			entry.BilledLocal = roundRatio6(entry.BilledLocal)
			entry.EstimatedCost = roundRatio6(entry.EstimatedCost)
			entry.CashNetContribution = roundMoney(entry.CashNetContribution)
			entry.CashVsBilledDiff = roundMoney(entry.CashVsBilledDiff)
			users = append(users, *entry)
		}

		slices.SortFunc(users, func(a, b ProfitUserBreakdown) int {
			aActivity := max(a.BilledLocal, a.CashPaid)
			bActivity := max(b.BilledLocal, b.CashPaid)
			if res := cmp.Compare(bActivity, aActivity); res != 0 {
				return res
			}
			if res := cmp.Compare(b.BilledLocal, a.BilledLocal); res != 0 {
				return res
			}
			if res := cmp.Compare(b.CashPaid, a.CashPaid); res != 0 {
				return res
			}
			return cmp.Compare(a.UserId, b.UserId)
		})
		if len(users) > 100 {
			users = users[:100]
		}
	}

	orphanPreview, err := buildProfitDeletedUserRecordsPreview(currency)
	if err != nil {
		return nil, err
	}

	return &ProfitAnalyticsReport{
		Currency:             currency,
		PricingRef:           pricingRef,
		CostSettings:         costCfg,
		Summary:              summary,
		Liability:            liability,
		ChannelFinance:       channelFinance,
		OrphanedDeletedUsers: orphanPreview.Summary,
		DailyTrend:           dailyTrend,
		Channels:             channels,
		Users:                users,
		UserCount:            len(userBreakdownMap),
		Models:               models,
		Groups:               groups,
		PaymentMethods:       paymentMethods,
		RecentOrders:         recentOrders,
	}, nil
}

func activeUserIDsSubQuery(tx *gorm.DB) *gorm.DB {
	return tx.Session(&gorm.Session{NewDB: true}).
		Unscoped().
		Model(&User{}).
		Select("id").
		Where("deleted_at IS NULL")
}

func subscriptionOrderTradeNosSubQuery(tx *gorm.DB) *gorm.DB {
	return tx.Session(&gorm.Session{NewDB: true}).
		Model(&SubscriptionOrder{}).
		Select("trade_no").
		Where("trade_no IS NOT NULL AND trade_no != ''")
}

func applyDeletedUserScope(query *gorm.DB, tx *gorm.DB, userID int, column string) *gorm.DB {
	if userID > 0 {
		return query.Where(column+" = ?", userID)
	}
	return query.Where(column+" > 0 AND "+column+" NOT IN (?)", activeUserIDsSubQuery(tx))
}

func boolValueOrDefault(value *bool, fallback bool) bool {
	if value == nil {
		return fallback
	}
	return *value
}

func GetProfitDeletedUserRecordsPreview() (*ProfitDeletedUserRecordsPreview, error) {
	if DB == nil {
		return nil, errors.New("database is not initialized")
	}
	return buildProfitDeletedUserRecordsPreview(profitCurrencyMeta())
}

func buildProfitDeletedUserRecordsPreview(currency ProfitCurrencyMeta) (*ProfitDeletedUserRecordsPreview, error) {
	userMap := make(map[int]*ProfitDeletedUserOrphanUserItem)
	ensureUser := func(userID int) *ProfitDeletedUserOrphanUserItem {
		if item, ok := userMap[userID]; ok {
			return item
		}
		item := &ProfitDeletedUserOrphanUserItem{UserId: userID}
		userMap[userID] = item
		return item
	}
	updateLatest := func(item *ProfitDeletedUserOrphanUserItem, ts int64) {
		if ts > item.LatestActivityAt {
			item.LatestActivityAt = ts
		}
	}

	type orderAggRow struct {
		UserId         int
		TotalCount     int64
		CompletedCount int64
		CompletedMoney float64
		LatestAt       int64
	}

	var subOrderRows []orderAggRow
	if err := DB.Model(&SubscriptionOrder{}).
		Select(
			"user_id, COUNT(*) AS total_count, "+
				"SUM(CASE WHEN status = ? THEN 1 ELSE 0 END) AS completed_count, "+
				"COALESCE(SUM(CASE WHEN status = ? THEN money ELSE 0 END), 0) AS completed_money, "+
				"COALESCE(MAX(CASE WHEN complete_time > 0 THEN complete_time ELSE create_time END), 0) AS latest_at",
			common.TopUpStatusSuccess, common.TopUpStatusSuccess,
		).
		Where("user_id > 0 AND user_id NOT IN (?)", activeUserIDsSubQuery(DB)).
		Group("user_id").
		Scan(&subOrderRows).Error; err != nil {
		return nil, err
	}
	for _, row := range subOrderRows {
		entry := ensureUser(row.UserId)
		entry.SubscriptionOrders += row.TotalCount
		entry.CompletedSubOrders += row.CompletedCount
		entry.CompletedSubMoney += row.CompletedMoney
		updateLatest(entry, row.LatestAt)
	}

	var topUpRows []orderAggRow
	if err := DB.Model(&TopUp{}).
		Select(
			"user_id, COUNT(*) AS total_count, "+
				"SUM(CASE WHEN status = ? THEN 1 ELSE 0 END) AS completed_count, "+
				"COALESCE(SUM(CASE WHEN status = ? THEN money ELSE 0 END), 0) AS completed_money, "+
				"COALESCE(MAX(CASE WHEN complete_time > 0 THEN complete_time ELSE create_time END), 0) AS latest_at",
			common.TopUpStatusSuccess, common.TopUpStatusSuccess,
		).
		Where("user_id > 0 AND user_id NOT IN (?)", activeUserIDsSubQuery(DB)).
		Where("(trade_no IS NULL OR trade_no = '' OR trade_no NOT IN (?))", subscriptionOrderTradeNosSubQuery(DB)).
		Group("user_id").
		Scan(&topUpRows).Error; err != nil {
		return nil, err
	}
	for _, row := range topUpRows {
		entry := ensureUser(row.UserId)
		entry.TopUpOrders += row.TotalCount
		entry.CompletedTopUpOrders += row.CompletedCount
		entry.CompletedTopUpMoney += row.CompletedMoney
		updateLatest(entry, row.LatestAt)
	}

	type quotaOrphanRow struct {
		UserId       int
		Username     string
		RecordCount  int64
		RequestCount int64
		TotalQuota   int64
		LatestAt     int64
	}
	var quotaRows []quotaOrphanRow
	if err := DB.Model(&QuotaData{}).
		Select("user_id, MAX(username) AS username, COUNT(*) AS record_count, COALESCE(SUM(count), 0) AS request_count, COALESCE(SUM(quota), 0) AS total_quota, COALESCE(MAX(created_at), 0) AS latest_at").
		Where("user_id > 0 AND user_id NOT IN (?)", activeUserIDsSubQuery(DB)).
		Group("user_id").
		Scan(&quotaRows).Error; err != nil {
		return nil, err
	}
	for _, row := range quotaRows {
		entry := ensureUser(row.UserId)
		if entry.Username == "" && strings.TrimSpace(row.Username) != "" {
			entry.Username = strings.TrimSpace(row.Username)
		}
		entry.QuotaDataRecords += row.RecordCount
		entry.QuotaDataRequests += row.RequestCount
		entry.BilledQuota += row.TotalQuota
		updateLatest(entry, row.LatestAt)
	}

	type countAggRow struct {
		UserId      int
		RecordCount int64
		LatestAt    int64
	}
	var userSubRows []countAggRow
	if err := DB.Model(&UserSubscription{}).
		Select("user_id, COUNT(*) AS record_count, COALESCE(MAX(start_time), 0) AS latest_at").
		Where("user_id > 0 AND user_id NOT IN (?)", activeUserIDsSubQuery(DB)).
		Group("user_id").
		Scan(&userSubRows).Error; err != nil {
		return nil, err
	}
	for _, row := range userSubRows {
		entry := ensureUser(row.UserId)
		entry.UserSubscriptions += row.RecordCount
		updateLatest(entry, row.LatestAt)
	}

	var redemptionRows []countAggRow
	if err := DB.Model(&Redemption{}).
		Select("used_user_id AS user_id, COUNT(*) AS record_count, COALESCE(MAX(redeemed_time), 0) AS latest_at").
		Where("status = ? AND used_user_id > 0 AND used_user_id NOT IN (?)", common.RedemptionCodeStatusUsed, activeUserIDsSubQuery(DB)).
		Group("used_user_id").
		Scan(&redemptionRows).Error; err != nil {
		return nil, err
	}
	for _, row := range redemptionRows {
		entry := ensureUser(row.UserId)
		entry.UsedRedemptions += row.RecordCount
		updateLatest(entry, row.LatestAt)
	}

	var checkinRows []countAggRow
	if err := DB.Model(&Checkin{}).
		Select("user_id, COUNT(*) AS record_count, COALESCE(MAX(created_at), 0) AS latest_at").
		Where("user_id > 0 AND user_id NOT IN (?)", activeUserIDsSubQuery(DB)).
		Group("user_id").
		Scan(&checkinRows).Error; err != nil {
		return nil, err
	}
	for _, row := range checkinRows {
		entry := ensureUser(row.UserId)
		entry.Checkins += row.RecordCount
		updateLatest(entry, row.LatestAt)
	}

	userIDs := make([]int, 0, len(userMap))
	for uid := range userMap {
		userIDs = append(userIDs, uid)
	}
	if len(userIDs) > 0 {
		var softDeletedUsers []User
		if err := DB.Unscoped().
			Select("id, username, display_name").
			Where("id IN ? AND deleted_at IS NOT NULL", userIDs).
			Find(&softDeletedUsers).Error; err == nil {
			for _, deletedUser := range softDeletedUsers {
				if entry, ok := userMap[deletedUser.Id]; ok {
					entry.SoftDeleted = true
					if strings.TrimSpace(deletedUser.Username) != "" {
						entry.Username = deletedUser.Username
					}
					entry.DisplayName = deletedUser.DisplayName
				}
			}
		}
	}

	summary := ProfitDeletedUserOrphanSummary{
		UserCount: len(userMap),
	}
	users := make([]ProfitDeletedUserOrphanUserItem, 0, len(userMap))
	for _, entry := range userMap {
		_, billedLocal := quotaToUSDAndLocal(entry.BilledQuota, currency)
		entry.BilledLocal = roundMoney(billedLocal)
		entry.CompletedTopUpMoney = roundMoney(entry.CompletedTopUpMoney)
		entry.CompletedSubMoney = roundMoney(entry.CompletedSubMoney)
		entry.TotalRecords = entry.TopUpOrders +
			entry.SubscriptionOrders +
			entry.QuotaDataRecords +
			entry.UserSubscriptions +
			entry.UsedRedemptions +
			entry.Checkins

		summary.TopUpOrders += entry.TopUpOrders
		summary.CompletedTopUpOrders += entry.CompletedTopUpOrders
		summary.CompletedTopUpMoney += entry.CompletedTopUpMoney
		summary.SubscriptionOrders += entry.SubscriptionOrders
		summary.CompletedSubOrders += entry.CompletedSubOrders
		summary.CompletedSubMoney += entry.CompletedSubMoney
		summary.QuotaDataRecords += entry.QuotaDataRecords
		summary.QuotaDataRequests += entry.QuotaDataRequests
		summary.BilledQuota += entry.BilledQuota
		summary.UserSubscriptions += entry.UserSubscriptions
		summary.UsedRedemptions += entry.UsedRedemptions
		summary.Checkins += entry.Checkins
		summary.TotalRecords += entry.TotalRecords
		users = append(users, *entry)
	}
	billedUSD, billedLocal := quotaToUSDAndLocal(summary.BilledQuota, currency)
	summary.BilledUSD = roundMoney(billedUSD)
	summary.BilledLocal = roundMoney(billedLocal)
	summary.CompletedTopUpMoney = roundMoney(summary.CompletedTopUpMoney)
	summary.CompletedSubMoney = roundMoney(summary.CompletedSubMoney)

	slices.SortFunc(users, func(left, right ProfitDeletedUserOrphanUserItem) int {
		if res := cmp.Compare(right.LatestActivityAt, left.LatestActivityAt); res != 0 {
			return res
		}
		leftImpact := left.CompletedTopUpMoney + left.CompletedSubMoney + left.BilledLocal
		rightImpact := right.CompletedTopUpMoney + right.CompletedSubMoney + right.BilledLocal
		if res := cmp.Compare(rightImpact, leftImpact); res != 0 {
			return res
		}
		return cmp.Compare(left.UserId, right.UserId)
	})

	return &ProfitDeletedUserRecordsPreview{
		Currency: currency,
		Summary:  summary,
		Users:    users,
	}, nil
}

func CleanupProfitDeletedUserRecords(req ProfitDeletedUserCleanupRequest) (*ProfitDeletedUserCleanupResult, error) {
	if DB == nil {
		return nil, errors.New("database is not initialized")
	}
	if req.UserId < 0 {
		return nil, common.NewMessage("Invalid user ID")
	}
	includeTopUps := boolValueOrDefault(req.IncludeTopUps, true)
	includeSubOrders := boolValueOrDefault(req.IncludeSubscriptionOrders, true)
	includeQuotaData := boolValueOrDefault(req.IncludeQuotaData, true)
	includeUserSubs := boolValueOrDefault(req.IncludeUserSubscriptions, true)
	includeUsedRedemptions := boolValueOrDefault(req.IncludeUsedRedemptions, true)
	includeCheckins := boolValueOrDefault(req.IncludeCheckins, true)
	if !includeTopUps && !includeSubOrders && !includeQuotaData && !includeUserSubs && !includeUsedRedemptions && !includeCheckins {
		return nil, common.NewMessage("Select at least one record category to clean up")
	}

	result := &ProfitDeletedUserCleanupResult{
		TargetUserId: req.UserId,
	}
	err := DB.Transaction(func(tx *gorm.DB) error {
		if req.UserId > 0 {
			var activeCount int64
			if err := tx.Session(&gorm.Session{NewDB: true}).
				Unscoped().
				Model(&User{}).
				Where("id = ? AND deleted_at IS NULL", req.UserId).
				Count(&activeCount).Error; err != nil {
				return err
			}
			if activeCount > 0 {
				return common.NewMessage("Cannot clean up records for an active user")
			}
		}

		if includeSubOrders {
			mirroredSubQuery := applyDeletedUserScope(
				tx.Session(&gorm.Session{NewDB: true}).
					Model(&SubscriptionOrder{}).
					Select("trade_no").
					Where("trade_no IS NOT NULL AND trade_no != ''"),
				tx, req.UserId, "user_id",
			)
			if err := applyDeletedUserScope(
				tx.Session(&gorm.Session{NewDB: true}).
					Where("trade_no IS NOT NULL AND trade_no != '' AND trade_no IN (?)", mirroredSubQuery),
				tx, req.UserId, "user_id",
			).Delete(&TopUp{}).Error; err != nil {
				return err
			}
			subRes := applyDeletedUserScope(tx.Session(&gorm.Session{NewDB: true}), tx, req.UserId, "user_id").
				Delete(&SubscriptionOrder{})
			if subRes.Error != nil {
				return subRes.Error
			}
			result.SubOrdersDeleted = subRes.RowsAffected
		}

		if includeTopUps {
			topUpQuery := applyDeletedUserScope(tx.Session(&gorm.Session{NewDB: true}), tx, req.UserId, "user_id")
			if !includeSubOrders {
				topUpQuery = topUpQuery.Where(
					"(trade_no IS NULL OR trade_no = '' OR trade_no NOT IN (?))",
					subscriptionOrderTradeNosSubQuery(tx),
				)
			}
			topUpRes := topUpQuery.Delete(&TopUp{})
			if topUpRes.Error != nil {
				return topUpRes.Error
			}
			result.TopUpsDeleted = topUpRes.RowsAffected
		}

		if includeQuotaData {
			quotaRes := applyDeletedUserScope(tx.Session(&gorm.Session{NewDB: true}), tx, req.UserId, "user_id").
				Delete(&QuotaData{})
			if quotaRes.Error != nil {
				return quotaRes.Error
			}
			result.QuotaDataDeleted = quotaRes.RowsAffected
		}

		if includeUserSubs {
			userSubRes := applyDeletedUserScope(tx.Session(&gorm.Session{NewDB: true}), tx, req.UserId, "user_id").
				Delete(&UserSubscription{})
			if userSubRes.Error != nil {
				return userSubRes.Error
			}
			result.UserSubsDeleted = userSubRes.RowsAffected
		}

		if includeUsedRedemptions {
			redemptionRes := applyDeletedUserScope(
				tx.Session(&gorm.Session{NewDB: true}).Where("status = ?", common.RedemptionCodeStatusUsed),
				tx, req.UserId, "used_user_id",
			).Delete(&Redemption{})
			if redemptionRes.Error != nil {
				return redemptionRes.Error
			}
			result.RedemptionsDeleted = redemptionRes.RowsAffected
		}

		if includeCheckins {
			checkinRes := applyDeletedUserScope(tx.Session(&gorm.Session{NewDB: true}), tx, req.UserId, "user_id").
				Delete(&Checkin{})
			if checkinRes.Error != nil {
				return checkinRes.Error
			}
			result.CheckinsDeleted = checkinRes.RowsAffected
		}

		return nil
	})
	if err != nil {
		return nil, err
	}

	result.TotalDeleted = result.TopUpsDeleted +
		result.SubOrdersDeleted +
		result.QuotaDataDeleted +
		result.UserSubsDeleted +
		result.RedemptionsDeleted +
		result.CheckinsDeleted
	return result, nil
}
