package model

import (
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

const splitOrderOption = "model_square_setting.sort_models"

// A split is not a rename: retain the original product and its prices for
// existing orders. Never grant the new product to a restricted key implicitly.
func prepareSplitOptions(products map[string]*contractSplitProduct, values map[string]map[string]any, options []Option, docs console_setting.DocsConfig, plan *ContractSplitPlan, g *jsplugin.RoutingGeneration) (map[string]any, error) {
	writes := map[string]any{}
	bySource := map[string][]*contractSplitProduct{}
	var costs []operation_setting.ProfitRouteCost
	for _, option := range options {
		if option.Key == profitRouteKey && common.UnmarshalJsonStr(option.Value, &costs) != nil {
			return nil, errors.New("invalid procurement rules")
		}
	}
	for _, target := range slices.Sorted(maps.Keys(products)) {
		p := products[target]
		source := p.source
		if source != target {
			bySource[source] = append(bySource[source], p)
		}
		if source != target && len(modelPricingValues(values, p.target)) != 0 {
			return nil, fmt.Errorf("target pricing already exists for %s", p.target)
		}
		draft := modelPricingValues(values, source)
		const mode = "billing_setting.billing_mode"
		const expr = "billing_setting.billing_expr"
		if draft[mode] == "tiered_expr" || draft[mode] == nil && draft["ModelRatio"] == nil && draft["ModelPrice"] == nil {
			if builtin, ok := billing_setting.GetBuiltinBillingExpr(source); ok {
				draft[mode] = "tiered_expr"
				if draft[expr] == nil {
					draft[expr] = builtin
				}
			}
		}
		for k, scope := range map[string]map[string]bool{billing_setting.GroupBillingExprOption: p.groups, billing_setting.PluginBillingExprOption: p.plugins} {
			entries, _ := draft[k].(map[string]any)
			maps.DeleteFunc(entries, func(key string, _ any) bool { return !scope[key] })
			if len(entries) == 0 {
				delete(draft, k)
			}
		}
		if spec := splitProducts[p.offer]; spec.ReferenceCost > 0 {
			groupExprs := map[string]any{}
			var low, high float64
			for _, row := range p.after {
				i := slices.IndexFunc(costs, func(r operation_setting.ProfitRouteCost) bool {
					return r.ModelName == source && r.ChannelID == row.channelID && r.UseGroup == row.Group
				})
				if i < 0 || costs[i].PricingMode != operation_setting.ProfitPricingModeOutput {
					return nil, fmt.Errorf("missing per-output cost for %s channel %d", source, row.channelID)
				}
				// Preserve the two measured output rates. Other valid sizes use the
				// upper tariff until the supplier publishes a separate 1.5K band.
				basis := SellingCostBasis{NetFraction: 1, TargetMargin: 0.09, Precision: common.GetPointer(3), ImageQuote: costs[i].ImageRates}
				ch := &Channel{Id: row.channelID}
				for _, tier := range []string{"1k", "2k"} {
					if basis.ImageQuote[tier] <= 0 {
						return nil, fmt.Errorf("missing %s cost for %s", tier, source)
					}
					event := UpstreamCostEvent{ChannelID: row.channelID, ModelName: source, UseGroup: row.Group, OtherJSON: `{"image_count":1,"reference_image_count":0,"matched_tier":"` + tier + `"}`}
					quote, ok := CalculateChannelUpstreamCostCNY(ch, event, basis)
					if !ok {
						return nil, fmt.Errorf("cannot calculate selling floor for %s", source)
					}
					if tier == "1k" {
						low = max(low, quote, spec.MinPrice1K)
					} else {
						high = max(high, quote, spec.MinPrice2K)
					}
				}
			}
			if low <= 0 || high < low || spec.Limits.ReferenceImagePrice < common.RoundUpSellingPrice(spec.ReferenceCost/0.91, 3) {
				return nil, fmt.Errorf("review image tariff for %s", target)
			}
			sizes, err := common.Marshal(transferStandardSizes)
			if err != nil {
				return nil, err
			}
			price := fmt.Sprintf(`(param("size") in %s ? tier("1k", fixed(%.3f)) : tier("2k", fixed(%.3f))) * image_count`, sizes, low, high)
			for group := range p.groups {
				groupExprs[group] = price
			}
			draft = PricingValues{mode: "tiered_expr", expr: price, billing_setting.GroupBillingExprOption: groupExprs}
			if plan.ImagePrices == nil {
				plan.ImagePrices = map[string]map[string]float64{}
			}
			plan.ImagePrices[target] = map[string]float64{"1k": low, "other": high, "reference": spec.Limits.ReferenceImagePrice, "free_references": float64(spec.Limits.FreeReferenceImages)}
		}
		groupPrices, _ := draft[billing_setting.GroupBillingExprOption].(map[string]any)
		pluginPrices, _ := draft[billing_setting.PluginBillingExprOption].(map[string]any)
		for _, row := range p.after {
			raw, providerOverride := pluginPrices[row.plugin]
			if raw == nil {
				raw = groupPrices[row.Group]
			}
			if raw == nil && draft[mode] == "tiered_expr" {
				raw = draft[expr]
			}
			if raw == nil {
				if draft[mode] == "tiered_expr" || draft["ModelPrice"] == nil && (row.plugin != "" || draft["ModelRatio"] == nil) {
					return nil, fmt.Errorf("missing selling price for %s in %s", source, row.Group)
				}
				continue
			}
			price, ok := raw.(string)
			if !ok || strings.TrimSpace(price) == "" {
				return nil, fmt.Errorf("invalid selling price for %s", source)
			}
			if _, err := billingexpr.CompileFromCache(price); err != nil {
				return nil, fmt.Errorf("invalid expression for %s", source)
			}
			if row.plugin != "" && (providerOverride || !billingexpr.IsTaskFixedRequestExpr(price)) {
				plugin, ok := g.Get(row.plugin)
				if !ok {
					return nil, fmt.Errorf("no active decoder for %s", p.target)
				}
				schema, _ := plugin.Meta.UsageForModel(p.target)
				if !billing_setting.TaskExprCompatible(price, schema) || !billing_setting.TaskPriceExpr(price, providerOverride, plugin.Meta.RelaysModel(p.target)) {
					return nil, fmt.Errorf("incompatible task price for %s", p.target)
				}
			}
		}
		if p.source == p.target {
			// Do not clone or replace the model-wide defaults for an isolated group.
			for group, price := range groupPrices {
				key := billing_setting.GroupBillingExprKey(group, p.source)
				if values[billing_setting.GroupBillingExprOption][key] != price {
					values[billing_setting.GroupBillingExprOption][key] = price
					writes[billing_setting.GroupBillingExprOption] = values[billing_setting.GroupBillingExprOption]
				}
			}
			continue
		}
		replaceModelPricing(values, p.target, draft)
		for key := range draft {
			writes[key] = values[key]
		}
	}
	for _, option := range options {
		switch option.Key {
		case console_setting.CreationPresetsOption:
			if strings.TrimSpace(option.Value) == "" {
				continue
			}
			presets, err := console_setting.ParseCreationPresets(option.Value)
			if err != nil {
				return nil, err
			}
			for _, preset := range presets {
				name, _ := preset["model"].(string)
				id, _ := preset["id"].(string)
				if len(bySource[name]) > 0 {
					plan.ReviewPresets = append(plan.ReviewPresets, id)
				}
			}
		case console_setting.DocsConfigOption:
			original := len(docs.ModelOverrides)
			for _, target := range slices.Sorted(maps.Keys(products)) {
				p := products[target]
				if p.source == p.target {
					continue
				}
				if slices.ContainsFunc(docs.ModelOverrides, func(d console_setting.DocsModelOverride) bool { return d.ModelID == p.target }) {
					return nil, fmt.Errorf("target docs already exist for %s", p.target)
				}
				// Free-form examples may mention full-only inputs. Copy only the
				// structured constraints and visibility used to compile this route.
				if p.doc.Capabilities != nil || p.doc.Hidden || len(p.doc.Variants) > 0 {
					docs.ModelOverrides = append(docs.ModelOverrides, console_setting.DocsModelOverride{ModelID: p.target, Hidden: p.doc.Hidden, Capabilities: p.doc.Capabilities, Variants: p.doc.Variants})
				}
			}
			if len(docs.ModelOverrides) > original {
				encoded, err := common.Marshal(docs)
				if err != nil {
					return nil, err
				}
				if _, err := console_setting.ParseDocsConfig(string(encoded)); err != nil {
					return nil, err
				}
				writes[option.Key] = docs
			}
		case splitOrderOption:
			var ids []string
			if err := common.UnmarshalJsonStr(option.Value, &ids); err != nil {
				return nil, err
			}
			var next []string
			for _, id := range ids {
				next = append(next, id)
				for _, p := range bySource[id] {
					if !slices.Contains(ids, p.target) {
						next = append(next, p.target)
					}
				}
			}
			if len(next) != len(ids) {
				writes[option.Key] = next
			}
		case console_setting.OfficialModelPricesOption:
			var refs map[string]common.RawMessage
			if err := common.UnmarshalJsonStr(option.Value, &refs); err != nil {
				return nil, err
			}
			for _, p := range products {
				if p.source == p.target {
					continue
				}
				if v, ok := refs[p.source]; ok {
					if _, exists := refs[p.target]; exists {
						return nil, fmt.Errorf("target reference price already exists for %s", p.target)
					}
					refs[p.target] = v
					writes[option.Key] = refs
				}
			}
		case profitRouteKey:
			var rows []map[string]common.RawMessage
			if err := common.UnmarshalJsonStr(option.Value, &rows); err != nil {
				return nil, err
			}
			changed := false
			seen := map[ProfitRoute]bool{}
			for _, raw := range rows {
				var route ProfitRoute
				for k, dest := range map[string]any{"channel_id": &route.ChannelID, "model_name": &route.ModelName, "use_group": &route.UseGroup} {
					if v, ok := raw[k]; ok && common.Unmarshal(v, dest) != nil {
						return nil, errors.New("invalid procurement rule")
					}
				}
				if seen[route] {
					return nil, errors.New("conflicting procurement rules")
				}
				seen[route] = true
				p := products[route.ModelName]
				clone := raw
				if p == nil || p.source != p.target || !slices.ContainsFunc(p.after, func(r contractRoute) bool { return r.channelID == route.ChannelID && r.Group == route.UseGroup }) {
					matches := bySource[route.ModelName]
					i := slices.IndexFunc(matches, func(product *contractSplitProduct) bool { return product.channels[route.ChannelID] })
					if i < 0 {
						continue
					}
					p = matches[i]
					route.ModelName = p.target
					if seen[route] {
						return nil, errors.New("target procurement rule exists")
					}
					seen[route] = true
					clone = maps.Clone(raw)
					encoded, err := common.Marshal(p.target)
					if err != nil {
						return nil, err
					}
					clone["model_name"] = encoded
				}
				if spec := splitProducts[p.offer]; spec.ReferenceCost > 0 {
					var rates operation_setting.ImageRates
					if common.Unmarshal(raw["image_rates"], &rates) != nil || rates["1k"] <= 0 || rates["2k"] <= 0 {
						return nil, fmt.Errorf("invalid transfer cost for %s", p.target)
					}
					key := "reference"
					if spec.Limits.FreeReferenceImages == 1 {
						key = "reference_after_first"
					}
					if p.source == p.target && rates[key] == spec.ReferenceCost && (rates["reference"] == 0 || rates["reference_after_first"] == 0) {
						continue
					}
					if rates["reference"] != 0 || rates["reference_after_first"] != 0 {
						return nil, fmt.Errorf("review existing input costs for %s", p.target)
					}
					rates[key] = spec.ReferenceCost
					var err error
					clone["image_rates"], err = common.Marshal(rates)
					if err != nil {
						return nil, err
					}
					if p.source != p.target {
						delete(clone, "note")
					}
				}
				changed = true
				if p.source != p.target {
					rows = append(rows, clone)
				}
			}
			if changed {
				writes[option.Key] = rows
			}
		}
	}
	return writes, nil
}
