import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { ProfitChannelTable } from '../components/profit-channel-table'
import { ProfitUserDetailSheet } from '../components/profit-user-detail-sheet'
import { ProfitAnalytics } from '../index'
import type { ProfitChannelBreakdown, ProfitUserBreakdown } from '../types'

vi.mock('@visactor/react-vchart', () => ({
  VChart: () => <div role='img' aria-label='Trend chart' />,
}))

vi.mock('@visactor/vchart', () => ({
  ThemeManager: { setCurrentTheme: vi.fn() },
}))

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    children,
    search,
    ...props
  }: {
    to: string
    children: ReactNode
    search?: Record<string, string>
  }) => (
    <a href={`${to}?${new URLSearchParams(search)}`} {...props}>
      {children}
    </a>
  ),
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useAuthStore.getState().auth.reset()
})

function renderReport(pending: number, role: number = ROLE.SUPER_ADMIN) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  useAuthStore.getState().auth.setUser({ id: 1, username: 'operator', role })
  const usage = {
    pending_billed: pending,
    pending_requests: pending,
    billed_local: 100,
    billed_gross_profit: (100 - pending) * 0.4,
    billed_gross_margin: 40,
    cash_revenue: 80,
  }
  const cost = (100 - pending) * 0.6
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        currency: { symbol: '¥' },
        cost_settings: { exclude_admin_users: true },
        summary: {
          ...usage,
          total_requests: 100,
          payment_fee_cost: 2,
          net_cash_inflow: 78,
          upstream_variable_cost: cost,
          platform_fixed_cost: 3,
          channel_fixed_cost: 1,
          billed_net_profit: usage.billed_gross_profit - 4,
        },
        daily_trend: [
          { ...usage, date: '2026-12-15 08:00', upstream_cost: cost },
        ],
        channels: [
          {
            channel_id: 18,
            channel_name: 'Retail relay',
            billed_local: 100 - pending,
            variable_cost: cost,
            gross_profit: usage.billed_gross_profit,
            requests: 100 - pending,
            cost_source: 'upstream',
            group: 'standard,pro',
            pricing_mode: 'ratio',
            upstream_value: 0.08,
            platform_value: 0.18,
          },
          ...(pending
            ? [
                {
                  channel_id: 139,
                  channel_name: 'Video relay',
                  requests: pending,
                  pending_requests: pending,
                  pending_billed: pending,
                  billed_local: pending,
                  cost_source: 'pending',
                  pending_routes: [
                    { model_name: 'video-v2', use_group: 'vip' },
                  ],
                },
              ]
            : []),
        ],
      },
    },
  })
  render(
    <QueryClientProvider client={client}>
      <ProfitAnalytics />
    </QueryClientProvider>
  )
}

it('separates usage profit after fixed costs from payment proceeds and opens the channel editor', async () => {
  renderReport(0)
  const cards = within(
    await screen.findByRole('region', { name: 'Site total' })
  )
  for (const amount of [
    '¥100.00',
    '¥60.00',
    '+¥40.00',
    '40%',
    '¥4.00',
    '+¥36.00',
    '¥80.00',
    '¥2.00',
    '¥78.00',
  ]) {
    expect(cards.getAllByText(amount, { exact: false })[0]).toBeVisible()
  }
  expect(
    screen.getByRole('tab', { name: /By channel/, selected: true })
  ).toBeVisible()
  const channel = within(screen.getByRole('row', { name: /Retail relay/ }))
  expect(channel.getByText('Upstream price')).toBeVisible()
  expect(channel.queryByText('0.08 / 0.18')).not.toBeInTheDocument()
  expect(channel.getByRole('link', { name: 'Edit cost' })).toHaveAttribute(
    'href',
    '/channels?channel_id=18'
  )
})

it('keeps priced gross profit and trends visible alongside a direct link to the unpriced channel', async () => {
  const user = userEvent.setup()
  renderReport(25)
  const cards = within(
    await screen.findByRole('region', { name: 'Site total' })
  )
  expect(cards.getAllByText('¥100.00')[0]).toBeVisible()
  expect(cards.getByText('Gross profit on priced usage')).toBeVisible()
  expect(cards.getByText('+¥30.00')).toBeVisible()
  expect(cards.queryByText('+¥26.00')).not.toBeInTheDocument()
  const pending = within(
    screen.getByRole('region', { name: 'Missing purchase prices' })
  )
  expect(pending.getByText(/¥25.00 across 25 requests/)).toBeVisible()
  expect(pending.getByRole('link', { name: /Video relay/ })).toHaveAttribute(
    'href',
    '/channels?channel_id=139'
  )
  expect(await screen.findByRole('img', { name: 'Trend chart' })).toBeVisible()
  await user.click(
    screen.getByRole('button', { name: 'Review affected channels' })
  )
  expect(
    screen.getByRole('button', { name: /Price pending/, pressed: true })
  ).toBeVisible()
  expect(
    screen.queryByRole('row', { name: /Retail relay/ })
  ).not.toBeInTheDocument()
  expect(screen.getByRole('row', { name: /Video relay/ })).toBeVisible()
  expect(screen.getByText('video-v2 · vip')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Cash vs consumption' }))
  expect(
    screen.getByRole('button', { name: 'Cash vs consumption', pressed: true })
  ).toBeVisible()
  await user.click(screen.getByRole('tab', { name: /By user/ }))
  expect(
    screen.getByRole('tab', { name: /By user/, selected: true })
  ).toBeVisible()
})

it('keeps receipts and spending visible without inventing a profit or granting editing access', async () => {
  renderReport(100, ROLE.ADMIN)
  const cards = within(
    await screen.findByRole('region', { name: 'Site total' })
  )
  expect(cards.getAllByText('¥100.00')[0]).toBeVisible()
  expect(cards.getByText('¥80.00')).toBeVisible()
  expect(cards.queryByText('¥0.00')).not.toBeInTheDocument()
  expect(cards.queryByText(/40%/)).not.toBeInTheDocument()
  expect(
    screen.queryByRole('link', { name: /Video relay|Edit cost/ })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Operating costs & fees' })
  ).not.toBeInTheDocument()
  expect(await screen.findByRole('img', { name: 'Trend chart' })).toBeVisible()
})

const partialUsage = {
  billed_local: 25,
  requests: 12,
  pending_billed: 5,
  pending_requests: 2,
  gross_profit: 6,
}

const mixedUsage = {
  ...partialUsage,
  channel_id: 9,
  channel_name: 'Mixed relay',
  cost_source: 'mixed',
  pricing_mode: 'ratio',
  upstream_value: 0.08,
  platform_value: 0.18,
} as const

const timedUsage = {
  channel_id: 10,
  channel_name: 'Timed relay',
  billed_local: 4,
  requests: 3,
  cost_units: 3,
  cost_seconds: 12.345678,
  cost_source: 'override',
  pricing_mode: 'per_second',
  upstream_value: 0.125,
} as const

function expectPricedPortion(row: HTMLElement) {
  const result = within(row)
  expect(result.getByText('¥25.00')).toBeVisible()
  expect(result.getByText('¥5.00 unpriced')).toBeVisible()
  expect(result.getByText('¥14.00')).toBeVisible()
  expect(result.getByText('+¥6.00')).toBeVisible()
  expect(result.getByText('30%')).toBeVisible()
  expect(result.getByText('Priced usage only')).toBeVisible()
}

it('shows the priced portion of a mixed channel and the actual duration of a timed channel', () => {
  render(
    <ProfitChannelTable
      channels={
        [
          { ...mixedUsage, variable_cost: 14, net_profit: 5 },
          { ...timedUsage, variable_cost: 1.54321 },
        ] as ProfitChannelBreakdown[]
      }
      isRoot
      pendingOnly={false}
      symbol='¥'
    />
  )
  const mixed = screen.getByRole('row', { name: /Mixed relay/ })
  expectPricedPortion(mixed)
  expect(mixed).toHaveTextContent('Mixed pricing')
  expect(mixed).not.toHaveTextContent('0.08 / 0.18')
  expect(mixed).not.toHaveTextContent('+¥5.00')
  expect(
    within(mixed).getByRole('link', { name: 'Supply purchase price' })
  ).toHaveAttribute('href', '/channels?channel_id=9')
  expect(screen.getByRole('row', { name: /Timed relay/ })).toHaveTextContent(
    'Per second · 12.345678 × ¥0.125'
  )
})

it('retains priced user metrics on partially priced routes and never treats requests as seconds', () => {
  render(
    <ProfitUserDetailSheet
      period='Today'
      user={
        {
          user_id: 12,
          username: 'viewer',
          top_channels: [
            { ...mixedUsage, estimated_cost: 14 },
            { ...timedUsage, estimated_cost: 1.54321 },
            {
              ...timedUsage,
              channel_id: 11,
              channel_name: 'Missing duration',
              cost_seconds: undefined,
              pending_requests: 3,
              pending_billed: 4,
              estimated_cost: 0,
            },
          ],
          top_models: [
            { ...partialUsage, model_name: 'model-X', estimated_cost: 14 },
          ],
        } as ProfitUserBreakdown
      }
      onOpenChange={vi.fn()}
      symbol='¥'
      channels={[]}
      orders={[]}
      canEditCost
    />
  )
  const mixed = screen.getByRole('row', { name: /Mixed relay/ })
  expectPricedPortion(mixed)
  expect(mixed).toHaveTextContent('Mixed pricing')
  expect(mixed).not.toHaveTextContent('0.08 / 0.18')
  expectPricedPortion(screen.getByRole('row', { name: /model-X/ }))
  expect(screen.getByRole('row', { name: /Timed relay/ })).toHaveTextContent(
    'Per second · 12.345678 × ¥0.125'
  )
  const missing = screen.getByRole('row', { name: /Missing duration/ })
  expect(missing).toHaveTextContent('Price pending')
  expect(missing).not.toHaveTextContent('3 × ¥0.125')
  expect(missing).not.toHaveTextContent('¥0.00')
})
