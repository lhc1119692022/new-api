import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import zh from '@/i18n/locales/zh.json'
import { api } from '@/lib/api'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { ModelDetailsContent } from '../components/model-details'
import { ModelPriceCell } from '../components/model-price-cell'
import { ZmModelCardGrid } from '../components/zm-model-card-grid'
import { ZmModelTable } from '../components/zm-model-table'
import {
  calculateTokenPrice,
  formatFixedPrice,
  formatRequestPrice,
} from '../lib/price'
import type { PricingModel } from '../types'

const navigate = vi.hoisted(() => vi.fn())
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  useNavigate: () => navigate,
}))
vi.mock('../components/model-details-performance', () => ({
  ModelDetailsPerformance: () => null,
}))
vi.mock('@/components/layout', () => ({
  PublicLayout: ({ children }: React.PropsWithChildren) => children,
}))

const model: PricingModel = {
  id: 1,
  model_name: 'provider/catalog-example',
  quota_type: 0,
  model_ratio: 1,
  completion_ratio: 3,
  enable_groups: ['default'],
  group_ratio: { default: 1 },
}
let client: QueryClient

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: [] } })
  useSystemConfigStore.getState().setConfig({
    currency: { ...DEFAULT_CURRENCY_CONFIG, quotaDisplayType: 'USD' },
  })
})
afterEach(() => {
  client.clear()
  vi.useRealTimers()
  useSystemConfigStore
    .getState()
    .setConfig({ currency: DEFAULT_CURRENCY_CONFIG })
})

function pricingView(entry: PricingModel) {
  return (
    <QueryClientProvider client={client}>
      <ZmModelCardGrid models={[entry]} onModelClick={vi.fn()} tokenUnit='M' />
      <ModelDetailsContent
        model={entry}
        groupRatio={entry.group_ratio ?? { default: 1 }}
        usableGroup={{ default: { desc: 'Default', ratio: 1 } }}
        endpointMap={{}}
        autoGroups={[]}
        priceRate={1}
        usdExchangeRate={1}
        tokenUnit='M'
      />
    </QueryClientProvider>
  )
}

test('only active token rates contribute to a base quote, including explicit zero', () => {
  expect(calculateTokenPrice({ ...model, model_ratio: 0 }, 'input', 1)).toBe(0)
  expect(calculateTokenPrice({ ...model, quota_type: 1 }, 'input', 1)).toBeNaN()
  expect(
    calculateTokenPrice({ ...model, price_unconfigured: true }, 'input', 1)
  ).toBeNaN()
})

test('an unset request price remains unavailable while an explicitly configured zero is free in both formatters', () => {
  const missing = { ...model, quota_type: 1 }
  const free = { ...missing, model_price: 0 }
  expect(formatRequestPrice(missing)).toBe('-')
  expect(
    formatFixedPrice(missing, 'default', false, 1, 1, { default: 1 })
  ).toBe('-')
  expect(formatRequestPrice(free)).toBe('$0')
  expect(formatFixedPrice(free, 'default', false, 1, 1, { default: 1 })).toBe(
    '$0'
  )
})

test('an explicit zero group ratio remains free in both the overview and tier details', () => {
  render(
    pricingView({
      ...model,
      billing_mode: 'tiered_expr',
      billing_expr: 'tier("base", fixed(2)) * image_count',
      group_ratio: { default: 0 },
    })
  )
  const details = screen.getByRole('tabpanel')
  expect(details).toHaveTextContent('0x')
  expect(details).toHaveTextContent('¥0')
  expect(details).not.toHaveTextContent('¥2')
})

test('the details retain a valid group override when a plugin has no default price', () => {
  render(
    pricingView({
      ...model,
      billing_plugin_variants: [
        {
          plugin_key: 'only',
          plugin_name: 'Only',
          billing_expr: '',
          enable_groups: ['default'],
          billing_usage_schema: { seconds: { type: 'number', unit: 'second' } },
        },
      ],
      group_billing_exprs: {
        default: 'tier("video", fixed(0.3)) * video_seconds',
      },
    })
  )
  expect(screen.getByRole('article')).toHaveTextContent('¥0.3/s')
  expect(screen.getByRole('tabpanel')).toHaveTextContent('¥0.3')
})

test('an explicit provider price overrides the group in both the catalog and provider details', () => {
  const provider = {
    plugin_key: 'video',
    plugin_name: 'Video',
    enable_groups: ['default'],
    billing_expr: 'tier("seconds", u("seconds") * 0.4)',
    billing_expr_overridden: true,
    billing_usage_schema: {
      seconds: { type: 'number' as const, unit: 'second' as const },
    },
  }
  render(
    pricingView({
      ...model,
      billing_plugin_variants: [provider],
      group_billing_exprs: { default: 'tier("discount", u("seconds") * 0.1)' },
    })
  )
  expect(screen.getByRole('article')).toHaveTextContent('¥0.4/s')
  expect(screen.getByRole('tabpanel')).toHaveTextContent('¥0.4')
  expect(screen.getByRole('tabpanel')).not.toHaveTextContent('¥0.1')
})

test.each(['tiered_expr', 'ratio'] as const)(
  'an unpriced plugin with an empty schema cannot display the ordinary token rate (%s)',
  (mode) => {
    const overridden = mode === 'tiered_expr'
    render(
      pricingView({
        ...model,
        billing_plugin_variants: [
          {
            plugin_key: 'image',
            plugin_name: 'Image',
            enable_groups: ['default'],
            billing_mode: mode,
            billing_expr_overridden: overridden,
            billing_expr: '',
            billing_usage_schema: {},
          },
        ],
        group_billing_exprs: overridden
          ? { default: 'tier("discount", fixed(0.1))' }
          : undefined,
      })
    )
    expect(screen.getByRole('article')).not.toHaveTextContent('¥')
    expect(screen.getByRole('tabpanel')).not.toHaveTextContent('¥')
  }
)

test('a missing multiplier never appears as 1x or NaN in the group details', () => {
  render(pricingView({ ...model, group_ratio: {} }))
  const details = screen.getByRole('tabpanel')
  expect(details).not.toHaveTextContent(/NaN|¥2/)
  expect(screen.getByRole('article')).not.toHaveTextContent('¥')
})

test.each([{ enabled: [] }, { enabled: ['all'] }, { enabled: ['auto'] }])(
  'does not price an empty route set at 1x ($enabled)',
  ({ enabled }) => {
    const entry = { ...model, enable_groups: enabled, group_ratio: {} }
    render(
      <QueryClientProvider client={client}>
        <ZmModelCardGrid
          models={[entry]}
          onModelClick={vi.fn()}
          tokenUnit='M'
        />
        <ZmModelTable models={[entry]} onModelClick={vi.fn()} tokenUnit='M' />
      </QueryClientProvider>
    )
    expect(screen.getByRole('article')).not.toHaveTextContent('¥')
    expect(screen.getByRole('table')).not.toHaveTextContent('¥')
  }
)

test('admin previews show configured base rates without inventing a public group quote', () => {
  const entry = {
    ...model,
    model_ratio: 0.625,
    completion_ratio: 8,
    enable_groups: [],
  }
  render(
    <QueryClientProvider client={client}>
      <div data-testid='base'>
        <ModelPriceCell model={entry} basePrice />
      </div>
      <div data-testid='public'>
        <ModelPriceCell model={entry} />
      </div>
      <div data-testid='free'>
        <ModelPriceCell
          model={{ ...entry, quota_type: 1, model_price: 0 }}
          basePrice
        />
      </div>
      <div data-testid='unset'>
        <ModelPriceCell model={{ ...entry, quota_type: 1 }} basePrice />
      </div>
    </QueryClientProvider>
  )
  const base = within(screen.getByTestId('base'))
  expect(base.getByText('1.25')).toBeVisible()
  expect(base.getByText('10')).toBeVisible()
  expect(screen.getByTestId('public')).not.toHaveTextContent(/1\.25|10/)
  expect(within(screen.getByTestId('free')).getByText('0')).toBeVisible()
  expect(screen.getByTestId('unset')).toHaveTextContent('Unset price')
})

test('an unavailable direct group does not borrow a fixed rate from a different group', () => {
  const entry = {
    ...model,
    group_billing_exprs: { default: 'tier("image", fixed(0.3)) * image_count' },
  }
  render(
    <QueryClientProvider client={client}>
      <ZmModelCardGrid
        models={[entry]}
        onModelClick={vi.fn()}
        tokenUnit='M'
        selectedGroup='missing'
      />
      <ZmModelTable
        models={[entry]}
        onModelClick={vi.fn()}
        tokenUnit='M'
        selectedGroup='missing'
      />
    </QueryClientProvider>
  )
  expect(screen.getByRole('article')).not.toHaveTextContent('¥')
  expect(screen.getByRole('table')).not.toHaveTextContent('¥')
})

test.each<{ name: string; overrides: Partial<PricingModel>; expected: string }>(
  [
    {
      name: 'unexpandable expression',
      overrides: {
        billing_mode: 'tiered_expr',
        billing_expr: 'tier("raw", max(p, c) * 8)',
      },
      expected: 'Special billing expression',
    },
    {
      name: 'image-only token rates',
      overrides: {
        billing_mode: 'tiered_expr',
        billing_expr: 'tier("media", img * 8 + img_o * 30)',
      },
      expected: 'Image Out',
    },
    {
      name: 'unconfigured per-request placeholder',
      overrides: { quota_type: 1, model_price: 9, price_unconfigured: true },
      expected: '-',
    },
    {
      name: 'override on the only priced group',
      overrides: {
        enable_groups: ['other', 'default'],
        group_ratio: { other: 0.1, default: 2 },
        price_unconfigured: true,
        group_billing_exprs: {
          default: 'tier("image", fixed(0.3)) * image_count',
        },
      },
      expected: '¥0.6',
    },
    {
      name: 'fixed video expression on a task schema',
      overrides: {
        billing_mode: 'tiered_expr',
        billing_expr: 'tier("video", fixed(0.045)) * video_seconds',
        billing_usage_schema: { seconds: { type: 'number', unit: 'second' } },
      },
      expected: '¥0.045/s',
    },
    {
      name: 'group-specific plugin price',
      overrides: {
        billing_plugin_variants: ['default', 'other'].map((group) => ({
          plugin_key: group,
          plugin_name: group,
          enable_groups: [group],
          billing_usage_schema: {
            seconds: { type: 'number' as const, unit: 'second' as const },
          },
          billing_expr:
            group === 'default'
              ? 'tier("base", u("seconds") * 0.4)'
              : 'tier("base", u("seconds") * 0.01)',
        })),
      },
      expected: '¥0.4',
    },
    {
      name: 'configured zero base vs a cheaper multiplier with a paid override',
      overrides: {
        quota_type: 1,
        model_price: 0,
        enable_groups: ['other', 'default'],
        group_ratio: { other: 0.1, default: 2 },
        group_billing_exprs: { other: 'tier("call", fixed(3))' },
      },
      expected: '¥0/call+',
    },
  ]
)(
  'does not substitute a stale base or unrelated group for $name on cards or in the table',
  ({ overrides, expected }) => {
    const entry = { ...model, ...overrides }
    render(
      <QueryClientProvider client={client}>
        <ZmModelCardGrid
          models={[entry]}
          onModelClick={vi.fn()}
          tokenUnit='M'
        />
        <ZmModelTable models={[entry]} onModelClick={vi.fn()} tokenUnit='M' />
      </QueryClientProvider>
    )
    for (const listing of [
      screen.getByRole('article'),
      screen.getByRole('table'),
    ]) {
      expect(listing).toHaveTextContent(expected)
      expect(listing).not.toHaveTextContent(/¥(?:2|6|9)(?![\d.])/)
    }
  }
)

test('the lowest priced group is reevaluated when another group enters a promo period', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-09-07T08:59:59Z'))
  const entry = {
    ...model,
    quota_type: 1,
    model_price: 1,
    enable_groups: ['default', 'promo'],
    group_ratio: { default: 1, promo: 1 },
    group_billing_exprs: {
      promo:
        'hour("UTC") >= 9 ? tier("promo", fixed(0.1)) : tier("full", fixed(3))',
    },
  }
  render(
    <QueryClientProvider client={client}>
      <ZmModelCardGrid models={[entry]} onModelClick={vi.fn()} tokenUnit='M' />
      <ZmModelTable models={[entry]} onModelClick={vi.fn()} tokenUnit='M' />
    </QueryClientProvider>
  )
  const both = [screen.getByRole('article'), screen.getByRole('table')]
  for (const listing of both) expect(listing).toHaveTextContent('¥1/call')
  act(() => {
    vi.advanceTimersByTime(1100)
  })
  for (const listing of both) expect(listing).toHaveTextContent('¥0.1/call')
})

test('catalog card and overview reprice the active billing period at the minute boundary', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-09-07T08:59:59Z'))
  const entry = {
    ...model,
    billing_mode: 'tiered_expr',
    billing_expr:
      'hour("UTC") < 9 ? tier("off", fixed(1.5)) : tier("on", fixed(3))',
  }
  render(pricingView(entry))
  const card = screen.getByRole('article')
  const detail = screen.getByRole('tabpanel')
  expect(within(card).getByText('¥1.5')).toBeVisible()
  expect(within(detail).getAllByText('¥1.5').length).toBeGreaterThan(0)
  act(() => vi.advanceTimersByTime(1000))
  expect(within(card).getByText('¥3')).toBeVisible()
  expect(within(detail).getAllByText('¥3').length).toBeGreaterThan(0)
})

test('a display currency change keeps RMB actual pricing consistent across catalog card and model overview', () => {
  render(pricingView({ ...model, quota_type: 1, model_price: 2 }))
  const card = screen.getByRole('article')
  expect(within(card).getByText('¥2')).toBeVisible()
  expect(
    within(screen.getByRole('tabpanel')).getAllByText('¥2').length
  ).toBeGreaterThan(0)
  act(() =>
    useSystemConfigStore.getState().setConfig({
      currency: {
        ...DEFAULT_CURRENCY_CONFIG,
        quotaDisplayType: 'CNY',
        usdExchangeRate: 7,
      },
    })
  )
  expect(within(card).getByText('¥2')).toBeVisible()
  expect(
    within(screen.getByRole('tabpanel')).getAllByText('¥2').length
  ).toBeGreaterThan(0)
})

test('keyboard focus reaches copy and details separately without opening the card on copy', async () => {
  const user = userEvent.setup()
  const onModelClick = vi.fn()
  render(
    <QueryClientProvider client={client}>
      <ZmModelCardGrid models={[model]} onModelClick={onModelClick} />
    </QueryClientProvider>
  )

  const card = within(screen.getByRole('article'))
  await user.tab()
  expect(
    card.getByRole('button', { name: `复制 ${model.model_name}` })
  ).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(await navigator.clipboard.readText()).toBe(model.model_name)
  expect(onModelClick).not.toHaveBeenCalled()

  await user.tab()
  expect(card.getByRole('button', { name: '详情' })).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(onModelClick).toHaveBeenCalledExactlyOnceWith(model.model_name)
})

test.each([
  ['text', 'chat'],
  ['image', 'image'],
  ['video', 'video'],
  ['audio', 'audio'],
] as const)(
  'the create action passes the original model and its declared %s modality',
  async (output, mode) => {
    render(
      pricingView({
        ...model,
        output_modalities: [output],
        supported_endpoint_types:
          output === 'audio' ? ['audio-speech'] : undefined,
      })
    )
    await userEvent.setup().click(
      within(screen.getByRole('article')).getByRole('button', {
        name: /创建|Create/,
      })
    )
    expect(navigate).toHaveBeenCalledWith({
      to: '/playground',
      search: { mode, model: model.model_name },
    })
  }
)

test.each([
  undefined,
  '@mr:tasks:v1=tts',
  '@mr:tasks:v1=tts,@mr:catalog:v1=audio',
])(
  'an audio output with tags %s but no speech endpoint cannot open speech synthesis',
  (tags) => {
    render(pricingView({ ...model, tags, output_modalities: ['audio'] }))
    const card = within(screen.getByRole('article'))
    expect(card.queryByRole('button', { name: /创建|Create/ })).toBeNull()
    expect(card.getByRole('button', { name: '详情' })).toBeVisible()
  }
)

test('the catalog card renders 创建 instead of 新建 in Simplified Chinese', async () => {
  const zhI18n = createInstance()
  await zhI18n.init({
    lng: 'zh',
    fallbackLng: 'zh',
    resources: { zh },
  })

  render(
    <I18nextProvider i18n={zhI18n}>
      <QueryClientProvider client={client}>
        <ZmModelCardGrid
          models={[{ ...model, output_modalities: ['text'] }]}
          onModelClick={vi.fn()}
          tokenUnit='M'
        />
      </QueryClientProvider>
    </I18nextProvider>
  )

  const card = screen.getByRole('article')
  expect(within(card).getByRole('button', { name: '创建' })).toBeVisible()
  expect(within(card).queryByRole('button', { name: '新建' })).toBeNull()
  expect(within(card).getByText('输入').parentElement).toHaveTextContent(
    '输入¥2'
  )
  expect(within(card).getByText('输出').parentElement).toHaveTextContent(
    '输出¥6'
  )
})

test('displays the lowest group starting price for token and tiered models, and prefers the lowest per-request price for mixed billing', () => {
  const tokenEntry: PricingModel = {
    ...model,
    id: 11,
    model_name: 'gpt-5.3-codex-spark',
    icon: 'Spark',
    quota_type: 0,
    model_ratio: 37.5,
    completion_ratio: 6,
    enable_groups: ['GPT Fast', 'GPT Pro'],
    group_ratio: { 'GPT Fast': 0.5, 'GPT Pro': 0.25 },
  }
  const tieredTokenEntry: PricingModel = {
    ...model,
    id: 12,
    model_name: 'tiered-token-model',
    icon: 'OpenAI',
    quota_type: 0,
    billing_mode: 'tiered_expr',
    billing_expr:
      'len < 128000 ? tier("std", p * 4 + c * 16) : tier("long", p * 8 + c * 32)',
    enable_groups: ['GPT Fast', 'GPT Pro'],
    group_ratio: { 'GPT Fast': 0.5, 'GPT Pro': 0.25 },
  }
  const mixedEntry: PricingModel = {
    ...model,
    id: 13,
    model_name: 'mixed-billing-model',
    icon: 'Claude',
    quota_type: 0,
    billing_mode: 'tiered_expr',
    billing_expr:
      'len < 500 ? tier("small", fixed(0.04)) : len < 1000 ? tier("promo", fixed(0.02)) : tier("tokens", p * 2 + c * 8)',
    enable_groups: ['GPT Fast', 'GPT Pro'],
    group_ratio: { 'GPT Fast': 0.5, 'GPT Pro': 0.25 },
  }
  const requestEntry: PricingModel = {
    ...model,
    id: 14,
    model_name: 'per-call-model',
    icon: 'Gemini',
    quota_type: 1,
    model_ratio: 0,
    completion_ratio: 1,
    model_price: 0.04,
    enable_groups: ['GPT Fast', 'GPT Pro'],
    group_ratio: { 'GPT Fast': 0.5, 'GPT Pro': 0.25 },
  }

  const { rerender } = render(
    <QueryClientProvider client={client}>
      <ZmModelCardGrid
        models={[tokenEntry, tieredTokenEntry, mixedEntry, requestEntry]}
        onModelClick={vi.fn()}
        tokenUnit='M'
        priceRate={1}
      />
    </QueryClientProvider>
  )

  const cards = screen.getAllByRole('article')
  expect(cards).toHaveLength(4)

  // Your price (default): RMB symbol with starting suffix and lowest group ratio
  expect(within(cards[0]).getByText('Input').parentElement).toHaveTextContent(
    'Input¥18.75'
  )
  expect(within(cards[0]).getByText('Output').parentElement).toHaveTextContent(
    'Output¥112.5'
  )
  expect(within(cards[0]).getByText('/1M+')).toBeVisible()

  expect(within(cards[1]).getByText('Input').parentElement).toHaveTextContent(
    'Input¥1'
  )
  expect(within(cards[1]).getByText('Output').parentElement).toHaveTextContent(
    'Output¥4'
  )
  expect(within(cards[1]).getByText('/1M+')).toBeVisible()

  expect(within(cards[2]).getByText('¥0.005')).toBeVisible()
  expect(within(cards[2]).getByText('/call+')).toBeVisible()
  expect(within(cards[2]).getByText('Per-call / Token')).toBeVisible()
  expect(within(cards[2]).queryByText('Input')).toBeNull()

  expect(within(cards[3]).getByText('¥0.01')).toBeVisible()
  expect(within(cards[3]).getByText('/call+')).toBeVisible()
  expect(within(cards[3]).queryByText('Input')).toBeNull()

  // Your price scales by the site recharge rate (status.price)
  rerender(
    <QueryClientProvider client={client}>
      <ZmModelCardGrid
        models={[tokenEntry, mixedEntry]}
        onModelClick={vi.fn()}
        tokenUnit='M'
        priceRate={2}
      />
    </QueryClientProvider>
  )
  const scaledCards = screen.getAllByRole('article')
  expect(
    within(scaledCards[0]).getByText('Input').parentElement
  ).toHaveTextContent('Input¥37.5')
  expect(
    within(scaledCards[0]).getByText('Output').parentElement
  ).toHaveTextContent('Output¥225')
  expect(within(scaledCards[1]).getByText('¥0.01')).toBeVisible()

  // When a specific group filter is active, prices switch to that group's multiplier
  rerender(
    <QueryClientProvider client={client}>
      <ZmModelCardGrid
        models={[tokenEntry, tieredTokenEntry, mixedEntry]}
        onModelClick={vi.fn()}
        tokenUnit='M'
        priceRate={1}
        selectedGroup='GPT Fast'
      />
    </QueryClientProvider>
  )
  const filteredCards = screen.getAllByRole('article')
  expect(
    within(filteredCards[0]).getByText('Input').parentElement
  ).toHaveTextContent('Input¥37.5')
  expect(
    within(filteredCards[0]).getByText('Output').parentElement
  ).toHaveTextContent('Output¥225')
  expect(within(filteredCards[0]).getByText('/1M')).toBeVisible()
  expect(within(filteredCards[0]).queryByText('/1M+')).toBeNull()
  expect(
    within(filteredCards[1]).getByText('Input').parentElement
  ).toHaveTextContent('Input¥2')
  expect(
    within(filteredCards[1]).getByText('Output').parentElement
  ).toHaveTextContent('Output¥8')
  expect(within(filteredCards[1]).getByText('/1M+')).toBeVisible()
  expect(within(filteredCards[2]).getByText('¥0.01')).toBeVisible()

  // Official price mode: shows backend 1x USD prices without starting suffix
  rerender(
    <QueryClientProvider client={client}>
      <ZmModelCardGrid
        models={[tokenEntry, tieredTokenEntry, mixedEntry, requestEntry]}
        onModelClick={vi.fn()}
        tokenUnit='M'
        priceRate={7.3}
        priceMode='official'
      />
    </QueryClientProvider>
  )
  const officialCards = screen.getAllByRole('article')
  expect(
    within(officialCards[0]).getByText('Input').parentElement
  ).toHaveTextContent('Input$75')
  expect(
    within(officialCards[0]).getByText('Output').parentElement
  ).toHaveTextContent('Output$450')
  expect(within(officialCards[0]).getByText('/1M')).toBeVisible()
  expect(within(officialCards[0]).queryByText('/1M+')).toBeNull()

  expect(
    within(officialCards[1]).getByText('Input').parentElement
  ).toHaveTextContent('Input$4')
  expect(
    within(officialCards[1]).getByText('Output').parentElement
  ).toHaveTextContent('Output$16')
  expect(within(officialCards[1]).getByText('/1M')).toBeVisible()

  expect(within(officialCards[2]).getByText('$0.02')).toBeVisible()
  expect(within(officialCards[2]).getByText('/call')).toBeVisible()
  expect(within(officialCards[2]).queryByText('/call+')).toBeNull()

  expect(within(officialCards[3]).getByText('$0.04')).toBeVisible()
  expect(within(officialCards[3]).getByText('/call')).toBeVisible()
})

test.each([
  ['u("calls") * 3', 'Per-video billing', '$3', '/video'],
  ['v1:u("seconds") * 0.4', 'Per-second billing', '$0.4', '/s'],
])(
  'shows the selected video group’s untiered price and unit for %s',
  (expr, label, price, unit) => {
    const video: PricingModel = {
      ...model,
      tags: '@mr:catalog:v1=video',
      billing_mode: 'tiered_expr',
      billing_expr: 'tier("base", u("seconds") * 0.9)',
      billing_usage_schema: {
        calls: { type: 'number', unit: 'count', unitLabel: { en: 'video' } },
        seconds: { type: 'number', unit: 'second' },
      },
      group_billing_exprs: { default: expr },
    }
    render(
      <QueryClientProvider client={client}>
        <ZmModelCardGrid
          models={[video]}
          onModelClick={vi.fn()}
          selectedGroup='default'
          tokenUnit='M'
          priceMode='official'
        />
      </QueryClientProvider>
    )
    const card = within(screen.getByRole('article'))
    expect(card.getByText(price)).toBeVisible()
    expect(card.getByText(unit)).toBeVisible()
    expect(card.getByText(label)).toBeVisible()
  }
)

test('video cards distinguish the output price from input footage charges', () => {
  const perVideo: PricingModel = {
    ...model,
    tags: '@mr:catalog:v1=video',
    billing_mode: 'tiered_expr',
    billing_expr:
      'tier("base", u("calls") * 2 + u("input_video_seconds") * 0.05)',
    billing_usage_schema: {
      calls: { type: 'number', unit: 'count', unitLabel: { en: 'video' } },
      input_video_seconds: { type: 'number', unit: 'second' },
    },
  }
  const perSecond: PricingModel = {
    ...perVideo,
    id: 2,
    model_name: 'second-video',
    billing_expr:
      'tier("base", u("seconds") * 0.4 + u("input_video_seconds") * 0.05)',
    billing_usage_schema: {
      seconds: { type: 'number', unit: 'second' },
      input_video_seconds: { type: 'number', unit: 'second' },
    },
  }
  render(
    <QueryClientProvider client={client}>
      <ZmModelCardGrid
        models={[perVideo, perSecond]}
        onModelClick={vi.fn()}
        tokenUnit='M'
        priceMode='official'
      />
    </QueryClientProvider>
  )
  const cards = screen.getAllByRole('article')
  expect(within(cards[0]).getByText('Per-video billing')).toBeVisible()
  expect(within(cards[0]).getByText('$2')).toBeVisible()
  expect(within(cards[0]).getByText('/video')).toBeVisible()
  expect(within(cards[1]).getByText('Per-second billing')).toBeVisible()
  expect(within(cards[1]).getByText('$0.4')).toBeVisible()
})

test('official price mode shows CNY symbol and caption for domestic models and USD for overseas models', () => {
  const zhipuEntry: PricingModel = {
    ...model,
    id: 21,
    model_name: 'glm-5.3',
    vendor_name: '智谱',
    quota_type: 0,
    billing_mode: 'tiered_expr',
    billing_expr: 'tier("standard", p * 8 + c * 28)',
    enable_groups: ['default'],
    group_ratio: { default: 0.12 },
  }
  const alibabaEntry: PricingModel = {
    ...model,
    id: 22,
    model_name: 'qwen3.8-max',
    vendor_name: 'Alibaba',
    quota_type: 0,
    model_ratio: 1,
    completion_ratio: 3,
    enable_groups: ['default'],
    group_ratio: { default: 0.5 },
  }
  const seedanceEntry: PricingModel = {
    ...model,
    id: 23,
    model_name: 'doubao-seedance-2-5',
    vendor_name: '字节跳动',
    quota_type: 0,
    billing_mode: 'tiered_expr',
    billing_expr: 'tier("base", u("seconds") * 0.8)',
    billing_usage_schema: {
      seconds: { type: 'number', unit: 'second' },
    },
    enable_groups: ['default'],
    group_ratio: { default: 0.5 },
  }
  const overseasEntry: PricingModel = {
    ...model,
    id: 24,
    model_name: 'gpt-6.2-sol',
    vendor_name: 'OpenAI',
    quota_type: 0,
    billing_mode: 'tiered_expr',
    billing_expr: 'tier("standard", p * 2 + c * 10)',
    enable_groups: ['default'],
    group_ratio: { default: 0.07 },
  }

  render(
    <QueryClientProvider client={client}>
      <ZmModelCardGrid
        models={[zhipuEntry, alibabaEntry, seedanceEntry, overseasEntry]}
        onModelClick={vi.fn()}
        tokenUnit='M'
        priceRate={1}
        priceMode='official'
      />
      <div data-testid='domestic-cell'>
        <ModelPriceCell
          model={zhipuEntry}
          options={{ tokenUnit: 'M', priceRate: 1, priceMode: 'official' }}
        />
      </div>
      <div data-testid='overseas-cell'>
        <ModelPriceCell
          model={overseasEntry}
          options={{ tokenUnit: 'M', priceRate: 1, priceMode: 'official' }}
        />
      </div>
    </QueryClientProvider>
  )

  const cards = screen.getAllByRole('article')
  expect(cards).toHaveLength(4)

  expect(within(cards[0]).getByText('Input').parentElement).toHaveTextContent(
    'Input¥8'
  )
  expect(within(cards[0]).getByText('Output').parentElement).toHaveTextContent(
    'Output¥28'
  )
  expect(within(cards[1]).getByText('Input').parentElement).toHaveTextContent(
    'Input¥2'
  )
  expect(within(cards[1]).getByText('Output').parentElement).toHaveTextContent(
    'Output¥6'
  )
  expect(within(cards[2]).getByText('¥0.8')).toBeVisible()
  expect(within(cards[3]).getByText('Input').parentElement).toHaveTextContent(
    'Input$2'
  )
  expect(within(cards[3]).getByText('Output').parentElement).toHaveTextContent(
    'Output$10'
  )

  expect(screen.getByTestId('domestic-cell')).toHaveTextContent('CNY')
  expect(screen.getByTestId('overseas-cell')).toHaveTextContent('USD')
})
