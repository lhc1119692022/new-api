package model

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"maps"
	"os"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"gorm.io/gorm"
)

// Only the audited single-output policy can be retired automatically. This
// same predicate must select the prospective binding and the actual write.
func auditedTransferOverride(ch *Channel) bool {
	if ch.ParamOverride == nil || ch.Type != constant.ChannelTypeAdvancedCustom {
		return false
	}
	digest := sha256.Sum256([]byte(*ch.ParamOverride))
	return fmt.Sprintf("%x", digest[:16]) == "1ef2e14a699a301c78f999f5b8f90851"
}

// ContractSplitPlan is operator-only. No credentials, plugin sources, prompts,
// user IDs or token values are included, even on a failed preflight.
type ContractSplitPlan struct {
	Version            string                        `json:"version"`
	Moves              []ModelContractConflict       `json:"moves"`
	GroupOffers        []ModelContractConflict       `json:"group_offers,omitempty"`
	Routes             []ChannelModelRoute           `json:"routes"`
	ReviewPresets      []string                      `json:"review_presets,omitempty"`
	ReviewAllowLists   int                           `json:"review_allow_lists"`
	UpdatedOptions     []string                      `json:"updated_options,omitempty"`
	ImagePrices        map[string]map[string]float64 `json:"image_prices,omitempty"`
	ReplacedImageRules []int                         `json:"replaced_image_rules,omitempty"`
	ReviewRoutes       []ModelContractConflict       `json:"review_routes,omitempty"`
	Applied            bool                          `json:"applied"`
}

type contractSplitProduct struct {
	source, target  string
	offer           string // Internal supply key; target can remain the original public ID.
	channels        map[int]bool
	groups, plugins map[string]bool
	metadata        Model
	doc             console_setting.DocsModelOverride
	before          []contractRoute
	after           []contractRoute
}

// RunContractSplit is for a dedicated maintenance process only. Do not call
// InitDB: startup migrations, setup checks and self-healing reads are writes.
// A blank version is a preview; an apply must match the locked preview exactly.
func RunContractSplit(registry *jsplugin.Registry, expected string) (*ContractSplitPlan, error) {
	db, err := OpenMaintenanceDatabase(expected != "")
	if err != nil {
		return nil, err
	}
	conn, err := db.DB()
	if err != nil {
		return nil, err
	}
	defer conn.Close()
	return splitContractProducts(db, registry, expected)
}

// OpenMaintenanceDatabase opens the explicitly configured database without startup writes.
// Only for a separate operator process. The caller must close the connection pool.
func OpenMaintenanceDatabase(write bool) (*gorm.DB, error) {
	dsn := os.Getenv("SQL_DSN")
	if dsn == "" {
		return nil, errors.New("set SQL_DSN explicitly; for SQLite use local and SQLITE_PATH")
	}
	if strings.HasPrefix(dsn, "local") {
		path := os.Getenv("SQLITE_PATH")
		info, err := os.Stat(path)
		if err != nil || !info.Mode().IsRegular() || strings.ContainsAny(path, "?#") {
			return nil, errors.New("SQLITE_PATH must name an existing database file")
		}
		mode := "ro"
		if write {
			mode = "rw"
		}
		common.SQLitePath = "file:" + path + "?mode=" + mode + "&_pragma=busy_timeout(30000)"
	}
	db, kind, err := chooseDB("SQL_DSN", false)
	if err != nil {
		return nil, errors.New("cannot open the configured maintenance database")
	}
	common.SetMainDatabaseType(kind)
	initCol()
	return db, nil
}

func splitContractProducts(db *gorm.DB, registry *jsplugin.Registry, expected string) (*ContractSplitPlan, error) {
	if registry == nil || registry == jsplugin.DefaultRegistry {
		return nil, errors.New("a separate factory registry is required")
	}
	plan := &ContractSplitPlan{Moves: []ModelContractConflict{}}
	err := db.Transaction(func(tx *gorm.DB) error {
		read := func() *gorm.DB {
			if expected != "" {
				return lockForUpdate(tx)
			}
			return tx
		}
		var plugins []TaskPlugin
		if err := read().Omit("icon").Where(&TaskPlugin{Active: true, Enabled: true}).Order("id").Find(&plugins).Error; err != nil {
			return err
		}
		var loaded []*jsplugin.LoadedPlugin
		for _, p := range plugins {
			compiled, err := jsplugin.CompilePlugin(string(p.Source), jsplugin.Options{Key: p.Key, Version: p.Version})
			if err != nil {
				return fmt.Errorf("active plugin %s cannot be compiled", p.Key)
			}
			loaded = append(loaded, compiled)
		}
		keys := []string{console_setting.DocsConfigOption, console_setting.CreationPresetsOption, console_setting.OfficialModelPricesOption, profitRouteKey, splitOrderOption, setting.TaskPluginDisabledFactoryKeysKey, "TaskPluginEnabled"}
		var options []Option
		if err := read().Where(commonKeyCol+" IN ?", keys).Order(commonKeyCol).Find(&options).Error; err != nil {
			return err
		}
		var docs console_setting.DocsConfig
		var disabled []string
		for _, opt := range options {
			switch opt.Key {
			case console_setting.DocsConfigOption:
				var err error
				docs, err = console_setting.ParseDocsConfig(opt.Value)
				if err != nil {
					return err
				}
			case setting.TaskPluginDisabledFactoryKeysKey:
				if err := common.UnmarshalJsonStr(opt.Value, &disabled); err != nil {
					return errors.New("invalid factory switches")
				}
			case "TaskPluginEnabled":
				if opt.Value != "true" {
					return errors.New("task plugins are disabled; cannot verify product identity")
				}
			}
		}
		registry.SetDisabledFactoryKeys(disabled)
		if err := registry.ReplaceOverrides(loaded); err != nil {
			return err
		}
		if len(registry.RoutingStatus().Errors) != 0 {
			return errors.New("resolve plugin routing conflicts before migrating products")
		}
		generation := registry.Generation()
		var names []string
		for target, product := range splitProducts {
			names = append(names, product.Source, target)
		}
		slices.Sort(names)
		names = slices.Compact(names)
		var models []Model
		if err := read().Order("id").Find(&models).Error; err != nil {
			return err
		}
		meta := resolveModelMetadata(models, names)
		bindings := ConfiguredModelRoutes{Names: names, read: read}
		configured, err := GetConfiguredModelChannels(&bindings)
		if err != nil {
			return err
		}
		channels, abilities := bindings.channels, bindings.abilities
		plan.Routes = bindings.Routes
		byChannel := map[int][]Ability{}
		for _, a := range abilities {
			if !slices.Contains(names, a.Model) {
				return fmt.Errorf("ambiguous spelling of %q", a.Model)
			}
			if !slices.Contains(configured[a.Model], a.ChannelId) {
				return fmt.Errorf("orphaned ability for %s on channel %d", a.Model, a.ChannelId)
			}
			byChannel[a.ChannelId] = append(byChannel[a.ChannelId], a)
		}
		declarations := map[string]console_setting.DocsModelOverride{}
		for _, doc := range docs.ModelOverrides {
			declarations[doc.ModelID] = doc
		}
		products := map[string]*contractSplitProduct{}
		retained := map[string][]contractRoute{}
		updates := map[int]map[string]any{}
		var inventory []string
		for i := range channels {
			ch := &channels[i]
			if !slices.ContainsFunc(byChannel[ch.Id], func(a Ability) bool { return splitProductSource(a.Model) == "" }) {
				continue
			}
			prospective := *ch
			if auditedTransferOverride(ch) {
				prospective.ParamOverride = nil
			}
			binding, err := readContractBinding(&prospective)
			if err != nil {
				return fmt.Errorf("invalid binding on channel %d", ch.Id)
			}
			config, err := splitChannelConfig(ch, binding, generation)
			if err != nil {
				return err
			}
			renames := map[string]string{}
			for _, a := range byChannel[ch.Id] {
				if splitProductSource(a.Model) != "" {
					continue
				}
				if !slices.Contains(ch.GetModels(), a.Model) || !slices.Contains(ch.GetGroups(), a.Group) {
					return fmt.Errorf("orphaned ability for %s on channel %d", a.Model, ch.Id)
				}
				record := Model{ModelName: a.Model, Status: 1}
				if base := meta[a.Model]; base != nil {
					record = *base
				}
				rows := splitChannelRoutes(a, ch.Type, binding, config, record, generation)
				if standby := creationDefaults["image:"+a.Model].Standby; standby != "" && binding.settings.TaskPluginKey == standby {
					if ch.Status == common.ChannelStatusEnabled && a.Enabled {
						retained[a.Model] = append(retained[a.Model], rows...)
					}
					continue
				}
				p := Pricing{ModelName: a.Model, contractRoutes: rows}
				p.sealContract(declarations[a.Model], bindings.Routes)
				if len(p.contractRoutes) == 1 && p.contractRoutes[0].ImageProduct != "" {
					row := p.contractRoutes[0]
					if ch.Type != constant.ChannelTypeAdvancedCustom || config == nil || binding.settings.PassThroughBodyEnabled {
						return fmt.Errorf("review transfer binding on channel %d", ch.Id)
					}
					route, ok := config.MatchPathForModel("/v1/images/generations", a.Model)
					if !ok || route.PassThroughBodyEnabled {
						return fmt.Errorf("review transfer endpoint on channel %d", ch.Id)
					}
					product := products[a.Model]
					if product == nil {
						product = &contractSplitProduct{source: a.Model, target: a.Model, offer: row.ImageProduct, channels: map[int]bool{}, groups: map[string]bool{}}
						products[a.Model] = product
					}
					if product.offer != row.ImageProduct {
						return fmt.Errorf("multiple supply profiles for %s", a.Model)
					}
					product.channels[ch.Id], product.groups[a.Group] = true, true
					product.after = append(product.after, row)
					plan.GroupOffers = append(plan.GroupOffers, ModelContractConflict{Model: a.Model, ChannelID: ch.Id, ChannelName: ch.Name, Group: a.Group, Protocol: row.Protocol, Enabled: a.Enabled && ch.Status == common.ChannelStatusEnabled, Upstream: row.upstream, Limits: &row.Capabilities, Reason: "exclusive group; keep public ID and update group pricing only"})
					if previous := renames[a.Model]; previous != "" && previous != a.Model {
						return fmt.Errorf("channel %d mixes exclusive and shared groups", ch.Id)
					}
					renames[a.Model] = a.Model
					continue
				}
				if ch.Status == common.ChannelStatusEnabled && a.Enabled && len(p.contractConflicts) == 0 {
					retained[a.Model] = append(retained[a.Model], rows...)
				}
				for _, issue := range p.contractConflicts {
					if issue.Target == "" {
						return fmt.Errorf("cannot classify %s on channel %d: %s", a.Model, ch.Id, issue.Reason)
					}
					if len(p.contractRoutes) != 0 || len(rows) != 1 {
						return fmt.Errorf("channel %d also serves another protocol for %s; separate it first", ch.Id, a.Model)
					}
					issue.ChannelName, issue.Enabled = ch.Name, ch.Status == common.ChannelStatusEnabled && a.Enabled
					// Neither an absent edits endpoint nor a local deny rule proves a
					// supplier limit. Keep the route isolated even during partial edits.
					if splitProducts[issue.Target].GuardCode != "" {
						plan.ReviewRoutes = append(plan.ReviewRoutes, issue)
						continue
					}
					product := products[issue.Target]
					if product == nil {
						product = &contractSplitProduct{source: a.Model, target: issue.Target, offer: issue.Target, metadata: record, channels: map[int]bool{}, groups: map[string]bool{}, plugins: map[string]bool{}}
						products[issue.Target] = product
					}
					product.channels[ch.Id], product.groups[a.Group] = true, true
					if key := binding.settings.TaskPluginKey; key != "" {
						product.plugins[key] = true
					}
					if rows[0].plugin != "" {
						product.plugins[rows[0].plugin] = true
					}
					product.before = append(product.before, rows[0].expand(declarations[a.Model])...)
					if previous := renames[a.Model]; previous != "" && previous != issue.Target {
						return fmt.Errorf("multiple products on channel %d for %s", ch.Id, a.Model)
					}
					renames[a.Model] = issue.Target
					plan.Moves = append(plan.Moves, issue)
				}
			}
			if len(renames) == 0 {
				continue
			}
			inventory = append(inventory, contractDigest(ch))
			patch, err := prepareSplitChannel(*ch, binding, config, renames, products, byChannel[ch.Id], generation)
			if err != nil {
				return err
			}
			if _, changed := patch["param_override"]; changed {
				plan.ReplacedImageRules = append(plan.ReplacedImageRules, ch.Id)
			}
			if len(patch) > 0 {
				updates[ch.Id] = patch
			}
		}
		if len(products) == 0 {
			return nil
		}
		// Classifying one binding at a time cannot detect disagreements between
		// the remaining full routes. Use the same aggregate check as the catalog.
		for _, source := range slices.Sorted(maps.Keys(retained)) {
			p := Pricing{ModelName: source, contractRoutes: retained[source]}
			p.sealContract(declarations[source])
			if len(p.contractConflicts) > 0 {
				return fmt.Errorf("remaining routes for %s: %s", source, p.contractConflicts[0].Reason)
			}
		}
		for _, product := range products {
			if product.target == product.source {
				continue
			}
			for _, record := range models {
				if strings.EqualFold(record.ModelName, product.target) {
					return fmt.Errorf("model %q already exists", product.target)
				}
			}
			for _, ch := range channels {
				for _, name := range ch.GetModels() {
					if strings.EqualFold(name, product.target) {
						return fmt.Errorf("target %q already on channel %d", product.target, ch.Id)
					}
				}
			}
			for _, a := range abilities {
				if a.Model == product.target {
					return fmt.Errorf("target %q already has abilities", product.target)
				}
			}
			product.doc = declarations[product.source]
			product.doc.ModelID = product.target
			product.doc.Variants = slices.DeleteFunc(slices.Clone(product.doc.Variants), func(v console_setting.DocsModelVariant) bool {
				return v.ChannelID != 0 && !product.channels[v.ChannelID] || v.Group != "" && !product.groups[v.Group]
			})
			prospective := Pricing{ModelName: product.target, contractRoutes: product.after}
			prospective.sealContract(product.doc)
			if len(prospective.contractConflicts) != 0 || len(prospective.contractRoutes) != len(product.before) || productSignature(prospective.contractRoutes) != productSignature(product.before) {
				return fmt.Errorf("target %s would change effective capabilities", product.target)
			}
		}
		var allowLists []string
		if err := read().Model(&Token{}).Where("model_limits_enabled = ?", true).Pluck("model_limits", &allowLists).Error; err != nil {
			return err
		}
		for _, list := range allowLists {
			if slices.ContainsFunc(strings.Split(list, ","), func(name string) bool {
				return slices.ContainsFunc(plan.Moves, func(m ModelContractConflict) bool { return m.Model == name })
			}) {
				plan.ReviewAllowLists++
			}
		}
		values, existing, duplicates, err := readModelPricingMaps(read())
		if err != nil {
			return err
		}
		if len(duplicates) > 0 {
			return errors.New("duplicate pricing options")
		}
		priceRevision := contractDigest(values)
		writes, err := prepareSplitOptions(products, values, options, docs, plan, generation)
		if err != nil {
			return err
		}
		plan.UpdatedOptions = slices.Sorted(maps.Keys(writes))
		if len(updates) == 0 && len(writes) == 0 && len(plan.Moves) == 0 {
			return nil
		}
		// Bind explicit consent to route inventory, effective specs, plugin source,
		// prices, documentation and procurement, not just the list of names.
		plan.Version = contractDigest([]any{plan.Moves, plan.GroupOffers, plan.ReviewRoutes, plan.Routes, inventory, models, abilities, plugins, options, priceRevision, writes, plan.ReviewAllowLists, creationDefaultsJSON})
		if plan.Version == "" {
			return errors.New("could not fingerprint product split")
		}
		if expected == "" {
			return nil
		}
		if expected != plan.Version {
			return errors.New("product split changed; preview again")
		}
		for _, id := range slices.Sorted(maps.Keys(updates)) {
			if err := tx.Model(&Channel{}).Where("id = ?", id).Updates(updates[id]).Error; err != nil {
				return err
			}
		}
		for _, target := range slices.Sorted(maps.Keys(products)) {
			product := products[target]
			source := product.source
			if source == product.target {
				continue
			}
			record := product.metadata
			record.Id, record.ModelName, record.NameRule = 0, product.target, NameRuleExact
			record.CreatedTime, record.UpdatedTime = common.GetTimestamp(), common.GetTimestamp()
			record.Description, record.Endpoints = "", ""
			if source == "wan-3.0" {
				record.Tags = "@mr:catalog:v1=video"
			} else {
				record.Tags = "@mr:catalog:v1=image"
				if splitProducts[target].Plugin == "orbis-mj-four" {
					record.ImageDeliveryMode = ImageDeliveryModeSync
				}
			}
			if err := tx.Create(&record).Error; err != nil {
				return err
			}
			if err := tx.Model(&record).Updates(map[string]any{"status": product.metadata.Status, "sync_official": 0}).Error; err != nil {
				return err
			}
			if err := tx.Model(&Ability{}).Where("model = ? AND channel_id IN ?", source, slices.Sorted(maps.Keys(product.channels))).Update("model", product.target).Error; err != nil {
				return err
			}
		}
		for _, key := range plan.UpdatedOptions {
			if IsModelPricingOption(key) && !existing[key] {
				encoded, err := common.Marshal(writes[key])
				if err != nil {
					return err
				}
				if err = tx.Create(&Option{Key: key, Value: string(encoded)}).Error; err != nil {
					return err
				}
			} else if err := saveSeedanceOption(tx, key, writes[key]); err != nil {
				return err
			}
		}
		for _, topic := range []string{SyncTopicOptions, SyncTopicChannels, SyncTopicModels} {
			if err := bumpSyncTopic(tx, topic); err != nil {
				return err
			}
		}
		plan.Applied = true
		return nil
	})
	if err != nil {
		return nil, err
	}
	return plan, nil
}

func splitChannelConfig(ch *Channel, b contractBinding, g *jsplugin.RoutingGeneration) (*kitdto.AdvancedCustomConfig, error) {
	var other kitdto.ChannelOtherSettings
	if ch.OtherSettings != "" && common.UnmarshalJsonStr(ch.OtherSettings, &other) != nil {
		return nil, fmt.Errorf("invalid settings for channel %d", ch.Id)
	}
	switch ch.Type {
	case constant.ChannelTypeTaskPlugin:
		plugin, ok := g.Get(b.settings.TaskPluginKey)
		if !ok {
			return nil, fmt.Errorf("channel %d plugin disabled or absent", ch.Id)
		}
		return plugin.Meta.ChannelRelayConfig(nil, other.PluginRoutes), nil
	case constant.ChannelTypeAdvancedCustom:
		if other.AdvancedCustom == nil {
			return nil, fmt.Errorf("missing routes on channel %d", ch.Id)
		}
		return other.AdvancedCustom, nil
	}
	return nil, nil
}

func splitChannelRoutes(a Ability, kind int, b contractBinding, config *kitdto.AdvancedCustomConfig, record Model, g *jsplugin.RoutingGeneration) []contractRoute {
	record.Status = 1
	return buildContractRoutes([]AbilityWithChannel{{Ability: a, ChannelType: kind}}, map[int]contractBinding{a.ChannelId: b}, map[int]*kitdto.AdvancedCustomConfig{a.ChannelId: config}, map[string]*Model{a.Model: &record}, g)[a.Model]
}

func prepareSplitChannel(ch Channel, b contractBinding, config *kitdto.AdvancedCustomConfig, renames map[string]string, products map[string]*contractSplitProduct, abilities []Ability, g *jsplugin.RoutingGeneration) (map[string]any, error) {
	names, _, _ := renameCommaSeparatedGroupsMap(ch.Models, renames)
	updates := map[string]any{"models": names}
	if ch.TestModel != nil && renames[*ch.TestModel] != "" {
		updates["test_model"] = renames[*ch.TestModel]
	}
	if b.mapping == nil {
		b.mapping = map[string]string{}
	}
	for source, target := range renames {
		if source == target && slices.ContainsFunc(abilities, func(a Ability) bool { return a.Model == source && !products[target].groups[a.Group] }) {
			return nil, fmt.Errorf("review mixed groups on channel %d", ch.Id)
		}
		if _, exists := b.mapping[target]; exists && source != target {
			return nil, fmt.Errorf("target mapping exists on channel %d", ch.Id)
		}
		upstream, cycle := FollowChannelModelMapping(b.mapping, source)
		if cycle || (upstream == target && splitProducts[target].Upstream != target) {
			return nil, fmt.Errorf("cyclic mapping on channel %d", ch.Id)
		}
		if product := splitProducts[products[target].offer]; product.ReferenceCost > 0 {
			if ch.Type != constant.ChannelTypeAdvancedCustom || product.Upstream != upstream {
				return nil, fmt.Errorf("unverified transfer provider on channel %d", ch.Id)
			}
			if ch.ParamOverride != nil && strings.TrimSpace(*ch.ParamOverride) != "" && strings.TrimSpace(*ch.ParamOverride) != "{}" {
				// Only remove the exact audited single-image policy on a dedicated
				// transfer channel. Never discard arbitrary operator rules.
				if !auditedTransferOverride(&ch) || slices.ContainsFunc(ch.GetModels(), func(name string) bool {
					p := products[renames[name]]
					return p == nil || splitProducts[p.offer].ReferenceCost == 0
				}) {
					return nil, fmt.Errorf("review transfer overrides on channel %d before splitting", ch.Id)
				}
				updates["param_override"] = "{}"
			}
		}
		if source == target {
			continue
		}
		// Preserve original aliases which still use the old key as a hop.
		// An explicitly declared wire ID needs no self-mapping.
		if target != upstream {
			b.mapping[target] = upstream
		}
		if last, cycle := FollowChannelModelMapping(b.mapping, target); cycle || last != upstream {
			return nil, fmt.Errorf("mapping changed on channel %d", ch.Id)
		}
		if key := splitProducts[target].Plugin; key != "" {
			plugin, ok := g.Get(key)
			if !ok || !b.settings.BindsTaskPlugin(key) {
				return nil, fmt.Errorf("no active binding for %s on channel %d", target, ch.Id)
			}
			// Provider plugins receive the mapped name. Task decoders, unlike
			// generic relay routes, must explicitly declare the new public ID.
			if plugin.Meta.HasProviderPart() && config != nil && config.SupportsPathForModel("/v1/images/generations", target) {
				if !slices.Contains(plugin.Meta.Models, upstream) {
					return nil, fmt.Errorf("unsupported mapped image model %s on channel %d", upstream, ch.Id)
				}
			} else if !slices.Contains(plugin.Meta.Models, target) {
				return nil, fmt.Errorf("update %s to support %s before applying", key, target)
			}
		}
	}
	maps.DeleteFunc(renames, func(source, target string) bool { return source == target })
	if len(renames) == 0 {
		delete(updates, "models")
		delete(updates, "test_model")
		return updates, nil
	}
	encoded, err := common.Marshal(b.mapping)
	if err != nil {
		return nil, err
	}
	updates["model_mapping"] = string(encoded)
	if ch.Type == constant.ChannelTypeAdvancedCustom {
		var settings map[string]common.RawMessage
		if err := common.UnmarshalJsonStr(ch.OtherSettings, &settings); err != nil {
			return nil, err
		}
		var custom map[string]common.RawMessage
		if err := common.Unmarshal(settings["advanced_custom"], &custom); err != nil {
			return nil, err
		}
		var rawRoutes []map[string]common.RawMessage
		if err := common.Unmarshal(custom["advanced_routes"], &rawRoutes); err != nil {
			return nil, err
		}
		for i, route := range config.Routes {
			for source, target := range renames {
				matched := route.AcceptsModel(source)
				if matched && route.PassThroughBodyEnabled {
					return nil, fmt.Errorf("channel %d must map the outbound model before splitting", ch.Id)
				}
				for j, name := range route.Models {
					if name == source {
						route.Models[j] = target
					}
				}
				if route.AcceptsModel(target) != matched {
					return nil, fmt.Errorf("review route selectors on channel %d", ch.Id)
				}
			}
			if len(route.Models) > 0 {
				rawRoutes[i]["models"], err = common.Marshal(route.Models)
				if err != nil {
					return nil, err
				}
			}
		}
		custom["advanced_routes"], err = common.Marshal(rawRoutes)
		if err != nil {
			return nil, err
		}
		settings["advanced_custom"], err = common.Marshal(custom)
		if err != nil {
			return nil, err
		}
		encoded, err = common.Marshal(settings)
		if err != nil {
			return nil, err
		}
		updates["settings"] = string(encoded)
	}
	for _, a := range abilities {
		target := renames[a.Model]
		if target == "" {
			continue
		}
		product := products[target]
		if !slices.ContainsFunc(product.before, func(r contractRoute) bool { return r.channelID == ch.Id && r.Group == a.Group }) {
			return nil, fmt.Errorf("channel %d mixes two products in different groups", ch.Id)
		}
		a.Model = target
		record := Model{ModelName: target, Tags: "@mr:catalog:v1=image"}
		if product.source == "wan-3.0" {
			record.Tags = "@mr:catalog:v1=video"
		}
		rows := splitChannelRoutes(a, ch.Type, b, config, record, g)
		if len(rows) != 1 {
			return nil, fmt.Errorf("channel %d has no unique route for %s", ch.Id, target)
		}
		product.after = append(product.after, rows...)
	}
	return updates, nil
}
