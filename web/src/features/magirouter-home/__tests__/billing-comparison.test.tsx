import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { getOfficialPriceCurrency } from '@/features/pricing/lib/official-price'
import type { PricingModel } from '@/features/pricing/types'

import { RoutesSection } from '../components/routes-section'
import {
  buildBillingComparisonData,
  computeEffectiveDiscount,
  type BillingComparisonOptions,
} from '../lib/catalog-quote'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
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

test('compares a valid token override on an otherwise unconfigured model only in its configured group', () => {
  const comparison = buildBillingComparisonData(
    [
      {
        ...models[0],
        price_unconfigured: true,
        group_billing_exprs: { promo: 'tier("base", p * 1 + c * 3)' },
      },
    ],
    { promo: {}, standard: {} },
    { promo: 0.2, standard: 1 }
  )
  expect(comparison.groups.map((group) => group.name)).toEqual(['promo'])
  expect(comparison.rowsByGroup.promo[0].yourInputUsd).toBe(0.2)
})

test('uses the ordinary token route on dual-use models without publishing a plugin as a chat price', () => {
  const dual: PricingModel = {
    ...models[0],
    ordinary_pricing: true,
    billing_plugin_variants: [
      {
        plugin_key: 'video',
        plugin_name: 'Video',
        billing_expr: 'tier("video", u("seconds") * 0.1)',
        billing_usage_schema: { seconds: { type: 'number', unit: 'second' } },
      },
    ],
  }
  const comparison = buildBillingComparisonData(
    [dual],
    { promo: {} },
    { promo: 0.2 }
  )
  expect(comparison.rowsByGroup.promo?.[0]?.yourInputUsd).toBe(0.4)
  expect(
    buildBillingComparisonData(
      [{ ...dual, ordinary_pricing: false }],
      { promo: {} },
      { promo: 0.2 }
    ).groups
  ).toHaveLength(0)
})

test('never substitutes a missing group ratio with 1x; wildcard groups use only configured visible routes', () => {
  const comparison = buildBillingComparisonData(
    [{ ...models[0], enable_groups: ['all'] }],
    { promo: {}, standard: {}, auto: {} },
    { promo: 0, private: 0.1 }
  )
  expect(comparison.groups.map((group) => group.name)).toEqual(['promo'])
  expect(comparison.rowsByGroup.promo[0].yourInputUsd).toBe(0)
  const explicit = buildBillingComparisonData(models, { standard: {} }, {})
  expect(explicit.groups).toHaveLength(0)
})

async function renderRoutesSection(
  sourceModels: PricingModel[],
  usable: Record<string, { desc?: string; ratio?: number } | unknown>,
  ratios: Record<string, number>,
  options?: {
    priceRate?: number
    defaultReferenceUsdRate?: number
    comparisonOptions?: BillingComparisonOptions
  }
) {
  const comparison = buildBillingComparisonData(
    sourceModels,
    usable,
    ratios,
    options?.comparisonOptions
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
        priceRate={options?.priceRate ?? 1}
        defaultReferenceUsdRate={options?.defaultReferenceUsdRate}
      />
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([home]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  return { comparison, ...render(<RouterProvider router={router} />) }
}

test('toggles price views, edits reference rate manually, and omits zhe/presets/arrows', async () => {
  const user = userEvent.setup()
  await renderRoutesSection(
    models,
    {
      promo: { desc: '特价线路', ratio: 0.2 },
      standard: { desc: '标准官渠', ratio: 1 },
      enterprise: { desc: '企业专线', ratio: 1.1 },
    },
    { promo: 0.2, standard: 1, enterprise: 1.1 }
  )

  const yourBtn = await screen.findByRole('button', { name: '你的价格' })
  const officialBtn = screen.getByRole('button', { name: '官方价格' })
  expect(yourBtn).toHaveAttribute('aria-pressed', 'true')
  expect(officialBtn).toHaveAttribute('aria-pressed', 'false')

  const rateInput = screen.getByLabelText('参考美元汇率')
  expect(rateInput).toHaveValue(6.7)
  expect(screen.queryByText('估算')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '6.7' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '7' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '7.2' })).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: '上一页分组' })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: '下一页分组' })
  ).not.toBeInTheDocument()

  const shell = screen.getByRole('region', {
    name: 'Current catalog input price',
  })
  expect(shell).not.toHaveTextContent('折')
  expect(shell).not.toHaveTextContent('汇率试算示例')
  expect(shell).toHaveTextContent('省 97%')

  const table = screen.getByRole('table')
  expect(table).toHaveTextContent('¥0.4')
  expect(table).toHaveTextContent('官价 $2 (≈ ¥13.4)')
  expect(table).toHaveTextContent('省 97%')
  expect(table).not.toHaveTextContent('扣 $0.4')

  await user.click(officialBtn)
  expect(officialBtn).toHaveAttribute('aria-pressed', 'true')
  expect(yourBtn).toHaveAttribute('aria-pressed', 'false')
  expect(table).toHaveTextContent('$2')
  expect(table).toHaveTextContent('$10')
  expect(table).toHaveTextContent('¥13.4')
  expect(table).toHaveTextContent('官方直连')

  const enterpriseBtn = screen.getByRole('button', { name: /enterprise/ })
  await user.click(enterpriseBtn)
  expect(yourBtn).toHaveAttribute('aria-pressed', 'true')
  expect(enterpriseBtn).toHaveAttribute('aria-pressed', 'true')
  expect(shell).toHaveTextContent('省 83.6%')
  expect(table).toHaveTextContent('¥2.2')

  await user.clear(rateInput)
  await user.type(rateInput, '7.2')
  expect(rateInput).toHaveValue(7.2)
  expect(shell).toHaveTextContent('省 84.7%')
  expect(table).toHaveTextContent('¥14.4')
})

test('paginates single-line group capsules via carousel dots, keyboard arrows, and auto-rotation pausing on click', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('innerWidth', 1280)
  // Global test setup enables prefers-reduced-motion; disable it here to verify auto-rotation.
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string): MediaQueryList => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    })
  )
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
  const usable: Record<string, { desc: string; ratio: number }> = {}
  const ratios: Record<string, number> = {}
  for (const [index, name] of manyGroupNames.entries()) {
    const ratio = Number((0.05 * (index + 1)).toFixed(2))
    usable[name] = { desc: `线路 ${index + 1}`, ratio }
    ratios[name] = ratio
  }

  await renderRoutesSection(
    [{ ...models[0], enable_groups: manyGroupNames }],
    usable,
    ratios
  )

  const strip = screen.getByRole('group', { name: '分组线路选择' })
  const dotsGroup = screen.getByRole('group', { name: '分组页码切换' })
  const dots = within(dotsGroup).getAllByRole('button')
  expect(dots).toHaveLength(2)
  expect(dots[0]).toHaveAttribute('aria-pressed', 'true')
  expect(within(strip).getAllByRole('button')).toHaveLength(4)
  expect(within(strip).getByRole('button', { name: /promo-1/ })).toBeVisible()
  expect(
    within(strip).queryByRole('button', { name: /promo-5/ })
  ).not.toBeInTheDocument()

  // Auto-rotates to page 2 after 6 seconds.
  act(() => {
    vi.advanceTimersByTime(6000)
  })
  expect(dots[1]).toHaveAttribute('aria-pressed', 'true')
  expect(within(strip).getByRole('button', { name: /promo-5/ })).toBeVisible()
  expect(within(strip).getByRole('button', { name: /promo-8/ })).toBeVisible()

  // Selecting a dot switches back to page 1.
  fireEvent.click(dots[0])
  expect(dots[0]).toHaveAttribute('aria-pressed', 'true')
  expect(within(strip).getByRole('button', { name: /promo-1/ })).toBeVisible()

  // Keyboard navigation moves across capsules and wraps onto next page.
  const firstPageButtons = within(strip).getAllByRole('button')
  firstPageButtons[0].focus()
  fireEvent.keyDown(strip, { key: 'ArrowRight' })
  expect(firstPageButtons[1]).toHaveFocus()
  fireEvent.keyDown(strip, { key: 'ArrowLeft' })
  expect(firstPageButtons[0]).toHaveFocus()
  fireEvent.keyDown(strip, { key: 'ArrowLeft' })
  expect(dots[1]).toHaveAttribute('aria-pressed', 'true')

  // Clicking a capsule pauses further auto-rotation.
  fireEvent.click(within(strip).getByRole('button', { name: /promo-6/ }))
  act(() => {
    vi.advanceTimersByTime(12000)
  })
  expect(dots[1]).toHaveAttribute('aria-pressed', 'true')
  expect(
    within(strip).getByRole('button', { name: /promo-6/ })
  ).toHaveAttribute('aria-pressed', 'true')
})

test('keeps all 4 capsule slots filled on the final dot page when fewer than a full page overflow', async () => {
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

  await renderRoutesSection(
    [{ ...models[0], enable_groups: sixGroupNames }],
    usable,
    ratios
  )

  const strip = await screen.findByRole('group', { name: '分组线路选择' })
  const dots = within(
    screen.getByRole('group', { name: '分组页码切换' })
  ).getAllByRole('button')
  expect(dots).toHaveLength(2)

  await user.click(dots[1])
  expect(within(strip).getAllByRole('button')).toHaveLength(4)
  expect(
    within(strip).queryByRole('button', { name: /group-2/ })
  ).not.toBeInTheDocument()
  expect(within(strip).getByRole('button', { name: /group-3/ })).toBeVisible()
  expect(within(strip).getByRole('button', { name: /group-6/ })).toBeVisible()
})

test('computes accurate effective savings percentage and free state without zhe', () => {
  expect(
    computeEffectiveDiscount({
      yourUsd: 1,
      officialUsd: 1,
      priceRate: 1,
      referenceUsdRate: 6.7,
    })
  ).toMatchObject({
    savingsLabel: '85.1%',
    isDiscounted: true,
    isFree: false,
  })
  expect(
    computeEffectiveDiscount({
      yourUsd: 0.5,
      officialUsd: 1,
      priceRate: 1,
      referenceUsdRate: 6.7,
    })
  ).toMatchObject({
    savingsLabel: '92.5%',
    isDiscounted: true,
    isFree: false,
  })
  expect(
    computeEffectiveDiscount({
      yourUsd: 0,
      officialUsd: 1,
      priceRate: 1,
      referenceUsdRate: 6.7,
    })
  ).toMatchObject({
    savingsLabel: '100%',
    isDiscounted: true,
    isFree: true,
  })
})

test('retains all eligible models per group and expands/collapses rows beyond 6', async () => {
  const user = userEvent.setup()
  const manyModels: PricingModel[] = Array.from({ length: 8 }, (_, index) => ({
    id: index + 1,
    model_name: `demo-model-${index + 1}`,
    quota_type: 0,
    model_ratio: 1 + index,
    completion_ratio: 2,
    enable_groups: ['default'],
  }))
  const { comparison } = await renderRoutesSection(
    manyModels,
    { default: { desc: 'User group', ratio: 1 } },
    {}
  )

  expect(comparison.groups).toHaveLength(1)
  expect(comparison.groups[0]).toMatchObject({
    name: 'default',
    ratio: 1,
    modelCount: 8,
  })
  expect(comparison.rowsByGroup.default).toHaveLength(8)

  const table = await screen.findByRole('table')
  // 1 header row + 6 default visible rows
  expect(within(table).getAllByRole('row')).toHaveLength(7)

  const expandBtn = screen.getByRole('button', { name: '展开全部 8 个模型' })
  expect(expandBtn).toHaveAttribute('aria-expanded', 'false')
  await user.click(expandBtn)
  expect(within(table).getAllByRole('row')).toHaveLength(9)
  expect(screen.getByRole('button', { name: '收起' })).toHaveAttribute(
    'aria-expanded',
    'true'
  )

  await user.click(screen.getByRole('button', { name: '收起' }))
  expect(within(table).getAllByRole('row')).toHaveLength(7)
})

test('includes multi-tier and time-priced token models while excluding image-output, rate-baked, and input-only models', async () => {
  // 2026-12-21T02:00:00Z is Monday 10:00 Asia/Shanghai (peak hours).
  const peakNow = new Date('2026-12-21T02:00:00Z')
  const mixedExprModels: PricingModel[] = [
    {
      id: 10,
      model_name: 'gpt-6.2-sol',
      vendor_name: 'OpenAI',
      quota_type: 0,
      model_ratio: 37.5,
      completion_ratio: 2,
      enable_groups: ['all-expr'],
      billing_mode: 'tiered_expr',
      billing_expr:
        'len <= 272000 ? tier("0_272k", p * 2 + cr * 0.1 + c * 10) : tier("272k_plus", p * 4 + cr * 0.2 + c * 15)',
    },
    {
      id: 11,
      model_name: 'deepseek-v4.1-flash',
      vendor_name: 'DeepSeek',
      quota_type: 0,
      model_ratio: 37.5,
      completion_ratio: 1,
      enable_groups: ['all-expr'],
      billing_mode: 'tiered_expr',
      billing_expr:
        '(weekday("Asia/Shanghai") >= 1 && weekday("Asia/Shanghai") <= 5 && hour("Asia/Shanghai") >= 9 && hour("Asia/Shanghai") < 12) ? tier("peak", p * 2 + c * 8 + cr * 0.04) : tier("off_peak", p * 1 + c * 4 + cr * 0.02)',
    },
    {
      id: 12,
      model_name: 'gpt-image-2.6-sunburst',
      vendor_name: 'OpenAI',
      quota_type: 0,
      model_ratio: 37.5,
      completion_ratio: 2,
      enable_groups: ['all-expr'],
      billing_mode: 'tiered_expr',
      billing_expr:
        'tier("4 汇率", p * 20 + img * 32 + cr * 5 + img_o * 120 + img_cr * 8)',
    },
    {
      id: 13,
      model_name: 'moss-tts-2.0-flash-preview',
      vendor_name: 'MOSS',
      quota_type: 0,
      model_ratio: 37.5,
      completion_ratio: 1,
      enable_groups: ['all-expr'],
      billing_mode: 'tiered_expr',
      billing_expr: 'tier("base", p * 25)',
    },
  ]

  const { comparison } = await renderRoutesSection(
    mixedExprModels,
    { 'all-expr': { desc: '综合测试', ratio: 0.1 } },
    { 'all-expr': 0.1 },
    { comparisonOptions: { now: peakNow } }
  )

  const rows = comparison.rowsByGroup['all-expr']
  expect(rows.map((row) => row.modelName)).toEqual([
    'gpt-6.2-sol',
    'deepseek-v4.1-flash',
  ])
  expect(rows[0]).toMatchObject({
    modelName: 'gpt-6.2-sol',
    officialInputUsd: 2,
    officialOutputUsd: 10,
    officialCacheUsd: 0.1,
    tierCount: 2,
    isTimePricing: false,
  })
  expect(rows[1]).toMatchObject({
    modelName: 'deepseek-v4.1-flash',
    officialCurrency: 'CNY',
    officialInputUsd: 2,
    officialOutputUsd: 8,
    officialCacheUsd: 0.04,
    tierCount: 2,
    isTimePricing: true,
  })

  const table = await screen.findByRole('table')
  expect(table).toHaveTextContent('≤ 272K')
  expect(table).toHaveTextContent('Peak tier short')
  expect(table).not.toHaveTextContent('gpt-image-2.6-sunburst')
  expect(table).not.toHaveTextContent('moss-tts-2.0-flash-preview')
})

test('keeps domestic models in CNY even with official_price or third-party aggregator vendor names', async () => {
  expect(
    getOfficialPriceCurrency({
      model_name: 'qwen4-max',
      vendor_name: 'OpenRouter',
    })
  ).toBe('CNY')
  expect(
    getOfficialPriceCurrency({
      model_name: 'glm-5.3',
      vendor_name: 'Z.AI',
    })
  ).toBe('CNY')

  const user = userEvent.setup()
  const domesticModels: PricingModel[] = [
    {
      id: 20,
      model_name: 'glm-5.3',
      vendor_name: '智谱 AI',
      quota_type: 0,
      model_ratio: 4,
      completion_ratio: 3.5,
      enable_groups: ['国模「特惠」'],
      billing_mode: 'tiered_expr',
      billing_expr: 'tier("standard", p * 8 + cr * 2 + c * 28)',
      official_price: {
        source_url: 'https://bigmodel.example/pricing',
        input_usd_per_million: 8,
        output_usd_per_million: 28,
      },
    },
    {
      id: 21,
      model_name: 'qwen4-max',
      vendor_name: 'OpenRouter',
      quota_type: 0,
      model_ratio: 5,
      completion_ratio: 3,
      enable_groups: ['国模「特惠」'],
      billing_mode: 'tiered_expr',
      billing_expr: 'tier("standard", p * 10 + c * 30)',
    },
  ]

  const { comparison } = await renderRoutesSection(
    domesticModels,
    { '国模「特惠」': { desc: '国内直连', ratio: 0.12 } },
    { '国模「特惠」': 0.12 }
  )
  expect(comparison.groups[0].officialCurrency).toBe('CNY')
  expect(comparison.rowsByGroup['国模「特惠」'][0]).toMatchObject({
    modelName: 'glm-5.3',
    officialCurrency: 'CNY',
    officialCacheUsd: null,
  })
  expect(comparison.rowsByGroup['国模「特惠」'][1]).toMatchObject({
    modelName: 'qwen4-max',
    officialCurrency: 'CNY',
  })

  const shell = await screen.findByRole('region', {
    name: 'Current catalog input price',
  })
  expect(shell).toHaveTextContent('国内官方人民币价直算')
  expect(screen.queryByLabelText('参考美元汇率')).not.toBeInTheDocument()
  expect(shell).toHaveTextContent('省 88%')
  expect(shell).not.toHaveTextContent('折')

  const table = screen.getByRole('table')
  expect(table).toHaveTextContent('¥0.96')
  expect(table).toHaveTextContent('¥3.36')
  expect(table).toHaveTextContent('官价 ¥8')
  expect(table).toHaveTextContent('官价 ¥28')
  expect(table).not.toHaveTextContent('$8')
  expect(table).not.toHaveTextContent('¥53.6')

  await user.click(screen.getByRole('button', { name: '官方价格' }))
  expect(table).toHaveTextContent('¥8')
  expect(table).toHaveTextContent('¥28')
  expect(table).toHaveTextContent('国内官价')
  expect(table).not.toHaveTextContent('$8')
  expect(table).not.toHaveTextContent('¥53.6')
})

test('handles mixed domestic and overseas group rows with independent currencies and savings labels', async () => {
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

  const { comparison } = await renderRoutesSection(
    mixedModels,
    { mix: { desc: '混合分组', ratio: 0.5 } },
    { mix: 0.5 }
  )
  expect(comparison.groups[0].officialCurrency).toBe('mixed')

  const shell = await screen.findByRole('region', {
    name: 'Current catalog input price',
  })
  expect(shell).toHaveTextContent('国产按 ¥ 直算')
  expect(shell).toHaveTextContent('至高省 92.5%')
  expect(shell).not.toHaveTextContent('折')

  const tableRows = within(screen.getByRole('table')).getAllByRole('row')
  const glmTr = tableRows.find((tr) => tr.textContent?.includes('glm-5.3'))
  const gptTr = tableRows.find((tr) => tr.textContent?.includes('gpt-6.2-sol'))
  expect(glmTr).toHaveTextContent('¥4')
  expect(glmTr).toHaveTextContent('省 50%')
  expect(glmTr).not.toHaveTextContent('$8')
  expect(gptTr).toHaveTextContent('¥1')
  expect(gptTr).toHaveTextContent('省 92.5%')
  expect(gptTr).toHaveTextContent('官价 $2')
})
