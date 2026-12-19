import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import type { PricingModel } from '@/features/pricing/types'

import { RoutesSection } from '../components/routes-section'
import {
  buildBillingComparisonData,
  computeEffectiveDiscount,
} from '../lib/catalog-quote'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const models: PricingModel[] = [
  {
    id: 1,
    model_name: 'claude-sonnet-5-5',
    vendor_name: 'Anthropic',
    quota_type: 0,
    model_ratio: 1,
    completion_ratio: 5,
    cache_ratio: 0.1,
    enable_groups: ['promo', 'standard', 'enterprise'],
    official_price: {
      source_url: 'https://anthropic.example/pricing',
      input_usd_per_million: 2,
      output_usd_per_million: 10,
    },
  },
]

async function renderBilling(priceRate = 1) {
  const comparison = buildBillingComparisonData(
    models,
    {
      promo: { desc: '特价线路', ratio: 0.2 },
      standard: { desc: '标准官渠', ratio: 1 },
      enterprise: { desc: '企业专线', ratio: 1.1 },
    },
    { promo: 0.2, standard: 1, enterprise: 1.1 }
  )
  const root = createRootRoute()
  const home = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => (
      <RoutesSection
        comparison={comparison}
        loading={false}
        failed={false}
        priceRate={priceRate}
      />
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([home]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  return render(<RouterProvider router={router} />)
}

test('toggles interactively between your discounted price and official price and switches groups', async () => {
  const user = userEvent.setup()
  await renderBilling()

  const yourBtn = await screen.findByRole('button', { name: /你的价格/ })
  const officialBtn = screen.getByRole('button', { name: '官方价格' })
  expect(yourBtn).toHaveAttribute('aria-pressed', 'true')
  expect(officialBtn).toHaveAttribute('aria-pressed', 'false')

  const conversionPanel = screen.getByLabelText('汇率与优惠换算明细')
  expect(conversionPanel).toHaveTextContent('充 ¥1 = $1 站内额度')
  expect(conversionPanel).toHaveTextContent('汇率试算示例')
  expect(conversionPanel).toHaveTextContent('假如官方直连按')
  expect(conversionPanel).toHaveTextContent('非本站充值汇率')
  expect(conversionPanel).toHaveTextContent('0.3折')
  expect(conversionPanel).toHaveTextContent('97%')
  expect(screen.queryByText('换算防误解')).not.toBeInTheDocument()
  expect(conversionPanel).not.toHaveTextContent(
    '「本站站内额度 $」≠「官方真实美元 $」'
  )

  const table = screen.getByRole('table')
  expect(table).toHaveTextContent('¥0.4')
  expect(table).toHaveTextContent('$0.4')
  expect(table).toHaveTextContent('0.3折 · 省 97%')

  await user.click(officialBtn)
  expect(officialBtn).toHaveAttribute('aria-pressed', 'true')
  expect(yourBtn).toHaveAttribute('aria-pressed', 'false')
  expect(table).toHaveTextContent('$2')
  expect(table).toHaveTextContent('$10')
  expect(table).toHaveTextContent('¥13.4')
  expect(table).toHaveTextContent('官方价格')

  const enterpriseGroupBtn = screen.getByRole('button', { name: /enterprise/ })
  await user.click(enterpriseGroupBtn)
  expect(yourBtn).toHaveAttribute('aria-pressed', 'true')
  expect(enterpriseGroupBtn).toHaveAttribute('aria-pressed', 'true')
  expect(conversionPanel).toHaveTextContent('1.6折')
  expect(conversionPanel).toHaveTextContent('83.6%')
  expect(table).toHaveTextContent('¥2.2')
  expect(screen.getByText('计费案例')).toBeVisible()

  await user.click(screen.getByRole('button', { name: '7.2' }))
  expect(conversionPanel).toHaveTextContent('1.5折')
  expect(conversionPanel).toHaveTextContent('84.7%')
})

test('supports single-row horizontal pagination and keyboard navigation for overflowing group strip', async () => {
  const user = userEvent.setup()
  vi.stubGlobal('innerWidth', 1280)
  const manyGroupNames = [
    'promo-1',
    'promo-2',
    'promo-3',
    'promo-4',
    'promo-5',
    'promo-6',
    'promo-7',
    'promo-8',
  ]
  const multiGroupModels: PricingModel[] = [
    {
      ...models[0],
      enable_groups: manyGroupNames,
    },
  ]
  const usable: Record<string, { desc: string; ratio: number }> = {}
  const ratios: Record<string, number> = {}
  for (const [index, name] of manyGroupNames.entries()) {
    const ratio = Number((0.05 * (index + 1)).toFixed(2))
    usable[name] = { desc: `线路 ${index + 1}`, ratio }
    ratios[name] = ratio
  }

  const comparison = buildBillingComparisonData(
    multiGroupModels,
    usable,
    ratios
  )
  const root = createRootRoute()
  const home = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => (
      <RoutesSection
        comparison={comparison}
        loading={false}
        failed={false}
        priceRate={1}
      />
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([home]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  render(<RouterProvider router={router} />)

  const strip = await screen.findByRole('group', { name: '分组线路选择' })
  const prevBtn = await screen.findByRole('button', { name: '上一页分组' })
  const nextBtn = screen.getByRole('button', { name: '下一页分组' })
  expect(prevBtn).toBeEnabled()
  expect(nextBtn).toBeEnabled()
  expect(within(strip).getAllByRole('button')).toHaveLength(5)
  expect(within(strip).getByRole('button', { name: /promo-1/ })).toBeVisible()
  expect(
    within(strip).queryByRole('button', { name: /promo-6/ })
  ).not.toBeInTheDocument()
  expect(screen.queryByText('1/2')).not.toBeInTheDocument()
  expect(screen.queryByText('2/2')).not.toBeInTheDocument()

  await user.click(nextBtn)
  expect(within(strip).getAllByRole('button')).toHaveLength(5)
  expect(within(strip).getByRole('button', { name: /promo-4/ })).toBeVisible()
  expect(within(strip).getByRole('button', { name: /promo-6/ })).toBeVisible()
  expect(within(strip).getByRole('button', { name: /promo-8/ })).toBeVisible()
  expect(
    within(strip).queryByRole('button', { name: /promo-3/ })
  ).not.toBeInTheDocument()
  expect(screen.queryByText('2/2')).not.toBeInTheDocument()

  await user.click(nextBtn)
  expect(within(strip).getAllByRole('button')).toHaveLength(5)
  expect(within(strip).getByRole('button', { name: /promo-1/ })).toBeVisible()
  expect(
    within(strip).queryByRole('button', { name: /promo-6/ })
  ).not.toBeInTheDocument()
  expect(screen.queryByText('1/2')).not.toBeInTheDocument()

  await user.click(prevBtn)
  expect(within(strip).getAllByRole('button')).toHaveLength(5)
  expect(within(strip).getByRole('button', { name: /promo-4/ })).toBeVisible()
  expect(within(strip).getByRole('button', { name: /promo-6/ })).toBeVisible()
  expect(within(strip).getByRole('button', { name: /promo-8/ })).toBeVisible()
  expect(screen.queryByText('2/2')).not.toBeInTheDocument()

  const groupButtons = within(strip).getAllByRole('button')
  groupButtons[0].focus()
  await user.keyboard('{ArrowRight}')
  expect(groupButtons[1]).toHaveFocus()
  await user.keyboard('{ArrowLeft}')
  expect(groupButtons[0]).toHaveFocus()
})

test('keeps all slots filled on the final page when only one extra group overflows', async () => {
  const user = userEvent.setup()
  vi.stubGlobal('innerWidth', 1280)
  const sixGroupNames = [
    'group-1',
    'group-2',
    'group-3',
    'group-4',
    'group-5',
    'group-6',
  ]
  const usable: Record<string, { desc: string; ratio: number }> = {}
  const ratios: Record<string, number> = {}
  for (const [index, name] of sixGroupNames.entries()) {
    const ratio = Number((0.1 * (index + 1)).toFixed(2))
    usable[name] = { desc: `分组 ${index + 1}`, ratio }
    ratios[name] = ratio
  }

  const comparison = buildBillingComparisonData(
    [{ ...models[0], enable_groups: sixGroupNames }],
    usable,
    ratios
  )
  const root = createRootRoute()
  const home = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => (
      <RoutesSection
        comparison={comparison}
        loading={false}
        failed={false}
        priceRate={1}
      />
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([home]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  render(<RouterProvider router={router} />)

  const strip = await screen.findByRole('group', { name: '分组线路选择' })
  const nextBtn = screen.getByRole('button', { name: '下一页分组' })
  expect(within(strip).getAllByRole('button')).toHaveLength(5)
  expect(within(strip).getByRole('button', { name: /group-1/ })).toBeVisible()
  expect(screen.queryByText('1/2')).not.toBeInTheDocument()

  await user.click(nextBtn)
  expect(within(strip).getAllByRole('button')).toHaveLength(5)
  expect(
    within(strip).queryByRole('button', { name: /group-1/ })
  ).not.toBeInTheDocument()
  expect(within(strip).getByRole('button', { name: /group-2/ })).toBeVisible()
  expect(within(strip).getByRole('button', { name: /group-6/ })).toBeVisible()
  expect(screen.queryByText('2/2')).not.toBeInTheDocument()
})

test('computes accurate effective zhe and savings at 6.7 exchange rate across group multipliers', () => {
  expect(
    computeEffectiveDiscount({
      yourUsd: 1,
      officialUsd: 1,
      priceRate: 1,
      referenceUsdRate: 6.7,
    })
  ).toMatchObject({
    zheLabel: '1.5折',
    savingsLabel: '85.1%',
    isDiscounted: true,
  })
  expect(
    computeEffectiveDiscount({
      yourUsd: 0.5,
      officialUsd: 1,
      priceRate: 1,
      referenceUsdRate: 6.7,
    })
  ).toMatchObject({
    zheLabel: '0.75折',
    savingsLabel: '92.5%',
    isDiscounted: true,
  })
  expect(
    computeEffectiveDiscount({
      yourUsd: 1.1,
      officialUsd: 1,
      priceRate: 1,
      referenceUsdRate: 6.7,
    })
  ).toMatchObject({
    zheLabel: '1.6折',
    savingsLabel: '83.6%',
    isDiscounted: true,
  })
  expect(
    computeEffectiveDiscount({
      yourUsd: 0.025,
      officialUsd: 1,
      priceRate: 1,
      referenceUsdRate: 6.7,
    })
  ).toMatchObject({
    zheLabel: '0.04折',
    savingsLabel: '99.6%',
    isDiscounted: true,
  })
})

test('defaults usable groups absent from group_ratio to 1x and caps displayed examples at 4 models', () => {
  const manyModels: PricingModel[] = Array.from({ length: 7 }, (_, index) => ({
    id: index + 1,
    model_name: `demo-model-${index + 1}`,
    quota_type: 0,
    model_ratio: 1 + index,
    completion_ratio: 2,
    enable_groups: ['default'],
  }))
  const comparison = buildBillingComparisonData(
    manyModels,
    { default: { desc: 'User group', ratio: 1 } },
    {}
  )
  expect(comparison.groups).toHaveLength(1)
  expect(comparison.groups[0]).toMatchObject({
    name: 'default',
    ratio: 1,
    modelCount: 7,
  })
  expect(comparison.rowsByGroup.default).toHaveLength(4)
})

test('supports single-tier tiered_expr token models alongside group discounts', () => {
  const tieredModels: PricingModel[] = [
    {
      id: 10,
      model_name: 'gpt-6.2-sol',
      quota_type: 0,
      model_ratio: 37.5,
      completion_ratio: 2,
      enable_groups: ['GPT 特惠'],
      billing_mode: 'tiered_expr',
      billing_expr: 'tier("base", p * 20 + c * 10)',
    },
  ]
  const comparison = buildBillingComparisonData(
    tieredModels,
    { 'GPT 特惠': '' },
    { 'GPT 特惠': 0.02 }
  )
  expect(comparison.groups).toHaveLength(1)
  expect(comparison.rowsByGroup['GPT 特惠'][0]).toMatchObject({
    modelName: 'gpt-6.2-sol',
    yourInputUsd: 0.4,
    yourOutputUsd: 0.2,
    officialInputUsd: 20,
    officialOutputUsd: 10,
    savingsPercent: 98,
  })
})

test('renders pure domestic group in RMB directly without multiplying by USD exchange rate', async () => {
  const user = userEvent.setup()
  const domesticModels: PricingModel[] = [
    {
      id: 20,
      model_name: 'glm-5.3',
      vendor_name: '智谱',
      quota_type: 0,
      model_ratio: 4,
      completion_ratio: 3.5,
      enable_groups: ['国模「特惠」'],
      billing_mode: 'tiered_expr',
      billing_expr: 'tier("standard", p * 8 + c * 28)',
    },
  ]
  const comparison = buildBillingComparisonData(
    domesticModels,
    { '国模「特惠」': { desc: '国内直连', ratio: 0.12 } },
    { '国模「特惠」': 0.12 }
  )
  expect(comparison.groups[0].officialCurrency).toBe('CNY')
  expect(comparison.rowsByGroup['国模「特惠」'][0].officialCurrency).toBe('CNY')

  const root = createRootRoute()
  const home = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => (
      <RoutesSection
        comparison={comparison}
        loading={false}
        failed={false}
        priceRate={1}
      />
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([home]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  render(<RouterProvider router={router} />)

  const panel = await screen.findByLabelText('汇率与优惠换算明细')
  expect(panel).toHaveTextContent('人民币直算')
  expect(within(panel).queryByLabelText('参考美元汇率')).not.toBeInTheDocument()
  expect(panel).toHaveTextContent('1.2折')
  expect(panel).toHaveTextContent('88%')

  const table = screen.getByRole('table')
  expect(table).toHaveTextContent('¥0.96')
  expect(table).toHaveTextContent('¥3.36')
  expect(table).toHaveTextContent('1.2折 · 省 88%')
  expect(table).not.toHaveTextContent('$8')
  expect(table).not.toHaveTextContent('¥53.6')

  await user.click(screen.getByRole('button', { name: '官方价格' }))
  expect(table).toHaveTextContent('¥8')
  expect(table).toHaveTextContent('¥28')
  expect(table).toHaveTextContent('国内官方人民币价')
  expect(table).not.toHaveTextContent('$8')
  expect(table).not.toHaveTextContent('¥53.6')
})

test('handles mixed domestic and overseas group rows with independent currencies and discounts', async () => {
  const mixedModels: PricingModel[] = [
    {
      id: 30,
      model_name: 'glm-5.3',
      vendor_name: '智谱',
      quota_type: 0,
      model_ratio: 4,
      completion_ratio: 3.5,
      enable_groups: ['mix'],
      billing_mode: 'tiered_expr',
      billing_expr: 'tier("standard", p * 8 + c * 28)',
    },
    {
      id: 31,
      model_name: 'gpt-6.2-sol',
      vendor_name: 'OpenAI',
      quota_type: 0,
      model_ratio: 1,
      completion_ratio: 5,
      enable_groups: ['mix'],
      billing_mode: 'tiered_expr',
      billing_expr: 'tier("standard", p * 2 + c * 10)',
    },
  ]
  const comparison = buildBillingComparisonData(
    mixedModels,
    { mix: { desc: '混合分组', ratio: 0.5 } },
    { mix: 0.5 }
  )
  expect(comparison.groups[0].officialCurrency).toBe('mixed')
  const glmRow = comparison.rowsByGroup.mix.find(
    (row) => row.modelName === 'glm-5.3'
  )
  const gptRow = comparison.rowsByGroup.mix.find(
    (row) => row.modelName === 'gpt-6.2-sol'
  )
  expect(glmRow?.officialCurrency).toBe('CNY')
  expect(gptRow?.officialCurrency).toBe('USD')

  const root = createRootRoute()
  const home = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => (
      <RoutesSection
        comparison={comparison}
        loading={false}
        failed={false}
        priceRate={1}
      />
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([home]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  render(<RouterProvider router={router} />)

  const panel = await screen.findByLabelText('汇率与优惠换算明细')
  expect(panel).toHaveTextContent('国产模型按人民币官方价直算，不乘美元汇率')

  const tableRows = within(screen.getByRole('table')).getAllByRole('row')
  const glmTr = tableRows.find((tr) => tr.textContent?.includes('glm-5.3'))
  const gptTr = tableRows.find((tr) => tr.textContent?.includes('gpt-6.2-sol'))
  expect(glmTr).toHaveTextContent('¥4')
  expect(glmTr).toHaveTextContent('5折 · 省 50%')
  expect(glmTr).not.toHaveTextContent('$8')
  expect(gptTr).toHaveTextContent('¥1')
  expect(gptTr).toHaveTextContent('0.75折 · 省 92.5%')
  expect(gptTr).toHaveTextContent('官方 $2')
})
