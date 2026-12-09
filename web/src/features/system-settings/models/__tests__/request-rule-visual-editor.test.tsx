import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { assert, describe, expect, test, vi } from 'vitest'

import {
  combineBillingExpr,
  splitBillingExprAndRequestRules,
} from '@/features/pricing/lib/billing-expr'
import { compileBillingExpression } from '@/features/pricing/lib/billing-expression/parser'
import { evaluateBillingExpression } from '@/features/pricing/lib/billing-expression/runtime'

import { TieredPricingEditor } from '../tiered-pricing-editor'

const NANO_BANANA_3_EXPR =
  '(tier("image", fixed(0.1)) * image_count) * (param("generationConfig.imageConfig.imageSize") == "8K" || param("generationConfig.imageConfig.imageSize") == "8k" || param("generation_config.image_config.image_size") == "8K" || param("generation_config.image_config.image_size") == "8k" || param("response_format.image_size") == "8K" || param("response_format.image_size") == "8k" || param("size") == "8K" || param("size") == "8k" || param("resolution") == "8K" || param("resolution") == "8k" ? 2.5 : 1)'

describe('RequestRuleVisualEditor inside TieredPricingEditor', () => {
  test('renders gemini-nano-banana-3 8K OR rule visually and syncs Price when matched with Multiplier in USD', () => {
    const split = splitBillingExprAndRequestRules(NANO_BANANA_3_EXPR)
    const onRequestRuleExprChange = vi.fn()

    render(
      <TieredPricingEditor
        modelName='gemini-nano-banana-3'
        billingExpr={split.billingExpr}
        requestRuleExpr={split.requestRuleExpr}
        onBillingExprChange={vi.fn()}
        onRequestRuleExprChange={onRequestRuleExprChange}
      />
    )

    expect(
      screen.queryByText(
        'This expression is too complex for the visual editor. Please switch to expression mode to edit.'
      )
    ).not.toBeInTheDocument()

    const ruleCard = screen.getByRole('group', {
      name: 'Conditional multiplier 1',
    })
    expect(
      within(ruleCard).getByText(
        'Body param imageSize / image_size / size / resolution = 8K / 8k'
      )
    ).toBeVisible()
    expect(within(ruleCard).getByText('2.5x')).toBeVisible()
    expect(within(ruleCard).getByText('$0.25/image')).toBeVisible()
    expect(
      within(ruleCard).getByRole('button', { name: 'Match Any (OR)' })
    ).toHaveAttribute('aria-pressed', 'true')
    expect(
      within(ruleCard).getAllByRole('textbox', { name: 'Field name' })
    ).toHaveLength(5)

    const matchedPriceInput = within(ruleCard).getByRole('textbox', {
      name: 'Price when matched',
    })
    const multiplierInput = within(ruleCard).getByRole('textbox', {
      name: 'Multiplier',
    })
    expect(matchedPriceInput).toHaveValue('0.25')
    expect(multiplierInput).toHaveValue('2.5')

    fireEvent.change(matchedPriceInput, { target: { value: '0.3' } })
    expect(multiplierInput).toHaveValue('3')
    const emitted = onRequestRuleExprChange.mock.lastCall?.[0]
    assert(typeof emitted === 'string')
    expect(emitted).toContain('? 3 : 1)')

    const fullExpr = combineBillingExpr(split.billingExpr, emitted)
    const evalResult = evaluateBillingExpression(fullExpr, {
      imageCount: 1,
      request: { body: { size: '8K' } },
    })
    assert(evalResult.status === 'success')
    expect(evalResult.cost).toBe(300_000)
  })

  test('converts Price when matched and Multiplier accurately in CNY currency mode', () => {
    const split = splitBillingExprAndRequestRules(NANO_BANANA_3_EXPR)
    const onRequestRuleExprChange = vi.fn()

    render(
      <TieredPricingEditor
        modelName='gemini-nano-banana-3'
        currency={{ label: 'CNY', symbol: '¥', exchangeRate: 7 }}
        billingExpr={split.billingExpr}
        requestRuleExpr={split.requestRuleExpr}
        onBillingExprChange={vi.fn()}
        onRequestRuleExprChange={onRequestRuleExprChange}
      />
    )

    const matchedPriceInput = screen.getByRole('textbox', {
      name: 'Price when matched',
    })
    const multiplierInput = screen.getByRole('textbox', { name: 'Multiplier' })
    expect(matchedPriceInput).toHaveValue('1.75')
    expect(multiplierInput).toHaveValue('2.5')

    fireEvent.change(matchedPriceInput, { target: { value: '2.1' } })
    expect(multiplierInput).toHaveValue('3')
    expect(onRequestRuleExprChange.mock.lastCall?.[0]).toContain('? 3 : 1)')

    fireEvent.change(multiplierInput, { target: { value: '4' } })
    expect(matchedPriceInput).toHaveValue('2.8')
    expect(onRequestRuleExprChange.mock.lastCall?.[0]).toContain('? 4 : 1)')
  })

  test('toggles AND/OR mode, adds and removes conditions, and supports Not Equals with multiple values', async () => {
    const user = userEvent.setup()
    const onRequestRuleExprChange = vi.fn()

    render(
      <TieredPricingEditor
        billingExpr='tier("image", fixed(0.1)) * image_count'
        requestRuleExpr='(param("size") == "8K" || param("size") == "8k" ? 2.5 : 1)'
        onBillingExprChange={vi.fn()}
        onRequestRuleExprChange={onRequestRuleExprChange}
      />
    )

    const ruleCard = screen.getByRole('group', {
      name: 'Conditional multiplier 1',
    })

    await user.click(
      within(ruleCard).getByRole('button', { name: 'Add condition' })
    )
    const fieldInputs = within(ruleCard).getAllByRole('textbox', {
      name: 'Field name',
    })
    const valueInputs = within(ruleCard).getAllByRole('textbox', {
      name: 'Match value',
    })
    expect(fieldInputs).toHaveLength(2)

    fireEvent.change(fieldInputs[1], { target: { value: 'quality' } })
    const operatorSelects = within(ruleCard).getAllByRole('combobox', {
      name: 'Match operator',
    })
    await user.click(operatorSelects[1])
    await user.click(screen.getByRole('option', { name: 'Not Equals' }))
    fireEvent.change(valueInputs[1], { target: { value: 'draft, low' } })

    await user.click(
      within(ruleCard).getByRole('button', { name: 'Match All (AND)' })
    )
    const andExpr = onRequestRuleExprChange.mock.lastCall?.[0]
    expect(andExpr).toBe(
      '((param("size") == "8K" || param("size") == "8k") && param("quality") != "draft" && param("quality") != "low" ? 2.5 : 1)'
    )
    expect(
      compileBillingExpression(
        combineBillingExpr('tier("image", fixed(0.1)) * image_count', andExpr)
      ).status
    ).toBe('ready')

    const removeButtons = within(ruleCard).getAllByRole('button', {
      name: 'Remove condition',
    })
    await user.click(removeButtons[1])
    expect(onRequestRuleExprChange).toHaveBeenLastCalledWith(
      '(param("size") == "8K" || param("size") == "8k" ? 2.5 : 1)'
    )
  })

  test('adds a new conditional multiplier via quick-add preset and omits Price when matched for token tiers', async () => {
    const user = userEvent.setup()
    const onRequestRuleExprChange = vi.fn()

    render(
      <TieredPricingEditor
        billingExpr='tier("base", p * 2 + c * 8)'
        requestRuleExpr=''
        onBillingExprChange={vi.fn()}
        onRequestRuleExprChange={onRequestRuleExprChange}
      />
    )

    await user.click(
      screen.getByRole('button', { name: 'Add conditional multiplier' })
    )
    expect(
      screen.queryByRole('textbox', { name: 'Price when matched' })
    ).not.toBeInTheDocument()

    await user.click(
      screen.getByRole('button', { name: 'Quick add condition' })
    )
    await user.click(
      screen.getByRole('menuitem', { name: 'Service tier (fast)' })
    )
    fireEvent.change(screen.getByRole('textbox', { name: 'Multiplier' }), {
      target: { value: '2' },
    })

    expect(onRequestRuleExprChange).toHaveBeenLastCalledWith(
      '(param("service_tier") == "fast" ? 2 : 1)'
    )
  })

  test('keeps fallback alert for genuinely complex mixed request rules', () => {
    render(
      <TieredPricingEditor
        billingExpr='tier("image", fixed(0.1)) * image_count'
        requestRuleExpr='((param("a") == "1" && param("b") == "2") || param("c") == "3" ? 2 : 1)'
        onBillingExprChange={vi.fn()}
        onRequestRuleExprChange={vi.fn()}
      />
    )
    expect(
      screen.getByText(
        'This expression is too complex for the visual editor. Please switch to expression mode to edit.'
      )
    ).toBeVisible()
  })
})
