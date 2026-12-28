package controller

import (
	"math"
	"reflect"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/pkg/perf_metrics"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/expr-lang/expr/ast"
	"github.com/expr-lang/expr/parser"
)

// Public token rates are scaled when attributing usage to the channel.
// Fixed unit prices are independent of that multiplier.
type upstreamPricingItem struct {
	ModelName            string                  `json:"model_name"`
	EnableGroups         []string                `json:"enable_groups"`
	SupportedEndpoints   []constant.EndpointType `json:"supported_endpoint_types"`
	PriceUnconfigured    bool                    `json:"price_unconfigured"`
	QuotaType            *int                    `json:"quota_type"`
	ModelPrice           *float64                `json:"model_price"`
	ModelRatio           *float64                `json:"model_ratio"`
	CompletionRatio      *float64                `json:"completion_ratio"`
	CacheRatio           *float64                `json:"cache_ratio"`
	CreateCacheRatio     *float64                `json:"create_cache_ratio"`
	ImageRatio           *float64                `json:"image_ratio"`
	AudioRatio           *float64                `json:"audio_ratio"`
	AudioCompletionRatio *float64                `json:"audio_completion_ratio"`
	BillingMode          string                  `json:"billing_mode"`
	BillingExpr          string                  `json:"billing_expr"`
	GroupBillingExprs    map[string]string       `json:"group_billing_exprs"`
	BillingGroupExpr     map[string]string       `json:"billing_group_expr"`
	PluginVariants       []common.RawMessage     `json:"billing_plugin_variants"`
	PriceUnit            string                  `json:"price_unit"`
	BillingUnit          string                  `json:"billing_unit"`
	BillingUnits         map[string]string       `json:"billing_units"`
	DimensionPrices      common.RawMessage       `json:"dimension_prices"`
	Currency             string                  `json:"currency"`
	PriceCurrency        string                  `json:"price_currency"`
	CurrencyCode         string                  `json:"currency_code"`
	Price                common.RawMessage       `json:"price"`
	GroupPrices          common.RawMessage       `json:"group_prices"`
	GroupModelPrices     common.RawMessage       `json:"group_model_prices"`
	GroupQualityPrices   common.RawMessage       `json:"group_quality_prices"`
	DurationPrices       common.RawMessage       `json:"duration_prices"`
	ResolutionPrices     common.RawMessage       `json:"resolution_prices"`
	VideoPerSecond       common.RawMessage       `json:"video_per_second_pricing"`
	Description          string                  `json:"description"`
}

// Keep the public list indexed for the duration of a sync. Decode the full
// pricing records only for models actually used by the selected channels.
func (catalog *upstreamPricingCatalog) indexModelPrices(data common.RawMessage) bool {
	switch common.GetJsonType(data) {
	case "array":
		var rows []common.RawMessage
		if common.Unmarshal(data, &rows) != nil {
			return false
		}
		catalog.rows = make(map[string][]common.RawMessage)
		for _, raw := range rows {
			var key struct {
				Name string `json:"model_name"`
			}
			if common.Unmarshal(raw, &key) == nil && key.Name != "" {
				catalog.rows[key.Name] = append(catalog.rows[key.Name], raw)
			}
		}
		return len(catalog.rows) > 0
	case "object":
		// /api/ratio_config publishes a separate map for each price field.
		var fields map[string]map[string]common.RawMessage
		if common.Unmarshal(data, &fields) != nil {
			return false
		}
		for _, field := range pricingSyncFields {
			if len(fields[field]) > 0 {
				catalog.fields = fields
				return true
			}
		}
	}
	return false
}

func (item upstreamPricingItem) supportsGroup(group string) bool {
	return group == "" || len(item.EnableGroups) == 0 ||
		slices.Contains(item.EnableGroups, group) || slices.Contains(item.EnableGroups, "all")
}

// The second return value means a record exists; invalid or ambiguous
// records are kept distinct from lookup misses for the operator to review.
func (catalog upstreamPricingCatalog) item(name, group string) (upstreamPricingItem, bool) {
	var item upstreamPricingItem
	if catalog.fields != nil {
		row := make(map[string]common.RawMessage)
		for _, field := range pricingSyncFields {
			if raw, found := catalog.fields[field][name]; found {
				row[field] = raw
			}
		}
		if len(row) == 0 {
			return item, false
		}
		raw, err := common.Marshal(row)
		if err != nil || common.Unmarshal(raw, &item) != nil {
			return upstreamPricingItem{}, true
		}
		item.ModelName = name
		// The config export retains inactive token settings behind a
		// per-request price. The public list identifies the active mode.
		if item.ModelPrice != nil {
			item.ModelRatio = nil
		}
		return item, true
	}
	found := false
	for _, raw := range catalog.rows[name] {
		var candidate upstreamPricingItem
		if common.Unmarshal(raw, &candidate) != nil {
			return upstreamPricingItem{}, true
		}
		if !candidate.supportsGroup(group) {
			continue
		}
		if found {
			return upstreamPricingItem{}, true
		}
		item, found = candidate, true
	}
	return item, found
}

func (catalog upstreamPricingCatalog) discoverChannelPrices(req fetchChannelUpstreamRatiosRequest) model.ChannelPriceList {
	result := model.ChannelPriceList{UpstreamPrices: map[string]operation_setting.UpstreamModelPrice{}, UnsupportedModels: []string{}}
	if catalog.rows == nil && catalog.fields == nil && catalog.plaza == nil {
		return result
	}
	group := ""
	if req.UpstreamGroupName != nil {
		group = strings.TrimSpace(*req.UpstreamGroupName)
	}
	selection := req.selection
	for _, name := range normalizeModelNames(req.Models) {
		if selection != nil && selection.priority != 0 && selection.priorities[name] != selection.priority {
			continue
		}
		upstream, cyclic := model.FollowChannelModelMapping(req.ModelMapping, name)
		if cyclic {
			result.UnsupportedModels = append(result.UnsupportedModels, name)
			continue
		}
		if selection != nil && (selection.excludes(name, group) || selection.excludes(upstream, group)) {
			continue
		}
		price, found, ok := catalog.lookupPrice(upstream, group, req.UpstreamGroupRatio)
		// A default unit price or a ratio export is not a substitute for a
		// missing schedule at a site with currency or tier-dependent billing.
		deal808 := strings.HasPrefix(catalog.source, videoCatalog808) && is808VideoDeal(upstream)
		if found && (deal808 || !ok || price.PricingMode != operation_setting.ProfitPricingModeRatio) && requiresVideoSchedule(catalog.source) {
			item, _ := catalog.item(upstream, group)
			if !deal808 && catalog.source == videoCatalog808+"pricing" && strings.HasPrefix(upstream, "kivo-") {
				price, ok = catalog.kivoInputQuote(item, group)
			} else {
				price, ok = item.videoQuote(catalog.source, group, name)
			}
		}
		if !found {
			continue
		}
		if ok && selection != nil && catalog.rows != nil {
			item, _ := catalog.item(upstream, group)
			ok = item.confirmsGroupPrice(group, price)
		}
		if !ok {
			result.UnsupportedModels = append(result.UnsupportedModels, name)
			continue
		}
		result.UpstreamPrices[name] = price
	}
	slices.Sort(result.UnsupportedModels)
	return result
}

type upstreamModelCandidate struct {
	Model        string `json:"model"`
	PricePending bool   `json:"price_pending"`
}

// Preflight only the public list for a concrete purchase group. Neither a
// ratio export nor a different group's offer proves the model is available.
// The result deliberately omits purchase names, IDs and private price data.
func (catalog upstreamPricingCatalog) preflightChannelModels(req fetchChannelUpstreamRatiosRequest, approvedIDs map[string]string) []upstreamModelCandidate {
	if catalog.rows == nil || catalog.fields != nil || catalog.plaza != nil || req.UpstreamGroupName == nil {
		return nil
	}
	group := strings.TrimSpace(*req.UpstreamGroupName)
	if group == "" || group == "all" || group == "auto" {
		return nil
	}
	// The public namespace is ASCII-folded, even for an ID outside the
	// proposal. Never re-publish it under a case variant.
	ids := make(map[string]string, len(catalog.rows))
	for id := range catalog.rows {
		fold := jsplugin.ASCIIFold(id)
		if _, collision := ids[fold]; collision {
			ids[fold] = ""
		} else {
			ids[fold] = id
		}
	}
	if req.selection == nil {
		req.selection = &upstreamPriceSelection{}
	}
	mapping := req.ModelMapping
	names := normalizeModelNames(req.Models)
	req.Models = nil
	req.ModelMapping = make(map[string]string)
	for _, name := range names {
		target, ok := model.ResolveTaskModelAlias(nil, name, mapping, approvedIDs)
		if !ok || ids[jsplugin.ASCIIFold(target.PreflightUpstreamID)] != target.PreflightUpstreamID {
			continue
		}
		if _, private := ids[jsplugin.ASCIIFold(name)]; private {
			continue
		}
		req.Models = append(req.Models, target.Alias)
		req.ModelMapping[target.Alias] = target.PreflightUpstreamID
	}
	list := catalog.discoverChannelPrices(req)
	var candidates []upstreamModelCandidate
	for _, name := range req.Models {
		_, quoted := list.UpstreamPrices[name]
		if !quoted {
			if !slices.Contains(list.UnsupportedModels, name) {
				continue
			}
			// An invalid price can fail decoding before item checks the
			// group. Keep it pending only for a unique, eligible offer.
			matches := 0
			for _, raw := range catalog.rows[req.ModelMapping[name]] {
				var scope struct {
					EnableGroups []string `json:"enable_groups"`
				}
				if common.Unmarshal(raw, &scope) != nil {
					matches = 0
					break
				}
				item := upstreamPricingItem{EnableGroups: scope.EnableGroups}
				if item.supportsGroup(group) {
					matches++
				}
			}
			if matches != 1 {
				continue
			}
		}
		candidates = append(candidates, upstreamModelCandidate{Model: name, PricePending: !quoted})
	}
	return candidates
}

// Do not accept the headline price for a group- or quality-tiered image.
// Only a single matching default in both tables confirms a flat quote.
func (item upstreamPricingItem) confirmsGroupPrice(group string, price operation_setting.UpstreamModelPrice) bool {
	if len(item.GroupModelPrices) == 0 && len(item.GroupQualityPrices) == 0 {
		return true
	}
	var prices map[string]*float64
	var qualities map[string]map[string]*float64
	if price.PricingMode != operation_setting.ProfitPricingModeOutput || common.Unmarshal(item.GroupModelPrices, &prices) != nil || common.Unmarshal(item.GroupQualityPrices, &qualities) != nil {
		return false
	}
	flat, tiers := prices[group], qualities[group]
	return flat != nil && *flat == price.UpstreamValue && len(tiers) == 1 && tiers["default"] != nil && *tiers["default"] == *flat
}

func (catalog upstreamPricingCatalog) lookupPrice(name, group string, ratio *float64) (operation_setting.UpstreamModelPrice, bool, bool) {
	if catalog.source == videoCatalogYY2 {
		return catalog.yy2VideoQuote(name, group)
	}
	if catalog.plaza != nil {
		return catalog.plazaPrice(name, group, ratio)
	}
	item, found := catalog.item(name, group)
	if found && group == "" && ratio != nil && (len(item.GroupBillingExprs) > 0 || len(item.BillingGroupExpr) > 0) {
		// A matching multiplier can identify a metered tier. It cannot
		// disambiguate purchase prices billed by request, output or second.
		var matched string
		for _, option := range catalog.groups {
			if !nearlyEqual(option.Ratio, *ratio) || !item.supportsGroup(option.Group) {
				continue
			}
			if matched != "" {
				return operation_setting.UpstreamModelPrice{}, true, false
			}
			matched = option.Group
		}
		price, valid := item.price(matched, catalog.source)
		return price, true, valid && price.PricingMode == operation_setting.ProfitPricingModeRatio
	}
	price, valid := item.price(group, catalog.source)
	return price, found, valid
}

func (item upstreamPricingItem) price(group string, source ...string) (operation_setting.UpstreamModelPrice, bool) {
	if len(source) == 1 && (source[0] == holoCatalog || source[0] == holoAccountCatalog) {
		return item.holoPrice(group, source[0] == holoAccountCatalog)
	}
	price, ok := item.basePrice(group)
	if !ok {
		return price, false
	}
	// One channel price is safe only if every provider charges the same
	// amount in the same units, including all token lanes and tiers.
	for _, raw := range item.PluginVariants {
		var variant upstreamPricingItem
		if common.Unmarshal(raw, &variant) != nil || len(variant.PluginVariants) != 0 || variant.PriceUnconfigured {
			return price, false
		}
		variant.ModelName = item.ModelName
		other, valid := variant.basePrice(group)
		if !valid || !reflect.DeepEqual(price, other) {
			return price, false
		}
	}
	return price, true
}

func (item upstreamPricingItem) basePrice(group string) (operation_setting.UpstreamModelPrice, bool) {
	var price operation_setting.UpstreamModelPrice
	for _, currency := range []string{item.Currency, item.PriceCurrency, item.CurrencyCode} {
		if code := strings.TrimSpace(currency); code != "" && !strings.EqualFold(code, "USD") {
			return price, false
		}
	}
	// A separate price schedule can change both the currency and the unit
	// charged. Never substitute a flat model_price for such a schedule.
	for _, schedule := range []common.RawMessage{item.Price, item.GroupPrices, item.DurationPrices, item.ResolutionPrices, item.VideoPerSecond, item.DimensionPrices} {
		switch strings.TrimSpace(string(schedule)) {
		case "", "null", "{}", "[]":
		default:
			return price, false
		}
	}
	if group == "" && (len(item.GroupBillingExprs) > 0 || len(item.BillingGroupExpr) > 0) {
		return price, false
	}
	expression, override := item.GroupBillingExprs[group]
	if alternate, found := item.BillingGroupExpr[group]; found {
		if override && strings.TrimSpace(alternate) != strings.TrimSpace(expression) {
			return price, false
		}
		expression, override = alternate, true
	}
	if !override {
		expression = item.BillingExpr
	}
	unit := strings.ToLower(strings.TrimSpace(item.PriceUnit))
	switch {
	case override || item.BillingMode == billing_setting.BillingModeTieredExpr:
		var ok bool
		price, ok = expressionUpstreamPrice(expression)
		if !ok {
			return price, false
		}
	case item.PriceUnconfigured || (item.BillingMode != "" && item.BillingMode != billing_setting.BillingModeRatio):
		return price, false
	case item.QuotaType == nil && item.ModelPrice != nil && item.ModelRatio != nil:
		return price, false
	case item.QuotaType != nil && *item.QuotaType == 2 && unit == "second" && item.ModelPrice != nil:
		price.PricingMode = operation_setting.ProfitPricingModeSecond
		price.UpstreamValue = *item.ModelPrice
	case item.ModelPrice != nil && (item.QuotaType == nil || *item.QuotaType == 1):
		price.PricingMode = item.fixedPriceMode(unit)
		price.UpstreamValue = *item.ModelPrice
	case item.ModelRatio != nil && (item.QuotaType == nil || *item.QuotaType == 0):
		if item.AudioRatio != nil || item.AudioCompletionRatio != nil || (unit != "" && unit != "token") {
			return price, false
		}
		// New API's unconfigured ratio fallback, also flagged by ratio sync.
		if item.CompletionRatio != nil && nearlyEqual(*item.ModelRatio, 37.5) && nearlyEqual(*item.CompletionRatio, 1) {
			return price, false
		}
		price.PricingMode = operation_setting.ProfitPricingModeRatio
		price.UpstreamValue = *item.ModelRatio
		price.CompletionRatio = item.CompletionRatio
		price.CacheRatio = item.CacheRatio
		price.CacheCreationRatio = item.CreateCacheRatio
		price.ImageRatio = item.ImageRatio
	default:
		return price, false
	}
	price.UpstreamModel = item.ModelName
	if price.LongContext != nil {
		price.LongContext.UpstreamModel = item.ModelName
	}
	return price, price.Validate() == nil
}

// Legacy video catalogs can use the same numeric field for a request or a
// second. An empty mode fails validation and keeps the price pending.
func (item upstreamPricingItem) fixedPriceMode(unit string) string {
	switch unit {
	case "request":
		return operation_setting.ProfitPricingModeRequest
	case "image":
		return operation_setting.ProfitPricingModeOutput
	case "":
	default:
		return ""
	}
	for _, endpoint := range item.SupportedEndpoints {
		if strings.Contains(strings.ToLower(string(endpoint)), "video") {
			return ""
		}
	}
	if common.IsImageGenerationModel(item.ModelName) || slices.Contains(item.SupportedEndpoints, constant.EndpointTypeImageGeneration) {
		return operation_setting.ProfitPricingModeOutput
	}
	if perfmetrics.ClassifyModelKind(item.ModelName) == perfmetrics.ModelKindVideo {
		return ""
	}
	return operation_setting.ProfitPricingModeRequest
}

// Inspect a small allowlist of literal shapes. Never evaluate upstream code,
// infer prices from tier names or sample one branch of a conditional.
func expressionUpstreamPrice(expression string) (operation_setting.UpstreamModelPrice, bool) {
	var price operation_setting.UpstreamModelPrice
	version, body := billingexpr.ParseExprVersion(strings.TrimSpace(expression))
	if version != 1 || len(body) == 0 || len(body) > 2048 {
		return price, false
	}
	tree, err := parser.Parse(body)
	if err != nil {
		return price, false
	}
	node := tree.Node
	if boundary, ok := node.(*ast.ConditionalNode); ok {
		condition, valid := boundary.Cond.(*ast.BinaryNode)
		if !boundary.Ternary || !valid || condition.Operator != "<=" {
			return price, false
		}
		variable, named := condition.Left.(*ast.IdentifierNode)
		threshold, integer := condition.Right.(*ast.IntegerNode)
		if !named || variable.Value != "len" || !integer || threshold.Value <= 0 {
			return price, false
		}
		short := upstreamTokenRates(upstreamTierBody(boundary.Exp1))
		long := upstreamTokenRates(upstreamTierBody(boundary.Exp2))
		if short == nil || len(short) != len(long) {
			return price, false
		}
		// The runtime normalizes token lanes across the whole expression.
		// Different variable sets cannot be priced as two independent leaves.
		for lane := range short {
			if _, present := long[lane]; !present {
				return price, false
			}
		}
		price = short.price()
		next := long.price()
		price.AboveTokens = threshold.Value
		price.LongContext = &next
		return price, true
	}
	if times, ok := node.(*ast.BinaryNode); ok && times.Operator == "*" {
		if count, ok := times.Right.(*ast.IdentifierNode); ok {
			switch count.Value {
			case "image_count":
				price.PricingMode = operation_setting.ProfitPricingModeOutput
				node = times.Left
			case "video_seconds":
				price.PricingMode = operation_setting.ProfitPricingModeSecond
				node = times.Left
			}
		}
	}
	if _, ok := node.(*ast.CallNode); ok {
		node = upstreamTierBody(node)
		if fixed, ok := node.(*ast.CallNode); ok {
			fn, named := fixed.Callee.(*ast.IdentifierNode)
			if !named || fn.Value != "fixed" || len(fixed.Arguments) != 1 {
				return price, false
			}
			if price.PricingMode == "" {
				price.PricingMode = operation_setting.ProfitPricingModeRequest
			}
			price.UpstreamValue, ok = upstreamPriceLiteral(fixed.Arguments[0])
			return price, ok
		}
		if product, ok := node.(*ast.BinaryNode); ok && product.Operator == "*" && price.PricingMode == "" {
			if mode := upstreamTaskMode(product.Left); mode != "" {
				price.PricingMode = mode
				price.UpstreamValue, ok = upstreamPriceLiteral(product.Right)
				return price, ok
			}
		}
	}
	rates := upstreamTokenRates(node)
	if price.PricingMode != "" || rates == nil {
		return price, false
	}
	return rates.price(), true
}

func upstreamTaskMode(node ast.Node) string {
	usage, ok := node.(*ast.CallNode)
	if !ok || len(usage.Arguments) != 1 {
		return ""
	}
	fn, named := usage.Callee.(*ast.IdentifierNode)
	field, literal := usage.Arguments[0].(*ast.StringNode)
	if !named || fn.Value != "u" || !literal {
		return ""
	}
	switch field.Value {
	case "calls":
		return operation_setting.ProfitPricingModeRequest
	case "image_count":
		return operation_setting.ProfitPricingModeOutput
	case "seconds":
		return operation_setting.ProfitPricingModeSecond
	}
	return ""
}

func upstreamTierBody(node ast.Node) ast.Node {
	tier, ok := node.(*ast.CallNode)
	if !ok || len(tier.Arguments) != 2 {
		return nil
	}
	name, named := tier.Callee.(*ast.IdentifierNode)
	_, literal := tier.Arguments[0].(*ast.StringNode)
	if !named || name.Value != "tier" || !literal {
		return nil
	}
	return tier.Arguments[1]
}

type upstreamRates map[string]float64

// Only sums of literal token coefficients can be stored losslessly. A bare
// variable is shorthand for a coefficient of one USD per million.
func upstreamTokenRates(node ast.Node) upstreamRates {
	rates := make(upstreamRates)
	for {
		term := node
		sum, more := node.(*ast.BinaryNode)
		more = more && sum.Operator == "+"
		if more {
			term, node = sum.Right, sum.Left
		}
		amount := 1.0
		if product, ok := term.(*ast.BinaryNode); ok {
			if product.Operator != "*" {
				return nil
			}
			amount, ok = upstreamPriceLiteral(product.Right)
			if !ok {
				return nil
			}
			term = product.Left
		}
		variable, ok := term.(*ast.IdentifierNode)
		if !ok || !slices.Contains([]string{"p", "c", "cr", "cc", "cc1h", "cc12h", "img", "img_o", "img_cr"}, variable.Value) {
			return nil
		}
		if _, duplicate := rates[variable.Value]; duplicate {
			return nil
		}
		rates[variable.Value] = amount
		if !more {
			break
		}
	}
	if rates["p"] <= 0 {
		return nil
	}
	return rates
}

func (rates upstreamRates) price() operation_setting.UpstreamModelPrice {
	base := rates["p"]
	ratio := func(lane string) *float64 {
		value, exists := rates[lane]
		if !exists {
			return nil
		}
		factor := value / base
		return &factor
	}
	// The upstream convention is $2 per million for model_ratio=1. An omitted
	// cache read or ordinary write remains in prompt tokens at the base price.
	completion := rates["c"] / base
	read, create := 1.0, 1.0
	if value, ok := rates["cr"]; ok {
		read = value / base
	}
	if value, ok := rates["cc"]; ok {
		create = value / base
	}
	return operation_setting.UpstreamModelPrice{
		PricingMode:        operation_setting.ProfitPricingModeRatio,
		UpstreamValue:      base / 2,
		CompletionRatio:    &completion,
		CacheRatio:         &read,
		CacheCreationRatio: &create,
		CacheHourRatio:     ratio("cc1h"),
		CacheLongRatio:     ratio("cc12h"),
		ImageRatio:         ratio("img"),
		ImageOutputRatio:   ratio("img_o"),
		ImageCacheRatio:    ratio("img_cr"),
	}
}

func upstreamPriceLiteral(node ast.Node) (float64, bool) {
	switch value := node.(type) {
	case *ast.FloatNode:
		return value.Value, value.Value >= 0 && !math.IsInf(value.Value, 0)
	case *ast.IntegerNode:
		return float64(value.Value), value.Value >= 0
	}
	return 0, false
}
