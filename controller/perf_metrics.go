package controller

import (
	"cmp"
	"math"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"github.com/gin-gonic/gin"
	"github.com/samber/lo"
)

func usablePerfMetricGroups(c *gin.Context) []string {
	userGroup := common.GetContextKeyString(c, constant.ContextKeyUserGroup)
	usableGroups := service.GetUserUsableGroups(userGroup)
	// A non-nil empty list restricts the metrics query to zero groups.
	groups := make([]string, 0, len(usableGroups))
	for group := range usableGroups {
		if group == "auto" || ratio_setting.ContainsGroupRatio(group) {
			groups = append(groups, group)
		}
	}
	return groups
}

func GetPerfMetricsSummary(c *gin.Context) {
	groups := usablePerfMetricGroups(c)
	if selectedGroup := strings.TrimSpace(c.Query("group")); selectedGroup != "" && selectedGroup != "auto" {
		if slices.Contains(groups, selectedGroup) {
			groups = []string{selectedGroup}
		} else {
			groups = []string{}
		}
	}
	getPerfMetricsSummary(c, groups, true)
}

func GetDashboardPerfMetricsSummary(c *gin.Context) {
	getPerfMetricsSummary(c, append(lo.Keys(ratio_setting.GetGroupRatioCopy()), "auto"), false)
}

func getPerfMetricsSummary(c *gin.Context, groups []string, bestGroupPerModel bool) {
	hours := 24
	if rawHours := c.Query("hours"); rawHours != "" {
		if parsed, err := strconv.Atoi(rawHours); err == nil {
			hours = parsed
		}
	}

	recentModels := c.QueryArray("recent_model")
	if len(recentModels) > perfmetrics.MaxRecentModels {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	var (
		result perfmetrics.SummaryAllResult
		err    error
	)
	if bestGroupPerModel {
		result, err = perfmetrics.QuerySummaryAllBestGroup(hours, groups, recentModels...)
	} else {
		result, err = perfmetrics.QuerySummaryAll(hours, groups, recentModels...)
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"success": false,
			"message": err.Error(),
		})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    result,
	})
}

type groupChannelStatusSummary struct {
	TotalGroups       int     `json:"total_groups"`
	OperationalGroups int     `json:"operational_groups"`
	DegradedGroups    int     `json:"degraded_groups"`
	OutageGroups      int     `json:"outage_groups"`
	IdleGroups        int     `json:"idle_groups"`
	TotalRequests     int64   `json:"total_requests"`
	SuccessRate       float64 `json:"success_rate"`
	AvgLatencyMs      int64   `json:"avg_latency_ms"`
	AvgTtftMs         int64   `json:"avg_ttft_ms"`
	AvgTps            float64 `json:"avg_tps"`
	TpsInsufficient   bool    `json:"tps_insufficient,omitempty"`
}

type groupChannelStatusItem struct {
	Group             string                         `json:"group"`
	Description       string                         `json:"description"`
	Ratio             float64                        `json:"ratio"`
	IsAuto            bool                           `json:"is_auto,omitempty"`
	Status            string                         `json:"status"`
	Capabilities      []string                       `json:"capabilities"`
	Vendors           []string                       `json:"vendors,omitempty"`
	MediaOnly         bool                           `json:"media_only,omitempty"`
	MetricFocus       string                         `json:"metric_focus"`
	EnabledModels     int                            `json:"enabled_models"`
	HasActiveChannels bool                           `json:"has_active_channels"`
	RequestCount      int64                          `json:"request_count"`
	SuccessCount      int64                          `json:"success_count"`
	SuccessRate       float64                        `json:"success_rate"`
	AvgLatencyMs      int64                          `json:"avg_latency_ms"`
	LastLatencyMs     int64                          `json:"last_latency_ms,omitempty"`
	LastSampleAt      int64                          `json:"last_sample_at,omitempty"`
	AvgTtftMs         int64                          `json:"avg_ttft_ms"`
	AvgTps            float64                        `json:"avg_tps"`
	TpsInsufficient   bool                           `json:"tps_insufficient,omitempty"`
	CacheHitRate      *float64                       `json:"cache_hit_rate,omitempty"`
	Series            []perfmetrics.GroupBucketPoint `json:"series"`
	TopModels         []perfmetrics.GroupModelMetric `json:"top_models"`
	RecentProbe       *perfmetrics.GroupProbeSummary `json:"recent_probe,omitempty"`
}

type groupChannelStatusVendor struct {
	Name string `json:"name"`
	Icon string `json:"icon,omitempty"`
}

type groupChannelStatusResponse struct {
	WindowHours        int                        `json:"window_hours"`
	WindowStart        int64                      `json:"window_start"`
	WindowEnd          int64                      `json:"window_end"`
	BucketSeconds      int64                      `json:"bucket_seconds"`
	ModelBucketSeconds int64                      `json:"model_bucket_seconds,omitempty"`
	Summary            groupChannelStatusSummary  `json:"summary"`
	Groups             []groupChannelStatusItem   `json:"groups"`
	Vendors            []groupChannelStatusVendor `json:"vendors,omitempty"`
	CustomOrder        []string                   `json:"custom_order,omitempty"`
}

func sortGroupChannelStatusItems(items []groupChannelStatusItem, customOrder []string) {
	orderIndex := make(map[string]int, len(customOrder))
	for idx, groupName := range customOrder {
		orderIndex[groupName] = idx
	}
	slices.SortFunc(items, func(left, right groupChannelStatusItem) int {
		leftIdx, leftPinned := orderIndex[left.Group]
		rightIdx, rightPinned := orderIndex[right.Group]
		if leftPinned && rightPinned {
			return cmp.Compare(leftIdx, rightIdx)
		}
		if leftPinned {
			return -1
		}
		if rightPinned {
			return 1
		}
		if left.Group == "default" && right.Group != "default" {
			return -1
		}
		if right.Group == "default" && left.Group != "default" {
			return 1
		}
		if left.RequestCount != right.RequestCount {
			return cmp.Compare(right.RequestCount, left.RequestCount)
		}
		return cmp.Compare(left.Group, right.Group)
	})
}

const (
	groupStatusOperationalMinRate = 95.0
	groupStatusOutageMaxRate      = 30.0
	groupStatusMinOutageSamples   = int64(3)
)

func classifyGroupChannelStatus(
	hasActiveChannels bool,
	requestCount int64,
	successRate float64,
	series []perfmetrics.GroupBucketPoint,
	bucketSeconds int64,
	probe *perfmetrics.GroupProbeSummary,
) string {
	if !hasActiveChannels {
		return "outage"
	}
	if requestCount > 0 {
		safeBucket := bucketSeconds
		if safeBucket <= 0 {
			safeBucket = 3600
		}
		nonEmpty := make([]perfmetrics.GroupBucketPoint, 0, len(series))
		for _, point := range series {
			if point.RequestCount > 0 {
				nonEmpty = append(nonEmpty, point)
			}
		}

		effectiveReq := requestCount
		effectiveRate := successRate
		if len(nonEmpty) > 0 {
			latest := nonEmpty[len(nonEmpty)-1]
			latestRate := float64(latest.SuccessCount) / float64(latest.RequestCount) * 100

			recentReq := latest.RequestCount
			recentSuccess := latest.SuccessCount
			recentBuckets := 1
			maxSpan := max(safeBucket*3, 3*3600)
			for idx := len(nonEmpty) - 2; idx >= 0 && recentBuckets < perfmetrics.RecentHealthBuckets && recentReq < groupStatusMinOutageSamples; idx-- {
				point := nonEmpty[idx]
				if latest.Ts-point.Ts > maxSpan {
					break
				}
				recentReq += point.RequestCount
				recentSuccess += point.SuccessCount
				recentBuckets++
			}
			recentRate := float64(recentSuccess) / float64(recentReq) * 100

			if latestRate >= groupStatusOperationalMinRate {
				if latest.RequestCount >= groupStatusMinOutageSamples ||
					(recentRate >= groupStatusOperationalMinRate && (recentReq >= groupStatusMinOutageSamples || successRate >= groupStatusOperationalMinRate || recentBuckets >= 2)) {
					return "operational"
				}
				return "degraded"
			}

			if probe != nil && probe.RecentSamples > 0 && probe.Success && probe.LastTestedAt >= latest.Ts+safeBucket {
				if probe.RecentSuccessRate >= 90 {
					return "operational"
				}
				return "degraded"
			}

			effectiveReq = recentReq
			effectiveRate = recentRate
		}

		if effectiveRate >= groupStatusOperationalMinRate {
			return "operational"
		}
		if effectiveRate >= groupStatusOutageMaxRate {
			return "degraded"
		}
		if effectiveReq >= groupStatusMinOutageSamples || (probe != nil && probe.RecentSamples > 0 && !probe.Success) {
			return "outage"
		}
		return "degraded"
	}
	if probe != nil && probe.RecentSamples > 0 {
		if probe.Success && probe.RecentSuccessRate >= 90 {
			return "operational"
		}
		if probe.Success || probe.RecentSuccessRate >= groupStatusOutageMaxRate {
			return "degraded"
		}
		return "outage"
	}
	return "idle"
}

func GetPerfMetricsGroups(c *gin.Context) {
	hours := 24
	if rawHours := c.Query("hours"); rawHours != "" {
		if parsed, err := strconv.Atoi(rawHours); err == nil && parsed > 0 {
			hours = min(parsed, 24*30)
		}
	}

	userGroup := common.GetContextKeyString(c, constant.ContextKeyUserGroup)
	if userGroup == "" {
		if userID := c.GetInt("id"); userID > 0 {
			userGroup, _ = model.GetUserGroup(userID, false)
		}
	}
	usableGroups := service.GetUserUsableGroups(userGroup)
	groupRatios := ratio_setting.GetGroupRatioCopy()

	visibleGroups := make([]string, 0, len(usableGroups))
	for groupName := range usableGroups {
		if ratio_setting.IsUserManagementGroup(groupName) {
			continue
		}
		if groupName == "auto" {
			visibleGroups = append(visibleGroups, groupName)
			continue
		}
		if _, ok := groupRatios[groupName]; ok {
			visibleGroups = append(visibleGroups, groupName)
		}
	}

	enabledCounts, err := model.GetEnabledModelCountsByGroup(visibleGroups)
	if err != nil {
		enabledCounts = map[string]int{}
	}
	enabledModelsByGroup, enabledModelsErr := model.GetEnabledModelsByGroup(visibleGroups)
	if enabledModelsErr != nil {
		enabledModelsByGroup = map[string][]string{}
	} else {
		var changed bool
		enabledModelsByGroup, changed = filterHiddenModelsByGroup(enabledModelsByGroup)
		if changed {
			enabledCounts = make(map[string]int, len(enabledModelsByGroup))
			for groupName, models := range enabledModelsByGroup {
				enabledCounts[groupName] = len(models)
			}
		}
	}

	// Derive auto from eligible routes, using the same filtered catalog as the
	// individual groups. A group can be visible without being an auto candidate.
	if enabledModelsErr == nil && slices.Contains(visibleGroups, "auto") && len(enabledModelsByGroup["auto"]) == 0 {
		var candidates []string
		for _, group := range service.GetUserAutoGroup(userGroup) {
			candidates = append(candidates, enabledModelsByGroup[group]...)
		}
		enabledModelsByGroup["auto"] = lo.Uniq(candidates)
		enabledCounts["auto"] = len(enabledModelsByGroup["auto"])
	}

	allModelNameSet := make(map[string]struct{})
	for _, models := range enabledModelsByGroup {
		for _, modelName := range models {
			if modelName != "" {
				allModelNameSet[modelName] = struct{}{}
			}
		}
	}

	var allowedModelsByGroup map[string][]string
	if enabledModelsErr == nil {
		allowedModelsByGroup = enabledModelsByGroup
	}
	modelSlots := 0
	if c.Query("include_models") == "true" && allowedModelsByGroup != nil {
		modelSlots = 24
	}
	metricsResult, err := perfmetrics.QueryGroupStatusWithModelHistory(hours, visibleGroups, allowedModelsByGroup, modelSlots)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"success": false,
			"message": err.Error(),
		})
		return
	}

	for _, snap := range metricsResult.Groups {
		for _, topModel := range snap.TopModels {
			if topModel.ModelName != "" {
				allModelNameSet[topModel.ModelName] = struct{}{}
			}
		}
	}
	allModelNames := make([]string, 0, len(allModelNameSet))
	for modelName := range allModelNameSet {
		allModelNames = append(allModelNames, modelName)
	}
	capabilityHints := model.GetModelCapabilityHintsByNames(allModelNames)

	items := make([]groupChannelStatusItem, 0, len(visibleGroups))
	allVendorIcons := make(map[string]string)
	vendorOrder := console_setting.GetPricingFilterOrder().Vendors
	summary := groupChannelStatusSummary{}
	var weightedLatency int64
	var weightedTtft int64
	var ttftWeight int64
	var tpsWeighted float64
	var tpsWeight int64
	var totalSuccess int64

	for _, groupName := range visibleGroups {
		snap, hasSnap := metricsResult.Groups[groupName]
		enabledModels := enabledCounts[groupName]
		isAuto := groupName == "auto"
		if isAuto && !hasSnap && enabledModels == 0 {
			continue
		}
		hasActiveChannels := enabledModels > 0
		var probe *perfmetrics.GroupProbeSummary
		if allowedModelsByGroup != nil {
			probe = perfmetrics.GetGroupProbeSummaryForModels(groupName, allowedModelsByGroup[groupName])
		} else {
			probe = perfmetrics.GetGroupProbeSummary(groupName)
		}
		if !hasActiveChannels && snap.RequestCount == 0 && probe == nil {
			continue
		}

		desc := usableGroups[groupName]
		if desc == "" && isAuto {
			desc = setting.GetUsableGroupDescription("auto")
		}
		ratio := 0.0
		if !isAuto {
			ratio = service.GetUserGroupRatio(userGroup, groupName)
		}
		status := classifyGroupChannelStatus(hasActiveChannels, snap.RequestCount, snap.SuccessRate, snap.Series, metricsResult.BucketSeconds, probe)

		series := snap.Series
		if series == nil {
			series = []perfmetrics.GroupBucketPoint{}
		}
		topModels := snap.TopModels
		if topModels == nil {
			topModels = []perfmetrics.GroupModelMetric{}
		}
		if modelSlots > 0 {
			topModels = completeGroupModels(topModels, allowedModelsByGroup[groupName], metricsResult.BucketSeconds)
		}
		for idx := range topModels {
			metric := &topModels[idx]
			hint, ok := capabilityHints[metric.ModelName]
			if !ok || (hint.Tags == "" && len(hint.Endpoints) == 0) {
				metric.TaskMetrics = nil
				continue
			}
			modelCaps := perfmetrics.ClassifyModelCapabilities(topModels[idx].ModelName, hint.Tags, hint.Endpoints)
			if len(modelCaps) == 0 {
				continue
			}
			if modelSlots > 0 && len(modelCaps) > 1 {
				metric.Capabilities = modelCaps
				for i := range metric.TaskMetrics {
					task := &metric.TaskMetrics[i]
					task.Status = classifyGroupChannelStatus(true, task.RequestCount, task.SuccessRate, task.RecentBuckets, metricsResult.BucketSeconds, nil)
				}
			} else {
				metric.TaskMetrics = nil
			}
			if slices.Contains(modelCaps, perfmetrics.ModelKindText) {
				topModels[idx].ModelKind = perfmetrics.ModelKindText
				topModels[idx].MetricFocus = perfmetrics.MetricFocusCacheRate
			} else {
				topModels[idx].ModelKind = modelCaps[0]
				topModels[idx].MetricFocus = perfmetrics.MetricFocusDuration
			}
		}

		groupEnabledModels := enabledModelsByGroup[groupName]
		capabilities := collectGroupCapabilities(groupEnabledModels, topModels, capabilityHints)
		groupVendors := collectGroupVendors(groupEnabledModels, topModels, capabilityHints, vendorOrder, allVendorIcons)
		mediaOnly := isGroupMediaOnly(capabilities, groupEnabledModels, topModels)
		metricFocus := perfmetrics.MetricFocusCacheRate
		if mediaOnly {
			metricFocus = perfmetrics.MetricFocusDuration
		}

		items = append(items, groupChannelStatusItem{
			Group:             groupName,
			Description:       desc,
			Ratio:             ratio,
			IsAuto:            isAuto,
			Status:            status,
			Capabilities:      capabilities,
			Vendors:           groupVendors,
			MediaOnly:         mediaOnly,
			MetricFocus:       metricFocus,
			EnabledModels:     enabledModels,
			HasActiveChannels: hasActiveChannels,
			RequestCount:      snap.RequestCount,
			SuccessCount:      snap.SuccessCount,
			SuccessRate:       snap.SuccessRate,
			AvgLatencyMs:      snap.AvgLatencyMs,
			LastLatencyMs:     snap.LastLatencyMs,
			LastSampleAt:      snap.LastSampleAt,
			AvgTtftMs:         snap.AvgTtftMs,
			AvgTps:            snap.AvgTps,
			TpsInsufficient:   !mediaOnly && snap.TpsInsufficient,
			CacheHitRate:      snap.CacheHitRate,
			Series:            series,
			TopModels:         topModels,
			RecentProbe:       probe,
		})

		summary.TotalGroups++
		switch status {
		case "operational":
			summary.OperationalGroups++
		case "degraded":
			summary.DegradedGroups++
		case "outage":
			summary.OutageGroups++
		default:
			summary.IdleGroups++
		}

		if snap.RequestCount > 0 {
			summary.TotalRequests += snap.RequestCount
			totalSuccess += snap.SuccessCount
			weightedLatency += snap.AvgLatencyMs * snap.RequestCount
			if snap.AvgTtftMs > 0 {
				weightedTtft += snap.AvgTtftMs * snap.RequestCount
				ttftWeight += snap.RequestCount
			}
			if snap.AvgTps > 0 {
				tpsWeighted += snap.AvgTps * float64(snap.RequestCount)
				tpsWeight += snap.RequestCount
			}
		}
	}

	customOrder := console_setting.GetChannelStatusGroupOrder()
	sortGroupChannelStatusItems(items, customOrder)
	sortedVendorNames := make([]string, 0, len(allVendorIcons))
	for name := range allVendorIcons {
		sortedVendorNames = append(sortedVendorNames, name)
	}
	sortVendorNamesByOrder(sortedVendorNames, vendorOrder)
	responseVendors := make([]groupChannelStatusVendor, 0, len(sortedVendorNames))
	for _, name := range sortedVendorNames {
		responseVendors = append(responseVendors, groupChannelStatusVendor{
			Name: name,
			Icon: allVendorIcons[name],
		})
	}

	if summary.TotalRequests > 0 {
		summary.SuccessRate = math.Round(float64(totalSuccess)/float64(summary.TotalRequests)*10000) / 100
		summary.AvgLatencyMs = weightedLatency / summary.TotalRequests
	}
	if ttftWeight > 0 {
		summary.AvgTtftMs = weightedTtft / ttftWeight
	}
	if tpsWeight > 0 {
		summary.AvgTps = math.Round(tpsWeighted/float64(tpsWeight)*100) / 100
	} else if summary.TotalRequests > 0 {
		for _, item := range items {
			if item.TpsInsufficient {
				summary.TpsInsufficient = true
				break
			}
		}
	}

	var responseCustomOrder []string
	if c.GetInt("role") >= common.RoleAdminUser && len(customOrder) > 0 {
		responseCustomOrder = customOrder
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": groupChannelStatusResponse{
			WindowHours:        metricsResult.WindowHours,
			WindowStart:        metricsResult.WindowStart,
			WindowEnd:          metricsResult.WindowEnd,
			BucketSeconds:      metricsResult.BucketSeconds,
			ModelBucketSeconds: metricsResult.ModelBucketSeconds,
			Summary:            summary,
			Groups:             items,
			Vendors:            responseVendors,
			CustomOrder:        responseCustomOrder,
		},
	})
}

// Only the group's visible catalog can supply unsampled models. Group probes
// are not evidence of traffic or availability for any individual model.
func completeGroupModels(measured []perfmetrics.GroupModelMetric, enabled []string, bucketSeconds int64) []perfmetrics.GroupModelMetric {
	seen := make(map[string]bool, len(measured))
	for idx := range measured {
		item := &measured[idx]
		seen[item.ModelName] = true
		item.Status = classifyGroupChannelStatus(true, item.RequestCount, item.SuccessRate, item.RecentBuckets, bucketSeconds, nil)
	}
	idle := make([]string, 0, len(enabled))
	for _, name := range enabled {
		if name != "" && !seen[name] {
			idle = append(idle, name)
		}
	}
	slices.Sort(idle)
	for _, name := range idle {
		kind := perfmetrics.ClassifyModelKind(name)
		focus := perfmetrics.MetricFocusDuration
		if kind == perfmetrics.ModelKindText {
			focus = perfmetrics.MetricFocusCacheRate
		}
		measured = append(measured, perfmetrics.GroupModelMetric{
			ModelName: name, ModelKind: kind, MetricFocus: focus, Status: "idle",
		})
	}
	return measured
}

func UpdatePerfMetricsGroupOrder(c *gin.Context) {
	var req struct {
		Groups []string `json:"groups"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid channel status group order configuration."))
		return
	}
	serialized, normalized, err := console_setting.MarshalChannelStatusGroupOrder(req.Groups)
	if err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, err)
		return
	}
	if err := model.UpdateOptionsBulk(map[string]string{
		console_setting.ChannelStatusGroupOrderOption: serialized,
	}); err != nil {
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to save configuration"))
		return
	}
	recordManageAudit(c, "option.update", map[string]any{
		"key":   console_setting.ChannelStatusGroupOrderOption,
		"count": len(normalized),
	})
	common.ApiSuccess(c, gin.H{
		"groups": normalized,
	})
}

func filterHiddenModelsByGroup(modelsByGroup map[string][]string) (map[string][]string, bool) {
	if len(modelsByGroup) == 0 {
		return modelsByGroup, false
	}
	seen := make(map[string]struct{})
	candidateNames := make([]string, 0)
	for _, models := range modelsByGroup {
		for _, modelName := range models {
			if modelName == "" {
				continue
			}
			if _, exists := seen[modelName]; exists {
				continue
			}
			seen[modelName] = struct{}{}
			candidateNames = append(candidateNames, modelName)
		}
	}
	if len(candidateNames) == 0 {
		return modelsByGroup, false
	}
	hiddenModels, err := model.GetHiddenModelNames(candidateNames)
	if err != nil || len(hiddenModels) == 0 {
		return modelsByGroup, false
	}
	filtered := make(map[string][]string, len(modelsByGroup))
	for groupName, models := range modelsByGroup {
		kept := make([]string, 0, len(models))
		for _, modelName := range models {
			if _, hidden := hiddenModels[modelName]; hidden {
				continue
			}
			kept = append(kept, modelName)
		}
		filtered[groupName] = kept
	}
	return filtered, true
}

func collectGroupCapabilities(enabledModels []string, topModels []perfmetrics.GroupModelMetric, hints map[string]model.ModelCapabilityHint) []string {
	seen := make(map[string]bool)
	addModel := func(modelName string) {
		if modelName == "" {
			return
		}
		hint := hints[modelName]
		for _, capName := range perfmetrics.ClassifyModelCapabilities(modelName, hint.Tags, hint.Endpoints) {
			seen[capName] = true
		}
	}
	for _, modelName := range enabledModels {
		addModel(modelName)
	}
	for _, item := range topModels {
		addModel(item.ModelName)
	}
	out := make([]string, 0, len(seen))
	for _, capName := range perfmetrics.CanonicalCapabilities {
		if seen[capName] {
			out = append(out, capName)
		}
	}
	return out
}

func collectGroupVendors(
	enabledModels []string,
	topModels []perfmetrics.GroupModelMetric,
	hints map[string]model.ModelCapabilityHint,
	vendorOrder []string,
	allVendorIcons map[string]string,
) []string {
	seen := make(map[string]struct{})
	addModel := func(modelName string) {
		if modelName == "" {
			return
		}
		hint, ok := hints[modelName]
		if !ok || hint.VendorName == "" {
			return
		}
		seen[hint.VendorName] = struct{}{}
		if allVendorIcons != nil {
			if existingIcon, exists := allVendorIcons[hint.VendorName]; !exists || existingIcon == "" {
				allVendorIcons[hint.VendorName] = hint.VendorIcon
			}
		}
	}
	for _, modelName := range enabledModels {
		addModel(modelName)
	}
	for _, item := range topModels {
		addModel(item.ModelName)
	}
	if len(seen) == 0 {
		return nil
	}
	out := make([]string, 0, len(seen))
	for name := range seen {
		out = append(out, name)
	}
	sortVendorNamesByOrder(out, vendorOrder)
	return out
}

func sortVendorNamesByOrder(names []string, manualOrder []string) {
	if len(names) <= 1 {
		return
	}
	exactRank := make(map[string]int, len(manualOrder))
	lowerRank := make(map[string]int, len(manualOrder))
	for idx, entry := range manualOrder {
		trimmed := strings.TrimSpace(entry)
		if trimmed == "" {
			continue
		}
		if _, exists := exactRank[trimmed]; !exists {
			exactRank[trimmed] = idx
		}
		lower := strings.ToLower(trimmed)
		if _, exists := lowerRank[lower]; !exists {
			lowerRank[lower] = idx
		}
	}
	resolveRank := func(name string) int {
		if rank, ok := exactRank[name]; ok {
			return rank
		}
		if rank, ok := lowerRank[strings.ToLower(name)]; ok {
			return rank
		}
		return len(manualOrder) + 1
	}
	slices.SortFunc(names, func(left, right string) int {
		if rankDiff := cmp.Compare(resolveRank(left), resolveRank(right)); rankDiff != 0 {
			return rankDiff
		}
		if lowerDiff := cmp.Compare(strings.ToLower(left), strings.ToLower(right)); lowerDiff != 0 {
			return lowerDiff
		}
		return cmp.Compare(left, right)
	})
}

func isGroupMediaOnly(capabilities []string, enabledModels []string, topModels []perfmetrics.GroupModelMetric) bool {
	if len(capabilities) > 0 {
		for _, capName := range capabilities {
			if capName == perfmetrics.ModelKindText {
				return false
			}
		}
		return true
	}
	return len(enabledModels) == 0 && len(topModels) > 0
}

func GetPerfMetrics(c *gin.Context) {
	modelName := c.Query("model")
	if modelName == "" {
		c.JSON(http.StatusBadRequest, gin.H{
			"success": false,
			"message": "model is required",
		})
		return
	}

	hours := 24
	if rawHours := c.Query("hours"); rawHours != "" {
		if parsed, err := strconv.Atoi(rawHours); err == nil {
			hours = parsed
		}
	}

	result, err := perfmetrics.Query(perfmetrics.QueryParams{
		Model:         modelName,
		Group:         c.Query("group"),
		Hours:         hours,
		AllowedGroups: usablePerfMetricGroups(c),
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"success": false,
			"message": err.Error(),
		})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    result,
	})
}
