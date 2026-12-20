package model

import (
	"math"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
)

// Keep the same dimensions for the hourly trend and the user, model, group
// and channel totals. A channel can have a different selling price per model.
type ProfitUsageKey struct {
	UserID    int
	CreatedAt int64
	ChannelID int
	ModelName string
	UseGroup  string
}

type profitUsageRow struct {
	ProfitUsageKey
	Username            string
	Quota               int64
	Count               int64
	TokenUsed           int64
	CacheReadTokens     int64
	CacheCreationTokens int64
}

type ProfitCoverage struct {
	PendingBilled   float64 `json:"pending_billed"`
	PendingRequests int64   `json:"pending_requests"`
}

func (c *ProfitCoverage) addPending(pending ProfitCoverage) {
	c.PendingBilled += pending.PendingBilled
	c.PendingRequests += pending.PendingRequests
}

type ProfitRoute struct {
	ChannelID int    `json:"channel_id"`
	ModelName string `json:"model_name"`
	UseGroup  string `json:"use_group"`
}

func sameCostValue(left, right *float64) bool {
	return left == right || left != nil && right != nil && *left == *right
}

type profitPriceBook struct {
	currencyRate float64
	settings     operation_setting.ProfitAnalyticsSetting
	upstream     map[int]channelUpstreamRatioInfo
	pricing      ProfitPricingReference
	exceptions   map[ProfitRoute]operation_setting.ProfitChannelCostConfig
}

func newProfitPriceBook(cfg operation_setting.ProfitAnalyticsSetting, upstream map[int]channelUpstreamRatioInfo, pricing ProfitPricingReference) profitPriceBook {
	rules := make(map[ProfitRoute]operation_setting.ProfitChannelCostConfig, len(cfg.RouteCosts))
	for _, item := range cfg.RouteCosts {
		rules[ProfitRoute{item.ChannelID, item.ModelName, item.UseGroup}] = item.ProfitChannelCostConfig
	}
	return profitPriceBook{settings: cfg, upstream: upstream, pricing: pricing, exceptions: rules, currencyRate: 1}
}

func loadProfitPriceBook(cfg operation_setting.ProfitAnalyticsSetting, channels []Channel, pricing ProfitPricingReference, currencyRate float64) (profitPriceBook, error) {
	book := newProfitPriceBook(cfg, make(map[int]channelUpstreamRatioInfo, len(channels)), pricing)
	book.currencyRate = currencyRate
	for i := range channels {
		ch := &channels[i]
		book.upstream[ch.Id] = parseChannelUpstreamRatio(ch.Setting, ch.Group)
	}
	return book, nil
}

// Use the same rule precedence as the report when building the list of
// exceptions that still need attention after an upstream sync.
func PendingChannelPriceModels(channels []*Channel) (map[int][]string, error) {
	rows := make([]Channel, len(channels))
	for i, ch := range channels {
		rows[i] = *ch
	}
	groups, defaultRatio := loadProfitGroupRatios()
	pricing := ProfitPricingReference{GroupRatios: groups, DefaultGroupRatio: defaultRatio}
	book, err := loadProfitPriceBook(operation_setting.GetProfitAnalyticsSettingSnapshot(), rows, pricing, 1)
	if err != nil {
		return nil, err
	}
	pending := make(map[int][]string, len(channels))
	for _, ch := range channels {
		pending[ch.Id] = []string{}
		groups := ch.GetGroups()
		for _, name := range ch.GetModels() {
			for _, group := range groups {
				_, source := book.resolve(ProfitRoute{ch.Id, strings.TrimSpace(name), group})
				if source == ProfitCostSourcePending {
					pending[ch.Id] = append(pending[ch.Id], name)
					break
				}
			}
		}
	}
	return pending, nil
}

func (row profitUsageRow) route() ProfitRoute {
	return ProfitRoute{row.ChannelID, strings.TrimSpace(row.ModelName), strings.TrimSpace(row.UseGroup)}
}

// More specific exceptions take priority. Channel-specific matches precede
// shared model/group rules, which in turn precede the channel default.
func (book profitPriceBook) manualRule(route ProfitRoute) operation_setting.ProfitChannelCostConfig {
	if len(book.exceptions) > 0 {
		for _, channel := range []int{route.ChannelID, 0} {
			for _, key := range []ProfitRoute{{channel, route.ModelName, route.UseGroup}, {channel, route.ModelName, ""}, {channel, "", route.UseGroup}} {
				if rule, found := book.exceptions[key]; found {
					return rule
				}
			}
		}
	}
	rule := book.settings.ChannelCosts[strconv.Itoa(route.ChannelID)]
	if rule.PricingMode == operation_setting.ProfitPricingModeRatio && rule.PlatformValue == nil {
		if ratio := book.upstream[route.ChannelID].Ratio; ratio != nil {
			rule.UpstreamValue = ratio
		}
	}
	return rule
}

func (book profitPriceBook) resolve(route ProfitRoute) (operation_setting.ProfitChannelCostConfig, string) {
	rule := book.manualRule(route)
	info := book.upstream[route.ChannelID]
	explicitRatio := rule.PricingMode == operation_setting.ProfitPricingModeRatio && rule.UpstreamValue != nil && rule.PlatformValue == nil
	if !explicitRatio && (rule.CostRatio != nil || rule.UpstreamValue != nil) {
		return rule, ProfitCostSourceOverride
	}
	source := ProfitCostSourceChannel
	upstream := info.Ratio
	if explicitRatio {
		upstream = rule.UpstreamValue
		source = ProfitCostSourceOverride
	}
	if upstream != nil {
		platform := book.pricing.GroupRatios[route.UseGroup]
		if route.UseGroup == "" {
			platform = resolveGroupRatioForChannel("", info.GroupCSV, book.pricing.GroupRatios, book.pricing.DefaultGroupRatio)
		}
		if platform > 0 && *upstream <= operation_setting.MaxProfitCostRatio*platform {
			ratio := roundRatio6(*upstream / platform)
			rule.PricingMode = operation_setting.ProfitPricingModeRatio
			rule.CostRatio = &ratio
			rule.UpstreamValue = upstream
			rule.PlatformValue = &platform
			return rule, source
		}
	}
	return rule, ProfitCostSourcePending
}

// LogUsageDetail normalizes provider-specific input and cache accounting for
// both the personal usage ledger and the upstream cost report.
type LogUsageDetail struct {
	Claude        bool              `json:"claude"`
	Semantic      string            `json:"usage_semantic"`
	TotalInput    int               `json:"input_tokens_total"`
	Read          int               `json:"cache_tokens"`
	Write         int               `json:"cache_write_tokens"`
	Creation      int               `json:"cache_creation_tokens"`
	ShortCreation int               `json:"cache_creation_tokens_5m"`
	HourCreation  int               `json:"cache_creation_tokens_1h"`
	LongCreation  int               `json:"cache_creation_tokens_12h"`
	ImageInput    int               `json:"image_output"` // historical name for prompt image tokens
	CachedImage   *int              `json:"image_cache_tokens"`
	TaskID        string            `json:"task_id"`
	Actual        *int              `json:"actual_quota"`
	Surcharges    common.RawMessage `json:"tool_surcharges"`
	AudioInput    int               `json:"audio_input_token_count"`
}

func (d LogUsageDetail) Tokens(log *Log) (*dto.Usage, int) {
	read := max(0, d.Read)
	writes := max(0, d.Write, d.Creation, d.ShortCreation+d.HourCreation+d.LongCreation)
	usage := &dto.Usage{
		PromptTokens:     max(0, log.PromptTokens),
		CompletionTokens: max(0, log.CompletionTokens),
		PromptTokensDetails: dto.InputTokenDetails{
			CachedTokens:     read,
			CacheWriteTokens: writes,
			ImageTokens:      max(0, d.ImageInput),
		},
	}
	if d.CachedImage != nil {
		usage.PromptTokensDetails.CachedTokensDetails = &dto.CachedTokenDetails{ImageTokens: d.CachedImage}
	}
	input := max(usage.PromptTokens, read)
	if d.Claude || d.Semantic == "anthropic" {
		usage.UsageSemantic = "anthropic"
		usage.ClaudeCacheCreation5mTokens = max(0, d.ShortCreation)
		usage.ClaudeCacheCreation1hTokens = max(0, d.HourCreation)
		input = usage.PromptTokens + read + writes
	} else if d.LongCreation > 0 {
		usage.PromptTokensDetails.CacheWriteTokensDetails = &dto.CacheWriteTokenDetails{TTL12hTokens: d.LongCreation}
	}
	if d.TotalInput > 0 {
		input = d.TotalInput
	}
	if usage.UsageSemantic != "anthropic" {
		usage.PromptTokens = input
	}
	return usage, input
}

type profitQuantity struct {
	mode        string
	pricedQuota int64
	pricedLogs  int64
	seconds     float64
	units       int64
	fallback    int64
}

func loadProfitUsage(query *gorm.DB, start, end int64) ([]profitUsageRow, error) {
	var rows []profitUsageRow
	err := query.Select("user_id, MAX(username) AS username, created_at, channel_id, model_name, use_group, SUM(quota) AS quota, SUM(count) AS count, SUM(token_used) AS token_used, SUM(cache_read_tokens) AS cache_read_tokens, SUM(cache_creation_tokens) AS cache_creation_tokens").
		Where("created_at >= ? AND created_at <= ?", start, end).
		Group("user_id, created_at, channel_id, model_name, use_group").Scan(&rows).Error
	return rows, err
}

// Prefer structured settlement quantities. Earlier image handlers also saved
// the settled count in a structured message. Never count input references.
func profitLogUnits(other string, byOutput bool) (units int64, fallback bool) {
	var usage struct {
		ImageCount  *int64           `json:"image_count"`
		OutputCount *int64           `json:"output_count"`
		ActualQuota *int64           `json:"actual_quota"`
		PreQuota    *int64           `json:"pre_consumed_quota"`
		Facts       map[string]any   `json:"usage_facts"`
		Parts       []common.Message `json:"content_parts"`
	}
	if common.UnmarshalJsonStr(other, &usage) != nil {
		return 1, byOutput
	}
	if usage.ActualQuota != nil && usage.PreQuota != nil {
		// A task's positive settlement delta is another consume log, not a generation.
		return 0, false
	}
	if !byOutput {
		return 1, false
	}
	for _, count := range []*int64{usage.OutputCount, usage.ImageCount} {
		if count != nil && *count >= 0 && *count <= dto.MaxImageN {
			return *count, false
		}
	}
	for _, key := range []string{"output_count", "image_count", "video_count", "audio_count"} {
		if count, ok := usage.Facts[key].(float64); ok && count >= 0 && count <= dto.MaxImageN && count == float64(int64(count)) {
			return int64(count), false
		}
	}
	for _, part := range usage.Parts {
		if part.Key == "Image count {{count}}" {
			if count, ok := part.Params["count"].(float64); ok && count >= 1 && count <= dto.MaxImageN && count == float64(int64(count)) {
				return int64(count), false
			}
		}
	}
	return 1, true
}

func profitLogSeconds(other string) (float64, bool) {
	var usage struct {
		VideoSeconds float64 `json:"video_seconds"`
		Facts        struct {
			Seconds      float64 `json:"seconds"`
			VideoSeconds float64 `json:"video_seconds"`
			Duration     float64 `json:"duration"`
		} `json:"usage_facts"`
		ActualQuota *int `json:"actual_quota"`
		PreQuota    *int `json:"pre_consumed_quota"`
	}
	if common.UnmarshalJsonStr(other, &usage) != nil {
		return 0, false
	}
	if usage.ActualQuota != nil && usage.PreQuota != nil {
		return 0, true
	}
	for _, seconds := range []float64{usage.Facts.Seconds, usage.Facts.VideoSeconds, usage.Facts.Duration, usage.VideoSeconds} {
		if seconds != 0 {
			return seconds, seconds > 0 && seconds <= billingexpr.MaxVideoSeconds
		}
	}
	return 0, false
}

// The hourly ledger lacks individual price tiers, output counts and durations.
// Read detailed usage only from channels that need it.
func profitQuantities(book profitPriceBook, usage []profitUsageRow, start, end int64) (map[ProfitUsageKey]profitQuantity, error) {
	quantities := make(map[ProfitUsageKey]profitQuantity)
	remaining := make(map[ProfitUsageKey]int64)
	needsDetails := make(map[int]bool)
	var byRequest, detailed []int
	for _, row := range usage {
		rule, _ := book.resolve(row.route())
		quantity := profitQuantity{mode: rule.PricingMode}
		switch rule.PricingMode {
		case operation_setting.ProfitPricingModeSecond:
			// Missing duration stays pending. A request count cannot estimate seconds.
		case operation_setting.ProfitPricingModeOutput:
			quantity.units, quantity.fallback = row.Count, row.Count
		case operation_setting.ProfitPricingModeRequest:
			quantity.units = row.Count
		default:
			continue
		}
		needsDetails[row.ChannelID] = needsDetails[row.ChannelID] || rule.PricingMode != operation_setting.ProfitPricingModeRequest
		remaining[row.ProfitUsageKey] = row.Count
		quantities[row.ProfitUsageKey] = quantity
	}
	for channel, details := range needsDetails {
		if details {
			detailed = append(detailed, channel)
		} else {
			byRequest = append(byRequest, channel)
		}
	}
	if len(needsDetails) == 0 || LOG_DB == nil || (!common.UsingLogDatabase(common.DatabaseTypeClickHouse) && !LOG_DB.Migrator().HasTable(&Log{})) {
		return quantities, nil
	}
	// Per-request counts are already aggregated. Only fetch their settlement
	// adjustments, so a busy text channel does not transfer all its logs.
	filter := LOG_DB.Where("channel_id IN ?", detailed)
	if len(byRequest) > 0 {
		filter = LOG_DB.Where("channel_id IN ? AND other LIKE ?", byRequest, `%"actual_quota"%`)
		if len(detailed) > 0 {
			filter = filter.Or("channel_id IN ?", detailed)
		}
	}
	logs, err := LOG_DB.Model(&Log{}).Select("created_at", "user_id", "channel_id", "model_name", "group", "other", "prompt_tokens", "completion_tokens", "quota").
		Where("type = ? AND created_at >= ? AND created_at <= ?", LogTypeConsume, start, end).
		Where(filter).Order("created_at ASC").Rows()
	if err != nil {
		return nil, err
	}
	defer logs.Close()
	for logs.Next() {
		var key ProfitUsageKey
		var other *string
		var log Log
		if err := logs.Scan(&key.CreatedAt, &key.UserID, &key.ChannelID, &key.ModelName, &key.UseGroup, &other, &log.PromptTokens, &log.CompletionTokens, &log.Quota); err != nil {
			return nil, err
		}
		key.CreatedAt -= key.CreatedAt % 3600
		if remaining[key] <= 0 {
			continue
		}
		remaining[key]--
		quantity := quantities[key]
		if other != nil {
			log.Other = *other
		}
		switch quantity.mode {
		case operation_setting.ProfitPricingModeSecond:
			seconds, known := profitLogSeconds(log.Other)
			if !known {
				continue
			}
			quantity.seconds += seconds
		default:
			byOutput := quantity.mode == operation_setting.ProfitPricingModeOutput
			units, fallback := profitLogUnits(log.Other, byOutput)
			quantity.units += units - 1
			if byOutput && !fallback {
				quantity.fallback--
			}
		}
		quantity.pricedQuota += int64(log.Quota)
		quantity.pricedLogs++
		quantities[key] = quantity
	}
	return quantities, logs.Err()
}

// UpstreamCostEvent describes a single settled consumption or refund event used to
// deduct or restore a manually tracked upstream balance.
type UpstreamCostEvent struct {
	ChannelID int
	ModelName string
	UseGroup  string
	Quota     int
	OtherJSON string
	IsRefund  bool
}

// CalculateChannelUpstreamCostCNY computes the procurement cost delta in CNY for a
// single request or refund event using the same rule precedence as profit analytics.
// Returns known=false when pricing is pending, invalid, or does not represent an
// upstream bill (such as a local violation fee).
func CalculateChannelUpstreamCostCNY(ch *Channel, event UpstreamCostEvent) (float64, bool) {
	if ch == nil || event.ChannelID <= 0 {
		return 0, false
	}
	var eventMeta struct {
		ViolationFee bool `json:"violation_fee"`
		ActualQuota  *int `json:"actual_quota"`
		PreQuota     *int `json:"pre_consumed_quota"`
	}
	isSettlementDelta := false
	if strings.TrimSpace(event.OtherJSON) != "" && common.UnmarshalJsonStr(event.OtherJSON, &eventMeta) == nil {
		if eventMeta.ViolationFee {
			return 0, false
		}
		isSettlementDelta = eventMeta.ActualQuota != nil && eventMeta.PreQuota != nil
	}

	groupRatios, defaultGroupRatio := loadProfitGroupRatios()
	pricing := ProfitPricingReference{
		GroupRatios:       groupRatios,
		DefaultGroupRatio: defaultGroupRatio,
	}
	currency := profitCurrencyMeta()
	cfg := operation_setting.GetProfitAnalyticsSettingSnapshot()
	book := newProfitPriceBook(cfg, map[int]channelUpstreamRatioInfo{
		ch.Id: parseChannelUpstreamRatio(ch.Setting, ch.Group),
	}, pricing)
	book.currencyRate = currency.USDToCurrencyRate

	rule, source := book.resolve(ProfitRoute{
		ChannelID: ch.Id,
		ModelName: strings.TrimSpace(event.ModelName),
		UseGroup:  strings.TrimSpace(event.UseGroup),
	})
	if source == ProfitCostSourcePending {
		return 0, false
	}
	if rule.PricingMode == operation_setting.ProfitPricingModeFree {
		return 0, true
	}

	var costLocal float64
	switch rule.PricingMode {
	case operation_setting.ProfitPricingModeSecond:
		if event.IsRefund && isSettlementDelta {
			return 0, true
		}
		if rule.UpstreamValue == nil {
			return 0, false
		}
		seconds, ok := profitLogSeconds(event.OtherJSON)
		if !ok {
			return 0, false
		}
		costLocal = seconds * *rule.UpstreamValue
	case operation_setting.ProfitPricingModeRequest:
		if event.IsRefund && isSettlementDelta {
			return 0, true
		}
		if rule.UpstreamValue == nil {
			return 0, false
		}
		units, _ := profitLogUnits(event.OtherJSON, false)
		costLocal = float64(units) * *rule.UpstreamValue
	case operation_setting.ProfitPricingModeOutput:
		if event.IsRefund && isSettlementDelta {
			return 0, true
		}
		if rule.UpstreamValue == nil {
			return 0, false
		}
		units, _ := profitLogUnits(event.OtherJSON, true)
		costLocal = float64(units) * *rule.UpstreamValue
	default:
		if rule.CostRatio == nil {
			return 0, false
		}
		absQuota := int64(max(0, event.Quota))
		_, billedLocal := quotaToUSDAndLocal(absQuota, currency)
		costLocal = billedLocal * *rule.CostRatio
	}

	localToCNY := 1.0
	if currency.DisplayType != operation_setting.QuotaDisplayTypeCNY {
		if currency.USDToCurrencyRate <= 0 {
			return 0, false
		}
		localToCNY = operation_setting.EffectiveUSDExchangeRate() / currency.USDToCurrencyRate
	}
	costCNY := costLocal * localToCNY
	if math.IsNaN(costCNY) || math.IsInf(costCNY, 0) || costCNY < 0 {
		return 0, false
	}
	if event.IsRefund {
		costCNY = -costCNY
	}
	return costCNY, true
}

func (row profitUsageRow) upstreamCost(book profitPriceBook, billed float64, quantities map[ProfitUsageKey]profitQuantity) (float64, ProfitCoverage) {
	rule, source := book.resolve(row.route())
	quantity := quantities[row.ProfitUsageKey]
	switch quantity.mode {
	case operation_setting.ProfitPricingModeSecond:
		var pending ProfitCoverage
		if quantity.pricedLogs < row.Count {
			if quantity.pricedQuota < 0 || quantity.pricedQuota > row.Quota {
				return 0, ProfitCoverage{PendingBilled: billed, PendingRequests: row.Count}
			}
			pending.PendingRequests = row.Count - quantity.pricedLogs
			if row.Quota > 0 {
				pending.PendingBilled = billed * float64(row.Quota-quantity.pricedQuota) / float64(row.Quota)
			}
		}
		return quantity.seconds * *rule.UpstreamValue, pending
	case operation_setting.ProfitPricingModeRequest, operation_setting.ProfitPricingModeOutput:
		return float64(quantity.units) * *rule.UpstreamValue, ProfitCoverage{}
	}
	if source == ProfitCostSourcePending || rule.CostRatio == nil {
		return 0, ProfitCoverage{PendingBilled: billed, PendingRequests: row.Count}
	}
	return billed * *rule.CostRatio, ProfitCoverage{}
}
