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
/**
 * Billing expression parsing utilities.
 *
 * Parses the dynamic billing expression format so that the pricing breakdown
 * UI can be rendered from the same backend expressions.
 *
 * Display adapters intentionally accept fewer shapes than the shared
 * simulator. Existing ordered-tier, task-unit and request-rule contracts
 * stay intact; executable custom expressions do not imply fixed unit prices.
 */

import type { BillingUsageSchema } from '../types'
import {
  flattenBinary,
  readTokenTierChain,
  readTaskTierChain,
  readTimeTokenPricing,
  type TokenTier,
} from './billing-expression/display'
import { compileBillingExpression } from './billing-expression/parser'
import {
  splitExpressionAtTopLevel,
  unwrapExpressionParens,
} from './billing-expression/structure'
import type { ExpressionNode } from './billing-expression/types'

// ---------------------------------------------------------------------------
// Variable registry
// ---------------------------------------------------------------------------

export type BillingVar = {
  key: string
  field: string | null
  tierField: string | null
  label: string
  shortLabel: string
  side: 'input' | 'output' | 'condition'
  isBase?: boolean
  isConditionOnly?: boolean
  group?: string
}

export const BILLING_VARS: BillingVar[] = [
  {
    key: 'p',
    field: 'inputPrice',
    tierField: 'input_unit_cost',
    label: 'Input price',
    shortLabel: 'Input',
    side: 'input',
    isBase: true,
  },
  {
    key: 'c',
    field: 'outputPrice',
    tierField: 'output_unit_cost',
    label: 'Completion price',
    shortLabel: 'Output',
    side: 'output',
    isBase: true,
  },
  {
    key: 'len',
    field: null,
    tierField: null,
    label: 'Input length',
    shortLabel: 'Length',
    side: 'condition',
    isConditionOnly: true,
  },
  {
    key: 'cr',
    field: 'cacheReadPrice',
    tierField: 'cache_read_unit_cost',
    label: 'Cache read price',
    shortLabel: 'Cache Read',
    side: 'input',
    group: 'cache',
  },
  {
    key: 'cc',
    field: 'cacheCreatePrice',
    tierField: 'cache_create_unit_cost',
    label: 'Cache create price',
    shortLabel: 'Cache Write',
    side: 'input',
    group: 'cache',
  },
  {
    key: 'img_cr',
    field: 'imageCachePrice',
    tierField: 'image_cache_unit_cost',
    label: 'Image cache input price',
    shortLabel: 'Image Cache',
    side: 'input',
    group: 'cache',
  },
  {
    key: 'cc1h',
    field: 'cacheCreate1hPrice',
    tierField: 'cache_create_1h_unit_cost',
    label: 'Cache create (1h) price',
    shortLabel: 'Cache Write (1h)',
    side: 'input',
    group: 'cache',
  },
  {
    key: 'cc12h',
    field: 'cacheCreate12hPrice',
    tierField: 'cache_create_12h_unit_cost',
    label: 'Cache create (12h) price',
    shortLabel: 'Cache Write (12h)',
    side: 'input',
    group: 'cache',
  },
  {
    key: 'img',
    field: 'imagePrice',
    tierField: 'image_unit_cost',
    label: 'Image input price',
    shortLabel: 'Image In',
    side: 'input',
    group: 'media',
  },
  {
    key: 'img_o',
    field: 'imageOutputPrice',
    tierField: 'image_output_unit_cost',
    label: 'Image output price',
    shortLabel: 'Image Out',
    side: 'output',
    group: 'media',
  },
  {
    key: 'ai',
    field: 'audioInputPrice',
    tierField: 'audio_input_unit_cost',
    label: 'Audio input price',
    shortLabel: 'Audio In',
    side: 'input',
    group: 'media',
  },
  {
    key: 'ao',
    field: 'audioOutputPrice',
    tierField: 'audio_output_unit_cost',
    label: 'Audio output price',
    shortLabel: 'Audio Out',
    side: 'output',
    group: 'media',
  },
]

/** Vars that have real price fields (excludes condition-only vars like `len`) */
export const BILLING_PRICING_VARS: BillingVar[] = BILLING_VARS.filter(
  (v) => !v.isConditionOnly
)

/** Vars valid in tier conditions (`p`, `c`, `len`) */
export const BILLING_CONDITION_VARS: string[] = BILLING_VARS.filter(
  (v) => v.isBase || v.isConditionOnly
).map((v) => v.key)

const BILLING_VAR_KEY_TO_FIELD = Object.fromEntries(
  BILLING_PRICING_VARS.map((v) => [v.key, v.field as string])
) as Record<string, string>

export const BILLING_EXTRA_VARS: BillingVar[] = BILLING_VARS.filter(
  (v) => !v.isBase && !v.isConditionOnly
)

export const BILLING_CACHE_VAR_MAP = BILLING_EXTRA_VARS.map((v) => ({
  field: v.tierField as string,
  exprVar: v.key,
}))

/** Long-lived cache writes cost a fixed multiple of the `cc` write price. */
export const CLAUDE_CACHE_CREATION_1H_MULTIPLIER = 6 / 3.75
export const OPENAI_CACHE_CREATION_12H_MULTIPLIER = 2

// ---------------------------------------------------------------------------
// Request rule constants
// ---------------------------------------------------------------------------

export const SOURCE_PARAM = 'param'
export const SOURCE_HEADER = 'header'
export const SOURCE_TIME = 'time'

export const MATCH_EQ = 'eq'
export const MATCH_NE = 'ne'
export const MATCH_CONTAINS = 'contains'
export const MATCH_GT = 'gt'
export const MATCH_GTE = 'gte'
export const MATCH_LT = 'lt'
export const MATCH_LTE = 'lte'
export const MATCH_EXISTS = 'exists'
export const MATCH_RANGE = 'range'

export const TIME_FUNCS = ['hour', 'minute', 'weekday', 'month', 'day'] as const
export type TimeFunc = (typeof TIME_FUNCS)[number]

export const COMMON_TIMEZONES: { value: string; label: string }[] = [
  { value: 'Asia/Shanghai', label: 'UTC+8 Shanghai (Asia/Shanghai)' },
  { value: 'UTC', label: 'UTC' },
  { value: 'America/New_York', label: 'UTC-5 New York (America/New_York)' },
  {
    value: 'America/Los_Angeles',
    label: 'UTC-8 Los Angeles (America/Los_Angeles)',
  },
  { value: 'America/Chicago', label: 'UTC-6 Chicago (America/Chicago)' },
  { value: 'Europe/London', label: 'UTC+0 London (Europe/London)' },
  { value: 'Europe/Berlin', label: 'UTC+1 Berlin (Europe/Berlin)' },
  { value: 'Asia/Tokyo', label: 'UTC+9 Tokyo (Asia/Tokyo)' },
  { value: 'Asia/Singapore', label: 'UTC+8 Singapore (Asia/Singapore)' },
  { value: 'Asia/Seoul', label: 'UTC+9 Seoul (Asia/Seoul)' },
  { value: 'Australia/Sydney', label: 'UTC+10 Sydney (Australia/Sydney)' },
]

const NUMERIC_LITERAL_REGEX = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/

export type RequestRuleMatchMode = 'all' | 'any'

export type ParamHeaderCondition = {
  source: 'param' | 'header'
  path: string
  mode: string
  value: string
  values?: string[]
}

export type TimeCondition = {
  source: 'time'
  timeFunc: TimeFunc
  timezone: string
  mode: string
  value: string
  rangeStart: string
  rangeEnd: string
}

export type RequestCondition = TimeCondition | ParamHeaderCondition

export type RequestRuleGroup = {
  conditions: RequestCondition[]
  multiplier: string
  matchMode?: RequestRuleMatchMode
  conditionText?: string
  matched?: boolean
}

export type RequestRuleTrace = {
  cond: string
  multiplier: number
  matched: boolean
}

export type TierCondition = {
  var: 'p' | 'c' | 'len'
  op: '<' | '<=' | '>' | '>='
  value: number
}

export type ParsedTier = {
  billingUnit?: 'token' | 'request'
  fixedPrice?: number
  imageCount?: boolean
  videoSeconds?: boolean
  conditionText?: string
  label: string
  conditions: TierCondition[]
  [field: string]: unknown
}

export type TaskTierCondition = {
  field: string
  value: string
}

export type ParsedTaskTier = {
  conditionText?: string
  label: string
  conditions: TaskTierCondition[]
  constant: number
  unitPrices: Record<string, number>
}

// ---------------------------------------------------------------------------
// Tier parser
// ---------------------------------------------------------------------------

function mapTokenTier(
  tier: TokenTier & { conditionText?: string }
): ParsedTier {
  return {
    label: tier.label,
    ...(tier.imageCount ? { imageCount: true } : {}),
    ...(tier.videoSeconds ? { videoSeconds: true } : {}),
    conditions: tier.conditions,
    ...(tier.billingUnit === 'request'
      ? { billingUnit: tier.billingUnit, fixedPrice: tier.fixedPrice }
      : {}),
    ...(tier.conditionText ? { conditionText: tier.conditionText } : {}),
    ...Object.fromEntries(
      Object.entries(tier.prices).map(([key, price]) => [
        BILLING_VAR_KEY_TO_FIELD[key],
        price,
      ])
    ),
  }
}

export function parseTiersFromExpr(exprStr: string): ParsedTier[] {
  if (!exprStr) return []
  const compiled = compileBillingExpression(exprStr)
  if (compiled.status !== 'ready') return []
  const canonical = readTokenTierChain(compiled.ast)
  if (canonical) return canonical.map(mapTokenTier)
  return readTimeTokenPricing(exprStr)?.tiers.map(mapTokenTier) ?? []
}

/** Current-time selection is exclusively for summaries; detail and log callers retain all rows. */
export function getCurrentTimePricingTiers(
  exprStr: string,
  now: Date
): ParsedTier[] | null {
  return (
    readTimeTokenPricing(exprStr, now)?.currentTiers.map(mapTokenTier) ?? null
  )
}

export function parseTaskTiersFromExpr(
  exprStr: string,
  schema: BillingUsageSchema | null | undefined,
  includeBooleanConditions = false
): ParsedTaskTier[] {
  if (!exprStr || !schema || Object.keys(schema).length === 0) return []
  const { billingExpr } = splitBillingExprAndRequestRules(exprStr)
  const compiled = compileBillingExpression(billingExpr)
  if (compiled.status !== 'ready') return []
  return readTaskTierChain(compiled.ast, schema, includeBooleanConditions) ?? []
}

export function normalizeTierLabel(label: string | undefined): string {
  if (!label) return ''
  return label
    .replaceAll(/<[=＝]?|≤|＜[=＝]?/g, '<')
    .replaceAll(/>[=＝]?|≥|＞[=＝]?/g, '>')
    .replaceAll(/\s+/g, '')
    .toLowerCase()
}

// ---------------------------------------------------------------------------
// Request rule parser
// ---------------------------------------------------------------------------

function splitTopLevelMultiply(expr: string): string[] {
  return splitExpressionAtTopLevel(expr, '*')
}

export function splitConditionValues(raw: string): string[] {
  return raw
    .split(/[,，]/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
}

export function getParamHeaderValues(cond: ParamHeaderCondition): string[] {
  if (Array.isArray(cond.values) && cond.values.length > 0) {
    return cond.values.map((item) => String(item))
  }
  return splitConditionValues(cond.value)
}

// Time function value domains. Values outside these ranges are invalid for
// the corresponding time function (e.g. hour() is 0-23) and would otherwise
// produce always-true conditions like hour >= -1 || hour < -5.
const TIME_FUNC_RANGES: Record<TimeFunc, [number, number]> = {
  hour: [0, 23],
  minute: [0, 59],
  weekday: [0, 6],
  month: [1, 12],
  day: [1, 31],
}

function isTimeValueInRange(timeFunc: TimeFunc, text: string): boolean {
  if (!NUMERIC_LITERAL_REGEX.test(text)) return false
  const value = Number(text)
  if (!Number.isInteger(value)) return false
  const [min, max] = TIME_FUNC_RANGES[timeFunc]
  return value >= min && value <= max
}

function extractLiteralText(
  node: ExpressionNode,
  source: string
): { text: string; isString: boolean } | null {
  if (node.kind === 'literal') {
    if (typeof node.value === 'string') {
      return { text: node.value, isString: true }
    }
    if (typeof node.value === 'number') {
      return {
        text: source.slice(node.start, node.end).trim(),
        isString: false,
      }
    }
    if (typeof node.value === 'boolean') {
      return { text: String(node.value), isString: false }
    }
    return null
  }
  if (
    node.kind === 'unary' &&
    node.operator === '-' &&
    node.operand.kind === 'literal' &&
    typeof node.operand.value === 'number'
  ) {
    return {
      text: `-${source.slice(node.operand.start, node.operand.end).trim()}`,
      isString: false,
    }
  }
  return null
}

function extractParamOrHeaderCall(
  node: ExpressionNode
): { source: 'param' | 'header'; path: string } | null {
  if (
    node.kind === 'call' &&
    (node.name === 'param' || node.name === 'header') &&
    node.args.length === 1 &&
    node.args[0].kind === 'literal' &&
    typeof node.args[0].value === 'string' &&
    node.args[0].value.length > 0
  ) {
    return { source: node.name, path: node.args[0].value }
  }
  return null
}

function extractTimeCall(
  node: ExpressionNode
): { timeFunc: TimeFunc; timezone: string } | null {
  if (
    node.kind === 'call' &&
    isTimeFunc(node.name) &&
    node.args.length === 1 &&
    node.args[0].kind === 'literal' &&
    typeof node.args[0].value === 'string' &&
    node.args[0].value.length > 0
  ) {
    return { timeFunc: node.name, timezone: node.args[0].value }
  }
  return null
}

function tryParseScalarTimeNode(
  node: ExpressionNode,
  source: string
): TimeCondition | null {
  if (node.kind !== 'binary') return null
  const opMap: Record<string, string> = {
    '==': MATCH_EQ,
    '>=': MATCH_GTE,
    '<': MATCH_LT,
  }
  const mode = opMap[node.operator]
  if (!mode) return null
  const call = extractTimeCall(node.left)
  if (!call) return null
  const literal = extractLiteralText(node.right, source)
  if (!literal || literal.isString) return null
  if (!isTimeValueInRange(call.timeFunc, literal.text)) return null
  return {
    source: 'time',
    timeFunc: call.timeFunc,
    timezone: call.timezone,
    mode,
    value: literal.text,
    rangeStart: '',
    rangeEnd: '',
  }
}

function mergeTimeRangePair(
  lower: TimeCondition | null,
  upper: TimeCondition | null,
  operator: '&&' | '||',
  allowAnyOrderOr: boolean
): TimeCondition | null {
  if (!lower || !upper) return null
  if (lower.timeFunc !== upper.timeFunc || lower.timezone !== upper.timezone) {
    return null
  }
  if (lower.mode !== MATCH_GTE || upper.mode !== MATCH_LT) return null
  if (
    operator === '||' &&
    !allowAnyOrderOr &&
    Number(lower.value) <= Number(upper.value)
  ) {
    return null
  }
  return {
    source: 'time',
    timeFunc: lower.timeFunc,
    timezone: lower.timezone,
    mode: MATCH_RANGE,
    value: '',
    rangeStart: lower.value,
    rangeEnd: upper.value,
  }
}

function tryParseTimeRangeNode(
  node: ExpressionNode,
  source: string,
  allowAnyOrderOr = true
): TimeCondition | null {
  if (
    node.kind !== 'binary' ||
    (node.operator !== '&&' && node.operator !== '||')
  ) {
    return null
  }
  return mergeTimeRangePair(
    tryParseScalarTimeNode(node.left, source),
    tryParseScalarTimeNode(node.right, source),
    node.operator,
    allowAnyOrderOr
  )
}

function makeParamHeaderEqCondition(
  source: 'param' | 'header',
  path: string,
  mode: typeof MATCH_EQ | typeof MATCH_NE,
  text: string
): ParamHeaderCondition {
  if (/[,，]/.test(text)) {
    return { source, path, mode, value: text, values: [text] }
  }
  return { source, path, mode, value: text }
}

function tryParseLeafParamHeaderNode(
  node: ExpressionNode,
  source: string
): ParamHeaderCondition | null {
  if (
    node.kind === 'call' &&
    node.name === 'has' &&
    node.args.length === 2 &&
    node.args[1].kind === 'literal' &&
    typeof node.args[1].value === 'string'
  ) {
    const target = extractParamOrHeaderCall(node.args[0])
    if (!target) return null
    return {
      source: target.source,
      path: target.path,
      mode: MATCH_CONTAINS,
      value: node.args[1].value,
    }
  }

  if (node.kind !== 'binary') return null
  const target = extractParamOrHeaderCall(node.left)
  if (!target) return null

  if (
    node.operator === '!=' &&
    target.source === 'header' &&
    node.right.kind === 'literal' &&
    node.right.value === ''
  ) {
    return {
      source: 'header',
      path: target.path,
      mode: MATCH_EXISTS,
      value: '',
    }
  }

  if (
    node.operator === '!=' &&
    target.source === 'param' &&
    node.right.kind === 'literal' &&
    node.right.value === null
  ) {
    return { source: 'param', path: target.path, mode: MATCH_EXISTS, value: '' }
  }

  if (node.operator === '==' || node.operator === '!=') {
    const literal = extractLiteralText(node.right, source)
    if (!literal) return null
    const mode = node.operator === '==' ? MATCH_EQ : MATCH_NE
    return makeParamHeaderEqCondition(
      target.source,
      target.path,
      mode,
      literal.text
    )
  }

  const numericOpMap: Record<string, string> = {
    '>': MATCH_GT,
    '>=': MATCH_GTE,
    '<': MATCH_LT,
    '<=': MATCH_LTE,
  }
  const numericMode = numericOpMap[node.operator]
  if (numericMode && target.source === 'param') {
    const literal = extractLiteralText(node.right, source)
    if (
      !literal ||
      literal.isString ||
      !NUMERIC_LITERAL_REGEX.test(literal.text)
    ) {
      return null
    }
    return {
      source: 'param',
      path: target.path,
      mode: numericMode,
      value: literal.text,
    }
  }

  return null
}

function tryParseGuardedParamPair(
  first: ExpressionNode,
  second: ExpressionNode,
  source: string
): ParamHeaderCondition | null {
  const guard = tryParseLeafParamHeaderNode(first, source)
  if (!guard || guard.source !== 'param' || guard.mode !== MATCH_EXISTS) {
    return null
  }
  const checked = tryParseLeafParamHeaderNode(second, source)
  if (!checked || checked.source !== 'param' || checked.path !== guard.path) {
    return null
  }
  if (
    checked.mode === MATCH_CONTAINS ||
    checked.mode === MATCH_GT ||
    checked.mode === MATCH_GTE ||
    checked.mode === MATCH_LT ||
    checked.mode === MATCH_LTE
  ) {
    return checked
  }
  return null
}

function tryParseMultiValueNode(
  node: ExpressionNode,
  source: string
): ParamHeaderCondition | null {
  if (
    node.kind !== 'binary' ||
    (node.operator !== '||' && node.operator !== '&&')
  ) {
    return null
  }
  const expectedMode = node.operator === '||' ? MATCH_EQ : MATCH_NE
  const leaves = flattenBinary(node, node.operator)
  if (leaves.length < 2) return null
  let targetSource: 'param' | 'header' | null = null
  let targetPath: string | null = null
  const values: string[] = []
  for (const leaf of leaves) {
    const parsed = tryParseLeafParamHeaderNode(leaf, source)
    if (!parsed || parsed.mode !== expectedMode) return null
    const parsedValues = getParamHeaderValues(parsed)
    if (parsedValues.length === 0) return null
    if (targetSource === null) {
      targetSource = parsed.source
      targetPath = parsed.path
    } else if (parsed.source !== targetSource || parsed.path !== targetPath) {
      return null
    }
    for (const val of parsedValues) {
      if (!values.includes(val)) values.push(val)
    }
  }
  if (!targetSource || !targetPath || values.length === 0) return null
  return {
    source: targetSource,
    path: targetPath,
    mode: expectedMode,
    value: values.join(', '),
    values,
  }
}

function tryParseSingleConditionNode(
  node: ExpressionNode,
  source: string
): RequestCondition | null {
  const timeRange = tryParseTimeRangeNode(node, source, true)
  if (timeRange) return timeRange

  const scalarTime = tryParseScalarTimeNode(node, source)
  if (scalarTime) return scalarTime

  const leaf = tryParseLeafParamHeaderNode(node, source)
  if (leaf) return leaf

  if (node.kind === 'binary' && node.operator === '&&') {
    const guarded = tryParseGuardedParamPair(node.left, node.right, source)
    if (guarded) return guarded
    const multiNe = tryParseMultiValueNode(node, source)
    if (multiNe) return multiNe
  }

  if (node.kind === 'binary' && node.operator === '||') {
    const multiEq = tryParseMultiValueNode(node, source)
    if (multiEq) return multiEq
  }

  return null
}

function collapseMultiValueConditions(
  conditions: RequestCondition[],
  targetMode: typeof MATCH_EQ | typeof MATCH_NE
): RequestCondition[] {
  const collapsed: RequestCondition[] = []
  const groupedIndices = new Map<string, number>()
  for (const cond of conditions) {
    if (cond.source === 'time' || cond.mode !== targetMode) {
      collapsed.push(cond)
      continue
    }
    const key = `${cond.source}\u0000${cond.path}`
    const existingIndex = groupedIndices.get(key)
    const incomingValues = getParamHeaderValues(cond)
    if (incomingValues.length === 0) {
      collapsed.push(cond)
      continue
    }
    if (existingIndex === undefined) {
      groupedIndices.set(key, collapsed.length)
      collapsed.push(cond)
      continue
    }
    const existing = collapsed[existingIndex] as ParamHeaderCondition
    const mergedValues = [...getParamHeaderValues(existing)]
    for (const val of incomingValues) {
      if (!mergedValues.includes(val)) mergedValues.push(val)
    }
    collapsed[existingIndex] = {
      ...existing,
      value: mergedValues.join(', '),
      values: mergedValues,
    }
  }
  return collapsed
}

function tryParseConditionGroupAst(
  node: ExpressionNode,
  source: string
): { conditions: RequestCondition[]; matchMode: RequestRuleMatchMode } | null {
  const wholeTimeRange = tryParseTimeRangeNode(node, source, true)
  if (wholeTimeRange) {
    return { conditions: [wholeTimeRange], matchMode: 'all' }
  }

  if (node.kind === 'binary' && node.operator === '&&') {
    const wholeGuarded = tryParseGuardedParamPair(node.left, node.right, source)
    if (wholeGuarded) {
      return { conditions: [wholeGuarded], matchMode: 'all' }
    }
  }

  if (
    node.kind === 'binary' &&
    (node.operator === '&&' || node.operator === '||')
  ) {
    const operator = node.operator
    const matchMode: RequestRuleMatchMode = operator === '||' ? 'any' : 'all'
    const parts = flattenBinary(node, operator)
    const conditions: RequestCondition[] = []
    for (let index = 0; index < parts.length; index += 1) {
      const current = parts[index]
      const next = index + 1 < parts.length ? parts[index + 1] : null
      if (next && operator === '&&') {
        const guarded = tryParseGuardedParamPair(current, next, source)
        if (guarded) {
          conditions.push(guarded)
          index += 1
          continue
        }
      }
      if (next) {
        const mergedTime = mergeTimeRangePair(
          tryParseScalarTimeNode(current, source),
          tryParseScalarTimeNode(next, source),
          operator,
          false
        )
        if (mergedTime) {
          conditions.push(mergedTime)
          index += 1
          continue
        }
      }
      const single = tryParseSingleConditionNode(current, source)
      if (!single) return null
      conditions.push(single)
    }
    if (conditions.length === 0) return null
    const mergedConditions = collapseMultiValueConditions(
      conditions,
      matchMode === 'any' ? MATCH_EQ : MATCH_NE
    )
    return { conditions: mergedConditions, matchMode }
  }

  const single = tryParseSingleConditionNode(node, source)
  if (!single) return null
  return { conditions: [single], matchMode: 'all' }
}

function tryParseRequestRuleConditionGroup(
  conditionStr: string
): { conditions: RequestCondition[]; matchMode: RequestRuleMatchMode } | null {
  const trimmed = (conditionStr || '').trim()
  if (!trimmed) return null
  const compiled = compileBillingExpression(trimmed)
  if (compiled.status !== 'ready') return null
  return tryParseConditionGroupAst(compiled.ast, trimmed)
}

function tryParseRuleGroupFactor(part: string): RequestRuleGroup | null {
  const trimmed = (part || '').trim()
  if (!trimmed) return null
  const compiled = compileBillingExpression(trimmed)
  if (compiled.status !== 'ready') return null
  const ast = compiled.ast
  if (
    ast.kind !== 'conditional' ||
    ast.yes.kind !== 'literal' ||
    typeof ast.yes.value !== 'number' ||
    !Number.isFinite(ast.yes.value) ||
    ast.yes.value < 0 ||
    ast.no.kind !== 'literal' ||
    ast.no.value !== 1
  ) {
    return null
  }
  const parsedGroup = tryParseConditionGroupAst(ast.condition, trimmed)
  if (!parsedGroup) return null
  const rawMultiplier = trimmed.slice(ast.yes.start, ast.yes.end).trim()
  const multiplier = NUMERIC_LITERAL_REGEX.test(rawMultiplier)
    ? rawMultiplier
    : String(ast.yes.value)
  return {
    conditions: parsedGroup.conditions,
    matchMode: parsedGroup.matchMode,
    multiplier,
  }
}

export function requestRuleGroupsFromTrace(
  requestRules: RequestRuleTrace[]
): RequestRuleGroup[] {
  return requestRules.map((rule) => {
    const conditionText = rule.cond.trim()
    const parsed = tryParseRequestRuleConditionGroup(conditionText)
    return {
      conditions: parsed?.conditions || [],
      matchMode: parsed?.matchMode,
      multiplier: String(rule.multiplier),
      conditionText,
      matched: rule.matched,
    }
  })
}

export function tryParseRequestRuleExpr(
  expr: string
): RequestRuleGroup[] | null {
  const trimmed = (expr || '').trim()
  if (!trimmed) return []

  const parts = splitTopLevelMultiply(trimmed)
  const groups: RequestRuleGroup[] = []
  for (const part of parts) {
    const group = tryParseRuleGroupFactor(part)
    if (!group) return null
    groups.push(group)
  }
  return groups
}

// ---------------------------------------------------------------------------
// Combine / split billing expr and request rules
// ---------------------------------------------------------------------------

function unwrapOuterParens(expr: string): string {
  return unwrapExpressionParens(expr)
}

export function splitBillingExprAndRequestRules(expr: string): {
  billingExpr: string
  requestRuleExpr: string
} {
  const trimmed = (expr || '').trim()
  if (!trimmed) return { billingExpr: '', requestRuleExpr: '' }

  const parts = splitTopLevelMultiply(trimmed)
  if (parts.length <= 1) return { billingExpr: trimmed, requestRuleExpr: '' }

  const ruleParts: string[] = []
  const baseParts: string[] = []

  parts.forEach((part) => {
    const parsed = tryParseRequestRuleExpr(part)
    const compiled = compileBillingExpression(part)
    const traced =
      compiled.status === 'ready' &&
      compiled.requestRules.some((rule) => rule.node === compiled.ast)
    if ((parsed && parsed.length > 0) || traced) {
      ruleParts.push(part)
    } else {
      baseParts.push(part)
    }
  })

  const quantityParts = baseParts.filter((part) => {
    const unwrapped = unwrapOuterParens(part)
    return unwrapped === 'image_count' || unwrapped === 'video_seconds'
  })
  if (ruleParts.length === 0 || baseParts.length - quantityParts.length !== 1) {
    return { billingExpr: trimmed, requestRuleExpr: '' }
  }

  return {
    billingExpr: baseParts.map(unwrapOuterParens).join(' * '),
    requestRuleExpr: ruleParts.join(' * '),
  }
}

export function combineBillingExpr(
  baseExpr: string,
  requestRuleExpr: string
): string {
  const base = (baseExpr || '').trim()
  const rules = (requestRuleExpr || '').trim()
  if (!base) return ''
  if (!rules) return base
  return `(${base}) * ${rules}`
}

// ---------------------------------------------------------------------------
// Editor: empty constructors
// ---------------------------------------------------------------------------

export function createEmptyCondition(): ParamHeaderCondition {
  return { source: 'param', path: '', mode: MATCH_EQ, value: '' }
}

export function createEmptyTimeCondition(): TimeCondition {
  return {
    source: 'time',
    timeFunc: 'hour',
    timezone: 'Asia/Shanghai',
    mode: MATCH_GTE,
    value: '',
    rangeStart: '',
    rangeEnd: '',
  }
}

export function createEmptyRuleGroup(): RequestRuleGroup {
  return {
    conditions: [createEmptyCondition()],
    matchMode: 'all',
    multiplier: '',
  }
}

export function createEmptyTimeRuleGroup(): RequestRuleGroup {
  return {
    conditions: [createEmptyTimeCondition()],
    matchMode: 'all',
    multiplier: '',
  }
}

// ---------------------------------------------------------------------------
// Editor: match option helpers
// ---------------------------------------------------------------------------

export type MatchOption = { value: string; labelKey: string }

export function getRequestRuleMatchOptions(source: string): MatchOption[] {
  if (source === SOURCE_TIME) {
    return [
      { value: MATCH_EQ, labelKey: 'Equals' },
      { value: MATCH_GTE, labelKey: 'Greater than or equal' },
      { value: MATCH_LT, labelKey: 'Less than' },
      { value: MATCH_RANGE, labelKey: 'Overnight range' },
    ]
  }
  const base: MatchOption[] = [
    { value: MATCH_EQ, labelKey: 'Equals' },
    { value: MATCH_NE, labelKey: 'Not Equals' },
    { value: MATCH_CONTAINS, labelKey: 'Contains' },
    { value: MATCH_EXISTS, labelKey: 'Exists' },
  ]
  if (source === SOURCE_HEADER) return base
  return [
    ...base,
    { value: MATCH_GT, labelKey: 'Greater than' },
    { value: MATCH_GTE, labelKey: 'Greater than or equal' },
    { value: MATCH_LT, labelKey: 'Less than' },
    { value: MATCH_LTE, labelKey: 'Less than or equal' },
  ]
}

// ---------------------------------------------------------------------------
// Editor: normalize a single condition
// ---------------------------------------------------------------------------

function isTimeFunc(value: unknown): value is TimeFunc {
  return typeof value === 'string' && TIME_FUNCS.includes(value as TimeFunc)
}

export function normalizeCondition(
  cond: Partial<RequestCondition> | null | undefined
): RequestCondition {
  let source: RequestCondition['source'] = 'param'
  if (cond?.source === 'time') {
    source = 'time'
  } else if (cond?.source === 'header') {
    source = 'header'
  }

  if (source === 'time') {
    const timeCond = cond as Partial<TimeCondition> | null | undefined
    const timeFunc: TimeFunc = isTimeFunc(timeCond?.timeFunc)
      ? timeCond.timeFunc
      : 'hour'
    const options = getRequestRuleMatchOptions(SOURCE_TIME)
    const mode = options.some((item) => item.value === timeCond?.mode)
      ? (timeCond?.mode as string)
      : MATCH_GTE
    return {
      source: 'time',
      timeFunc,
      timezone: timeCond?.timezone || 'Asia/Shanghai',
      mode,
      value: timeCond?.value == null ? '' : String(timeCond.value),
      rangeStart:
        timeCond?.rangeStart == null ? '' : String(timeCond.rangeStart),
      rangeEnd: timeCond?.rangeEnd == null ? '' : String(timeCond.rangeEnd),
    }
  }

  const phCond = cond as Partial<ParamHeaderCondition> | null | undefined
  const options = getRequestRuleMatchOptions(source)
  const mode = options.some((item) => item.value === phCond?.mode)
    ? (phCond?.mode as string)
    : MATCH_EQ
  const supportsMultiValue = mode === MATCH_EQ || mode === MATCH_NE
  const values =
    supportsMultiValue &&
    Array.isArray(phCond?.values) &&
    phCond.values.length > 0
      ? phCond.values.map((item) => String(item))
      : undefined
  return {
    source,
    path: phCond?.path || '',
    mode,
    value: phCond?.value == null ? '' : String(phCond.value),
    ...(values ? { values } : {}),
  }
}

// ---------------------------------------------------------------------------
// Editor: build expression strings
// ---------------------------------------------------------------------------

function buildExprLiteral(
  source: 'param' | 'header',
  mode: string,
  value: string
): string {
  const text = String(value || '').trim()
  if (source === 'header' || mode === MATCH_CONTAINS) {
    return JSON.stringify(text)
  }
  if (text === 'true' || text === 'false') return text
  if (NUMERIC_LITERAL_REGEX.test(text)) return text
  return JSON.stringify(text)
}

function buildTimeConditionExpr(cond: TimeCondition): string {
  const normalized = normalizeCondition(cond) as TimeCondition
  const { timeFunc, timezone, mode } = normalized
  const tz = JSON.stringify(timezone)
  const fn = `${timeFunc}(${tz})`

  if (mode === MATCH_RANGE) {
    const s = normalized.rangeStart.trim()
    const e = normalized.rangeEnd.trim()
    if (!isTimeValueInRange(timeFunc, s) || !isTimeValueInRange(timeFunc, e)) {
      return ''
    }
    // Overnight range (start > end) crosses the day boundary, e.g. 21-6.
    // A within-day range (start <= end), e.g. 9-12, must use && so the
    // condition is not a tautology that always applies the multiplier.
    const sNum = Number(s)
    const eNum = Number(e)
    if (sNum > eNum) {
      return `${fn} >= ${s} || ${fn} < ${e}`
    }
    return `${fn} >= ${s} && ${fn} < ${e}`
  }
  const v = normalized.value.trim()
  if (!isTimeValueInRange(timeFunc, v)) return ''
  const opMap: Record<string, string> = {
    [MATCH_EQ]: '==',
    [MATCH_GTE]: '>=',
    [MATCH_LT]: '<',
  }
  return `${fn} ${opMap[mode] || '=='} ${v}`
}

function buildRequestConditionExpr(cond: RequestCondition): string {
  if (cond.source === 'time') return buildTimeConditionExpr(cond)
  const normalized = normalizeCondition(cond) as ParamHeaderCondition
  const path = normalized.path.trim()
  if (!path) return ''

  const sourceExpr =
    normalized.source === 'header'
      ? `header(${JSON.stringify(path)})`
      : `param(${JSON.stringify(path)})`

  switch (normalized.mode) {
    case MATCH_EXISTS:
      return normalized.source === 'header'
        ? `${sourceExpr} != ""`
        : `${sourceExpr} != nil`
    case MATCH_CONTAINS:
      return normalized.source === 'header'
        ? `has(${sourceExpr}, ${buildExprLiteral(normalized.source, normalized.mode, normalized.value)})`
        : `${sourceExpr} != nil && has(${sourceExpr}, ${buildExprLiteral(normalized.source, normalized.mode, normalized.value)})`
    case MATCH_GT:
    case MATCH_GTE:
    case MATCH_LT:
    case MATCH_LTE: {
      const opMap: Record<string, string> = {
        [MATCH_GT]: '>',
        [MATCH_GTE]: '>=',
        [MATCH_LT]: '<',
        [MATCH_LTE]: '<=',
      }
      const numText = String(normalized.value).trim()
      if (!NUMERIC_LITERAL_REGEX.test(numText)) return ''
      return `${sourceExpr} != nil && ${sourceExpr} ${opMap[normalized.mode]} ${numText}`
    }
    case MATCH_NE: {
      const values = getParamHeaderValues(normalized).filter(
        (item) => !(normalized.source === 'header' && item === '')
      )
      if (values.length === 0) return ''
      return values
        .map(
          (item) =>
            `${sourceExpr} != ${buildExprLiteral(normalized.source, normalized.mode, item)}`
        )
        .join(' && ')
    }
    case MATCH_EQ:
    default: {
      const values = getParamHeaderValues(normalized)
      if (values.length === 0) {
        return `${sourceExpr} == ${buildExprLiteral(normalized.source, normalized.mode, '')}`
      }
      return values
        .map(
          (item) =>
            `${sourceExpr} == ${buildExprLiteral(normalized.source, normalized.mode, item)}`
        )
        .join(' || ')
    }
  }
}

function buildRuleGroupFactor(group: RequestRuleGroup): string {
  const rawMultiplier = (group.multiplier || '').trim()
  if (!NUMERIC_LITERAL_REGEX.test(rawMultiplier)) return ''
  const multiplierNum = Number(rawMultiplier)
  if (!Number.isFinite(multiplierNum) || multiplierNum < 0) return ''
  const multiplier =
    rawMultiplier.startsWith('.') || rawMultiplier.endsWith('.')
      ? String(multiplierNum)
      : rawMultiplier
  const condExprs = (group.conditions || [])
    .map(buildRequestConditionExpr)
    .filter(Boolean)
  if (condExprs.length === 0) return ''

  const matchMode: RequestRuleMatchMode =
    group.matchMode === 'any' ? 'any' : 'all'
  let combined = condExprs[0]
  if (condExprs.length > 1) {
    if (matchMode === 'any') {
      combined = condExprs
        .map((expr) =>
          splitExpressionAtTopLevel(expr, '&&').length > 1 ? `(${expr})` : expr
        )
        .join(' || ')
    } else {
      combined = condExprs
        .map((expr) =>
          splitExpressionAtTopLevel(expr, '||').length > 1 ? `(${expr})` : expr
        )
        .join(' && ')
    }
  }
  return `(${combined} ? ${multiplier} : 1)`
}

export function buildRequestRuleExpr(groups: RequestRuleGroup[]): string {
  return (groups || []).map(buildRuleGroupFactor).filter(Boolean).join(' * ')
}
