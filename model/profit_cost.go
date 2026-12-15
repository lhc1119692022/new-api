package model

import (
	"slices"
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
	lists        map[int]ChannelPriceList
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
	lists, err := loadPriceLists(0)
	if err != nil {
		return profitPriceBook{}, err
	}
	book := newProfitPriceBook(cfg, make(map[int]channelUpstreamRatioInfo, len(channels)), pricing)
	book.currencyRate = currencyRate
	book.lists = make(map[int]ChannelPriceList, len(lists))
	for i := range channels {
		ch := &channels[i]
		book.upstream[ch.Id] = parseChannelUpstreamRatio(ch.Setting, ch.Group)
		if list, found := lists[ch.Id]; found {
			book.lists[ch.Id] = list.forChannel(ch)
		}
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
	} else if list, found := book.lists[route.ChannelID]; found && route.ModelName != "" {
		if slices.Contains(list.UnsupportedModels, route.ModelName) {
			return rule, ProfitCostSourcePending
		}
		if price, ok := list.UpstreamPrices[route.ModelName]; ok {
			// Published fixed unit prices already represent the purchase price.
			// Only token schedules use the manually configured group multiplier.
			value := price.UpstreamValue * book.currencyRate
			if price.PricingMode == operation_setting.ProfitPricingModeRatio {
				if upstream == nil {
					return rule, ProfitCostSourcePending
				}
				value *= *upstream
			}
			rule.PricingMode = price.PricingMode
			rule.UpstreamValue = &value
			return rule, ProfitCostSourceUpstream
		}
	}
	if upstream != nil {
		platform := book.pricing.GroupRatios[route.UseGroup]
		if route.UseGroup == "" {
			platform = resolveGroupRatioForChannel("", info.GroupCSV, book.pricing.GroupRatios, book.pricing.DefaultGroupRatio)
		}
		if platform > 0 && (explicitRatio || *upstream != platform) && *upstream <= operation_setting.MaxProfitCostRatio*platform {
			ratio := roundRatio6(*upstream / platform)
			rule.CostRatio = &ratio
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

// Use the same input/cache normalization as relay settlement. Pick the
// upstream tier on each request, never on the hourly aggregate.
func upstreamTokenCost(log *Log, price operation_setting.UpstreamModelPrice, multiplier float64) (float64, bool) {
	var detail struct {
		LogUsageDetail
		BillingTokens *struct {
			Image       int  `json:"img"`
			CachedImage int  `json:"img_cr"`
			ImageOut    *int `json:"img_o"`
			AudioIn     int  `json:"ai"`
			AudioOut    int  `json:"ao"`
		} `json:"billing_tokens"`
	}
	if log.Other != "" && common.UnmarshalJsonStr(log.Other, &detail) != nil {
		return 0, false
	}
	if detail.Actual != nil {
		return 0, true
	}
	usage, input := detail.Tokens(log)
	if input+usage.CompletionTokens == 0 || detail.AudioInput > 0 || len(detail.Surcharges) > 0 {
		return 0, false
	}
	if price.LongContext != nil && input > price.AboveTokens {
		price = *price.LongContext
	}
	if tokens := detail.BillingTokens; tokens != nil {
		if tokens.AudioIn > 0 || tokens.AudioOut > 0 {
			return 0, false
		}
		if detail.ImageInput == 0 {
			usage.PromptTokensDetails.ImageTokens = tokens.Image + tokens.CachedImage
		}
		if tokens.ImageOut != nil {
			if *tokens.ImageOut < 0 || *tokens.ImageOut > usage.CompletionTokens {
				return 0, false
			}
			usage.CompletionTokenDetails.ImageTokens = *tokens.ImageOut
		}
	}
	if price.ImageOutputRatio != nil && usage.CompletionTokens > 0 && (detail.BillingTokens == nil || detail.BillingTokens.ImageOut == nil) {
		return 0, false
	}
	if price.ImageCacheRatio != nil && usage.PromptTokensDetails.ImageTokens > 0 && detail.Read > 0 && detail.CachedImage == nil {
		return 0, false
	}
	vars := map[string]bool{"cr": true, "cc": true, "cc1h": price.CacheHourRatio != nil, "cc12h": price.CacheLongRatio != nil, "img": price.ImageRatio != nil, "img_cr": price.ImageCacheRatio != nil, "img_o": price.ImageOutputRatio != nil}
	t := billingexpr.BuildTieredTokenParams(usage, usage.UsageSemantic == "anthropic", vars)
	units := t.P
	for _, part := range []struct {
		count  float64
		factor *float64
	}{
		{t.C, price.CompletionRatio}, {t.CR, price.CacheRatio}, {t.CC, price.CacheCreationRatio},
		{t.CC1h, price.CacheHourRatio}, {t.CC12h, price.CacheLongRatio},
	} {
		if part.count == 0 {
			continue
		}
		if part.factor == nil {
			return 0, false
		}
		units += part.count * *part.factor
	}
	if price.ImageRatio != nil {
		units += t.Img * *price.ImageRatio
	}
	if price.ImageCacheRatio != nil {
		units += t.ImgCR * *price.ImageCacheRatio
	}
	if price.ImageOutputRatio != nil {
		units += t.ImgO * *price.ImageOutputRatio
	}
	return units * price.UpstreamValue * multiplier * 2 / 1e6, true
}

type profitQuantity struct {
	mode        string
	logCost     float64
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
		rule, source := book.resolve(row.route())
		quantity := profitQuantity{mode: rule.PricingMode}
		switch rule.PricingMode {
		case operation_setting.ProfitPricingModeRatio:
			if source != ProfitCostSourceUpstream {
				continue
			}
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
		case operation_setting.ProfitPricingModeRatio:
			price := book.lists[key.ChannelID].UpstreamPrices[strings.TrimSpace(key.ModelName)]
			multiplier := *book.upstream[key.ChannelID].Ratio * book.currencyRate
			cost, known := upstreamTokenCost(&log, price, multiplier)
			if !known {
				continue
			}
			quantity.logCost += cost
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

func (row profitUsageRow) upstreamCost(book profitPriceBook, billed float64, quantities map[ProfitUsageKey]profitQuantity) (float64, ProfitCoverage) {
	rule, source := book.resolve(row.route())
	quantity := quantities[row.ProfitUsageKey]
	switch quantity.mode {
	case operation_setting.ProfitPricingModeRatio, operation_setting.ProfitPricingModeSecond:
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
		if quantity.mode == operation_setting.ProfitPricingModeSecond {
			return quantity.seconds * *rule.UpstreamValue, pending
		}
		return quantity.logCost, pending
	case operation_setting.ProfitPricingModeRequest, operation_setting.ProfitPricingModeOutput:
		return float64(quantity.units) * *rule.UpstreamValue, ProfitCoverage{}
	}
	if source == ProfitCostSourcePending || rule.CostRatio == nil {
		return 0, ProfitCoverage{PendingBilled: billed, PendingRequests: row.Count}
	}
	return billed * *rule.CostRatio, ProfitCoverage{}
}
