import type {
  ProfitChannelCostConfig,
  ProfitChannelPricingMode,
  ProfitRouteCost,
} from '@/features/profit-analytics/types'

import type {
  ChannelProfitCost,
  SellingUnit,
  UpstreamModelPrice,
} from '../types'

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

export function referenceCostLabel(tier: string) {
  if (tier === 'reference') return 'Reference image cost'
  if (tier === 'reference_after_first') return 'Reference image cost after the first'
  return undefined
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
  if (rule.image_rates) {
    const prices = Object.values(rule.image_rates)
    return (
      !isChannel &&
      mode === 'per_output' &&
      !rule.video_rates &&
      buy == null &&
      prices.length > 0 &&
      prices.every(
        (price) => Number.isFinite(price) && price > 0 && price <= 1e8
      )
    )
  }
  if (rule.video_rates) {
    const rates = Object.values(rule.video_rates)
    const input = rule.video_rates.input
    if (input || rates.some((rate) => rate.upload_gb != null)) {
      if (
        rates.length !== 1 ||
        mode !== 'per_second' ||
        input?.upload_gb == null ||
        input.with_reference != null ||
        input.input_second != null ||
        input.extra_image != null ||
        input.reference_pending
      ) {
        return false
      }
    }
    return (
      !isChannel &&
      (mode === 'per_request' || mode === 'per_second') &&
      rates.length > 0 &&
      rates.every(({ reference_pending, ...rate }) => {
        if (
          reference_pending &&
          (mode !== 'per_second' ||
            rate.with_reference != null ||
            rate.input_second != null)
        ) {
          return false
        }
        return (
          Number.isFinite(rate.price) &&
          Object.values(rate).every(
            (value) => Number.isFinite(value) && value > 0 && value <= 1e8
          )
        )
      })
    )
  }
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
    mode === 'per_1k_chars' ||
    mode === 'per_second'
  ) {
    return true
  }
  if (usesChannelRatio(rule, isChannel)) return true
  return sell != null && sell >= 0.0000005 && sell <= 1e8 && buy / sell <= 10
}

// Only administrator-confirmed quotes become manual rules. Never derive a
// purchase rate from a selling expression, or silently pick one resolution.
export function quotedChannelCost(
  quote: UpstreamModelPrice,
  unit: SellingUnit,
  usdToLocal: number,
  localCurrency: string,
  confirmedCurrency?: 'CNY' | 'USD'
): ProfitChannelCostConfig | undefined {
  if (quote.pricing_mode !== unit) return
  const currency =
    quote.currency === 'unconfirmed'
      ? confirmedCurrency
      : (quote.currency ?? 'USD')
  if (!currency || (currency !== 'USD' && currency !== localCurrency)) return
  const factor = currency === 'USD' ? usdToLocal : 1
  const rule: ProfitChannelCostConfig = {
    pricing_mode: quote.pricing_mode,
    monthly_fixed_cost: 0,
    note: '',
  }
  if (quote.video_rates) {
    rule.video_rates = Object.fromEntries(
      Object.entries(quote.video_rates).map(([tier, rate]) => [
        tier,
        {
          price: rate.price * factor,
          ...(rate.reference_pending && { reference_pending: true }),
          ...(rate.input_second != null && {
            input_second: rate.input_second * factor,
          }),
          ...(rate.upload_gb != null && {
            upload_gb: rate.upload_gb * factor,
          }),
          ...(rate.with_reference != null && {
            with_reference: rate.with_reference * factor,
          }),
          ...(rate.extra_image != null && {
            extra_image: rate.extra_image * factor,
          }),
        },
      ])
    )
  } else {
    rule.upstream_value = quote.upstream_value * factor
  }
  return validChannelCostRule(rule) ? rule : undefined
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
