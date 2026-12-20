package model

import (
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"gorm.io/gorm"
)

// MigrateSeedanceModelIDs runs on the master before loading options or warming
// routing caches. Historical tasks and usage records retain their original IDs.
func MigrateSeedanceModelIDs() error {
	renames := jsplugin.SeedanceModelRenames()
	names := make([]string, 0, 2*len(renames))
	for old, name := range renames {
		names = append(names, old, name)
	}
	slices.Sort(names)
	return DB.Transaction(func(tx *gorm.DB) error {
		var models []Model
		if err := lockForUpdate(tx).Select("id", "model_name").Where("name_rule = ? AND LOWER(model_name) IN ?", NameRuleExact, names).Order("id").Find(&models).Error; err != nil {
			return err
		}
		var abilities []Ability
		if err := lockForUpdate(tx).Select("model").Where("LOWER(model) IN ?", names).Find(&abilities).Error; err != nil {
			return err
		}
		present := make(map[string]bool)
		for _, record := range models {
			present[record.ModelName] = true
		}
		for _, ability := range abilities {
			present[ability.Model] = true
		}
		for old, name := range renames {
			if !present[old] {
				delete(renames, old)
				continue
			}
			for current := range present {
				if strings.EqualFold(current, name) {
					return fmt.Errorf("Seedance model ID %q is already in use", current)
				}
			}
		}
		if len(renames) == 0 {
			return nil
		}

		// Never replace an operator-installed adapter with the factory source.
		var override TaskPlugin
		if err := tx.Where(&TaskPlugin{Key: "relay-kazang", Active: true, Enabled: true}).Limit(1).Find(&override).Error; err != nil {
			return err
		}
		if override.Id != 0 {
			plugin, err := jsplugin.CompilePlugin(string(override.Source), jsplugin.Options{Key: override.Key, Version: override.Version})
			if err != nil {
				return err
			}
			for _, name := range renames {
				if !slices.Contains(plugin.Meta.Models, name) {
					return fmt.Errorf("update the installed relay-kazang plugin before migrating %q", name)
				}
			}
		}
		if err := migrateSeedanceChannels(tx, renames); err != nil {
			return err
		}
		if err := migrateSeedancePricing(tx, renames); err != nil {
			return err
		}
		for old, name := range renames {
			if err := tx.Model(&Model{}).Where("model_name = ? AND name_rule = ?", old, NameRuleExact).Updates(map[string]any{"model_name": name, "updated_time": common.GetTimestamp()}).Error; err != nil {
				return err
			}
			// Keep the existing group, weight, priority and enabled state verbatim.
			if err := tx.Model(&Ability{}).Where("model = ?", old).Update("model", name).Error; err != nil {
				return err
			}
		}
		for _, topic := range []string{SyncTopicOptions, SyncTopicChannels, SyncTopicModels} {
			if err := bumpSyncTopic(tx, topic); err != nil {
				return err
			}
		}
		return nil
	})
}

func migrateSeedanceChannels(tx *gorm.DB, renames map[string]string) error {
	var channels []Channel
	const pattern = "%seedance-2-%-face-%"
	if err := lockForUpdate(tx).Select("id", "models", "model_mapping", "test_model").Where("models LIKE ? OR model_mapping LIKE ? OR test_model LIKE ?", pattern, pattern, pattern).Order("id").Find(&channels).Error; err != nil {
		return err
	}
	for _, channel := range channels {
		updates := map[string]any{}
		if names, changed, _ := renameCommaSeparatedGroupsMap(channel.Models, renames); changed {
			updates["models"] = names
		}
		if channel.TestModel != nil {
			if name, ok := renames[*channel.TestModel]; ok {
				updates["test_model"] = name
			}
		}
		// Only public mapping keys change. The values are vendor model IDs.
		if raw := channel.GetModelMapping(); strings.Contains(raw, "-face-") {
			var mapping map[string]string
			if err := common.UnmarshalJsonStr(raw, &mapping); err != nil {
				return fmt.Errorf("decode model mapping on channel %d: %w", channel.Id, err)
			}
			if next, changed, _ := renameMapKeyMap(mapping, renames); changed {
				if len(next) != len(mapping) {
					return fmt.Errorf("conflicting Seedance mappings on channel %d", channel.Id)
				}
				encoded, err := common.Marshal(next)
				if err != nil {
					return err
				}
				updates["model_mapping"] = string(encoded)
			}
		}
		if len(updates) > 0 {
			if err := tx.Model(&Channel{}).Where("id = ?", channel.Id).Updates(updates).Error; err != nil {
				return err
			}
		}
	}
	return nil
}

func migrateSeedancePricing(tx *gorm.DB, renames map[string]string) error {
	values, existing, duplicates, err := readModelPricingMaps(lockForUpdate(tx))
	if err != nil {
		return err
	}
	if len(duplicates) > 0 {
		return errors.New("duplicate pricing options prevent Seedance model migration")
	}
	changed := make(map[string]bool)
	for old, name := range renames {
		if len(modelPricingValues(values, name)) > 0 {
			return fmt.Errorf("pricing already exists for %q", name)
		}
		draft := modelPricingValues(values, old)
		for key := range draft {
			changed[key] = true
		}
		replaceModelPricing(values, name, draft)
		replaceModelPricing(values, old, nil)
	}
	for key := range changed {
		if existing[key] {
			if err := saveSeedanceOption(tx, key, values[key]); err != nil {
				return err
			}
		}
	}
	const sortModels = "model_square_setting.sort_models"
	var options []Option
	if err := lockForUpdate(tx).Where(commonKeyCol+" IN ?", []string{sortModels, console_setting.OfficialModelPricesOption}).Find(&options).Error; err != nil {
		return err
	}
	for _, option := range options {
		if !strings.Contains(option.Value, "-face-") {
			continue
		}
		if option.Key == sortModels {
			var names []string
			if err := common.UnmarshalJsonStr(option.Value, &names); err != nil {
				return err
			}
			if next, updated, _ := renameStringSliceMap(names, renames); updated {
				if err := saveSeedanceOption(tx, option.Key, next); err != nil {
					return err
				}
			}
			continue
		}
		var prices map[string]any
		if err := common.UnmarshalJsonStr(option.Value, &prices); err != nil {
			return err
		}
		if next, updated, _ := renameMapKeyMap(prices, renames); updated {
			if len(next) != len(prices) {
				return errors.New("conflicting official Seedance prices")
			}
			if err := saveSeedanceOption(tx, option.Key, next); err != nil {
				return err
			}
		}
	}
	return nil
}

func saveSeedanceOption(tx *gorm.DB, key string, value any) error {
	encoded, err := common.Marshal(value)
	if err != nil {
		return err
	}
	return tx.Model(&Option{}).Where(commonKeyCol+" = ?", key).Update("value", string(encoded)).Error
}
