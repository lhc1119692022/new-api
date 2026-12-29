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
import { createInstance } from 'i18next'
import { assert, afterEach, describe, expect, test, vi } from 'vitest'

import { getTieredBillingSummary } from '@/features/usage-logs/lib/format'
import zh from '@/i18n/locales/zh.json'

import contract from '../../../../../../pkg/billingexpr/testdata/frontend_simulation.json'
import {
  combineBillingExpr,
  splitBillingExprAndRequestRules,
  tryParseRequestRuleExpr,
} from '../billing-expr'
import { formatBillingCondition } from '../billing-expression/condition-display'
import { readTokenTierChain } from '../billing-expression/display'
import { compileBillingExpression } from '../billing-expression/parser'
import {
  evaluateBillingExpression,
  timeInBillingZone,
} from '../billing-expression/runtime'
import type { TokenVariable } from '../billing-expression/types'
import {
  parseVisualBillingDocument,
  serializeVisualBillingDocument,
  visualNodeId,
  type VisualCondition,
} from '../billing-expression/visual'
import { getDynamicPricingSummary } from '../dynamic-price'
import {
  buildEstimatorTokens,
  evalExprLocally,
  generateExprFromVisualConfig,
  tryParseVisualConfig,
  type ExtraTokenValues,
} from '../tier-expr'
import { formatTierDisplayLabel } from '../tier-label'

const extras: ExtraTokenValues = {
  cacheReadTokens: 100,
  cacheCreateTokens: 0,
  cacheCreate1hTokens: 0,
  cacheCreate12hTokens: 0,
  imageTokens: 0,
  imageOutputTokens: 0,
  imageCacheTokens: 0,
  audioInputTokens: 0,
  audioOutputTokens: 0,
}

test('parses a 12-hour cache write price and regenerates the expression unchanged', () => {
  const source =
    'tier("base", p * 10 + c * 40 + cr * 1 + cc * 12.5 + cc12h * 25)'
  const config = tryParseVisualConfig(source)
  assert(config)
  expect(config.tiers[0]).toMatchObject({
    cache_create_unit_cost: 12.5,
    cache_create_12h_unit_cost: 25,
  })
  expect(generateExprFromVisualConfig(config)).toBe(source)
})

test('estimates long-lived cache writes at their own price, at the cc price fallback, or free when cc is unpriced', () => {
  const source =
    'len <= 2000 ? tier("short", p * 10 + c * 40 + cr * 1 + cc * 12.5 + cc12h * 25) : tier("long", p * 20 + c * 80 + cr * 2 + cc * 25 + cc12h * 50)'
  const tokens = {
    ...extras,
    cacheCreateTokens: 200,
    cacheCreate12hTokens: 300,
  }
  expect(buildEstimatorTokens(1000, 100, tokens, source)).toMatchObject({
    len: 1600,
    cc: 200,
    cc12h: 300,
  })
  expect(evalExprLocally(source, 1000, 100, tokens)).toEqual({
    cost: 24100,
    matchedTier: 'short',
    error: null,
  })
  expect(
    evalExprLocally(source, 1000, 100, { ...tokens, cacheCreate12hTokens: 950 })
  ).toMatchObject({ cost: 80700, matchedTier: 'long' })

  const ccOnly = 'tier("base", p * 10 + c * 50 + cr * 1 + cc * 12.5)'
  const twelveHours = { ...tokens, cacheCreate12hTokens: 1000 }
  const oneHour = {
    ...extras,
    cacheCreateTokens: 200,
    cacheCreate1hTokens: 1000,
  }
  expect(evalExprLocally(ccOnly, 1000, 100, twelveHours).cost).toBe(42600)
  expect(
    evalExprLocally(
      'tier("base", p * 10 + c * 50 + cr * 1 + cc * 12.5 + cc12h * 25)',
      1000,
      100,
      twelveHours
    ).cost
  ).toBe(42600)
  expect(evalExprLocally(ccOnly, 1000, 100, oneHour).cost).toBe(37600)
  expect(
    evalExprLocally(
      'tier("base", p * 10 + c * 50 + cr * 1 + cc * 12.5 + cc1h * 20)',
      1000,
      100,
      oneHour
    ).cost
  ).toBe(37600)
  expect(
    evalExprLocally('tier("base", p * 10 + c * 50)', 1000, 100, {
      ...oneHour,
      cacheCreate12hTokens: 1000,
    }).cost
  ).toBe(15000)
})

test('evaluates and round-trips separate image cache prices including an explicit zero', () => {
  const source =
    'tier("standard", p * 5 + cr * 1.25 + img * 8 + img_cr * 2 + c * 30)'
  const document = parseVisualBillingDocument(source)
  expect(
    buildEstimatorTokens(
      300,
      100,
      {
        ...extras,
        cacheReadTokens: 100,
        imageTokens: 400,
        imageCacheTokens: 200,
      },
      source
    ).len
  ).toBe(1000)
  assert(document)
  const regenerated = serializeVisualBillingDocument(document)
  assert(regenerated.ok)
  expect(
    evaluateBillingExpression(regenerated.source, {
      tokens: { p: 300, cr: 100, img: 400, img_cr: 200, c: 100, len: 1000 },
    })
  ).toMatchObject({ status: 'success', cost: 8225, matchedTier: 'standard' })
  expect(
    evalExprLocally(source, 300, 100, {
      ...extras,
      cacheReadTokens: 100,
      imageTokens: 400,
      imageCacheTokens: 200,
    })
  ).toMatchObject({ cost: 8225, error: null })
  const freeCache = parseVisualBillingDocument(
    source.replace('img_cr * 2', 'img_cr * 0')
  )
  assert(freeCache)
  const freeResult = serializeVisualBillingDocument(freeCache)
  assert(freeResult.ok)
  expect(freeResult.source).toContain('img_cr * 0')
})

export const peakCondition =
  'weekday("Asia/Shanghai") >= 1 && weekday("Asia/Shanghai") <= 5 && ((hour("Asia/Shanghai") >= 9 && hour("Asia/Shanghai") < 12) || (hour("Asia/Shanghai") >= 14 && hour("Asia/Shanghai") < 18))'
export const deepSeekExpression = `${peakCondition} ? tier("peak", p * 3 + cr * 0.10 + c * 9) : tier("off_peak", p * 1.5 + cr * 0.05 + c * 4.5)`

afterEach(() => vi.useRealTimers())

describe('local billing expression evaluation', () => {
  test('evaluates request prices without token inputs and retains an explicit zero price', () => {
    expect(
      evaluateBillingExpression('tier("request", fixed(0.01))')
    ).toMatchObject({
      status: 'success',
      cost: 10000,
      billingUnit: 'request',
      fixedPrice: 0.01,
    })
    expect(evaluateBillingExpression('tier("free", fixed(0))')).toMatchObject({
      status: 'success',
      cost: 0,
      billingUnit: 'request',
      fixedPrice: 0,
    })
  })
  test('preserves mixed fixed and token leaves through an unedited visual round trip', () => {
    const source =
      'v1:len <= 32000 ? tier(\'short\', fixed(0.0100)) : tier("long", p * 2 + c * 8)'
    const document = parseVisualBillingDocument(source)
    assert(document)
    expect(serializeVisualBillingDocument(document)).toEqual({
      ok: true,
      source,
    })
  })
  test('localizes peak and complement conditions without exposing source code', async () => {
    const translations = createInstance()
    await translations.init({ lng: 'zh', resources: { zh } })
    expect(formatBillingCondition(peakCondition, translations.t, 'zh')).toBe(
      '周一至周五 09:00至12:00或14:00至18:00（Asia/Shanghai）'
    )
    expect(
      formatBillingCondition(`!(${peakCondition})`, translations.t, 'zh')
    ).toBe('周一至周五 09:00至12:00或14:00至18:00以外的时段（Asia/Shanghai）')
  })
  test('humanizes holiday-aware DeepSeek peak and off-peak conditions in zh and en', async () => {
    const holidayPeakCondition = `(
      weekday("Asia/Shanghai") >= 1 && weekday("Asia/Shanghai") <= 5
      && (
        (hour("Asia/Shanghai") >= 9 && hour("Asia/Shanghai") < 12)
        || (hour("Asia/Shanghai") >= 14 && hour("Asia/Shanghai") < 18)
      )
      && !(
        (month("Asia/Shanghai") == 1 && day("Asia/Shanghai") == 1)
        || (month("Asia/Shanghai") == 2 && (
          (day("Asia/Shanghai") == 5 && weekday("Asia/Shanghai") == 5)
          || (day("Asia/Shanghai") == weekday("Asia/Shanghai") + 7)
        ))
        || (month("Asia/Shanghai") == 4 && day("Asia/Shanghai") == 5 && weekday("Asia/Shanghai") == 1)
        || (month("Asia/Shanghai") == 5 && (day("Asia/Shanghai") <= 2
          || (day("Asia/Shanghai") <= 5 && day("Asia/Shanghai") == weekday("Asia/Shanghai") + 2)))
        || (month("Asia/Shanghai") == 6 && day("Asia/Shanghai") == 9 && weekday("Asia/Shanghai") == 3)
        || (month("Asia/Shanghai") == 9 && day("Asia/Shanghai") == 15 && weekday("Asia/Shanghai") == 3)
        || (month("Asia/Shanghai") == 10 && (day("Asia/Shanghai") <= 3
          || (day("Asia/Shanghai") <= 7 && day("Asia/Shanghai") == weekday("Asia/Shanghai") + 3)))
      )
    )`
    const zhI18n = createInstance()
    await zhI18n.init({ lng: 'zh', resources: { zh } })
    const zhPeak = formatBillingCondition(holidayPeakCondition, zhI18n.t, 'zh')
    const zhOffPeak = formatBillingCondition(
      `!(${holidayPeakCondition})`,
      zhI18n.t,
      'zh'
    )
    expect(zhPeak).toBe(
      '周一至周五 09:00至12:00或14:00至18:00，不含法定节假日（Asia/Shanghai）'
    )
    expect(zhOffPeak).toBe(
      '周一至周五 09:00至12:00或14:00至18:00以外的时段及法定节假日（Asia/Shanghai）'
    )
    expect(zhPeak).not.toMatch(/weekday\(|month\(|day\(/)
    expect(zhOffPeak).not.toMatch(/weekday\(|month\(|day\(/)

    const enI18n = createInstance()
    await enI18n.init({
      lng: 'en',
      resources: { en: { translation: {} } },
    })
    const enPeak = formatBillingCondition(holidayPeakCondition, enI18n.t, 'en')
    const enOffPeak = formatBillingCondition(
      `!(${holidayPeakCondition})`,
      enI18n.t,
      'en'
    )
    expect(enPeak).toBe(
      'Mon–Fri 09:00–12:00 or 14:00–18:00, excluding public holidays (Asia/Shanghai)'
    )
    expect(enOffPeak).toBe(
      'Outside these times (and public holidays): Mon–Fri 09:00–12:00 or 14:00–18:00 (Asia/Shanghai)'
    )
  })
  test('standardizes tier display labels consistently across threshold and named tiers', async () => {
    const zhI18n = createInstance()
    await zhI18n.init({ lng: 'zh', resources: { zh } })
    const astraTiers = [
      {
        label: 'standard',
        conditions: [{ var: 'len' as const, op: '<=' as const, value: 272000 }],
      },
      { label: 'long_context', conditions: [] },
    ]
    expect(formatTierDisplayLabel(astraTiers[0], astraTiers, zhI18n.t)).toBe(
      '≤ 272K'
    )
    expect(formatTierDisplayLabel(astraTiers[1], astraTiers, zhI18n.t)).toBe(
      '> 272K'
    )
    expect(
      formatTierDisplayLabel({ label: '0_100k', conditions: [] }, [], zhI18n.t)
    ).toBe('≤ 100K')
    expect(
      formatTierDisplayLabel(
        { label: '100k_plus', conditions: [] },
        [],
        zhI18n.t
      )
    ).toBe('> 100K')
    expect(
      formatTierDisplayLabel({ label: '0_272k', conditions: [] }, [], zhI18n.t)
    ).toBe('≤ 272K')
    expect(
      formatTierDisplayLabel(
        { label: '272k_plus', conditions: [] },
        [],
        zhI18n.t
      )
    ).toBe('> 272K')
    expect(
      formatTierDisplayLabel({ label: 'peak', conditions: [] }, [], zhI18n.t, {
        compact: true,
      })
    ).toBe('高峰')
    expect(
      formatTierDisplayLabel({ label: 'peak', conditions: [] }, [], zhI18n.t)
    ).toBe('高峰时段')
    expect(
      formatTierDisplayLabel(
        { label: 'off_peak', conditions: [] },
        [],
        zhI18n.t,
        { compact: true }
      )
    ).toBe('低谷')
    expect(
      formatTierDisplayLabel(
        { label: 'off_peak', conditions: [] },
        [],
        zhI18n.t
      )
    ).toBe('低谷时段')
    expect(
      formatTierDisplayLabel({ label: '4k', conditions: [] }, [], zhI18n.t)
    ).toBe('4K')
    expect(
      formatTierDisplayLabel({ label: '2k', conditions: [] }, [], zhI18n.t)
    ).toBe('2K')
    expect(
      formatTierDisplayLabel({ label: '1k', conditions: [] }, [], zhI18n.t)
    ).toBe('1K')
    expect(
      formatTierDisplayLabel(
        { label: 'std_enhance', conditions: [] },
        [],
        zhI18n.t
      )
    ).toBe('标准 · 增强')
    expect(
      formatTierDisplayLabel(
        { label: 'hd_enhance', conditions: [] },
        [],
        zhI18n.t
      )
    ).toBe('高清 · 增强')
    expect(
      formatTierDisplayLabel({ label: '4 汇率', conditions: [] }, [], zhI18n.t)
    ).toBe('4 汇率')
  })
  test.each([
    ['zhCN', 'weekday("UTC") == 1', '周一 (UTC)'],
    ['zhTW', 'weekday("UTC") == 1', '週一 (UTC)'],
    ['zhCN', 'len > 32000', 'Full input length > 32,000'],
    ['zhTW', 'len > 32000', 'Full input length > 32,000'],
  ])(
    'formats %s condition %s without falling back to source',
    async (language, source, expected) => {
      const translations = createInstance()
      await translations.init({
        lng: 'en',
        resources: { en: { translation: {} } },
      })
      expect(formatBillingCondition(source, translations.t, language)).toBe(
        expected
      )
    }
  )
  test('keeps log prices tied to the recorded tier regardless of the current time', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-07T10:00:00+08:00'))
    const log = {
      billing_mode: 'tiered_expr',
      expr_b64: btoa(deepSeekExpression),
      matched_tier: 'off_peak',
    }
    expect(getTieredBillingSummary(log)?.tier.inputPrice).toBe(1.5)
    expect(
      getTieredBillingSummary({ ...log, matched_tier: 'missing' })
    ).toBeNull()
  })

  test('preserves quoted operators while splitting and recombining request rules', () => {
    const base = 'tier("name ( * )", p * 2 + c * 8)'
    const rules = '(header("x-rule") == "a * b" ? 2 : 1)'
    expect(
      splitBillingExprAndRequestRules(combineBillingExpr(base, rules))
    ).toEqual({ billingExpr: base, requestRuleExpr: rules })
  })
  test.each(contract)('agrees with the Go engine: $name', (fixture) => {
    const result = evaluateBillingExpression(fixture.expression, {
      imageCount: fixture.imageCount,
      videoSeconds: fixture.videoSeconds,
      tokens: fixture.tokens as Partial<Record<TokenVariable, number>>,
      request: {
        body: fixture.body ?? {},
        headers: fixture.headers as Record<string, string> | undefined,
      },
      usage: fixture.usage,
    })
    expect(result.status).toBe('success')
    if (result.status !== 'success') return
    expect(result.cost).toBeCloseTo(fixture.cost, 9)
    expect(result.matchedTier).toBe(fixture.tier)
    if (fixture.billingUnit) {
      expect(result.billingUnit).toBe(fixture.billingUnit)
      expect(result.fixedPrice).toBe(fixture.fixedPrice)
    }
    if (fixture.videoSeconds !== undefined) {
      expect(result.videoSeconds).toBe(fixture.videoSeconds)
    }
    expect(result.requestRules.map((rule) => rule.multiplier)).toEqual(
      fixture.multipliers ?? []
    )
    expect(result.requestRules.map((rule) => rule.matched)).toEqual(
      fixture.matched ?? []
    )
    if (fixture.displayTiers) {
      const compiled = compileBillingExpression(fixture.expression)
      assert(compiled.status === 'ready')
      expect(readTokenTierChain(compiled.ast)).toEqual(fixture.displayTiers)
    }
  })

  test('does not summarize unrelated nonlinear input expressions as audio prices', () => {
    const compiled = compileBillingExpression(
      'tier("audio", max(len - cr, 0) * 2 + ai * 4)'
    )
    assert(compiled.status === 'ready')
    expect(readTokenTierChain(compiled.ast)).toBeNull()
  })

  test('shows both fixed image rates for a size membership expression instead of an empty or token price', () => {
    const summary = getDynamicPricingSummary(
      {
        id: 1,
        model_name: 'image-alias',
        quota_type: 0,
        model_ratio: 0,
        completion_ratio: 0,
        enable_groups: ['default'],
        billing_mode: 'tiered_expr',
        billing_expr:
          '(param("size") in ["1K","1k","1024x1024"] ? tier("1k", fixed(0.095)) : tier("2k", fixed(0.165))) * image_count',
      },
      { tokenUnit: 'M' }
    )
    expect(summary?.primaryEntries).toMatchObject([
      { unit: 'image', value: 0.095 },
    ])
    expect(summary?.tiers).toMatchObject([
      {
        imageCount: true,
        fixedPrice: 0.095,
        conditionText: expect.stringContaining('1024x1024'),
      },
      { imageCount: true, fixedPrice: 0.165 },
    ])
  })

  test('matches literal membership without changing request-rule traces or visual editability', () => {
    const condition = 'param("resolution") in ["4k", "4K"]'
    const expr = `(tier("image", fixed(0.1)) * image_count) * (${condition} ? 2 : 1)`
    const compiled = compileBillingExpression(expr)
    assert(compiled.status === 'ready')
    expect(compiled.functions.has('param')).toBe(true)
    const split = splitBillingExprAndRequestRules(expr)
    expect(split.requestRuleExpr).toBe(`(${condition} ? 2 : 1)`)
    expect(tryParseRequestRuleExpr(split.requestRuleExpr)).toBeNull()
    expect(combineBillingExpr(split.billingExpr, split.requestRuleExpr)).toBe(
      expr
    )
    expect(evaluateBillingExpression(compiled).status).toBe('missing_context')
    for (const resolution of ['4K', '4k']) {
      expect(
        evaluateBillingExpression(compiled, {
          request: { body: { resolution } },
          imageCount: 3,
        })
      ).toMatchObject({
        status: 'success',
        cost: 600000,
        requestRules: [{ cond: condition, matched: true, multiplier: 2 }],
      })
    }
    expect(evaluateBillingExpression(compiled, { request: {} })).toMatchObject({
      status: 'success',
      cost: 100000,
      requestRules: [{ cond: condition, matched: false }],
    })
    const branch = `${condition} ? tier("hi", fixed(0.2)) : tier("lo", fixed(0.1))`
    expect(parseVisualBillingDocument(branch)).toBeNull()
    expect(tryParseVisualConfig(branch)).toBeNull()
  })

  test('literal membership preserves scalar types, short-circuiting and unknown usage', () => {
    const expr = 'u("item") in [1, 2] ? 10 : 20'
    expect(evaluateBillingExpression(expr).status).toBe('missing_context')
    for (const item of [true, '1', null]) {
      expect(
        evaluateBillingExpression(expr, { usage: { item } })
      ).toMatchObject({
        status: 'success',
        cost: 20,
      })
    }
    expect(
      evaluateBillingExpression(expr, { usage: { item: 1 } })
    ).toMatchObject({ cost: 10 })
    expect(
      evaluateBillingExpression(expr, { usage: { item: ['1'] } }).status
    ).toBe('unsupported')
    expect(
      evaluateBillingExpression('true || param("size") in ["4K"] ? 2 : 1')
    ).toMatchObject({ cost: 2 })
    expect(
      evaluateBillingExpression('false in [true] || nil in [nil] ? 3 : 4')
    ).toMatchObject({ cost: 3 })
  })

  test.each([
    'param("size") in param("sizes")',
    'param("size") in ["4K", u("value")]',
    'param("size") in [["4K"]]',
    'param("size") in [1 + 2]',
    'param("size") in ["4K"] || ["2K"]',
    'param("size") in ["4K",, "2K"]',
    'param("size") in ["4K"',
    '[1, 2][0]',
  ])('rejects non-literal or malformed membership: %s', (expr) => {
    expect(compileBillingExpression(expr).status).not.toBe('ready')
  })

  test('distinguishes unknown requests from explicitly empty requests', () => {
    const expression = 'param("priority") == nil ? 2 : 3'
    expect(evaluateBillingExpression(expression).status).toBe('missing_context')
    expect(
      evaluateBillingExpression(expression, { request: {} })
    ).toMatchObject({ status: 'success', cost: 2 })
  })

  test.each([
    ['globalThis.process', 'unsupported'],
    ['tier("bad", p * 1e999)', 'invalid'],
    ['v2:tier("base", 1)', 'unsupported'],
    ['tier("bad", -1)', 'invalid'],
    ['1 / 0', 'invalid'],
    ['tier("base", 1) +', 'invalid'],
    ['param("items.#(price>1)")', 'unsupported'],
    ['param("n") + 1', 'invalid'],
    ['param("n") % 2', 'invalid'],
    ['9007199254740993', 'unsupported'],
  ])(
    'reports %s as %s without a successful zero fallback',
    (expression, status) => {
      const result = evaluateBillingExpression(expression, {
        request: { body: { n: '2' } },
      })
      expect(result.status).toBe(status)
      expect(result).not.toHaveProperty('cost')
    }
  )

  test('recognizes real variable dependencies without scanning strings', () => {
    const result = compileBillingExpression('tier("cr weekday", p * 2 + c * 3)')
    expect(result.status).toBe('ready')
    if (result.status !== 'ready') return
    expect([...result.variables]).toEqual(['p', 'c'])
    expect([...result.functions]).toEqual(['tier'])
  })

  test('keeps legacy normalized tokens while accepting a full context length override', () => {
    const expression =
      'len < 2000 ? tier("short", p * 2 + cr * 0.1) : tier("long", p * 4 + cr * 0.2)'
    expect(evalExprLocally(expression, 1000, 0, extras)).toMatchObject({
      cost: 2010,
      matchedTier: 'short',
    })
    expect(
      evalExprLocally(expression, 1000, 0, extras, { tokens: { len: 2500 } })
    ).toMatchObject({ cost: 4020, matchedTier: 'long' })
  })

  test.each([
    [
      '2026-01-31T16:05:00Z',
      'Asia/Shanghai',
      { hour: 0, minute: 5, weekday: 0, month: 2, day: 1 },
    ],
    [
      '2026-03-08T06:59:00Z',
      'America/New_York',
      { hour: 1, minute: 59, weekday: 0, month: 3, day: 8 },
    ],
    [
      '2026-03-08T07:00:00Z',
      'America/New_York',
      { hour: 3, minute: 0, weekday: 0, month: 3, day: 8 },
    ],
    [
      '2026-09-07T01:02:00Z',
      '',
      { hour: 1, minute: 2, weekday: 1, month: 9, day: 7 },
    ],
    [
      '2026-09-07T01:02:00Z',
      'Invalid/Zone',
      { hour: 1, minute: 2, weekday: 1, month: 9, day: 7 },
    ],
  ])('resolves the full local date at %s in %s', (now, zone, expected) => {
    expect(timeInBillingZone(new Date(now), zone)).toEqual(expected)
  })
  test.each([
    ['2026-09-07T08:59:59+08:00', 'off_peak', 1955],
    ['2026-09-07T09:00:00+08:00', 'peak', 3910],
    ['2026-09-07T11:59:59+08:00', 'peak', 3910],
    ['2026-09-07T12:00:00+08:00', 'off_peak', 1955],
    ['2026-09-07T14:00:00+08:00', 'peak', 3910],
    ['2026-09-07T17:59:59+08:00', 'peak', 3910],
    ['2026-09-07T18:00:00+08:00', 'off_peak', 1955],
    ['2026-09-12T10:00:00+08:00', 'off_peak', 1955],
    ['2026-09-13T10:00:00+08:00', 'off_peak', 1955],
  ])(
    'selects %s as %s without a missing time function',
    (now, matchedTier, cost) => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date(now))
      expect(evalExprLocally(deepSeekExpression, 1000, 100, extras)).toEqual({
        cost,
        matchedTier,
        error: null,
      })
    }
  )
})

describe('visual billing document', () => {
  test('adding a condition to per-image pricing keeps image quantity outside the whole pricing tree', () => {
    const document = parseVisualBillingDocument(
      'image_count * tier("image", fixed(0.04))'
    )
    assert(document && document.root.kind === 'tier')
    const original = document.root
    document.root = {
      id: 'priced-condition',
      kind: 'branch',
      condition: {
        id: 'length',
        kind: 'comparison',
        probe: 'len',
        timezone: '',
        operator: '>=',
        value: '100',
      },
      yes: {
        ...original,
        id: 'long',
        origin: undefined,
        label: 'long',
        fixedPrice: '0.1',
      },
      no: original,
    }
    const result = serializeVisualBillingDocument(document)
    assert(result.ok)
    expect(
      evaluateBillingExpression(result.source, {
        imageCount: 3,
        tokens: { len: 100 },
      })
    ).toMatchObject({ status: 'success', cost: 300000 })
    expect(
      evaluateBillingExpression(result.source, {
        imageCount: 3,
        tokens: { len: 0 },
      })
    ).toMatchObject({ status: 'success', cost: 120000 })
  })
  test.each([
    'v1: (tier("image", fixed(0.04))) * image_count',
    'image_count * tier("image", fixed(0.04))',
  ])(
    'editing a per-image price retains the quantity multiplier: %s',
    (source) => {
      const document = parseVisualBillingDocument(source)
      assert(document)
      expect(serializeVisualBillingDocument(document)).toEqual({
        ok: true,
        source,
      })
      assert(document.root.kind === 'tier')
      document.root.fixedPrice = '0.05'
      const updated = serializeVisualBillingDocument(document)
      expect(updated).toEqual({
        ok: true,
        source: source.replace('0.04', '0.05'),
      })
      if (!updated.ok) return
      expect(
        evaluateBillingExpression(updated.source, { imageCount: 3 })
      ).toMatchObject({ status: 'success', cost: 150000 })
    }
  )
  test.each([
    deepSeekExpression,
    `v1:  (hour('Asia/Shanghai') >= 9 ? tier('peak', cr * 0 + p * 3e0 + c * 9) : tier('off', c * 4.5 + p * 1.5))  `,
    '!(weekday("UTC") == 0 || month("UTC") != 9) ? (len < 100 ? tier("short", p * 2 + c * 4) : tier("long", p * 3 + c * 6)) : tier("off", p * 1)',
    'day("UTC") >= 1 && minute("UTC") < 60 ? tier("on", p * 2) : tier("off", p * 0)',
  ])('preserves the entire source without edits: %s', (source) => {
    const document = parseVisualBillingDocument(source)
    assert(document)
    expect(serializeVisualBillingDocument(document)).toEqual({
      ok: true,
      source,
    })
  })

  test('changes only the edited price span, keeping zero cache price, order and escaped labels', () => {
    const source =
      'v1: hour("Asia/Shanghai") >= 9 ? tier("peak", p * 3 + cr * 0.00 + c * 9e0) : tier("off", c * 4.5 + p * 1.5)'
    const document = parseVisualBillingDocument(source)
    assert(document)
    if (document.root.kind !== 'branch' || document.root.yes.kind !== 'tier') {
      throw new Error('Expected peak tier')
    }
    const tier = document.root.yes
    tier.prices[2] = { ...tier.prices[2], value: '10' }
    expect(serializeVisualBillingDocument(document)).toEqual({
      ok: true,
      source: source.replace('c * 9e0', 'c * 10'),
    })
    tier.label = 'peak "quoted" \n'
    const result = serializeVisualBillingDocument(document)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(
      evaluateBillingExpression(result.source, {
        now: new Date('2026-09-07T10:00:00+08:00'),
        tokens: { p: 100, cr: 50, c: 10 },
      })
    ).toMatchObject({ status: 'success', cost: 400, matchedTier: tier.label })
    expect(result.source).toContain('cr * 0.00')
    expect(parseVisualBillingDocument(result.source)).not.toBeNull()
  })

  test.each([
    ['2026-09-07T08:59:00+08:00', 'off_peak', 150],
    ['2026-09-07T09:00:00+08:00', 'peak', 300],
    ['2026-09-07T12:00:00+08:00', 'off_peak', 150],
    ['2026-09-07T14:00:00+08:00', 'peak', 300],
    ['2026-09-07T18:00:00+08:00', 'off_peak', 150],
    ['2026-09-12T10:00:00+08:00', 'off_peak', 150],
  ])('keeps DeepSeek boundaries at %s', (now, matchedTier, cost) => {
    const document = parseVisualBillingDocument(deepSeekExpression)
    assert(document)
    const result = serializeVisualBillingDocument(document)
    if (!result.ok) throw new Error('Expected valid document')
    expect(
      evaluateBillingExpression(result.source, {
        now: new Date(now),
        tokens: { p: 100, c: 0, cr: 0 },
      })
    ).toMatchObject({ status: 'success', matchedTier, cost })
  })

  test('preserves crossing-midnight OR and 24:00 exclusive versus inclusive boundaries after edits', () => {
    const source =
      '(hour("UTC") >= 21 || hour("UTC") < 6) ? tier("night", p * 1) : tier("day", p * 2)'
    const document = parseVisualBillingDocument(source)
    assert(document)
    if (
      document.root.kind !== 'branch' ||
      document.root.condition.kind !== 'any'
    ) {
      throw new Error('Expected range')
    }
    const range = document.root.condition
    const end = range.children[1]
    if (end.kind !== 'comparison') throw new Error('Expected end')
    range.children[1] = { ...end, operator: '<=', value: '6' }
    const inclusive = serializeVisualBillingDocument(document)
    if (!inclusive.ok) throw new Error('Expected valid inclusive end')
    for (const hour of ['00', '06', '21', '23']) {
      expect(
        evaluateBillingExpression(inclusive.source, {
          now: new Date(`2026-09-07T${hour}:00:00Z`),
          tokens: { p: 100 },
        })
      ).toMatchObject({ status: 'success', matchedTier: 'night', cost: 100 })
    }
    document.root.condition = {
      ...range,
      kind: 'all',
      children: [range.children[0], { ...end, value: '24' }],
    }
    const untilMidnight = serializeVisualBillingDocument(document)
    if (!untilMidnight.ok) throw new Error('Expected valid midnight end')
    expect(
      evaluateBillingExpression(untilMidnight.source, {
        now: new Date('2026-09-07T23:59:00Z'),
        tokens: { p: 100 },
      })
    ).toMatchObject({ status: 'success', matchedTier: 'night' })
    expect(
      evaluateBillingExpression(untilMidnight.source, {
        now: new Date('2026-09-08T00:00:00Z'),
        tokens: { p: 100 },
      })
    ).toMatchObject({ status: 'success', matchedTier: 'day' })
  })

  test('retains nested token tiers when replacing a condition with a negated group', () => {
    const document = parseVisualBillingDocument(
      'hour("UTC") >= 9 ? (len < 100 ? tier("short", p * 1) : tier("long", p * 2)) : tier("off", p * 3)'
    )
    assert(document)
    if (document.root.kind !== 'branch') throw new Error('Expected branch')
    document.root.condition = {
      id: visualNodeId(),
      kind: 'not',
      child: {
        id: visualNodeId(),
        kind: 'any',
        children: [
          document.root.condition,
          {
            id: visualNodeId(),
            kind: 'comparison',
            probe: 'weekday',
            timezone: 'UTC',
            operator: '==',
            value: '0',
          },
        ],
      },
    }
    const result = serializeVisualBillingDocument(document)
    if (!result.ok) throw new Error('Expected negated branch')
    expect(
      evaluateBillingExpression(result.source, {
        now: new Date('2026-09-07T08:00:00Z'),
        tokens: { p: 100, len: 200 },
      })
    ).toMatchObject({ status: 'success', matchedTier: 'long', cost: 200 })
    expect(
      evaluateBillingExpression(result.source, {
        now: new Date('2026-09-06T08:00:00Z'),
        tokens: { p: 100, len: 20 },
      })
    ).toMatchObject({ status: 'success', matchedTier: 'off', cost: 300 })
  })

  test('rejects incomplete groups, invalid prices and invalid time bounds without returning partial source', () => {
    const document = parseVisualBillingDocument(deepSeekExpression)
    assert(document)
    if (document.root.kind !== 'branch') throw new Error('Expected branch')
    const condition = document.root.condition
    for (const value of ['', '-1', 'NaN', 'Infinity', '1.5', '25']) {
      document.root.condition = {
        id: visualNodeId(),
        kind: 'comparison',
        probe: 'hour',
        timezone: 'UTC',
        operator: '<',
        value,
      }
      expect(serializeVisualBillingDocument(document)).toMatchObject({
        ok: false,
      })
    }
    document.root.condition = {
      id: visualNodeId(),
      kind: 'all',
      children: [],
    } satisfies VisualCondition
    expect(serializeVisualBillingDocument(document)).toMatchObject({
      ok: false,
    })
    document.root.condition = condition
    if (document.root.yes.kind !== 'tier') throw new Error('Expected peak tier')
    document.root.yes.prices[0].value = ''
    expect(serializeVisualBillingDocument(document)).toMatchObject({
      ok: false,
    })
    expect(document.source).toBe(deepSeekExpression)
    expect(
      parseVisualBillingDocument(
        'hour("UTC") > 9 ? max(p * 2, 1) : tier("off", p * 1)'
      )
    ).toBeNull()
  })
})

describe('Nano Banana 3 8K request-rule billing expression', () => {
  const nanoBanana3Expr =
    '(tier("image", fixed(0.1)) * image_count) * (param("generationConfig.imageConfig.imageSize") == "8K" || param("generationConfig.imageConfig.imageSize") == "8k" || param("generation_config.image_config.image_size") == "8K" || param("generation_config.image_config.image_size") == "8k" || param("response_format.image_size") == "8K" || param("response_format.image_size") == "8k" || param("size") == "8K" || param("size") == "8k" || param("resolution") == "8K" || param("resolution") == "8k" ? 2.5 : 1)'

  test('compiles, splits, summarizes, parses visually, and evaluates 8K versus non-8K requests cleanly', () => {
    const compiled = compileBillingExpression(nanoBanana3Expr)
    assert(compiled.status === 'ready')
    expect(compiled.requestRules).toHaveLength(1)
    expect(compiled.requestRules[0].multiplier).toBe(2.5)

    const split = splitBillingExprAndRequestRules(nanoBanana3Expr)
    expect(split.billingExpr).toBe('tier("image", fixed(0.1)) * image_count')
    expect(split.requestRuleExpr).toContain(
      'param("generationConfig.imageConfig.imageSize") == "8K"'
    )
    expect(combineBillingExpr(split.billingExpr, split.requestRuleExpr)).toBe(
      nanoBanana3Expr
    )

    const visualDoc = parseVisualBillingDocument(split.billingExpr)
    assert(visualDoc)
    expect(visualDoc.imageCount).toBe(true)
    expect(visualDoc.root).toMatchObject({
      kind: 'tier',
      label: 'image',
      billingUnit: 'request',
      fixedPrice: '0.1',
    })
    expect(serializeVisualBillingDocument(visualDoc)).toEqual({
      ok: true,
      source: 'tier("image", fixed(0.1)) * image_count',
    })

    const summary = getDynamicPricingSummary(
      {
        id: 300,
        model_name: 'gemini-nano-banana-3',
        quota_type: 0,
        model_ratio: 0,
        completion_ratio: 0,
        enable_groups: ['default'],
        billing_mode: 'tiered_expr',
        billing_expr: nanoBanana3Expr,
      },
      { tokenUnit: 'M' }
    )
    assert(summary)
    expect(summary.tierCount).toBe(1)
    expect(summary.hasRequestRules).toBe(true)
    expect(summary.isSpecialExpression).toBe(false)
    expect(summary.isTimePricing).toBe(false)
    expect(summary.primaryEntries).toHaveLength(1)
    expect(summary.primaryEntries[0]).toMatchObject({
      unit: 'image',
      value: 0.1,
    })

    const standardEval = evaluateBillingExpression(nanoBanana3Expr, {
      imageCount: 1,
      request: {
        body: { generationConfig: { imageConfig: { imageSize: '4K' } } },
      },
    })
    assert(standardEval.status === 'success')
    expect(standardEval).toMatchObject({
      cost: 100_000,
      billingUnit: 'request',
      matchedTier: 'image',
    })
    expect(standardEval.requestRules[0].matched).toBe(false)

    for (const body of [
      { generationConfig: { imageConfig: { imageSize: '8K' } } },
      { generationConfig: { imageConfig: { imageSize: '8k' } } },
      { generation_config: { image_config: { image_size: '8K' } } },
      { response_format: { image_size: '8k' } },
      { size: '8K' },
      { resolution: '8k' },
    ]) {
      const highResEval = evaluateBillingExpression(nanoBanana3Expr, {
        imageCount: 1,
        request: { body },
      })
      assert(highResEval.status === 'success')
      expect(highResEval.cost).toBe(250_000)
      expect(highResEval.billingUnit).toBe('request')
      expect(highResEval.requestRules[0].matched).toBe(true)
    }

    const emptyEval = evaluateBillingExpression(nanoBanana3Expr, {
      imageCount: 2,
      request: { body: {} },
    })
    assert(emptyEval.status === 'success')
    expect(emptyEval.cost).toBe(200_000)
    expect(emptyEval.requestRules[0].matched).toBe(false)
  })
})
