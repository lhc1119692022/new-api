package billing_setting

import (
	"strings"

	"github.com/QuantumNous/new-api/relaykit/relayconvert/reasoning"
	"github.com/QuantumNous/new-api/setting/model_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	hostreasoning "github.com/QuantumNous/new-api/setting/reasoning"
)

func HasPriceOrRatioEntry(name string) bool {
	formatted := ratio_setting.FormatMatchingModelName(name)
	if _, ok := ratio_setting.GetModelPrice(formatted, false); ok {
		return true
	}
	if ratio_setting.HasConfiguredModelRatio(formatted) {
		return true
	}
	if GetBillingMode(formatted) == BillingModeTieredExpr {
		return true
	}
	return HasGroupBillingExprForModel(name)
}

func ResolveOrdinaryBillingModel(origin string) string {
	var candidates []string
	if !reasoning.ParseModelModifiers(origin).HasModifiers() {
		candidates = append(candidates, origin)
	}
	candidates = append(candidates, hostreasoning.CanonicalBillingModelNames(origin)...)
	base := hostreasoning.BaseModelName(origin)
	if deepSeekBase, _, _, ok := reasoning.ParseDeepSeekV4ThinkingSuffix(base); ok && !model_setting.ShouldPreserveThinkingSuffix(base) {
		candidates = append(candidates, deepSeekBase)
	}
	candidates = append(candidates, base)
	seen := make(map[string]struct{}, len(candidates))
	for _, name := range candidates {
		if name == "" {
			continue
		}
		if _, ok := seen[name]; ok {
			continue
		}
		seen[name] = struct{}{}
		if HasPriceOrRatioEntry(name) {
			return name
		}
	}
	return base
}

func hasDefaultModelBillingConfig(modelName string) bool {
	if _, ok := ratio_setting.GetModelPrice(modelName, false); ok {
		return true
	}
	if _, ok, _ := ratio_setting.GetModelRatio(modelName); ok {
		return true
	}
	if GetBillingMode(modelName) != BillingModeTieredExpr {
		return false
	}
	expr, ok := GetBillingExpr(modelName)
	return ok && strings.TrimSpace(expr) != ""
}

func HasModelBillingConfig(modelName string) bool {
	if hasDefaultModelBillingConfig(modelName) {
		return true
	}
	return HasGroupBillingExprForModel(modelName)
}

func HasModelBillingConfigForGroups(modelName string, groups []string) bool {
	if hasDefaultModelBillingConfig(modelName) {
		return true
	}
	if len(groups) == 0 {
		return HasGroupBillingExprForModel(modelName)
	}
	billingModel := ResolveOrdinaryBillingModel(modelName)
	for _, group := range groups {
		if _, ok := ResolveGroupBillingExpr(group, modelName); ok {
			return true
		}
		if billingModel != "" && billingModel != modelName {
			if _, ok := ResolveGroupBillingExpr(group, billingModel); ok {
				return true
			}
		}
	}
	return false
}
