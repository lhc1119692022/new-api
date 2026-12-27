import { EXCLUDED_GROUPS, FILTER_ALL } from '@/features/pricing/constants'
import type { ParsedTier } from '@/features/pricing/lib/billing-expr'
import { getDynamicPricingSummary } from '@/features/pricing/lib/dynamic-price'
import { withGroupPricing } from '@/features/pricing/lib/group-pricing'
import { isTokenBasedModel } from '@/features/pricing/lib/model-helpers'
import {
  getOfficialPriceCurrency,
  type OfficialPriceCurrency,
} from '@/features/pricing/lib/official-price'
import { withBasePricing } from '@/features/pricing/lib/plugin-pricing'
import { calculateTokenPrice } from '@/features/pricing/lib/price'
import type { ModelOrder, PricingModel } from '@/features/pricing/types'

export interface CatalogQuote {
  modelName: string
  group: string
  groupRatio: number
  baseUsd: number
  inputUsd: number
}

export interface BillingCompareGroup {
  name: string
  desc: string
  ratio: number
  modelCount: number
  officialCurrency: OfficialPriceCurrency | 'mixed'
}

export interface BillingCompareRow {
  model: PricingModel
  modelName: string
  iconKey?: string
  yourInputUsd: number
  yourOutputUsd: number
  yourCacheUsd: number | null
  officialInputUsd: number
  officialOutputUsd: number
  officialCacheUsd: number | null
  officialCurrency: OfficialPriceCurrency
  usesPublisherOfficialPrice: boolean
  officialSourceUrl?: string
  savingsPercent: number | null
  activeTier?: ParsedTier
  tiers?: ParsedTier[]
  tierCount: number
  isTimePricing: boolean
}

export interface BillingComparisonData {
  groups: BillingCompareGroup[]
  rowsByGroup: Record<string, BillingCompareRow[]>
}

export interface BillingComparisonOptions {
  limitPerGroup?: number
  modelOrder?: ModelOrder
  now?: Date
}

export const DEFAULT_REFERENCE_USD_CNY_RATE = 6.7

export interface EffectiveDiscountSummary {
  yourCny: number
  officialCny: number
  effectiveFactor: number | null
  savingsPercent: number | null
  savingsLabel: string | null
  isDiscounted: boolean
  isFree: boolean
}

export function formatEffectiveSavingsPercent(
  percent: number,
  factor: number
): string | null {
  if (!Number.isFinite(percent) || percent <= 0) return null
  if (factor === 0) return '100%'
  const rounded = Math.min(99.9, Math.round(percent * 10) / 10)
  if (rounded <= 0) return null
  return `${Number(rounded.toFixed(1))}%`
}

export function computeEffectiveDiscount(params: {
  yourUsd: number
  officialUsd: number
  priceRate: number
  referenceUsdRate: number
  officialCurrency?: OfficialPriceCurrency
}): EffectiveDiscountSummary {
  const safePriceRate =
    Number.isFinite(params.priceRate) && params.priceRate > 0
      ? params.priceRate
      : 1
  const safeRefRate =
    Number.isFinite(params.referenceUsdRate) && params.referenceUsdRate > 0
      ? params.referenceUsdRate
      : DEFAULT_REFERENCE_USD_CNY_RATE
  const yourCny = params.yourUsd * safePriceRate
  const officialCny =
    params.officialCurrency === 'CNY'
      ? params.officialUsd
      : params.officialUsd * safeRefRate
  const effectiveFactor = officialCny > 0 ? yourCny / officialCny : null
  const isFree = effectiveFactor === 0
  const rawSavings =
    effectiveFactor !== null && effectiveFactor < 1
      ? (1 - effectiveFactor) * 100
      : null
  const savingsLabel =
    rawSavings !== null && effectiveFactor !== null
      ? formatEffectiveSavingsPercent(rawSavings, effectiveFactor)
      : null
  let savingsPercent: number | null = null
  if (rawSavings !== null && effectiveFactor !== null) {
    savingsPercent = isFree
      ? 100
      : Math.min(99.9, Math.round(rawSavings * 10) / 10)
  }
  return {
    yourCny,
    officialCny,
    effectiveFactor,
    savingsPercent,
    savingsLabel,
    isDiscounted: effectiveFactor !== null && effectiveFactor < 1,
    isFree,
  }
}

const FEATURED_MODEL_PATTERNS = [
  /claude-opus/i,
  /claude-sonnet/i,
  /gpt-6|gpt-5/i,
  /gemini-4|gemini-3|gemini-2\.5/i,
  /deepseek/i,
  /glm/i,
  /kimi/i,
  /minimax/i,
  /qwen/i,
  /grok/i,
]

function isEligibleTokenModel(model: PricingModel): boolean {
  return (
    isTokenBasedModel(model) &&
    !model.price_unconfigured &&
    model.billing_mode !== 'tiered_expr' &&
    !model.billing_expr &&
    !model.billing_plugin_variants?.length &&
    !model.billing_usage_schema &&
    typeof model.model_ratio === 'number' &&
    Number.isFinite(model.model_ratio) &&
    model.model_ratio >= 0
  )
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

interface BaseTokenPrices {
  inputUsd: number
  outputUsd: number
  cacheUsd: number | null
  activeTier?: ParsedTier
  tiers?: ParsedTier[]
  tierCount: number
  isTimePricing: boolean
}

function resolveBaseTokenPrices(
  model: PricingModel,
  now?: Date
): BaseTokenPrices | null {
  if (
    !isTokenBasedModel(model) ||
    model.price_unconfigured ||
    model.billing_plugin_variants?.length ||
    model.billing_usage_schema
  ) {
    return null
  }

  if (model.billing_mode === 'tiered_expr' || model.billing_expr) {
    if (!model.billing_expr) return null
    const summary = getDynamicPricingSummary(model, {
      tokenUnit: 'M',
      groupRatioMultiplier: 1,
      now,
    })
    if (!summary || summary.isSpecialExpression || summary.isTaskUsage) {
      return null
    }
    const tokenTiers = summary.tiers.filter(
      (tier): tier is ParsedTier =>
        !('unitPrices' in tier) && tier.billingUnit !== 'request'
    )
    const activeTier =
      summary.tier &&
      !('unitPrices' in summary.tier) &&
      summary.tier.billingUnit !== 'request'
        ? summary.tier
        : tokenTiers[0]
    if (!activeTier) return null

    if (typeof activeTier.imageOutputPrice === 'number') {
      return null
    }
    if (
      !isFiniteNonNegative(activeTier.inputPrice) ||
      !isFiniteNonNegative(activeTier.outputPrice)
    ) {
      return null
    }
    if (
      !isFiniteNonNegative(model.official_price?.input_usd_per_million) &&
      /汇率/.test(activeTier.label)
    ) {
      return null
    }

    const inputUsd = activeTier.inputPrice
    const outputUsd = activeTier.outputPrice
    const rawCache = activeTier.cacheReadPrice
    const cacheUsd =
      isFiniteNonNegative(rawCache) &&
      !(rawCache !== 0 && rawCache === inputUsd)
        ? rawCache
        : null

    return {
      inputUsd,
      outputUsd,
      cacheUsd,
      activeTier,
      tiers: tokenTiers,
      tierCount: summary.tierCount,
      isTimePricing: Boolean(summary.isTimePricing),
    }
  }

  if (!isFiniteNonNegative(model.model_ratio)) {
    return null
  }
  const inputUsd = calculateTokenPrice(model, 'input', 1)
  const outputUsd = calculateTokenPrice(model, 'output', 1)
  if (!isFiniteNonNegative(inputUsd) || !isFiniteNonNegative(outputUsd)) {
    return null
  }
  const cacheUsd = calculateTokenPrice(model, 'cache', 1)
  return {
    inputUsd,
    outputUsd,
    cacheUsd: isFiniteNonNegative(cacheUsd) ? cacheUsd : null,
    tierCount: 1,
    isTimePricing: false,
  }
}

function buildModelOrderRank(
  modelOrder?: ModelOrder
): Map<string, number> | null {
  if (!modelOrder) return null
  const rank = new Map<string, number>()
  const sources = [
    modelOrder.recommended,
    modelOrder.requests,
    modelOrder.tokens,
  ]
  let cursor = 0
  for (const list of sources) {
    if (!Array.isArray(list)) continue
    for (const name of list) {
      if (!rank.has(name)) {
        rank.set(name, cursor)
        cursor += 1
      }
    }
  }
  return rank.size > 0 ? rank : null
}

function getFeaturedPatternRank(modelName: string): number {
  const index = FEATURED_MODEL_PATTERNS.findIndex((pattern) =>
    pattern.test(modelName)
  )
  return index >= 0 ? index : Number.POSITIVE_INFINITY
}

function sortGroupDisplayModels(
  models: PricingModel[],
  limit: number,
  modelOrder?: ModelOrder
): PricingModel[] {
  const orderRank = buildModelOrderRank(modelOrder)
  const indexed = models.map((model, originalIndex) => ({
    model,
    originalIndex,
    hasOfficial: isFiniteNonNegative(
      model.official_price?.input_usd_per_million
    ),
    rank: orderRank?.get(model.model_name) ?? Number.POSITIVE_INFINITY,
    featuredRank: getFeaturedPatternRank(model.model_name),
  }))

  indexed.sort((a, b) => {
    if (a.hasOfficial !== b.hasOfficial) return a.hasOfficial ? -1 : 1
    if (a.rank !== b.rank) return a.rank - b.rank
    if (a.featuredRank !== b.featuredRank) {
      return a.featuredRank - b.featuredRank
    }
    return a.originalIndex - b.originalIndex
  })

  const sorted = indexed.map((item) => item.model)
  return Number.isFinite(limit) ? sorted.slice(0, Math.max(0, limit)) : sorted
}

export function buildBillingComparisonData(
  models: PricingModel[],
  usable: Record<string, { desc?: string; ratio?: number } | unknown>,
  ratios: Record<string, number>,
  options?: number | BillingComparisonOptions
): BillingComparisonData {
  const limitPerGroup =
    typeof options === 'number'
      ? options
      : (options?.limitPerGroup ?? Number.POSITIVE_INFINITY)
  const modelOrder =
    typeof options === 'object' ? options?.modelOrder : undefined
  const now = typeof options === 'object' ? options?.now : undefined

  const basePricesByGroupModel = new Map<string, BaseTokenPrices>()
  const groupBuckets = new Map<string, PricingModel[]>()
  const resolvedRatios = new Map<string, number>()

  for (const model of models) {
    const base = withBasePricing(model)
    const enabled = model.enable_groups ?? []
    for (const group of enabled.includes(FILTER_ALL)
      ? Object.keys(usable)
      : enabled) {
      if (
        group === FILTER_ALL ||
        EXCLUDED_GROUPS.includes(group) ||
        !Object.hasOwn(usable, group)
      ) {
        continue
      }
      const basePrices = resolveBaseTokenPrices(
        withGroupPricing(base, group),
        now
      )
      if (!basePrices) continue
      const meta = usable[group]
      let ratio: unknown = ratios[group]
      if (
        !Object.hasOwn(ratios, group) &&
        meta &&
        typeof meta === 'object' &&
        'ratio' in meta
      ) {
        ratio = meta.ratio
      }
      if (!isFiniteNonNegative(ratio)) {
        continue
      }
      const inputUsd = basePrices.inputUsd * ratio
      if (!Number.isFinite(inputUsd)) continue
      basePricesByGroupModel.set(`${group}::${model.model_name}`, basePrices)
      const bucket = groupBuckets.get(group) ?? []
      bucket.push(model)
      groupBuckets.set(group, bucket)
      resolvedRatios.set(group, ratio)
    }
  }

  const groups: BillingCompareGroup[] = [...groupBuckets.entries()]
    .map(([name, groupModels]) => {
      const meta = usable[name]
      const desc =
        meta &&
        typeof meta === 'object' &&
        'desc' in meta &&
        typeof meta.desc === 'string'
          ? meta.desc.trim()
          : ''
      return {
        name,
        desc,
        ratio: resolvedRatios.get(name) ?? 1,
        modelCount: groupModels.length,
        officialCurrency: 'USD' as const,
      }
    })
    .sort((a, b) => a.ratio - b.ratio || a.name.localeCompare(b.name, 'en'))

  const rowsByGroup: Record<string, BillingCompareRow[]> = {}

  for (const group of groups) {
    const candidates = sortGroupDisplayModels(
      groupBuckets.get(group.name) ?? [],
      limitPerGroup,
      modelOrder
    )
    rowsByGroup[group.name] = candidates.map((model) => {
      const basePrices = basePricesByGroupModel.get(
        `${group.name}::${model.model_name}`
      )
      const baseInputUsd = basePrices?.inputUsd ?? 0
      const baseOutputUsd = basePrices?.outputUsd ?? 0
      const baseCacheUsd = basePrices?.cacheUsd ?? null

      const yourInputUsd = baseInputUsd * group.ratio
      const yourOutputUsd = baseOutputUsd * group.ratio
      const yourCacheUsd =
        baseCacheUsd !== null ? baseCacheUsd * group.ratio : null

      const pubInput = model.official_price?.input_usd_per_million
      const pubOutput = model.official_price?.output_usd_per_million
      const usesPublisherOfficialPrice = isFiniteNonNegative(pubInput)
      const officialCurrency: OfficialPriceCurrency =
        getOfficialPriceCurrency(model)
      const officialInputUsd = usesPublisherOfficialPrice
        ? pubInput
        : baseInputUsd
      const officialOutputUsd = isFiniteNonNegative(pubOutput)
        ? pubOutput
        : baseOutputUsd
      const officialCacheUsd = usesPublisherOfficialPrice ? null : baseCacheUsd

      let savingsPercent: number | null = null
      if (officialInputUsd > 0 && yourInputUsd < officialInputUsd) {
        const pct = Math.round(
          ((officialInputUsd - yourInputUsd) / officialInputUsd) * 100
        )
        if (pct > 0) savingsPercent = pct
      }

      return {
        model,
        modelName: model.model_name,
        iconKey: model.icon || model.vendor_icon || model.vendor_name,
        yourInputUsd,
        yourOutputUsd: isFiniteNonNegative(yourOutputUsd) ? yourOutputUsd : 0,
        yourCacheUsd,
        officialInputUsd,
        officialOutputUsd: isFiniteNonNegative(officialOutputUsd)
          ? officialOutputUsd
          : 0,
        officialCacheUsd,
        officialCurrency,
        usesPublisherOfficialPrice,
        officialSourceUrl: model.official_price?.source_url,
        savingsPercent,
        activeTier: basePrices?.activeTier,
        tiers: basePrices?.tiers,
        tierCount: basePrices?.tierCount ?? 1,
        isTimePricing: basePrices?.isTimePricing ?? false,
      }
    })
    group.modelCount = rowsByGroup[group.name].length
    let hasCny = false
    let hasUsd = false
    for (const row of rowsByGroup[group.name]) {
      if (row.officialCurrency === 'CNY') hasCny = true
      else hasUsd = true
    }
    if (hasCny && hasUsd) {
      group.officialCurrency = 'mixed'
    } else if (hasCny) {
      group.officialCurrency = 'CNY'
    } else {
      group.officialCurrency = 'USD'
    }
  }

  return { groups, rowsByGroup }
}

export function findCatalogQuote(
  models: PricingModel[],
  usable: Record<string, unknown>,
  ratios: Record<string, number>
): CatalogQuote | undefined {
  let selected: CatalogQuote | undefined
  for (const model of models) {
    if (!isEligibleTokenModel(model)) {
      continue
    }
    const baseUsd = calculateTokenPrice(model, 'input', 1)
    for (const group of model.enable_groups ?? []) {
      const ratio = ratios[group]
      if (
        EXCLUDED_GROUPS.includes(group) ||
        !Object.hasOwn(usable, group) ||
        !Object.hasOwn(ratios, group) ||
        !Number.isFinite(ratio) ||
        ratio < 0
      ) {
        continue
      }
      const inputUsd = baseUsd * ratio
      if (!Number.isFinite(baseUsd) || !Number.isFinite(inputUsd)) continue
      if (!selected || ratio < selected.groupRatio) {
        selected = {
          modelName: model.model_name,
          group,
          groupRatio: ratio,
          baseUsd,
          inputUsd,
        }
      }
    }
  }
  return selected
}
