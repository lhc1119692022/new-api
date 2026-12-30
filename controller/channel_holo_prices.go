package controller

import (
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/service"
	ops "github.com/QuantumNous/new-api/setting/operation_setting"
)

// HOLO uses the same catalogue revision for different account prices. A
// public response must never overwrite a channel's account-specific quote.
const (
	holoCatalog        = service.DirectAPIConsole + "/api/pricing"
	holoAccountCatalog = holoCatalog + "#account"
	holoGateway        = service.DirectAPIGateway
)

// ParseHoloAccountQuote reads a single row exported from the signed-in CNY
// console. The caller supplies only the pricing row, never session headers.
func ParseHoloAccountQuote(row common.RawMessage, group string) (ops.UpstreamModelPrice, bool) {
	var item upstreamPricingItem
	if common.Unmarshal(row, &item) != nil {
		return ops.UpstreamModelPrice{}, false
	}
	return item.price(group, holoAccountCatalog)
}

func (item upstreamPricingItem) holoPrice(group string, account bool) (ops.UpstreamModelPrice, bool) {
	price := ops.UpstreamModelPrice{UpstreamModel: item.ModelName, Currency: "CNY"}
	if !account || group == "" || !slices.Contains(item.EnableGroups, group) || item.PriceUnconfigured ||
		len(item.PluginVariants) != 0 || item.BillingExpr != "" || len(item.GroupBillingExprs)+len(item.BillingGroupExpr) > 0 ||
		item.QuotaType == nil || *item.QuotaType != 1 {
		return price, false
	}
	for _, currency := range []string{item.Currency, item.PriceCurrency, item.CurrencyCode} {
		if currency != "" && !strings.EqualFold(currency, "CNY") {
			return price, false
		}
	}
	for _, raw := range []common.RawMessage{item.Price, item.GroupPrices, item.DurationPrices, item.ResolutionPrices, item.VideoPerSecond, item.GroupModelPrices, item.GroupQualityPrices} {
		if v := strings.TrimSpace(string(raw)); v != "" && v != "null" && v != "{}" && v != "[]" {
			return price, false
		}
	}
	unit := item.BillingUnits[group]
	if unit == "" || item.BillingUnit != "" && item.BillingUnit != unit {
		return price, false
	}
	// The console can describe an image request more precisely as per output.
	if item.PriceUnit != "" && item.PriceUnit != unit {
		if item.PriceUnit != "image" || unit != "request" {
			return price, false
		}
		unit = "image"
	}
	price.PricingMode = item.fixedPriceMode(unit)
	if unit == "second" {
		price.PricingMode = ops.ProfitPricingModeSecond
	}
	if unit != "second" && unit != "image" && unit != "request" {
		return price, false
	}
	if len(item.DimensionPrices) == 0 || string(item.DimensionPrices) == "null" {
		if item.ModelPrice == nil || *item.ModelPrice <= 0 {
			return price, false
		}
		price.UpstreamValue = *item.ModelPrice
		return price, price.Validate() == nil
	}
	var schedules map[string]map[string]float64
	if common.Unmarshal(item.DimensionPrices, &schedules) != nil || len(schedules[group]) == 0 || unit == "image" {
		// Including 1.5K, 3K and layers in a single scalar would underquote.
		return price, false
	}
	price.VideoRates = ops.VideoRates{}
	for tier, value := range schedules[group] {
		res, reference := strings.CutSuffix(tier, "-reference")
		if value <= 0 || !slices.Contains([]string{"360p", "480p", "540p", "720p", "768p", "1080p", "2k", "4k"}, res) {
			return price, false
		}
		rate := price.VideoRates[res]
		if reference {
			if unit != "second" {
				return price, false
			}
			rate.WithReference = common.GetPointer(value)
		} else {
			rate.Price = value
		}
		price.VideoRates[res] = rate
	}
	return price, price.Validate() == nil
}
