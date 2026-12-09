import type { TOptions } from 'i18next'

import {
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
