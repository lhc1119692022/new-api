package controller

import (
	"reflect"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

// Sub2API's public model plaza quotes prices per token before the group's
// rate multiplier. Groups with the same multiplier can have different prices.
type plazaRates struct {
	Input       *float64 `json:"input_price"`
	Output      *float64 `json:"output_price"`
	CacheRead   *float64 `json:"cache_read_price"`
	CacheWrite  *float64 `json:"cache_write_price"`
	CacheHour   *float64 `json:"cache_write_1h_price"`
	CacheLong   *float64 `json:"cache_write_12h_price"`
	ImageInput  *float64 `json:"image_input_price"`
	ImageOutput *float64 `json:"image_output_price"`
	PerRequest  *float64 `json:"per_request_price"`
}

type plazaOffer struct {
	group string
	ratio float64
	basis string
	raw   common.RawMessage
}

func (catalog *upstreamPricingCatalog) indexModelPlaza(body []byte) bool {
	var payload struct {
		Code int `json:"code"`
		Data struct {
			Groups []struct {
				ID     common.RawMessage `json:"id"`
				Name   string            `json:"name"`
				Ratio  *float64          `json:"rate_multiplier"`
				Models []struct {
					Name    string            `json:"name"`
					Basis   string            `json:"long_context_basis"`
					Pricing common.RawMessage `json:"pricing"`
				} `json:"models"`
			} `json:"groups"`
		} `json:"data"`
	}
	if common.Unmarshal(body, &payload) != nil || payload.Code != 0 {
		return false
	}
	groups := upstreamPricingEnvelope{GroupRatio: make(map[string]*float64)}
	groupModels := make(map[string]map[string]struct{})
	offers := make(map[string][]plazaOffer)
	// Count before filtering: even an unusable duplicate makes an ID or
	// display name ambiguous. ID-less catalogues still work by name.
	idsByName := make(map[string]int64)
	idCounts := make(map[int64]int)
	for _, group := range payload.Data.Groups {
		name := strings.TrimSpace(group.Name)
		var id int64
		if len(group.ID) != 0 && common.Unmarshal(group.ID, &id) == nil && id > 0 && id <= dto.MaxUpstreamGroupID {
			idCounts[id]++
		}
		if _, duplicate := idsByName[name]; duplicate || utf8.RuneCountInString(name) > 64 {
			id = 0
		}
		idsByName[name] = id
		if name == "" || name == "auto" || group.Ratio == nil || *group.Ratio < 0 || *group.Ratio > dto.MaxUpstreamGroupRatio {
			continue
		}
		groups.GroupRatio[name] = group.Ratio
		for _, item := range group.Models {
			offers[item.Name] = append(offers[item.Name], plazaOffer{name, *group.Ratio, item.Basis, item.Pricing})
			if modelName := strings.TrimSpace(item.Name); modelName != "" {
				if groupModels[name] == nil {
					groupModels[name] = make(map[string]struct{})
				}
				groupModels[name][modelName] = struct{}{}
			}
		}
	}
	if len(groups.GroupRatio) == 0 {
		return false
	}
	catalog.groups = groups.groups()
	for i, opt := range catalog.groups {
		if id := idsByName[opt.Group]; idCounts[id] == 1 {
			catalog.groups[i].GroupID = id
		}
	}
	catalog.groupModels = groupModels
	catalog.plaza = offers
	return true
}

// Keep a previously selected group. A handwritten multiplier can identify
// a token schedule, but fixed unit prices must agree across groups.
func (catalog upstreamPricingCatalog) plazaPrice(name, group string, ratio *float64) (operation_setting.UpstreamModelPrice, bool, bool) {
	var price operation_setting.UpstreamModelPrice
	offers := catalog.plaza[name]
	matchTokenRate := group == "" && ratio != nil && slices.ContainsFunc(offers, func(offer plazaOffer) bool {
		if !nearlyEqual(offer.ratio, *ratio) {
			return false
		}
		candidate, ok := offer.price(name)
		return ok && candidate.PricingMode == operation_setting.ProfitPricingModeRatio
	})
	found := false
	for _, offer := range offers {
		if group != "" && offer.group != group || matchTokenRate && !nearlyEqual(offer.ratio, *ratio) {
			continue
		}
		candidate, ok := offer.price(name)
		if !ok || found && !reflect.DeepEqual(price, candidate) {
			return price, true, false
		}
		price, found = candidate, true
	}
	return price, found, found
}

func (offer plazaOffer) price(name string) (operation_setting.UpstreamModelPrice, bool) {
	price := operation_setting.UpstreamModelPrice{UpstreamModel: name}
	var entry struct {
		plazaRates
		Mode      string `json:"billing_mode"`
		Currency  string `json:"currency"`
		Intervals []struct {
			plazaRates
			Min int  `json:"min_tokens"`
			Max *int `json:"max_tokens"`
		} `json:"intervals"`
	}
	if common.Unmarshal(offer.raw, &entry) != nil || entry.Currency != "" && !strings.EqualFold(entry.Currency, "USD") {
		return price, false
	}
	switch entry.Mode {
	case "per_request", "image", "video":
		if entry.PerRequest == nil {
			return price, false
		}
		for _, tier := range entry.Intervals {
			if tier.PerRequest == nil || *tier.PerRequest != *entry.PerRequest {
				return price, false
			}
		}
		price.PricingMode = operation_setting.ProfitPricingModeRequest
		if entry.Mode == "image" {
			price.PricingMode = operation_setting.ProfitPricingModeOutput
		} else if entry.Mode == "video" {
			price.PricingMode = operation_setting.ProfitPricingModeSecond
		}
		price.UpstreamValue = *entry.PerRequest
	case "token":
		switch len(entry.Intervals) {
		case 0:
			price = entry.tokenPrice(name)
		case 2:
			short, long := entry.Intervals[0], entry.Intervals[1]
			if offer.basis != "whole_request" || short.Min != 0 || short.Max == nil ||
				*short.Max <= 0 || *short.Max != long.Min || long.Max != nil {
				return price, false
			}
			price = short.tokenPrice(name)
			next := long.tokenPrice(name)
			price.AboveTokens, price.LongContext = *short.Max, &next
		default:
			return price, false
		}
	default:
		return price, false
	}
	return price, price.Validate() == nil
}

func (rates plazaRates) tokenPrice(name string) operation_setting.UpstreamModelPrice {
	if rates.Input == nil || *rates.Input <= 0 || rates.Output == nil {
		return operation_setting.UpstreamModelPrice{}
	}
	ratio := func(value *float64) *float64 {
		if value == nil {
			return nil
		}
		return common.GetPointer(*value / *rates.Input)
	}
	return operation_setting.UpstreamModelPrice{
		UpstreamModel:      name,
		PricingMode:        operation_setting.ProfitPricingModeRatio,
		UpstreamValue:      *rates.Input * 500_000,
		CompletionRatio:    ratio(rates.Output),
		CacheRatio:         ratio(rates.CacheRead),
		CacheCreationRatio: ratio(rates.CacheWrite),
		CacheHourRatio:     ratio(rates.CacheHour),
		CacheLongRatio:     ratio(rates.CacheLong),
		ImageRatio:         ratio(rates.ImageInput),
		ImageOutputRatio:   ratio(rates.ImageOutput),
	}
}
