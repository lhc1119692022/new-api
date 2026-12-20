import { render, screen, within } from '@testing-library/react'
import { assert, describe, expect, test } from 'vitest'

import { DynamicPricingBreakdown } from '../../components/dynamic-pricing-breakdown'
import {
  MATCH_CONTAINS,
  MATCH_EQ,
  MATCH_EXISTS,
  MATCH_GT,
  MATCH_NE,
  buildRequestRuleExpr,
  combineBillingExpr,
  requestRuleGroupsFromTrace,
  splitBillingExprAndRequestRules,
  tryParseRequestRuleExpr,
  type ParamHeaderCondition,
  type RequestRuleGroup,
} from '../billing-expr'
import { compileBillingExpression } from '../billing-expression/parser'
import { evaluateBillingExpression } from '../billing-expression/runtime'
import { describeRequestRuleGroup } from '../request-rule-display'

const NANO_BANANA_3_EXPR =
  '(tier("image", fixed(0.1)) * image_count) * (param("generationConfig.imageConfig.imageSize") == "8K" || param("generationConfig.imageConfig.imageSize") == "8k" || param("generation_config.image_config.image_size") == "8K" || param("generation_config.image_config.image_size") == "8k" || param("response_format.image_size") == "8K" || param("response_format.image_size") == "8k" || param("size") == "8K" || param("size") == "8k" || param("resolution") == "8K" || param("resolution") == "8k" ? 2.5 : 1)'

describe('request rule OR, multi-value, and != parsing', () => {
  test('parses gemini-nano-banana-3 8K OR rule into 5 collapsed multi-value rows and round-trips cleanly', () => {
    const split = splitBillingExprAndRequestRules(NANO_BANANA_3_EXPR)
    const parsed = tryParseRequestRuleExpr(split.requestRuleExpr)
    assert(parsed)
    expect(parsed).toHaveLength(1)
    expect(parsed[0].matchMode).toBe('any')
    expect(parsed[0].multiplier).toBe('2.5')
    expect(parsed[0].conditions).toHaveLength(5)

    const paths = parsed[0].conditions.map(
      (cond) => (cond as ParamHeaderCondition).path
    )
    expect(paths).toEqual([
      'generationConfig.imageConfig.imageSize',
      'generation_config.image_config.image_size',
      'response_format.image_size',
      'size',
      'resolution',
    ])
    for (const cond of parsed[0].conditions) {
      expect(cond).toMatchObject({
        source: 'param',
        mode: MATCH_EQ,
        value: '8K, 8k',
        values: ['8K', '8k'],
      })
    }

    expect(buildRequestRuleExpr(parsed)).toBe(split.requestRuleExpr)

    const edited: RequestRuleGroup[] = [{ ...parsed[0], multiplier: '3' }]
    const rebuilt = combineBillingExpr(
      split.billingExpr,
      buildRequestRuleExpr(edited)
    )
    const compiled = compileBillingExpression(rebuilt)
    assert(compiled.status === 'ready')

    const matchedEval = evaluateBillingExpression(compiled, {
      imageCount: 1,
      request: { body: { response_format: { image_size: '8k' } } },
    })
    assert(matchedEval.status === 'success')
    expect(matchedEval.cost).toBe(300_000)
    expect(matchedEval.requestRules[0].matched).toBe(true)

    const normalEval = evaluateBillingExpression(compiled, {
      imageCount: 1,
      request: { body: { size: '4K' } },
    })
    assert(normalEval.status === 'success')
    expect(normalEval.cost).toBe(100_000)
    expect(normalEval.requestRules[0].matched).toBe(false)
  })

  test('parses and round-trips !=, multi-value inside AND, guarded has/numeric inside OR, and quoted numeric headers', () => {
    const groups: RequestRuleGroup[] = [
      {
        matchMode: 'all',
        multiplier: '2',
        conditions: [
          {
            source: 'param',
            path: 'size',
            mode: MATCH_EQ,
            value: '8K, 8k',
            values: ['8K', '8k'],
          },
          {
            source: 'param',
            path: 'quality',
            mode: MATCH_NE,
            value: 'draft, low',
            values: ['draft', 'low'],
          },
          {
            source: 'header',
            path: 'x-priority',
            mode: MATCH_EQ,
            value: '1',
          },
        ],
      },
      {
        matchMode: 'any',
        multiplier: '1.5',
        conditions: [
          {
            source: 'param',
            path: 'mode',
            mode: MATCH_CONTAINS,
            value: 'ultra',
          },
          {
            source: 'param',
            path: 'steps',
            mode: MATCH_GT,
            value: '50',
          },
          {
            source: 'header',
            path: 'x-beta',
            mode: MATCH_EXISTS,
            value: '',
          },
        ],
      },
    ]

    const expr = buildRequestRuleExpr(groups)
    expect(expr).toBe(
      '((param("size") == "8K" || param("size") == "8k") && param("quality") != "draft" && param("quality") != "low" && header("x-priority") == "1" ? 2 : 1) * ((param("mode") != nil && has(param("mode"), "ultra")) || (param("steps") != nil && param("steps") > 50) || header("x-beta") != "" ? 1.5 : 1)'
    )

    const compiled = compileBillingExpression(
      `tier("base", fixed(0.1)) * ${expr}`
    )
    assert(compiled.status === 'ready')

    const parsed = tryParseRequestRuleExpr(expr)
    assert(parsed)
    expect(parsed).toHaveLength(2)
    expect(parsed[0].matchMode).toBe('all')
    expect(parsed[1].matchMode).toBe('any')
    expect(buildRequestRuleExpr(parsed)).toBe(expr)
  })

  test('handles multiline whitespace, outer parens, and empty-string OR comparisons losslessly', () => {
    const expr =
      '(\n  param("tag") == "" ||\n  param("tag") == "hd"\n  ? 1.25 : 1\n)'
    const parsed = tryParseRequestRuleExpr(expr)
    assert(parsed)
    expect(parsed).toHaveLength(1)
    expect(parsed[0].matchMode).toBe('any')
    expect(parsed[0].conditions).toHaveLength(2)
    expect(buildRequestRuleExpr(parsed)).toBe(
      '(param("tag") == "" || param("tag") == "hd" ? 1.25 : 1)'
    )
  })

  test('rejects nested mixed AND-inside-OR conditions across different fields', () => {
    expect(
      tryParseRequestRuleExpr(
        '((param("a") == "1" && param("b") == "2") || param("c") == "3" ? 2 : 1)'
      )
    ).toBeNull()
  })

  test('parses trace rules and formats readable clustered summaries in DynamicPricingBreakdown', () => {
    const split = splitBillingExprAndRequestRules(NANO_BANANA_3_EXPR)
    const traceCond = split.requestRuleExpr
      .replace(/^\(/, '')
      .replace(/\s*\?\s*2\.5\s*:\s*1\)$/, '')
    const traceGroups = requestRuleGroupsFromTrace([
      { cond: traceCond, multiplier: 2.5, matched: true },
    ])
    expect(traceGroups).toHaveLength(1)
    expect(traceGroups[0].matchMode).toBe('any')
    expect(traceGroups[0].conditions).toHaveLength(5)

    const identityT = (key: string, options?: Record<string, unknown>) =>
      key.replaceAll(/\{\{(\w+)\}\}/g, (_m, name) =>
        String(options?.[name] ?? '')
      )
    expect(describeRequestRuleGroup(traceGroups[0], identityT, 'en')).toBe(
      'Resolution: 8K'
    )

    const fallbackGroup = requestRuleGroupsFromTrace([
      {
        cond: '(param("a") == "1" && param("b") == "2") || param("c") == "3"',
        multiplier: 2,
        matched: false,
      },
    ])[0]
    expect(describeRequestRuleGroup(fallbackGroup, identityT, 'en')).toBe(
      '(param("a") == "1" && param("b") == "2") || param("c") == "3"'
    )

    const { rerender } = render(
      <DynamicPricingBreakdown billingExpr={NANO_BANANA_3_EXPR} />
    )
    const table = screen.getByRole('table')
    expect(within(table).getByText('Other resolutions (default)')).toBeVisible()
    expect(within(table).getByText('$0.1/image')).toBeVisible()
    expect(within(table).getByText('Resolution 8K')).toBeVisible()
    expect(within(table).getByText('$0.25/image')).toBeVisible()
    expect(
      screen.queryByText('Conditional multipliers')
    ).not.toBeInTheDocument()
    expect(screen.queryByText('2.5x')).not.toBeInTheDocument()
    expect(
      screen.queryByText(/param\("generationConfig\.imageConfig\.imageSize"\)/)
    ).not.toBeInTheDocument()

    rerender(
      <DynamicPricingBreakdown
        billingExpr={NANO_BANANA_3_EXPR}
        requestRules={[{ cond: traceCond, multiplier: 2.5, matched: true }]}
      />
    )
    expect(screen.getByText('Resolution: 8K')).toBeVisible()
    expect(screen.getByText('2.5x · Matched')).toBeVisible()
  })
})
