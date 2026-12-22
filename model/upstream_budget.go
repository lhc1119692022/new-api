package model

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
	"sync"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// These private rows are cumulative procurement-cost counters, never editable settings.
// Saving unrelated balance settings cannot overwrite concurrent deductions.
const manualSpentPrefix = "upstream-spent:"
const microsPerCNY = 1_000_000

var ErrUpstreamBudget = errors.New("upstream budget unavailable")

// Routing hint cache. Each admitted request also checks the database.
var manualSpentCache sync.Map

func (ch *Channel) UpstreamSiteKey() string {
	if ch.BaseURL != nil {
		key := operation_setting.NormalizeUpstreamSiteKey(*ch.BaseURL)
		if key != "" && !strings.HasPrefix(key, "official:") {
			return key
		}
	}
	return "official:" + strconv.Itoa(ch.Type)
}

type manualBudget struct {
	key   string
	limit int64
}

func manualSpentKey(scope string) string {
	return fmt.Sprintf("%s%x", manualSpentPrefix, sha256.Sum256([]byte(scope)))
}

func makeManualBudget(scope string, balance *float64) manualBudget {
	if balance == nil || *balance < 0 || *balance > operation_setting.MaxUpstreamCNYThreshold || math.IsNaN(*balance) || math.IsInf(*balance, 0) {
		return manualBudget{}
	}
	return manualBudget{
		key:   manualSpentKey(scope),
		limit: int64(math.Round(*balance * microsPerCNY)),
	}
}

func manualBudgets(siteKey string, channelID int) [2]manualBudget {
	site, channel := operation_setting.ManualBalanceLimits(siteKey, channelID)
	return [2]manualBudget{
		makeManualBudget("site:"+siteKey, site),
		makeManualBudget("channel:"+strconv.Itoa(channelID), channel),
	}
}

func (b manualBudget) blocked(spent int64) bool {
	return b.key != "" && spent >= b.limit
}

func manualBudgetBlocked(ch *Channel) bool {
	for _, b := range manualBudgets(ch.UpstreamSiteKey(), ch.Id) {
		if b.key == "" {
			continue
		}
		if b.limit <= 0 {
			return true
		}
		value, _ := manualSpentCache.Load(b.key)
		spent, _ := value.(int64)
		if b.blocked(spent) {
			return true
		}
	}
	return false
}

// ClearManualSpentCache drops all cached spent hints after settings reload or recalibration.
func ClearManualSpentCache() {
	manualSpentCache.Range(func(key, _ any) bool {
		manualSpentCache.Delete(key)
		return true
	})
}

func readManualSpent(row Option) (int64, error) {
	spent, err := strconv.ParseInt(row.Value, 10, 64)
	if err != nil || spent < 0 {
		return 0, ErrUpstreamBudget
	}
	return spent, nil
}

// CheckUpstreamBudget checks whether the shared site or independent channel manual
// balance still has remaining funds before dispatching an upstream attempt.
func CheckUpstreamBudget(siteKey string, channelID int) error {
	_, err := manualBudgetStatus(DB, manualBudgets(siteKey, channelID), false)
	return err
}

// A malformed counter blocks dispatch, but is not evidence of exhaustion.
// Status transitions recheck the counters under the channel's transaction.
func manualBudgetStatus(db *gorm.DB, budgets [2]manualBudget, locked bool) (string, error) {
	for i, b := range budgets {
		if b.key == "" {
			continue
		}
		var spent int64
		if b.limit > 0 {
			var row Option
			query := db.Where(&Option{Key: b.key})
			if locked {
				query = lockForUpdate(query)
			}
			result := query.Limit(1).Find(&row)
			if result.Error != nil {
				return "", result.Error
			}
			if result.RowsAffected > 0 {
				var err error
				spent, err = readManualSpent(row)
				if err != nil {
					return "", err
				}
			}
		}
		manualSpentCache.Store(b.key, spent)
		if b.blocked(spent) {
			if i == 0 {
				return ChannelStatusReasonSiteBudget, ErrUpstreamBudget
			}
			return ChannelStatusReasonChannelBudget, ErrUpstreamBudget
		}
	}
	return "", nil
}

// RecordUpstreamManualCost adds (or subtracts on refund) the actual procurement cost
// in CNY against every active manual balance covering the channel.
func RecordUpstreamManualCost(siteKey string, channelID int, deltaCNY float64) error {
	if DB == nil || math.IsNaN(deltaCNY) || math.IsInf(deltaCNY, 0) {
		return nil
	}
	budgets := manualBudgets(siteKey, channelID)
	if budgets[0].key == "" && budgets[1].key == "" {
		return nil
	}
	deltaMicros := int64(math.Round(deltaCNY * microsPerCNY))
	if deltaMicros == 0 {
		return nil
	}
	var after [2]int64
	var updated, crossed [2]bool
	err := DB.Transaction(func(tx *gorm.DB) error {
		// Always lock site before channel for consistent lock ordering.
		for i, b := range budgets {
			if b.key == "" {
				continue
			}
			if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&Option{Key: b.key, Value: "0"}).Error; err != nil {
				return err
			}
			row := Option{Key: b.key}
			if err := lockForUpdate(tx).Take(&row).Error; err != nil {
				return err
			}
			spent, err := readManualSpent(row)
			if err != nil {
				return err
			}
			next := max(int64(0), spent+deltaMicros)
			if err := tx.Model(&row).Update("value", strconv.FormatInt(next, 10)).Error; err != nil {
				return err
			}
			after[i] = next
			updated[i] = true
			crossed[i] = b.blocked(spent) != b.blocked(next)
		}
		return nil
	})
	if err == nil {
		for i, b := range budgets {
			if updated[i] {
				manualSpentCache.Store(b.key, after[i])
			}
		}
		// Do not take channel locks while holding procurement counter locks.
		// A failed status sync must never cause a settled cost to be replayed.
		if crossed[0] {
			reconcileManualBalances(siteKey, 0)
		} else if crossed[1] {
			reconcileManualBalances(siteKey, channelID)
		}
	}
	return err
}

// RecordUpstreamManualCostForEvent resolves the channel and procurement cost for a
// settled consume/refund event and applies the delta to active manual balances.
func RecordUpstreamManualCostForEvent(event UpstreamCostEvent) {
	if DB == nil || event.ChannelID <= 0 {
		return
	}
	var ch *Channel
	var err error
	if common.MemoryCacheEnabled {
		ch, err = CacheGetChannel(event.ChannelID)
	}
	if ch == nil || err != nil {
		ch, err = GetChannelById(event.ChannelID, false)
	}
	if err != nil || ch == nil {
		return
	}
	siteKey := ch.UpstreamSiteKey()
	if siteLimit, chLimit := operation_setting.ManualBalanceLimits(siteKey, ch.Id); siteLimit == nil && chLimit == nil {
		return
	}
	costCNY, known := CalculateChannelUpstreamCostCNY(ch, event)
	if !known || costCNY == 0 {
		return
	}
	if err := RecordUpstreamManualCost(siteKey, ch.Id, costCNY); err != nil {
		common.SysError(common.LogText("failed to record upstream manual cost: channel_id=%d, delta_cny=%.6f, error=%v", ch.Id, costCNY, err))
	}
}

// ResetManualBudgetSpent clears persisted spent counters and cache hints for
// recalibrated or deactivated manual balances.
func ResetManualBudgetSpent(siteKeys []string, channelIDs []string) error {
	keys := make([]string, 0, len(siteKeys)+len(channelIDs))
	seen := make(map[string]struct{}, len(siteKeys)+len(channelIDs))
	add := func(key string) {
		if _, exists := seen[key]; exists {
			return
		}
		seen[key] = struct{}{}
		keys = append(keys, key)
	}
	for _, siteKey := range siteKeys {
		normalized := operation_setting.NormalizeUpstreamSiteKey(siteKey)
		if normalized != "" {
			add(manualSpentKey("site:" + normalized))
		}
	}
	for _, id := range channelIDs {
		trimmed := strings.TrimSpace(id)
		if trimmed != "" {
			add(manualSpentKey("channel:" + trimmed))
		}
	}
	if len(keys) == 0 {
		return nil
	}
	if err := DB.Where(clause.IN{Column: clause.Column{Name: "key"}, Values: toAnySlice(keys)}).Delete(&Option{}).Error; err != nil {
		return err
	}
	for _, key := range keys {
		manualSpentCache.Delete(key)
	}
	return nil
}

// ApplyManualBudgetUsage replaces manual balance caps on the given copy with live
// remaining balances and returns accumulated spent amounts in CNY by site key and channel ID.
func ApplyManualBudgetUsage(cfg *operation_setting.UpstreamBalanceSetting) (siteSpentCNY map[string]float64, channelSpentCNY map[string]float64, err error) {
	siteSpentCNY = make(map[string]float64)
	channelSpentCNY = make(map[string]float64)
	budgets := make(map[string]manualBudget)
	for key, site := range cfg.Sites {
		if operation_setting.IsSiteManualBalanceActive(site) {
			b := makeManualBudget("site:"+key, site.ManualBalanceCNY)
			if b.key != "" {
				budgets[b.key] = b
			}
		}
	}
	for id, ch := range cfg.Channels {
		// Check whether this channel belongs to an ignored site before counting it.
		if ch.ManualBalanceCNY != nil &&
			ch.ProviderOverride != operation_setting.UpstreamBalanceProviderIgnore &&
			ch.ProviderOverride != operation_setting.UpstreamBalanceProviderNewAPI &&
			ch.ProviderOverride != operation_setting.UpstreamBalanceProviderSub2API {
			b := makeManualBudget("channel:"+id, ch.ManualBalanceCNY)
			if b.key != "" {
				budgets[b.key] = b
			}
		}
	}
	if len(budgets) == 0 {
		return siteSpentCNY, channelSpentCNY, nil
	}
	var rows []Option
	if err := DB.Where(clause.Like{Column: clause.Column{Name: "key"}, Value: manualSpentPrefix + "%"}).Find(&rows).Error; err != nil {
		return nil, nil, err
	}
	spent := make(map[string]int64, len(rows))
	for _, row := range rows {
		if _, active := budgets[row.Key]; !active {
			continue
		}
		value, parseErr := readManualSpent(row)
		if parseErr != nil {
			return nil, nil, parseErr
		}
		spent[row.Key] = value
	}
	remaining := func(b manualBudget) (*float64, float64) {
		used := spent[b.key]
		manualSpentCache.Store(b.key, used)
		value := float64(max(int64(0), b.limit-used)) / microsPerCNY
		return &value, float64(used) / microsPerCNY
	}
	for key, site := range cfg.Sites {
		if operation_setting.IsSiteManualBalanceActive(site) {
			b := makeManualBudget("site:"+key, site.ManualBalanceCNY)
			if b.key != "" {
				rem, usedCNY := remaining(b)
				site.ManualBalanceCNY = rem
				siteSpentCNY[key] = usedCNY
				cfg.Sites[key] = site
			}
		}
	}
	for id, ch := range cfg.Channels {
		if ch.ManualBalanceCNY != nil &&
			ch.ProviderOverride != operation_setting.UpstreamBalanceProviderIgnore &&
			ch.ProviderOverride != operation_setting.UpstreamBalanceProviderNewAPI &&
			ch.ProviderOverride != operation_setting.UpstreamBalanceProviderSub2API {
			b := makeManualBudget("channel:"+id, ch.ManualBalanceCNY)
			if b.key != "" {
				rem, usedCNY := remaining(b)
				ch.ManualBalanceCNY = rem
				channelSpentCNY[id] = usedCNY
				cfg.Channels[id] = ch
			}
		}
	}
	return siteSpentCNY, channelSpentCNY, nil
}
