package model

import (
	"cmp"
	"encoding/json"
	"fmt"
	"maps"
	"math"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/QuantumNous/new-api/types"
)

// Stable client request shapes keep custom aliases usable without sending
// registry identities. Never pass through unknown or administrator-defined keys.
var videoRequestProfiles = map[string]string{
	"orbis-video":      "flat-media-duration",
	"openai-video":     "flat-media",
	"sora":             "pixel-size",
	"google":           "inline-frame",
	"vertex-ai":        "inline-frame-audio",
	"kling":            "quality-mode",
	"vidu":             "action-images",
	"xai":              "image-objects",
	"hailuo":           "subject-reference",
	"jimeng":           "image-sequence",
	"doubao":           "structured-media",
	"alibaba":          "multishot",
	"relay-video":      "flat-media",
	"relay-kazang":     "flat-media",
	"relay-808":        "flat-media-smart",
	"yy-video":         "flat-media",
	"relay-chipan":     "flat-media-capped",
	"holo-omni":        "flat-media",
	"manxiaobai-video": "flat-media",
}

func VideoRequestProfile(key string) string { return videoRequestProfiles[key] }

type PricingPluginVariant struct {
	// Nil means no explicit routing metadata; an empty scope means installed but not routed.
	EnableGroups          []string                             `json:"enable_groups,omitempty"`
	VideoProfile          string                               `json:"video_profile,omitempty"`
	PluginKey             string                               `json:"plugin_key"`
	PluginName            string                               `json:"plugin_name"`
	Icon                  string                               `json:"icon,omitempty"`
	BillingExpr           string                               `json:"billing_expr"`
	BillingExprOverridden bool                                 `json:"billing_expr_overridden"`
	BillingMode           string                               `json:"billing_mode"`
	BillingUsageSchema    map[string]jsplugin.UsageFieldSchema `json:"billing_usage_schema"`
	BillingUsageExamples  []jsplugin.UsageExample              `json:"billing_usage_examples,omitempty"`
}

type Pricing struct {
	ModelContract *ModelContract `json:"model_contract,omitempty"`
	// Viewer-scoped quotes by billing group and resolution, already in CNY.
	VideoSecondRatesCNY    map[string]map[string]float64 `json:"video_second_rates_cny,omitempty"`
	contractRoutes         []contractRoute
	contractConflicts      []ModelContractConflict
	sealed                 bool
	enforceContract        bool
	ratios                 *catalogRatios
	VendorName             string                               `json:"vendor_name,omitempty"`
	VendorIcon             string                               `json:"vendor_icon,omitempty"`
	OfficialPrice          *console_setting.OfficialModelPrice  `json:"official_price,omitempty"`
	PriceUnconfigured      bool                                 `json:"price_unconfigured,omitempty"`
	BillingPluginVariants  []PricingPluginVariant               `json:"billing_plugin_variants,omitempty"`
	ModelName              string                               `json:"model_name"`
	Description            string                               `json:"description,omitempty"`
	Icon                   string                               `json:"icon,omitempty"`
	Tags                   string                               `json:"tags,omitempty"`
	ImageDeliveryMode      string                               `json:"image_delivery_mode,omitempty"`
	VendorID               int                                  `json:"vendor_id,omitempty"`
	CreatedTime            int64                                `json:"created_time,omitempty"`
	QuotaType              int                                  `json:"quota_type"`
	ModelRatio             float64                              `json:"model_ratio"`
	ModelPrice             float64                              `json:"model_price"`
	OwnerBy                string                               `json:"owner_by"`
	CompletionRatio        float64                              `json:"completion_ratio"`
	CacheRatio             *float64                             `json:"cache_ratio,omitempty"`
	CreateCacheRatio       *float64                             `json:"create_cache_ratio,omitempty"`
	ImageRatio             *float64                             `json:"image_ratio,omitempty"`
	AudioRatio             *float64                             `json:"audio_ratio,omitempty"`
	AudioCompletionRatio   *float64                             `json:"audio_completion_ratio,omitempty"`
	EnableGroup            []string                             `json:"enable_groups"`
	HotGroup               string                               `json:"hot_group,omitempty"`
	SupportedEndpointTypes []constant.EndpointType              `json:"supported_endpoint_types"`
	BillingMode            string                               `json:"billing_mode,omitempty"`
	BillingExpr            string                               `json:"billing_expr,omitempty"`
	GroupBillingExprs      map[string]string                    `json:"group_billing_exprs,omitempty"`
	BillingUsageSchema     map[string]jsplugin.UsageFieldSchema `json:"billing_usage_schema,omitempty"`
	BillingUsageExamples   []jsplugin.UsageExample              `json:"billing_usage_examples,omitempty"`
	PricingVersion         string                               `json:"pricing_version,omitempty"`
	// OrdinaryPricing reports that requests outside the plugin variants still
	// pay the model-level price: chat requests to a plugin relaying the model,
	// or requests to ordinary channels.
	OrdinaryPricing bool `json:"ordinary_pricing,omitempty"`
}

type PricingVendor struct {
	ID          int    `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
	Icon        string `json:"icon,omitempty"`
}

var (
	pricingMap           []Pricing
	pricingRatios        *catalogRatios
	vendorsList          []PricingVendor
	supportedEndpointMap map[string]common.EndpointInfo
	lastGetPricingTime   time.Time
	updatePricingLock    sync.Mutex

	// 缓存映射：模型名 -> 启用分组 / 计费类型
	modelEnableGroups     = make(map[string][]string)
	modelQuotaTypeMap     = make(map[string]int)
	modelEnableGroupsLock = sync.RWMutex{}
)

var (
	modelSupportEndpointTypes = make(map[string][]constant.EndpointType)
	modelSupportEndpointsLock = sync.RWMutex{}
)

// GetPricing returns a copy of the price rows for legacy callers. A caller
// requesting a snapshot gets a read-only view of the same generation, including
// its lookup index and rates, without copying the whole table per submission.
func GetPricing(snapshot ...*CatalogSnapshot) []Pricing {
	updatePricingLock.Lock()
	defer updatePricingLock.Unlock()
	ensurePricingLocked()
	if len(snapshot) == 0 {
		return slices.Clone(pricingMap)
	}
	// Rates and route prices must come from the same catalog generation.
	current := CatalogSnapshot{
		Revision: contractChanges.revision, Prices: pricingMap, Vendors: vendorsList,
		Endpoints: supportedEndpointMap, index: contractIndex, ratios: pricingRatios,
	}
	for _, view := range snapshot {
		*view = current
	}
	return pricingMap
}

// VideoSecondRatesCNY projects only routes in this viewer's scoped contract.
// An unknown or conflicting provider price must not become a zero or first-match quote.
func (s CatalogSnapshot) VideoSecondRatesCNY(view *ModelContract, userGroup string) map[string]map[string]float64 {
	if view == nil || s.ratios == nil || !(s.ratios.USDExchangeRate > 0) || math.IsInf(s.ratios.USDExchangeRate, 0) {
		return nil
	}
	type tier struct{ group, resolution string }
	var rates map[string]map[string]float64
	unknown := make(map[tier]bool)
	for _, route := range view.routes {
		if route.Protocol != "video-api" || route.NativeOnly {
			continue
		}
		group := route.Group
		if _, ok := s.ratios.Base[group]; !ok {
			continue
		}
		for _, resolution := range route.Capabilities.Resolutions {
			key := tier{group, resolution}
			if unknown[key] {
				continue
			}
			if route.secondRate == nil || !route.priced {
				unknown[key] = true
				continue
			}
			value := *route.secondRate * s.ratios.effective(userGroup, group) * s.ratios.USDExchangeRate
			if prior, ok := rates[group][resolution]; (ok && prior != value) || value < 0 || math.IsNaN(value) || math.IsInf(value, 0) {
				unknown[key] = true
				continue
			}
			if rates == nil {
				rates = make(map[string]map[string]float64)
			}
			if rates[group] == nil {
				rates[group] = make(map[string]float64)
			}
			rates[group][resolution] = value
		}
	}
	for key := range unknown {
		delete(rates[key.group], key.resolution)
		if len(rates[key.group]) == 0 {
			delete(rates, key.group)
		}
	}
	return rates
}

// GetCatalogSnapshot pins the data for one response or routing decision.
func GetCatalogSnapshot() (view CatalogSnapshot) {
	GetPricing(&view)
	return view
}

func ensurePricingLocked() {
	if time.Since(lastGetPricingTime) > time.Minute || pricingMap == nil {
		modelSupportEndpointsLock.Lock()
		defer modelSupportEndpointsLock.Unlock()
		updatePricing()
	}
}

func InvalidatePricingCache() {
	updatePricingLock.Lock()
	defer updatePricingLock.Unlock()

	pricingMap = nil
	pricingRatios = nil
	contractIndex = nil
	contractChanges.revision = ""
	invalidateContractViews()
	vendorsList = nil
	lastGetPricingTime = time.Time{}
}

// GetVendors 返回当前定价接口使用到的供应商信息
func GetVendors() []PricingVendor {
	return GetCatalogSnapshot().Vendors
}

func GetModelSupportEndpointTypes(model string) []constant.EndpointType {
	if model == "" {
		return make([]constant.EndpointType, 0)
	}
	modelSupportEndpointsLock.RLock()
	defer modelSupportEndpointsLock.RUnlock()
	if endpoints, ok := modelSupportEndpointTypes[model]; ok {
		return endpoints
	}
	return make([]constant.EndpointType, 0)
}

func getPricingEndpointTypesForAbility(ability AbilityWithChannel, advancedCustomConfigs map[int]*dto.AdvancedCustomConfig) []constant.EndpointType {
	endpoints, _ := resolvePricingAbilityEndpointTypes(ability, advancedCustomConfigs)
	return endpoints
}

func resolvePricingAbilityEndpointTypes(ability AbilityWithChannel, advancedCustomConfigs map[int]*dto.AdvancedCustomConfig) ([]constant.EndpointType, bool) {
	if !pricingUsesRelayRoutes(ability.ChannelType) {
		return common.GetEndpointTypesByChannelType(ability.ChannelType, ability.Model), false
	}
	if config := advancedCustomConfigs[ability.ChannelId]; config != nil {
		endpoints := config.SupportedEndpointTypesForModel(ability.Model)
		// The generic relay route enum omits speech. Only an enabled, matching
		// synchronous speech route is usable by the three creation clients.
		for _, endpoint := range []constant.EndpointType{constant.EndpointTypeAudioSpeech, constant.EndpointTypeImageEdits} {
			info, ok := common.GetDefaultEndpointInfo(endpoint)
			if ok && config.SupportsPathForModel(info.Path, ability.Model) && !slices.Contains(endpoints, endpoint) {
				endpoints = append(endpoints, endpoint)
			}
		}
		// A task plugin channel also serves the task models of its plugin,
		// which its relay routes may leave out.
		if len(endpoints) > 0 || ability.ChannelType == constant.ChannelTypeAdvancedCustom {
			return endpoints, true
		}
	}
	return common.GetEndpointTypesByChannelType(ability.ChannelType, ability.Model), false
}

// pricingUsesRelayRoutes reports a channel type whose endpoints come from its
// relay routes: Advanced Custom settings, or a task plugin's meta.relay.
func pricingUsesRelayRoutes(channelType int) bool {
	return channelType == constant.ChannelTypeAdvancedCustom || channelType == constant.ChannelTypeTaskPlugin
}

// loadPricingAdvancedCustomConfigs runs inside updatePricing while
// updatePricingLock is held, and nests channelSyncLock.RLock. This defines the
// global lock order updatePricingLock -> channelSyncLock: any code path holding
// channelSyncLock must release it before touching the pricing cache (see
// InitChannelCache / CacheUpdateChannel), otherwise it deadlocks.
// The returned configs are pointers shared with the channel cache; they are
// replaced wholesale on update and never mutated in place, so reading them after
// RUnlock is safe.
func loadPricingAdvancedCustomConfigs(enableAbilities []AbilityWithChannel) map[int]*dto.AdvancedCustomConfig {
	channelIDs := make([]int, 0)
	seen := make(map[int]struct{})
	for _, ability := range enableAbilities {
		if !pricingUsesRelayRoutes(ability.ChannelType) {
			continue
		}
		if _, exists := seen[ability.ChannelId]; exists {
			continue
		}
		seen[ability.ChannelId] = struct{}{}
		channelIDs = append(channelIDs, ability.ChannelId)
	}
	if len(channelIDs) == 0 {
		return nil
	}

	configs := make(map[int]*dto.AdvancedCustomConfig, len(channelIDs))
	if common.MemoryCacheEnabled {
		channelSyncLock.RLock()
		defer channelSyncLock.RUnlock()
		for _, channelID := range channelIDs {
			if config := channel2advancedCustomConfig[channelID]; config != nil {
				configs[channelID] = config
			} else if channel := channelsIDM[channelID]; channel != nil {
				if config := channelRelayConfig(channel); config != nil {
					configs[channelID] = config
				}
			}
		}
		return configs
	}

	for _, channelID := range channelIDs {
		channel, err := CacheGetChannel(channelID)
		if err != nil {
			common.SysLog(common.LogText("load advanced custom channel settings error: channel_id=%d, error=%v", channelID, err))
			continue
		}
		if config := channelRelayConfig(channel); config != nil {
			configs[channelID] = config
			continue
		}
		if channel.Type != constant.ChannelTypeAdvancedCustom {
			continue
		}
		var other dto.ChannelOtherSettings
		if common.UnmarshalJsonStr(channel.OtherSettings, &other) == nil && other.AdvancedCustom != nil {
			configs[channelID] = other.AdvancedCustom
		}
	}
	return configs
}

func appendPricingEndpoint(endpoints []string, endpoint string) []string {
	if endpoint == "" || common.StringsContains(endpoints, endpoint) {
		return endpoints
	}
	return append(endpoints, endpoint)
}

func parseConfiguredModelEndpoints(raw string) []string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil
	}
	decoder := json.NewDecoder(strings.NewReader(trimmed))
	token, err := decoder.Token()
	if err != nil {
		return nil
	}
	delim, ok := token.(json.Delim)
	if !ok {
		return nil
	}
	switch delim {
	case '{':
		endpoints := make([]string, 0)
		for decoder.More() {
			keyToken, err := decoder.Token()
			if err != nil {
				return nil
			}
			key, ok := keyToken.(string)
			if !ok {
				return nil
			}
			var value any
			if err := decoder.Decode(&value); err != nil {
				return nil
			}
			switch value.(type) {
			case string, map[string]any:
				endpoints = appendPricingEndpoint(endpoints, strings.TrimSpace(key))
			}
		}
		return endpoints
	case '[':
		endpoints := make([]string, 0)
		for decoder.More() {
			var item string
			if err := decoder.Decode(&item); err != nil {
				return nil
			}
			endpoints = appendPricingEndpoint(endpoints, strings.TrimSpace(item))
		}
		return endpoints
	default:
		return nil
	}
}

func inferEndpointsFromDeclaredCapabilities(modelName string, tags string) []string {
	categories, hasImageEditTask, declared := parseExplicitCapabilityCategories(tags)
	if !declared || len(categories) == 0 {
		return nil
	}
	if slices.Contains(categories, "text") || slices.Contains(categories, "other") {
		return nil
	}
	endpoints := make([]string, 0, len(categories)+1)
	for _, category := range categories {
		switch category {
		case "image":
			if common.IsGeminiNativeImageModel(modelName) {
				endpoints = appendPricingEndpoint(endpoints, string(constant.EndpointTypeGemini))
				endpoints = appendPricingEndpoint(endpoints, string(constant.EndpointTypeImageGeneration))
			} else {
				endpoints = appendPricingEndpoint(endpoints, string(constant.EndpointTypeImageGeneration))
				if hasImageEditTask || common.SupportsImageEditsModel(modelName) {
					endpoints = appendPricingEndpoint(endpoints, string(constant.EndpointTypeImageEdits))
				}
			}
		case "video":
			endpoints = appendPricingEndpoint(endpoints, string(constant.EndpointTypeOpenAIVideo))
		case "audio":
			endpoints = appendPricingEndpoint(endpoints, string(constant.EndpointTypeAudioSpeech))
		case "transcription":
			endpoints = appendPricingEndpoint(endpoints, string(constant.EndpointTypeAudioTranscriptions))
		}
	}
	return endpoints
}

// Never invoke a self-healing settings getter while compiling or previewing a catalog.
func readContractBinding(ch *Channel) (binding contractBinding, err error) {
	binding.site = ch.UpstreamSiteKey()
	if ch.Setting != nil && *ch.Setting != "" {
		if err = common.UnmarshalJsonStr(*ch.Setting, &binding.settings); err != nil {
			return
		}
	}
	if raw := ch.GetModelMapping(); raw != "" {
		if err = common.UnmarshalJsonStr(raw, &binding.mapping); err != nil {
			return
		}
	}
	// Do not promote one model's rejection code to a channel-wide restriction.
	// Retain the predicates only until individual bindings have been resolved.
	if overrides := ch.GetParamOverride(); dto.HasParamOverride(overrides) {
		binding.ruleRevision = contractDigest(overrides)
		operations, structured := common.ParseParamOperations(overrides)
		if !structured && overrides["n"] != nil {
			operations = []common.ParamOperation{{Path: "n", Mode: "set", Value: overrides["n"]}}
		}
		for _, op := range operations {
			if op.Path == "n" && !op.KeepOrigin && (op.Mode == "delete" || op.Mode == "set" && fmt.Sprint(op.Value) == "1") {
				binding.singleOutput = append(binding.singleOutput, op)
			}
			if op.Mode == "return_error" {
				binding.guards = append(binding.guards, op)
			}
		}
	}
	if ch.Type == constant.ChannelTypeTaskPlugin && ch.OtherSettings != "" {
		var other struct {
			PluginConfig json.RawMessage `json:"plugin_config"`
		}
		err = common.UnmarshalJsonStr(ch.OtherSettings, &other)
		binding.pluginConfig = other.PluginConfig
	}
	return
}

// Registry membership alone does not make a task price available. Read only
// binding metadata once per catalog refresh, never a channel key or one query per model.
func pricingTaskGroups(abilities []AbilityWithChannel, generation *jsplugin.RoutingGeneration) (map[string]map[string][]string, map[int]contractBinding) {
	var channels []Channel
	if err := DB.Select("id", "type", "base_url", "setting", "settings", "model_mapping", "param_override").Where("status = ?", common.ChannelStatusEnabled).Find(&channels).Error; err != nil {
		common.SysLog(common.LogText("load pricing channel bindings error: %v", err))
		return nil, nil
	}
	bindings := make(map[int]contractBinding, len(channels))
	for _, ch := range channels {
		if binding, err := readContractBinding(&ch); err == nil {
			bindings[ch.Id] = binding
		}
	}
	groups := make(map[string]map[string][]string)
	for _, ability := range abilities {
		for _, provider := range generation.PluginsByModel(ability.Model) {
			key := provider.Meta.Key
			bound := slices.Contains(provider.Meta.ChannelTypes, ability.ChannelType)
			if ability.ChannelType == constant.ChannelTypeTaskPlugin || ability.ChannelType == constant.ChannelTypeNewAPI {
				bound = bindings[ability.ChannelId].settings.BindsTaskPlugin(key)
			}
			if !bound {
				continue
			}
			if groups[ability.Model] == nil {
				groups[ability.Model] = make(map[string][]string)
			}
			byProvider := groups[ability.Model]
			if !slices.Contains(byProvider[key], ability.Group) {
				byProvider[key] = append(byProvider[key], ability.Group)
			}
		}
	}
	return groups, bindings
}

func updatePricing() {
	//modelRatios := common.GetModelRatios()
	enableAbilities, err := GetAllEnableAbilityWithChannels()
	if err != nil {
		common.SysLog(common.LogText("GetAllEnableAbilityWithChannels error: %v", err))
		return
	}
	// 预加载模型元数据与供应商一次，避免循环查询
	var allMeta []Model
	if err := DB.Order("id").Find(&allMeta).Error; err != nil {
		common.SysLog(common.LogText("load model metadata error: %v", err))
		return
	}
	names := make([]string, 0, len(enableAbilities))
	for _, ability := range enableAbilities {
		names = append(names, ability.Model)
	}
	metaMap := resolveModelMetadata(allMeta, names)

	// 预加载供应商
	var vendors []Vendor
	_ = DB.Find(&vendors).Error
	vendorMap := make(map[int]*Vendor)
	for i := range vendors {
		vendorMap[vendors[i].Id] = &vendors[i]
	}

	// 初始化默认供应商映射
	initDefaultVendorMapping(metaMap, vendorMap, enableAbilities)

	// 构建对前端友好的供应商列表
	vendorsList = make([]PricingVendor, 0, len(vendorMap))
	for _, v := range vendorMap {
		vendorsList = append(vendorsList, PricingVendor{
			ID:          v.Id,
			Name:        v.Name,
			Description: v.Description,
			Icon:        v.Icon,
		})
	}
	slices.SortFunc(vendorsList, func(left PricingVendor, right PricingVendor) int {
		if diff := cmp.Compare(strings.ToLower(left.Name), strings.ToLower(right.Name)); diff != 0 {
			return diff
		}
		if diff := cmp.Compare(left.Name, right.Name); diff != 0 {
			return diff
		}
		return cmp.Compare(left.ID, right.ID)
	})

	modelGroupsMap := make(map[string]*types.Set[string])
	pluginGeneration := jsplugin.DefaultRegistry.Generation()
	taskGroups, bindings := pricingTaskGroups(enableAbilities, pluginGeneration)
	// Models an ordinary channel serves: neither a task plugin channel nor a
	// legacy channel type that one of the model's plugins claims.
	ordinaryChannelModels := make(map[string]bool)

	for _, ability := range enableAbilities {
		groups, ok := modelGroupsMap[ability.Model]
		if !ok {
			groups = types.NewSet[string]()
			modelGroupsMap[ability.Model] = groups
		}
		groups.Add(ability.Group)
		if ability.ChannelType == constant.ChannelTypeTaskPlugin || ordinaryChannelModels[ability.Model] {
			continue
		}
		claimed := slices.ContainsFunc(pluginGeneration.PluginsByModel(ability.Model), func(plugin *jsplugin.LoadedPlugin) bool {
			return slices.Contains(plugin.Meta.ChannelTypes, ability.ChannelType)
		})
		if !claimed {
			ordinaryChannelModels[ability.Model] = true
		}
	}

	//这里使用切片而不是Set，因为一个模型可能支持多个端点类型，并且第一个端点是优先使用端点
	modelSupportEndpointsStr := make(map[string][]string)
	explicitRelayEndpointsStr := make(map[string][]string)
	inferredEndpointsStr := make(map[string][]string)
	advancedCustomConfigs := loadPricingAdvancedCustomConfigs(enableAbilities)

	// 先根据已有能力填充原生端点
	for _, ability := range enableAbilities {
		channelTypes, explicitRelay := resolvePricingAbilityEndpointTypes(ability, advancedCustomConfigs)
		target := inferredEndpointsStr
		if explicitRelay {
			target = explicitRelayEndpointsStr
		}
		endpoints := target[ability.Model]
		for _, channelType := range channelTypes {
			endpoints = appendPricingEndpoint(endpoints, string(channelType))
		}
		target[ability.Model] = endpoints
	}

	allEndpointModels := make(map[string]struct{}, len(modelGroupsMap)+len(metaMap))
	for modelName := range modelGroupsMap {
		allEndpointModels[modelName] = struct{}{}
	}
	for modelName := range metaMap {
		allEndpointModels[modelName] = struct{}{}
	}

	// 显式模型端点配置优先于粗粒度渠道默认推断，同时保留 AdvancedCustom/TaskPlugin 的显式路由
	for modelName := range allEndpointModels {
		meta := metaMap[modelName]
		explicit := explicitRelayEndpointsStr[modelName]
		inferred := inferredEndpointsStr[modelName]

		var configured []string
		if meta != nil {
			configured = parseConfiguredModelEndpoints(meta.Endpoints)
		}
		if len(configured) > 0 {
			endpoints := make([]string, 0, len(explicit)+len(configured))
			for _, ep := range explicit {
				endpoints = appendPricingEndpoint(endpoints, ep)
			}
			for _, ep := range configured {
				endpoints = appendPricingEndpoint(endpoints, ep)
			}
			modelSupportEndpointsStr[modelName] = endpoints
			continue
		}

		if len(explicit) == 0 && meta != nil {
			if declaredEndpoints := inferEndpointsFromDeclaredCapabilities(modelName, meta.Tags); len(declaredEndpoints) > 0 {
				modelSupportEndpointsStr[modelName] = declaredEndpoints
				continue
			}
		}

		endpoints := make([]string, 0, len(explicit)+len(inferred))
		for _, ep := range explicit {
			endpoints = appendPricingEndpoint(endpoints, ep)
		}
		for _, ep := range inferred {
			endpoints = appendPricingEndpoint(endpoints, ep)
		}
		if len(endpoints) > 0 {
			modelSupportEndpointsStr[modelName] = endpoints
		}
	}

	modelSupportEndpointTypes = make(map[string][]constant.EndpointType)
	for model, endpoints := range modelSupportEndpointsStr {
		supportedEndpoints := make([]constant.EndpointType, 0)
		for _, endpointStr := range endpoints {
			endpointType := constant.EndpointType(endpointStr)
			supportedEndpoints = append(supportedEndpoints, endpointType)
		}
		modelSupportEndpointTypes[model] = supportedEndpoints
	}

	// 构建全局 supportedEndpointMap（默认 + 自定义覆盖）
	supportedEndpointMap = make(map[string]common.EndpointInfo)
	// 1. 默认端点
	for _, endpoints := range modelSupportEndpointTypes {
		for _, et := range endpoints {
			if info, ok := common.GetDefaultEndpointInfo(et); ok {
				if _, exists := supportedEndpointMap[string(et)]; !exists {
					supportedEndpointMap[string(et)] = info
				}
			}
		}
	}
	// 2. 自定义端点（models 表）覆盖默认
	for _, meta := range metaMap {
		if strings.TrimSpace(meta.Endpoints) == "" {
			continue
		}
		var raw map[string]any
		if err := common.Unmarshal([]byte(meta.Endpoints), &raw); err == nil {
			for k, v := range raw {
				switch val := v.(type) {
				case string:
					supportedEndpointMap[k] = common.EndpointInfo{Path: val, Method: "POST"}
				case map[string]any:
					ep := common.EndpointInfo{Method: "POST"}
					if p, ok := val["path"].(string); ok {
						ep.Path = p
					}
					if m, ok := val["method"].(string); ok {
						ep.Method = strings.ToUpper(m)
					}
					supportedEndpointMap[k] = ep
				default:
					// ignore unsupported types
				}
			}
		}
	}

	routes := buildContractRoutes(enableAbilities, bindings, advancedCustomConfigs, metaMap, pluginGeneration)
	contractIndex = make(map[string]int, len(routes))
	pricingMap = make([]Pricing, 0)
	declarations := ContractDeclarations()
	pricingRatios = captureCatalogRatios()
	for _, model := range slices.Sorted(maps.Keys(modelGroupsMap)) {
		groups := modelGroupsMap[model].Items()
		// Public groups are an unordered set, unlike an Auto token's ordered preferences.
		slices.Sort(groups)
		pricing := Pricing{
			ModelName:              model,
			ratios:                 pricingRatios,
			EnableGroup:            groups,
			SupportedEndpointTypes: modelSupportEndpointTypes[model],
		}

		// 补充模型元数据（描述、标签、供应商、状态）
		if meta, ok := metaMap[model]; ok {
			// 若模型被禁用(status!=1)，则直接跳过，不返回给前端
			if meta.Status != 1 {
				continue
			}
			pricing.Description = meta.Description
			pricing.Icon = meta.Icon
			pricing.Tags = meta.Tags
			pricing.ImageDeliveryMode = meta.ImageDeliveryMode
			pricing.VendorID = meta.VendorID
			if vendor := vendorMap[meta.VendorID]; vendor != nil {
				pricing.VendorName, pricing.VendorIcon = vendor.Name, vendor.Icon
			}
			pricing.CreatedTime = meta.CreatedTime
		}
		priceName := model
		if ordinaryChannelModels[model] {
			if matched := billing_setting.ResolveOrdinaryBillingModel(model); matched != "" {
				priceName = matched
			}
		}
		modelPrice, findPrice := ratio_setting.GetModelPrice(priceName, false)
		if findPrice {
			pricing.ModelPrice = modelPrice
			pricing.QuotaType = 1
		} else {
			modelRatio, found, _ := ratio_setting.GetModelRatio(priceName)
			pricing.ModelRatio = modelRatio
			pricing.CompletionRatio = ratio_setting.GetCompletionRatio(priceName)
			pricing.PriceUnconfigured = !found
			pricing.QuotaType = 0
		}
		if cacheRatio, ok := ratio_setting.GetCacheRatio(priceName); ok {
			pricing.CacheRatio = &cacheRatio
		}
		if createCacheRatio, ok := ratio_setting.GetCreateCacheRatio(priceName); ok {
			pricing.CreateCacheRatio = &createCacheRatio
		}
		if imageRatio, ok := ratio_setting.GetImageRatio(priceName); ok {
			pricing.ImageRatio = &imageRatio
		}
		if ratio_setting.ContainsAudioRatio(priceName) {
			audioRatio := ratio_setting.GetAudioRatio(priceName)
			pricing.AudioRatio = &audioRatio
		}
		if ratio_setting.ContainsAudioCompletionRatio(priceName) {
			audioCompletionRatio := ratio_setting.GetAudioCompletionRatio(priceName)
			pricing.AudioCompletionRatio = &audioCompletionRatio
		}
		billingMode := billing_setting.GetBillingMode(priceName)
		if billingMode == billing_setting.BillingModeTieredExpr {
			if expr, ok := billing_setting.GetBillingExpr(priceName); ok && strings.TrimSpace(expr) != "" {
				pricing.BillingMode = billingMode
				pricing.BillingExpr = expr
			}
		} else if target, resolved := ResolveTaskModelAlias(pluginGeneration, model); resolved && target.Declared != "" {
			if tailMode := billing_setting.GetBillingMode(target.Declared); tailMode == "tiered_expr" {
				if expr, ok := billing_setting.GetBillingExpr(target.Declared); ok && strings.TrimSpace(expr) != "" {
					pricing.BillingMode = tailMode
					pricing.BillingExpr = expr
				}
			}
		}
		groupExprs := billing_setting.GetGroupBillingExprsForModel(priceName)
		if priceName != model {
			for group, expr := range billing_setting.GetGroupBillingExprsForModel(model) {
				if groupExprs == nil {
					groupExprs = make(map[string]string)
				}
				groupExprs[group] = expr
			}
		}
		if len(groupExprs) > 0 {
			pricing.GroupBillingExprs = groupExprs
		}
		usageModel := model
		plugin, ok := pluginGeneration.GetByModel(model)
		if !ok {
			if target, resolved := ResolveTaskModelAlias(pluginGeneration, model); resolved {
				plugin, ok = pluginGeneration.Get(target.PluginKey)
				usageModel = target.Declared
			}
		}
		if ok && plugin != nil {
			usageSchema, usageExamples := plugin.Meta.UsageForModel(usageModel)
			pricing.BillingUsageSchema = jsplugin.CloneUsageSchema(usageSchema)
			pricing.BillingUsageExamples = jsplugin.CloneUsageExamples(usageExamples)
		}
		providers := pluginGeneration.PluginsByModel(model)
		if pricing.PriceUnconfigured {
			_, defaultPerCall := ratio_setting.GetDefaultModelPriceMap()[model]
			pricing.PriceUnconfigured = ordinaryChannelModels[model] && !ok && len(providers) == 0 && !defaultPerCall && billingMode == billing_setting.BillingModeRatio && pricing.BillingMode == ""
		}
		hasProviderOverride, relayed := false, false
		for _, provider := range providers {
			if _, configured := billing_setting.GetPluginBillingExpr(provider.Meta.Key, model); configured {
				hasProviderOverride = true
			}
			relayed = relayed || provider.Meta.RelaysModel(model)
		}
		// The model-level price may be only a chat price: a provider also
		// relays the model, or the expression reads chat request quantities.
		// List the providers so those whose tasks it cannot price show as
		// unconfigured.
		tieredModel := pricing.BillingMode == billing_setting.BillingModeTieredExpr
		if hasProviderOverride || relayed || tieredModel && (len(providers) >= 2 || (billingexpr.UsesChatQuantities(pricing.BillingExpr) && !billingexpr.IsTaskFixedRequestExpr(pricing.BillingExpr))) {
			_, defaultPrice := ratio_setting.GetDefaultModelPriceMap()[model]
			perCall := pricing.QuotaType == 1 || defaultPrice
			for _, provider := range providers {
				schema, examples := provider.Meta.UsageForModel(model)
				if schema == nil {
					schema = map[string]jsplugin.UsageFieldSchema{}
				}
				expression, overridden, hasExpression := billing_setting.ResolveTaskBillingExpr(provider.Meta.Key, model, "")
				relaysModel := provider.Meta.RelaysModel(model)
				mode := billing_setting.BillingModeRatio
				// Inherited ratio pricing prices the provider's tasks per call
				// only; with just a token ratio its tasks have no price.
				if hasExpression || billing_setting.GetBillingMode(model) == billing_setting.BillingModeTieredExpr || relaysModel && !perCall {
					mode = billing_setting.BillingModeTieredExpr
				}
				isFixedTaskExpr := !overridden && !relaysModel && billingexpr.IsTaskFixedRequestExpr(expression)
				if mode == billing_setting.BillingModeTieredExpr && !isFixedTaskExpr && (!billing_setting.TaskExprCompatible(expression, schema) || !billing_setting.TaskPriceExpr(expression, overridden, relaysModel)) {
					expression = ""
				}
				var scope []string
				if routes := taskGroups[model]; routes != nil {
					scope = append([]string{}, routes[provider.Meta.Key]...)
				}
				pricing.BillingPluginVariants = append(pricing.BillingPluginVariants, PricingPluginVariant{
					EnableGroups: scope,
					PluginKey:    provider.Meta.Key, PluginName: provider.Meta.Name, Icon: provider.Meta.Icon,
					BillingExpr: expression, BillingExprOverridden: overridden, BillingMode: mode,
					BillingUsageSchema: jsplugin.CloneUsageSchema(schema), BillingUsageExamples: jsplugin.CloneUsageExamples(examples),
				})
			}
			// An expression reading u() prices tasks only; ordinary requests
			// reject it.
			pricing.OrdinaryPricing = (relayed || ordinaryChannelModels[model]) && !(tieredModel && billingexpr.UsedVars(pricing.BillingExpr)["u"])
		}
		pricing.contractRoutes = routes[model]
		pricing.sealContract(declarations[model])
		if len(pricing.contractConflicts) > 0 {
			modelSupportEndpointTypes[model] = pricing.SupportedEndpointTypes
		}
		contractIndex[model] = len(pricingMap)
		pricingMap = append(pricingMap, pricing)
	}

	// 刷新缓存映射，供高并发快速查询
	modelEnableGroupsLock.Lock()
	modelEnableGroups = make(map[string][]string)
	modelQuotaTypeMap = make(map[string]int)
	for _, p := range pricingMap {
		modelEnableGroups[p.ModelName] = p.EnableGroup
		modelQuotaTypeMap[p.ModelName] = p.QuotaType
	}
	modelEnableGroupsLock.Unlock()

	lastGetPricingTime = time.Now()
	cacheContractRevision(pricingMap)
	if len(pricingMap) > 0 {
		pricingMap[0].PricingVersion = contractChanges.revision
	}
}

// GetSupportedEndpointMap 返回全局端点到路径的映射
func GetSupportedEndpointMap() map[string]common.EndpointInfo {
	modelSupportEndpointsLock.RLock()
	defer modelSupportEndpointsLock.RUnlock()
	return supportedEndpointMap
}
