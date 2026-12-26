package controller

import (
	"math"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"github.com/gin-gonic/gin"
)

// Stable client request shapes keep custom aliases usable without sending
// registry identities. Never pass through unknown or administrator-defined keys.
var videoRequestProfiles = map[string]string{
	"sora":         "pixel-size",
	"google":       "inline-frame",
	"vertex-ai":    "inline-frame-audio",
	"kling":        "quality-mode",
	"vidu":         "action-images",
	"xai":          "image-objects",
	"hailuo":       "subject-reference",
	"jimeng":       "image-sequence",
	"doubao":       "structured-media",
	"alibaba":      "multishot",
	"relay-video":  "flat-media",
	"relay-kazang": "flat-media",
	"relay-808":    "flat-media-smart",
	"yy-video":     "flat-media",
	"relay-chipan": "flat-media-capped",
}

func filterPricingByUsableGroups(pricing []model.Pricing, usableGroup map[string]string) []model.Pricing {
	return pricingForViewer(pricing, usableGroup, false)
}

func pricingForViewer(pricing []model.Pricing, usableGroup map[string]string, admin bool) []model.Pricing {
	if len(pricing) == 0 {
		return pricing
	}
	if len(usableGroup) == 0 {
		return []model.Pricing{}
	}

	filtered := make([]model.Pricing, 0, len(pricing))
	for _, item := range pricing {
		// The pricing cache is shared by all viewers.
		groups := make([]string, 0, len(item.EnableGroup))
		for _, group := range item.EnableGroup {
			if _, ok := usableGroup[group]; ok || group == "all" {
				groups = append(groups, group)
			}
		}
		if len(groups) > 0 {
			item.EnableGroup = groups
			// Admin usage logs resolve a schema by the original key. Public
			// clients need only the price and schema, never the route identity.
			if !admin && len(item.BillingPluginVariants) > 0 {
				variants := make([]model.PricingPluginVariant, 0, len(item.BillingPluginVariants))
				for _, variant := range item.BillingPluginVariants {
					if variant.EnableGroups != nil {
						visible := make([]string, 0, len(groups))
						for _, group := range groups {
							if slices.Contains(variant.EnableGroups, group) {
								visible = append(visible, group)
							}
						}
						if len(visible) == 0 {
							continue
						}
						variant.EnableGroups = visible
					}
					variant.VideoProfile = videoRequestProfiles[variant.PluginKey]
					variant.PluginKey = "variant-" + strconv.Itoa(len(variants)+1)
					variant.PluginName = ""
					variant.Icon = ""
					variants = append(variants, variant)
				}
				item.BillingPluginVariants = variants
				if len(variants) == 0 {
					item.BillingUsageSchema, item.BillingUsageExamples = nil, nil
					item.OrdinaryPricing = false
				} else if variants[0].EnableGroups != nil {
					item.BillingUsageSchema = variants[0].BillingUsageSchema
					item.BillingUsageExamples = variants[0].BillingUsageExamples
				}
			}
			if len(item.GroupBillingExprs) > 0 {
				visibleGroupExprs := make(map[string]string)
				for _, group := range groups {
					if expr, ok := item.GroupBillingExprs[group]; ok && strings.TrimSpace(expr) != "" {
						visibleGroupExprs[group] = expr
					}
				}
				if len(visibleGroupExprs) > 0 {
					item.GroupBillingExprs = visibleGroupExprs
					if item.PriceUnconfigured {
						allCovered := true
						for _, group := range groups {
							if group == "auto" || group == "all" {
								continue
							}
							if _, ok := visibleGroupExprs[group]; !ok {
								allCovered = false
								break
							}
						}
						if allCovered {
							item.PriceUnconfigured = false
						}
					}
				} else {
					item.GroupBillingExprs = nil
				}
			}
			filtered = append(filtered, item)
		}
	}
	return filtered
}

func selectHottestModelGroup(
	modelName string,
	enableGroups []string,
	groupRatio map[string]float64,
	byModelGroup map[string]map[string]int64,
	byGroup map[string]int64,
) string {
	bestGroup := ""
	var bestModelCount int64 = -1
	var bestGroupCount int64 = -1
	bestRatio := math.Inf(1)
	modelCounts := byModelGroup[modelName]

	for _, group := range enableGroups {
		if group == "" || group == "auto" || group == "all" {
			continue
		}
		modelCount := modelCounts[group]
		groupCount := byGroup[group]
		ratio := math.Inf(1)
		if configured, ok := groupRatio[group]; ok && !math.IsNaN(configured) && !math.IsInf(configured, 0) && configured >= 0 {
			ratio = configured
		}
		if bestGroup == "" {
			bestGroup = group
			bestModelCount = modelCount
			bestGroupCount = groupCount
			bestRatio = ratio
			continue
		}
		better := false
		if modelCount != bestModelCount {
			better = modelCount > bestModelCount
		} else if groupCount != bestGroupCount {
			better = groupCount > bestGroupCount
		} else if ratio != bestRatio {
			better = ratio < bestRatio
		} else {
			better = strings.Compare(group, bestGroup) < 0
		}
		if better {
			bestGroup = group
			bestModelCount = modelCount
			bestGroupCount = groupCount
			bestRatio = ratio
		}
	}
	return bestGroup
}

func GetPricing(c *gin.Context) {
	userGroup := common.GetContextKeyString(c, constant.ContextKeyUserGroup)
	usableGroup := service.GetUserUsableGroups(userGroup)
	// The public catalog is identical for every role. Only the admin log
	// inspector needs identifiers for looking up historical task schemas.
	includeRoutes := c.GetInt("role") >= common.RoleAdminUser && c.Query("include_route_identity") == "true"
	pricing := pricingForViewer(model.GetPricing(), usableGroup, includeRoutes)
	preferences, _ := common.GetContextKeyType[dto.UserSetting](c, constant.ContextKeyUserSetting)
	references := console_setting.GetOfficialModelPrices()
	groupRatio := ratio_setting.GetGroupRatioCopy()
	for group := range groupRatio {
		if _, ok := usableGroup[group]; !ok {
			delete(groupRatio, group)
			continue
		}
		if userGroup != "" {
			if ratio, ok := ratio_setting.GetGroupGroupRatio(userGroup, group); ok {
				groupRatio[group] = ratio
			}
		}
	}

	allowedMetricGroups := make([]string, 0, len(usableGroup))
	for group := range usableGroup {
		if group == "" || group == "auto" {
			continue
		}
		allowedMetricGroups = append(allowedMetricGroups, group)
	}
	byModelGroup, byGroup, err := perfmetrics.QueryModelGroupRequestCounts(24*30, allowedMetricGroups)
	if err != nil {
		byModelGroup = nil
		byGroup = nil
	}

	for index := range pricing {
		if preferences.AcceptUnsetRatioModel {
			pricing[index].PriceUnconfigured = false
		}
		pricing[index].OfficialPrice = references[pricing[index].ModelName]
		pricing[index].HotGroup = selectHottestModelGroup(
			pricing[index].ModelName,
			pricing[index].EnableGroup,
			groupRatio,
			byModelGroup,
			byGroup,
		)
	}

	c.JSON(200, gin.H{
		"success":            true,
		"data":               pricing,
		"vendors":            model.GetVendors(),
		"group_ratio":        groupRatio,
		"usable_group":       usableGroup,
		"supported_endpoint": model.GetSupportedEndpointMap(),
		"auto_groups":        service.GetUserAutoGroup(userGroup),
		"model_order":        service.BuildModelSquareOrder(pricing),
		"pricing_version":    "a42d372ccf0b5dd13ecf71203521f9d2",
	})
}

type modelSquareUsage struct {
	ModelName  string `json:"model_name"`
	Icon       string `json:"icon,omitempty"`
	VendorName string `json:"vendor_name,omitempty"`
	VendorIcon string `json:"vendor_icon,omitempty"`
	Requests   int64  `json:"requests"`
	Tokens     int64  `json:"tokens"`
}

// GetModelSquareUsage lists every model of the model square, whichever group
// can see it, with its usage for the order preview.
func GetModelSquareUsage(c *gin.Context) {
	days := c.DefaultQuery("days", "7")
	if err := operation_setting.ValidateModelSquareOption("model_square_setting.sort_days", days); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, err)
		return
	}
	dayCount, _ := strconv.Atoi(days)
	totals, err := service.GetModelUsageTotals(dayCount)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	usage := make(map[string]model.ModelUsageTotal, len(totals))
	for _, total := range totals {
		usage[total.ModelName] = total
	}
	pricing := model.GetPricing()
	vendors := make(map[int]model.PricingVendor)
	for _, vendor := range model.GetVendors() {
		vendors[vendor.ID] = vendor
	}
	rows := make([]modelSquareUsage, 0, len(pricing))
	for _, item := range pricing {
		vendor := vendors[item.VendorID]
		total := usage[item.ModelName]
		rows = append(rows, modelSquareUsage{
			ModelName:  item.ModelName,
			Icon:       item.Icon,
			VendorName: vendor.Name,
			VendorIcon: vendor.Icon,
			Requests:   total.Requests,
			Tokens:     total.Tokens,
		})
	}
	common.ApiSuccess(c, rows)
}

func ResetModelRatio(c *gin.Context) {
	defaultStr := ratio_setting.DefaultModelRatio2JSONString()
	err := model.UpdateOption("ModelRatio", defaultStr)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	err = ratio_setting.UpdateModelRatioByJSONString(defaultStr)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccessT(c, "Model ratios reset", nil)
}
