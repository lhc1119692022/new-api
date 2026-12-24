package controller

import (
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
)

func GetUpstreamBalanceOverview(c *gin.Context) {
	overview, err := service.BuildUpstreamBalanceOverview()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, overview)
}

func RefreshUpstreamBalances(c *gin.Context) {
	var req struct {
		SiteKey    string `json:"site_key"`
		ChannelID  int    `json:"channel_id"`
		SendAlerts bool   `json:"send_alerts"`
	}
	if c.Request.Body != nil {
		if err := common.DecodeJsonBody(c.Request.Body, &req); err != nil && err != io.EOF {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
			return
		}
	}
	summary, err := service.RefreshUpstreamBalances(c.Request.Context(), service.UpstreamBalanceRefreshOptions{
		SiteKey:    strings.TrimSpace(req.SiteKey),
		ChannelID:  req.ChannelID,
		SendAlerts: req.SendAlerts,
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	overview, err := service.BuildUpstreamBalanceOverview()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{
		"summary":  summary,
		"overview": overview,
	})
}

func GetUpstreamBalanceSettings(c *gin.Context) {
	common.ApiSuccess(c, operation_setting.GetUpstreamBalanceSettingSnapshot().Redacted())
}

func UpdateUpstreamBalanceSettings(c *gin.Context) {
	existing := operation_setting.GetUpstreamBalanceSettingSnapshot()
	req := operation_setting.UpstreamBalanceSetting{
		CheckIntervalMinutes: existing.CheckIntervalMinutes,
		AlertCooldownMinutes: existing.AlertCooldownMinutes,
	}
	if err := common.DecodeJsonBody(c.Request.Body, &req); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	if err := req.Validate(); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, err)
		return
	}
	merged := req.MergeSecrets(existing).Normalized()
	resetSites, resetChannels, expected := collectManualBalanceResets(existing, req, merged)
	optionMap, err := merged.ToOptionMap()
	if err != nil {
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to save configuration"))
		return
	}
	if err := model.UpdateUpstreamBalanceOptions(existing, optionMap, resetSites, resetChannels, expected); err != nil {
		if errors.Is(err, model.ErrManualVersion) {
			common.ApiErrorStatus(c, http.StatusConflict, common.NewMessage("Manual balance changed. Reload and confirm the current balance."))
		} else {
			common.ApiError(c, err)
		}
		return
	}
	model.ClearManualSpentCache()
	model.ReconcileManualBalances()
	recordManageAudit(c, "option.upstream_balance_update", map[string]any{
		"enabled":                merged.Enabled,
		"check_interval_minutes": merged.CheckIntervalMinutes,
		"alert_cooldown_minutes": merged.AlertCooldownMinutes,
		"site_configs":           len(merged.Sites),
		"channel_configs":        len(merged.Channels),
		"manual_site_resets":     len(resetSites),
		"manual_channel_resets":  resetChannels,
	})
	overview, err := service.BuildUpstreamBalanceOverview()
	if err != nil {
		common.ApiSuccess(c, operation_setting.GetUpstreamBalanceSettingSnapshot().Redacted())
		return
	}
	common.ApiSuccess(c, overview)
}

func TestUpstreamBalanceAlertEmail(c *gin.Context) {
	var req struct {
		NotifyEmails *string `json:"notify_emails"`
	}
	if c.Request.Body != nil {
		if err := common.DecodeJsonBody(c.Request.Body, &req); err != nil && err != io.EOF {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
			return
		}
	}
	notifyEmails := operation_setting.GetUpstreamBalanceSettingSnapshot().NotifyEmails
	if req.NotifyEmails != nil {
		notifyEmails = *req.NotifyEmails
	}
	userID := c.GetInt("id")
	if err := service.SendUpstreamBalanceTestEmail(notifyEmails, userID); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "option.upstream_balance_test_email", map[string]any{
		"custom_recipients": strings.TrimSpace(notifyEmails) != "",
	})
	common.ApiSuccessT(c, "Test alert email sent", nil)
}

func sameOptionalFloat(left, right *float64) bool {
	if left == nil || right == nil {
		return left == right
	}
	return *left == *right
}

func collectManualBalanceResets(
	existing operation_setting.UpstreamBalanceSetting,
	req operation_setting.UpstreamBalanceSetting,
	merged operation_setting.UpstreamBalanceSetting,
) (resetSites []string, resetChannels []string, expected map[string]string) {
	expected = make(map[string]string)
	reqSites := make(map[string]operation_setting.UpstreamBalanceSiteConfig, len(req.Sites))
	for rawKey, site := range req.Sites {
		reqSites[operation_setting.NormalizeUpstreamSiteKey(rawKey)] = site
	}
	seenSites := make(map[string]struct{}, len(existing.Sites)+len(merged.Sites))
	for key := range existing.Sites {
		seenSites[key] = struct{}{}
	}
	for key := range merged.Sites {
		seenSites[key] = struct{}{}
	}
	for key := range seenSites {
		prevSite := existing.Sites[key]
		nextSite := merged.Sites[key]
		prevActive := operation_setting.IsSiteManualBalanceActive(prevSite)
		nextActive := operation_setting.IsSiteManualBalanceActive(nextSite)
		if reqSites[key].ResetManualSpent ||
			!sameOptionalFloat(prevSite.ManualBalanceCNY, nextSite.ManualBalanceCNY) ||
			(prevActive && !nextActive) {
			resetSites = append(resetSites, key)
			if prevActive || reqSites[key].ExpectedManualVersion != "" {
				expected["site:"+key] = reqSites[key].ExpectedManualVersion
			}
		}
	}

	reqChannels := make(map[string]operation_setting.UpstreamBalanceChannelConfig, len(req.Channels))
	for rawID, ch := range req.Channels {
		id, _ := strconv.Atoi(strings.TrimSpace(rawID))
		reqChannels[strconv.Itoa(id)] = ch
	}
	seenChannels := make(map[string]struct{}, len(existing.Channels)+len(merged.Channels))
	for id := range existing.Channels {
		seenChannels[id] = struct{}{}
	}
	for id := range merged.Channels {
		seenChannels[id] = struct{}{}
	}
	for id := range seenChannels {
		prevCh := existing.Channels[id]
		nextCh := merged.Channels[id]
		prevActive := operation_setting.IsChannelManualBalanceActive(operation_setting.UpstreamBalanceSiteConfig{}, prevCh)
		nextActive := operation_setting.IsChannelManualBalanceActive(operation_setting.UpstreamBalanceSiteConfig{}, nextCh)
		if reqChannels[id].ResetManualSpent ||
			!sameOptionalFloat(prevCh.ManualBalanceCNY, nextCh.ManualBalanceCNY) ||
			(prevActive && !nextActive) {
			resetChannels = append(resetChannels, id)
			if prevActive || reqChannels[id].ExpectedManualVersion != "" {
				expected["channel:"+id] = reqChannels[id].ExpectedManualVersion
			}
		}
	}
	return resetSites, resetChannels, expected
}
