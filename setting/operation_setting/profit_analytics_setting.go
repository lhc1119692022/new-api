package operation_setting

import (
	"fmt"
	"maps"
	"math"
	"slices"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/config"
)

const (
	DefaultProfitCostRatio = 0.5
	MaxProfitCostRatio     = 10.0
	MaxProfitFixedCost     = 100000000.0

	ProfitPricingModePercent   = "percent"
	ProfitPricingModeRatio     = "ratio"
	ProfitPricingModeExchange  = "exchange_rate"
	ProfitPricingModeUnitPrice = "unit_price"
	ProfitPricingModeRequest   = "per_request"
	ProfitPricingModeOutput    = "per_output"
	ProfitPricingModeSecond    = "per_second"
	ProfitPricingModeChars     = "per_1k_chars"
	ProfitPricingModeFree      = "free"
)

// VideoRate is a purchase quote, not the model's selling expression. A missing
// surcharge means the corresponding usage fact is not required for this tier.
type VideoRate struct {
	Price            float64  `json:"price"`
	WithReference    *float64 `json:"with_reference,omitempty"`
	InputSecond      *float64 `json:"input_second,omitempty"`
	UploadGB         *float64 `json:"upload_gb,omitempty"`
	ExtraImage       *float64 `json:"extra_image,omitempty"`
	ReferencePending bool     `json:"reference_pending,omitempty"`
}

type VideoRates map[string]VideoRate

// HasPendingTier distinguishes a partial quote from a complete schedule.
func (rule ProfitChannelCostConfig) HasPendingTier() bool {
	if _, resolutionTiers := rule.ImageRates["1k"]; resolutionTiers {
		// The public FLUX schedule has three resolutions. Old 768 logs
		// still need an explicit historical price, not a new sales tier.
		if rule.ImageRates["2k"] == 0 || (rule.ImageRates["4k"] == 0 && rule.ImageRates["reference"] == 0 && rule.ImageRates["reference_after_first"] == 0) {
			return true
		}
	}
	for _, rate := range rule.VideoRates {
		if rate.ReferencePending {
			return true
		}
	}
	return false
}

func (rates VideoRates) valid(mode string) bool {
	if mode != ProfitPricingModeSecond && mode != ProfitPricingModeRequest {
		return false
	}
	_, duration := rates["short"]
	if duration && (len(rates) != 2 || mode != ProfitPricingModeRequest) {
		return false
	}
	for tier, rate := range rates {
		if tier == "input" || rate.UploadGB != nil {
			// One time rate for the entire input contract, independent of
			// resolution, engine and frame rate. Transfer is never optional.
			if tier != "input" || len(rates) != 1 || mode != ProfitPricingModeSecond || rate.UploadGB == nil || rate.WithReference != nil || rate.InputSecond != nil || rate.ExtraImage != nil || rate.ReferencePending {
				return false
			}
		} else if duration {
			if tier != "short" && tier != "long" {
				return false
			}
		} else if tier == "audio" {
			if len(rates) != 1 || mode != ProfitPricingModeSecond || rate.WithReference == nil || rate.ExtraImage != nil {
				return false
			}
		} else if !slices.Contains([]string{"360p", "480p", "540p", "720p", "768p", "1080p", "2k", "4k"}, tier) {
			return false
		}
		if rate.ReferencePending && (rate.WithReference != nil || rate.InputSecond != nil || mode != ProfitPricingModeSecond) {
			return false
		}
		if rate.WithReference != nil && rate.InputSecond != nil {
			return false
		}
		for _, value := range []*float64{&rate.Price, rate.WithReference, rate.InputSecond, rate.UploadGB, rate.ExtraImage} {
			if value != nil && (*value <= 0 || *value > MaxProfitFixedCost || math.IsNaN(*value) || math.IsInf(*value, 0)) {
				return false
			}
		}
	}
	return len(rates) > 0
}

// ImageRates uses the outbound image tier, not the model's selling price.
type ImageRates map[string]float64

func (rates ImageRates) valid() bool {
	if rates["reference"] > 0 && rates["reference_after_first"] > 0 {
		return false
	}
	if (rates["reference"] > 0 || rates["reference_after_first"] > 0) && (rates["1k"] == 0 || rates["2k"] == 0) {
		return false
	}
	for name, rate := range rates {
		if !slices.Contains([]string{"1k", "2k", "4k", "8k", "768", "standard", "std", "hd", "std_enhance", "hd_enhance", "reference", "reference_after_first"}, name) || rate <= 0 || rate > MaxProfitFixedCost || math.IsNaN(rate) || math.IsInf(rate, 0) {
			return false
		}
	}
	return len(rates) > 0
}

type ProfitChannelCostConfig struct {
	ImageRates       ImageRates `json:"image_rates,omitempty"`
	VideoRates       VideoRates `json:"video_rates,omitempty"`
	CostRatio        *float64   `json:"cost_ratio,omitempty"`
	MonthlyFixedCost float64    `json:"monthly_fixed_cost"`
	Note             string     `json:"note"`
	PricingMode      string     `json:"pricing_mode,omitempty"`
	UpstreamValue    *float64   `json:"upstream_value,omitempty"`
	PlatformValue    *float64   `json:"platform_value,omitempty"`
}

type ProfitRouteCost struct {
	ChannelID int    `json:"channel_id"`
	ModelName string `json:"model_name"`
	UseGroup  string `json:"use_group"`
	ProfitChannelCostConfig
}

// Fixed prices are USD per unit. Token schedules use New API units
// ($2 per million input tokens at 1x) before the channel's group multiplier.
type UpstreamModelPrice struct {
	Currency           string              `json:"currency,omitempty"`
	VideoRates         VideoRates          `json:"video_rates,omitempty"`
	UpstreamModel      string              `json:"upstream_model"`
	PricingMode        string              `json:"pricing_mode"`
	UpstreamValue      float64             `json:"upstream_value"`
	CompletionRatio    *float64            `json:"completion_ratio,omitempty"`
	CacheRatio         *float64            `json:"cache_ratio,omitempty"`
	CacheCreationRatio *float64            `json:"cache_creation_ratio,omitempty"`
	CacheHourRatio     *float64            `json:"cache_hour_ratio,omitempty"`
	CacheLongRatio     *float64            `json:"cache_long_ratio,omitempty"`
	ImageRatio         *float64            `json:"image_ratio,omitempty"`
	ImageOutputRatio   *float64            `json:"image_output_ratio,omitempty"`
	ImageCacheRatio    *float64            `json:"image_cache_ratio,omitempty"`
	AboveTokens        int                 `json:"above_tokens,omitempty"`
	LongContext        *UpstreamModelPrice `json:"long_context,omitempty"`
}

func (price UpstreamModelPrice) Validate() error {
	if strings.TrimSpace(price.UpstreamModel) == "" {
		return common.NewMessage("Missing upstream model name")
	}
	if price.Currency != "" && price.Currency != "USD" && price.Currency != "CNY" && price.Currency != "unconfirmed" {
		return common.NewMessage("Invalid upstream unit cost")
	}
	if price.VideoRates != nil && (!price.VideoRates.valid(price.PricingMode) || price.UpstreamValue != 0) {
		return common.NewMessage("Invalid upstream unit cost")
	}
	switch price.PricingMode {
	case ProfitPricingModeRequest, ProfitPricingModeOutput, ProfitPricingModeSecond, ProfitPricingModeChars, ProfitPricingModeRatio:
	default:
		return common.NewMessage("Invalid pricing mode in cost configuration")
	}
	if price.LongContext != nil {
		next := price.LongContext
		if price.AboveTokens <= 0 || price.PricingMode != ProfitPricingModeRatio || next.PricingMode != ProfitPricingModeRatio || next.LongContext != nil || next.UpstreamModel != price.UpstreamModel {
			return common.NewMessage("Invalid upstream unit cost")
		}
		if err := next.Validate(); err != nil {
			return err
		}
	} else if price.AboveTokens != 0 {
		return common.NewMessage("Invalid upstream unit cost")
	}
	for _, value := range []*float64{&price.UpstreamValue, price.CompletionRatio, price.CacheRatio, price.CacheCreationRatio, price.CacheHourRatio, price.CacheLongRatio, price.ImageRatio, price.ImageOutputRatio, price.ImageCacheRatio} {
		if value != nil && (*value < 0 || *value > MaxProfitFixedCost || math.IsNaN(*value) || math.IsInf(*value, 0)) {
			return common.NewMessage("Invalid upstream unit cost")
		}
	}
	return nil
}

type ProfitFixedCostItem struct {
	Id          string  `json:"id"`
	Name        string  `json:"name"`
	Category    string  `json:"category"`
	MonthlyCost float64 `json:"monthly_cost"`
	Enabled     bool    `json:"enabled"`
	Note        string  `json:"note"`
}

type ProfitAnalyticsSetting struct {
	RouteCosts        []ProfitRouteCost                  `json:"route_costs"`
	ExcludeAdminUsers bool                               `json:"exclude_admin_users"`
	DefaultCostRatio  float64                            `json:"default_cost_ratio"`
	PaymentFeeRate    float64                            `json:"payment_fee_rate"`
	PaymentFeeRates   map[string]float64                 `json:"payment_fee_rates"`
	ChannelCosts      map[string]ProfitChannelCostConfig `json:"channel_costs"`
	ExtraFixedCosts   []ProfitFixedCostItem              `json:"extra_fixed_costs"`
}

var profitAnalyticsSetting = ProfitAnalyticsSetting{
	ExcludeAdminUsers: true,
	DefaultCostRatio:  DefaultProfitCostRatio,
	PaymentFeeRate:    0,
	PaymentFeeRates:   map[string]float64{},
	ChannelCosts:      map[string]ProfitChannelCostConfig{},
	ExtraFixedCosts:   []ProfitFixedCostItem{},
}

func init() {
	config.GlobalConfig.Register("profit_analytics_setting", &profitAnalyticsSetting)
}

func GetProfitAnalyticsSettingSnapshot() ProfitAnalyticsSetting {
	common.OptionMapRWMutex.RLock()
	defer common.OptionMapRWMutex.RUnlock()
	copied := profitAnalyticsSetting
	copied.PaymentFeeRates = maps.Clone(profitAnalyticsSetting.PaymentFeeRates)

	copied.ExtraFixedCosts = slices.Clone(profitAnalyticsSetting.ExtraFixedCosts)
	return copied.Normalized()
}

func normalizeProfitCost(item ProfitChannelCostConfig) (ProfitChannelCostConfig, bool) {
	normalized := ProfitChannelCostConfig{
		MonthlyFixedCost: item.MonthlyFixedCost,
		Note:             strings.TrimSpace(item.Note),
	}
	if len(normalized.Note) > 255 {
		normalized.Note = normalized.Note[:255]
	}
	mode := strings.ToLower(strings.TrimSpace(item.PricingMode))
	switch {
	case item.ImageRates != nil:
		if mode != ProfitPricingModeOutput || !item.ImageRates.valid() || item.VideoRates != nil {
			return ProfitChannelCostConfig{}, false
		}
		normalized.PricingMode = mode
		normalized.ImageRates = maps.Clone(item.ImageRates)
		return normalized, true
	case item.VideoRates != nil:
		if !item.VideoRates.valid(mode) {
			return ProfitChannelCostConfig{}, false
		}
		normalized.PricingMode = mode
		// Snapshots are editable drafts. Keep both the tier map and optional
		// surcharge values independent of the live configuration.
		normalized.VideoRates = make(VideoRates, len(item.VideoRates))
		for tier, rate := range item.VideoRates {
			rate.WithReference = cloneFloatPtr(rate.WithReference)
			rate.InputSecond = cloneFloatPtr(rate.InputSecond)
			rate.UploadGB = cloneFloatPtr(rate.UploadGB)
			rate.ExtraImage = cloneFloatPtr(rate.ExtraImage)
			normalized.VideoRates[tier] = rate
		}
		return normalized, true
	case mode == ProfitPricingModeFree:
		normalized.PricingMode = mode
		normalized.CostRatio = new(float64)
	case (mode == ProfitPricingModeRequest || mode == ProfitPricingModeOutput || mode == ProfitPricingModeSecond || mode == ProfitPricingModeChars) && item.UpstreamValue != nil:
		price := math.Round(*item.UpstreamValue*1e6) / 1e6
		if price < 0 || price > MaxProfitFixedCost || math.IsNaN(price) || math.IsInf(price, 0) {
			return ProfitChannelCostConfig{}, false
		}
		normalized.PricingMode = mode
		normalized.UpstreamValue = &price
	case mode == ProfitPricingModeRatio && item.UpstreamValue != nil && item.PlatformValue == nil:
		upstream := math.Round(*item.UpstreamValue*1e6) / 1e6
		normalized.PricingMode = mode
		normalized.UpstreamValue = &upstream
	case (mode == ProfitPricingModeRatio || mode == ProfitPricingModeUnitPrice || mode == ProfitPricingModeExchange) &&
		item.UpstreamValue != nil && item.PlatformValue != nil &&
		!math.IsNaN(*item.UpstreamValue) && !math.IsInf(*item.UpstreamValue, 0) && *item.UpstreamValue >= 0 &&
		!math.IsNaN(*item.PlatformValue) && !math.IsInf(*item.PlatformValue, 0) && *item.PlatformValue >= 0.0000005:
		upstream := math.Round(*item.UpstreamValue*1e6) / 1e6
		platform := math.Round(*item.PlatformValue*1e6) / 1e6
		derived := math.Round((upstream/platform)*1e6) / 1e6
		normalized.PricingMode = mode
		normalized.UpstreamValue = &upstream
		normalized.PlatformValue = &platform
		normalized.CostRatio = &derived
	default:
		if item.CostRatio != nil {
			ratio := *item.CostRatio
			normalized.CostRatio = &ratio
		}
	}
	if normalized.CostRatio == nil && normalized.UpstreamValue == nil && normalized.MonthlyFixedCost == 0 && normalized.Note == "" {
		return ProfitChannelCostConfig{}, false
	}
	return normalized, true
}

func validateProfitCost(item ProfitChannelCostConfig) error {
	mode := strings.ToLower(strings.TrimSpace(item.PricingMode))
	switch {
	case item.ImageRates != nil:
		if mode != ProfitPricingModeOutput || !item.ImageRates.valid() || item.VideoRates != nil || item.CostRatio != nil || item.UpstreamValue != nil || item.PlatformValue != nil {
			return common.NewMessage("Invalid upstream unit cost")
		}
	case item.VideoRates != nil:
		if !item.VideoRates.valid(mode) || item.CostRatio != nil || item.UpstreamValue != nil || item.PlatformValue != nil {
			return common.NewMessage("Invalid upstream unit cost")
		}
	case mode == ProfitPricingModeRequest || mode == ProfitPricingModeOutput || mode == ProfitPricingModeSecond || mode == ProfitPricingModeChars:
		if item.UpstreamValue == nil || math.IsNaN(*item.UpstreamValue) || math.IsInf(*item.UpstreamValue, 0) ||
			*item.UpstreamValue < 0 || *item.UpstreamValue > MaxProfitFixedCost || (*item.UpstreamValue > 0 && *item.UpstreamValue < 0.0000005) {
			return common.NewMessage("Invalid upstream unit cost")
		}
	case mode == ProfitPricingModeRatio:
		if item.UpstreamValue != nil && item.PlatformValue == nil {
			if upstream := *item.UpstreamValue; math.IsNaN(upstream) || math.IsInf(upstream, 0) || upstream < 0 || upstream > MaxProfitFixedCost || upstream > 0 && upstream < 0.0000005 {
				return common.NewMessage("Upstream ratio or unit price must be non-negative")
			}
		}
	case mode == "" || mode == ProfitPricingModePercent || mode == ProfitPricingModeUnitPrice || mode == ProfitPricingModeExchange || mode == ProfitPricingModeFree:
	default:
		return common.NewMessage("Invalid pricing mode in cost configuration")
	}
	if mode == ProfitPricingModeRatio && item.PlatformValue != nil || mode == ProfitPricingModeUnitPrice || mode == ProfitPricingModeExchange {
		if mode == ProfitPricingModeExchange || item.UpstreamValue != nil || item.PlatformValue != nil {
			if item.UpstreamValue == nil || item.PlatformValue == nil {
				return common.NewMessage("Both upstream and platform values are required")
			}
			upstream := *item.UpstreamValue
			platform := *item.PlatformValue
			if math.IsNaN(upstream) || math.IsInf(upstream, 0) || upstream < 0 || upstream > MaxProfitFixedCost {
				return common.NewMessage("Upstream ratio or unit price must be non-negative")
			}
			if math.IsNaN(platform) || math.IsInf(platform, 0) || platform < 0.0000005 || platform > MaxProfitFixedCost {
				return common.NewMessage("Platform ratio or unit price must be greater than 0")
			}
			derived := upstream / platform
			if math.IsNaN(derived) || math.IsInf(derived, 0) || derived < 0 || derived > MaxProfitCostRatio {
				return common.NewMessage("Channel cost ratio must be between 0 and 10")
			}
		}
	}
	if item.CostRatio != nil {
		ratio := *item.CostRatio
		if math.IsNaN(ratio) || math.IsInf(ratio, 0) || ratio < 0 || ratio > MaxProfitCostRatio {
			return common.NewMessage("Channel cost ratio must be between 0 and 10")
		}
	}
	if math.IsNaN(item.MonthlyFixedCost) || math.IsInf(item.MonthlyFixedCost, 0) ||
		item.MonthlyFixedCost < 0 || item.MonthlyFixedCost > MaxProfitFixedCost {
		return common.NewMessage("Monthly fixed cost must be non-negative")
	}
	return nil
}

func (setting ProfitAnalyticsSetting) Normalized() ProfitAnalyticsSetting {
	out := ProfitAnalyticsSetting{
		ExcludeAdminUsers: setting.ExcludeAdminUsers,
		DefaultCostRatio:  setting.DefaultCostRatio,
		PaymentFeeRate:    setting.PaymentFeeRate,
		PaymentFeeRates:   make(map[string]float64, len(setting.PaymentFeeRates)),
		ChannelCosts:      make(map[string]ProfitChannelCostConfig, len(setting.ChannelCosts)),
		ExtraFixedCosts:   make([]ProfitFixedCostItem, 0, len(setting.ExtraFixedCosts)),
	}
	if math.IsNaN(out.DefaultCostRatio) || math.IsInf(out.DefaultCostRatio, 0) || out.DefaultCostRatio < 0 {
		out.DefaultCostRatio = DefaultProfitCostRatio
	}
	if math.IsNaN(out.PaymentFeeRate) || math.IsInf(out.PaymentFeeRate, 0) || out.PaymentFeeRate < 0 {
		out.PaymentFeeRate = 0
	}
	for rawMethod, rate := range setting.PaymentFeeRates {
		method := strings.ToLower(strings.TrimSpace(rawMethod))
		if method == "" || math.IsNaN(rate) || math.IsInf(rate, 0) {
			continue
		}
		out.PaymentFeeRates[method] = rate
	}
	for rawChannelID, item := range setting.ChannelCosts {
		channelID := strings.TrimSpace(rawChannelID)
		if channelID == "" {
			continue
		}
		if normalized, ok := normalizeProfitCost(item); ok {
			out.ChannelCosts[channelID] = normalized
		}
	}
	out.RouteCosts = make([]ProfitRouteCost, 0, len(setting.RouteCosts))
	for _, route := range setting.RouteCosts {
		normalized, ok := normalizeProfitCost(route.ProfitChannelCostConfig)
		if !ok {
			continue
		}
		route.ModelName = strings.TrimSpace(route.ModelName)
		route.UseGroup = strings.TrimSpace(route.UseGroup)
		route.ProfitChannelCostConfig = normalized
		out.RouteCosts = append(out.RouteCosts, route)
	}
	for idx, item := range setting.ExtraFixedCosts {
		name := strings.TrimSpace(item.Name)
		if name == "" {
			continue
		}
		if len(name) > 120 {
			name = name[:120]
		}
		id := strings.TrimSpace(item.Id)
		if id == "" {
			id = fmt.Sprintf("cost-%d", idx+1)
		}
		category := strings.ToLower(strings.TrimSpace(item.Category))
		switch category {
		case "server", "media", "account_pool", "other":
		default:
			category = "other"
		}
		note := strings.TrimSpace(item.Note)
		if len(note) > 255 {
			note = note[:255]
		}
		out.ExtraFixedCosts = append(out.ExtraFixedCosts, ProfitFixedCostItem{
			Id:          id,
			Name:        name,
			Category:    category,
			MonthlyCost: item.MonthlyCost,
			Enabled:     item.Enabled,
			Note:        note,
		})
	}
	return out
}

func (setting ProfitAnalyticsSetting) Validate() error {
	if math.IsNaN(setting.DefaultCostRatio) || math.IsInf(setting.DefaultCostRatio, 0) ||
		setting.DefaultCostRatio < 0 || setting.DefaultCostRatio > MaxProfitCostRatio {
		return common.NewMessage("Default upstream cost ratio must be between 0 and 10")
	}
	if math.IsNaN(setting.PaymentFeeRate) || math.IsInf(setting.PaymentFeeRate, 0) ||
		setting.PaymentFeeRate < 0 || setting.PaymentFeeRate > 1 {
		return common.NewMessage("Payment fee rate must be between 0 and 1")
	}
	for method, rate := range setting.PaymentFeeRates {
		if strings.TrimSpace(method) == "" {
			continue
		}
		if math.IsNaN(rate) || math.IsInf(rate, 0) || rate < 0 || rate > 1 {
			return common.NewMessage("Payment fee rate must be between 0 and 1")
		}
	}
	for rawChannelID, item := range setting.ChannelCosts {
		channelID := strings.TrimSpace(rawChannelID)
		if channelID == "" {
			continue
		}
		if parsedID, err := strconv.Atoi(channelID); err != nil || parsedID <= 0 {
			return common.NewMessage("Invalid channel ID in cost configuration")
		}
		if item.VideoRates != nil || item.ImageRates != nil || item.PricingMode == ProfitPricingModeChars {
			return common.NewMessage("Invalid upstream unit cost")
		}
		if err := validateProfitCost(item); err != nil {
			return err
		}
	}
	type scope struct {
		channel      int
		model, group string
	}
	seen := make(map[scope]bool)
	for _, route := range setting.RouteCosts {
		key := scope{route.ChannelID, strings.TrimSpace(route.ModelName), strings.TrimSpace(route.UseGroup)}
		if key.channel < 0 || (key.model == "" && key.group == "") || seen[key] || route.MonthlyFixedCost != 0 {
			return common.NewMessage("Invalid or duplicate pricing exception")
		}
		seen[key] = true
		if (route.VideoRates != nil || route.ImageRates != nil || route.PricingMode == ProfitPricingModeChars) && (key.model == "" || key.channel == 0) {
			return common.NewMessage("Invalid upstream unit cost")
		}
		if err := validateProfitCost(route.ProfitChannelCostConfig); err != nil {
			return err
		}
		rule, ok := normalizeProfitCost(route.ProfitChannelCostConfig)
		if !ok || (rule.CostRatio == nil && rule.UpstreamValue == nil && rule.VideoRates == nil && rule.ImageRates == nil) {
			return common.NewMessage("Missing upstream price for pricing exception")
		}
	}
	for _, item := range setting.ExtraFixedCosts {
		if strings.TrimSpace(item.Name) == "" {
			continue
		}
		if math.IsNaN(item.MonthlyCost) || math.IsInf(item.MonthlyCost, 0) ||
			item.MonthlyCost < 0 || item.MonthlyCost > MaxProfitFixedCost {
			return common.NewMessage("Monthly fixed cost must be non-negative")
		}
	}
	return nil
}

func (setting ProfitAnalyticsSetting) EffectiveChannelCostRatio(channelID int) (ratio float64, custom bool) {
	if cfg, ok := setting.ChannelCosts[strconv.Itoa(channelID)]; ok && cfg.CostRatio != nil {
		return *cfg.CostRatio, true
	}
	return setting.DefaultCostRatio, false
}

func (setting ProfitAnalyticsSetting) EffectivePaymentFeeRate(method string) float64 {
	normalized := strings.ToLower(strings.TrimSpace(method))
	if normalized == "balance" {
		return 0
	}
	if rate, ok := setting.PaymentFeeRates[normalized]; ok {
		return rate
	}
	return setting.PaymentFeeRate
}

func (setting ProfitAnalyticsSetting) ToOptionMap() (map[string]string, error) {
	cfg := setting.Normalized()
	feeRatesRaw, err := common.Marshal(cfg.PaymentFeeRates)
	if err != nil {
		return nil, err
	}
	channelCostsRaw, err := common.Marshal(cfg.ChannelCosts)
	if err != nil {
		return nil, err
	}
	routeCostsRaw, err := common.Marshal(cfg.RouteCosts)
	if err != nil {
		return nil, err
	}
	fixedCostsRaw, err := common.Marshal(cfg.ExtraFixedCosts)
	if err != nil {
		return nil, err
	}
	return map[string]string{
		"profit_analytics_setting.exclude_admin_users": strconv.FormatBool(cfg.ExcludeAdminUsers),
		"profit_analytics_setting.default_cost_ratio":  strconv.FormatFloat(cfg.DefaultCostRatio, 'f', -1, 64),
		"profit_analytics_setting.payment_fee_rate":    strconv.FormatFloat(cfg.PaymentFeeRate, 'f', -1, 64),
		"profit_analytics_setting.payment_fee_rates":   string(feeRatesRaw),
		"profit_analytics_setting.route_costs":         string(routeCostsRaw),
		"profit_analytics_setting.channel_costs":       string(channelCostsRaw),
		"profit_analytics_setting.extra_fixed_costs":   string(fixedCostsRaw),
	}, nil
}
