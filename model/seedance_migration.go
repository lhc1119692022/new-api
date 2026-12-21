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
		names = append(names, strings.ToLower(old), strings.ToLower(name))
	}
	slices.Sort(names)
	return DB.Transaction(func(tx *gorm.DB) error {
		var models []Model
		if err := lockForUpdate(tx).Select("id", "model_name", "description", "tags").Where("name_rule = ? AND LOWER(model_name) IN ?", NameRuleExact, names).Order("id").Find(&models).Error; err != nil {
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
		targets := make(map[string]bool)
		for old, name := range renames {
			if !present[old] {
				delete(renames, old)
				continue
			}
			if targets[name] {
				return fmt.Errorf("multiple video models would become %q", name)
			}
			targets[name] = true
			for current := range present {
				if strings.EqualFold(current, name) {
					return fmt.Errorf("video model ID %q is already in use", current)
				}
			}
		}
		if len(renames) == 0 {
			return nil
		}

		// Never replace an operator-installed adapter with the factory source.
		keys := []string{"relay-kazang"}
		if targets["kling-4.5-样片-受限"] {
			keys = append(keys, "relay-808")
		}
		var overrides []TaskPlugin
		if err := tx.Where(&TaskPlugin{Active: true, Enabled: true}).Where(commonKeyCol+" IN ?", keys).Find(&overrides).Error; err != nil {
			return err
		}
		for _, override := range overrides {
			plugin, err := jsplugin.CompilePlugin(string(override.Source), jsplugin.Options{Key: override.Key, Version: override.Version})
			if err != nil {
				return err
			}
			for name := range targets {
				if override.Key == "relay-808" && name != "kling-4.5-样片-受限" {
					continue
				}
				if !slices.Contains(plugin.Meta.Models, name) {
					return fmt.Errorf("update the installed %s plugin before migrating %q", override.Key, name)
				}
			}
		}
		if err := migrateSeedanceChannels(tx, renames); err != nil {
			return err
		}
		if err := migrateSeedancePricing(tx, renames); err != nil {
			return err
		}
		for _, record := range models {
			name, renamed := renames[record.ModelName]
			if !renamed {
				continue
			}
			updates := map[string]any{"model_name": name, "updated_time": common.GetTimestamp()}
			switch name {
			case "kling-4.5-样片-受限":
				updates["description"] = strings.ReplaceAll(record.Description, "Kling 4.5 Preview Draft", "Kling 4.5 样片")
			case "MiniMax-H3-量化版-受限", "seedance-2-0-按条-受限":
				quantized := name == "MiniMax-H3-量化版-受限"
				if quantized {
					updates["description"] = strings.ReplaceAll(record.Description, "MiniMax H3 轻量版", "MiniMax H3 量化版")
				} else {
					updates["description"] = strings.ReplaceAll(record.Description, "视频参考免费", "不支持视频参考及首尾帧")
				}
				// Preserve operator-defined tags and narrower limits; only correct
				// the known stale declarations shipped with these two routes.
				tags := strings.Split(NormalizeModelTags(record.Tags), ",")
				for i, tag := range tags {
					switch {
					case tag == "首尾帧":
						tags[i] = ""
					case quantized && tag == "轻量":
						tags[i] = "量化版"
					case !quantized && (tag == "视频参考免费" || tag == "视参免费"):
						tags[i] = "不支持视频参考"
					case strings.HasPrefix(tag, "@mr:vcap:v1="):
						tag = strings.Replace(tag, "m:t2v+i2v+ref2v;", "m:t2v+ref2v;", 1)
						if quantized {
							tag = strings.Replace(tag, "m:t2v+i2v;", "m:t2v+ref2v;", 1)
						}
						tags[i] = strings.Replace(tag, ";rv:3;", ";rv:0;", 1)
					}
				}
				updates["tags"] = NormalizeModelTags(strings.Join(tags, ","))
			}
			if err := tx.Model(&record).Updates(updates).Error; err != nil {
				return err
			}
		}
		for old, name := range renames {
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
	query := lockForUpdate(tx).Select("id", "models", "model_mapping", "test_model")
	for old := range renames {
		pattern := "%" + old + "%"
		query = query.Or("models LIKE ? OR model_mapping LIKE ? OR test_model = ?", pattern, pattern, old)
	}
	if err := query.Order("id").Find(&channels).Error; err != nil {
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
		if raw := strings.TrimSpace(channel.GetModelMapping()); raw != "" {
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
	if err := lockForUpdate(tx).Where(commonKeyCol+" IN ?", []string{sortModels, console_setting.OfficialModelPricesOption, profitRouteKey}).Find(&options).Error; err != nil {
		return err
	}
	for _, option := range options {
		if option.Key == profitRouteKey {
			// Keep rates and extension fields intact when moving the route key.
			var costs []map[string]common.RawMessage
			if err := common.UnmarshalJsonStr(option.Value, &costs); err != nil {
				return err
			}
			seen := make(map[ProfitRoute]bool)
			updated := false
			for _, cost := range costs {
				var route ProfitRoute
				for field, dest := range map[string]any{"channel_id": &route.ChannelID, "model_name": &route.ModelName, "use_group": &route.UseGroup} {
					if v, ok := cost[field]; ok {
						if err := common.Unmarshal(v, dest); err != nil {
							return err
						}
					}
				}
				if name, ok := renames[route.ModelName]; ok {
					route.ModelName = name
					cost["model_name"], err = common.Marshal(name)
					if err != nil {
						return err
					}
					updated = true
				}
				if seen[route] {
					return fmt.Errorf("conflicting procurement rules for %q on channel %d", route.ModelName, route.ChannelID)
				}
				seen[route] = true
			}
			if updated {
				if err := saveSeedanceOption(tx, option.Key, costs); err != nil {
					return err
				}
			}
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
