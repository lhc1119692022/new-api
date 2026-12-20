import type { TOptions } from 'i18next'

import {
  BILLING_PRICING_VARS,
  MATCH_CONTAINS,
  MATCH_EQ,
  MATCH_EXISTS,
  MATCH_GT,
  MATCH_GTE,
  MATCH_LT,
  MATCH_LTE,
  MATCH_NE,
  MATCH_RANGE,
  SOURCE_TIME,
  getParamHeaderValues,
  type ParamHeaderCondition,
  type ParsedTier,
  type RequestCondition,
  type RequestRuleGroup,
  type TimeCondition,
} from './billing-expr'
import { formatBillingCondition } from './billing-expression/condition-display'

type Translate = (key: string, options?: TOptions) => string

const TIME_FUNC_LABELS: Record<string, string> = {
  hour: 'Hour',
  minute: 'Minute',
  weekday: 'Weekday',
  month: 'Month',
  day: 'Day',
}

function formatTimeRangeBounds(cond: TimeCondition): string {
  const start = cond.rangeStart.trim()
  const end = cond.rangeEnd.trim()
  if (!start || !end) return ''
  if (cond.timeFunc === 'hour') {
    const startLabel = `${start.padStart(2, '0')}:00`
    const endLabel = `${end.padStart(2, '0')}:00`
    return `${startLabel}–${endLabel}`
  }
  return `${start}–${end}`
}

function formatPathList(paths: string[]): string {
  const uniquePaths = [...new Set(paths)]
  if (uniquePaths.length <= 1) return uniquePaths[0] ?? ''
  const joined = uniquePaths.join(' / ')
  const hasNested = uniquePaths.some((path) => path.includes('.'))
  if (hasNested && (uniquePaths.length >= 3 || joined.length > 48)) {
    const leaves = [
      ...new Set(
        uniquePaths.map((path) => {
          const segments = path.split('.')
          return segments.at(-1) || path
        })
      ),
    ]
    if (leaves.length >= 2) return leaves.join(' / ')
  }
  return joined
}

type SemanticParamMeta = {
  kind: string
  labelKey: string
  otherDefaultKey: string
  normalizeValue?: (raw: string) => string
}

function normalizeResolutionValue(raw: string): string {
  const trimmed = raw.trim()
  const match = /^(\d+)([pk])$/i.exec(trimmed)
  if (!match) return trimmed
  const [, digits, unit] = match
  return `${digits}${unit.toLowerCase() === 'k' ? 'K' : 'p'}`
}

const SEMANTIC_PARAM_ENTRIES: Record<string, SemanticParamMeta> = {
  resolution: {
    kind: 'resolution',
    labelKey: 'Resolution',
    otherDefaultKey: 'Other resolutions (default)',
    normalizeValue: normalizeResolutionValue,
  },
  imagesize: {
    kind: 'resolution',
    labelKey: 'Resolution',
    otherDefaultKey: 'Other resolutions (default)',
    normalizeValue: normalizeResolutionValue,
  },
  image_size: {
    kind: 'resolution',
    labelKey: 'Resolution',
    otherDefaultKey: 'Other resolutions (default)',
    normalizeValue: normalizeResolutionValue,
  },
  size: {
    kind: 'resolution',
    labelKey: 'Resolution',
    otherDefaultKey: 'Other resolutions (default)',
    normalizeValue: normalizeResolutionValue,
  },
  quality: {
    kind: 'quality',
    labelKey: 'Quality',
    otherDefaultKey: 'Other qualities (default)',
  },
  aspect_ratio: {
    kind: 'aspect_ratio',
    labelKey: 'Aspect Ratio',
    otherDefaultKey: 'Other aspect ratios (default)',
  },
  aspectratio: {
    kind: 'aspect_ratio',
    labelKey: 'Aspect Ratio',
    otherDefaultKey: 'Other aspect ratios (default)',
  },
  ratio: {
    kind: 'aspect_ratio',
    labelKey: 'Aspect Ratio',
    otherDefaultKey: 'Other aspect ratios (default)',
  },
  mode: {
    kind: 'mode',
    labelKey: 'Mode',
    otherDefaultKey: 'Other modes (default)',
  },
  fps: {
    kind: 'fps',
    labelKey: 'Frame rate',
    otherDefaultKey: 'Other frame rates (default)',
  },
  frame_rate: {
    kind: 'fps',
    labelKey: 'Frame rate',
    otherDefaultKey: 'Other frame rates (default)',
  },
  framerate: {
    kind: 'fps',
    labelKey: 'Frame rate',
    otherDefaultKey: 'Other frame rates (default)',
  },
  duration: {
    kind: 'duration',
    labelKey: 'Video Duration',
    otherDefaultKey: 'Other durations (default)',
  },
  seconds: {
    kind: 'duration',
    labelKey: 'Video Duration',
    otherDefaultKey: 'Other durations (default)',
  },
  service_tier: {
    kind: 'service_tier',
    labelKey: 'Service tier',
    otherDefaultKey: 'Other tiers (default)',
  },
  servicetier: {
    kind: 'service_tier',
    labelKey: 'Service tier',
    otherDefaultKey: 'Other tiers (default)',
  },
  enable_thinking: {
    kind: 'thinking',
    labelKey: 'Thinking mode',
    otherDefaultKey: 'Other options (default)',
  },
  thinking: {
    kind: 'thinking',
    labelKey: 'Thinking mode',
    otherDefaultKey: 'Other options (default)',
  },
  prompt_enhance: {
    kind: 'prompt_enhance',
    labelKey: 'Prompt enhancement',
    otherDefaultKey: 'Other options (default)',
  },
}

function resolveSemanticParam(paths: string[]): SemanticParamMeta | null {
  if (paths.length === 0) return null
  let shared: SemanticParamMeta | null = null
  for (const path of paths) {
    const leaf = path.trim().split('.').at(-1)?.toLowerCase() ?? ''
    const meta = SEMANTIC_PARAM_ENTRIES[leaf]
    if (!meta) return null
    if (!shared) {
      shared = meta
    } else if (shared.kind !== meta.kind) {
      return null
    }
  }
  return shared
}

function deduplicateDisplayValues(
  values: string[],
  semantic: SemanticParamMeta | null
): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const value of values) {
    const normalized = semantic?.normalizeValue
      ? semantic.normalizeValue(value)
      : value.trim()
    if (!normalized) continue
    const key = normalized.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(normalized)
  }
  return out
}

function scaleUnitPrice(base: number, mult: number): number {
  const raw = base * mult
  return raw >= 0.01 ? Number(raw.toFixed(4)) : Number(raw.toPrecision(6))
}

function getTierPrimaryPrice(tier: ParsedTier): number {
  if (tier.billingUnit === 'request' && typeof tier.fixedPrice === 'number') {
    return tier.fixedPrice
  }
  if (typeof tier.inputPrice === 'number') {
    return tier.inputPrice
  }
  for (const variable of BILLING_PRICING_VARS) {
    if (!variable.field) continue
    const val = tier[variable.field]
    if (typeof val === 'number' && Number.isFinite(val)) return val
  }
  return 0
}

function scaleParsedTier(baseTier: ParsedTier, multiplier: number): ParsedTier {
  const scaled: ParsedTier = { ...baseTier }
  if (
    baseTier.billingUnit === 'request' &&
    typeof baseTier.fixedPrice === 'number'
  ) {
    scaled.fixedPrice = scaleUnitPrice(baseTier.fixedPrice, multiplier)
  }
  for (const variable of BILLING_PRICING_VARS) {
    if (!variable.field) continue
    const val = baseTier[variable.field]
    if (typeof val === 'number' && Number.isFinite(val)) {
      scaled[variable.field] = scaleUnitPrice(val, multiplier)
    }
  }
  return scaled
}

export function expandParamMultiplierTiers(
  tiers: ParsedTier[],
  ruleGroups: RequestRuleGroup[],
  t: Translate
): { tier: ParsedTier; conditionLabel: string; isDefault: boolean }[] | null {
  if (
    tiers.length !== 1 ||
    ruleGroups.length === 0 ||
    tiers[0].conditionText ||
    tiers[0].conditions.length > 0
  ) {
    return null
  }
  const baseTier = tiers[0]
  let sharedSemantic: SemanticParamMeta | null = null
  const claimedValues = new Set<string>()
  const ruleRows: {
    tier: ParsedTier
    conditionLabel: string
    isDefault: boolean
  }[] = []

  for (const group of ruleGroups) {
    const multiplier = Number(group.multiplier)
    if (!Number.isFinite(multiplier) || multiplier <= 0) return null
    const conditions = group.conditions || []
    if (conditions.length === 0) return null
    if (group.matchMode !== 'any' && conditions.length > 1) return null

    let groupValueKeys: Set<string> | null = null
    let displayValues: string[] = []

    for (const cond of conditions) {
      if (cond.source !== 'param' || cond.mode !== MATCH_EQ) return null
      const meta = resolveSemanticParam([cond.path])
      if (!meta) return null
      if (!sharedSemantic) {
        sharedSemantic = meta
      } else if (sharedSemantic.kind !== meta.kind) {
        return null
      }
      const deduped = deduplicateDisplayValues(getParamHeaderValues(cond), meta)
      if (deduped.length === 0) return null
      const keys = new Set(deduped.map((v) => v.toLowerCase()))
      if (!groupValueKeys) {
        groupValueKeys = keys
        displayValues = deduped
      } else if (
        groupValueKeys.size !== keys.size ||
        [...groupValueKeys].some((key) => !keys.has(key))
      ) {
        return null
      }
    }

    if (!sharedSemantic || !groupValueKeys || displayValues.length === 0) {
      return null
    }
    for (const key of groupValueKeys) {
      if (claimedValues.has(key)) return null
      claimedValues.add(key)
    }

    ruleRows.push({
      tier: scaleParsedTier(baseTier, multiplier),
      conditionLabel: `${t(sharedSemantic.labelKey)} ${displayValues.join(' / ')}`,
      isDefault: false,
    })
  }

  if (!sharedSemantic) return null

  const allRows = [
    ...ruleRows,
    {
      tier: { ...baseTier },
      conditionLabel: t(sharedSemantic.otherDefaultKey),
      isDefault: true,
    },
  ]

  return allRows
    .map((row, index) => ({ row, index, price: getTierPrimaryPrice(row.tier) }))
    .sort((a, b) => a.price - b.price || a.index - b.index)
    .map(({ row }) => row)
}

function formatParamHeaderCluster(
  source: 'param' | 'header',
  paths: string[],
  mode: string,
  values: string[],
  rawValue: string,
  t: Translate
): string {
  const pathLabel = formatPathList(paths)
  if (!pathLabel) return ''
  const semantic = source === 'param' ? resolveSemanticParam(paths) : null
  if (semantic) {
    const label = t(semantic.labelKey)
    if (mode === MATCH_EXISTS) return `${label} ${t('Exists')}`
    if (mode === MATCH_CONTAINS) {
      if (!rawValue.trim()) return ''
      return `${label} ${t('Contains')} "${rawValue}"`
    }
    if (mode === MATCH_EQ || mode === MATCH_NE) {
      const deduped = deduplicateDisplayValues(
        values.length > 0 ? values : [rawValue],
        semantic
      )
      const displayValues = deduped.join(' / ')
      if (!displayValues.trim()) return ''
      return mode === MATCH_EQ
        ? `${label}: ${displayValues}`
        : `${label} ≠ ${displayValues}`
    }
    const opMap: Record<string, string> = {
      [MATCH_GT]: '>',
      [MATCH_GTE]: '≥',
      [MATCH_LT]: '<',
      [MATCH_LTE]: '≤',
    }
    if (!rawValue.trim()) return ''
    return `${label} ${opMap[mode] || '='} ${rawValue}`
  }
  const src = source === 'header' ? t('Header') : t('Body param')
  if (mode === MATCH_EXISTS) return `${src} ${pathLabel} ${t('Exists')}`
  if (mode === MATCH_CONTAINS) {
    if (!rawValue.trim()) return ''
    return `${src} ${pathLabel} ${t('Contains')} "${rawValue}"`
  }
  if (mode === MATCH_EQ || mode === MATCH_NE) {
    const displayValues = values.length > 0 ? values.join(' / ') : rawValue
    if (!displayValues.trim()) return ''
    const op = mode === MATCH_NE ? '≠' : '='
    return `${src} ${pathLabel} ${op} ${displayValues}`
  }
  const opMap: Record<string, string> = {
    [MATCH_GT]: '>',
    [MATCH_GTE]: '≥',
    [MATCH_LT]: '<',
    [MATCH_LTE]: '≤',
  }
  if (!rawValue.trim()) return ''
  return `${src} ${pathLabel} ${opMap[mode] || '='} ${rawValue}`
}

export function describeRequestRuleCondition(
  cond: RequestCondition,
  t: Translate
): string {
  if (cond.source === SOURCE_TIME) {
    const fn = t(TIME_FUNC_LABELS[cond.timeFunc] || cond.timeFunc)
    const tz = cond.timezone || 'UTC'
    if (cond.mode === MATCH_RANGE) {
      const range = formatTimeRangeBounds(cond)
      if (!range) return ''
      return `${fn} ${range} (${tz})`
    }
    if (!cond.value.trim()) return ''
    const opMap: Record<string, string> = {
      [MATCH_EQ]: '=',
      [MATCH_GTE]: '≥',
      [MATCH_LT]: '<',
    }
    return `${fn} ${opMap[cond.mode] || '='} ${cond.value} (${tz})`
  }
  const path = cond.path.trim()
  if (!path) return ''
  const values =
    cond.mode === MATCH_EQ || cond.mode === MATCH_NE
      ? getParamHeaderValues(cond)
      : []
  return formatParamHeaderCluster(
    cond.source,
    [path],
    cond.mode,
    values,
    cond.value,
    t
  )
}

type DisplayEntry =
  | {
      kind: 'cluster'
      source: 'param' | 'header'
      mode: string
      values: string[]
      rawValue: string
      paths: string[]
    }
  | { kind: 'single'; condition: RequestCondition }

function clusterKeyForAnyGroup(cond: ParamHeaderCondition): string | null {
  if (
    cond.mode !== MATCH_EQ &&
    cond.mode !== MATCH_NE &&
    cond.mode !== MATCH_CONTAINS &&
    cond.mode !== MATCH_EXISTS
  ) {
    return null
  }
  const values =
    cond.mode === MATCH_EQ || cond.mode === MATCH_NE
      ? getParamHeaderValues(cond)
      : [cond.value]
  return `${cond.source}\u0000${cond.mode}\u0000${values.join('\u0001')}`
}

export function describeRequestRuleGroup(
  group: RequestRuleGroup,
  t: Translate,
  locale = 'en'
): string {
  if (group.conditionText) {
    const formatted = formatBillingCondition(group.conditionText, t, locale)
    if (formatted) return formatted
  }

  const conditions = group.conditions || []
  if (conditions.length === 0) return group.conditionText || ''

  const matchMode = group.matchMode === 'any' ? 'any' : 'all'
  const entries: DisplayEntry[] = []
  const clusterIndices = new Map<string, number>()

  for (const condition of conditions) {
    if (matchMode === 'any' && condition.source !== SOURCE_TIME) {
      const path = condition.path.trim()
      const key = path ? clusterKeyForAnyGroup(condition) : null
      if (key) {
        const existingIndex = clusterIndices.get(key)
        if (existingIndex !== undefined) {
          const existing = entries[existingIndex]
          if (existing.kind === 'cluster') {
            existing.paths.push(path)
            continue
          }
        }
        clusterIndices.set(key, entries.length)
        entries.push({
          kind: 'cluster',
          source: condition.source,
          mode: condition.mode,
          values:
            condition.mode === MATCH_EQ || condition.mode === MATCH_NE
              ? getParamHeaderValues(condition)
              : [],
          rawValue: condition.value,
          paths: [path],
        })
        continue
      }
    }
    entries.push({ kind: 'single', condition })
  }

  const parts = entries
    .map((entry) =>
      entry.kind === 'cluster'
        ? formatParamHeaderCluster(
            entry.source,
            entry.paths,
            entry.mode,
            entry.values,
            entry.rawValue,
            t
          )
        : describeRequestRuleCondition(entry.condition, t)
    )
    .filter(Boolean)

  if (parts.length === 0) return group.conditionText || ''
  if (parts.length === 1) return parts[0]

  const separatorKey =
    matchMode === 'any' ? '{{first}} or {{second}}' : '{{first}} and {{second}}'
  let text = parts[0]
  for (const part of parts.slice(1)) {
    text = t(separatorKey, {
      first: text,
      second: part,
      interpolation: { escapeValue: false },
    })
  }
  return text
}
