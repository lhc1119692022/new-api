package model

import (
	"math"
	"slices"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/pluginkit"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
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
	renamed      map[string]string
}

func newProfitPriceBook(cfg operation_setting.ProfitAnalyticsSetting, upstream map[int]channelUpstreamRatioInfo, pricing ProfitPricingReference) profitPriceBook {
	rules := make(map[ProfitRoute]operation_setting.ProfitChannelCostConfig, len(cfg.RouteCosts))
	for _, item := range cfg.RouteCosts {
		rules[ProfitRoute{item.ChannelID, item.ModelName, item.UseGroup}] = item.ProfitChannelCostConfig
	}
	return profitPriceBook{settings: cfg, upstream: upstream, pricing: pricing, exceptions: rules, currencyRate: 1, renamed: jsplugin.SeedanceModelRenames()}
}

func loadProfitPriceBook(cfg operation_setting.ProfitAnalyticsSetting, channels []Channel, pricing ProfitPricingReference, currencyRate float64) (profitPriceBook, error) {
	book := newProfitPriceBook(cfg, make(map[int]channelUpstreamRatioInfo, len(channels)), pricing)
	book.currencyRate = currencyRate
	for i := range channels {
		ch := &channels[i]
		book.upstream[ch.Id] = parseChannelUpstreamRatio(ch)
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
				rule, source := book.resolve(ProfitRoute{ch.Id, strings.TrimSpace(name), group})
				if source == ProfitCostSourcePending || rule.HasPendingTier() {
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

// A selling expression identifies the quantity, never the purchase price. Use
// the executing channel's override before group and model defaults, as at submit.
func (info channelUpstreamRatioInfo) sellingUnit(name, group string) string {
	if name == "" {
		return ""
	}
	mapped, cyclic := FollowChannelModelMapping(info.Mapping, name)
	if cyclic {
		return "task"
	}
	// A type-60 gateway may bind several plugins. Use the same ascending
	// key order as task routing; a different model's binding must not mask
	// a matching plugin override with the group or model fallback.
	generation := jsplugin.DefaultRegistry.Generation()
	var pluginKey string
	for _, key := range info.PluginKeys {
		plugin, loaded := generation.Get(key)
		if loaded && (slices.Contains(plugin.Meta.Models, name) || slices.Contains(plugin.Meta.Models, mapped)) {
			pluginKey = key
			break
		}
		_, direct := billing_setting.GetPluginBillingExpr(key, name)
		_, alias := billing_setting.GetPluginBillingExpr(key, mapped)
		if direct || alias {
			pluginKey = key
			break
		}
	}
	expr, overridden, ok := billing_setting.ResolveTaskBillingExprForGroup(pluginKey, group, name, mapped)
	if !ok {
		// Legacy ModelPrice on an ordinary relay still uses group-ratio
		// procurement. Only a bound task can use it as a per-call fallback.
		if pluginKey == "" {
			return ""
		}
		_, priced := ratio_setting.GetModelPrice(name, false)
		_, defaultPrice := ratio_setting.GetDefaultModelPriceMap()[name]
		if priced || defaultPrice {
			return operation_setting.ProfitPricingModeRequest
		}
		return ""
	}
	vars := billingexpr.UsedVars(expr)
	if vars["u"] {
		keys := billingexpr.UsedUsageKeys(expr)
		switch {
		case keys["seconds"] && !keys["calls"]:
			return operation_setting.ProfitPricingModeSecond
		case keys["calls"] && !keys["seconds"]:
			return operation_setting.ProfitPricingModeRequest
		case keys["image_count"]:
			return operation_setting.ProfitPricingModeOutput
		case keys["units"] && (name == "seed-tts-3-0" || mapped == "seed-tts-3.0"):
			return operation_setting.ProfitPricingModeChars
		default:
			return "task"
		}
	}
	if overridden {
		return operation_setting.ProfitPricingModeRequest
	}
	if billingexpr.IsTaskFixedRequestExpr(expr) {
		switch {
		case vars["video_seconds"]:
			return operation_setting.ProfitPricingModeSecond
		case vars["image_count"]:
			return operation_setting.ProfitPricingModeOutput
		default:
			return operation_setting.ProfitPricingModeRequest
		}
	}
	// A conditional token/request expression has no single unit. Its fixed
	// branch must not silently inherit the channel's token multiplier.
	if billingexpr.UsesFixedPricing(expr) {
		return "task"
	}
	return ""
}

func (book profitPriceBook) resolve(route ProfitRoute) (operation_setting.ProfitChannelCostConfig, string) {
	// Historical usage retains the submitted ID, but procurement rules move
	// with the public model. Never rewrite the original log lookup key.
	if name, ok := book.renamed[route.ModelName]; ok {
		route.ModelName = name
	}
	rule := book.manualRule(route)
	info := book.upstream[route.ChannelID]
	explicitRatio := rule.PricingMode == operation_setting.ProfitPricingModeRatio && rule.UpstreamValue != nil && rule.PlatformValue == nil
	if !explicitRatio && (rule.CostRatio != nil || rule.UpstreamValue != nil || rule.VideoRates != nil || rule.ImageRates != nil) {
		return rule, ProfitCostSourceOverride
	}
	// A token multiplier alone is not a quote for an independently billed
	// request, output or task. Explicit operator rules still take precedence.
	if !explicitRatio && info.sellingUnit(route.ModelName, route.UseGroup) != "" {
		return rule, ProfitCostSourcePending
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
	videoRates  operation_setting.VideoRates
	imageRates  operation_setting.ImageRates
	tierCost    float64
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

type procurementLog struct {
	TaskID              string            `json:"task_id"`
	Failed              bool              `json:"task_failed"`
	Actual              *int              `json:"actual_quota"`
	Pre                 *int              `json:"pre_consumed_quota"`
	Facts               common.RawMessage `json:"usage_facts,omitempty"`
	VideoSeconds        *float64          `json:"video_seconds,omitempty"`
	ImageCount          *int              `json:"image_count,omitempty"`
	ReferenceImageCount *int              `json:"reference_image_count,omitempty"`
	MatchedTier         string            `json:"matched_tier,omitempty"`
	Admin               *struct {
		ImageCostTier      string `json:"image_cost_tier,omitempty"`
		ImagePurchaseCount *int   `json:"image_purchase_count,omitempty"`
	} `json:"admin_info,omitempty"`
}

func (entry procurementLog) adjustment() bool {
	return entry.Actual != nil && entry.Pre != nil
}

// Strip the delta markers before pricing a final usage vector in place of
// its reservation. The public log remains unchanged.
func (entry procurementLog) settledUsage() string {
	entry.Actual, entry.Pre = nil, nil
	raw, _ := common.Marshal(entry)
	return string(raw)
}

// Prefer structured settlement quantities. Earlier image handlers also saved
// the settled count in a structured message. Never count input references.
func profitLogUnits(other string, byOutput bool) (units int64, fallback bool) {
	var usage struct {
		Failed      bool             `json:"task_failed"`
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
	if usage.Failed || usage.ActualQuota != nil && usage.PreQuota != nil {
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
		Failed       bool    `json:"task_failed"`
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
	if usage.Failed || usage.ActualQuota != nil && usage.PreQuota != nil {
		return 0, true
	}
	for _, seconds := range []float64{usage.Facts.Seconds, usage.Facts.VideoSeconds, usage.Facts.Duration, usage.VideoSeconds} {
		if seconds != 0 {
			return seconds, seconds > 0 && seconds <= billingexpr.MaxVideoSeconds
		}
	}
	return 0, false
}

// Tiered quotes require the actual usage vector. Do not treat a missing
// reference fact as zero or charge a second time for a settlement log.
func videoPurchaseCost(rates operation_setting.VideoRates, mode, modelName, other string) (cost, seconds float64, known bool) {
	var detail struct {
		Failed bool `json:"task_failed"`
		Actual *int `json:"actual_quota"`
		Pre    *int `json:"pre_consumed_quota"`
		Facts  struct {
			Resolution string   `json:"resolution"`
			Duration   string   `json:"duration_tier"`
			Reference  string   `json:"has_reference_video"`
			Seconds    float64  `json:"seconds"`
			Calls      float64  `json:"calls"`
			Input      *float64 `json:"input_video_seconds"`
			Extra      *float64 `json:"extra_reference_images"`
			UploadGB   *float64 `json:"upload_gb"`
		} `json:"usage_facts"`
	}
	if common.UnmarshalJsonStr(other, &detail) != nil {
		return 0, 0, false
	}
	if detail.Failed || detail.Actual != nil && detail.Pre != nil {
		return 0, 0, true
	}
	facts := detail.Facts
	if rate, input := rates["input"]; input {
		// These quantities were measured at submission. An older log with
		// no transfer measurement is unpriced, never a zero-byte upload.
		if rate.UploadGB == nil || facts.UploadGB == nil || *facts.UploadGB <= 0 || *facts.UploadGB > pluginkit.MaxUsageCount || facts.Seconds <= 0 || facts.Seconds > billingexpr.MaxVideoSeconds {
			return 0, 0, false
		}
		seconds = facts.Seconds
		switch strings.TrimPrefix(modelName, "kivo-") {
		case "video-extend":
			if facts.Input == nil || *facts.Input <= 0 || *facts.Input > 60 || seconds < 4 || seconds > 30 || math.Trunc(seconds) != seconds {
				return 0, 0, false
			}
			seconds += *facts.Input
		case "video-upscale":
			seconds = max(5, seconds)
		case "video-edit":
			if seconds > 60 {
				return 0, 0, false
			}
		case "erase-subtitles":
			seconds = math.Ceil(seconds)
		default:
			return 0, 0, false
		}
		transfer := *facts.UploadGB * *rate.UploadGB
		return seconds*rate.Price + transfer, seconds, true
	}
	key := strings.ToLower(facts.Resolution)
	if _, byDuration := rates["short"]; byDuration {
		key = facts.Duration
	} else if _, audio := rates["audio"]; audio {
		key = "audio"
	}
	rate, found := rates[key]
	if !found {
		return 0, 0, false
	}
	if rate.ReferencePending && facts.Reference != "none" {
		return 0, 0, false
	}
	unit := rate.Price
	if rate.WithReference != nil {
		switch facts.Reference {
		case "video":
			unit = *rate.WithReference
		case "none":
		default:
			return 0, 0, false
		}
	}
	quantity := facts.Seconds
	if mode == operation_setting.ProfitPricingModeRequest {
		if facts.Calls != 1 {
			return 0, 0, false
		}
		quantity = 1
	}
	if quantity <= 0 || quantity > billingexpr.MaxVideoSeconds {
		return 0, 0, false
	}
	cost = quantity * unit
	if rate.InputSecond != nil {
		// Older Seedance logs only recorded whether there was a reference.
		// Only an explicit absence proves zero billable input seconds.
		switch {
		case facts.Reference == "none":
			if facts.Input != nil && *facts.Input != 0 {
				return 0, 0, false
			}
		case facts.Input == nil || *facts.Input < 0 || *facts.Input > billingexpr.MaxVideoSeconds:
			return 0, 0, false
		case facts.Reference == "video" && *facts.Input == 0:
			return 0, 0, false
		default:
			cost += *facts.Input * *rate.InputSecond
		}
	}
	if rate.ExtraImage != nil {
		if facts.Extra == nil || *facts.Extra < 0 || *facts.Extra > dto.MaxImageN || math.Trunc(*facts.Extra) != *facts.Extra {
			return 0, 0, false
		}
		cost += *facts.Extra * *rate.ExtraImage
	}
	return cost, facts.Seconds, true
}

// A missing tier or text unit is not one default-priced request. By default
// procurement follows delivery; only a verified server-side exception can increase it.
func mediaPurchaseCost(images operation_setting.ImageRates, perThousand *float64, other string) (float64, int64, bool) {
	var detail procurementLog
	if common.UnmarshalJsonStr(other, &detail) != nil {
		return 0, 0, false
	}
	if detail.Failed || detail.adjustment() {
		return 0, 0, true
	}
	if images == nil {
		var facts struct {
			Units int64 `json:"units"`
		}
		// The speech adapter bills 1–10 started blocks of 1,000 characters.
		if perThousand == nil || common.Unmarshal(detail.Facts, &facts) != nil || facts.Units < 1 || facts.Units > 10 {
			return 0, 0, false
		}
		return *perThousand * float64(facts.Units), facts.Units, true
	}
	tier := ""
	if detail.Admin != nil {
		tier = detail.Admin.ImageCostTier
	}
	if tier == "" && (detail.MatchedTier == "1k" || detail.MatchedTier == "2k" || detail.MatchedTier == "4k" || detail.MatchedTier == "8k" || detail.MatchedTier == "768") {
		// Historical FLUX logs have explicit resolution tiers. A generic
		// "image" label or an approximate pixel bucket cannot identify a rate.
		tier = detail.MatchedTier
	}
	price, ok := images[tier]
	if !ok && (tier == "1k" || tier == "2k" || tier == "4k") && images["8k"] > 0 {
		price, ok = images["standard"]
	}
	if !ok || detail.ImageCount != nil && (*detail.ImageCount < 0 || *detail.ImageCount > dto.MaxImageN) {
		return 0, 0, false
	}
	units, fallback := profitLogUnits(other, true)
	if detail.Admin != nil && detail.Admin.ImagePurchaseCount != nil {
		purchased := *detail.Admin.ImagePurchaseCount
		if fallback || detail.ImageCount == nil || *detail.ImageCount <= 0 || int64(purchased) < units || purchased > dto.MaxImageN {
			return 0, 0, false
		}
		units = int64(purchased)
	}
	cost := price * float64(units)
	if rate, afterFirst := images["reference"], images["reference_after_first"]; rate > 0 || afterFirst > 0 {
		if fallback || detail.ReferenceImageCount == nil || *detail.ReferenceImageCount < 0 || *detail.ReferenceImageCount > 14 {
			return 0, 0, false
		}
		if units > 0 {
			cost += rate*float64(*detail.ReferenceImageCount) + afterFirst*float64(max(0, *detail.ReferenceImageCount-1))
		}
	}
	return cost, units, true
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
		quantity := profitQuantity{mode: rule.PricingMode, videoRates: rule.VideoRates, imageRates: rule.ImageRates}
		switch {
		case rule.VideoRates != nil || rule.ImageRates != nil || rule.PricingMode == operation_setting.ProfitPricingModeChars || rule.PricingMode == operation_setting.ProfitPricingModeSecond:
			// Missing duration stays pending. A request count cannot estimate seconds.
		case rule.PricingMode == operation_setting.ProfitPricingModeOutput:
			quantity.units, quantity.fallback = row.Count, row.Count
		case rule.PricingMode == operation_setting.ProfitPricingModeRequest:
			quantity.units = row.Count
		default:
			continue
		}
		needsDetails[row.ChannelID] = needsDetails[row.ChannelID] || rule.VideoRates != nil || rule.PricingMode != operation_setting.ProfitPricingModeRequest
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
	// Attribute final cost and any refund to the original request, even
	// when settlement falls in the next report. Only adjustments may cross
	// the boundary; the original consumes below stay in the requested period.
	settlementEnd := max(end, common.GetTimestamp())
	if constant.TaskTimeoutMinutes > 0 {
		settlementEnd = min(settlementEnd, end+int64(constant.TaskTimeoutMinutes)*60)
	}
	type taskKey struct {
		ProfitRoute
		user int
		id   string
	}
	type adjustment struct {
		entry  procurementLog
		refund int
	}
	adjustments := make(map[taskKey]adjustment)
	var channels []int
	for channel := range needsDetails {
		channels = append(channels, channel)
	}
	changes, err := LOG_DB.Model(&Log{}).Select("user_id", "channel_id", "model_name", "group", "other", "type", "quota").
		Where("channel_id IN ? AND created_at >= ? AND created_at <= ?", channels, start, settlementEnd).
		Where("type = ? OR (type = ? AND other LIKE ?)", LogTypeRefund, LogTypeConsume, `%"actual_quota"%`).
		Order("created_at ASC").Rows()
	if err != nil {
		return nil, err
	}
	for changes.Next() {
		var key taskKey
		var other *string
		var change adjustment
		var kind, quota int
		if err := changes.Scan(&key.user, &key.ChannelID, &key.ModelName, &key.UseGroup, &other, &kind, &quota); err != nil {
			changes.Close()
			return nil, err
		}
		if other == nil || common.UnmarshalJsonStr(*other, &change.entry) != nil || change.entry.TaskID == "" {
			continue
		}
		key.id = change.entry.TaskID
		if kind == LogTypeRefund {
			change.refund = quota
			if !change.entry.adjustment() {
				change.entry.Failed = true
			}
		}
		adjustments[key] = change
	}
	changes.Close()
	if err := changes.Err(); err != nil {
		return nil, err
	}
	// Same-price completions have no adjustment log. Join their measured
	// quantities to the original request, never add another sale or request.
	if len(detailed) > 0 && DB.Migrator().HasTable(&Task{}) {
		var tasks []Task
		if err := DB.Select("user_id", "channel_id", "group", "task_id", "properties", "procurement_usage").
			Where("channel_id IN ? AND status = ? AND submit_time <= ? AND finish_time >= ?", detailed, TaskStatusSuccess, end, start).
			Where("procurement_usage IS NOT NULL").Find(&tasks).Error; err != nil {
			return nil, err
		}
		for _, task := range tasks {
			key := taskKey{ProfitRoute{task.ChannelId, task.Properties.OriginModelName, task.Group}, task.UserId, task.TaskID}
			if _, present := adjustments[key]; present {
				continue
			}
			var entry procurementLog
			if err := common.UnmarshalJsonStr(*task.ProcurementUsage, &entry); err != nil {
				return nil, err
			}
			adjustments[key] = adjustment{entry: entry}
		}
	}
	if len(byRequest) > 0 {
		filter = filter.Or("channel_id IN ? AND other LIKE ?", byRequest, `%"task_id"%`)
	}
	logs, err := LOG_DB.Model(&Log{}).Select("created_at", "user_id", "channel_id", "model_name", "group", "other", "quota").
		Where("type = ? AND created_at >= ? AND created_at <= ?", LogTypeConsume, start, end).
		Where(filter).Order("created_at ASC").Rows()
	if err != nil {
		return nil, err
	}
	defer logs.Close()
	rows := make(map[ProfitUsageKey]*profitUsageRow, len(quantities))
	for i := range usage {
		rows[usage[i].ProfitUsageKey] = &usage[i]
	}
	for logs.Next() {
		var key ProfitUsageKey
		var other *string
		var log Log
		if err := logs.Scan(&key.CreatedAt, &key.UserID, &key.ChannelID, &key.ModelName, &key.UseGroup, &other, &log.Quota); err != nil {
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
		if len(adjustments) > 0 {
			var primary procurementLog
			if common.UnmarshalJsonStr(log.Other, &primary) == nil && primary.TaskID != "" && !primary.adjustment() {
				row := rows[key]
				id := taskKey{row.route(), key.UserID, primary.TaskID}
				if change, ok := adjustments[id]; ok && change.refund >= 0 && change.refund <= log.Quota && int64(change.refund) <= row.Quota {
					delete(adjustments, id)
					row.Quota -= int64(change.refund)
					log.Quota -= change.refund
					if change.entry.Failed || len(change.entry.Facts) > 0 || change.entry.VideoSeconds != nil || change.entry.ImageCount != nil {
						log.Other = change.entry.settledUsage()
					}
				}
			}
		}
		switch {
		case quantity.imageRates != nil || quantity.mode == operation_setting.ProfitPricingModeChars:
			rule, _ := book.resolve(rows[key].route())
			cost, units, known := mediaPurchaseCost(quantity.imageRates, rule.UpstreamValue, log.Other)
			if !known {
				continue
			}
			quantity.tierCost += cost
			quantity.units += units
		case quantity.videoRates != nil:
			cost, seconds, known := videoPurchaseCost(quantity.videoRates, quantity.mode, key.ModelName, log.Other)
			if !known {
				continue
			}
			quantity.tierCost += cost
			if quantity.mode == operation_setting.ProfitPricingModeSecond {
				quantity.seconds += seconds
			} else {
				units, _ := profitLogUnits(log.Other, false)
				quantity.units += units
			}
		case quantity.mode == operation_setting.ProfitPricingModeSecond:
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

// ReferenceUSD reprices each request before grouping: a context threshold applies to one
// request, and input/output/cache prices need not scale together.
func ReferenceUSD(modelName string, createdAt int64, ref *console_setting.OfficialModelPrice, usage *dto.Usage, input int) (float64, bool) {
	if ref != nil {
		if ref.USDPerRequest != nil {
			return *ref.USDPerRequest, true
		}
		if input > 0 && ref.InputUSDPerMillion == nil || usage.CompletionTokens > 0 && ref.OutputUSDPerMillion == nil {
			return 0, false
		}
		var cost float64
		if ref.InputUSDPerMillion != nil {
			cost += float64(input) * *ref.InputUSDPerMillion
		}
		if ref.OutputUSDPerMillion != nil {
			cost += float64(usage.CompletionTokens) * *ref.OutputUSDPerMillion
		}
		return cost / 1e6, input+usage.CompletionTokens > 0
	}
	expr := billing_setting.GetReferenceExpr(modelName, createdAt)
	if expr == "" {
		return 0, false
	}
	vars := billingexpr.UsedVars(expr)
	params := billingexpr.BuildTieredTokenParams(usage, usage.UsageSemantic == "anthropic", vars)
	raw, trace, err := billingexpr.RunExprWithRequest(expr, params, billingexpr.RequestInput{})
	if err != nil || trace.BillingUnit == billingexpr.BillingUnitToken && input+usage.CompletionTokens == 0 {
		return 0, false
	}
	return raw / 1e6, true
}

// UpstreamCostEvent describes a single settled consumption or refund event used to
// deduct or restore a manually tracked upstream balance.
type UpstreamCostEvent struct {
	// TaskID is set only for a durable job with a separate settlement step.
	// An image relay can also log a task_id, but is already settled on delivery.
	TaskID           string
	ChannelID        int
	ModelName        string
	UseGroup         string
	Quota            int
	OtherJSON        string
	PromptTokens     int
	CompletionTokens int
	IsRefund         bool
}

// SellingCostBasis is opt-in for quotes only. NetFraction is the share of the
// selling price actually collected, before the additional cost of one order.
type SellingCostBasis struct {
	NetFraction float64
	ExtraCNY    float64
	// TargetMargin is a fraction of net receipts. Nil precision leaves the
	// existing unrounded break-even quote unchanged.
	TargetMargin float64
	Precision    *int
	// A migration preview must use the exact locked offer rather than the
	// process-global live ledger, which may not have been initialized.
	ImageQuote operation_setting.ImageRates
}

// CalculateChannelUpstreamCostCNY normally returns the procurement delta,
// including negative refunds. With a selling basis it returns the break-even
// charge for the same purchase instead. Unknown prices are never free quotes.
func CalculateChannelUpstreamCostCNY(ch *Channel, event UpstreamCostEvent, basis ...SellingCostBasis) (float64, bool) {
	if len(basis) == 0 {
		return calculateUpstreamCost(ch, event, nil, nil)
	}
	if len(basis) != 1 || ch == nil || ch.Id != event.ChannelID || event.IsRefund {
		return 0, false
	}
	b := basis[0]
	if !(b.NetFraction > 0 && b.NetFraction <= 1) || b.ExtraCNY < 0 || math.IsNaN(b.ExtraCNY) || math.IsInf(b.ExtraCNY, 0) {
		return 0, false
	}
	var cost float64
	var known bool
	if b.ImageQuote != nil {
		cost, _, known = mediaPurchaseCost(b.ImageQuote, nil, event.OtherJSON)
	} else {
		cost, known = calculateUpstreamCost(ch, event, nil, nil)
	}
	if !known || cost < 0 {
		return 0, false
	}
	if !(b.TargetMargin >= 0 && b.TargetMargin < 1) {
		return 0, false
	}
	floor := (cost + b.ExtraCNY) / (b.NetFraction * (1 - b.TargetMargin))
	if b.Precision != nil {
		floor = common.RoundUpSellingPrice(floor, *b.Precision)
	}
	if math.IsInf(floor, 0) || math.IsNaN(floor) {
		return 0, false
	}
	return floor, true
}

// A free cash purchase can still consume a finite grant. Only the manual
// balance ledger may use this estimate; profit reporting always sees zero.
func manualCreditCost(ch *Channel, event UpstreamCostEvent, info channelUpstreamRatioInfo, manual *ManualBalanceEvent) (float64, bool) {
	manual.Reason = "credit"
	site := ch.UpstreamSiteKey()
	price, rate := operation_setting.ManualCreditPricing(site, ch.Id)
	amount := 0.0
	if price != nil {
		manual.Source = "credit"
		amount = *price
	} else {
		if !strings.HasPrefix(site, "official:") || rate <= 0 {
			return 0, false
		}
		manual.Source = "reference"
		name, cycle := FollowChannelModelMapping(info.Mapping, event.ModelName)
		if cycle {
			return 0, false
		}
		var detail struct {
			LogUsageDetail
			Admin struct {
				Path            string `json:"usage_billing_path"`
				EstimateInputs  bool   `json:"usage_estimate_inputs"`
				EstimateOutputs bool   `json:"usage_estimate_outputs"`
				ImageOutput     int    `json:"image_output_tokens"`
			} `json:"admin_info"`
			Billing struct {
				ImageOutput int `json:"img_o"`
			} `json:"billing_tokens"`
		}
		if event.OtherJSON != "" && common.UnmarshalJsonStr(event.OtherJSON, &detail) != nil {
			return 0, false
		}
		ref := console_setting.GetOfficialModelPrices()[name]
		usage, input := detail.Tokens(&Log{PromptTokens: event.PromptTokens, CompletionTokens: event.CompletionTokens})
		if ref == nil || ref.USDPerRequest == nil {
			manual.Reason = "usage"
			if estimatedLogUsage(detail.Admin.Path, detail.Admin.EstimateInputs, detail.Admin.EstimateOutputs) ||
				event.PromptTokens < 0 || event.CompletionTokens < 0 ||
				(common.IsImageGenerationModel(name) && event.CompletionTokens == 0) {
				return 0, false
			}
			if ref == nil {
				expr := billing_setting.GetReferenceExpr(name, manual.At)
				if expr == "" {
					manual.Reason = "credit"
					return 0, false
				}
				vars := billingexpr.UsedVars(expr)
				if vars["video_seconds"] || vars["image_count"] {
					return 0, false
				}
				if vars["img_o"] {
					images := detail.Admin.ImageOutput
					if images == 0 {
						images = detail.Billing.ImageOutput
					}
					if images <= 0 || images > event.CompletionTokens {
						return 0, false
					}
					usage.CompletionTokenDetails.ImageTokens = images
				}
			}
		}
		usd, known := ReferenceUSD(name, manual.At, ref, usage, input)
		if !known {
			return 0, false
		}
		amount = usd * rate
	}
	if amount <= 0 || math.IsNaN(amount) || math.IsInf(amount, 0) {
		return 0, false
	}
	if event.IsRefund {
		amount = -amount
	}
	return amount, true
}

func calculateUpstreamCost(ch *Channel, event UpstreamCostEvent, manual *ManualBalanceEvent, task *manualTaskCharge) (float64, bool) {
	if ch == nil || event.ChannelID <= 0 {
		return 0, false
	}
	var eventMeta struct {
		procurementLog
		ViolationFee bool `json:"violation_fee"`
	}
	isSettlementDelta := false
	if strings.TrimSpace(event.OtherJSON) != "" {
		if common.UnmarshalJsonStr(event.OtherJSON, &eventMeta) != nil {
			return 0, false
		}
		if eventMeta.ViolationFee {
			// Local fees have no upstream transaction or pending price.
			return 0, manual != nil
		}
		if eventMeta.Failed {
			return 0, true
		}
		isSettlementDelta = eventMeta.adjustment()
	}

	groupRatios, defaultGroupRatio := loadProfitGroupRatios()
	pricing := ProfitPricingReference{
		GroupRatios:       groupRatios,
		DefaultGroupRatio: defaultGroupRatio,
	}
	currency := profitCurrencyMeta()
	currency.USDExchangeRate = operation_setting.EffectiveUSDExchangeRate()
	cfg := operation_setting.GetProfitAnalyticsSettingSnapshot()
	book := newProfitPriceBook(cfg, map[int]channelUpstreamRatioInfo{
		ch.Id: parseChannelUpstreamRatio(ch),
	}, pricing)
	book.currencyRate = currency.USDToCurrencyRate

	rule, source := book.resolve(ProfitRoute{
		ChannelID: ch.Id,
		ModelName: strings.TrimSpace(event.ModelName),
		UseGroup:  strings.TrimSpace(event.UseGroup),
	})
	unitSettlement := rule.VideoRates != nil || rule.PricingMode == operation_setting.ProfitPricingModeSecond || rule.PricingMode == operation_setting.ProfitPricingModeOutput
	if isSettlementDelta && *eventMeta.Actual == *eventMeta.Pre && !unitSettlement {
		// Fixed fees and quota multipliers have no delta for a same-price sale.
		return 0, true
	}
	if source == ProfitCostSourcePending {
		if manual != nil {
			manual.Reason = "price"
			if event.UseGroup != "" && groupRatios[event.UseGroup] <= 0 {
				manual.Reason = "group"
			}
		}
		return 0, false
	}
	if rule.PricingMode == operation_setting.ProfitPricingModeFree {
		if manual == nil || isSettlementDelta {
			return 0, true
		}
		return manualCreditCost(ch, event, book.upstream[ch.Id], manual)
	}
	if task != nil && (unitSettlement || rule.PricingMode != operation_setting.ProfitPricingModeRequest) {
		// Freeze only procurement inputs. Provider prices and exchange rates
		// can change between submission and the final measured quantity.
		rule.Note = ""
		task.Rule, task.Currency = &rule, &currency
	}

	// A final usage vector replaces the reservation. The task row still
	// holds the original snapshot because polling only persists the new quota.
	if isSettlementDelta && eventMeta.TaskID != "" && unitSettlement {
		if len(eventMeta.Facts) == 0 && eventMeta.VideoSeconds == nil && eventMeta.ImageCount == nil {
			return 0, true
		}
		if DB == nil {
			return 0, false
		}
		var tasks []Task
		if err := DB.Select("private_data").Where("task_id = ? AND channel_id = ?", eventMeta.TaskID, ch.Id).Limit(2).Find(&tasks).Error; err != nil || len(tasks) != 1 {
			return 0, false
		}
		bc := tasks[0].PrivateData.BillingContext
		if bc == nil || bc.TieredSnapshot == nil || bc.OriginModelName != event.ModelName {
			return 0, false
		}
		snap := bc.TieredSnapshot
		original, err := common.Marshal(map[string]any{
			"usage_facts": snap.UsageFacts, "video_seconds": snap.EstimatedVideoSeconds,
			"matched_tier": snap.EstimatedTier,
		})
		if err != nil {
			return 0, false
		}
		event.IsRefund = false
		event.OtherJSON = string(original)
		before, known := calculateUpstreamCost(ch, event, manual, nil)
		if !known {
			return 0, false
		}
		event.OtherJSON = eventMeta.settledUsage()
		after, known := calculateUpstreamCost(ch, event, manual, nil)
		if !known {
			return 0, false
		}
		return after - before, true
	}
	return priceProcurementUsage(rule, currency, event, isSettlementDelta, manual)
}

func priceProcurementUsage(rule operation_setting.ProfitChannelCostConfig, currency ProfitCurrencyMeta, event UpstreamCostEvent, isSettlementDelta bool, manual *ManualBalanceEvent) (float64, bool) {
	if manual != nil {
		manual.Reason = "usage"
		// Historical analytics may use a single-output fallback. A live
		// debit needs a measured quantity, not a reporting assumption.
		if rule.PricingMode == operation_setting.ProfitPricingModeOutput && !isSettlementDelta {
			if units, fallback := profitLogUnits(event.OtherJSON, true); fallback || units <= 0 {
				return 0, false
			}
		}
	}
	var costLocal float64
	switch {
	case rule.ImageRates != nil || rule.PricingMode == operation_setting.ProfitPricingModeChars:
		var known bool
		costLocal, _, known = mediaPurchaseCost(rule.ImageRates, rule.UpstreamValue, event.OtherJSON)
		if !known {
			return 0, false
		}
	case rule.VideoRates != nil:
		var known bool
		costLocal, _, known = videoPurchaseCost(rule.VideoRates, rule.PricingMode, event.ModelName, event.OtherJSON)
		if !known {
			return 0, false
		}
	case rule.PricingMode == operation_setting.ProfitPricingModeSecond:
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
	case rule.PricingMode == operation_setting.ProfitPricingModeRequest:
		if event.IsRefund && isSettlementDelta {
			return 0, true
		}
		if rule.UpstreamValue == nil {
			return 0, false
		}
		units, _ := profitLogUnits(event.OtherJSON, false)
		costLocal = float64(units) * *rule.UpstreamValue
	case rule.PricingMode == operation_setting.ProfitPricingModeOutput:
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
		if manual != nil && event.Quota <= 0 && *rule.CostRatio > 0 {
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
		localToCNY = currency.USDExchangeRate / currency.USDToCurrencyRate
	}
	costCNY := costLocal * localToCNY
	if math.IsNaN(costCNY) || math.IsInf(costCNY, 0) || costCNY < 0 {
		if manual != nil {
			manual.Reason = "invalid"
		}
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
	switch {
	case quantity.videoRates != nil || quantity.imageRates != nil || quantity.mode == operation_setting.ProfitPricingModeChars || quantity.mode == operation_setting.ProfitPricingModeSecond:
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
		if quantity.imageRates != nil || quantity.videoRates != nil || quantity.mode == operation_setting.ProfitPricingModeChars {
			return quantity.tierCost, pending
		}
		return quantity.seconds * *rule.UpstreamValue, pending
	case quantity.mode == operation_setting.ProfitPricingModeRequest || quantity.mode == operation_setting.ProfitPricingModeOutput:
		return float64(quantity.units) * *rule.UpstreamValue, ProfitCoverage{}
	}
	if source == ProfitCostSourcePending || rule.CostRatio == nil {
		return 0, ProfitCoverage{PendingBilled: billed, PendingRequests: row.Count}
	}
	return billed * *rule.CostRatio, ProfitCoverage{}
}
