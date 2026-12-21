import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import type { ReactNode } from 'react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import zhCN from '@/i18n/locales/zh.json'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { SiteOverview } from '../index'
import type { SiteOverviewResponse } from '../types'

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
    search,
    ...rest
  }: {
    children?: ReactNode
    to?: string
    search?: { user_id?: number }
    [key: string]: unknown
  }) => (
    <a
      href={search?.user_id ? `${to}?user_id=${search.user_id}` : (to ?? '#')}
      {...rest}
    >
      {children}
    </a>
  ),
}))

const MOCK_REPORT: SiteOverviewResponse = {
  meta: {
    range: '24h',
    bucket_unit: 'hour',
    start_time: 1700000000,
    end_time: 1700604800,
    prev_start_time: 1699395200,
    prev_end_time: 1699999999,
    generated_at: 1700604800,
    exclude_admin_users: true,
    excluded_admin_count: 2,
    currency: {
      quota_per_unit: 500000,
      display_type: 'CNY',
      symbol: '¥',
      usd_exchange_rate: 7,
      usd_to_currency_rate: 7,
      topup_price: 7,
    },
  },
  usage: {
    total_requests: 12450,
    prev_requests: 10000,
    requests_change_pct: 24.5,
    total_quota: 50_000_000,
    billed_usd: 100,
    billed_local: 700,
    prev_quota: 40_000_000,
    quota_change_pct: 25,
    total_tokens: 8_400_000,
    prev_tokens: 7_000_000,
    tokens_change_pct: 20,
    cache_read_tokens: 1_260_000,
    cache_creation_tokens: 200_000,
    cache_hit_rate: 15,
    avg_rpm: 1.2,
    avg_tpm: 833.3,
  },
  finance: {
    cash_revenue: 1250,
    prev_cash_revenue: 1000,
    cash_revenue_change_pct: 25,
    wallet_topup_money: 900,
    wallet_topup_orders: 12,
    subscription_direct_money: 350,
    subscription_direct_orders: 5,
    subscription_balance_money: 80,
    subscription_balance_orders: 2,
    total_paid_orders: 17,
    payment_fee_cost: 27.5,
    net_cash_inflow: 1222.5,
    upstream_variable_cost: 350,
    channel_fixed_cost: 50,
    platform_fixed_cost: 30,
    total_estimated_cost: 457.5,
    cash_net_profit: 792.5,
    cash_net_margin: 63.4,
    billed_gross_profit: 350,
    billed_gross_margin: 50,
    billed_net_profit: 270,
    billed_net_margin: 38.6,
    default_cost_ratio: 0.5,
  },
  performance: {
    total_requests: 12450,
    success_requests: 12300,
    failed_requests: 150,
    success_rate: 98.8,
    prev_success_rate: 99.1,
    success_rate_delta: -0.3,
    avg_latency_ms: 1320,
    prev_avg_latency_ms: 1500,
    latency_change_pct: -12,
    avg_ttft_ms: 340,
    prev_avg_ttft_ms: 360,
    ttft_change_pct: -5.6,
    avg_tps: 46.8,
    prev_avg_tps: 44.2,
    has_data: true,
  },
  users: {
    total_users: 420,
    enabled_users: 408,
    disabled_users: 12,
    new_users: 28,
    prev_new_users: 20,
    new_users_change_pct: 40,
    today_new_users: 5,
    deleted_users: 3,
    net_user_change: 25,
    active_users: 136,
    prev_active_users: 118,
    active_users_change_pct: 15.3,
    dau: 54,
    wau: 136,
    mau: 289,
    login_active_users: 162,
    paying_users: 41,
    active_rate: 32.4,
    total_remaining_quota: 250_000_000,
    total_remaining_usd: 500,
    total_remaining_local: 3500,
  },
  channels: {
    total: 10,
    enabled: 8,
    manually_disabled: 1,
    auto_disabled: 1,
    unknown: 0,
    degraded: 2,
    period_error_logs: 47,
    disabled_channels: [
      {
        id: 14,
        name: 'claude-backup-jp',
        type: 14,
        group: 'vip',
        status: 3,
        response_time: 4820,
        test_time: 1700600000,
        priority: 5,
      },
    ],
    unstable_channels: [
      {
        id: 14,
        name: 'claude-backup-jp',
        type: 14,
        group: 'vip',
        status: 3,
        issue_kind: 'auto_disabled',
        error_count: 19,
        requests: 200,
        error_rate_pct: 8.7,
        avg_latency_ms: 4820,
        soft_demoted: false,
        response_time: 4820,
        test_time: 1700600000,
      },
      {
        id: 21,
        name: 'openai-relay-sg',
        type: 1,
        group: 'default',
        status: 1,
        issue_kind: 'soft_demoted',
        error_count: 28,
        requests: 950,
        error_rate_pct: 2.9,
        avg_latency_ms: 3600,
        soft_demoted: true,
        response_time: 1200,
        test_time: 1700600000,
      },
    ],
  },
  trend: [
    {
      ts: 1700518400,
      label: '2026-11-26',
      requests: 6000,
      quota: 24_000_000,
      billed_usd: 48,
      billed_local: 336,
      cash_revenue: 600,
      estimated_cost: 220,
      cash_net_profit: 380,
      billed_gross_profit: 168,
      paid_orders: 8,
      tokens: 4_000_000,
      cache_read_tokens: 600_000,
      cache_creation_tokens: 100_000,
      active_users: 92,
      new_users: 12,
      deleted_users: 1,
      cumulative_users: 415,
      perf_requests: 6000,
      success_rate: 98.9,
      avg_latency_ms: 1380,
      avg_ttft_ms: 350,
      avg_tps: 45.2,
    },
    {
      ts: 1700604800,
      label: '2026-11-27',
      requests: 6450,
      quota: 26_000_000,
      billed_usd: 52,
      billed_local: 364,
      cash_revenue: 650,
      estimated_cost: 237.5,
      cash_net_profit: 412.5,
      billed_gross_profit: 182,
      paid_orders: 9,
      tokens: 4_400_000,
      cache_read_tokens: 660_000,
      cache_creation_tokens: 100_000,
      active_users: 104,
      new_users: 16,
      deleted_users: 2,
      cumulative_users: 420,
      perf_requests: 6450,
      success_rate: 98.7,
      avg_latency_ms: 1260,
      avg_ttft_ms: 330,
      avg_tps: 48.1,
    },
  ],
  top_models: [
    {
      model_name: 'gpt-4o',
      requests: 7800,
      quota: 32_000_000,
      billed_usd: 64,
      billed_local: 448,
      tokens: 5_200_000,
      share_pct: 64,
      success_rate: 99.4,
      avg_latency_ms: 1180,
      avg_ttft_ms: 290,
      avg_tps: 52.3,
    },
  ],
  perf_alerts: [
    {
      model_name: 'claude-3-7-sonnet',
      model_kind: 'chat',
      request_count: 1450,
      success_count: 1380,
      success_rate: 95.17,
      avg_latency_ms: 2450,
      avg_ttft_ms: 610,
      avg_tps: 31.4,
      cache_hit_rate: 22.5,
    },
  ],
  groups: [
    {
      group: 'vip',
      requests: 9000,
      quota: 38_000_000,
      billed_usd: 76,
      billed_local: 532,
      tokens: 6_200_000,
      active_users: 68,
      success_rate: 99.2,
      avg_latency_ms: 1210,
      avg_ttft_ms: 300,
      avg_tps: 49.5,
    },
  ],
  top_users: [
    {
      user_id: 42,
      username: 'alice_dev',
      display_name: 'Alice Chen',
      group: 'vip',
      status: 1,
      requests: 3200,
      quota: 15_000_000,
      billed_usd: 30,
      billed_local: 210,
      tokens: 2_100_000,
      remaining_quota: 25_000_000,
      remaining_local: 350,
      last_login_at: 1700600000,
      created_at: 1690000000,
    },
  ],
  runtime: {
    alloc_bytes: 67_108_864,
    sys_bytes: 134_217_728,
    num_gc: 42,
    num_goroutine: 128,
    disk_cache_enabled: true,
    disk_cache_size_bytes: 524_288_000,
    disk_cache_files: 120,
    cpu_usage: 21.4,
    memory_usage: 48.2,
    disk_usage: 36.5,
    disk_total_bytes: 100 * 1024 * 1024 * 1024,
    disk_used_bytes: 36.5 * 1024 * 1024 * 1024,
    disk_free_bytes: 63.5 * 1024 * 1024 * 1024,
    monitor_enabled: true,
    monitor_sampled: true,
    cpu_threshold: 85,
    memory_threshold: 85,
    disk_threshold: 90,
    cpu_overloaded: false,
    memory_overloaded: false,
    disk_overloaded: false,
    log_files_enabled: true,
    log_file_count: 35,
    log_files_total_bytes: 620 * 1024 * 1024,
    db_log_stats_ready: true,
    db_log_total_count: 640_000,
    db_log_older_30d_count: 180_000,
  },
}

const HOST_SAMPLE = {
  node_name: 'origin-us',
  sampled_at: 1700604800,
  cpu_usage: 2.1,
  memory_usage: 31.25,
  memory_used_bytes: 1280 * 1024 ** 2,
  memory_total_bytes: 4 * 1024 ** 3,
  disk: {
    used_percent: 6.5,
    used: 5.2 * 1024 ** 3,
    total: 80 * 1024 ** 3,
    free: 74.8 * 1024 ** 3,
  },
}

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
  vi.useRealTimers()
  vi.restoreAllMocks()
  useAuthStore.getState().auth.reset()
})

describe('SiteOverview page', () => {
  it('keeps probe consumption separate from user billing and updates it with the administrator’s range', async () => {
    const user = userEvent.setup()
    useAuthStore
      .getState()
      .auth.setUser({ id: 8, role: ROLE.ADMIN, username: 'admin' })
    vi.spyOn(api, 'get').mockImplementation(async (_, config) => {
      const daily =
        (config?.params as { range: string } | undefined)?.range === '7d'
      return {
        data: {
          success: true,
          data: {
            ...MOCK_REPORT,
            runtime: undefined,
            usage: {
              ...MOCK_REPORT.usage,
              probe_local: daily ? 1.75 : 0.0024,
              probe_requests: daily ? 7 : 1,
            },
            trend: MOCK_REPORT.trend.map((point, index) => ({
              ...point,
              probe_local: index ? 0.0024 : 0,
            })),
          },
        },
      }
    })
    renderWithQuery(<SiteOverview />)
    expect(await screen.findByText(/Probe consumption.*¥0\.0024/)).toBeVisible()
    expect(screen.getByText(/Billed ¥700\.00/)).toBeVisible()
    await user.click(screen.getByRole('button', { name: '7d' }))
    expect(await screen.findByText(/Probe consumption.*¥1\.75/)).toBeVisible()
    expect(screen.queryByText(/Probe consumption.*¥0\.0024/)).toBeNull()
  })

  it('polls only resources, hides failed readings and recovers with a gateway alert independent of host usage', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const runtime = { ...MOCK_REPORT.runtime, host: HOST_SAMPLE }
    const get = vi
      .spyOn(api, 'get')
      .mockResolvedValueOnce({
        data: { success: true, data: { ...MOCK_REPORT, runtime } },
      })
      .mockRejectedValueOnce(new Error('network error'))
      .mockResolvedValueOnce({
        data: {
          success: true,
          data: {
            host: { ...HOST_SAMPLE, sampled_at: 1700604810, cpu_usage: 0 },
            monitor_enabled: true,
            monitor_sampled: true,
            memory_usage: 97,
            memory_overloaded: true,
          },
        },
      })

    renderWithQuery(<SiteOverview />)
    await screen.findByText('2.1%')
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(await screen.findByText('Monitoring unavailable')).toBeVisible()
    expect(screen.queryByText('2.1%')).not.toBeInTheDocument()
    expect(screen.getByText(/Goroutines 128/)).toBeVisible()
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(
      await screen.findByText(
        'Gateway CPU, memory or cache disk usage exceeded its protection threshold.'
      )
    ).toBeVisible()
    expect(screen.getByRole('progressbar', { name: 'CPU' })).toHaveAttribute(
      'aria-valuenow',
      '0'
    )
    expect(screen.getByText('31.3%')).toBeVisible()
    expect(screen.queryByText('97%')).not.toBeInTheDocument()
    expect(get.mock.calls.map(([, config]) => config?.params)).toEqual([
      { range: '24h' },
      { section: 'resources' },
      { section: 'resources' },
    ])
  })

  it('shows the node sample instead of container quotas and cache volume when host data is available', async () => {
    const runtime = {
      ...MOCK_REPORT.runtime,
      memory_usage: 3.4,
      host: HOST_SAMPLE,
    }
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: { ...MOCK_REPORT, runtime } },
    })

    renderWithQuery(<SiteOverview />)

    expect(await screen.findByText(/origin-us/)).toBeVisible()
    expect(screen.getByText('2.1%')).toBeVisible()
    expect(screen.getByText('31.3%')).toBeVisible()
    expect(screen.getByText('1.25 GiB / 4 GiB')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: /Compare memory usage/ })
    ).not.toBeInTheDocument()
    expect(screen.getByText('6.5%')).toBeVisible()
    expect(screen.getByText('5.2 GiB / 80 GiB')).toBeVisible()
    expect(screen.queryByText('3.4%')).not.toBeInTheDocument()
    expect(screen.queryByText('36.5%')).not.toBeInTheDocument()
  })

  it('compares Komari and Linux memory from one sample without changing the probe meter', async () => {
    const user = userEvent.setup()
    const host = {
      ...HOST_SAMPLE,
      memory_usage: 32.704,
      memory_total_bytes: 4_112_396_288,
      memory_used_bytes: 1_344_921_600,
      memory_available_bytes: 2_462_937_088,
    }
    const runtime = { ...MOCK_REPORT.runtime, host }
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: { ...MOCK_REPORT, runtime } },
    })

    renderWithQuery(<SiteOverview />)

    const trigger = await screen.findByRole('button', {
      name: /Compare memory usage/,
    })
    expect(trigger).toHaveTextContent('1.25 GiB / 3.83 GiB')
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    trigger.focus()
    await user.keyboard('{Enter}')
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    const details = await screen.findByRole('dialog', {
      name: 'Compare memory usage',
    })
    expect(details).toHaveTextContent(/Komari.*1.25 GiB.*32.7%/)
    expect(details).toHaveTextContent(/Linux.*1.54 GiB.*40.1%/)
    expect(screen.getByRole('progressbar', { name: 'Memory' })).toHaveAttribute(
      'aria-valuenow',
      '32.704'
    )
    await user.keyboard('{Escape}')
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
  })

  it('keeps a failed CPU reading unavailable while displaying valid host memory', async () => {
    const runtime = {
      ...MOCK_REPORT.runtime,
      host: { ...HOST_SAMPLE, cpu_usage: null },
    }
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: { ...MOCK_REPORT, runtime } },
    })

    renderWithQuery(<SiteOverview />)

    expect(await screen.findByText('31.3%')).toBeVisible()
    expect(screen.getByText('Unavailable')).toBeVisible()
    expect(
      screen.queryByRole('progressbar', { name: 'CPU' })
    ).not.toBeInTheDocument()
  })

  it('avoids showing zero usage and a healthy badge for a disabled monitor with a placeholder sample', async () => {
    const runtime = {
      ...MOCK_REPORT.runtime,
      monitor_enabled: false,
      monitor_sampled: true,
      cpu_usage: 0,
      memory_usage: 0,
      db_log_total_count: 10,
      db_log_older_30d_count: 0,
      log_files_enabled: false,
    }
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: { ...MOCK_REPORT, runtime } },
    })

    renderWithQuery(<SiteOverview />)

    expect(
      await screen.findByText(/Performance monitor is disabled/)
    ).toBeVisible()
    expect(screen.queryByText('CPU')).not.toBeInTheDocument()
    expect(screen.queryByText('Healthy')).not.toBeInTheDocument()
    expect(screen.getByText('36.5%')).toBeVisible()
  })

  it('renders streamlined KPIs without estimated profit, highlights active range, surfaces upstream and system log health, and filters breakdown tabs', async () => {
    const user = userEvent.setup()
    const getSpy = vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        message: '',
        data: MOCK_REPORT,
      },
    })

    renderWithQuery(<SiteOverview />)

    expect(await screen.findByText('Site Overview')).toBeVisible()
    expect(await screen.findByText('98.80%')).toBeVisible()
    expect(screen.getByText('¥1,250.00')).toBeVisible()
    expect(screen.getByText('Total Tokens')).toBeVisible()
    expect(screen.getByText('8.4M')).toHaveClass('sm:text-2xl')
    expect(screen.getByText('Billed ¥700.00 · 12,450 requests')).toHaveClass(
      'sm:text-xs'
    )
    expect(screen.getByText('Total users')).toBeVisible()
    expect(screen.getByText('420')).toHaveClass('sm:text-2xl')
    for (const value of ['+¥250.00', '+1.4M', '-0.3%', '+28']) {
      const change = screen.getByText(value)
      expect(change).toHaveClass(
        'font-mono',
        'font-semibold',
        'text-base',
        'sm:text-2xl'
      )
      expect(change).not.toHaveClass('text-xs')
      expect(change).toHaveClass(
        value.startsWith('+') ? 'text-emerald-500' : 'text-amber-600'
      )
    }
    expect(screen.getByText('136 active · Net change +25')).toHaveClass(
      'sm:text-xs'
    )
    expect(screen.queryByText('Prev ¥1,000.00')).not.toBeInTheDocument()
    expect(screen.queryByText('+2.5K')).not.toBeInTheDocument()
    expect(screen.queryByText('-0.3pp')).not.toBeInTheDocument()
    expect(screen.queryByText('+18')).not.toBeInTheDocument()
    expect(screen.queryByText('Estimated Profit')).not.toBeInTheDocument()
    expect(screen.queryByText('Revenue & Profit')).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /Profit Analysis/i })
    ).toHaveAttribute('href', '/profit-analytics')

    // Active range button exposes pressed state and high-contrast styling
    const btn24h = screen.getByRole('button', { name: '24h' })
    const btn7d = screen.getByRole('button', { name: '7d' })
    const btn30d = screen.getByRole('button', { name: '30d' })
    expect(btn24h).toHaveAttribute('aria-pressed', 'true')
    expect(btn7d).toHaveAttribute('aria-pressed', 'false')
    expect(btn30d).toHaveAttribute('aria-pressed', 'false')
    expect(btn24h).toHaveClass('console-subtab-btn', 'is-active')
    expect(btn7d).toHaveClass('console-subtab-btn')
    expect(btn7d).not.toHaveClass('is-active')
    await waitFor(() =>
      expect(getSpy).toHaveBeenCalledWith('/api/data/site-overview', {
        params: { range: '24h' },
      })
    )

    // Upstream channel stability and system / log backlog health
    expect(screen.getByText('Upstream Channel Health')).toBeVisible()
    expect(screen.getByText('claude-backup-jp')).toBeVisible()
    expect(screen.getByText('openai-relay-sg')).toBeVisible()
    expect(screen.getByText('Soft demoted')).toBeVisible()
    expect(screen.getByText('System Status & Log Storage')).toBeVisible()
    expect(screen.getByText('Gateway resources and log storage')).toBeVisible()
    expect(screen.getByText('Attention needed')).toBeVisible()
    expect(screen.getAllByText('Cleanup suggested')).toHaveLength(2)
    expect(screen.getByText(/Goroutines 128/)).toBeVisible()
    expect(screen.getByText('Admins excluded')).toBeVisible()
    expect(screen.getByText('gpt-4o')).toBeVisible()

    // Switch trend chart to Latency & Success mode and verify aria-pressed
    const latencyBtn = screen.getByRole('button', { name: 'Latency & Success' })
    await user.click(latencyBtn)
    expect(latencyBtn).toHaveAttribute('aria-pressed', 'true')
    expect(
      screen.getByText('Response latency, TTFT, and request success rate trend')
    ).toBeVisible()

    // Switch to Performance Watchlist tab
    await user.click(
      screen.getByRole('tab', { name: /Performance Watchlist/i })
    )
    expect(await screen.findByText('claude-3-7-sonnet')).toBeVisible()

    // Switch to Top Users tab and filter by keyword
    await user.click(screen.getByRole('tab', { name: /Top Users/i }))
    expect(await screen.findByText('Alice Chen')).toBeVisible()
    expect(
      screen.getByRole('link', { name: "Today's profit" })
    ).toHaveAttribute('href', '/profit-analytics?user_id=42')

    const filterInput = screen.getByPlaceholderText(
      'Filter models, groups, or users...'
    )
    await user.type(filterInput, 'nonexistent-user')
    expect(await screen.findByText('No user consumption records')).toBeVisible()

    // Switch range to 30d and verify API query param
    await user.click(btn30d)
    expect(btn30d).toHaveAttribute('aria-pressed', 'true')
    expect(btn7d).toHaveAttribute('aria-pressed', 'false')
    await waitFor(() =>
      expect(getSpy).toHaveBeenCalledWith('/api/data/site-overview', {
        params: { range: '30d' },
      })
    )

    btn24h.focus()
    await user.keyboard('{Enter}')
    expect(btn24h).toHaveAttribute('aria-pressed', 'true')
    expect(btn30d).toHaveAttribute('aria-pressed', 'false')

    // Toggle exclude admins switch and verify API query param
    await user.click(screen.getByRole('switch', { name: 'Exclude admins' }))
    await waitFor(() =>
      expect(getSpy).toHaveBeenCalledWith('/api/data/site-overview', {
        params: { range: '24h', exclude_admins: false },
      })
    )
  })

  it('shows error state and retries when loading fails', async () => {
    const user = userEvent.setup()
    const getSpy = vi
      .spyOn(api, 'get')
      .mockRejectedValueOnce(new Error('network error'))
      .mockResolvedValueOnce({
        data: {
          success: true,
          message: '',
          data: MOCK_REPORT,
        },
      })

    renderWithQuery(<SiteOverview />)

    expect(
      await screen.findByText('Failed to load site overview')
    ).toBeVisible()
    await user.click(screen.getByRole('button', { name: /Retry|Try again/i }))
    expect(await screen.findByText('gpt-4o')).toBeVisible()
    expect(getSpy).toHaveBeenCalledTimes(2)
  })

  it('explains a zero revenue baseline on hover and the availability difference in percentage points by keyboard', async () => {
    const user = userEvent.setup()
    const report: SiteOverviewResponse = {
      ...MOCK_REPORT,
      finance: {
        ...MOCK_REPORT.finance,
        cash_revenue: 10,
        prev_cash_revenue: 0,
        cash_revenue_change_pct: null,
      },
      performance: {
        ...MOCK_REPORT.performance,
        success_rate: 93,
        prev_success_rate: 62,
        success_rate_delta: 31,
      },
    }

    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: report },
    })

    renderWithQuery(<SiteOverview />)

    expect(await screen.findByText('¥10.00')).toBeVisible()
    const revenue = screen.getByRole('button', { name: /\+¥10\.00/ })
    expect(revenue).toHaveTextContent('+¥10.00')
    await user.hover(revenue)
    expect(await screen.findByText('Prev ¥0.00')).toBeVisible()
    await user.unhover(revenue)
    expect(screen.getByText('93.00%')).toHaveClass('text-emerald-500')
    const rate = screen.getByRole('button', { name: /\+31%/ })
    expect(rate).toHaveTextContent('+31%')
    expect(rate).toHaveClass('text-emerald-500')
    rate.focus()
    await user.keyboard('{Enter}')
    expect(rate).toHaveAttribute('aria-expanded', 'true')
    expect(await screen.findByText(/Prev 62\.00%/)).toHaveTextContent(
      '+31 percentage points'
    )
    await user.keyboard('{Escape}')
    expect(rate).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('+31pp')).not.toBeInTheDocument()
  })

  it('updates registrations and activity for the selected range independently of the current user total', async () => {
    const user = userEvent.setup()
    const week: SiteOverviewResponse = {
      ...MOCK_REPORT,
      meta: { ...MOCK_REPORT.meta, range: '7d', bucket_unit: 'day' },
      users: {
        ...MOCK_REPORT.users,
        new_users: 40,
        deleted_users: 42,
        net_user_change: -2,
        active_users: 212,
      },
    }
    vi.spyOn(api, 'get')
      .mockResolvedValueOnce({ data: { success: true, data: MOCK_REPORT } })
      .mockResolvedValueOnce({ data: { success: true, data: week } })

    renderWithQuery(<SiteOverview />)
    expect(await screen.findByText('+28')).toBeVisible()
    await user.click(screen.getByRole('button', { name: '7d' }))
    const added = await screen.findByRole('button', { name: /New in period/ })
    expect(added).toHaveTextContent('+40')
    expect(screen.getByText('420')).toBeVisible()
    expect(screen.getByText('212 active · Net change -2')).toBeVisible()
    await user.click(added)
    expect(await screen.findByText('New in period')).toBeVisible()
  })

  it('keeps English token units when switching languages and localizes the supporting figures', async () => {
    const locale = createInstance()
    await locale.init({ lng: 'en', resources: { zhCN }, fallbackLng: false })
    const report = {
      ...MOCK_REPORT,
      runtime: { ...MOCK_REPORT.runtime, host: HOST_SAMPLE },
      usage: {
        ...MOCK_REPORT.usage,
        total_tokens: 1_200_000_000,
        prev_tokens: 1_200_012_500,
      },
    }
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: report },
    })
    renderWithQuery(
      <I18nextProvider i18n={locale}>
        <SiteOverview />
      </I18nextProvider>
    )
    await screen.findByText('gpt-4o')
    for (const language of [
      'en',
      'zhCN',
      'zhTW',
      'fr',
      'ru',
      'ja',
      'vi',
      'bad_locale!',
    ]) {
      await act(async () => {
        await locale.changeLanguage(language)
      })
      expect(screen.getByText('1.2B')).toBeVisible()
      expect(screen.getByText('-12.5K')).toHaveClass('text-amber-600')
      expect(screen.getByText('5.2M')).toBeVisible()
      const memorySize = ['fr', 'ru', 'vi'].includes(language) ? '1,25' : '1.25'
      expect(screen.getByText(`${memorySize} GiB / 4 GiB`)).toBeVisible()
      if (language === 'zhCN') {
        expect(screen.getByText('-12.5K')).toHaveAccessibleName(
          /上期 1,200,012,500/
        )
        expect(screen.getByText('计费消耗 ¥700.00 · 请求 12,450')).toBeVisible()
        expect(screen.getByText('+28')).toHaveAccessibleName(/周期内新增/)
        expect(screen.getByText('活跃用户 136 · 净变动 +25')).toBeVisible()
      }
    }
  })

  it.each([
    { has_data: true, prev_success_rate: null },
    { has_data: false, prev_success_rate: 92 },
  ])(
    'omits availability comparisons without samples on both sides ($has_data, $prev_success_rate)',
    async (performance) => {
      const report = {
        ...MOCK_REPORT,
        finance: { ...MOCK_REPORT.finance, prev_cash_revenue: 1250 },
        performance: {
          ...MOCK_REPORT.performance,
          ...performance,
          success_rate_delta: null,
        },
        usage: { ...MOCK_REPORT.usage, total_tokens: 0, prev_tokens: 0 },
        users: { ...MOCK_REPORT.users, new_users: 0, net_user_change: -3 },
        trend: [],
      }
      vi.spyOn(api, 'get').mockResolvedValue({
        data: { success: true, data: report },
      })

      renderWithQuery(<SiteOverview />)
      await screen.findByText('gpt-4o')
      expect(screen.queryByText(/^[+-][\d.]+%$/)).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: /Prev / })
      ).not.toBeInTheDocument()
      if (!performance.has_data) {
        expect(screen.getByText('No samples in this period')).toBeVisible()
      }
      expect(screen.getByText('+0')).toHaveAccessibleName(/New in period/)
      expect(screen.getByText('0')).toHaveClass('sm:text-2xl')
    }
  )
})
