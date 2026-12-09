import {
  MATCH_CONTAINS,
  MATCH_EQ,
  MATCH_RANGE,
  SOURCE_HEADER,
  SOURCE_PARAM,
  SOURCE_TIME,
  createEmptyCondition,
  createEmptyRuleGroup,
  createEmptyTimeCondition,
  type ParamHeaderCondition,
  type RequestCondition,
  type RequestRuleGroup,
} from '@/features/pricing/lib/billing-expr'
import type { VisualBillingDocument } from '@/features/pricing/lib/billing-expression/visual'

import { formatPricingNumber } from './pricing-format'

export type BaseUnitPriceContext = {
  usd: number
  unitKey: 'image' | 's' | 'request'
  priceLabelKey: 'Price per image' | 'Price per second' | 'Price per request'
}

export type EditableRequestCondition = RequestCondition & {
  id: string
}

export type EditableRequestRuleGroup = Omit<RequestRuleGroup, 'conditions'> & {
  id: string
  conditions: EditableRequestCondition[]
}

export type QuickConditionPreset = {
  key: string
  labelKey: string
  create: () => RequestCondition
}

export const QUICK_CONDITION_PRESETS: QuickConditionPreset[] = [
  {
    key: 'image-8k',
    labelKey: 'Image resolution (8K)',
    create: () => ({
      source: SOURCE_PARAM as 'param',
      path: 'generationConfig.imageConfig.imageSize',
      mode: MATCH_EQ,
      value: '8K, 8k',
      values: ['8K', '8k'],
    }),
  },
  {
    key: 'service-tier-fast',
    labelKey: 'Service tier (fast)',
    create: () => ({
      source: SOURCE_PARAM as 'param',
      path: 'service_tier',
      mode: MATCH_EQ,
      value: 'fast',
    }),
  },
  {
    key: 'header-beta',
    labelKey: 'Request header (beta)',
    create: () => ({
      source: SOURCE_HEADER as 'header',
      path: 'anthropic-beta',
      mode: MATCH_CONTAINS,
      value: 'fast-mode',
    }),
  },
  {
    key: 'off-peak-hours',
    labelKey: 'Off-peak hours (21:00–06:00)',
    create: () => ({
      source: SOURCE_TIME as 'time',
      timeFunc: 'hour',
      timezone: 'Asia/Shanghai',
      mode: MATCH_RANGE,
      value: '',
      rangeStart: '21',
      rangeEnd: '6',
    }),
  },
]

let nextEditorItemId = 0

export function nextRequestRuleEditorId(prefix: 'rule' | 'cond'): string {
  nextEditorItemId += 1
  return `${prefix}-${nextEditorItemId}`
}

export function toEditableCondition(
  condition: RequestCondition
): EditableRequestCondition {
  return {
    ...condition,
    id: nextRequestRuleEditorId('cond'),
  }
}

export function toEditableRuleGroups(
  groups: RequestRuleGroup[]
): EditableRequestRuleGroup[] {
  return groups.map((group) => ({
    ...group,
    id: nextRequestRuleEditorId('rule'),
    matchMode: group.matchMode === 'any' ? 'any' : 'all',
    conditions: (group.conditions.length > 0
      ? group.conditions
      : [createEmptyCondition()]
    ).map(toEditableCondition),
  }))
}

export function createEditableRuleGroup(): EditableRequestRuleGroup {
  const empty = createEmptyRuleGroup()
  return {
    ...empty,
    id: nextRequestRuleEditorId('rule'),
    conditions: empty.conditions.map(toEditableCondition),
  }
}

export function createEditableParamCondition(): EditableRequestCondition {
  return toEditableCondition(createEmptyCondition())
}

export function createEditableTimeCondition(): EditableRequestCondition {
  return toEditableCondition(createEmptyTimeCondition())
}

export function duplicateEditableRuleGroup(
  group: EditableRequestRuleGroup
): EditableRequestRuleGroup {
  return {
    ...group,
    id: nextRequestRuleEditorId('rule'),
    conditions: group.conditions.map((condition) => ({
      ...condition,
      id: nextRequestRuleEditorId('cond'),
    })),
  }
}

export function isEmptyParamHeaderCondition(
  condition: RequestCondition
): boolean {
  if (condition.source === 'time') return false
  const phCond = condition as ParamHeaderCondition
  return (
    phCond.path.trim() === '' &&
    phCond.value.trim() === '' &&
    (!phCond.values || phCond.values.length === 0)
  )
}

export function extractSingleBaseUnitPrice(
  document: VisualBillingDocument | null
): BaseUnitPriceContext | null {
  if (!document || document.root.kind !== 'tier') return null
  if (document.root.billingUnit !== 'request') return null
  const raw = document.root.fixedPrice.trim()
  if (!raw) return null
  const usd = Number(raw)
  if (!Number.isFinite(usd) || usd <= 0) return null
  if (document.imageCount) {
    return { usd, unitKey: 'image', priceLabelKey: 'Price per image' }
  }
  if (document.videoSeconds) {
    return { usd, unitKey: 's', priceLabelKey: 'Price per second' }
  }
  return { usd, unitKey: 'request', priceLabelKey: 'Price per request' }
}

export function computeMatchedPriceUsd(
  baseUsd: number,
  multiplierText: string
): string {
  const trimmed = multiplierText.trim()
  if (!trimmed) return ''
  const multiplier = Number(trimmed)
  if (!Number.isFinite(multiplier) || multiplier < 0) return ''
  return formatPricingNumber(baseUsd * multiplier)
}

export function computeMultiplierFromPriceUsd(
  baseUsd: number,
  priceUsdText: string
): string {
  const trimmed = priceUsdText.trim()
  if (!trimmed) return ''
  const priceUsd = Number(trimmed)
  if (!Number.isFinite(priceUsd) || priceUsd < 0 || baseUsd <= 0) return ''
  return formatPricingNumber(priceUsd / baseUsd)
}
