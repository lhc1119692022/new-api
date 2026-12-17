import type {
  ProfitChannelCostConfig,
  ProfitChannelPricingMode,
  ProfitRouteCost,
} from '@/features/profit-analytics/types'

import type { ChannelProfitCost } from '../types'

export type CostMode = ProfitChannelPricingMode | 'inherit' | 'at_cost'

export function costMode(
  rule?: ProfitChannelCostConfig,
  isChannel = false
): CostMode {
  if (rule?.pricing_mode) return rule.pricing_mode
  if (rule?.cost_ratio === 0) return 'free'
  if (rule?.cost_ratio === 1) return 'at_cost'
  if (rule?.cost_ratio != null) return 'percent'
  return isChannel ? 'ratio' : 'inherit'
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

export function usesChannelRatio(
  rule?: ProfitChannelCostConfig,
  isChannel = false
) {
  return (
    costMode(rule, isChannel) === 'ratio' &&
    !Object.hasOwn(rule ?? {}, 'platform_value')
  )
}

export function validChannelCostRule(
  rule?: ProfitChannelCostConfig,
  isChannel = false
) {
  if (!rule) return true
  if (isChannel && usesChannelRatio(rule, true)) return true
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
  if (usesChannelRatio(rule, isChannel)) return true
  return sell != null && sell >= 0.0000005 && sell <= 1e8 && buy / sell <= 10
}

export function channelCostPayload(
  draft: ChannelProfitCost | undefined,
  saved: ChannelProfitCost | undefined
): ChannelProfitCost | undefined {
  const original = saved?.default_rule ?? { monthly_fixed_cost: 0, note: '' }
  let rule = draft?.default_rule ?? original
  if (usesChannelRatio(rule, true)) {
    rule = {
      monthly_fixed_cost: rule.monthly_fixed_cost ?? 0,
      note: rule.note ?? '',
    }
  }
  const overrides = draft?.overrides ?? saved?.overrides ?? []
  const changedRules =
    JSON.stringify(rule) !== JSON.stringify(original) ||
    JSON.stringify(overrides) !== JSON.stringify(saved?.overrides ?? [])
  if (!changedRules) return
  return {
    default_rule: rule,
    overrides,
  }
}
