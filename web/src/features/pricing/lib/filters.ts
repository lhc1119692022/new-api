/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { supportsSpeechTask, withGroupContract } from '@/lib/model-contract'
import {
  getConfiguredTaskCapabilities,
  getConfiguredModelCategories,
  getModelCategories,
  getModelTaskCapabilities,
  getOrdinaryModelTags,
  hasConfiguredModelCategoryDeclaration,
  MODEL_CAPABILITY_CATEGORIES,
  type ModelCapabilityCategory,
  type ModelTaskCapability,
} from '@/lib/model-task-capabilities'

import {
  SORT_OPTIONS,
  EXCLUDED_GROUPS,
  MODEL_ORDER_SORTS,
  FILTER_ALL,
  PRICING_QUOTA_FACETS,
  QUOTA_TYPES,
  QUOTA_TYPE_VALUES,
  ENDPOINT_TYPES,
  type QuotaTypeOption,
  type SortOption,
} from '../constants'
import type {
  BillingUsageFieldSchema,
  ModelOrder,
  PriceMode,
  PricingModel,
  PricingVendor,
} from '../types'
import {
  getCurrentTimePricingTiers,
  splitBillingExprAndRequestRules,
  type ParsedTier,
} from './billing-expr'
import { compileBillingExpression } from './billing-expression/parser'
import { visitExpression } from './billing-expression/types'
import {
  getCardExamplePrice,
  getDynamicPricingSummary,
  hasTaskUsageSchema,
  isUnconfiguredTaskUsageModel,
} from './dynamic-price'
import {
  applyManualOrder,
  type PricingFilterOrderConfig,
  type PricingQuotaFacet,
} from './filter-order-config'
import { withGroupPricing } from './group-pricing'
import {
  type DisplayGroupResolution,
  isTokenBasedModel,
  pricingModelGroups,
  resolveDisplayGroup,
} from './model-helpers'
import { withBasePricing, withPluginPricing } from './plugin-pricing'
import { calculateTokenPrice } from './price'
import { getTaskNumberFields } from './task-expr'
import { getTaskPricingDisplayTiers } from './task-matrix-display'
import { taskUsageUnitLabel } from './task-price-display'

// ----------------------------------------------------------------------------
// Filter Utilities
// ----------------------------------------------------------------------------

/**
 * Filter models by search query
 */
export function filterBySearch(
  models: PricingModel[],
  query: string
): PricingModel[] {
  if (!query) return models

  const lowerQuery = query.toLowerCase()
  return models.filter(
    (m) =>
      m.model_name?.toLowerCase().includes(lowerQuery) ||
      m.description?.toLowerCase().includes(lowerQuery) ||
      getOrdinaryModelTags(m.tags)
        .join(',')
        .toLowerCase()
        .includes(lowerQuery) ||
      m.vendor_name?.toLowerCase().includes(lowerQuery)
  )
}

/**
 * Filter models by vendor
 */
export function filterByVendor(
  models: PricingModel[],
  vendor: string | readonly string[]
): PricingModel[] {
  const selected = new Set(typeof vendor === 'string' ? [vendor] : vendor)
  if (!selected.size || selected.has(FILTER_ALL)) return models
  return models.filter(
    (model) => !!model.vendor_name && selected.has(model.vendor_name)
  )
}

/**
 * Filter models by group
 */
export function filterByGroup(
  models: PricingModel[],
  group: string
): PricingModel[] {
  if (group === FILTER_ALL) return models
  return models.filter((model) => {
    const groups = pricingModelGroups(model)
    return groups.includes(group) || groups.includes(FILTER_ALL)
  })
}

/** Pricing category of the active configuration, shared by filters and counts. */
export function getModelQuotaType(
  listedModel: PricingModel
): Exclude<QuotaTypeOption, 'all'> | undefined {
  const model = withBasePricing(listedModel)
  // Task-usage models retain their own category.
  if (hasTaskUsageSchema(model)) return QUOTA_TYPES.TASK

  if (model.billing_mode === 'tiered_expr' && model.billing_expr) {
    const compiled = compileBillingExpression(model.billing_expr)
    if (compiled.status === 'ready') {
      if (!compiled.functions.has('fixed')) return QUOTA_TYPES.TOKEN

      // Only models whose pricing leaves are all fixed count as per-request.
      let hasTokenPricing = false
      visitExpression(compiled.ast, (node) => {
        if (node.kind !== 'call' || node.name !== 'tier') return
        const price = node.args[1]
        if (price.kind !== 'call' || price.name !== 'fixed') {
          hasTokenPricing = true
        }
      })
      if (!hasTokenPricing) {
        return compiled.variables.has('video_seconds')
          ? QUOTA_TYPES.TASK
          : QUOTA_TYPES.REQUEST
      }
      return QUOTA_TYPES.TOKEN
    }
  }

  // Preserve legacy classification when the expression cannot be parsed.
  if (model.quota_type === QUOTA_TYPE_VALUES.TOKEN) return QUOTA_TYPES.TOKEN
  if (model.quota_type === QUOTA_TYPE_VALUES.REQUEST) {
    return QUOTA_TYPES.REQUEST
  }
  return undefined
}

/** Input footage and reference images are surcharges, not the output unit. */
export function getVideoOutputUnit(
  field: string,
  definition: Pick<BillingUsageFieldSchema, 'unitLabel'> & { unit?: string }
): typeof QUOTA_TYPES.SECOND | typeof QUOTA_TYPES.VIDEO | undefined {
  if (
    definition.unit === 'second' &&
    /^(?:seconds|duration|duration_seconds|video_seconds|output_video_seconds)$/.test(
      field
    )
  ) {
    return QUOTA_TYPES.SECOND
  }
  if (
    definition.unit === 'count' &&
    (/^(?:calls|videos|video_count|clips)$/.test(field) ||
      taskUsageUnitLabel(definition, 'en', '') === 'video')
  ) {
    return QUOTA_TYPES.VIDEO
  }
  return undefined
}

/** Metering facets refine, rather than replace, the model's billing category. */
export function getModelQuotaTypes(
  listedModel: PricingModel,
  selectedGroup?: string
): PricingQuotaFacet[] {
  const base = withBasePricing(listedModel)
  const model =
    selectedGroup && (base.group_billing_exprs || base.billing_plugin_variants)
      ? withGroupPricing(base, resolveCatalogGroup(base, selectedGroup).group)
      : base
  const category = getModelQuotaType(model)
  if (!category) return []
  if (!getModelCategories(model).includes('video')) return [category]
  if (category === QUOTA_TYPES.REQUEST) return [category, QUOTA_TYPES.VIDEO]
  if (category !== QUOTA_TYPES.TASK) return [category]
  // Non-plugin task pricing uses the fixed price × video_seconds preset.
  if (!hasTaskUsageSchema(model)) return [category, QUOTA_TYPES.SECOND]

  const facets = new Set<PricingQuotaFacet>([category])
  const providers = model.billing_plugin_variants?.length
    ? model.billing_plugin_variants.map((variant) =>
        withPluginPricing(model, variant)
      )
    : [model]
  for (const provider of providers) {
    if (provider.billing_mode !== 'tiered_expr' || !provider.billing_expr) {
      continue
    }
    const schema = provider.billing_usage_schema
    const { billingExpr } = splitBillingExprAndRequestRules(
      provider.billing_expr
    )
    const compiled = compileBillingExpression(billingExpr)
    if (compiled.status !== 'ready') continue
    if (compiled.functions.has('fixed')) {
      facets.add(
        compiled.variables.has('video_seconds')
          ? QUOTA_TYPES.SECOND
          : QUOTA_TYPES.VIDEO
      )
      continue
    }
    const tiers = getTaskPricingDisplayTiers(billingExpr, schema)
    for (const [field, definition] of getTaskNumberFields(schema)) {
      const unit = getVideoOutputUnit(field, definition)
      if (unit && tiers.some((tier) => Object.hasOwn(tier.unitPrices, field))) {
        facets.add(unit)
      }
    }
  }
  return [...facets]
}

export function filterByQuotaType(
  models: PricingModel[],
  quotaType: string,
  selectedGroup: string = FILTER_ALL
): PricingModel[] {
  if (quotaType === QUOTA_TYPES.ALL) return models
  return models.filter((model) =>
    getModelQuotaTypes(model, selectedGroup).some((type) => type === quotaType)
  )
}

/**
 * Filter models by endpoint type
 */
export function filterByEndpointType(
  models: PricingModel[],
  endpointType: string
): PricingModel[] {
  if (endpointType === ENDPOINT_TYPES.ALL) return models
  return models.filter((m) =>
    m.supported_endpoint_types?.includes(endpointType)
  )
}

type SortPriceKind = 'input' | 'output' | 'request'

const PRICE_SORTS: Partial<
  Record<SortOption, { kind: SortPriceKind; dir: 1 | -1 }>
> = {
  [SORT_OPTIONS.INPUT_PRICE_LOW]: { kind: 'input', dir: 1 },
  [SORT_OPTIONS.INPUT_PRICE_HIGH]: { kind: 'input', dir: -1 },
  [SORT_OPTIONS.OUTPUT_PRICE_LOW]: { kind: 'output', dir: 1 },
  [SORT_OPTIONS.OUTPUT_PRICE_HIGH]: { kind: 'output', dir: -1 },
  [SORT_OPTIONS.REQUEST_PRICE_LOW]: { kind: 'request', dir: 1 },
  [SORT_OPTIONS.REQUEST_PRICE_HIGH]: { kind: 'request', dir: -1 },
}

/**
 * Effective USD price shown on the model card: input/output per 1M tokens, request
 * per call (task models use their first usage example). Undefined when the
 * model has no price of that kind.
 */
function getSortPrice(
  listedModel: PricingModel,
  kind: SortPriceKind,
  options?: SortModelsOptions
): number | undefined {
  const base = withBasePricing(listedModel)
  const group = resolveCatalogGroup(
    base,
    options?.selectedGroup,
    options?.priceMode,
    options?.billingTime
  )
  const model = withGroupPricing(base, group.group)
  const ratio = options?.priceMode === 'official' ? 1 : group.ratio
  if (model.price_unconfigured || !Number.isFinite(ratio)) return undefined
  const amount = (value: number | undefined) =>
    value !== undefined && Number.isFinite(value) && value >= 0
      ? value * ratio
      : undefined
  const now =
    options?.billingTime === undefined
      ? undefined
      : new Date(options.billingTime)
  if (kind === 'request') {
    const example = getCardExamplePrice(model, { tokenUnit: 'M', now })
    if (example) return amount(example.total)
  }
  const summary = getDynamicPricingSummary(model, { tokenUnit: 'M', now })
  if (kind === 'request') {
    if (summary) {
      return amount(
        summary.entries.find(
          (entry) =>
            entry.field === 'fixedPrice' || entry.field === 'modelPrice'
        )?.value
      )
    }
    return isTokenBasedModel(model) ? undefined : amount(model.model_price)
  }
  if (summary) {
    const field = kind === 'input' ? 'inputPrice' : 'outputPrice'
    return amount(
      summary.entries.find(
        (entry) => entry.field === field && entry.unit === 'token'
      )?.value
    )
  }
  if (!isTokenBasedModel(model) || isUnconfiguredTaskUsageModel(model)) {
    return undefined
  }
  return amount(calculateTokenPrice(model, kind, 1))
}

export type SortModelsOptions = {
  billingTime?: number
  selectedGroup?: string
  priceMode?: PriceMode
  vendors?: readonly PricingVendor[]
  modelOrder?: ModelOrder
}

/** 分组单价不同时，用卡片实际展示的起价比较，而不是只比较倍率。 */
export function resolveCatalogGroup(
  base: PricingModel,
  selectedGroup?: string,
  priceMode?: PriceMode,
  billingTime?: number
): DisplayGroupResolution {
  const initial = resolveDisplayGroup(base, selectedGroup)
  if (
    (selectedGroup && selectedGroup !== FILTER_ALL) ||
    (!base.group_billing_exprs &&
      !base.billing_plugin_variants?.some((variant) => variant.enable_groups))
  ) {
    return initial
  }
  let best = initial
  let lowest = Number.POSITIVE_INFINITY
  const enabled = pricingModelGroups(base)
  const groups = enabled.includes(FILTER_ALL)
    ? Object.keys(base.group_ratio ?? {})
    : enabled
  for (const group of groups) {
    if (EXCLUDED_GROUPS.includes(group) || group === FILTER_ALL) continue
    const candidate = resolveDisplayGroup(base, group)
    const price = getEffectiveCardPrice(
      withGroupPricing(base, group),
      priceMode === 'official' ? 1 : candidate.ratio,
      billingTime
    )
    if (price !== undefined && price < lowest) {
      lowest = price
      best = { ...candidate, isSelectedGroup: false }
    }
  }
  return best
}

function getEffectiveCardPrice(
  model: PricingModel,
  ratio: number,
  billingTime?: number
): number | undefined {
  if (!Number.isFinite(ratio) || model.price_unconfigured) return undefined
  const now = billingTime === undefined ? new Date() : new Date(billingTime)
  const summary = getDynamicPricingSummary(model, { tokenUnit: 'M', now })

  if (summary && summary.primaryEntries.length > 0) {
    const activeTiers =
      !summary.isTaskUsage && summary.isTimePricing
        ? (getCurrentTimePricingTiers(
            splitBillingExprAndRequestRules(model.billing_expr || '')
              .billingExpr,
            now
          ) ?? summary.tiers)
        : summary.tiers

    if (summary.isTaskUsage && getModelCategories(model).includes('video')) {
      const output = summary.primaryEntries.find((entry) =>
        getVideoOutputUnit(entry.field, entry)
      )
      if (output) return (output.minValue ?? output.value) * ratio
    }
    let bestRequest = Number.POSITIVE_INFINITY
    for (const tier of activeTiers) {
      if (
        !('unitPrices' in tier) &&
        tier.billingUnit === 'request' &&
        typeof tier.fixedPrice === 'number' &&
        Number.isFinite(tier.fixedPrice) &&
        tier.fixedPrice >= 0 &&
        tier.fixedPrice < bestRequest
      ) {
        bestRequest = tier.fixedPrice
      }
    }
    if (!Number.isFinite(bestRequest)) {
      for (const entry of summary.primaryEntries) {
        if (
          entry.unit === 'request' ||
          entry.unit === 'image' ||
          entry.unit === 'second'
        ) {
          const candidate = entry.minValue ?? entry.value
          if (
            Number.isFinite(candidate) &&
            candidate >= 0 &&
            candidate < bestRequest
          ) {
            bestRequest = candidate
          }
        }
      }
    }
    if (Number.isFinite(bestRequest)) {
      return bestRequest * ratio
    }

    if (summary.isTaskUsage) {
      const primary = summary.primaryEntries[0]
      const minValue = primary.minValue ?? primary.value
      return Number.isFinite(minValue) && minValue >= 0
        ? minValue * ratio
        : undefined
    }

    let bestInput = Number.POSITIVE_INFINITY
    for (const tier of activeTiers) {
      if (!('unitPrices' in tier) && tier.billingUnit !== 'request') {
        const input = Number((tier as ParsedTier).inputPrice)
        if (Number.isFinite(input) && input >= 0 && input < bestInput) {
          bestInput = input
        }
      }
    }
    if (Number.isFinite(bestInput)) {
      return bestInput * ratio
    }

    const primary = summary.primaryEntries[0]
    const fallbackValue = primary.minValue ?? primary.value
    return Number.isFinite(fallbackValue) && fallbackValue >= 0
      ? fallbackValue * ratio
      : undefined
  }

  if (summary || isUnconfiguredTaskUsageModel(model)) {
    return undefined
  }

  if (isTokenBasedModel(model)) {
    const inputPrice = calculateTokenPrice(model, 'input', 1)
    return Number.isFinite(inputPrice) && inputPrice >= 0
      ? inputPrice * ratio
      : undefined
  }

  return typeof model.model_price === 'number' &&
    Number.isFinite(model.model_price) &&
    model.model_price >= 0
    ? model.model_price * ratio
    : undefined
}

function compareModelNames(a: PricingModel, b: PricingModel): number {
  return (a.model_name || '').localeCompare(b.model_name || '')
}

/**
 * Orders models for the usage sorts of the model square: most used first,
 * equal usage in plain string order like the server's list, and models
 * without usage by name like the rest of the square.
 */
export function compareModelUsage(
  a: { name: string; usage: number },
  b: { name: string; usage: number }
): number {
  if (a.usage !== b.usage) return b.usage - a.usage
  if (a.usage === 0) return a.name.localeCompare(b.name)
  if (a.name === b.name) return 0
  return a.name < b.name ? -1 : 1
}

/**
 * Sort models by specified option
 */
export function sortModels(
  models: PricingModel[],
  sortBy: string,
  options?: SortModelsOptions
): PricingModel[] {
  const sorted = [...models]

  if (sortBy === SORT_OPTIONS.PRICE_ASC || sortBy === SORT_OPTIONS.PRICE_DESC) {
    const direction = sortBy === SORT_OPTIONS.PRICE_ASC ? 1 : -1
    const prices = new Map(
      sorted.map((model) => {
        const base = withBasePricing(model)
        const group = resolveCatalogGroup(
          base,
          options?.selectedGroup,
          options?.priceMode,
          options?.billingTime
        )
        const price = getEffectiveCardPrice(
          withGroupPricing(base, group.group),
          options?.priceMode === 'official' ? 1 : group.ratio,
          options?.billingTime
        )
        return [model, price]
      })
    )
    sorted.sort((first, second) => {
      const priceA = prices.get(first)
      const priceB = prices.get(second)
      if (priceA === undefined || priceB === undefined) {
        const missingDiff =
          Number(priceA === undefined) - Number(priceB === undefined)
        if (missingDiff !== 0) return missingDiff
      } else if (priceA !== priceB) {
        return direction * (priceA - priceB)
      }
      return (first.model_name || '').localeCompare(second.model_name || '')
    })
    return sorted
  }

  const priceSort = PRICE_SORTS[sortBy as SortOption]
  if (priceSort) {
    // Extracting the price parses the billing expression, so compute once
    const price = new Map(
      sorted.map((m) => [m, getSortPrice(m, priceSort.kind, options)])
    )
    // Models without this kind of price stay last in both directions
    sorted.sort((a, b) => {
      const priceA = price.get(a)
      const priceB = price.get(b)
      if (priceA === undefined || priceB === undefined) {
        return Number(priceA === undefined) - Number(priceB === undefined)
      }
      return priceSort.dir * (priceA - priceB)
    })
    return sorted
  }

  if (MODEL_ORDER_SORTS.has(sortBy)) {
    // Models missing from the order follow it by name
    const order = options?.modelOrder?.[sortBy as keyof ModelOrder] ?? []
    const rank = new Map(order.map((name, index) => [name, index]))
    sorted.sort(
      (a, b) =>
        (rank.get(a.model_name) ?? order.length) -
          (rank.get(b.model_name) ?? order.length) || compareModelNames(a, b)
    )
    return sorted
  }

  switch (sortBy) {
    case SORT_OPTIONS.VENDOR: {
      const vendorRankById = new Map<number, number>()
      const vendorRankByName = new Map<string, number>()
      for (const [index, vendor] of (options?.vendors ?? []).entries()) {
        if (!vendorRankById.has(vendor.id)) {
          vendorRankById.set(vendor.id, index)
        }
        const normalizedName = vendor.name.trim().toLowerCase()
        if (normalizedName && !vendorRankByName.has(normalizedName)) {
          vendorRankByName.set(normalizedName, index)
        }
      }

      const getVendorRank = (model: PricingModel): number => {
        if (
          typeof model.vendor_id === 'number' &&
          vendorRankById.has(model.vendor_id)
        ) {
          return vendorRankById.get(model.vendor_id) ?? Number.POSITIVE_INFINITY
        }
        const normalizedName = model.vendor_name?.trim().toLowerCase()
        if (normalizedName && vendorRankByName.has(normalizedName)) {
          return (
            vendorRankByName.get(normalizedName) ?? Number.POSITIVE_INFINITY
          )
        }
        return Number.POSITIVE_INFINITY
      }

      sorted.sort((first, second) => {
        const rankA = getVendorRank(first)
        const rankB = getVendorRank(second)
        if (rankA !== rankB) {
          return rankA - rankB
        }
        if (rankA === Number.POSITIVE_INFINITY) {
          const vendorNameA = first.vendor_name?.trim() || ''
          const vendorNameB = second.vendor_name?.trim() || ''
          if (Boolean(vendorNameA) !== Boolean(vendorNameB)) {
            return vendorNameA ? -1 : 1
          }
          if (vendorNameA && vendorNameB) {
            const vendorNameDiff = vendorNameA.localeCompare(
              vendorNameB,
              'en',
              {
                sensitivity: 'base',
                numeric: true,
              }
            )
            if (vendorNameDiff !== 0) {
              return vendorNameDiff
            }
          }
        }
        return (second.model_name || '').localeCompare(first.model_name || '')
      })
      break
    }
    case SORT_OPTIONS.TIME_DESC:
    case SORT_OPTIONS.TIME_ASC: {
      const direction = sortBy === SORT_OPTIONS.TIME_ASC ? 1 : -1
      sorted.sort((first, second) => {
        const timeDiff =
          ((first.created_time ?? 0) - (second.created_time ?? 0)) * direction
        if (timeDiff !== 0) return timeDiff
        const idDiff = ((first.id ?? 0) - (second.id ?? 0)) * direction
        if (idDiff !== 0) return idDiff
        return (first.model_name || '').localeCompare(second.model_name || '')
      })
      break
    }
    case SORT_OPTIONS.NAME:
      sorted.sort(compareModelNames)
      break
    case SORT_OPTIONS.NAME_DESC:
      sorted.sort((a, b) =>
        (b.model_name || '').localeCompare(a.model_name || '')
      )
      break
  }

  return sorted
}

/**
 * Apply all filters and sorting to models
 */
export function filterAndSortModels(
  models: PricingModel[],
  filters: {
    search: string
    vendor: string | readonly string[]
    tasks?: readonly TaskCapabilityFilter[]
    group: string
    quotaType: string
    endpointType: string
    tag: string
    sortBy: string
    billingTime?: number
    priceMode?: PriceMode
    vendors?: readonly PricingVendor[]
    modelOrder?: ModelOrder
  }
): PricingModel[] {
  let result = filterBySearch(models, filters.search)
  result = filterByVendor(result, filters.vendor)
  result = filterByGroup(result, filters.group)
  if (filters.group && filters.group !== FILTER_ALL) {
    result = result.map((model) => withGroupContract(model, filters.group))
  }
  if (filters.tasks?.length) {
    result = filterByTasks(result, filters.tasks)
  }
  result = filterByQuotaType(result, filters.quotaType, filters.group)
  result = filterByEndpointType(result, filters.endpointType)
  result = filterByTag(result, filters.tag)
  result = sortModels(result, filters.sortBy, {
    selectedGroup: filters.group,
    priceMode: filters.priceMode,
    billingTime: filters.billingTime,
    vendors: filters.vendors,
    modelOrder: filters.modelOrder,
  })

  return result
}

/**
 * Parse tags from comma-separated string
 */
export function parseTags(tagsString?: string): string[] {
  if (!tagsString) return []
  return getOrdinaryModelTags(tagsString)
}

/**
 * Extract all unique tags from models
 */
export function extractAllTags(models: PricingModel[]): string[] {
  const tagSet = new Set<string>()

  models.forEach((model) => {
    if (model.tags) {
      const tags = parseTags(model.tags)
      tags.forEach((tag) => {
        tagSet.add(tag.toLowerCase())
      })
    }
  })

  return [...tagSet].sort((a, b) => a.localeCompare(b))
}

/**
 * Filter models by tag
 */
export function filterByTag(
  models: PricingModel[],
  tag: string
): PricingModel[] {
  if (tag === FILTER_ALL) return models

  const tagLower = tag.toLowerCase()
  return models.filter((m) => {
    if (!m.tags) return false
    const modelTags = parseTags(m.tags).map((t) => t.toLowerCase())
    return modelTags.includes(tagLower)
  })
}

export type TaskCapabilityFilter =
  | 'all'
  | 'creative'
  | ModelCapabilityCategory
  | ModelTaskCapability

export function expandTaskFilters(
  filters: readonly TaskCapabilityFilter[]
): ModelCapabilityCategory[] {
  const active = new Set<ModelCapabilityCategory>()
  for (const filter of filters) {
    switch (filter) {
      case 'all':
        break
      case 'creative':
        active.add('image').add('video').add('audio')
        break
      case 'image-to-image':
      case 'text-to-image':
        active.add('image')
        break
      case 'image-to-video':
      case 'text-to-video':
        active.add('video')
        break
      case 'text-to-speech':
      case 'audio-generation':
        active.add('audio')
        break
      case 'speech-to-text':
        active.add('transcription')
        break
      case 'text-generation':
        active.add('text')
        break
      default:
        active.add(filter)
    }
  }
  return MODEL_CAPABILITY_CATEGORIES.filter((category) => active.has(category))
}

export function matchesTaskFilter(
  model: PricingModel,
  task: TaskCapabilityFilter
): boolean {
  if (task === 'all') return true
  const categories = getModelCategories(model)
  return expandTaskFilters([task]).some((category) =>
    categories.includes(category)
  )
}

export function filterByTasks(
  models: PricingModel[],
  tasks: readonly TaskCapabilityFilter[]
): PricingModel[] {
  const selected = expandTaskFilters(tasks)
  if (!selected.length) return models
  return models.flatMap((model) => {
    const contract = model.model_contract
    if (!contract?.variants.length) {
      return getModelCategories(model).some((category) =>
        selected.includes(category)
      )
        ? [model]
        : []
    }
    const variants = contract.variants.filter((item) =>
      selected.includes(item.category)
    )
    if (!variants.length) return []
    // 同名模型在不同组可以有不同任务，后续端点、价格和分组列表都沿用此范围。
    const scoped = withGroupContract({
      ...model,
      model_contract: { ...contract, variants },
    })
    const enabled = pricingModelGroups(scoped)
    return enabled.length ? [{ ...scoped, enable_groups: enabled }] : []
  })
}

const GROUP_SERIES_DELIMITER = /[\s\-_/「」【】[\]()（）·:：|]+/

export type CatalogFacetsOptions = {
  selectedGroup?: string
  groupRatio?: Record<string, number>
  vendors?: readonly PricingVendor[]
  filterOrder?: PricingFilterOrderConfig
}

export function sortCatalogGroups(
  groupNames: readonly string[],
  models: readonly PricingModel[],
  options?: CatalogFacetsOptions
): string[] {
  if (groupNames.length <= 1) return [...groupNames]

  const ratioMap =
    options?.groupRatio ??
    models.find((model) => model.group_ratio)?.group_ratio
  const vendorIndexById = new Map<number, number>()
  const vendorNameById = new Map<number, string>()
  const vendorIndexByName = new Map<string, number>()

  for (const [index, vendor] of (options?.vendors ?? []).entries()) {
    vendorIndexById.set(vendor.id, index)
    vendorNameById.set(vendor.id, vendor.name)
    vendorIndexByName.set(vendor.name, index)
  }

  const visibleSet = new Set(groupNames)
  const groupVendors = new Map<
    string,
    Map<string, { order: number; label: string }>
  >()

  for (const model of models) {
    let vendorKey: string | undefined
    let vendorOrder = Number.POSITIVE_INFINITY
    let vendorLabel = ''

    if (model.vendor_id != null && model.vendor_id !== 0) {
      vendorKey = `id:${model.vendor_id}`
      vendorOrder =
        vendorIndexById.get(model.vendor_id) ?? Number.POSITIVE_INFINITY
      vendorLabel =
        model.vendor_name ||
        vendorNameById.get(model.vendor_id) ||
        String(model.vendor_id)
    } else if (model.vendor_name) {
      vendorKey = `name:${model.vendor_name}`
      vendorOrder =
        vendorIndexByName.get(model.vendor_name) ?? Number.POSITIVE_INFINITY
      vendorLabel = model.vendor_name
    }

    if (!vendorKey) continue

    for (const group of pricingModelGroups(model)) {
      if (!visibleSet.has(group)) continue
      let vendorsForGroup = groupVendors.get(group)
      if (!vendorsForGroup) {
        vendorsForGroup = new Map()
        groupVendors.set(group, vendorsForGroup)
      }
      if (!vendorsForGroup.has(vendorKey)) {
        vendorsForGroup.set(vendorKey, {
          order: vendorOrder,
          label: vendorLabel,
        })
      }
    }
  }

  const groupMeta = new Map<
    string,
    {
      bucketKind: number
      bucketKey: string
      vendorOrder: number
      vendorLabel: string
      seriesKey: string
      ratio: number
    }
  >()
  const seriesMinRatio = new Map<string, number>()

  for (const groupName of groupNames) {
    const vendorsForGroup = groupVendors.get(groupName)
    let bucketKind = 2
    let bucketKey = 'none'
    let vendorOrder = Number.POSITIVE_INFINITY
    let vendorLabel = ''

    if (vendorsForGroup && vendorsForGroup.size === 1) {
      const [[onlyVendorKey, vendorInfo]] = vendorsForGroup.entries()
      bucketKind = 0
      bucketKey = `vendor:${onlyVendorKey}`
      vendorOrder = vendorInfo.order
      vendorLabel = vendorInfo.label
    } else if (vendorsForGroup && vendorsForGroup.size > 1) {
      bucketKind = 1
      bucketKey = 'shared'
    }

    const trimmed = groupName.trim()
    const firstSegment = trimmed.split(GROUP_SERIES_DELIMITER).find(Boolean)
    const seriesKey = (firstSegment ?? trimmed).toLowerCase()
    const rawRatio = ratioMap?.[groupName]
    const ratio =
      typeof rawRatio === 'number' && Number.isFinite(rawRatio)
        ? rawRatio
        : Number.POSITIVE_INFINITY

    groupMeta.set(groupName, {
      bucketKind,
      bucketKey,
      vendorOrder,
      vendorLabel,
      seriesKey,
      ratio,
    })

    const clusterKey = `${bucketKey}\0${seriesKey}`
    const currentMin = seriesMinRatio.get(clusterKey)
    if (currentMin === undefined || ratio < currentMin) {
      seriesMinRatio.set(clusterKey, ratio)
    }
  }

  return [...groupNames].sort((first, second) => {
    const metaA = groupMeta.get(first)
    const metaB = groupMeta.get(second)
    if (!metaA || !metaB) return first.localeCompare(second)

    if (metaA.bucketKind !== metaB.bucketKind) {
      return metaA.bucketKind - metaB.bucketKind
    }
    if (metaA.bucketKind === 0) {
      if (metaA.vendorOrder !== metaB.vendorOrder) {
        return metaA.vendorOrder - metaB.vendorOrder
      }
      const vendorDiff = metaA.vendorLabel.localeCompare(metaB.vendorLabel)
      if (vendorDiff !== 0) return vendorDiff
    }

    const minA =
      seriesMinRatio.get(`${metaA.bucketKey}\0${metaA.seriesKey}`) ??
      Number.POSITIVE_INFINITY
    const minB =
      seriesMinRatio.get(`${metaB.bucketKey}\0${metaB.seriesKey}`) ??
      Number.POSITIVE_INFINITY
    if (minA !== minB) return minA - minB

    const seriesDiff = metaA.seriesKey.localeCompare(metaB.seriesKey)
    if (seriesDiff !== 0) return seriesDiff

    if (metaA.ratio !== metaB.ratio) return metaA.ratio - metaB.ratio

    return first.localeCompare(second)
  })
}

export function getCatalogFacets(
  models: readonly PricingModel[],
  usableGroups: Record<string, unknown>,
  options?: CatalogFacetsOptions
) {
  const categories = new Set<ModelCapabilityCategory>()
  const groups = new Set<string>()
  const quotaTypes = new Set<QuotaTypeOption>()
  for (const model of models) {
    const available = pricingModelGroups(model)
    for (const group of available) groups.add(group)
    if (
      options?.selectedGroup &&
      options.selectedGroup !== FILTER_ALL &&
      !available.includes(FILTER_ALL) &&
      !available.includes(options.selectedGroup)
    ) {
      continue
    }
    const scoped = withGroupContract(model, options?.selectedGroup)
    for (const category of getModelCategories(scoped)) categories.add(category)
    for (const quota of getModelQuotaTypes(
      scoped,
      options?.selectedGroup ?? FILTER_ALL
    )) {
      quotaTypes.add(quota)
    }
  }
  const visibleGroups = Object.keys(usableGroups).filter(
    (group) =>
      group !== FILTER_ALL &&
      !EXCLUDED_GROUPS.includes(group) &&
      (groups.has(group) || groups.has(FILTER_ALL))
  )
  const defaultCategories = MODEL_CAPABILITY_CATEGORIES.filter((category) =>
    categories.has(category)
  )
  const defaultGroups = sortCatalogGroups(visibleGroups, models, options)
  const defaultQuotaTypes = PRICING_QUOTA_FACETS.filter((quota) =>
    quotaTypes.has(quota)
  )
  return {
    categories: applyManualOrder(
      defaultCategories,
      options?.filterOrder?.capabilities
    ),
    groups: applyManualOrder(defaultGroups, options?.filterOrder?.groups),
    quotaTypes: applyManualOrder(
      defaultQuotaTypes,
      options?.filterOrder?.quota_types
    ),
  }
}

export type ModelPlaygroundMode = 'chat' | 'image' | 'video' | 'audio'

export function getModelPlaygroundModes(
  model: PricingModel
): ModelPlaygroundMode[] {
  const hasCategoryDeclaration = hasConfiguredModelCategoryDeclaration(
    model.tags
  )
  if (hasCategoryDeclaration || model.model_contract) {
    const configuredCategories = getConfiguredModelCategories(
      model.tags,
      model.model_contract
    )
    if (configuredCategories !== undefined) {
      const modes = new Set<ModelPlaygroundMode>()
      for (const category of configuredCategories) {
        if (category === 'text') modes.add('chat')
        if (category === 'image' || category === 'video') modes.add(category)
        if (category === 'audio') {
          const speech = model.model_contract
            ? model.model_contract.variants.some(supportsSpeechTask)
            : getModelTaskCapabilities(model).includes('text-to-speech')
          if (speech) modes.add('audio')
        }
      }
      return [...modes]
    }
  }
  const declared = getConfiguredTaskCapabilities(model.tags)
  const tasks = hasCategoryDeclaration
    ? getModelTaskCapabilities({ ...model, tags: undefined })
    : (declared ?? getModelTaskCapabilities(model))
  const modes = new Set<ModelPlaygroundMode>()
  for (const task of tasks) {
    if (task === 'text-generation') modes.add('chat')
    if (task === 'text-to-image' || task === 'image-to-image') {
      modes.add('image')
    }
    if (task === 'text-to-video' || task === 'image-to-video') {
      modes.add('video')
    }
    if (task === 'text-to-speech') modes.add('audio')
  }
  if (
    (hasCategoryDeclaration || declared === undefined) &&
    !model.input_modalities?.length &&
    !model.supported_endpoint_types?.length
  ) {
    for (const output of model.output_modalities ?? []) {
      if (output === 'text') modes.add('chat')
      if (output === 'image' || output === 'video') modes.add(output)
    }
  }
  return [...modes]
}
