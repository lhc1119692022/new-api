import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MediaTraffic } from '@/features/media-traffic'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { ProfitCostSettingsDialog } from '../components/profit-cost-settings-dialog'
import { ProfitHeroCards } from '../components/profit-hero-cards'
import { ProfitAnalytics } from '../index'
import {
  computeQuickCostMetrics,
  formatEditableDecimal,
  formatSignedDecimal,
} from '../lib/cost-calc'
import type { ProfitChannelBreakdown, ProfitUserBreakdown } from '../types'

vi.mock('@visactor/react-vchart', () => ({
  VChart: () => <div data-testid='mock-vchart' />,
}))

vi.mock('@visactor/vchart', () => ({
  ThemeManager: {
    setCurrentTheme: vi.fn(),
  },
}))

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    children,
    to,
    ...rest
  }: {
    children?: ReactNode
    to?: string
    [key: string]: unknown
  }) => (
    <a href={to ?? '#'} {...rest}>
      {children}
    </a>
  ),
}))

function renderWithQuery(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

beforeEach(() => {
  useAuthStore.getState().auth.setUser({
    id: 1,
    username: 'root',
    role: ROLE.SUPER_ADMIN,
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useAuthStore.getState().auth.reset()
})

describe('ProfitAnalytics page', () => {
  it('keeps the full spend and identifies priced usage when one purchase price is missing', () => {
    render(
      <ProfitHeroCards
        symbol='¥'
        user={
          {
            billed_local: 10,
            requests: 9,
            pending_billed: 5,
            pending_requests: 3,
            estimated_cost: 4,
            gross_profit: 1,
            margin_rate: 20,
          } as ProfitUserBreakdown
        }
      />
    )
    expect(screen.getByText('¥10.00', { selector: 'dd' })).toBeVisible()
    expect(
      screen.getAllByText('Price pending', { selector: 'dd' })
    ).toHaveLength(3)
    expect(
      screen.getByText(/Priced spending ¥5.00.*cost ¥4.00.*profit .*1.00/)
    ).toBeVisible()
  })

  it('shows missing spreads and saves a model and group exchange rate exception', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(
      <ProfitCostSettingsDialog
        open
        onOpenChange={vi.fn()}
        symbol='¥'
        isSaving={false}
        onSave={onSave}
        channels={[
          {
            channel_id: 9,
            channel_name: 'Image relay',
            group: 'retail,pro',
            pending_routes: [{ model_name: 'demo-gen', use_group: 'retail' }],
          } as ProfitChannelBreakdown,
        ]}
        settings={{
          exclude_admin_users: true,
          default_cost_ratio: 0.5,
          payment_fee_rate: 0,
          payment_fee_rates: {},
          extra_fixed_costs: [],
          channel_costs: {},
        }}
      />
    )
    await user.click(
      await screen.findByRole('button', { name: /demo-gen.*retail/ })
    )
    await user.selectOptions(
      screen.getByLabelText('Exception pricing'),
      'exchange_rate'
    )
    await user.type(screen.getByLabelText('Upstream exchange rate'), '3.2')
    await user.type(screen.getByLabelText('Selling exchange rate'), '4')
    await user.click(screen.getByRole('button', { name: 'Save settings' }))
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        route_costs: [
          expect.objectContaining({
            channel_id: 9,
            model_name: 'demo-gen',
            use_group: 'retail',
            pricing_mode: 'exchange_rate',
            upstream_value: 3.2,
            platform_value: 4,
          }),
        ],
      })
    )
  })

  it('applies a purchase price to a filtered group while retaining exceptions and hidden channels', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    const channels = ['Video', 'Audio', 'Chat', 'Other'].map((name, i) => ({
      channel_id: i + 1,
      channel_name: name,
      group: i === 3 ? 'alt' : 'pro, batch',
      suggested_group_ratio: 0.2,
      requests: 4,
      billed_local: 2,
    })) as ProfitChannelBreakdown[]
    render(
      <ProfitCostSettingsDialog
        open
        onOpenChange={vi.fn()}
        symbol='¥'
        isSaving={false}
        onSave={onSave}
        channels={channels}
        settings={{
          exclude_admin_users: true,
          default_cost_ratio: 0.5,
          payment_fee_rate: 0,
          payment_fee_rates: {},
          extra_fixed_costs: [],
          channel_costs: {
            '3': {
              pricing_mode: 'free',
              cost_ratio: 0,
              monthly_fixed_cost: 9,
              note: 'pool',
            },
            '4': {
              pricing_mode: 'per_output',
              upstream_value: 0.01,
              monthly_fixed_cost: 0,
              note: '',
            },
          },
        }}
      />
    )
    await user.selectOptions(screen.getByLabelText('Filter by group'), 'batch')
    expect(screen.queryByText('Other')).not.toBeInTheDocument()
    await user.selectOptions(
      screen.getByLabelText('Batch cost rule'),
      'per_request'
    )
    await user.type(screen.getByLabelText('Batch unit cost'), '0.25')
    await user.click(
      screen.getByRole('button', { name: 'Apply to 2 channels' })
    )
    expect(screen.getByLabelText('Video Upstream unit price')).toHaveValue(0.25)
    expect(screen.getByLabelText('Audio Upstream unit price')).toHaveValue(0.25)
    expect(onSave).not.toHaveBeenCalled()
    await user.click(
      within(
        screen.getByRole('group', { name: 'Audio Calculation mode' })
      ).getByRole('button', { name: 'No upstream cost' })
    )
    await user.click(screen.getByRole('button', { name: 'Save settings' }))
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        channel_costs: {
          '1': expect.objectContaining({
            pricing_mode: 'per_request',
            upstream_value: 0.25,
          }),
          '2': expect.objectContaining({ pricing_mode: 'free', cost_ratio: 0 }),
          '3': expect.objectContaining({
            pricing_mode: 'free',
            cost_ratio: 0,
            monthly_fixed_cost: 9,
            note: 'pool',
          }),
          '4': expect.objectContaining({
            pricing_mode: 'per_output',
            upstream_value: 0.01,
          }),
        },
      })
    )
  })

  it('opens today’s user from the overview beyond the first 100 and explains unprofitable channels', async () => {
    const user = userEvent.setup()
    const target = {
      user_id: 106,
      username: 'existing_balance',
      display_name: 'Balance user',
      group: 'vip',
      requests: 244,
      tokens: 18000000,
      cash_paid: 10,
      net_cash_paid: 10,
      wallet_topup_money: 10,
      billed_local: 13.413438,
      estimated_cost: 12.763626,
      gross_profit: 0.649812,
      margin_rate: 4.84,
      cash_vs_billed_diff: -3.41,
      cash_net_contribution: -2.76,
      top_channels: [
        {
          channel_id: 1,
          channel_name: 'Images',
          requests: 20,
          billed_local: 7.75,
          estimated_cost: 7.75,
          cost_ratio: 1,
          gross_profit: 0,
          margin_rate: 0,
        },
        {
          channel_id: 2,
          channel_name: 'Loss',
          requests: 1,
          billed_local: 0.001,
          estimated_cost: 0.0012,
          cost_ratio: 1.2,
          gross_profit: -0.0002,
          margin_rate: -20,
        },
        {
          channel_id: 3,
          channel_name: 'Chat',
          requests: 223,
          billed_local: 5.662438,
          estimated_cost: 5.012426,
        },
      ],
    }
    const getSpy = vi
      .spyOn(api, 'get')
      .mockImplementation(async (_url, config) => ({
        data: {
          success: true,
          data: {
            currency: { symbol: '¥' },
            summary: {
              billed_local: 55,
              exclude_admin_users: true,
              usage_interval_minutes: 5,
            },
            cost_settings: { exclude_admin_users: true },
            user_count: 101,
            channels: [
              {
                channel_id: 1,
                channel_name: 'Images',
                group: 'images',
                tag: '',
                cost_source: 'channel',
              },
              {
                channel_id: 2,
                channel_name: 'Loss',
                group: 'images',
                tag: '',
                cost_source: 'default',
              },
            ],
            users:
              (config?.params as { user_search?: string })?.user_search ===
              '#106'
                ? [target]
                : [],
          },
        },
      }))
    renderWithQuery(<ProfitAnalytics initialUserId={106} />)
    const sheet = within(await screen.findByRole('dialog'))
    expect(getSpy).toHaveBeenCalledWith('/api/data/profit', {
      params: { range: 'today', order_limit: 50, user_search: '#106' },
    })
    for (const value of ['¥13.41', '¥12.76', '+¥0.65', '4.84%']) {
      expect(sheet.getByText(value, { selector: 'dd' })).toBeVisible()
    }
    const images = within(sheet.getByRole('row', { name: /Images/ }))
    expect(images.getByText('100% · Channel ratio')).toBeVisible()
    expect(images.getByText('0%')).toBeVisible()
    const loss = within(sheet.getByRole('row', { name: /Loss/ }))
    expect(loss.getByText('120% · Default')).toBeVisible()
    expect(loss.getByText('-¥0.0002')).toBeVisible()
    expect(loss.getByText('-20%')).toBeVisible()
    expect(sheet.queryByText('-¥3.41')).not.toBeInTheDocument()
    expect(sheet.queryByText('-¥2.76')).not.toBeInTheDocument()
    expect(sheet.getByText(/At 100% cost/)).toBeVisible()
    await user.click(sheet.getByRole('button', { name: 'Close' }))
    expect(await screen.findByRole('textbox', { name: 'Search' })).toHaveValue(
      '#106'
    )
    expect(screen.getByText('¥55.00')).toBeVisible()
    expect(screen.getByText('Usage updates every 5 min')).toBeVisible()
  })

  it('renders profit metrics, switches breakdown tabs, and allows root to update cost settings', async () => {
    const user = userEvent.setup()
    const getSpy = vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/data/profit') {
        return {
          data: {
            success: true,
            message: '',
            data: {
              currency: {
                quota_per_unit: 500000,
                display_type: 'CNY',
                symbol: '¥',
                usd_exchange_rate: 7,
                usd_to_currency_rate: 7,
                topup_price: 7,
              },
              pricing_ref: {
                default_group_ratio: 1,
                group_ratios: { default: 1, vip: 1.2 },
              },
              cost_settings: {
                exclude_admin_users: true,
                default_cost_ratio: 0.5,
                payment_fee_rate: 0.01,
                payment_fee_rates: { alipay: 0.02 },
                channel_costs: {},
                extra_fixed_costs: [],
              },
              summary: {
                range_days: 30,
                range_key: '30d',
                bucket_unit: 'day',
                start_time: 1700000000,
                end_time: 1702592000,
                exclude_admin_users: true,
                excluded_admin_count: 2,
                cash_revenue: 170,
                prev_cash_revenue: 100,
                cash_revenue_change_pct: 70,
                wallet_topup_money: 100,
                wallet_topup_orders: 1,
                subscription_direct_money: 70,
                subscription_direct_orders: 1,
                subscription_balance_money: 70,
                subscription_balance_orders: 1,
                payment_fee_cost: 2.7,
                net_cash_inflow: 167.3,
                billed_quota: 7500000,
                billed_usd: 15,
                billed_local: 105,
                prev_billed_local: 80,
                billed_local_change_pct: 31.25,
                total_requests: 30,
                total_tokens: 20000,
                paying_users: 2,
                active_users: 2,
                upstream_variable_cost: 42,
                prev_upstream_variable_cost: 35,
                upstream_cost_change_pct: 20,
                channel_fixed_cost: 300,
                platform_fixed_cost: 0,
                total_estimated_cost: 344.7,
                cash_net_profit: -174.7,
                cash_net_margin: -102.76,
                billed_gross_profit: 63,
                billed_gross_margin: 60,
                billed_net_profit: -237,
                billed_net_margin: -225.71,
                cash_vs_billed_diff: 62.3,
                cash_coverage_ratio: 161.9,
              },
              liability: {
                user_remaining_quota: 1500000,
                user_remaining_usd: 3,
                user_remaining_local: 21,
                subscription_remaining_quota: 1500000,
                subscription_remaining_usd: 3,
                subscription_remaining_local: 21,
                redeemed_quota: 500000,
                redeemed_usd: 1,
                redeemed_local: 7,
                redeemed_count: 1,
                checkin_quota: 100000,
                checkin_usd: 0.2,
                checkin_local: 1.4,
                checkin_count: 1,
              },
              channel_finance: {
                total_channels: 2,
                active_channels: 2,
                balance_tracked_channels: 1,
                total_balance_usd: 120,
                total_balance_local: 840,
                period_upstream_drain_usd: 6,
                period_upstream_drain: 42,
                prev_upstream_drain: 35,
                upstream_drain_delta: 7,
                upstream_drain_change_pct: 20,
                low_balance_channels: 1,
                last_balance_updated_at: 1702591500,
              },
              daily_trend: [
                {
                  date: '2026-11-25',
                  cash_revenue: 170,
                  wallet_topup_money: 100,
                  subscription_direct_money: 70,
                  payment_fee: 2.7,
                  billed_usd: 15,
                  billed_local: 105,
                  upstream_cost: 42,
                  fixed_cost: 10,
                  total_cost: 54.7,
                  cash_net_profit: 115.3,
                  billed_gross_profit: 63,
                  billed_net_profit: 53,
                  requests: 30,
                  tokens: 20000,
                  orders: 2,
                },
              ],
              channels: [
                {
                  channel_id: 7,
                  channel_name: 'OpenAI Relay',
                  channel_type: 1,
                  group: 'vip',
                  tag: '',
                  status: 1,
                  balance: 120,
                  balance_local: 840,
                  balance_updated_time: 1702591500,
                  active_users: 2,
                  requests: 20,
                  tokens: 12000,
                  billed_quota: 5000000,
                  billed_usd: 10,
                  billed_local: 70,
                  cost_ratio: 0.6,
                  custom_cost_ratio: true,
                  suggested_group_ratio: 1.2,
                  variable_cost: 42,
                  variable_cost_usd: 6,
                  prev_variable_cost: 35,
                  variable_cost_delta: 7,
                  variable_cost_change_pct: 20,
                  cost_share_pct: 97.1,
                  estimated_runway_days: 5.5,
                  monthly_fixed_cost: 0,
                  amortized_fixed_cost: 0,
                  gross_profit: 28,
                  net_profit: 28,
                  margin_rate: 40,
                  note: 'API relay',
                },
                {
                  channel_id: 8,
                  channel_name: 'Flux Per-Image',
                  channel_type: 1,
                  group: 'default',
                  tag: '',
                  status: 1,
                  balance: 0,
                  requests: 100,
                  tokens: 0,
                  billed_quota: 100000,
                  billed_usd: 0.2,
                  billed_local: 2.5,
                  cost_ratio: 0.5,
                  custom_cost_ratio: false,
                  suggested_group_ratio: 1,
                  suggested_unit_price: 0.025,
                  suggested_unit_price_model: 'flux-pro',
                  variable_cost: 1.25,
                  monthly_fixed_cost: 0,
                  amortized_fixed_cost: 0,
                  gross_profit: 1.25,
                  net_profit: 1.25,
                  margin_rate: 50,
                  note: '',
                },
              ],
              users: [
                {
                  user_id: 2,
                  username: 'alice',
                  display_name: 'Alice',
                  group: 'vip',
                  status: 1,
                  cash_paid: 100,
                  wallet_topup_money: 100,
                  subscription_direct_money: 0,
                  subscription_balance_money: 70,
                  payment_fee: 2,
                  net_cash_paid: 98,
                  paid_orders: 1,
                  requests: 20,
                  tokens: 12000,
                  billed_quota: 5000000,
                  billed_usd: 10,
                  billed_local: 70,
                  estimated_cost: 42,
                  gross_profit: 28,
                  margin_rate: 40,
                  cash_net_contribution: 56,
                  cash_vs_billed_diff: 28,
                  remaining_wallet_local: 14,
                  remaining_sub_local: 0,
                  total_remaining_local: 14,
                  redeemed_local: 7,
                  checkin_local: 0,
                  top_channels: [
                    {
                      channel_id: 7,
                      channel_name: 'OpenAI Relay',
                      requests: 20,
                      billed_local: 70,
                      estimated_cost: 42,
                    },
                  ],
                  top_models: [
                    {
                      model_name: 'gpt-4o',
                      requests: 20,
                      billed_local: 70,
                      estimated_cost: 42,
                    },
                  ],
                },
              ],
              models: [
                {
                  model_name: 'gpt-4o',
                  requests: 20,
                  tokens: 12000,
                  billed_quota: 5000000,
                  billed_usd: 10,
                  billed_local: 70,
                  estimated_cost: 42,
                  gross_profit: 28,
                  margin_rate: 40,
                },
              ],
              groups: [
                {
                  group: 'vip',
                  requests: 20,
                  active_users: 1,
                  tokens: 12000,
                  billed_quota: 5000000,
                  billed_usd: 10,
                  billed_local: 70,
                  estimated_cost: 42,
                  gross_profit: 28,
                  margin_rate: 40,
                },
              ],
              payment_methods: [
                {
                  payment_method: 'alipay',
                  order_count: 1,
                  gross_money: 100,
                  fee_rate: 0.02,
                  estimated_fee: 2,
                  net_money: 98,
                  is_internal: false,
                },
              ],
              recent_orders: [
                {
                  order_type: 'topup',
                  trade_no: 'TOPUP-1',
                  user_id: 2,
                  username: 'alice',
                  display_name: 'Alice',
                  payment_method: 'alipay',
                  payment_provider: 'epay',
                  money: 100,
                  amount: 14,
                  completed_at: 1702591000,
                  is_internal: false,
                },
              ],
            },
          },
        }
      }
      throw new Error(`Unexpected GET ${url}`)
    })

    const putSpy = vi.spyOn(api, 'put').mockResolvedValue({
      data: {
        success: true,
        message: '',
        data: {
          exclude_admin_users: true,
          default_cost_ratio: 0.4,
          payment_fee_rate: 0.01,
          payment_fee_rates: { alipay: 0.02 },
          channel_costs: {},
          extra_fixed_costs: [],
        },
      },
    })

    renderWithQuery(<ProfitAnalytics />)

    expect(await screen.findByText('Alice')).toBeVisible()
    expect(
      screen.getByRole('tab', { name: /By user/, selected: true })
    ).toBeVisible()
    const row = screen.getByRole('row', { name: /Alice/ })
    expect(
      within(row)
        .getAllByRole('cell')
        .slice(1, 5)
        .map((cell) => cell.textContent)
    ).toEqual(['¥70.00', '¥42.00', '+¥28.00', '40%'])
    expect(screen.queryByText('Cash vs billed')).not.toBeInTheDocument()
    await user.click(
      screen.getByRole('button', { name: 'Cash flow & prepaid ledger' })
    )
    expect(screen.getByText('¥170.00')).toBeInTheDocument()
    expect(screen.getByText('Admins excluded (2)')).toBeInTheDocument()
    expect(
      screen.getByText('Consumption & upstream channel flow')
    ).toBeInTheDocument()
    expect(screen.getByText('1 low-balance channel(s)')).toBeInTheDocument()

    const todayRange = screen.getByRole('button', {
      name: 'Today',
      pressed: true,
    })
    const dayRange = screen.getByRole('button', {
      name: '24h',
      pressed: false,
    })
    expect(todayRange).toHaveClass('console-subtab-btn', 'is-active')
    expect(dayRange).toHaveClass('console-subtab-btn')
    expect(dayRange).not.toHaveClass('is-active')

    // Today is the default range. Switching to 24h updates the report query.
    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith('/api/data/profit', {
        params: { range: 'today', order_limit: 50 },
      })
    })

    dayRange.focus()
    await user.keyboard('{Enter}')
    expect(dayRange).toHaveAttribute('aria-pressed', 'true')
    expect(todayRange).toHaveAttribute('aria-pressed', 'false')
    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith('/api/data/profit', {
        params: { range: '24h', order_limit: 50 },
      })
    })

    // Toggle admin exclusion switch on the toolbar -> triggers refetch with exclude_admins: false.
    const excludeSwitch = screen.getByRole('switch', {
      name: 'Exclude admins',
    })
    expect(excludeSwitch).toBeChecked()
    await user.click(excludeSwitch)
    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith('/api/data/profit', {
        params: { range: '24h', order_limit: 50, exclude_admins: false },
      })
    })

    // Drill down into user layer and open user detail sheet.
    await user.click(screen.getByRole('tab', { name: /By user/ }))
    expect(await screen.findByText('Alice')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Details' }))
    expect(
      await screen.findByText('Upstream channel attribution')
    ).toBeInTheDocument()
    const detail = within(screen.getByRole('dialog'))
    expect(
      detail.getByText('Estimated upstream cost', { selector: 'dt' })
    ).toBeVisible()
    expect(detail.getByText('Gross margin', { selector: 'dt' })).toBeVisible()
    const model = detail.getByRole('row', { name: /gpt-4o/ })
    expect(within(model).getByText('+¥28.00')).toBeVisible()
    expect(within(model).getByText('40%')).toBeVisible()
    const costButton = detail.getByRole('button', { name: '60% · Custom' })
    expect(costButton).toBeVisible()
    expect(screen.getByText('TOPUP-1')).toBeInTheDocument()
    costButton.focus()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    await user.click(await screen.findByRole('tab', { name: /By model/ }))
    expect(await screen.findByText('gpt-4o')).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: /Payments & orders/ }))
    expect(await screen.findByText('TOPUP-1')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Cost model' }))
    const ratioInput = await screen.findByLabelText('Reference cost ratio (%)')
    await user.clear(ratioInput)
    await user.type(ratioInput, '40')
    await user.click(screen.getByRole('button', { name: 'Save settings' }))

    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith(
        '/api/option/profit_analytics',
        expect.objectContaining({
          exclude_admin_users: true,
          default_cost_ratio: 0.4,
        })
      )
    })
  })

  it('auto-fills platform ratio & unit price and computes quick cost ratios in settings dialog', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        message: '',
        data: {
          currency: {
            quota_per_unit: 500000,
            display_type: 'CNY',
            symbol: '¥',
            usd_exchange_rate: 7,
            usd_to_currency_rate: 7,
            topup_price: 7,
          },
          pricing_ref: {
            default_group_ratio: 1,
            group_ratios: { default: 1, vip: 1.2 },
          },
          cost_settings: {
            exclude_admin_users: true,
            default_cost_ratio: 0.5,
            payment_fee_rate: 0,
            payment_fee_rates: {},
            channel_costs: {},
            extra_fixed_costs: [],
          },
          summary: {
            range_days: 30,
            start_time: 1700000000,
            end_time: 1702592000,
            exclude_admin_users: true,
            excluded_admin_count: 1,
            cash_revenue: 0,
            wallet_topup_money: 0,
            wallet_topup_orders: 0,
            subscription_direct_money: 0,
            subscription_direct_orders: 0,
            subscription_balance_money: 0,
            subscription_balance_orders: 0,
            payment_fee_cost: 0,
            net_cash_inflow: 0,
            billed_quota: 0,
            billed_usd: 0,
            billed_local: 0,
            total_requests: 0,
            total_tokens: 0,
            paying_users: 0,
            active_users: 0,
            upstream_variable_cost: 0,
            channel_fixed_cost: 0,
            platform_fixed_cost: 0,
            total_estimated_cost: 0,
            cash_net_profit: 0,
            cash_net_margin: 0,
            billed_gross_profit: 0,
            billed_gross_margin: 0,
            billed_net_profit: 0,
            billed_net_margin: 0,
          },
          liability: {
            user_remaining_quota: 0,
            user_remaining_usd: 0,
            user_remaining_local: 0,
            subscription_remaining_quota: 0,
            subscription_remaining_usd: 0,
            subscription_remaining_local: 0,
            redeemed_quota: 0,
            redeemed_usd: 0,
            redeemed_local: 0,
            redeemed_count: 0,
            checkin_quota: 0,
            checkin_usd: 0,
            checkin_local: 0,
            checkin_count: 0,
          },
          daily_trend: [],
          channels: [
            {
              channel_id: 7,
              channel_name: 'OpenAI Relay',
              channel_type: 1,
              group: 'vip',
              tag: '',
              status: 1,
              balance: 0,
              requests: 20,
              tokens: 12000,
              billed_quota: 5000000,
              billed_usd: 10,
              billed_local: 70,
              cost_ratio: 0.5,
              custom_cost_ratio: false,
              suggested_group_ratio: 1.2,
              variable_cost: 35,
              monthly_fixed_cost: 0,
              amortized_fixed_cost: 0,
              gross_profit: 35,
              net_profit: 35,
              margin_rate: 50,
              note: '',
            },
            {
              channel_id: 8,
              channel_name: 'Flux Per-Image',
              channel_type: 1,
              group: 'default',
              tag: '',
              status: 1,
              balance: 0,
              requests: 100,
              tokens: 0,
              billed_quota: 100000,
              billed_usd: 0.2,
              billed_local: 2.5,
              cost_ratio: 0.5,
              custom_cost_ratio: false,
              suggested_group_ratio: 1,
              suggested_unit_price: 0.025,
              suggested_unit_price_model: 'flux-pro',
              variable_cost: 1.25,
              monthly_fixed_cost: 0,
              amortized_fixed_cost: 0,
              gross_profit: 1.25,
              net_profit: 1.25,
              margin_rate: 50,
              note: '',
            },
          ],
          models: [],
          groups: [],
          payment_methods: [],
          recent_orders: [],
        },
      },
    })

    const putSpy = vi.spyOn(api, 'put').mockResolvedValue({
      data: {
        success: true,
        message: '',
        data: {
          exclude_admin_users: false,
          default_cost_ratio: 0.8,
          payment_fee_rate: 0,
          payment_fee_rates: {},
          channel_costs: {},
          extra_fixed_costs: [],
        },
      },
    })

    renderWithQuery(<ProfitAnalytics />)
    await user.click(await screen.findByRole('tab', { name: /By channel/ }))
    expect(await screen.findByText('OpenAI Relay')).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Cost model' }))

    // Default quick calculator auto-fills default group ratio (1), typing 0.8 fills default cost ratio to 80%.
    const defaultQuickPlatform =
      await screen.findByLabelText('My ratio / price')
    expect(defaultQuickPlatform).toHaveValue(1)
    const defaultQuickUpstream = screen.getByLabelText('Upstream ratio / price')
    await user.type(defaultQuickUpstream, '0.8')
    expect(screen.getByLabelText('Reference cost ratio (%)')).toHaveValue(80)

    // Switch OpenAI Relay to By ratio -> My ratio auto-fills 1.2 from group vip.
    const ratioButtons = screen.getAllByRole('button', { name: 'By ratio' })
    await user.click(ratioButtons[0])
    const relayPlatformInput = screen.getByLabelText('OpenAI Relay My ratio')
    expect(relayPlatformInput).toHaveValue(1.2)
    await user.type(
      screen.getByLabelText('OpenAI Relay Upstream ratio'),
      '0.72'
    )

    // Switch Flux Per-Image to Unit price -> My unit price auto-fills 0.025 from model price.
    await user.click(
      screen.getByRole('switch', { name: 'Advanced rate options' })
    )
    const unitPriceButtons = screen.getAllByRole('button', {
      name: 'Unit price ratio',
    })
    await user.click(unitPriceButtons[1])
    const imagePlatformInput = screen.getByLabelText(
      'Flux Per-Image My unit price'
    )
    expect(imagePlatformInput).toHaveValue(0.025)
    await user.type(
      screen.getByLabelText('Flux Per-Image Upstream unit price'),
      '0.02'
    )

    // Toggle persistent Exclude admin accounts by default off.
    await user.click(
      screen.getByRole('switch', { name: 'Exclude admin accounts by default' })
    )

    await user.click(screen.getByRole('button', { name: 'Save settings' }))

    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith(
        '/api/option/profit_analytics',
        expect.objectContaining({
          exclude_admin_users: false,
          default_cost_ratio: 0.8,
          channel_costs: {
            '7': expect.objectContaining({
              cost_ratio: 0.6,
              pricing_mode: 'ratio',
              upstream_value: 0.72,
              platform_value: 1.2,
            }),
            '8': expect.objectContaining({
              cost_ratio: 0.8,
              pricing_mode: 'unit_price',
              upstream_value: 0.02,
              platform_value: 0.025,
            }),
          },
        })
      )
    })
  })

  it('hides root cost configuration controls for non-root administrators', async () => {
    useAuthStore.getState().auth.setUser({
      id: 2,
      username: 'admin',
      role: ROLE.ADMIN,
    })
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        message: '',
        data: {
          currency: {
            quota_per_unit: 500000,
            display_type: 'USD',
            symbol: '$',
            usd_exchange_rate: 7,
            usd_to_currency_rate: 1,
            topup_price: 7,
          },
          cost_settings: {
            exclude_admin_users: true,
            default_cost_ratio: 0.5,
            payment_fee_rate: 0,
            payment_fee_rates: {},
            channel_costs: {},
            extra_fixed_costs: [],
          },
          summary: {
            range_days: 30,
            start_time: 1700000000,
            end_time: 1702592000,
            exclude_admin_users: true,
            excluded_admin_count: 1,
            cash_revenue: 0,
            wallet_topup_money: 0,
            wallet_topup_orders: 0,
            subscription_direct_money: 0,
            subscription_direct_orders: 0,
            subscription_balance_money: 0,
            subscription_balance_orders: 0,
            payment_fee_cost: 0,
            net_cash_inflow: 0,
            billed_quota: 0,
            billed_usd: 0,
            billed_local: 0,
            total_requests: 0,
            total_tokens: 0,
            paying_users: 0,
            active_users: 0,
            upstream_variable_cost: 0,
            channel_fixed_cost: 0,
            platform_fixed_cost: 0,
            total_estimated_cost: 0,
            cash_net_profit: 0,
            cash_net_margin: 0,
            billed_gross_profit: 0,
            billed_gross_margin: 0,
            billed_net_profit: 0,
            billed_net_margin: 0,
          },
          liability: {
            user_remaining_quota: 0,
            user_remaining_usd: 0,
            user_remaining_local: 0,
            subscription_remaining_quota: 0,
            subscription_remaining_usd: 0,
            subscription_remaining_local: 0,
            redeemed_quota: 0,
            redeemed_usd: 0,
            redeemed_local: 0,
            redeemed_count: 0,
            checkin_quota: 0,
            checkin_usd: 0,
            checkin_local: 0,
            checkin_count: 0,
          },
          daily_trend: [],
          channels: [],
          models: [],
          groups: [],
          payment_methods: [],
          recent_orders: [],
          orphaned_deleted_users: {
            user_count: 1,
            topup_orders: 1,
            completed_topup_orders: 1,
            completed_topup_money: 1,
            subscription_orders: 0,
            completed_subscription_orders: 0,
            completed_subscription_money: 0,
            quota_data_records: 1,
            quota_data_requests: 2,
            billed_quota: 10000,
            billed_usd: 0.02,
            billed_local: 0.02,
            user_subscriptions: 0,
            used_redemptions: 0,
            checkins: 0,
            total_records: 2,
          },
        },
      },
    })

    renderWithQuery(<ProfitAnalytics />)
    expect(await screen.findByText('Profit Analysis')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Cost model' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Review & clean up' })
    ).not.toBeInTheDocument()
  })

  it('surfaces deleted-user residual records and lets root review and clean up a deleted user from orders', async () => {
    const user = userEvent.setup()
    const getSpy = vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/data/profit') {
        return {
          data: {
            success: true,
            message: '',
            data: {
              currency: {
                quota_per_unit: 500000,
                display_type: 'USD',
                symbol: '$',
                usd_exchange_rate: 1,
                usd_to_currency_rate: 1,
                topup_price: 1,
              },
              cost_settings: {
                exclude_admin_users: true,
                default_cost_ratio: 0.5,
                payment_fee_rate: 0,
                payment_fee_rates: {},
                channel_costs: {},
                extra_fixed_costs: [],
              },
              summary: {
                range_days: 30,
                start_time: 1700000000,
                end_time: 1702592000,
                exclude_admin_users: true,
                excluded_admin_count: 1,
                cash_revenue: 1,
                wallet_topup_money: 1,
                wallet_topup_orders: 1,
                subscription_direct_money: 0,
                subscription_direct_orders: 0,
                subscription_balance_money: 0,
                subscription_balance_orders: 0,
                payment_fee_cost: 0,
                net_cash_inflow: 1,
                billed_quota: 10000,
                billed_usd: 0.02,
                billed_local: 0.02,
                total_requests: 2,
                total_tokens: 64000,
                paying_users: 1,
                active_users: 1,
                upstream_variable_cost: 0.01,
                channel_fixed_cost: 0,
                platform_fixed_cost: 0,
                total_estimated_cost: 0.01,
                cash_net_profit: 0.99,
                cash_net_margin: 99,
                billed_gross_profit: 0.01,
                billed_gross_margin: 50,
                billed_net_profit: 0.01,
                billed_net_margin: 50,
              },
              liability: {
                user_remaining_quota: 0,
                user_remaining_usd: 0,
                user_remaining_local: 0,
                subscription_remaining_quota: 0,
                subscription_remaining_usd: 0,
                subscription_remaining_local: 0,
                redeemed_quota: 0,
                redeemed_usd: 0,
                redeemed_local: 0,
                redeemed_count: 0,
                checkin_quota: 0,
                checkin_usd: 0,
                checkin_local: 0,
                checkin_count: 0,
              },
              orphaned_deleted_users: {
                user_count: 1,
                topup_orders: 1,
                completed_topup_orders: 1,
                completed_topup_money: 1,
                subscription_orders: 0,
                completed_subscription_orders: 0,
                completed_subscription_money: 0,
                quota_data_records: 1,
                quota_data_requests: 2,
                billed_quota: 10000,
                billed_usd: 0.02,
                billed_local: 0.02,
                user_subscriptions: 0,
                used_redemptions: 0,
                checkins: 0,
                total_records: 2,
              },
              daily_trend: [],
              channels: [
                {
                  channel_id: 6,
                  channel_name: '#6',
                  channel_type: 0,
                  group: '',
                  tag: '',
                  status: 0,
                  channel_deleted: true,
                  balance: 0,
                  requests: 2,
                  tokens: 64000,
                  billed_quota: 10000,
                  billed_usd: 0.02,
                  billed_local: 0.02,
                  cost_ratio: 0.5,
                  custom_cost_ratio: false,
                  suggested_group_ratio: 1,
                  variable_cost: 0.01,
                  monthly_fixed_cost: 0,
                  amortized_fixed_cost: 0,
                  gross_profit: 0.01,
                  net_profit: 0.01,
                  margin_rate: 50,
                  note: '',
                },
              ],
              models: [],
              groups: [],
              payment_methods: [],
              recent_orders: [
                {
                  order_type: 'topup',
                  trade_no: 'TOPUP-DEL-1',
                  user_id: 42,
                  username: 'ghost_user',
                  display_name: '',
                  user_deleted: true,
                  payment_method: 'alipay',
                  payment_provider: 'epay',
                  money: 1,
                  amount: 1,
                  completed_at: 1702500000,
                  is_internal: false,
                },
              ],
            },
          },
        }
      }
      if (url === '/api/data/profit/deleted-user-records') {
        return {
          data: {
            success: true,
            message: '',
            data: {
              currency: {
                quota_per_unit: 500000,
                display_type: 'USD',
                symbol: '$',
                usd_exchange_rate: 1,
                usd_to_currency_rate: 1,
                topup_price: 1,
              },
              summary: {
                user_count: 1,
                topup_orders: 1,
                completed_topup_orders: 1,
                completed_topup_money: 1,
                subscription_orders: 0,
                completed_subscription_orders: 0,
                completed_subscription_money: 0,
                quota_data_records: 1,
                quota_data_requests: 2,
                billed_quota: 10000,
                billed_usd: 0.02,
                billed_local: 0.02,
                user_subscriptions: 0,
                used_redemptions: 0,
                checkins: 0,
                total_records: 2,
              },
              users: [
                {
                  user_id: 42,
                  username: 'ghost_user',
                  display_name: '',
                  soft_deleted: false,
                  topup_orders: 1,
                  completed_topup_orders: 1,
                  completed_topup_money: 1,
                  subscription_orders: 0,
                  completed_subscription_orders: 0,
                  completed_subscription_money: 0,
                  quota_data_records: 1,
                  quota_data_requests: 2,
                  billed_quota: 10000,
                  billed_local: 0.02,
                  user_subscriptions: 0,
                  used_redemptions: 0,
                  checkins: 0,
                  total_records: 2,
                  latest_activity_at: 1702500000,
                },
              ],
            },
          },
        }
      }
      throw new Error(`Unexpected GET ${url}`)
    })

    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        message: '',
        data: {
          target_user_id: 42,
          topups_deleted: 1,
          subscription_orders_deleted: 0,
          quota_data_deleted: 1,
          user_subscriptions_deleted: 0,
          used_redemptions_deleted: 0,
          checkins_deleted: 0,
          total_deleted: 2,
        },
      },
    })

    renderWithQuery(<ProfitAnalytics />)

    expect(
      await screen.findByText('Residual records from deleted users detected')
    ).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: /By channel/ }))
    expect(screen.getByText('Deleted channel')).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: /Payments & orders/ }))
    expect(await screen.findByText('TOPUP-DEL-1')).toBeInTheDocument()
    expect(screen.getByText('Deleted user')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Clean up' }))
    const scopeSelect = await screen.findByLabelText('Cleanup scope')
    expect(scopeSelect).toHaveValue('42')

    await user.click(
      screen.getByRole('button', { name: 'Clean up selected (2)' })
    )

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/api/data/profit/deleted-user-records/cleanup',
        {
          user_id: 42,
          include_topups: true,
          include_subscription_orders: true,
          include_quota_data: true,
          include_user_subscriptions: true,
          include_used_redemptions: true,
          include_checkins: true,
        }
      )
    })
    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith(
        '/api/data/profit/deleted-user-records'
      )
    })
  })
})

describe('profit cost quick calculator utilities', () => {
  it('computes ratio spread, cent/milli markups, and loss margins cleanly', () => {
    expect(computeQuickCostMetrics('0.5', '0.6')).toEqual({
      costRatio: 0.833333,
      costRatioPercent: 83.33,
      grossMarginPercent: 16.67,
      spread: 0.1,
    })
    expect(computeQuickCostMetrics('0.02', '0.025')).toEqual({
      costRatio: 0.8,
      costRatioPercent: 80,
      grossMarginPercent: 20,
      spread: 0.005,
    })
    expect(computeQuickCostMetrics('0.02', '0.023')).toEqual({
      costRatio: 0.869565,
      costRatioPercent: 86.96,
      grossMarginPercent: 13.04,
      spread: 0.003,
    })
    expect(computeQuickCostMetrics('1.2', '1')).toEqual({
      costRatio: 1.2,
      costRatioPercent: 120,
      grossMarginPercent: -20,
      spread: -0.2,
    })
    expect(computeQuickCostMetrics('0.5', '0')).toBeNull()
    expect(formatEditableDecimal(0.0005)).toBe('0.0005')
    expect(formatSignedDecimal(0.005)).toBe('+0.005')
    expect(formatSignedDecimal(-0.002)).toBe('-0.002')
  })
})
describe('MediaTraffic page', () => {
  it('renders media traffic summary, browses uploaded objects, and resets user traffic for root', async () => {
    const user = userEvent.setup()
    const mib = 1024 * 1024
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/data/media_traffic') {
        return {
          data: {
            success: true,
            message: '',
            data: {
              config: {
                enabled: true,
                is_ready: true,
                provider: 'aliyun-oss',
                region: 'oss-cn-hongkong',
                bucket: 'magi-media',
                retention_days: 3,
                max_file_size_mb: 200,
                default_daily_traffic_mb: 500,
                storage_limit_mb: 500,
                daily_download_limit_mb: 500,
                download_bonuses_enabled: false,
                storage_price_usd_per_gib_month: 0.1,
                download_price_usd_per_gib: 0.04,
                group_daily_bonus_mb: {},
                active_global_temp_bonus_mb: 0,
                temp_global_expires_at: 0,
                temp_global_note: '',
                traffic_date: '2026-11-26',
                reset_at: 1795708800,
              },
              summary: {
                days: 30,
                start_date: '2026-10-28',
                end_date: '2026-11-26',
                range_storage_gib_months: 1.25,
                range_download_bytes: 1536 * mib,
                today_download_bytes: 125 * mib,
                today_used_bytes: 256 * mib,
                yesterday_used_bytes: 128 * mib,
                today_upload_count: 5,
                today_active_users: 1,
                range_used_bytes: 512 * mib,
                range_upload_count: 10,
                range_active_users: 2,
                avg_daily_bytes: 17 * mib,
                peak_daily_bytes: 256 * mib,
                peak_date: '2026-11-26',
                active_objects_count: 4,
                active_objects_bytes: 64 * mib,
                ready_objects_count: 8,
                pending_objects_count: 1,
                aborted_objects_count: 1,
                active_overrides_count: 1,
                near_limit_users_count: 0,
              },
              daily_trend: [
                {
                  date: '2026-11-26',
                  used_bytes: 256 * mib,
                  download_bytes: 125 * mib,
                  upload_count: 5,
                  active_users: 1,
                },
              ],
              content_types: [
                {
                  category: 'image',
                  count: 8,
                  total_bytes: 64 * mib,
                  share_percent: 100,
                },
              ],
              top_users: [
                {
                  user_id: 9,
                  username: 'creator_a',
                  display_name: 'Creator A',
                  group: 'vip',
                  today_used_bytes: 256 * mib,
                  today_upload_count: 5,
                  today_download_bytes: 125 * mib,
                  range_download_bytes: 1536 * mib,
                  storage_used_bytes: 64 * mib,
                  effective_daily_bytes: 500 * mib,
                  today_usage_percent: 25,
                  range_used_bytes: 512 * mib,
                  range_upload_count: 10,
                  active_override_bytes: 0,
                  override_expires_at: 0,
                  override_note: '',
                },
              ],
            },
          },
        }
      }
      if (url === '/api/data/media_traffic/objects') {
        return {
          data: {
            success: true,
            message: '',
            data: {
              items: [
                {
                  id: 101,
                  user_id: 9,
                  username: 'creator_a',
                  display_name: 'Creator A',
                  group: 'vip',
                  object_key: 'media/hero.png',
                  file_name: 'hero.png',
                  content_type: 'image/png',
                  category: 'image',
                  size_bytes: 12 * mib,
                  status: 'ready',
                  traffic_date: '2026-11-26',
                  created_at: 1795632000,
                  expires_at: 1795891200,
                  expired: false,
                },
              ],
              total: 1,
              page: 1,
              page_size: 20,
            },
          },
        }
      }
      throw new Error(`Unexpected GET ${url}`)
    })

    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, message: '', data: {} },
    })

    renderWithQuery(<MediaTraffic />)

    expect(await screen.findByText('creator_a')).toBeInTheDocument()
    expect(screen.getByText('Relay active')).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: /Storage & Traffic/ })
    ).toBeVisible()
    expect(screen.getByRole('link', { name: 'Limits & pricing' })).toBeVisible()
    expect(screen.queryByText('Unlimited')).not.toBeInTheDocument()
    const creator = within(screen.getByRole('row', { name: /creator_a/ }))
    expect(creator.getByRole('cell', { name: /creator_a.*vip/i })).toBeVisible()
    expect(screen.getByText('Creator A', { exact: false })).toHaveClass(
      'truncate'
    )
    expect(creator.getByText('125 MiB / 500 MiB')).toBeVisible()
    expect(creator.getByText('64 MiB / 500 MiB')).toBeVisible()
    expect(creator.queryByRole('button', { name: 'Adjust quota' })).toBeNull()
    const costs = within(screen.getByRole('region', { name: 'Estimated cost' }))
    expect(costs.getByText('$0.125')).toBeVisible()
    expect(costs.getByText('$0.06')).toBeVisible()
    expect(costs.getByText('$0.185')).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Reset today' }))
    await user.click(await screen.findByRole('button', { name: 'Reset today' }))
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/api/option/media_relay/usage/9/reset'
      )
    })

    await user.click(screen.getByRole('tab', { name: 'Uploaded objects' }))
    expect(await screen.findByText('hero.png')).toBeInTheDocument()
  })

  it('keeps unpriced downloads distinct from zero cost without exposing admin settings', async () => {
    useAuthStore
      .getState()
      .auth.setUser({ id: 2, username: 'admin', role: ROLE.ADMIN })
    const request = vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: {
          config: {
            storage_limit_mb: 500,
            daily_download_limit_mb: 500,
            download_bonuses_enabled: false,
            storage_price_usd_per_gib_month: 0.04,
            download_price_usd_per_gib: 0,
          },
          summary: {
            range_storage_gib_months: 2,
            range_download_bytes: 1073741824,
          },
          daily_trend: [
            {
              date: '2026-11-26',
              used_bytes: 0,
              download_bytes: 1073741824,
              upload_count: 0,
            },
          ],
          content_types: [],
          top_users: [],
        },
      },
    })

    renderWithQuery(<MediaTraffic />)

    const costs = within(
      await screen.findByRole('region', { name: 'Estimated cost' })
    )
    expect(costs.getByText('Not configured')).toBeVisible()
    expect(costs.getByText('$0.08')).toBeVisible()
    expect(costs.queryByText('$0')).not.toBeInTheDocument()
    expect(screen.queryByText('Limits & pricing')).not.toBeInTheDocument()
    expect(await screen.findByTestId('mock-vchart')).toBeVisible()
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('updates metered costs for the selected period and prevents download resets for upload-only users', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'get').mockImplementation(async (_url, options) => {
      const params = options?.params as { days?: number } | undefined
      return {
        data: {
          success: true,
          data: {
            config: {
              storage_limit_mb: 500,
              daily_download_limit_mb: 500,
              download_bonuses_enabled: true,
              storage_price_usd_per_gib_month: 0.1,
              download_price_usd_per_gib: 0.2,
            },
            summary: {
              range_storage_gib_months: 0,
              range_download_bytes: params?.days === 7 ? 536870912 : 1073741824,
            },
            daily_trend: [],
            content_types: [],
            top_users: [
              {
                user_id: 9,
                username: 'uploader',
                group: 'default',
                today_used_bytes: 1024,
                today_download_bytes: 0,
                effective_daily_bytes: 524288000,
                today_usage_percent: 0,
                active_override_bytes: 0,
              },
            ],
          },
        },
      }
    })

    renderWithQuery(<MediaTraffic />)

    expect(await screen.findByText('uploader')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Reset today' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Adjust quota' })).toBeEnabled()
    const period = screen.getByRole('button', { name: '7d' })
    const monthPeriod = screen.getByRole('button', { name: '30d' })
    expect(monthPeriod).toHaveClass('console-subtab-btn', 'is-active')
    expect(period).toHaveClass('console-subtab-btn')
    expect(period).not.toHaveClass('is-active')
    expect(screen.getByRole('button', { name: '14d' })).not.toHaveClass(
      'is-active'
    )
    await user.click(period)
    expect(period).toHaveAttribute('aria-pressed', 'true')
    expect(period).toHaveClass('is-active')
    expect(monthPeriod).not.toHaveClass('is-active')
    const costs = within(
      await screen.findByRole('region', { name: 'Estimated cost' })
    )
    expect(costs.getByText('0.5 GiB × $0.2')).toBeVisible()
    expect(costs.getAllByText('$0.1')).toHaveLength(2)
  })

  it('displays auto-derived channel upstream ratio in profit analytics and preserves auto mode in cost settings', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        message: '',
        data: {
          currency: {
            quota_per_unit: 500000,
            display_type: 'USD',
            symbol: '$',
            usd_exchange_rate: 1,
            usd_to_currency_rate: 1,
            topup_price: 1,
          },
          pricing_ref: {
            default_group_ratio: 1.5,
            group_ratios: { default: 1.5 },
          },
          cost_settings: {
            exclude_admin_users: true,
            default_cost_ratio: 0.5,
            payment_fee_rate: 0,
            payment_fee_rates: {},
            channel_costs: {},
            extra_fixed_costs: [],
          },
          summary: {
            range_days: 30,
            start_time: 1793000000,
            end_time: 1795600000,
            exclude_admin_users: true,
            excluded_admin_count: 1,
            wallet_topup_money: 100,
            wallet_topup_orders: 1,
            subscription_direct_money: 0,
            subscription_direct_orders: 0,
            subscription_balance_money: 0,
            subscription_balance_count: 0,
            cash_revenue: 100,
            payment_fee_cost: 0,
            net_cash_inflow: 100,
            billed_quota: 7500000,
            billed_usd: 15,
            billed_local: 15,
            upstream_variable_cost: 6,
            channel_fixed_cost: 0,
            platform_fixed_cost: 0,
            total_fixed_cost: 0,
            total_cost: 6,
            billed_gross_profit: 9,
            billed_net_profit: 9,
            billed_margin_rate: 60,
            cash_net_profit: 94,
            cash_margin_rate: 94,
            outstanding_wallet_quota: 0,
            outstanding_wallet_local: 0,
            outstanding_sub_quota: 0,
            outstanding_sub_local: 0,
            total_requests: 10,
            total_tokens: 1000,
            active_users: 1,
            paying_users: 1,
            redemption_quota: 0,
            redemption_local: 0,
            redemption_count: 0,
            checkin_quota: 0,
            checkin_local: 0,
            checkin_count: 0,
          },
          orphaned_deleted_users: {
            user_count: 0,
            topup_orders: 0,
            completed_topup_orders: 0,
            completed_topup_money: 0,
            subscription_orders: 0,
            completed_subscription_orders: 0,
            completed_subscription_money: 0,
            quota_data_records: 0,
            quota_data_requests: 0,
            billed_quota: 0,
            billed_usd: 0,
            billed_local: 0,
            user_subscriptions: 0,
            used_redemptions: 0,
            checkins: 0,
            total_records: 0,
          },
          daily_trend: [],
          channels: [
            {
              channel_id: 9,
              channel_name: 'Auto Channel',
              channel_type: 1,
              group: 'default',
              tag: '',
              status: 1,
              balance: 0,
              requests: 10,
              tokens: 1000,
              billed_quota: 7500000,
              billed_usd: 15,
              billed_local: 15,
              cost_ratio: 0.4,
              custom_cost_ratio: false,
              cost_source: 'channel',
              pricing_mode: 'ratio',
              upstream_value: 0.6,
              platform_value: 1.5,
              channel_upstream_ratio: 0.6,
              channel_upstream_group: 'vip',
              suggested_group_ratio: 1.5,
              variable_cost: 6,
              monthly_fixed_cost: 0,
              amortized_fixed_cost: 0,
              gross_profit: 9,
              net_profit: 9,
              margin_rate: 60,
              note: '',
            },
          ],
          models: [],
          groups: [],
          payment_methods: [],
          recent_orders: [],
        },
      },
    })

    const putSpy = vi.spyOn(api, 'put').mockResolvedValue({
      data: { success: true, message: '', data: {} },
    })

    renderWithQuery(<ProfitAnalytics />)

    await user.click(await screen.findByRole('tab', { name: /By channel/ }))
    expect((await screen.findAllByText('Auto Channel')).length).toBeGreaterThan(
      0
    )
    expect(screen.getByText('Auto from channel')).toBeInTheDocument()
    expect(screen.getByText('0.6 / 1.5')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Cost model' }))
    expect(
      await screen.findByText(/Channel upstream ratio 0\.6/)
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Save settings' }))
    await waitFor(() => expect(putSpy).toHaveBeenCalled())
    const savedPayload = putSpy.mock.calls[0][1] as {
      channel_costs: Record<string, unknown>
    }
    expect(savedPayload.channel_costs).toEqual({})
  })
})
