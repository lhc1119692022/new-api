package controller

import (
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
)

func resolveProfitTimeRange(c *gin.Context) (int64, int64, string, string, bool) {
	now := time.Now()
	loc, err := time.LoadLocation("Asia/Shanghai")
	if err != nil || loc == nil {
		loc = time.FixedZone("CST", 8*3600)
	}
	nowLocal := now.In(loc)
	todayStart := time.Date(nowLocal.Year(), nowLocal.Month(), nowLocal.Day(), 0, 0, 0, 0, loc)

	startRaw := c.Query("start_timestamp")
	endRaw := c.Query("end_timestamp")
	if startRaw != "" || endRaw != "" {
		startTs, startErr := strconv.ParseInt(startRaw, 10, 64)
		endTs, endErr := strconv.ParseInt(endRaw, 10, 64)
		if startErr != nil || endErr != nil || startTs <= 0 || endTs <= 0 || endTs < startTs {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid time range"))
			return 0, 0, "", "", false
		}
		const maxRangeSeconds = int64(366 * 24 * 3600)
		if endTs-startTs > maxRangeSeconds {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Time range cannot exceed 366 days"))
			return 0, 0, "", "", false
		}
		bucketUnit := "day"
		if endTs-startTs <= 48*3600 {
			bucketUnit = "hour"
		}
		return startTs, endTs, "custom", bucketUnit, true
	}

	if rangeRaw := strings.ToLower(strings.TrimSpace(c.Query("range"))); rangeRaw != "" {
		switch rangeRaw {
		case "today":
			return todayStart.Unix(), now.Unix(), "today", "hour", true
		case "24h":
			endHour := time.Date(nowLocal.Year(), nowLocal.Month(), nowLocal.Day(), nowLocal.Hour(), 0, 0, 0, loc)
			startHour := endHour.Add(-23 * time.Hour)
			return startHour.Unix(), now.Unix(), "24h", "hour", true
		case "7d":
			return todayStart.AddDate(0, 0, -6).Unix(), now.Unix(), "7d", "day", true
		case "14d":
			return todayStart.AddDate(0, 0, -13).Unix(), now.Unix(), "14d", "day", true
		case "30d":
			return todayStart.AddDate(0, 0, -29).Unix(), now.Unix(), "30d", "day", true
		case "90d":
			return todayStart.AddDate(0, 0, -89).Unix(), now.Unix(), "90d", "day", true
		default:
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
			return 0, 0, "", "", false
		}
	}

	days := 30
	if daysRaw := c.Query("days"); daysRaw != "" {
		parsed, err := strconv.Atoi(daysRaw)
		if err != nil || parsed < 1 || parsed > 366 {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
			return 0, 0, "", "", false
		}
		days = parsed
	}
	startDay := todayStart.AddDate(0, 0, -(days - 1))
	if days == 1 {
		return startDay.Unix(), now.Unix(), "today", "hour", true
	}
	return startDay.Unix(), now.Unix(), strconv.Itoa(days) + "d", "day", true
}

func GetProfitAnalytics(c *gin.Context) {
	startTs, endTs, rangeKey, bucketUnit, ok := resolveProfitTimeRange(c)
	if !ok {
		return
	}
	limit := 50
	if limitRaw := c.Query("order_limit"); limitRaw != "" {
		if parsed, err := strconv.Atoi(limitRaw); err == nil && parsed > 0 && parsed <= 200 {
			limit = parsed
		}
	}
	var excludeAdmins *bool
	if raw := strings.TrimSpace(c.Query("exclude_admins")); raw != "" {
		parsed, err := strconv.ParseBool(raw)
		if err != nil {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
			return
		}
		excludeAdmins = &parsed
	}
	report, err := model.GetProfitAnalytics(startTs, endTs, model.ProfitAnalyticsOptions{
		RecentOrderLimit:  limit,
		ExcludeAdminUsers: excludeAdmins,
		RangeKey:          rangeKey,
		BucketUnit:        bucketUnit,
		UserSearch:        c.Query("user_search"),
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, report)
}

func GetProfitAnalyticsSettings(c *gin.Context) {
	common.ApiSuccess(c, operation_setting.GetProfitAnalyticsSettingSnapshot())
}

func UpdateProfitAnalyticsSettings(c *gin.Context) {
	var req struct {
		operation_setting.ProfitAnalyticsSetting
		OperatingOnly bool `json:"operating_only"`
	}
	req.ExcludeAdminUsers = operation_setting.GetProfitAnalyticsSettingSnapshot().ExcludeAdminUsers
	if err := common.DecodeJsonBody(c.Request.Body, &req); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	if err := req.Validate(); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, err)
		return
	}
	normalized := req.Normalized()
	optionMap, err := normalized.ToOptionMap()
	if err != nil {
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to save configuration"))
		return
	}
	if req.OperatingOnly {
		// Never replace the latest channel settings with a stale analytics tab.
		delete(optionMap, "profit_analytics_setting.channel_costs")
		delete(optionMap, "profit_analytics_setting.route_costs")
		delete(optionMap, "profit_analytics_setting.default_cost_ratio")
	}
	if err := model.UpdateOptionsBulk(optionMap); err != nil {
		common.ApiError(c, err)
		return
	}
	normalized = operation_setting.GetProfitAnalyticsSettingSnapshot()
	recordManageAudit(c, "option.profit_analytics_update", map[string]any{
		"exclude_admin_users": normalized.ExcludeAdminUsers,
		"default_cost_ratio":  normalized.DefaultCostRatio,
		"payment_fee_rate":    normalized.PaymentFeeRate,
		"channel_overrides":   len(normalized.ChannelCosts),
		"extra_fixed_costs":   len(normalized.ExtraFixedCosts),
	})
	common.ApiSuccess(c, normalized)
}

func GetProfitDeletedUserRecords(c *gin.Context) {
	preview, err := model.GetProfitDeletedUserRecordsPreview()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, preview)
}

func CleanupProfitDeletedUserRecords(c *gin.Context) {
	var req model.ProfitDeletedUserCleanupRequest
	if c.Request.Body != nil {
		if err := common.DecodeJsonBody(c.Request.Body, &req); err != nil && !errors.Is(err, io.EOF) {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
			return
		}
	}
	result, err := model.CleanupProfitDeletedUserRecords(req)
	if err != nil {
		var msgErr *common.Message
		if errors.As(err, &msgErr) {
			common.ApiErrorStatus(c, http.StatusBadRequest, msgErr)
			return
		}
		common.ApiError(c, err)
		return
	}
	recordManageAuditFor(c, result.TargetUserId, "profit.deleted_user_records_cleanup", map[string]any{
		"target_user_id":              result.TargetUserId,
		"topups_deleted":              result.TopUpsDeleted,
		"subscription_orders_deleted": result.SubOrdersDeleted,
		"quota_data_deleted":          result.QuotaDataDeleted,
		"user_subscriptions_deleted":  result.UserSubsDeleted,
		"used_redemptions_deleted":    result.RedemptionsDeleted,
		"checkins_deleted":            result.CheckinsDeleted,
		"total_deleted":               result.TotalDeleted,
	})
	common.ApiSuccess(c, result)
}
