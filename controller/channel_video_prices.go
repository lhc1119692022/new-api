package controller

import (
	"reflect"
	"regexp"
	"slices"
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
	videoCatalogYY2    = "https://api.yy2img.ai/v1/pricing"
	yy2VideoGroup      = "【视频+图片】通用"
	kivoFlash          = "kivo-seedance-2.6-flash"
	nonoPerClip        = "nono-seedance-2.6-特惠-720p-按次"
	yy2KlingPerClip    = "SM-kling4.5-1080P满参-按条"
)

func is808VideoDeal(name string) bool {
	return name == kivoFlash || name == nonoPerClip
}

func isYY2VideoDeal(name string) bool {
	return name == "官网GW-低价-seedance-2.0-mini" || name == "官网GW-低价-seedance-2.5-flash" || name == yy2KlingPerClip
}

// The video site's USD label denotes wallet units. One unit costs CNY 1
// for these verified offers only. Omit unrelated rows rather than marking
// their previously saved prices unsupported during a partial sync.
func (catalog *upstreamPricingCatalog) indexYY2VideoPrices(body []byte) bool {
	var payload struct {
		Success  bool                `json:"success"`
		Currency string              `json:"currency"`
		Data     []common.RawMessage `json:"data"`
	}
	if common.Unmarshal(body, &payload) != nil || !payload.Success || payload.Currency != "USD" {
		return false
	}
	catalog.rows = make(map[string][]common.RawMessage)
	for _, raw := range payload.Data {
		var key struct {
			Name string `json:"model"`
		}
		if common.Unmarshal(raw, &key) == nil && isYY2VideoDeal(key.Name) {
			catalog.rows[key.Name] = append(catalog.rows[key.Name], raw)
		}
	}
	return len(catalog.rows) > 0
}

func (catalog upstreamPricingCatalog) yy2VideoQuote(name, group string) (operation_setting.UpstreamModelPrice, bool, bool) {
	price := operation_setting.UpstreamModelPrice{UpstreamModel: name, Currency: "CNY"}
	rows := catalog.rows[name]
	if len(rows) == 0 {
		return price, false, false
	}
	var offer struct {
		Group     string              `json:"group"`
		GroupName string              `json:"group_name"`
		Type      string              `json:"type"`
		Status    string              `json:"pricing_status"`
		Billing   string              `json:"billing_type"`
		Fees      []common.RawMessage `json:"additional_fees"`
		Pricing   []struct {
			Field      string  `json:"field"`
			Unit       string  `json:"unit"`
			Price      float64 `json:"price"`
			Resolution string  `json:"resolution"`
			Mode       string  `json:"mode"`
			Operation  string  `json:"operation"`
		} `json:"pricing"`
	}
	if group != yy2VideoGroup || len(rows) != 1 || common.Unmarshal(rows[0], &offer) != nil ||
		offer.Group != "视频模型" || offer.GroupName != group || offer.Type != "video" || offer.Status != "ready" || offer.Fees == nil || len(offer.Fees) != 0 {
		return price, true, false
	}
	if name == yy2KlingPerClip {
		if offer.Billing != "per_request" || len(offer.Pricing) != 1 {
			return price, true, false
		}
		tier := offer.Pricing[0]
		if tier.Field != "request_count" || tier.Unit != "request" || tier.Price <= 0 || tier.Resolution != "" || tier.Mode != "" || tier.Operation != "" {
			return price, true, false
		}
		price.PricingMode = operation_setting.ProfitPricingModeRequest
		price.UpstreamValue = tier.Price
	} else {
		if offer.Billing != "per_second" || len(offer.Pricing) != 2 {
			return price, true, false
		}
		price.PricingMode = operation_setting.ProfitPricingModeSecond
		price.VideoRates = make(operation_setting.VideoRates, 2)
		for _, tier := range offer.Pricing {
			if tier.Field != "duration_seconds" || tier.Unit != "second" || tier.Mode != "" || tier.Operation != "" || (tier.Resolution != "480p" && tier.Resolution != "720p") {
				return price, true, false
			}
			price.VideoRates[tier.Resolution] = operation_setting.VideoRate{Price: tier.Price}
		}
		if len(price.VideoRates) != 2 {
			return price, true, false
		}
	}
	return price, true, price.Validate() == nil
}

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
		// Only these sd2.0 offers have verified wallet parity. A changed
		// billing mode or group must not inherit the same interpretation.
		verified := is808VideoDeal(item.ModelName)
		if verified {
			if group != "sd2.0" || !slices.Contains(item.EnableGroups, group) || item.QuotaType == nil || item.BillingMode != "" ||
				item.Currency != "" || item.PriceCurrency != "" || item.CurrencyCode != "" || len(item.Price)+len(item.GroupPrices) != 0 {
				return price, false
			}
			if item.ModelName == nonoPerClip {
				if *item.QuotaType != 1 || item.ModelPrice == nil || *item.ModelPrice <= 0 || (item.PriceUnit != "" && item.PriceUnit != "request") || len(item.VideoPerSecond) != 0 {
					return price, false
				}
				price.Currency = "CNY"
				price.PricingMode = operation_setting.ProfitPricingModeRequest
				price.UpstreamValue = *item.ModelPrice
				return price, price.Validate() == nil
			}
		}
		var schedule struct {
			Prices    map[string]float64 `json:"prices"`
			Input     map[string]float64 `json:"input_prices"`
			Reference map[string]float64 `json:"reference_video_output_prices"`
		}
		if item.PriceUnit != "second" || common.Unmarshal(item.VideoPerSecond, &schedule) != nil || len(schedule.Prices) == 0 ||
			(len(schedule.Input) != 0 && len(schedule.Input) != len(schedule.Prices)) || (len(schedule.Reference) != 0 && !reflect.DeepEqual(schedule.Reference, schedule.Prices)) {
			return price, false
		}
		if verified && (*item.QuotaType != 2 || len(schedule.Prices) != 3 || len(schedule.Input) != 3 || len(schedule.Reference) != 3 ||
			schedule.Prices["480p"] <= 0 || schedule.Prices["720p"] <= 0 || schedule.Prices["1080p"] <= 0) {
			return price, false
		}
		price.Currency = "unconfirmed"
		if verified || operation_setting.EffectiveUSDExchangeRate() == 1 {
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
	// Low tiers charge input and output time separately. The reference
	// column is not an inclusive output rate until 1080p.
	flash26 := item.ModelName == "S-2.6-flash-官转"
	seedance26 := item.ModelName == "S-2.6-官转" || flash26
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
			if key == "720p" || flash26 && key == "480p" {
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
		if !flash26 {
			expected = append(expected, "4k")
		} else if _, ok := price.VideoRates["480p"]; ok {
			if !strings.Contains(strings.ToUpper(item.Description), "480P/720P 按同秒价逐秒加收") {
				return price, false
			}
			expected = append(expected, "480p")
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
