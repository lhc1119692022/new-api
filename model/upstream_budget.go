package model

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"math"
	"reflect"
	"slices"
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

// ManualBalanceEvent is the bounded, non-sensitive receipt for an upstream debit.
// Positive amounts spend funds; negative amounts restore funds.
type ManualBalanceEvent struct {
	At        int64   `json:"at"`
	ChannelID int     `json:"channel_id"`
	Model     string  `json:"model,omitempty"`
	DeltaCNY  float64 `json:"delta_cny"`
	Kind      string  `json:"kind"`
	Source    string  `json:"source,omitempty"`
	Reason    string  `json:"reason,omitempty"`
	ReceiptID string  `json:"receipt_id,omitempty"`
}

// ManualBalanceUsage is a snapshot of one calibration period. LegacySpentCNY
// is the net carry from before individual receipts were available.
type ManualBalanceUsage struct {
	Version        string               `json:"version"`
	SpentCNY       float64              `json:"spent_cny"`
	RefundedCNY    float64              `json:"refunded_cny"`
	LegacySpentCNY float64              `json:"legacy_spent_cny,omitempty"`
	LastDebitAt    int64                `json:"last_debit_at,omitempty"`
	CalibratedAt   int64                `json:"calibrated_at,omitempty"`
	PendingCount   int64                `json:"pending_count"`
	LastPending    *ManualBalanceEvent  `json:"last_pending,omitempty"`
	Recent         []ManualBalanceEvent `json:"recent,omitempty"`
}

// Keep the numeric dispatch counter readable by older nodes. The companion
// row shares its lock and private prefix; both are always committed together.
const historySuffix = ":history"
const recentManualEvents = 12

func manualUsage(key string, spent int64, raw string) (ManualBalanceUsage, error) {
	var usage ManualBalanceUsage
	if raw == "" {
		usage.LegacySpentCNY = float64(spent) / microsPerCNY
	} else if common.UnmarshalJsonStr(raw, &usage) != nil || usage.Version == "" {
		return usage, ErrUpstreamBudget
	}
	// Bind the preview to the authoritative scalar too, including updates
	// from nodes that still write only the old counter during rollout.
	usage.Version = fmt.Sprintf("%x", sha256.Sum256([]byte(fmt.Sprintf("%s:%d:%s", key, spent, usage.Version))))
	usage.SpentCNY = float64(spent) / microsPerCNY
	return usage, nil
}

func lockManualUsage(tx *gorm.DB, key string) (int64, ManualBalanceUsage, error) {
	row := Option{Key: key, Value: "0"}
	if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&row).Error; err != nil {
		return 0, ManualBalanceUsage{}, err
	}
	if err := lockForUpdate(tx).Take(&row).Error; err != nil {
		return 0, ManualBalanceUsage{}, err
	}
	spent, err := readManualSpent(row)
	if err != nil {
		return 0, ManualBalanceUsage{}, err
	}
	var detail Option
	if err := lockForUpdate(tx).Where(&Option{Key: key + historySuffix}).Limit(1).Find(&detail).Error; err != nil {
		return 0, ManualBalanceUsage{}, err
	}
	usage, err := manualUsage(key, spent, detail.Value)
	return spent, usage, err
}

func saveManualUsage(tx *gorm.DB, key string, spent int64, usage ManualBalanceUsage) error {
	usage.Version = common.GetUUID()
	usage.SpentCNY = float64(spent) / microsPerCNY
	raw, err := common.Marshal(usage)
	if err != nil {
		return err
	}
	if err := tx.Model(&Option{Key: key}).Update("value", strconv.FormatInt(spent, 10)).Error; err != nil {
		return err
	}
	return tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "key"}}, DoUpdates: clause.AssignmentColumns([]string{"value"})}).Create(&Option{Key: key + historySuffix, Value: string(raw)}).Error
}

func (usage *ManualBalanceUsage) append(event ManualBalanceEvent, delta int64) {
	event.DeltaCNY = float64(delta) / microsPerCNY
	switch {
	case delta > 0:
		event.Kind = "debit"
		usage.LastDebitAt = max(usage.LastDebitAt, event.At)
	case delta < 0:
		event.Kind = "refund"
		usage.RefundedCNY = (math.Round(usage.RefundedCNY*microsPerCNY) - float64(delta)) / microsPerCNY
	default:
		usage.PendingCount++
		usage.LastPending = &event
	}
	usage.Recent = append([]ManualBalanceEvent{event}, usage.Recent[:min(len(usage.Recent), recentManualEvents-1)]...)
}

// RecordUpstreamManualCost adds (or subtracts on refund) the actual procurement cost
// in CNY against every active manual balance covering the channel.
func RecordUpstreamManualCost(siteKey string, channelID int, deltaCNY float64) error {
	return recordManualBalanceEvent(DB, siteKey, ManualBalanceEvent{At: common.GetTimestamp(), ChannelID: channelID, DeltaCNY: deltaCNY, Source: "procurement"}, nil, nil)
}

// Keep a receipt only while a task is outstanding. Scope-specific keys allow
// a site and its independent channel to be recalibrated separately. Neither
// the task ID nor the supplier's price book belongs in the overview.
const manualTaskPrefix = manualSpentPrefix + "task:"

func manualTaskSuffix(channelID int, taskID string) string {
	return fmt.Sprintf(":%x", sha256.Sum256([]byte(fmt.Sprintf("%d:%s", channelID, taskID))))
}

type manualTaskCharge struct {
	Amount    int64                                      `json:"amount"`
	Source    string                                     `json:"source"`
	PendingID string                                     `json:"pending_id,omitempty"`
	Rule      *operation_setting.ProfitChannelCostConfig `json:"rule,omitempty"`
	Currency  *ProfitCurrencyMeta                        `json:"currency,omitempty"`

	keySuffix string
	final     *UpstreamCostEvent
}

// The scalar for this scope is already locked. A terminal event may only
// reverse its own receipt, even if a different price is now configured.
func (task manualTaskCharge) apply(tx *gorm.DB, key string, usage *ManualBalanceUsage, event *ManualBalanceEvent, micros int64) (int64, bool, error) {
	row := Option{Key: manualTaskPrefix + key + task.keySuffix}
	result := lockForUpdate(tx).Limit(1).Find(&row)
	if result.Error != nil {
		return 0, false, result.Error
	}
	if task.final == nil {
		if result.RowsAffected != 0 {
			return 0, false, nil
		}
		task.Amount, task.Source = micros, event.Source
		if event.Kind == "pending" {
			task.PendingID = common.GetUUID()
			event.ReceiptID = task.PendingID
		}
		raw, err := common.Marshal(task)
		if err != nil {
			return 0, false, err
		}
		row.Value = string(raw)
		return micros, true, tx.Create(&row).Error
	}
	if result.RowsAffected == 0 {
		// No debit in this calibration period, or already settled.
		return 0, false, nil
	}
	var original manualTaskCharge
	if common.UnmarshalJsonStr(row.Value, &original) != nil || original.Amount < 0 {
		return 0, false, ErrUpstreamBudget
	}
	if err := tx.Delete(&row).Error; err != nil {
		return 0, false, err
	}
	event.Source = original.Source
	var target int64
	if !task.final.IsRefund {
		if original.Rule == nil || original.Currency == nil {
			// Per-call fees and grants do not depend on the final sale price.
			return 0, false, nil
		}
		cost, known := priceProcurementUsage(*original.Rule, *original.Currency, *task.final, false, event)
		if !known || cost > operation_setting.MaxUpstreamCNYThreshold {
			event.Kind = "pending"
			return 0, original.PendingID == "", nil
		}
		target = int64(math.Round(cost * microsPerCNY))
	}
	event.Reason = ""
	if original.PendingID != "" {
		usage.resolvePending(original.PendingID)
	}
	return target - original.Amount, true, nil
}

func (usage *ManualBalanceUsage) resolvePending(id string) {
	usage.PendingCount = max(0, usage.PendingCount-1)
	usage.Recent = slices.DeleteFunc(usage.Recent, func(e ManualBalanceEvent) bool { return e.ReceiptID == id })
	if usage.LastPending != nil && usage.LastPending.ReceiptID == id {
		usage.LastPending = nil
		for _, e := range usage.Recent {
			if e.Kind == "pending" {
				usage.LastPending = &e
				break
			}
		}
	}
}

func recordManualBalanceEvent(db *gorm.DB, siteKey string, event ManualBalanceEvent, task *manualTaskCharge, insert func(*gorm.DB) error) error {
	if db == nil {
		return nil
	}
	channelID, deltaCNY := event.ChannelID, event.DeltaCNY
	budgets := manualBudgets(siteKey, channelID)
	if task != nil && task.final != nil && budgets[1].key == "" {
		// Ignoring a site pauses new purchases but preserves the independent
		// channel calibration. Only an existing receipt can settle here.
		_, independent := operation_setting.ManualBalanceLimits("", channelID)
		budgets[1] = makeManualBudget("channel:"+strconv.Itoa(channelID), independent)
	}
	if budgets[0].key == "" && budgets[1].key == "" {
		if insert != nil {
			return insert(db)
		}
		return nil
	}
	if math.IsNaN(deltaCNY) || math.IsInf(deltaCNY, 0) || math.Abs(deltaCNY) > operation_setting.MaxUpstreamCNYThreshold {
		event.Kind, event.Reason, event.DeltaCNY = "pending", "invalid", 0
	}
	deltaMicros := int64(math.Round(event.DeltaCNY * microsPerCNY))
	if deltaMicros == 0 && event.Kind != "pending" && task == nil {
		return nil
	}
	var after [2]int64
	var updated, crossed [2]bool
	err := db.Transaction(func(tx *gorm.DB) error {
		if insert != nil {
			if err := insert(tx); err != nil {
				return err
			}
		}
		// Always lock site before channel for consistent lock ordering.
		for i, b := range budgets {
			if b.key == "" {
				continue
			}
			spent, usage, err := lockManualUsage(tx, b.key)
			if err != nil {
				return err
			}
			receipt, delta := event, deltaMicros
			pendingBefore := usage.PendingCount
			if task != nil {
				var apply bool
				delta, apply, err = task.apply(tx, b.key, &usage, &receipt, delta)
				if err != nil {
					return err
				}
				if !apply {
					continue
				}
			}
			if delta > 0 && spent > math.MaxInt64-delta {
				return ErrUpstreamBudget
			}
			next := max(int64(0), spent+delta)
			// A failed, previously unpriced task clears only its own pending item.
			if next != spent || receipt.Kind == "pending" {
				usage.append(receipt, next-spent)
			} else if usage.PendingCount == pendingBefore {
				continue
			}
			if err := saveManualUsage(tx, b.key, next, usage); err != nil {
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

func clearManualTaskCharges(tx *gorm.DB, key string) error {
	return tx.Where(clause.Like{Column: clause.Column{Name: "key"}, Value: manualTaskPrefix + key + ":%"}).Delete(&Option{}).Error
}

// RecordUpstreamManualCostForEvent resolves the channel and procurement cost for a
// settled consume/refund event and applies the delta to active manual balances.
func RecordUpstreamManualCostForEvent(event UpstreamCostEvent) {
	if DB == nil || event.ChannelID <= 0 {
		return
	}
	if err := recordUpstreamCost(DB, event, nil); err != nil {
		common.SysError(common.LogText("failed to record upstream manual cost: channel_id=%d, error=%v", event.ChannelID, err))
	}
}

func recordUpstreamCost(db *gorm.DB, event UpstreamCostEvent, insert func(*gorm.DB) error) error {
	withoutDebit := func() error {
		if insert != nil {
			return insert(db)
		}
		return nil
	}
	if insert != nil && !operation_setting.MayHaveManualBalance(event.ChannelID) {
		return withoutDebit()
	}
	if db == nil || event.ChannelID <= 0 {
		return ErrUpstreamBudget
	}
	var ch *Channel
	var err error
	if common.MemoryCacheEnabled {
		ch, err = CacheGetChannel(event.ChannelID)
	}
	if ch == nil || err != nil {
		ch, err = GetChannelById(event.ChannelID, false)
	}
	if err != nil {
		return fmt.Errorf("resolve upstream cost channel: %w", err)
	}
	if ch == nil {
		return ErrUpstreamBudget
	}
	siteKey := ch.UpstreamSiteKey()
	name := []rune(event.ModelName)
	receipt := ManualBalanceEvent{ChannelID: ch.Id, Model: string(name[:min(255, len(name))]), At: common.GetTimestamp(), Source: "procurement", Reason: "invalid"}
	var task *manualTaskCharge
	if event.TaskID != "" {
		task = &manualTaskCharge{keySuffix: manualTaskSuffix(ch.Id, event.TaskID)}
		var meta procurementLog
		if common.UnmarshalJsonStr(event.OtherJSON, &meta) == nil && meta.adjustment() {
			// A negative user delta is not a full supplier refund. Price the
			// final vector once and subtract exactly what this scope recorded.
			event.IsRefund, event.Quota, event.OtherJSON = false, *meta.Actual, meta.settledUsage()
			task.final = &event
		} else if event.IsRefund {
			task.final = &event
		}
	}
	if task == nil || task.final == nil {
		if siteLimit, chLimit := operation_setting.ManualBalanceLimits(siteKey, ch.Id); siteLimit == nil && chLimit == nil {
			return withoutDebit()
		}
		costCNY, known := calculateUpstreamCost(ch, event, &receipt, task)
		if !known {
			receipt.Kind = "pending"
		} else if costCNY == 0 && task == nil {
			return withoutDebit()
		} else {
			receipt.Reason = ""
			receipt.DeltaCNY = costCNY
		}
	}
	return recordManualBalanceEvent(db, siteKey, receipt, task, insert)
}

var ErrManualVersion = errors.New("stale manual balance preview")

// A full PUT may only apply the reset plan and inherited secrets to the
// exact scopes it read, even for an unrelated edit on a lagging node.
func lockBalanceConfig(tx *gorm.DB, base operation_setting.UpstreamBalanceSetting) error {
	var current operation_setting.UpstreamBalanceSetting
	for _, field := range []string{"sites", "channels"} {
		row := Option{Key: operation_setting.UpstreamBalanceOptionPrefix + field, Value: "{}"}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&row).Error; err != nil {
			return err
		}
		if err := lockForUpdate(tx).Take(&row).Error; err != nil {
			return err
		}
		var target any = &current.Sites
		if field == "channels" {
			target = &current.Channels
		}
		if err := common.UnmarshalJsonStr(row.Value, target); err != nil {
			return ErrManualVersion
		}
	}
	current = current.Normalized()
	if !reflect.DeepEqual(current.Sites, base.Sites) || !reflect.DeepEqual(current.Channels, base.Channels) {
		return ErrManualVersion
	}
	return nil
}

// UpdateUpstreamBalanceOptions checks each affected preview under the same
// row locks as debits. Any conflict rolls back all scopes and the settings.
func UpdateUpstreamBalanceOptions(base operation_setting.UpstreamBalanceSetting, values map[string]string, sites, channels []string, expected map[string]string) error {
	slices.Sort(sites)
	slices.Sort(channels)
	return updateOptionsBulk(values, func(tx *gorm.DB) error {
		if err := lockBalanceConfig(tx, base); err != nil {
			return err
		}
		reset := func(scope string) error {
			key := manualSpentKey(scope)
			_, usage, err := lockManualUsage(tx, key)
			if err != nil {
				return err
			}
			if version, check := expected[scope]; check && version != usage.Version {
				return ErrManualVersion
			}
			if err := clearManualTaskCharges(tx, key); err != nil {
				return err
			}
			return saveManualUsage(tx, key, 0, ManualBalanceUsage{CalibratedAt: common.GetTimestamp()})
		}
		for _, site := range sites {
			if err := reset("site:" + site); err != nil {
				return err
			}
		}
		for _, id := range channels {
			if err := reset("channel:" + id); err != nil {
				return err
			}
		}
		return nil
	})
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
		keys = append(keys, key, key+historySuffix)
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
	if err := DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where(clause.IN{Column: clause.Column{Name: "key"}, Values: toAnySlice(keys)}).Delete(&Option{}).Error; err != nil {
			return err
		}
		for key := range seen {
			if err := clearManualTaskCharges(tx, key); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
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
	return ApplyManualBudgetOverview(cfg, nil, nil)
}

// ApplyManualBudgetOverview reads details and counters in one query so a
// displayed balance can never be paired with a newer calibration version.
func ApplyManualBudgetOverview(cfg *operation_setting.UpstreamBalanceSetting, sites, channels map[string]*ManualBalanceUsage) (map[string]float64, map[string]float64, error) {
	siteSpentCNY := make(map[string]float64)
	channelSpentCNY := make(map[string]float64)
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
		// The caller resolves site-level ignores when it groups the channels.
		if operation_setting.IsChannelManualBalanceActive(operation_setting.UpstreamBalanceSiteConfig{}, ch) {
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
	query := DB.Where(clause.Like{Column: clause.Column{Name: "key"}, Value: manualSpentPrefix + "%"}).
		Not(clause.Like{Column: clause.Column{Name: "key"}, Value: manualTaskPrefix + "%"})
	if sites == nil && channels == nil {
		query = query.Not(clause.Like{Column: clause.Column{Name: "key"}, Value: "%" + historySuffix})
	}
	if err := query.Find(&rows).Error; err != nil {
		return nil, nil, err
	}
	spent := make(map[string]int64, len(rows))
	history := make(map[string]string)
	for _, row := range rows {
		if key, detail := strings.CutSuffix(row.Key, historySuffix); detail {
			history[key] = row.Value
			continue
		}
		if _, active := budgets[row.Key]; !active {
			continue
		}
		value, parseErr := readManualSpent(row)
		if parseErr != nil {
			return nil, nil, parseErr
		}
		spent[row.Key] = value
	}
	remaining := func(b manualBudget, out map[string]*ManualBalanceUsage, id string) (*float64, float64, error) {
		used := spent[b.key]
		if out != nil {
			usage, err := manualUsage(b.key, used, history[b.key])
			if err != nil {
				return nil, 0, err
			}
			out[id] = &usage
		}
		manualSpentCache.Store(b.key, used)
		value := float64(max(int64(0), b.limit-used)) / microsPerCNY
		return &value, float64(used) / microsPerCNY, nil
	}
	for key, site := range cfg.Sites {
		if operation_setting.IsSiteManualBalanceActive(site) {
			b := makeManualBudget("site:"+key, site.ManualBalanceCNY)
			if b.key != "" {
				rem, usedCNY, err := remaining(b, sites, key)
				if err != nil {
					return nil, nil, err
				}
				site.ManualBalanceCNY = rem
				siteSpentCNY[key] = usedCNY
				cfg.Sites[key] = site
			}
		}
	}
	for id, ch := range cfg.Channels {
		if operation_setting.IsChannelManualBalanceActive(operation_setting.UpstreamBalanceSiteConfig{}, ch) {
			b := makeManualBudget("channel:"+id, ch.ManualBalanceCNY)
			if b.key != "" {
				rem, usedCNY, err := remaining(b, channels, id)
				if err != nil {
					return nil, nil, err
				}
				ch.ManualBalanceCNY = rem
				channelSpentCNY[id] = usedCNY
				cfg.Channels[id] = ch
			}
		}
	}
	return siteSpentCNY, channelSpentCNY, nil
}
