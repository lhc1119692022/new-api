import type {
  ProfitChannelCostConfig,
  ProfitChannelPricingMode,
  ProfitRouteCost,
} from '@/features/profit-analytics/types'

import type { FetchChannelUpstreamRatiosResponse } from '../api'
import type { ChannelPriceList, ChannelProfitCost } from '../types'

export type CostMode = ProfitChannelPricingMode | 'auto' | 'at_cost'

export function costMode(rule?: ProfitChannelCostConfig): CostMode {
  if (rule?.pricing_mode) return rule.pricing_mode
  if (rule?.cost_ratio === 0) return 'free'
  if (rule?.cost_ratio === 1) return 'at_cost'
  return rule?.cost_ratio != null ? 'percent' : 'auto'
}

export function ruleForRoute(
  rules: ProfitRouteCost[],
  model: string,
  group: string
) {
  return (
    rules.find(
      (rule) => rule.model_name === model && rule.use_group === group
    ) ??
    rules.find((rule) => rule.model_name === model && !rule.use_group) ??
    rules.find((rule) => !rule.model_name && rule.use_group === group)
  )
}

export function automaticPriceModels(
  models: string[],
  groups: string[],
  draft?: ChannelProfitCost,
  saved?: ChannelProfitCost
) {
  const settings = draft ?? saved
  if (costMode(settings?.default_rule) !== 'auto') return []
  const overrides = settings?.overrides ?? []
  const shared = saved?.shared_rules ?? []
  return models.filter((model) =>
    groups.some(
      (group) =>
        !ruleForRoute(overrides, model, group) &&
        !ruleForRoute(shared, model, group)
    )
  )
}

export function usesChannelRatio(rule?: ProfitChannelCostConfig) {
  return (
    rule?.pricing_mode === 'ratio' && !Object.hasOwn(rule, 'platform_value')
  )
}

export function fixedChannelPrices(
  saved?: ChannelPriceList
): ChannelPriceList | undefined {
  const fixed = Object.entries(saved?.upstream_prices ?? {}).filter(
    ([, price]) => price.pricing_mode !== 'ratio'
  )
  if (fixed.length || saved?.unsupported_models?.length) {
    return {
      upstream_prices: Object.fromEntries(fixed),
      unsupported_models: saved?.unsupported_models ?? [],
    }
  }
}

export function validChannelCostRule(rule?: ProfitChannelCostConfig) {
  if (!rule) return true
  const {
    pricing_mode: mode,
    upstream_value: buy,
    platform_value: sell,
    cost_ratio: ratio,
  } = rule
  if (mode === 'free') return true
  if (!mode && ratio == null) return true
  if (!mode || mode === 'percent') {
    return ratio != null && ratio >= 0 && ratio <= 10
  }
  if (
    buy == null ||
    !Number.isFinite(buy) ||
    buy < 0 ||
    buy > 1e8 ||
    (buy > 0 && buy < 0.0000005)
  ) {
    return false
  }
  if (
    mode === 'per_request' ||
    mode === 'per_output' ||
    mode === 'per_second'
  ) {
    return true
  }
  if (usesChannelRatio(rule)) return true
  return sell != null && sell >= 0.0000005 && sell <= 1e8 && buy / sell <= 10
}

// A partial lookup can refresh one model while another remains unavailable.
// Only an explicit unsupported result invalidates a previously usable price.
export function changedChannelPrices(
  saved: ChannelPriceList | undefined,
  discovered: FetchChannelUpstreamRatiosResponse['data'],
  automaticModels: Set<string>
): ChannelPriceList | undefined {
  if (!discovered) return
  const incoming = discovered.model_prices ?? {}
  const unsupported = new Set(saved?.unsupported_models)
  const prices = { ...saved?.upstream_prices }
  let changed = false
  for (const [model, price] of Object.entries(incoming)) {
    if (!automaticModels.has(model)) continue
    if (
      unsupported.delete(model) ||
      JSON.stringify(price) !== JSON.stringify(saved?.upstream_prices?.[model])
    ) {
      changed = true
      prices[model] = price
    }
  }
  for (const model of discovered.unsupported_models ?? []) {
    if (!automaticModels.has(model)) continue
    if (!unsupported.has(model) || Object.hasOwn(prices, model)) changed = true
    unsupported.add(model)
    delete prices[model]
  }
  if (changed) {
    return { upstream_prices: prices, unsupported_models: [...unsupported] }
  }
}

export function channelCostPayload(
  draft: ChannelProfitCost | undefined,
  saved: ChannelProfitCost | undefined,
  prices: ChannelPriceList | undefined,
  upstream: string | undefined
): ChannelProfitCost | undefined {
  const original = saved?.default_rule ?? { monthly_fixed_cost: 0, note: '' }
  let rule = draft?.default_rule ?? original
  if (usesChannelRatio(rule) && upstream?.trim()) {
    rule = { ...rule, upstream_value: Number(upstream) }
  }
  const overrides = draft?.overrides ?? saved?.overrides ?? []
  const changedRules =
    JSON.stringify(rule) !== JSON.stringify(original) ||
    JSON.stringify(overrides) !== JSON.stringify(saved?.overrides ?? [])
  if (!changedRules && !prices) return
  return {
    default_rule: rule,
    overrides,
    ...prices,
  }
}
