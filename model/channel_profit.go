package model

import (
	"crypto/sha256"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"sync"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	profitCostKey    = "profit_analytics_setting.channel_costs"
	profitRouteKey   = "profit_analytics_setting.route_costs"
	priceCachePrefix = "profit-prices:"
)

// The channel editor owns only this channel's manual rules. Shared rules
// remain visible to the operator but are never replaced by a channel save.
type ChannelProfitCost struct {
	DefaultRule  operation_setting.ProfitChannelCostConfig `json:"default_rule"`
	Overrides    []operation_setting.ProfitRouteCost       `json:"overrides"`
	SharedRules  []operation_setting.ProfitRouteCost       `json:"shared_rules,omitempty"`
	SellingUnits map[string]map[string]string              `json:"selling_units,omitempty"`
	ChannelPriceList
}

type ChannelPriceList struct {
	UpstreamPrices    map[string]operation_setting.UpstreamModelPrice `json:"upstream_prices,omitempty"`
	UnsupportedModels []string                                        `json:"unsupported_models,omitempty"`
}

type priceOrigins struct {
	Origin      string `json:"origin"`
	FixedOrigin string `json:"fixed_origin,omitempty"`
}

type savedPriceList struct {
	priceOrigins
	ChannelPriceList
}

func (ch *Channel) priceOrigin() priceOrigins {
	var group struct {
		Name  string   `json:"upstream_group_name"`
		Ratio *float64 `json:"upstream_group_ratio"`
	}
	if ch.Setting != nil {
		_ = common.UnmarshalJsonStr(*ch.Setting, &group)
	}
	ratio := ""
	if group.Ratio != nil {
		ratio = strconv.FormatFloat(*group.Ratio, 'g', -1, 64)
	}
	source := fmt.Sprintf("%d\x00%s\x00%s\x00%s", ch.Type, ch.UpstreamSiteKey(), ch.GetModelMapping(), group.Name)
	return priceOrigins{
		// Keep the full fingerprint compatible with existing price caches.
		Origin:      fmt.Sprintf("%x", sha256.Sum256([]byte(source+"\x00"+ratio))),
		FixedOrigin: fmt.Sprintf("%x", sha256.Sum256([]byte(source))),
	}
}

func (list savedPriceList) forChannel(ch *Channel) ChannelPriceList {
	source := ch.priceOrigin()
	if list.Origin == source.Origin {
		return list.ChannelPriceList
	}
	if list.FixedOrigin != source.FixedOrigin {
		return ChannelPriceList{}
	}
	// Changing only the multiplier invalidates the token schedule, while
	// independent prices remain usable until the next successful lookup.
	fixed := make(map[string]operation_setting.UpstreamModelPrice)
	for name, price := range list.UpstreamPrices {
		if price.PricingMode != operation_setting.ProfitPricingModeRatio {
			fixed[name] = price
		}
	}
	return ChannelPriceList{UpstreamPrices: fixed, UnsupportedModels: list.UnsupportedModels}
}

func (list ChannelPriceList) validate() error {
	for name, price := range list.UpstreamPrices {
		if strings.TrimSpace(name) == "" {
			return common.NewMessage("Missing upstream model name")
		}
		if err := price.Validate(); err != nil {
			return err
		}
	}
	return nil
}

func (cost *ChannelProfitCost) Validate() error {
	if err := cost.ChannelPriceList.validate(); err != nil {
		return err
	}
	// IDs are assigned at insert time. Scope all submitted overrides to one
	// channel for duplicate detection, including batch creation.
	cfg := operation_setting.ProfitAnalyticsSetting{
		ChannelCosts: map[string]operation_setting.ProfitChannelCostConfig{"1": cost.DefaultRule},
		RouteCosts:   slices.Clone(cost.Overrides),
	}
	for i := range cfg.RouteCosts {
		cfg.RouteCosts[i].ChannelID = 1
	}
	return cfg.Validate()
}

func (ch *Channel) LoadProfitCost() error {
	cfg := operation_setting.GetProfitAnalyticsSettingSnapshot()
	cost := &ChannelProfitCost{
		DefaultRule: cfg.ChannelCosts[strconv.Itoa(ch.Id)],
		Overrides:   []operation_setting.ProfitRouteCost{},
	}
	for _, rule := range cfg.RouteCosts {
		switch rule.ChannelID {
		case ch.Id:
			cost.Overrides = append(cost.Overrides, rule)
		case 0:
			cost.SharedRules = append(cost.SharedRules, rule)
		}
	}
	info := parseChannelUpstreamRatio(ch)
	cost.SellingUnits = make(map[string]map[string]string)
	for _, group := range ch.GetGroups() {
		for _, raw := range ch.GetModels() {
			name := strings.TrimSpace(raw)
			if unit := info.sellingUnit(name, group); unit != "" {
				if cost.SellingUnits[group] == nil {
					cost.SellingUnits[group] = make(map[string]string)
				}
				cost.SellingUnits[group][name] = unit
			}
		}
	}
	lists, err := loadPriceLists(ch.Id)
	if err != nil {
		return err
	}
	if list, found := lists[ch.Id]; found {
		cost.ChannelPriceList = list.forChannel(ch)
	}
	ch.ProfitCost = cost
	return nil
}

func loadPriceLists(channelID int) (map[int]savedPriceList, error) {
	var rows []Option
	query := DB.Where(clause.Like{Column: clause.Column{Name: "key"}, Value: priceCachePrefix + "%"})
	if channelID > 0 {
		query = DB.Where(&Option{Key: priceCachePrefix + strconv.Itoa(channelID)})
	}
	if err := query.Find(&rows).Error; err != nil {
		return nil, err
	}
	out := make(map[int]savedPriceList, len(rows))
	for _, row := range rows {
		id, err := strconv.Atoi(strings.TrimPrefix(row.Key, priceCachePrefix))
		var list savedPriceList
		if err == nil && common.UnmarshalJsonStr(row.Value, &list) == nil && list.validate() == nil {
			out[id] = list
		}
	}
	return out, nil
}

func savePriceList(tx *gorm.DB, ch *Channel, list ChannelPriceList) error {
	if err := list.validate(); err != nil {
		return err
	}
	raw, err := common.Marshal(savedPriceList{ch.priceOrigin(), list})
	if err != nil {
		return err
	}
	row := Option{Key: priceCachePrefix + strconv.Itoa(ch.Id), Value: string(raw)}
	return tx.Clauses(clause.OnConflict{
		Columns: []clause.Column{{Name: "key"}}, DoUpdates: clause.AssignmentColumns([]string{"value"}),
	}).Create(&row).Error
}

// The network lookup runs outside the transaction. Discard a response if
// the channel changed while it was in flight. Keep last known prices on a
// partial response, except models explicitly reported as unsupported.
func SaveDiscoveredPrices(ch *Channel, list ChannelPriceList) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		var current Channel
		if err := lockForUpdate(tx).Select("id", "type", "base_url", "setting", "models", "model_mapping", "status").First(&current, ch.Id).Error; err != nil {
			return err
		}
		if current.Status != common.ChannelStatusEnabled || current.priceOrigin() != ch.priceOrigin() || current.Models != ch.Models {
			return common.NewMessage("Channel changed during price lookup")
		}
		var rows []Option
		if err := tx.Where(&Option{Key: priceCachePrefix + strconv.Itoa(ch.Id)}).Find(&rows).Error; err != nil {
			return err
		}
		var old savedPriceList
		if len(rows) > 0 && common.UnmarshalJsonStr(rows[0].Value, &old) == nil {
			previous := old.forChannel(ch)
			if list.UpstreamPrices == nil {
				list.UpstreamPrices = make(map[string]operation_setting.UpstreamModelPrice)
			}
			for name, price := range previous.UpstreamPrices {
				if _, found := list.UpstreamPrices[name]; !found && !slices.Contains(list.UnsupportedModels, name) {
					list.UpstreamPrices[name] = price
				}
			}
			for _, name := range previous.UnsupportedModels {
				if _, found := list.UpstreamPrices[name]; !found && !slices.Contains(list.UnsupportedModels, name) {
					list.UnsupportedModels = append(list.UnsupportedModels, name)
				}
			}
		}
		return savePriceList(tx, &current, list)
	})
}

// Retain the existing option keys so previously configured overrides and
// fixed costs are available through both the original API and channel editor.
func saveChannelCosts(tx *gorm.DB, channels []Channel) error {
	var cfg operation_setting.ProfitAnalyticsSetting
	for _, key := range []string{profitCostKey, profitRouteKey} {
		initial := "{}"
		if key == profitRouteKey {
			initial = "[]"
		}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&Option{Key: key, Value: initial}).Error; err != nil {
			return err
		}
		row := Option{Key: key}
		if err := lockForUpdate(tx).Take(&row).Error; err != nil {
			return err
		}
		var target any = &cfg.ChannelCosts
		if key == profitRouteKey {
			target = &cfg.RouteCosts
		}
		if err := common.UnmarshalJsonStr(row.Value, target); err != nil {
			return err
		}
	}
	if cfg.ChannelCosts == nil {
		cfg.ChannelCosts = make(map[string]operation_setting.ProfitChannelCostConfig)
	}
	for i := range channels {
		ch := &channels[i]
		cost := ch.ProfitCost
		if cost == nil {
			continue
		}
		if err := cost.Validate(); err != nil {
			return err
		}
		cfg.ChannelCosts[strconv.Itoa(ch.Id)] = cost.DefaultRule
		cfg.RouteCosts = slices.DeleteFunc(cfg.RouteCosts, func(rule operation_setting.ProfitRouteCost) bool {
			return rule.ChannelID == ch.Id
		})
		for _, rule := range cost.Overrides {
			rule.ChannelID = ch.Id
			cfg.RouteCosts = append(cfg.RouteCosts, rule)
		}
		if cost.UpstreamPrices != nil || cost.UnsupportedModels != nil {
			if err := savePriceList(tx, ch, cost.ChannelPriceList); err != nil {
				return err
			}
		}
	}
	options, err := cfg.ToOptionMap()
	if err != nil {
		return err
	}
	for _, key := range []string{profitCostKey, profitRouteKey} {
		if err := tx.Model(&Option{Key: key}).Update("value", options[key]).Error; err != nil {
			return err
		}
	}
	return nil
}

var channelCostRefresh sync.Mutex

func refreshChannelCosts() {
	channelCostRefresh.Lock()
	defer channelCostRefresh.Unlock()
	BumpSyncTopic(SyncTopicOptions)
	var rows []Option
	if err := DB.Where(clause.IN{Column: clause.Column{Name: "key"}, Values: []any{profitCostKey, profitRouteKey}}).Find(&rows).Error; err != nil {
		common.SysError(common.LogText("failed to reload channel costs: %s", err.Error()))
		return
	}
	common.OptionMapRWMutex.Lock()
	defer common.OptionMapRWMutex.Unlock()
	for _, row := range rows {
		common.OptionMap[row.Key] = row.Value
		handleConfigUpdate(row.Key, row.Value)
	}
}
