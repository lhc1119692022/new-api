package controller

import (
	"reflect"
	"regexp"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

// Only parse the documented, explicit fee disclosures. A changed format must
// not silently drop an input charge or reuse yesterday's price.
var (
	kivoTransfer = regexp.MustCompile(`另计传输[¥￥]([0-9]+(?:\.[0-9]+)?)/GB`)
	kivoSeconds  = regexp.MustCompile(`(?:每开始1秒|原片每秒|输入视频总时长加新增时长每秒)[¥￥]([0-9]+(?:\.[0-9]+)?)`)
	h3ImageFee   = regexp.MustCompile(`第6[-–]9张每张([0-9]+(?:\.[0-9]+)?)元`)
	omniImageFee = regexp.MustCompile(`前5张免费[，,]超出加收([0-9]+(?:\.[0-9]+)?)一张`)
	omniVideoFee = regexp.MustCompile(`参考视频[^|]*[，,]([0-9]+(?:\.[0-9]+)?)元/秒`)
)

func videoFee(description string, pattern *regexp.Regexp) *float64 {
	match := pattern.FindStringSubmatch(strings.Join(strings.Fields(description), ""))
	if len(match) != 2 {
		return nil
	}
	value, err := strconv.ParseFloat(match[1], 64)
	if err != nil || value <= 0 {
		return nil
	}
	return &value
}

const (
	videoCatalog808    = "https://va.808relay.com/api/"
	videoCatalogKazang = "https://newapi.prompt-hubs.com/api/"
)

func requiresVideoSchedule(source string) bool {
	return strings.HasPrefix(source, videoCatalog808) || strings.HasPrefix(source, videoCatalogKazang)
}

type videoQuoteTier struct {
	Label     string   `json:"label"`
	Unit      string   `json:"unit"`
	Price     *float64 `json:"request"`
	Reference *float64 `json:"reference_request"`
}

type videoQuoteSchedule struct {
	Currency string           `json:"currency"`
	Unit     string           `json:"unit"`
	Price    *float64         `json:"request"`
	Tiers    []videoQuoteTier `json:"tiers"`
}

// The four contracted tools share the transfer rate published with subtitle
// removal. A standalone model_price is not sufficient evidence for either fee.
func (catalog upstreamPricingCatalog) kivoInputQuote(item upstreamPricingItem, group string) (operation_setting.UpstreamModelPrice, bool) {
	price := operation_setting.UpstreamModelPrice{UpstreamModel: item.ModelName}
	switch item.ModelName {
	case "kivo-erase-subtitles", "kivo-video-upscale", "kivo-video-edit", "kivo-video-extend":
	default:
		return price, false
	}
	if item.PriceUnconfigured || item.QuotaType == nil || *item.QuotaType != 1 || item.ModelPrice == nil || item.BillingExpr != "" || len(item.PluginVariants)+len(item.GroupBillingExprs)+len(item.BillingGroupExpr) != 0 {
		return price, false
	}
	if group == "" {
		if len(item.EnableGroups) != 1 {
			return price, false
		}
		group = item.EnableGroups[0]
	}
	source, found := catalog.item("kivo-erase-subtitles", group)
	if !found || source.PriceUnconfigured || source.ModelName == "" || len(source.EnableGroups) == 0 {
		return price, false
	}
	transfer := videoFee(source.Description, kivoTransfer)
	seconds := videoFee(item.Description, kivoSeconds)
	if transfer == nil || seconds == nil || *seconds != *item.ModelPrice {
		return price, false
	}
	if own := videoFee(item.Description, kivoTransfer); own != nil && *own != *transfer {
		return price, false
	}
	price.Currency = "CNY"
	price.PricingMode = operation_setting.ProfitPricingModeSecond
	price.VideoRates = operation_setting.VideoRates{"input": {Price: *seconds, UploadGB: transfer}}
	return price, price.Validate() == nil
}

// The same wire fields have different meanings on different upstreams. Never
// interpret an unknown schedule as a flat price, even when model_price is set.
func (item upstreamPricingItem) videoQuote(source, group, publicName string) (operation_setting.UpstreamModelPrice, bool) {
	price := operation_setting.UpstreamModelPrice{UpstreamModel: item.ModelName}
	if item.ModelName == "" || item.PriceUnconfigured || len(item.PluginVariants) > 0 || len(item.GroupBillingExprs)+len(item.BillingGroupExpr) > 0 || item.BillingExpr != "" {
		return price, false
	}
	for _, raw := range []common.RawMessage{item.DurationPrices, item.ResolutionPrices} {
		if len(raw) > 0 && string(raw) != "null" {
			return price, false
		}
	}
	switch source {
	case videoCatalog808 + "pricing":
		// 808 publishes CNY offers against a USD-labelled balance. Only at
		// site parity do the two interpretations have the same local cost.
		var schedule struct {
			Prices    map[string]float64 `json:"prices"`
			Input     map[string]float64 `json:"input_prices"`
			Reference map[string]float64 `json:"reference_video_output_prices"`
		}
		if item.PriceUnit != "second" || common.Unmarshal(item.VideoPerSecond, &schedule) != nil || len(schedule.Prices) == 0 ||
			(len(schedule.Input) != 0 && len(schedule.Input) != len(schedule.Prices)) || (len(schedule.Reference) != 0 && !reflect.DeepEqual(schedule.Reference, schedule.Prices)) {
			return price, false
		}
		price.Currency = "unconfirmed"
		if operation_setting.EffectiveUSDExchangeRate() == 1 {
			price.Currency = "CNY"
		}
		price.PricingMode = operation_setting.ProfitPricingModeSecond
		price.VideoRates = make(operation_setting.VideoRates, len(schedule.Prices))
		for key, value := range schedule.Prices {
			rate := operation_setting.VideoRate{Price: value}
			if len(schedule.Input) > 0 {
				input, found := schedule.Input[key]
				if !found {
					return price, false
				}
				rate.InputSecond = &input
			}
			price.VideoRates[key] = rate
		}
	case videoCatalogKazang + "pricing":
		var schedule videoQuoteSchedule
		if common.Unmarshal(item.Price, &schedule) != nil || schedule.Currency != "CNY" {
			return price, false
		}
		if len(item.GroupPrices) != 0 {
			var groups map[string]videoQuoteSchedule
			if common.Unmarshal(item.GroupPrices, &groups) != nil {
				return price, false
			}
			if group != "" {
				var found bool
				if schedule, found = groups[group]; !found || schedule.Currency != "CNY" {
					return price, false
				}
			} else {
				for _, candidate := range groups {
					if !reflect.DeepEqual(candidate, schedule) {
						return price, false
					}
				}
			}
		}
		return item.kazangVideoQuote(schedule, publicName)
	default:
		return price, false
	}
	return price, price.Validate() == nil
}

func (item upstreamPricingItem) kazangVideoQuote(schedule videoQuoteSchedule, publicName string) (operation_setting.UpstreamModelPrice, bool) {
	price := operation_setting.UpstreamModelPrice{UpstreamModel: item.ModelName, Currency: schedule.Currency}
	if item.ModelName == "seed-tts-3.0" && schedule.Unit == "request" && len(schedule.Tiers) == 1 {
		tier := schedule.Tiers[0]
		if tier.Unit != "request" || tier.Label != "1000字符" || tier.Price == nil || *tier.Price <= 0 || tier.Reference != nil {
			return price, false
		}
		price.PricingMode = operation_setting.ProfitPricingModeChars
		price.UpstreamValue = *tier.Price
		return price, price.Validate() == nil
	}
	if item.ModelName == "seed-audio-1.5" && schedule.Unit == "second" && len(schedule.Tiers) == 2 {
		var audio operation_setting.VideoRate
		for _, tier := range schedule.Tiers {
			if tier.Unit != "second" || tier.Price == nil || tier.Reference != nil {
				return price, false
			}
			switch tier.Label {
			case "无参考视频":
				audio.Price = *tier.Price
			case "含参考视频":
				audio.WithReference = tier.Price
			}
		}
		price.PricingMode = operation_setting.ProfitPricingModeSecond
		price.VideoRates = operation_setting.VideoRates{"audio": audio}
		return price, price.Validate() == nil
	}
	switch schedule.Unit {
	case "second":
		price.PricingMode = operation_setting.ProfitPricingModeSecond
	case "request":
		price.PricingMode = operation_setting.ProfitPricingModeRequest
	default:
		return price, false
	}
	// Seedance 2.6 bills reference seconds at the base rate for 720p only.
	// Higher resolutions use a single, inclusive price per output second.
	seedance26 := item.ModelName == "S-2.6-官转" || item.ModelName == "S-2.6-flash-官转"
	switch item.ModelName {
	case "S-2.6-官转", "S-2.6-flash-官转":
		if schedule.Unit != "second" {
			return price, false
		}
	case "S-2.0-官转-线路四", "S-2.0fast满血-线路四", "视频超分", "动作迁移", "Midjourney-全系列", "gemini-3.8-flash-tts", "minimax-speech-2.8-hd", "suno-v5.5", "suno-v6":
		if schedule.Unit != "request" || len(schedule.Tiers) != 0 || schedule.Price == nil || *schedule.Price <= 0 {
			return price, false
		}
		price.UpstreamValue = *schedule.Price
		return price, price.Validate() == nil
	case "S-2.5-官转", "S-2.0-官转", "S-2.5满血-线路五", "S-2.5-Flash", "S-2.0-Fast", "S-2.0-Mini", "wan-3.0-prime-线路十", "可灵4.5-Preview-线路十一", "minimax_h3", "MiniMax-H3-LH", "MAGI2-1080-官方", "muse-video-2-180秒", "grok-imagine-video-1.5", "grok-imagine-video-1.5-lite", "relayvsr-高质量超分":
		if schedule.Unit != "second" {
			return price, false
		}
	case "S-2.5-线路四", "minimax-h3-30s", "megi2-线路九", "gemini-omni-1.1-flash", "gemini-omni-1.2-flash":
		if schedule.Unit != "request" {
			return price, false
		}
	default:
		return price, false
	}
	price.VideoRates = make(operation_setting.VideoRates)
	for _, tier := range schedule.Tiers {
		if tier.Price == nil || tier.Unit != schedule.Unit {
			return price, false
		}
		key := strings.ToLower(strings.TrimSpace(tier.Label))
		switch key {
		case "768":
			key = "768p"
		case "tier 1":
			if item.ModelName != "muse-video-2-180秒" {
				return price, false
			}
			key = "720p"
		case "2-15秒":
			key = "short"
		case "20/30秒":
			key = "long"
		}
		if _, duplicate := price.VideoRates[key]; duplicate {
			return price, false
		}
		rate := operation_setting.VideoRate{Price: *tier.Price}
		if seedance26 {
			if key == "720p" {
				rate.InputSecond = tier.Price
			} else if tier.Reference != nil && *tier.Reference > 0 {
				rate.WithReference = tier.Reference
			} else {
				return price, false
			}
		} else if tier.Reference != nil && *tier.Reference != rate.Price {
			if item.ModelName != "S-2.5-官转" && item.ModelName != "S-2.0-官转" {
				return price, false
			}
			rate.WithReference = tier.Reference
		}
		// These per-input supplements are published in the description, not
		// the resolution table. A changed or absent disclosure needs review.
		switch item.ModelName {
		case "MiniMax-H3-LH", "minimax_h3":
			rate.ExtraImage = videoFee(item.Description, h3ImageFee)
			if rate.ExtraImage == nil {
				return price, false
			}
			if item.ModelName == "minimax_h3" {
				if !strings.Contains(item.Description, "参考视频每秒按当前分辨率单价加收") {
					return price, false
				}
				rate.InputSecond = tier.Price
			}
		case "gemini-omni-1.1-flash", "gemini-omni-1.2-flash":
			rate.ExtraImage = videoFee(item.Description, omniImageFee)
			rate.InputSecond = videoFee(item.Description, omniVideoFee)
			if rate.ExtraImage == nil || rate.InputSecond == nil {
				return price, false
			}
		}
		price.VideoRates[key] = rate
	}
	if seedance26 {
		expected := []string{"720p", "1080p"}
		if item.ModelName == "S-2.6-官转" {
			expected = append(expected, "4k")
		}
		if len(price.VideoRates) != len(expected) {
			return price, false
		}
		for _, tier := range expected {
			if _, ok := price.VideoRates[tier]; !ok {
				return price, false
			}
		}
	}
	if price.Validate() != nil {
		return price, false
	}
	if item.ModelName == "可灵4.5-Preview-线路十一" {
		resolution := map[string]string{"kling-4.5-样片-受限": "480p", "kling-4.5-draft-受限": "480p", "kling-4.5-受限": "1080p"}[publicName]
		rate, found := price.VideoRates[resolution]
		if !found {
			return price, false
		}
		price.VideoRates = operation_setting.VideoRates{resolution: rate}
	}
	if len(price.VideoRates) == 1 {
		for _, rate := range price.VideoRates {
			if rate.WithReference == nil && rate.ExtraImage == nil && rate.InputSecond == nil {
				price.VideoRates = nil
				price.UpstreamValue = rate.Price
			}
		}
	}
	return price, true
}
