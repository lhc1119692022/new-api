package model

import (
	"errors"
	"fmt"
	"maps"
	"slices"
	"sort"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"

	"gorm.io/gorm"
)

const (
	NameRuleExact = iota
	NameRulePrefix
	NameRuleContains
	NameRuleSuffix
)

const (
	ImageDeliveryModeAuto   = ""
	ImageDeliveryModeStream = "stream"
	ImageDeliveryModeSync   = "sync"
	ImageDeliveryModeAsync  = "async"
)

func NormalizeImageDeliveryMode(mode string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(mode)) {
	case ImageDeliveryModeAuto, "auto":
		return ImageDeliveryModeAuto, nil
	case ImageDeliveryModeStream:
		return ImageDeliveryModeStream, nil
	case ImageDeliveryModeSync:
		return ImageDeliveryModeSync, nil
	case ImageDeliveryModeAsync:
		return ImageDeliveryModeAsync, nil
	default:
		return "", errors.New("invalid image delivery mode")
	}
}

type ModelSquareState string

const (
	ModelSquareVisible     ModelSquareState = "visible"
	ModelSquareUnavailable ModelSquareState = "unavailable"
	ModelSquareHidden      ModelSquareState = "hidden"
	ModelSquarePartial     ModelSquareState = "partial"
)

type BoundChannel struct {
	Name string `json:"name"`
	Type int    `json:"type"`
}

type Model struct {
	Id                 int            `json:"id"`
	ModelName          string         `json:"model_name" gorm:"size:128;not null;uniqueIndex:uk_model_name_delete_at,priority:1"`
	Description        string         `json:"description,omitempty" gorm:"type:text"`
	Icon               string         `json:"icon,omitempty" gorm:"type:varchar(128)"`
	Tags               string         `json:"tags,omitempty" gorm:"type:varchar(255)"`
	VendorID           int            `json:"vendor_id,omitempty" gorm:"index"`
	Endpoints          string         `json:"endpoints,omitempty" gorm:"type:text"`
	ImageDeliveryMode  string         `json:"image_delivery_mode,omitempty" gorm:"type:varchar(32);default:''"`
	SupportedEndpoints []string       `json:"supported_endpoints,omitempty" gorm:"-"`
	Status             int            `json:"status" gorm:"default:1"`
	SyncOfficial       int            `json:"sync_official" gorm:"default:1"`
	CreatedTime        int64          `json:"created_time" gorm:"bigint"`
	UpdatedTime        int64          `json:"updated_time" gorm:"bigint"`
	DeletedAt          gorm.DeletedAt `json:"-" gorm:"index;uniqueIndex:uk_model_name_delete_at,priority:2"`

	BoundChannels []BoundChannel `json:"bound_channels,omitempty" gorm:"-"`
	EnableGroups  []string       `json:"enable_groups,omitempty" gorm:"-"`
	QuotaTypes    []int          `json:"quota_types,omitempty" gorm:"-"`
	NameRule      int            `json:"name_rule" gorm:"default:0"`

	MatchedModels []string `json:"matched_models,omitempty" gorm:"-"`
	MatchedCount  int      `json:"matched_count,omitempty" gorm:"-"`

	HasMetadata            bool             `json:"has_metadata" gorm:"-"`
	ConfiguredChannelCount int              `json:"configured_channel_count" gorm:"-"`
	SquareState            ModelSquareState `json:"square_state" gorm:"-"`
}

// MatchesName applies a metadata rule to a concrete channel model name.
func (mi *Model) MatchesName(name string) bool {
	switch mi.NameRule {
	case NameRulePrefix:
		return strings.HasPrefix(name, mi.ModelName)
	case NameRuleSuffix:
		return strings.HasSuffix(name, mi.ModelName)
	case NameRuleContains:
		return strings.Contains(name, mi.ModelName)
	default:
		return name == mi.ModelName
	}
}

// resolveModelMetadata preserves catalog precedence: exact, prefix, suffix,
// then contains. The first matching record within a rule type wins.
func resolveModelMetadata(records []Model, names []string) map[string]*Model {
	resolved := make(map[string]*Model)
	for i := range records {
		if records[i].NameRule == NameRuleExact {
			resolved[records[i].ModelName] = &records[i]
		}
	}
	for _, rule := range []int{NameRulePrefix, NameRuleSuffix, NameRuleContains} {
		for i := range records {
			metadata := &records[i]
			if metadata.NameRule != rule {
				continue
			}
			for _, name := range names {
				if _, exists := resolved[name]; !exists && metadata.MatchesName(name) {
					resolved[name] = metadata
				}
			}
		}
	}
	return resolved
}

// FillModelSquareStates applies the same metadata policy as the public catalog
// to live routes, then aggregates concrete models for metadata rule rows.
func FillModelSquareStates(rows []*Model, configured map[string][]int, connections []ModelConnection) error {
	var metadata []Model
	if err := DB.Find(&metadata).Error; err != nil {
		return err
	}
	nameSet := make(map[string]struct{}, len(configured))
	for name := range configured {
		nameSet[name] = struct{}{}
	}
	for _, row := range rows {
		if row != nil && row.NameRule == NameRuleExact {
			nameSet[row.ModelName] = struct{}{}
		}
	}
	names := make([]string, 0, len(nameSet))
	for name := range nameSet {
		names = append(names, name)
	}
	resolved := resolveModelMetadata(metadata, names)
	visibleGroups := VisibleModelSquareGroups()
	available := make(map[string]bool)
	for _, connection := range connections {
		if connection.Group == "all" {
			available[connection.Model] = true
			continue
		}
		if _, ok := visibleGroups[connection.Group]; ok {
			available[connection.Model] = true
		}
	}
	states := make(map[string]ModelSquareState, len(names))
	for _, name := range names {
		state := ModelSquareUnavailable
		if policy := resolved[name]; policy != nil && policy.Status != 1 {
			state = ModelSquareHidden
		} else if available[name] {
			state = ModelSquareVisible
		}
		states[name] = state
	}
	for _, row := range rows {
		if row == nil {
			continue
		}
		if row.NameRule == NameRuleExact {
			row.SquareState = states[row.ModelName]
			continue
		}
		total, visible, hidden := 0, 0, 0
		for name := range configured {
			if !row.MatchesName(name) {
				continue
			}
			total++
			switch states[name] {
			case ModelSquareVisible:
				visible++
			case ModelSquareHidden:
				hidden++
			}
		}
		row.SquareState = ModelSquareUnavailable
		switch {
		case total == 0:
			if row.Status != 1 {
				row.SquareState = ModelSquareHidden
			}
		case hidden == total:
			row.SquareState = ModelSquareHidden
		case visible == total:
			row.SquareState = ModelSquareVisible
		case visible > 0:
			row.SquareState = ModelSquarePartial
		}
	}
	return nil
}

func GetHiddenModelNames(names []string) (map[string]struct{}, error) {
	hidden := make(map[string]struct{})
	if DB == nil || len(names) == 0 || !DB.Migrator().HasTable(&Model{}) {
		return hidden, nil
	}
	var metadata []Model
	if err := DB.Select("id", "model_name", "name_rule", "status").Find(&metadata).Error; err != nil {
		return nil, err
	}
	resolved := resolveModelMetadata(metadata, names)
	for _, name := range names {
		if policy := resolved[name]; policy != nil && policy.Status != 1 {
			hidden[name] = struct{}{}
		}
	}
	return hidden, nil
}

// ConfiguredModelRoutes is an operator-only projection. Configured, active and
// disabled bindings are distinct; a configured group is not an enabled ability.
type ConfiguredModelRoutes struct {
	Names     []string
	Routes    []ChannelModelRoute
	read      func() *gorm.DB
	channels  []Channel
	abilities []Ability
}

// GetConfiguredModelChannels includes disabled channels and reads no channel keys.
// A detailed inventory uses two bulk reads within the caller's transaction.
func GetConfiguredModelChannels(details ...*ConfiguredModelRoutes) (map[string][]int, error) {
	var inventory *ConfiguredModelRoutes
	read := func() *gorm.DB { return DB }
	fields := []string{"id", "models"}
	if len(details) != 0 && details[0] != nil {
		inventory = details[0]
		if inventory.read != nil {
			read = inventory.read
		}
		fields = append(fields, "name", "type", "status", commonGroupCol, "model_mapping")
		if inventory.read != nil {
			fields = append(fields, "base_url", "setting", "settings", "test_model", "param_override")
		}
	}
	var channels []Channel
	if err := read().Select(fields).Order("id").Find(&channels).Error; err != nil {
		return nil, err
	}
	configured := make(map[string][]int)
	for i := range channels {
		for _, name := range normalizeLookupValues(channels[i].GetModels()) {
			configured[name] = append(configured[name], channels[i].Id)
		}
	}
	if inventory == nil {
		return configured, nil
	}
	inventory.channels, inventory.Routes = channels, nil
	query := read().Order("channel_id, model, " + commonGroupCol)
	if len(inventory.Names) > 0 {
		folded := make([]string, 0, len(inventory.Names))
		for _, name := range inventory.Names {
			folded = append(folded, strings.ToLower(name))
		}
		query = query.Where("LOWER(model) IN ?", folded)
	}
	if err := query.Find(&inventory.abilities).Error; err != nil {
		return nil, err
	}
	byChannel := map[int][]Ability{}
	for _, ability := range inventory.abilities {
		byChannel[ability.ChannelId] = append(byChannel[ability.ChannelId], ability)
	}
	for i := range channels {
		ch := &channels[i]
		for _, name := range normalizeLookupValues(ch.GetModels()) {
			if len(inventory.Names) > 0 && !slices.Contains(inventory.Names, name) {
				continue
			}
			route, err := ch.modelRoute(name, byChannel[ch.Id])
			if err != nil {
				return nil, err
			}
			inventory.Routes = append(inventory.Routes, route)
		}
	}
	return configured, nil
}

// GetConfiguredModelNames returns concrete model names configured in model
// metadata (exact rules) or on any channel, deduplicated and sorted.
func GetConfiguredModelNames() ([]string, error) {
	if DB == nil {
		return []string{}, nil
	}
	var exactNames []string
	if err := DB.Model(&Model{}).Where("name_rule = ?", NameRuleExact).Pluck("model_name", &exactNames).Error; err != nil {
		return nil, err
	}
	configuredChannels, err := GetConfiguredModelChannels()
	if err != nil {
		return nil, err
	}
	nameSet := make(map[string]struct{}, len(exactNames)+len(configuredChannels))
	for _, name := range normalizeLookupValues(exactNames) {
		nameSet[name] = struct{}{}
	}
	for name := range configuredChannels {
		nameSet[name] = struct{}{}
	}
	names := make([]string, 0, len(nameSet))
	for name := range nameSet {
		names = append(names, name)
	}
	sort.Strings(names)
	return names, nil
}

// SearchModelsWithChannels augments metadata with concrete configured names.
// Synthetic rows never persist and never affect the public pricing catalog.
func SearchModelsWithChannels(keyword, vendor, status, syncOfficial string, offset, limit int) ([]*Model, int64, error) {
	records, _, err := SearchModels(keyword, vendor, status, syncOfficial, 0, -1)
	if err != nil {
		return nil, 0, err
	}
	_, filterStatus := parseModelStatusFilter(status)
	_, filterSync := parseModelSyncFilter(syncOfficial)
	if !filterStatus && !filterSync && (vendor == "" || vendor == "0") {
		configured, err := GetConfiguredModelChannels()
		if err != nil {
			return nil, 0, err
		}
		var exactNames []string
		if err := DB.Model(&Model{}).Where("name_rule = ?", NameRuleExact).Pluck("model_name", &exactNames).Error; err != nil {
			return nil, 0, err
		}
		for _, name := range exactNames {
			delete(configured, name)
		}
		names := make([]string, 0, len(configured))
		for name := range configured {
			if keyword == "" || strings.Contains(strings.ToLower(name), strings.ToLower(keyword)) {
				names = append(names, name)
			}
		}
		sort.Strings(names)
		for _, name := range names {
			records = append(records, &Model{ModelName: name, NameRule: NameRuleExact})
		}
	}
	total := len(records)
	if offset < 0 {
		offset = 0
	}
	if offset >= total {
		return []*Model{}, int64(total), nil
	}
	end := total
	if limit >= 0 && limit < total-offset {
		end = offset + limit
	}
	return records[offset:end], int64(total), nil
}

func (mi *Model) Insert() error {
	return metadataTransaction(func(tx *gorm.DB) error {
		if err := validateModelVendor(tx, mi.VendorID); err != nil {
			return err
		}
		normalizedMode, err := NormalizeImageDeliveryMode(mi.ImageDeliveryMode)
		if err != nil {
			return err
		}
		mi.ImageDeliveryMode = normalizedMode
		now := common.GetTimestamp()
		mi.CreatedTime, mi.UpdatedTime = now, now
		status, syncOfficial := mi.Status, mi.SyncOfficial
		if err := tx.Create(mi).Error; err != nil {
			return err
		}
		mi.Status, mi.SyncOfficial = status, syncOfficial
		return tx.Model(&Model{}).Where("id = ?", mi.Id).Updates(map[string]any{"status": status, "sync_official": syncOfficial}).Error
	})
}

func IsModelNameDuplicated(id int, name string) (bool, error) {
	if name == "" {
		return false, nil
	}
	var cnt int64
	err := DB.Model(&Model{}).Where("model_name = ? AND id <> ?", name, id).Count(&cnt).Error
	return cnt > 0, err
}

func (mi *Model) Update() error {
	return metadataTransaction(func(tx *gorm.DB) error {
		if err := validateModelVendor(tx, mi.VendorID); err != nil {
			return err
		}
		normalizedMode, err := NormalizeImageDeliveryMode(mi.ImageDeliveryMode)
		if err != nil {
			return err
		}
		mi.ImageDeliveryMode = normalizedMode
		mi.UpdatedTime = common.GetTimestamp()
		return tx.Model(&Model{}).Where("id = ?", mi.Id).
			Select("model_name", "description", "icon", "tags", "vendor_id", "endpoints", "image_delivery_mode", "status", "sync_official", "name_rule", "updated_time").Updates(mi).Error
	})
}

func (mi *Model) Delete() error {
	_, err := DeleteModelMetadata([]int{mi.Id}, false, false)
	return err
}

type ModelDeleteResult struct {
	DeletedCount    int `json:"deleted_count"`
	UpdatedChannels int `json:"updated_channels"`
}

// DeleteModelMetadata optionally removes exact model names from every channel.
// Channel removal requires exact-match metadata records. Pricing removal
// clears the selected names without expanding metadata matching rules.
func DeleteModelMetadata(ids []int, removeFromChannels, removePricing bool) (ModelDeleteResult, error) {
	return DeleteModels(ids, nil, removeFromChannels, removePricing)
}

// DeleteModels deletes selected metadata records and removes channel-only model
// names (rows without exact-match metadata) from every channel in one atomic
// transaction. removeFromChannels applies to metadata records; channelModels
// are always removed from channels. Pricing removal clears all selected names
// without expanding metadata matching rules.
func DeleteModels(ids []int, channelModels []string, removeFromChannels, removePricing bool) (ModelDeleteResult, error) {
	result := ModelDeleteResult{}
	totalRequested := len(ids) + len(channelModels)
	if totalRequested == 0 || totalRequested > 1000 {
		return result, errors.New("select between 1 and 1000 models")
	}
	selectedIDs := make(map[int]struct{}, len(ids))
	for _, id := range ids {
		if id <= 0 {
			return result, errors.New("invalid model ID")
		}
		selectedIDs[id] = struct{}{}
	}
	modelIDs := make([]int, 0, len(selectedIDs))
	for id := range selectedIDs {
		modelIDs = append(modelIDs, id)
	}
	sort.Ints(modelIDs)

	channelModelSet := make(map[string]struct{}, len(channelModels))
	for _, rawName := range channelModels {
		name := strings.TrimSpace(rawName)
		if name == "" {
			return result, errors.New("invalid model name")
		}
		channelModelSet[name] = struct{}{}
	}
	channelModelNames := make([]string, 0, len(channelModelSet))
	for name := range channelModelSet {
		channelModelNames = append(channelModelNames, name)
	}
	sort.Strings(channelModelNames)

	pricingNames := make(map[string]struct{}, len(modelIDs)+len(channelModelNames))
	deleteRecords := func(tx *gorm.DB) error {
		clear(pricingNames)
		result = ModelDeleteResult{}
		channelRemovalNames := make(map[string]struct{}, len(modelIDs)+len(channelModelNames))
		var records []Model
		if len(modelIDs) > 0 {
			if err := lockForUpdate(tx).Where("id IN ?", modelIDs).Order("id").Find(&records).Error; err != nil {
				return err
			}
			if len(records) != len(modelIDs) {
				return errors.New("selected models changed; reload before deleting")
			}
			for _, record := range records {
				if removeFromChannels && record.NameRule != NameRuleExact {
					return errors.New("only exact-match models can be removed from channels")
				}
				pricingNames[record.ModelName] = struct{}{}
				if removeFromChannels {
					channelRemovalNames[record.ModelName] = struct{}{}
				}
			}
		}
		if len(channelModelNames) > 0 {
			var existing []Model
			if err := lockForUpdate(tx).Select("id").Where("name_rule = ? AND model_name IN ?", NameRuleExact, channelModelNames).Limit(1).Find(&existing).Error; err != nil {
				return err
			}
			if len(existing) > 0 {
				return errors.New("selected models changed; reload before deleting")
			}
			for _, name := range channelModelNames {
				pricingNames[name] = struct{}{}
				channelRemovalNames[name] = struct{}{}
			}
		}
		if len(channelRemovalNames) > 0 {
			var channels []Channel
			// Read only routing fields. Lock channels in a consistent order, then
			// update models and abilities in the same transaction as metadata.
			if err := lockForUpdate(tx).Select("id", "models", "status", "group", "priority", "weight", "tag").Order("id").Find(&channels).Error; err != nil {
				return err
			}
			matchedChannelModels := make(map[string]struct{}, len(channelModelNames))
			updatedChannels := make([]Channel, 0)
			for _, channel := range channels {
				models := channel.GetModels()
				remaining := make([]string, 0, len(models))
				for _, name := range models {
					trimmed := strings.TrimSpace(name)
					if _, remove := channelRemovalNames[trimmed]; remove {
						if _, isChannelModel := channelModelSet[trimmed]; isChannelModel {
							matchedChannelModels[trimmed] = struct{}{}
						}
						continue
					}
					remaining = append(remaining, name)
				}
				if len(remaining) == len(models) {
					continue
				}
				channel.Models = strings.Join(remaining, ",")
				updatedChannels = append(updatedChannels, channel)
			}
			if len(matchedChannelModels) != len(channelModelNames) {
				return errors.New("selected models changed; reload before deleting")
			}
			for index := range updatedChannels {
				channel := &updatedChannels[index]
				if err := tx.Model(&Channel{}).Where("id = ?", channel.Id).Update("models", channel.Models).Error; err != nil {
					return err
				}
				if err := channel.UpdateAbilities(tx); err != nil {
					return err
				}
				result.UpdatedChannels++
			}
		}
		if len(modelIDs) > 0 {
			if err := tx.Where("id IN ?", modelIDs).Delete(&Model{}).Error; err != nil {
				return err
			}
		}
		result.DeletedCount = len(records) + len(channelModelNames)
		return nil
	}
	var err error
	if removePricing {
		// Use the pricing mutation path so both option persistence and runtime
		// publication stay serialized with ordinary pricing saves. All database
		// writes share one transaction; runtime prices publish only after commit.
		metadataMutationMu.Lock()
		defer metadataMutationMu.Unlock()
		err = mutateModelPricingOptions(func(tx *gorm.DB, values map[string]map[string]any) error {
			if err := lockMetadataMutation(tx); err != nil {
				return err
			}
			if err := deleteRecords(tx); err != nil {
				return err
			}
			for _, entries := range values {
				for name := range pricingNames {
					delete(entries, name)
				}
			}
			return nil
		})
	} else {
		err = metadataTransaction(deleteRecords)
	}
	if err != nil {
		return ModelDeleteResult{}, err
	}
	if removePricing {
		// The other path bumps in metadataTransaction.
		BumpSyncTopic(SyncTopicModels)
	}
	if result.UpdatedChannels > 0 {
		InitChannelCache()
		BumpSyncTopic(SyncTopicChannels)
	}
	RefreshPricing()
	return result, nil
}

func GetVendorModelCounts() (map[int64]int64, error) {
	var stats []struct {
		VendorID int64
		Count    int64
	}
	if err := DB.Model(&Model{}).
		Select("vendor_id as vendor_id, count(*) as count").
		Group("vendor_id").
		Scan(&stats).Error; err != nil {
		return nil, err
	}
	m := make(map[int64]int64, len(stats))
	for _, s := range stats {
		m[s.VendorID] = s.Count
	}
	return m, nil
}

func GetAllModels(offset int, limit int) ([]*Model, error) {
	models, _, err := SearchModels("", "", "", "", offset, limit)
	return models, err
}

// ModelConnection describes an enabled route independently of catalog visibility or price.
type ModelConnection struct {
	AbilityWithChannel
	ChannelName string `json:"channel_name"`
}

func GetModelConnections() ([]ModelConnection, error) {
	var connections []ModelConnection
	err := DB.Table("abilities").
		Select("abilities.*, channels.type as channel_type, channels.name as channel_name").
		Joins("JOIN channels ON abilities.channel_id = channels.id").
		Where("abilities.enabled = ? AND channels.status = ?", true, common.ChannelStatusEnabled).
		Order("abilities.model, abilities.channel_id").
		Scan(&connections).Error
	return connections, err
}

func normalizeLookupValues(values []string) []string {
	seen := make(map[string]struct{}, len(values))
	normalized := make([]string, 0, len(values))
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		if _, ok := seen[value]; ok {
			continue
		}
		seen[value] = struct{}{}
		normalized = append(normalized, value)
	}
	return normalized
}

func GetPreferredModelOwnerChannelTypes(modelNames []string, groups []string) (map[string]int, error) {
	result := make(map[string]int)
	modelNames = normalizeLookupValues(modelNames)
	if len(modelNames) == 0 {
		return result, nil
	}

	type row struct {
		Model       string
		ChannelType int
	}
	var rows []row

	query := DB.Table("abilities").
		Select("abilities.model as model, channels.type as channel_type").
		Joins("JOIN channels ON abilities.channel_id = channels.id").
		Where("abilities.model IN ? AND abilities.enabled = ? AND channels.status = ?", modelNames, true, common.ChannelStatusEnabled).
		Order("COALESCE(abilities.priority, 0) DESC").
		Order("abilities.weight DESC").
		Order("abilities.channel_id ASC")

	groups = normalizeLookupValues(groups)
	if len(groups) > 0 {
		query = query.Where("abilities."+commonGroupCol+" IN ?", groups)
	}

	if err := query.Scan(&rows).Error; err != nil {
		return nil, err
	}

	for _, r := range rows {
		if _, ok := result[r.Model]; ok {
			continue
		}
		result[r.Model] = r.ChannelType
	}
	return result, nil
}

func SearchModels(keyword string, vendor string, status string, syncOfficial string, offset int, limit int) ([]*Model, int64, error) {
	var models []*Model
	db := DB.Model(&Model{})
	if keyword != "" {
		like := "%" + keyword + "%"
		db = db.Where("model_name LIKE ? OR description LIKE ? OR tags LIKE ?", like, like, like)
	}
	if vendor != "" {
		if vid, err := strconv.Atoi(vendor); err == nil {
			db = db.Where("models.vendor_id = ?", vid)
		} else {
			db = db.Joins("JOIN vendors ON vendors.id = models.vendor_id").Where("vendors.name LIKE ?", "%"+vendor+"%")
		}
	}
	if statusValue, ok := parseModelStatusFilter(status); ok {
		db = db.Where("models.status = ?", statusValue)
	}
	if syncValue, ok := parseModelSyncFilter(syncOfficial); ok {
		db = db.Where("models.sync_official = ?", syncValue)
	}
	var total int64
	if err := db.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	if err := db.Order("models.id DESC").Offset(offset).Limit(limit).Find(&models).Error; err != nil {
		return nil, 0, err
	}
	return models, total, nil
}

// parseModelStatusFilter maps UI/API status values to the models.status column.
// Returns ok=false when no status filter should be applied.
func parseModelStatusFilter(status string) (value int, ok bool) {
	switch strings.ToLower(strings.TrimSpace(status)) {
	case "", "all":
		return 0, false
	case "enabled", "1":
		return 1, true
	case "disabled", "0":
		return 0, true
	default:
		n, err := strconv.Atoi(status)
		if err != nil {
			return 0, false
		}
		return n, true
	}
}

// parseModelSyncFilter maps UI/API sync values to the models.sync_official column.
// Returns ok=false when no sync filter should be applied.
func parseModelSyncFilter(syncOfficial string) (value int, ok bool) {
	switch strings.ToLower(strings.TrimSpace(syncOfficial)) {
	case "", "all":
		return 0, false
	case "yes", "1":
		return 1, true
	case "no", "0":
		return 0, true
	default:
		n, err := strconv.Atoi(syncOfficial)
		if err != nil {
			return 0, false
		}
		return n, true
	}
}

type ModelBatchUpdateRequest struct {
	ModelIDs             []int    `json:"model_ids"`
	ChannelModels        []string `json:"channel_models"`
	VendorID             *int     `json:"vendor_id"`
	Status               *int     `json:"status"`
	SyncOfficial         *int     `json:"sync_official"`
	TagsMode             string   `json:"tags_mode"`
	Tags                 string   `json:"tags"`
	CapabilityLabelsMode string   `json:"capability_labels_mode"`
	CapabilityLabels     []string `json:"capability_labels"`
	EndpointsMode        string   `json:"endpoints_mode"`
	Endpoints            string   `json:"endpoints"`
	EndpointKeys         []string `json:"endpoint_keys"`
	ImageDeliveryMode    *string  `json:"image_delivery_mode"`
}

var batchEndpointFallbackDefaults = map[string]common.EndpointInfo{
	"openai-completions":   {Path: "/v1/completions", Method: "POST"},
	"image-edits":          {Path: "/v1/images/edits", Method: "POST"},
	"openai-video":         {Path: "/v1/videos", Method: "POST"},
	"audio-speech":         {Path: "/v1/audio/speech", Method: "POST"},
	"audio-transcriptions": {Path: "/v1/audio/transcriptions", Method: "POST"},
	"audio-translations":   {Path: "/v1/audio/translations", Method: "POST"},
	"moderations":          {Path: "/v1/moderations", Method: "POST"},
	"openai-realtime":      {Path: "/v1/realtime", Method: "GET"},
}

func batchEndpointDefaultInfo(key string) (common.EndpointInfo, bool) {
	if info, ok := common.GetDefaultEndpointInfo(constant.EndpointType(key)); ok {
		return info, true
	}
	info, ok := batchEndpointFallbackDefaults[key]
	return info, ok
}

func normalizeBatchEndpointKeys(keys []string) []string {
	seen := make(map[string]struct{}, len(keys))
	result := make([]string, 0, len(keys))
	for _, raw := range keys {
		key := strings.TrimSpace(raw)
		if key == "" {
			continue
		}
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		result = append(result, key)
	}
	return result
}

func parseNormalizedEndpoints(raw string) (map[string]any, []string, bool, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil, nil, false, nil
	}
	if err := ValidateModelEndpoints(trimmed); err != nil {
		return nil, nil, false, err
	}
	var decoded any
	if err := common.UnmarshalJsonStr(trimmed, &decoded); err != nil {
		return nil, nil, false, fmt.Errorf("invalid endpoints: %w", err)
	}
	switch typed := decoded.(type) {
	case map[string]any:
		normalized := make(map[string]any, len(typed))
		for key, value := range typed {
			trimmedKey := strings.TrimSpace(key)
			if trimmedKey == "" {
				return nil, nil, false, errors.New("endpoint type is required")
			}
			normalized[trimmedKey] = value
		}
		return normalized, nil, false, nil
	case []any:
		items := make([]string, 0, len(typed))
		for _, item := range typed {
			text, _ := item.(string)
			trimmedItem := strings.TrimSpace(text)
			if trimmedItem == "" || slices.Contains(items, trimmedItem) {
				continue
			}
			items = append(items, trimmedItem)
		}
		return nil, items, true, nil
	default:
		return nil, nil, false, errors.New("endpoints must be a JSON object or array")
	}
}

func validateBatchModelEndpointsRequest(mode, endpointsRaw string, endpointKeys []string) error {
	switch mode {
	case "", "clear":
		return nil
	case "replace", "append":
		endpointMap, endpointList, isArray, err := parseNormalizedEndpoints(endpointsRaw)
		if err != nil {
			return err
		}
		if (isArray && len(endpointList) == 0) || (!isArray && len(endpointMap) == 0) {
			return errors.New("endpoints configuration cannot be empty")
		}
		return nil
	case "remove":
		if len(normalizeBatchEndpointKeys(endpointKeys)) == 0 {
			return errors.New("select at least one endpoint to remove")
		}
		return nil
	default:
		return errors.New("invalid endpoints update mode")
	}
}

func applyBatchModelEndpointsUpdate(
	existing string,
	mode string,
	incomingRaw string,
	removeKeys []string,
) (string, error) {
	switch mode {
	case "":
		return existing, nil
	case "clear":
		return "", nil
	case "replace":
		incomingMap, incomingList, incomingIsArray, err := parseNormalizedEndpoints(incomingRaw)
		if err != nil {
			return "", err
		}
		if incomingIsArray {
			if len(incomingList) == 0 {
				return "", errors.New("endpoints configuration cannot be empty")
			}
			encoded, err := common.Marshal(incomingList)
			if err != nil {
				return "", err
			}
			return string(encoded), nil
		}
		if len(incomingMap) == 0 {
			return "", errors.New("endpoints configuration cannot be empty")
		}
		encoded, err := common.Marshal(incomingMap)
		if err != nil {
			return "", err
		}
		return string(encoded), nil
	case "append":
		incomingMap, incomingList, incomingIsArray, err := parseNormalizedEndpoints(incomingRaw)
		if err != nil {
			return "", err
		}
		if (incomingIsArray && len(incomingList) == 0) || (!incomingIsArray && len(incomingMap) == 0) {
			return "", errors.New("endpoints configuration cannot be empty")
		}
		if strings.TrimSpace(existing) == "" {
			if incomingIsArray {
				encoded, err := common.Marshal(incomingList)
				if err != nil {
					return "", err
				}
				return string(encoded), nil
			}
			encoded, err := common.Marshal(incomingMap)
			if err != nil {
				return "", err
			}
			return string(encoded), nil
		}
		existingMap, existingList, existingIsArray, err := parseNormalizedEndpoints(existing)
		if err != nil {
			return "", err
		}
		if existingIsArray && incomingIsArray {
			mergedList := slices.Clone(existingList)
			for _, item := range incomingList {
				if !slices.Contains(mergedList, item) {
					mergedList = append(mergedList, item)
				}
			}
			encoded, err := common.Marshal(mergedList)
			if err != nil {
				return "", err
			}
			return string(encoded), nil
		}
		if incomingIsArray {
			incomingMap = make(map[string]any, len(incomingList))
			for _, key := range incomingList {
				info, ok := batchEndpointDefaultInfo(key)
				if !ok {
					return "", fmt.Errorf("endpoint %q requires a path when merging with object endpoints", key)
				}
				incomingMap[key] = map[string]any{
					"path":   info.Path,
					"method": info.Method,
				}
			}
		}
		mergedMap := make(map[string]any, len(existingMap)+len(existingList)+len(incomingMap))
		if existingIsArray {
			for _, key := range existingList {
				if _, overridden := incomingMap[key]; overridden {
					continue
				}
				info, ok := batchEndpointDefaultInfo(key)
				if !ok {
					return "", fmt.Errorf("cannot merge endpoints into array-form endpoint %q without a default path", key)
				}
				mergedMap[key] = map[string]any{
					"path":   info.Path,
					"method": info.Method,
				}
			}
		} else {
			maps.Copy(mergedMap, existingMap)
		}
		maps.Copy(mergedMap, incomingMap)
		encoded, err := common.Marshal(mergedMap)
		if err != nil {
			return "", err
		}
		return string(encoded), nil
	case "remove":
		keys := normalizeBatchEndpointKeys(removeKeys)
		if len(keys) == 0 {
			return "", errors.New("select at least one endpoint to remove")
		}
		if strings.TrimSpace(existing) == "" {
			return "", nil
		}
		existingMap, existingList, existingIsArray, err := parseNormalizedEndpoints(existing)
		if err != nil {
			return "", err
		}
		removeSet := make(map[string]struct{}, len(keys))
		for _, key := range keys {
			removeSet[key] = struct{}{}
		}
		if existingIsArray {
			remaining := make([]string, 0, len(existingList))
			for _, item := range existingList {
				if _, remove := removeSet[item]; !remove {
					remaining = append(remaining, item)
				}
			}
			if len(remaining) == 0 {
				return "", nil
			}
			encoded, err := common.Marshal(remaining)
			if err != nil {
				return "", err
			}
			return string(encoded), nil
		}
		remaining := make(map[string]any, len(existingMap))
		for key, value := range existingMap {
			if _, remove := removeSet[key]; !remove {
				remaining[key] = value
			}
		}
		if len(remaining) == 0 {
			return "", nil
		}
		encoded, err := common.Marshal(remaining)
		if err != nil {
			return "", err
		}
		return string(encoded), nil
	default:
		return "", errors.New("invalid endpoints update mode")
	}
}

type ModelBatchUpdateResult struct {
	UpdatedCount int `json:"updated_count"`
	CreatedCount int `json:"created_count"`
}

func applyBatchModelTagUpdate(
	existingTags string,
	tagsMode string,
	newTags string,
	capMode string,
	capLabels []string,
) (string, error) {
	ordinary, declarations := SplitCatalogTaskTags(existingTags)
	capDeclarations, vcapDeclaration := SplitModelDeclarations(declarations)

	switch tagsMode {
	case "":
	case "replace":
		nextOrdinary, _ := SplitCatalogTaskTags(newTags)
		ordinary = nextOrdinary
	case "append":
		nextOrdinary, _ := SplitCatalogTaskTags(newTags)
		if nextOrdinary != "" {
			if ordinary == "" {
				ordinary = nextOrdinary
			} else {
				ordinary, _ = SplitCatalogTaskTags(ordinary + "," + nextOrdinary)
			}
		}
	case "clear":
		ordinary = ""
	default:
		return "", errors.New("invalid tags update mode")
	}

	switch capMode {
	case "":
	case "auto":
		capDeclarations = ""
	case "set":
		ordered := []string{"text", "image", "video", "audio", "transcription", "other"}
		allowed := map[string]bool{
			"text":          true,
			"image":         true,
			"video":         true,
			"audio":         true,
			"transcription": true,
			"other":         true,
		}
		selected := make(map[string]bool, len(capLabels))
		for _, raw := range capLabels {
			code := strings.TrimSpace(raw)
			if code == "" {
				continue
			}
			if !allowed[code] {
				return "", errors.New("invalid capability label")
			}
			selected[code] = true
		}
		codes := make([]string, 0, len(selected))
		for _, code := range ordered {
			if selected[code] {
				codes = append(codes, code)
			}
		}
		if len(codes) == 0 {
			capDeclarations = "@mr:catalog:v1=none"
		} else {
			capDeclarations = "@mr:catalog:v1=" + strings.Join(codes, "+")
		}
	default:
		return "", errors.New("invalid capability labels mode")
	}

	parts := make([]string, 0, 3)
	if ordinary != "" {
		parts = append(parts, ordinary)
	}
	if capDeclarations != "" {
		parts = append(parts, capDeclarations)
	}
	if vcapDeclaration != "" {
		parts = append(parts, vcapDeclaration)
	}
	if len(parts) == 0 {
		return "", nil
	}
	return NormalizeModelTags(strings.Join(parts, ",")), nil
}

func BatchUpdateModels(req ModelBatchUpdateRequest) (ModelBatchUpdateResult, error) {
	idSeen := make(map[int]struct{}, len(req.ModelIDs))
	modelIDs := make([]int, 0, len(req.ModelIDs))
	for _, id := range req.ModelIDs {
		if id <= 0 {
			continue
		}
		if _, ok := idSeen[id]; ok {
			continue
		}
		idSeen[id] = struct{}{}
		modelIDs = append(modelIDs, id)
	}
	channelModels := normalizeLookupValues(req.ChannelModels)
	if len(modelIDs) == 0 && len(channelModels) == 0 {
		return ModelBatchUpdateResult{}, errors.New("no models selected")
	}
	if req.Status != nil && *req.Status != 0 && *req.Status != 1 {
		return ModelBatchUpdateResult{}, errors.New("invalid catalog visibility")
	}
	if req.SyncOfficial != nil && *req.SyncOfficial != 0 && *req.SyncOfficial != 1 {
		return ModelBatchUpdateResult{}, errors.New("invalid sync policy")
	}
	if req.TagsMode != "" && req.TagsMode != "replace" && req.TagsMode != "append" && req.TagsMode != "clear" {
		return ModelBatchUpdateResult{}, errors.New("invalid tags update mode")
	}
	if req.CapabilityLabelsMode != "" && req.CapabilityLabelsMode != "set" && req.CapabilityLabelsMode != "auto" {
		return ModelBatchUpdateResult{}, errors.New("invalid capability labels mode")
	}
	if err := validateBatchModelEndpointsRequest(req.EndpointsMode, req.Endpoints, req.EndpointKeys); err != nil {
		return ModelBatchUpdateResult{}, err
	}
	var normalizedImageDeliveryMode string
	if req.ImageDeliveryMode != nil {
		var err error
		normalizedImageDeliveryMode, err = NormalizeImageDeliveryMode(*req.ImageDeliveryMode)
		if err != nil {
			return ModelBatchUpdateResult{}, err
		}
	}

	var result ModelBatchUpdateResult
	err := metadataTransaction(func(tx *gorm.DB) error {
		if req.VendorID != nil {
			if err := validateModelVendor(tx, *req.VendorID); err != nil {
				return err
			}
		}
		now := common.GetTimestamp()
		applyFields := func(record *Model) error {
			if req.VendorID != nil {
				record.VendorID = *req.VendorID
			}
			if req.Status != nil {
				record.Status = *req.Status
			}
			if req.SyncOfficial != nil {
				record.SyncOfficial = *req.SyncOfficial
			}
			if req.TagsMode != "" || req.CapabilityLabelsMode != "" {
				updatedTags, err := applyBatchModelTagUpdate(
					record.Tags,
					req.TagsMode,
					req.Tags,
					req.CapabilityLabelsMode,
					req.CapabilityLabels,
				)
				if err != nil {
					return err
				}
				record.Tags = updatedTags
			}
			if req.EndpointsMode != "" {
				updatedEndpoints, err := applyBatchModelEndpointsUpdate(
					record.Endpoints,
					req.EndpointsMode,
					req.Endpoints,
					req.EndpointKeys,
				)
				if err != nil {
					return err
				}
				record.Endpoints = updatedEndpoints
			}
			if req.ImageDeliveryMode != nil {
				record.ImageDeliveryMode = normalizedImageDeliveryMode
			}
			if err := ValidateMetadataValues(MetadataValues{
				Tags:              record.Tags,
				Endpoints:         record.Endpoints,
				ImageDeliveryMode: record.ImageDeliveryMode,
				Status:            record.Status,
				NameRule:          record.NameRule,
			}); err != nil {
				return err
			}
			record.UpdatedTime = now
			return nil
		}

		updatedIDs := make(map[int]struct{}, len(modelIDs))
		if len(modelIDs) > 0 {
			var existing []Model
			if err := tx.Where("id IN ?", modelIDs).Find(&existing).Error; err != nil {
				return err
			}
			for i := range existing {
				record := &existing[i]
				if err := applyFields(record); err != nil {
					return err
				}
				updates := map[string]any{
					"vendor_id":     record.VendorID,
					"status":        record.Status,
					"sync_official": record.SyncOfficial,
					"tags":          record.Tags,
					"updated_time":  record.UpdatedTime,
				}
				if req.EndpointsMode != "" {
					updates["endpoints"] = record.Endpoints
				}
				if req.ImageDeliveryMode != nil {
					updates["image_delivery_mode"] = record.ImageDeliveryMode
				}
				if err := tx.Model(&Model{}).Where("id = ?", record.Id).Updates(updates).Error; err != nil {
					return err
				}
				updatedIDs[record.Id] = struct{}{}
				result.UpdatedCount++
			}
		}

		if len(channelModels) > 0 {
			var byName []Model
			if err := tx.Where("model_name IN ?", channelModels).Find(&byName).Error; err != nil {
				return err
			}
			existingByName := make(map[string]*Model, len(byName))
			for i := range byName {
				existingByName[byName[i].ModelName] = &byName[i]
			}
			for _, name := range channelModels {
				if record, exists := existingByName[name]; exists {
					if _, already := updatedIDs[record.Id]; already {
						continue
					}
					if err := applyFields(record); err != nil {
						return err
					}
					updates := map[string]any{
						"vendor_id":     record.VendorID,
						"status":        record.Status,
						"sync_official": record.SyncOfficial,
						"tags":          record.Tags,
						"updated_time":  record.UpdatedTime,
					}
					if req.EndpointsMode != "" {
						updates["endpoints"] = record.Endpoints
					}
					if req.ImageDeliveryMode != nil {
						updates["image_delivery_mode"] = record.ImageDeliveryMode
					}
					if err := tx.Model(&Model{}).Where("id = ?", record.Id).Updates(updates).Error; err != nil {
						return err
					}
					updatedIDs[record.Id] = struct{}{}
					result.UpdatedCount++
					continue
				}
				record := &Model{
					ModelName:    name,
					NameRule:     NameRuleExact,
					Status:       1,
					SyncOfficial: 1,
					CreatedTime:  now,
					UpdatedTime:  now,
				}
				if err := applyFields(record); err != nil {
					return err
				}
				status, syncOfficial := record.Status, record.SyncOfficial
				if err := tx.Create(record).Error; err != nil {
					return err
				}
				record.Status, record.SyncOfficial = status, syncOfficial
				if err := tx.Model(&Model{}).Where("id = ?", record.Id).Updates(map[string]any{
					"status":        status,
					"sync_official": syncOfficial,
				}).Error; err != nil {
					return err
				}
				result.CreatedCount++
			}
		}

		return nil
	})
	if err != nil {
		return ModelBatchUpdateResult{}, err
	}
	RefreshPricing()
	return result, nil
}
