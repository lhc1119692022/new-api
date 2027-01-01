package model

import (
	"errors"
	"slices"
	"sort"
	"strings"
	"sync"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	channelrouting "github.com/QuantumNous/new-api/pkg/channel_routing"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"github.com/samber/lo"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type Ability struct {
	Group     string  `json:"group" gorm:"type:varchar(64);primaryKey;autoIncrement:false"`
	Model     string  `json:"model" gorm:"type:varchar(255);primaryKey;autoIncrement:false"`
	ChannelId int     `json:"channel_id" gorm:"primaryKey;autoIncrement:false;index"`
	Enabled   bool    `json:"enabled"`
	Priority  *int64  `json:"priority" gorm:"bigint;default:0;index"`
	Weight    uint    `json:"weight" gorm:"default:0;index"`
	Tag       *string `json:"tag" gorm:"index"`
}

type AbilityWithChannel struct {
	Ability
	ChannelType int `json:"channel_type"`
}

func GetAllEnableAbilityWithChannels() ([]AbilityWithChannel, error) {
	return enabledAbilitiesWithChannels(DB)
}

func enabledAbilitiesWithChannels(db *gorm.DB) ([]AbilityWithChannel, error) {
	var abilities []AbilityWithChannel
	err := db.Table("abilities").
		Select("abilities.*, channels.type as channel_type").
		Joins("JOIN channels ON abilities.channel_id = channels.id").
		Where("abilities.enabled = ? AND channels.status = ?", true, common.ChannelStatusEnabled).
		Scan(&abilities).Error
	return abilities, err
}

func GetGroupEnabledModels(group string) []string {
	var models []string
	// Find distinct models
	DB.Table("abilities").Where(commonGroupCol+" = ? and enabled = ?", group, true).Distinct("model").Pluck("model", &models)
	return models
}

// IsModelConfiguredForGroups checks enabled and disabled channel abilities for
// the requested model and its routing name.
func IsModelConfiguredForGroups(groups []string, modelName string) (bool, error) {
	configured, _, err := ModelRoutingAvailability(groups, modelName)
	return configured, err
}

// ModelRoutingAvailability uses the existing failed-selection lookup to
// explain budget-disabled routes that no longer enter the candidate list.
func ModelRoutingAvailability(groups []string, modelName string) (bool, map[string][]int, error) {
	if DB == nil || len(groups) == 0 || strings.TrimSpace(modelName) == "" {
		return false, nil, nil
	}
	names := []string{modelName}
	if normalized := ratio_setting.RoutingMatchModelName(modelName); normalized != "" && normalized != modelName {
		names = append(names, normalized)
	}
	var rows []struct {
		GroupName string
		ChannelId int
		Status    int
		OtherInfo string
	}
	// Keep the ability model as the query owner so table prefixes and the
	// same query callbacks as the normal routing lookup apply here too.
	abilities := DB.NamingStrategy.TableName("Ability")
	channels := DB.NamingStrategy.TableName("Channel")
	groupCol := abilities + "." + perfMetricGroupCol()
	result := DB.Model(&Ability{}).Distinct(groupCol+" AS group_name, "+abilities+".channel_id, ch.status, ch.other_info").
		Joins("LEFT JOIN "+channels+" AS ch ON ch.id = "+abilities+".channel_id").
		Where(groupCol+" IN ? AND "+abilities+".model IN ?", groups, names).
		Order("ch.status DESC, " + abilities + ".channel_id").Limit(8).Find(&rows)
	if result.Error != nil {
		return false, nil, result.Error
	}
	var skipped map[string][]int
	for _, row := range rows {
		ch := Channel{Id: row.ChannelId, Status: row.Status, OtherInfo: row.OtherInfo}
		if ch.DisabledForBalance() {
			if skipped == nil {
				skipped = make(map[string][]int)
			}
			skipped[row.GroupName] = append(skipped[row.GroupName], ch.Id)
		}
	}
	return len(rows) > 0, skipped, nil
}

func GetEnabledModels() []string {
	var models []string
	// Find distinct models
	DB.Table("abilities").Where("enabled = ?", true).Distinct("model").Pluck("model", &models)
	return models
}

// FindGroupModelsWithoutEnabledChannel returns up to limit "group/model" pairs
// without another live channel AND enabled ability. A catalog or migration may
// pass its already-read inventory so the decision cannot race another DB read.
func FindGroupModelsWithoutEnabledChannel(groups []string, models []string, excludeChannelId int, limit int, snapshot ...[]ChannelModelRoute) []string {
	if len(snapshot) == 0 && DB == nil || len(groups) == 0 || len(models) == 0 {
		return nil
	}
	uniqueGroups := make([]string, 0, len(groups))
	seenGroups := make(map[string]struct{}, len(groups))
	for _, group := range groups {
		trimmed := strings.TrimSpace(group)
		if trimmed == "" {
			continue
		}
		if _, exists := seenGroups[trimmed]; exists {
			continue
		}
		seenGroups[trimmed] = struct{}{}
		uniqueGroups = append(uniqueGroups, trimmed)
	}
	uniqueModels := make([]string, 0, len(models))
	seenModels := make(map[string]struct{}, len(models))
	for _, modelName := range models {
		trimmed := strings.TrimSpace(modelName)
		if trimmed == "" {
			continue
		}
		if _, exists := seenModels[trimmed]; exists {
			continue
		}
		seenModels[trimmed] = struct{}{}
		uniqueModels = append(uniqueModels, trimmed)
	}
	if len(uniqueGroups) == 0 || len(uniqueModels) == 0 {
		return nil
	}

	covered := make(map[string]struct{})
	if len(snapshot) > 0 {
		for _, route := range snapshot[0] {
			if route.ChannelID == excludeChannelId || route.Status != common.ChannelStatusEnabled || !route.Configured || !slices.Contains(uniqueModels, route.Model) {
				continue
			}
			for _, group := range route.Enabled {
				covered[group+"\x00"+route.Model] = struct{}{}
			}
		}
	} else {
		groupCol := perfMetricGroupCol()
		for _, modelChunk := range lo.Chunk(uniqueModels, 500) {
			var rows []struct {
				Group string `gorm:"column:group_name"`
				Model string `gorm:"column:model"`
			}
			err := DB.Model(&Ability{}).
				Select(groupCol+" AS group_name, model").
				Where("channel_id IN (?)", DB.Model(&Channel{}).Select("id").Where("status = ?", common.ChannelStatusEnabled)).
				Where("enabled = ? AND channel_id != ? AND "+groupCol+" IN ? AND model IN ?", true, excludeChannelId, uniqueGroups, modelChunk).
				Group(groupCol + ", model").
				Scan(&rows).Error
			if err != nil {
				common.SysLog(common.LogText("failed to query enabled abilities for channel %d: %v", excludeChannelId, err))
				// Notification callers must not silently assume backup coverage.
				break
			}
			for _, row := range rows {
				covered[row.Group+"\x00"+row.Model] = struct{}{}
			}
		}
	}

	var uncovered []string
	for _, group := range uniqueGroups {
		for _, modelName := range uniqueModels {
			if _, exists := covered[group+"\x00"+modelName]; exists {
				continue
			}
			uncovered = append(uncovered, group+"/"+modelName)
			if limit > 0 && len(uncovered) >= limit {
				return uncovered
			}
		}
	}
	return uncovered
}

func GetEnabledModelGroups() ([]string, error) {
	if DB == nil {
		return nil, errors.New("database not initialized")
	}
	groupCol := perfMetricGroupCol()
	var groups []string
	err := DB.Table("abilities").
		Joins("JOIN channels ON abilities.channel_id = channels.id").
		Where("abilities.enabled = ? AND channels.status = ? AND abilities.model <> ?", true, common.ChannelStatusEnabled, "").
		Distinct("abilities."+groupCol).
		Pluck("abilities."+groupCol, &groups).Error
	return groups, err
}

// GetVisibleModelsByGroup returns distinct non-empty models configured for each group
// on either active enabled channels or auto-disabled (temporarily disconnected) channels.
// Groups with only manually-disabled channels or zero models are excluded so truly empty
// groups remain hidden while temporarily disconnected groups stay visible as backups.
func GetVisibleModelsByGroup(groups []string) (map[string][]string, error) {
	result := make(map[string][]string)
	if DB == nil {
		return result, errors.New("database not initialized")
	}
	groupCol := perfMetricGroupCol()
	query := DB.Table("abilities").
		Select("DISTINCT abilities."+groupCol+" AS group_name, abilities.model AS model").
		Joins("JOIN channels ON abilities.channel_id = channels.id").
		Where(
			"((abilities.enabled = ? AND channels.status = ?) OR channels.status = ?) AND abilities.model <> ?",
			true, common.ChannelStatusEnabled, common.ChannelStatusAutoDisabled, "",
		)
	if groups != nil {
		if len(groups) == 0 {
			return result, nil
		}
		query = query.Where("abilities."+groupCol+" IN ?", groups)
	}
	var rows []struct {
		Group string `gorm:"column:group_name"`
		Model string `gorm:"column:model"`
	}
	if err := query.Scan(&rows).Error; err != nil {
		return result, err
	}
	for _, row := range rows {
		if row.Group == "" || row.Model == "" {
			continue
		}
		result[row.Group] = append(result[row.Group], row.Model)
	}
	for group := range result {
		sort.Strings(result[group])
	}
	return result, nil
}

// GetEnabledGroupsForModel returns distinct groups that currently have at least one
// enabled channel serving modelName (also matching normalized routing model names).
func GetEnabledGroupsForModel(modelName string) ([]string, error) {
	if DB == nil {
		return nil, errors.New("database not initialized")
	}
	trimmed := strings.TrimSpace(modelName)
	if trimmed == "" {
		return nil, nil
	}
	names := []string{trimmed}
	if normalized := ratio_setting.RoutingMatchModelName(trimmed); normalized != "" && normalized != trimmed {
		names = append(names, normalized)
	}
	groupCol := perfMetricGroupCol()
	var groups []string
	err := DB.Table("abilities").
		Joins("JOIN channels ON abilities.channel_id = channels.id").
		Where("abilities.enabled = ? AND channels.status = ? AND abilities.model IN ?", true, common.ChannelStatusEnabled, names).
		Distinct("abilities."+groupCol).
		Pluck("abilities."+groupCol, &groups).Error
	return groups, err
}
func GetAllEnableAbilities() []Ability {
	var abilities []Ability
	DB.Find(&abilities, "enabled = ?", true)
	return abilities
}

func getPriority(group string, model string, retry int) (int, error) {

	var priorities []int
	err := DB.Model(&Ability{}).
		Select("DISTINCT(priority)").
		Where(commonGroupCol+" = ? and model = ? and enabled = ?", group, model, true).
		Order("priority DESC").              // 按优先级降序排序
		Pluck("priority", &priorities).Error // Pluck用于将查询的结果直接扫描到一个切片中

	if err != nil {
		// 处理错误
		return 0, err
	}

	if len(priorities) == 0 {
		// 如果没有查询到优先级，则返回错误
		return 0, errors.New("database consistency is broken")
	}

	// 确定要使用的优先级
	var priorityToUse int
	if retry >= len(priorities) {
		// 如果重试次数大于优先级数，则使用最小的优先级
		priorityToUse = priorities[len(priorities)-1]
	} else {
		priorityToUse = priorities[retry]
	}
	return priorityToUse, nil
}

func getChannelQuery(group string, model string, retry int) (*gorm.DB, error) {
	maxPrioritySubQuery := DB.Model(&Ability{}).Select("MAX(priority)").Where(commonGroupCol+" = ? and model = ? and enabled = ?", group, model, true)
	channelQuery := DB.Where(commonGroupCol+" = ? and model = ? and enabled = ? and priority = (?)", group, model, true, maxPrioritySubQuery)
	if retry != 0 {
		priority, err := getPriority(group, model, retry)
		if err != nil {
			return nil, err
		} else {
			channelQuery = DB.Where(commonGroupCol+" = ? and model = ? and enabled = ? and priority = ?", group, model, true, priority)
		}
	}

	return channelQuery, nil
}

func GetChannel(
	group string,
	model string,
	retry int,
	filters []dto.ChannelFilter,
) (*Channel, error) {
	return (*ChannelSelectionTrace)(nil).getChannel(group, model, retry, filters)
}

func (trace *ChannelSelectionTrace) getChannel(group, model string, retry int, filters []dto.ChannelFilter) (*Channel, error) {
	filters = dto.FiltersForGroup(filters, group)
	var abilities []Ability
	err := DB.Where(commonGroupCol+" = ? and model = ? and enabled = ?", group, model, true).Order("priority DESC, weight DESC").Find(&abilities).Error
	if err != nil {
		return nil, err
	}
	abilities = trace.filterAbilitiesByConstraints(abilities, model, filters)
	// Like the memory cache, retry with the routing name (for example without
	// @ modifiers) when no channel serves the exact name.
	if normalized := ratio_setting.RoutingMatchModelName(model); len(abilities) == 0 && normalized != "" && normalized != model {
		err = DB.Where(commonGroupCol+" = ? and model = ? and enabled = ?", group, normalized, true).Order("priority DESC, weight DESC").Find(&abilities).Error
		if err != nil {
			return nil, err
		}
		abilities = trace.filterAbilitiesByConstraints(abilities, model, filters)
	}
	if len(abilities) == 0 {
		return nil, nil
	}
	pool := abilities
	useUntriedHighestTier := false
	if excluded := extractExcludedChannelIDs(filters); len(excluded) > 0 {
		untried := make([]Ability, 0, len(abilities))
		for _, ability := range abilities {
			if _, tried := excluded[ability.ChannelId]; !tried {
				untried = append(untried, ability)
			}
		}
		if len(untried) > 0 {
			pool = untried
			useUntriedHighestTier = true
		}
	}
	routingChannels := make([]channelrouting.Channel, len(pool))
	for i, ability := range pool {
		priority := int64(0)
		if ability.Priority != nil {
			priority = *ability.Priority
		}
		routingChannels[i] = channelrouting.Channel{
			ID: ability.ChannelId, Priority: priority, Weight: int(ability.Weight),
			Healthy: !channelrouting.IsDegraded(ability.ChannelId, model), Available: true,
		}
	}
	startTierIdx := 0
	if !useUntriedHighestTier {
		startTierIdx = retry
	}
	selected := channelrouting.SelectChannelByPriority(routingChannels, channelrouting.ModelRequest{
		Model: model, Group: group, Retry: startTierIdx,
	})
	if selected.ID == 0 {
		return nil, nil
	}
	channel := Channel{Id: selected.ID}
	err = DB.First(&channel, "id = ?", channel.Id).Error
	return &channel, err
}

// filterAbilitiesByConstraints applies the same ChannelSatisfiesFilters
// predicate used by the memory-cache path. An ability alone cannot verify
// file account affinity, video capability, or a required task-plugin key.
func (trace *ChannelSelectionTrace) filterAbilitiesByConstraints(abilities []Ability, modelName string, filters []dto.ChannelFilter) []Ability {
	if len(abilities) == 0 {
		return nil
	}

	channelIds := make([]int, 0, len(abilities))
	seen := make(map[int]struct{}, len(abilities))
	for _, ability := range abilities {
		if _, ok := seen[ability.ChannelId]; ok {
			continue
		}
		seen[ability.ChannelId] = struct{}{}
		channelIds = append(channelIds, ability.ChannelId)
	}

	var channels []*Channel
	if err := DB.Where("id IN ?", channelIds).Find(&channels).Error; err != nil {
		if requiresChannelLookup(filters) {
			return nil
		}
		return abilities
	}

	channelsByID := make(map[int]*Channel, len(channels))
	for _, channel := range channels {
		channelsByID[channel.Id] = channel
	}

	filtered := make([]Ability, 0, len(abilities))
	for _, ability := range abilities {
		channel := channelsByID[ability.ChannelId]
		if channel == nil || channel.Status != common.ChannelStatusEnabled {
			continue
		}
		if ok, _ := trace.satisfiesFilters(channel, modelName, filters); ok {
			filtered = append(filtered, ability)
		}
	}
	return filtered
}

func requiresChannelLookup(filters []dto.ChannelFilter) bool {
	for _, filter := range filters {
		if filter.Kind == dto.FilterModelContract || filter.Kind == dto.FilterRelayFile || (filter.Kind == dto.FilterTaskPluginIdentity && filter.TaskPluginKey != "") {
			return true
		}
	}
	return false
}

func (channel *Channel) AddAbilities(tx *gorm.DB) error {
	models_ := strings.Split(channel.Models, ",")
	groups_ := strings.Split(channel.Group, ",")
	abilitySet := make(map[string]struct{})
	abilities := make([]Ability, 0, len(models_))
	for _, model := range models_ {
		for _, group := range groups_ {
			key := group + "|" + model
			if _, exists := abilitySet[key]; exists {
				continue
			}
			abilitySet[key] = struct{}{}
			ability := Ability{
				Group:     group,
				Model:     model,
				ChannelId: channel.Id,
				Enabled:   channel.Status == common.ChannelStatusEnabled,
				Priority:  channel.Priority,
				Weight:    uint(channel.GetWeight()),
				Tag:       channel.Tag,
			}
			abilities = append(abilities, ability)
		}
	}
	if len(abilities) == 0 {
		return nil
	}
	// choose DB or provided tx
	useDB := DB
	if tx != nil {
		useDB = tx
	}
	for _, chunk := range lo.Chunk(abilities, 50) {
		err := useDB.Clauses(clause.OnConflict{DoNothing: true}).Create(&chunk).Error
		if err != nil {
			return err
		}
	}
	return nil
}

func (channel *Channel) DeleteAbilities() error {
	return DB.Where("channel_id = ?", channel.Id).Delete(&Ability{}).Error
}

// UpdateAbilities updates abilities of this channel.
// Make sure the channel is completed before calling this function.
func (channel *Channel) UpdateAbilities(tx *gorm.DB) error {
	isNewTx := false
	// 如果没有传入事务，创建新的事务
	if tx == nil {
		tx = DB.Begin()
		if tx.Error != nil {
			return tx.Error
		}
		isNewTx = true
		defer func() {
			if r := recover(); r != nil {
				tx.Rollback()
			}
		}()
	}

	// First delete all abilities of this channel
	err := tx.Where("channel_id = ?", channel.Id).Delete(&Ability{}).Error
	if err != nil {
		if isNewTx {
			tx.Rollback()
		}
		return err
	}

	// Then add new abilities
	models_ := channel.GetModels()
	groups_ := strings.Split(channel.Group, ",")
	abilitySet := make(map[string]struct{})
	abilities := make([]Ability, 0, len(models_))
	for _, model := range models_ {
		for _, group := range groups_ {
			key := group + "|" + model
			if _, exists := abilitySet[key]; exists {
				continue
			}
			abilitySet[key] = struct{}{}
			ability := Ability{
				Group:     group,
				Model:     model,
				ChannelId: channel.Id,
				Enabled:   channel.Status == common.ChannelStatusEnabled,
				Priority:  channel.Priority,
				Weight:    uint(channel.GetWeight()),
				Tag:       channel.Tag,
			}
			abilities = append(abilities, ability)
		}
	}

	if len(abilities) > 0 {
		for _, chunk := range lo.Chunk(abilities, 50) {
			err = tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&chunk).Error
			if err != nil {
				if isNewTx {
					tx.Rollback()
				}
				return err
			}
		}
	}

	// 如果是新创建的事务，需要提交
	if isNewTx {
		return tx.Commit().Error
	}

	return nil
}

func UpdateAbilityStatus(channelId int, status bool) error {
	return updateAbilityStatus(DB, channelId, status)
}

func updateAbilityStatus(tx *gorm.DB, channelId int, status bool) error {
	return tx.Model(&Ability{}).Where("channel_id = ?", channelId).Select("enabled").Update("enabled", status).Error
}

func UpdateAbilityStatusByTag(tag string, status bool) error {
	return DB.Model(&Ability{}).Where("tag = ?", tag).Select("enabled").Update("enabled", status).Error
}

func UpdateAbilityByTag(tag string, newTag *string, priority *int64, weight *uint) error {
	ability := Ability{}
	if newTag != nil {
		ability.Tag = newTag
	}
	if priority != nil {
		ability.Priority = priority
	}
	if weight != nil {
		ability.Weight = *weight
	}
	return DB.Model(&Ability{}).Where("tag = ?", tag).Updates(ability).Error
}

var fixLock = sync.Mutex{}

func FixAbility() (int, int, error) {
	lock := fixLock.TryLock()
	if !lock {
		return 0, 0, common.NewMessage("A repair task is already running. Please try again later")
	}
	defer fixLock.Unlock()

	// truncate abilities table
	if common.UsingMainDatabase(common.DatabaseTypeSQLite) {
		err := DB.Exec("DELETE FROM abilities").Error
		if err != nil {
			common.SysLog(common.LogText("Delete abilities failed: %s", err.Error()))
			return 0, 0, err
		}
	} else {
		err := DB.Exec("TRUNCATE TABLE abilities").Error
		if err != nil {
			common.SysLog(common.LogText("Truncate abilities failed: %s", err.Error()))
			return 0, 0, err
		}
	}
	var channels []*Channel
	// Find all channels
	err := DB.Model(&Channel{}).Find(&channels).Error
	if err != nil {
		return 0, 0, err
	}
	if len(channels) == 0 {
		return 0, 0, nil
	}
	successCount := 0
	failCount := 0
	for _, chunk := range lo.Chunk(channels, 50) {
		ids := lo.Map(chunk, func(c *Channel, _ int) int { return c.Id })
		// Delete all abilities of this channel
		err = DB.Where("channel_id IN ?", ids).Delete(&Ability{}).Error
		if err != nil {
			common.SysLog(common.LogText("Delete abilities failed: %s", err.Error()))
			failCount += len(chunk)
			continue
		}
		// Then add new abilities
		for _, channel := range chunk {
			err = channel.AddAbilities(nil)
			if err != nil {
				common.SysLog(common.LogText("Add abilities for channel %d failed: %s", channel.Id, err.Error()))
				failCount++
			} else {
				successCount++
			}
		}
	}
	InitChannelCache()
	BumpSyncTopic(SyncTopicChannels)
	return successCount, failCount, nil
}
