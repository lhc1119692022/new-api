package model

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
	"sync"

	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// These private rows are counters, never editable settings. Saving the balance
// form cannot overwrite concurrent debits. Raising the cap adds capacity.
const manualSpentPrefix = "upstream-spent:"
const microsPerCNY = 1_000_000

var ErrUpstreamBudget = errors.New("upstream budget unavailable")

// Only a routing hint. Each admitted attempt also checks the database under
// lock, including pinned requests and requests on another instance.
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
	debit int64
}

func makeManualBudget(scope string, balance, debit *float64) manualBudget {
	if debit == nil {
		return manualBudget{}
	}
	b := manualBudget{key: fmt.Sprintf("%s%x", manualSpentPrefix, sha256.Sum256([]byte(scope)))}
	if balance != nil && *balance >= 0 && *balance <= operation_setting.MaxUpstreamCNYThreshold &&
		*debit >= 0.000001 && *debit <= operation_setting.MaxUpstreamCNYThreshold {
		b.limit = int64(math.Round(*balance * microsPerCNY))
		b.debit = int64(math.Round(*debit * microsPerCNY))
	}
	return b
}

func manualBudgets(siteKey string, channelID int) [2]manualBudget {
	site, siteDebit, channel, channelDebit := operation_setting.ManualBudgetRules(siteKey, channelID)
	return [2]manualBudget{
		makeManualBudget("site:"+siteKey, site, siteDebit),
		makeManualBudget("channel:"+strconv.Itoa(channelID), channel, channelDebit),
	}
}

func (b manualBudget) blocked(spent int64) bool {
	return b.key != "" && (b.debit <= 0 || b.limit-spent < b.debit)
}

func manualBudgetBlocked(ch *Channel) bool {
	for _, b := range manualBudgets(ch.UpstreamSiteKey(), ch.Id) {
		if b.key != "" {
			value, _ := manualSpentCache.Load(b.key)
			spent, _ := value.(int64)
			if b.blocked(spent) {
				return true
			}
		}
	}
	return false
}

func readManualSpent(row Option) (int64, error) {
	spent, err := strconv.ParseInt(row.Value, 10, 64)
	if err != nil || spent < 0 {
		return 0, ErrUpstreamBudget
	}
	return spent, nil
}

// Debit once per attempt, even if the provider later times out. The operator
// specifies the maximum exposure per attempt independently of retail pricing.
func DebitUpstreamAttempt(siteKey string, channelID int) error {
	budgets := manualBudgets(siteKey, channelID)
	if budgets[0].key == "" && budgets[1].key == "" {
		return nil
	}
	var after [2]int64
	err := DB.Transaction(func(tx *gorm.DB) error {
		// Always lock site before channel. A channel refusal rolls back both.
		for i, b := range budgets {
			if b.key == "" {
				continue
			}
			if b.blocked(0) {
				return ErrUpstreamBudget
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
			if b.blocked(spent) {
				manualSpentCache.Store(b.key, spent)
				return ErrUpstreamBudget
			}
			after[i] = spent + b.debit
			if err := tx.Model(&row).Update("value", strconv.FormatInt(after[i], 10)).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err == nil {
		for i, b := range budgets {
			if b.blocked(after[i]) {
				manualSpentCache.Store(b.key, after[i])
			}
		}
	}
	return err
}

// Give the monitor a copy with remaining balances. Preserve configured caps
// separately for editing and for later settings updates.
func ApplyManualBudgetUsage(cfg *operation_setting.UpstreamBalanceSetting) error {
	budgets := make(map[string]manualBudget)
	for key, site := range cfg.Sites {
		if site.ManualDebitCNY != nil {
			b := makeManualBudget("site:"+key, site.ManualBalanceCNY, site.ManualDebitCNY)
			budgets[b.key] = b
		}
	}
	for id, ch := range cfg.Channels {
		if ch.ManualDebitCNY != nil {
			b := makeManualBudget("channel:"+id, ch.ManualBalanceCNY, ch.ManualDebitCNY)
			budgets[b.key] = b
		}
	}
	if len(budgets) == 0 {
		return nil
	}
	var rows []Option
	if err := DB.Where(clause.Like{Column: clause.Column{Name: "key"}, Value: manualSpentPrefix + "%"}).Find(&rows).Error; err != nil {
		return err
	}
	spent := make(map[string]int64, len(rows))
	for _, row := range rows {
		if _, active := budgets[row.Key]; !active {
			continue
		}
		value, err := readManualSpent(row)
		if err != nil {
			return err
		}
		spent[row.Key] = value
	}
	remaining := func(b manualBudget) *float64 {
		value := float64(max(0, b.limit-spent[b.key])) / microsPerCNY
		if b.blocked(spent[b.key]) {
			manualSpentCache.Store(b.key, spent[b.key])
		}
		return &value
	}
	for key, site := range cfg.Sites {
		if site.ManualDebitCNY != nil {
			site.ManualBalanceCNY = remaining(makeManualBudget("site:"+key, site.ManualBalanceCNY, site.ManualDebitCNY))
			cfg.Sites[key] = site
		}
	}
	for id, ch := range cfg.Channels {
		if ch.ManualDebitCNY != nil {
			ch.ManualBalanceCNY = remaining(makeManualBudget("channel:"+id, ch.ManualBalanceCNY, ch.ManualDebitCNY))
			cfg.Channels[id] = ch
		}
	}
	return nil
}
