package model

import (
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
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

func (c *ProfitCoverage) addPending(amount float64, requests int64) {
	c.PendingBilled += amount
	c.PendingRequests += requests
}

type ProfitRoute struct {
	ChannelID int    `json:"channel_id"`
	ModelName string `json:"model_name"`
	UseGroup  string `json:"use_group"`
}

type profitPriceBook struct {
	settings   operation_setting.ProfitAnalyticsSetting
	upstream   map[int]channelUpstreamRatioInfo
	pricing    ProfitPricingReference
	exceptions map[ProfitRoute]operation_setting.ProfitChannelCostConfig
}

func newProfitPriceBook(cfg operation_setting.ProfitAnalyticsSetting, upstream map[int]channelUpstreamRatioInfo, pricing ProfitPricingReference) profitPriceBook {
	rules := make(map[ProfitRoute]operation_setting.ProfitChannelCostConfig, len(cfg.RouteCosts))
	for _, item := range cfg.RouteCosts {
		rules[ProfitRoute{item.ChannelID, item.ModelName, item.UseGroup}] = item.ProfitChannelCostConfig
	}
	return profitPriceBook{cfg, upstream, pricing, rules}
}

func (row profitUsageRow) route() ProfitRoute {
	return ProfitRoute{row.ChannelID, strings.TrimSpace(row.ModelName), strings.TrimSpace(row.UseGroup)}
}

// More specific exceptions take priority. Channel-specific matches precede
// shared model/group rules, which in turn precede the channel default.
func (book profitPriceBook) resolve(route ProfitRoute) (operation_setting.ProfitChannelCostConfig, string) {
	if len(book.exceptions) > 0 {
		for _, channel := range []int{route.ChannelID, 0} {
			for _, key := range []ProfitRoute{{channel, route.ModelName, route.UseGroup}, {channel, route.ModelName, ""}, {channel, "", route.UseGroup}} {
				if rule, found := book.exceptions[key]; found {
					return rule, ProfitCostSourceOverride
				}
			}
		}
	}
	rule := book.settings.ChannelCosts[strconv.Itoa(route.ChannelID)]
	if rule.CostRatio != nil || rule.UpstreamValue != nil {
		return rule, ProfitCostSourceOverride
	}
	info := book.upstream[route.ChannelID]
	if info.Ratio != nil {
		platform := resolveGroupRatioForChannel(route.UseGroup, info.GroupCSV, book.pricing.GroupRatios, book.pricing.DefaultGroupRatio)
		if route.UseGroup != "" {
			platform = book.pricing.GroupRatios[route.UseGroup]
		}
		if platform > 0 && *info.Ratio != platform && *info.Ratio <= operation_setting.MaxProfitCostRatio*platform {
			ratio := roundRatio6(*info.Ratio / platform)
			rule.CostRatio = &ratio
			return rule, ProfitCostSourceChannel
		}
	}
	return rule, ProfitCostSourcePending
}

type profitQuantity struct {
	units    int64
	fallback int64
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

// quota_data contains request counts, but no per-output counts. Read only the
// configured channels from the log database, including historical records.
func profitQuantities(book profitPriceBook, usage []profitUsageRow, start, end int64) (map[ProfitUsageKey]profitQuantity, error) {
	quantities := make(map[ProfitUsageKey]profitQuantity)
	remaining := make(map[ProfitUsageKey]int64)
	outputs := make(map[int]bool)
	outputKeys := make(map[ProfitUsageKey]bool)
	var byRequest, byOutput []int
	for _, row := range usage {
		rule, _ := book.resolve(row.route())
		mode := rule.PricingMode
		if mode != operation_setting.ProfitPricingModeRequest && mode != operation_setting.ProfitPricingModeOutput {
			continue
		}
		outputKeys[row.ProfitUsageKey] = mode == operation_setting.ProfitPricingModeOutput
		outputs[row.ChannelID] = outputs[row.ChannelID] || outputKeys[row.ProfitUsageKey]
		remaining[row.ProfitUsageKey] = row.Count
		quantity := profitQuantity{units: row.Count}
		if outputKeys[row.ProfitUsageKey] {
			quantity.fallback = row.Count
		}
		quantities[row.ProfitUsageKey] = quantity
	}
	for channel, output := range outputs {
		if output {
			byOutput = append(byOutput, channel)
		} else {
			byRequest = append(byRequest, channel)
		}
	}
	if len(outputs) == 0 || LOG_DB == nil || (!common.UsingLogDatabase(common.DatabaseTypeClickHouse) && !LOG_DB.Migrator().HasTable(&Log{})) {
		return quantities, nil
	}
	// Per-request counts are already aggregated. Only fetch their settlement
	// adjustments, so a busy text channel does not transfer all its logs.
	filter := LOG_DB.Where("channel_id IN ?", byOutput)
	if len(byRequest) > 0 {
		filter = LOG_DB.Where("channel_id IN ? AND other LIKE ?", byRequest, `%"actual_quota"%`)
		if len(byOutput) > 0 {
			filter = filter.Or("channel_id IN ?", byOutput)
		}
	}
	logs, err := LOG_DB.Model(&Log{}).Select("created_at", "user_id", "channel_id", "model_name", "group", "other").
		Where("type = ? AND created_at >= ? AND created_at <= ?", LogTypeConsume, start, end).
		Where(filter).Order("created_at ASC").Rows()
	if err != nil {
		return nil, err
	}
	defer logs.Close()
	for logs.Next() {
		var key ProfitUsageKey
		var other *string
		if err := logs.Scan(&key.CreatedAt, &key.UserID, &key.ChannelID, &key.ModelName, &key.UseGroup, &other); err != nil {
			return nil, err
		}
		key.CreatedAt -= key.CreatedAt % 3600
		if remaining[key] <= 0 {
			continue
		}
		remaining[key]--
		if other == nil {
			continue
		}
		units, fallback := profitLogUnits(*other, outputKeys[key])
		quantity := quantities[key]
		quantity.units += units - 1
		if outputKeys[key] && !fallback {
			quantity.fallback--
		}
		quantities[key] = quantity
	}
	return quantities, logs.Err()
}

func (row profitUsageRow) upstreamCost(book profitPriceBook, billed float64, quantities map[ProfitUsageKey]profitQuantity) (float64, bool) {
	rule, source := book.resolve(row.route())
	if quantity, ok := quantities[row.ProfitUsageKey]; ok {
		return float64(quantity.units) * *rule.UpstreamValue, false
	}
	if source == ProfitCostSourcePending || rule.CostRatio == nil {
		return 0, true
	}
	return billed * *rule.CostRatio, false
}
