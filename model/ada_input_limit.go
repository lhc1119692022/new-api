package model

import (
	"encoding/json"
	"errors"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/setting/request_plugin_setting"
	"gorm.io/gorm"
)

const (
	adaChannelID      = 259
	adaGroup          = "GPT Ada"
	adaModel          = "gpt-ada"
	adaDescription    = "GPT-Ada · Chat Completions / Responses"
	adaOldDescription = adaDescription + "。独立纯文本请求，序列化后最多 128 KiB、256 条消息，不支持工具、文件或引用历史会话。"
)

// RemoveAdaInputLimit is an explicit, one-time operation on an existing DB.
// A standalone caller must set common's main database type for row locking.
// No startup migration, plugin installation or channel update is involved.
func RemoveAdaInputLimit() error {
	if DB == nil || DB.Dialector.Name() != string(common.MainDatabaseType()) {
		return errors.New("set model.DB and its matching main database type before removing the Ada input limit")
	}
	const key = request_plugin_setting.InstancesOption
	before := Option{Key: key}
	if err := DB.Take(&before).Error; err != nil {
		return err
	}
	after, err := removeAdaInstance(before.Value)
	if err != nil {
		return err
	}
	err = updateOptionsBulk(map[string]string{key: after}, func(tx *gorm.DB) error {
		// The bulk writer validates values before opening its transaction. A
		// concurrent edit must not be overwritten by this earlier snapshot.
		current := Option{Key: key}
		if err := lockForUpdate(tx).Take(&current).Error; err != nil {
			return err
		}
		if current.Value != before.Value {
			return errors.New("request plugin instances changed before Ada removal")
		}
		if err := checkAdaChannel(tx); err != nil {
			return err
		}
		var models []Model
		if err := lockForUpdate(tx).Select("id", "model_name", "name_rule", "description").
			Where("LOWER(model_name) = ?", adaModel).Find(&models).Error; err != nil {
			return err
		}
		if len(models) != 1 || models[0].ModelName != adaModel || models[0].NameRule != NameRuleExact || models[0].Description != adaOldDescription {
			return errors.New("expected the original GPT-Ada model description on a single exact model")
		}
		// The deployment rollback guard also checks the original timestamps.
		result := tx.Model(&models[0]).UpdateColumn("description", adaDescription)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return errors.New("GPT-Ada model description was not updated")
		}
		return nil
	}, SyncTopicModels)
	if err == nil {
		InvalidatePricingCache()
	}
	return err
}

func checkAdaChannel(tx *gorm.DB) error {
	var channel Channel
	if err := lockForUpdate(tx).Select("id", "type", "base_url", "group", "models", "model_mapping").Take(&channel, adaChannelID).Error; err != nil {
		return err
	}
	var mapping map[string]string
	if channel.Type != constant.ChannelTypeOpenAI || channel.Group != adaGroup || channel.Models != adaModel ||
		channel.BaseURL == nil || *channel.BaseURL != "https://ai666.live" ||
		common.UnmarshalJsonStr(channel.GetModelMapping(), &mapping) != nil || len(mapping) != 1 || mapping[adaModel] != "GPT-Ada" {
		return errors.New("channel 259 is not the dedicated Chipan GPT-Ada channel")
	}
	var routes []Ability
	if err := lockForUpdate(tx).Select("channel_id", "group", "model").
		Where("channel_id = ? OR LOWER(model) = ?", adaChannelID, adaModel).Or(&Ability{Group: adaGroup}).Find(&routes).Error; err != nil {
		return err
	}
	if len(routes) != 1 || routes[0].ChannelId != adaChannelID || routes[0].Group != adaGroup || routes[0].Model != adaModel {
		return errors.New("GPT Ada group or gpt-ada route is missing or shared")
	}
	return nil
}

func removeAdaInstance(value string) (string, error) {
	const id, plugin = "ada-text-128k", "ada-text-limit"
	var rows []json.RawMessage
	if err := common.UnmarshalJsonStr(value, &rows); err != nil {
		return "", err
	}
	// Keep the raw objects, including unknown fields and arbitrary-precision
	// config values, in their original order.
	kept := make([]string, 0, len(rows))
	found := false
	for _, row := range rows {
		var instance request_plugin_setting.Instance
		if err := common.Unmarshal(row, &instance); err != nil {
			return "", err
		}
		if instance.ID != id && instance.Plugin != plugin {
			kept = append(kept, string(row))
			continue
		}
		if found || instance.ID != id || instance.Plugin != plugin || instance.Global || instance.PluginScope != nil ||
			!slices.Equal(instance.Groups, []string{adaGroup}) || len(instance.ExcludeGroups)+len(instance.Models)+len(instance.ExcludeModels)+len(instance.TaskTypes) != 0 {
			return "", errors.New("unexpected or duplicate Ada input limit binding")
		}
		found = true
	}
	if !found {
		return "", errors.New("Ada input limit binding not found")
	}
	return "[" + strings.Join(kept, ",") + "]", nil
}
