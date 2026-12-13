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

import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { UpstreamBalance } from '../index'
import type { UpstreamBalanceOverview } from '../types'

vi.mock('@tanstack/react-router', () => ({
  Link: (props: {
    children?: ReactNode
    to?: string
    [key: string]: unknown
  }) => {
    const { children, to, ...rest } = props
    return (
      <a href={to ?? '#'} {...rest}>
        {children}
      </a>
    )
  },
}))

vi.mock('@/lib/use-chart-theme', () => ({
  useChartTheme: () => ({ resolvedTheme: 'light', themeReady: true }),
}))

vi.mock('@/lib/theme-color', () => ({
  useThemeColor: () => '#0f172a',
}))

vi.mock('@visactor/react-vchart', () => ({
  VChart: (props: {
    spec: {
      data: Array<{
        values: Array<{
          nodes: Array<{ key: string; name: string; kind: string }>
          links: Array<{ source: string; target: string }>
        }>
      }>
    }
    onPointerDown?: (event: unknown) => void
  }) => {
    const graph = props.spec.data[0]?.values[0]
    const nodes = graph?.nodes ?? []
    const links = graph?.links ?? []
    return (
      <div
        data-testid='mock-vchart'
        data-node-count={nodes.length}
        data-link-count={links.length}
      >
        {nodes.map((node) => (
          <button
            key={node.key}
            type='button'
            data-testid={`sankey-node-${node.key}`}
            onClick={() =>
              props.onPointerDown?.({
                datum: { key: node.key, kind: node.kind },
              })
            }
          >
            {node.name}
          </button>
        ))}
      </div>
    )
  },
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

function buildOverviewFixture(): UpstreamBalanceOverview {
  return {
    settings: {
      enabled: true,
      check_interval_minutes: 30,
      alert_cooldown_minutes: 1440,
      notify_emails: 'ops@example.com',
      default_min_balance_cny: 50,
      default_min_percent: 20,
      sites: {},
      channels: {},
    },
    meta: {
      default_usd_exchange_rate: 7.3,
      email_configured: true,
      server_address: 'https://router.example.com',
      last_checked_at: 1795669427,
      skipped_channels_count: 0,
    },
    summary: {
      total_sites: 2,
      monitored_sites: 2,
      low_sites: 1,
      error_sites: 0,
      unconfigured_sites: 0,
      ignored_sites: 0,
      total_channels: 3,
      limited_channels: 0,
      low_channels: 0,
      total_balance_cny: 210,
      total_balance_usd: 105,
    },
    sites: [
      {
        site_key: 'https://relay-a.example.com',
        display_name: 'Relay A',
        effective_provider: 'new_api',
        inferred_provider: 'new_api',
        effective_cny_rate: 2,
        custom_cny_rate: true,
        config: { name: 'Relay A', provider_type: 'new_api' },
        effective_alert_enabled: true,
        enabled_channel_count: 1,
        limited_channel_count: 0,
        low_channel_count: 0,
        snapshot: {
          site_key: 'https://relay-a.example.com',
          provider_type: 'new_api',
          status: 'ok',
          balance_cny: 200,
          balance_usd: 100,
          remaining_percent: 50,
          currency_rate: 2,
        },
        channels: [
          {
            channel_id: 1,
            channel_name: 'Relay A OpenAI',
            channel_type: 1,
            channel_type_name: 'OpenAI',
            channel_status: 1,
            group: 'default,vip',
            models: 'gpt-4o,gpt-4o-mini',
            weight: 2,
            priority: 10,
            tag: '',
            base_url: 'https://relay-a.example.com/v1',
            is_multi_key: false,
            key_count: 1,
            effective_provider: 'new_api',
            config: {},
            effective_alert_enabled: true,
            snapshot: {
              channel_id: 1,
              site_key: 'https://relay-a.example.com',
              provider_type: 'new_api',
              status: 'follows_site',
              has_independent_limit: false,
              follows_site_balance: true,
            },
          },
          {
            channel_id: 2,
            channel_name: 'Relay A Disabled Backup',
            channel_type: 1,
            channel_type_name: 'OpenAI',
            channel_status: 2,
            group: 'backup',
            models: 'o3-mini',
            weight: 0,
            priority: 0,
            tag: '',
            base_url: 'https://relay-a.example.com/v1',
            is_multi_key: false,
            key_count: 1,
            effective_provider: 'new_api',
            config: {},
            effective_alert_enabled: true,
            snapshot: {
              channel_id: 2,
              site_key: 'https://relay-a.example.com',
              provider_type: 'new_api',
              status: 'follows_site',
              has_independent_limit: false,
              follows_site_balance: true,
            },
          },
        ],
      },
      {
        site_key: 'https://relay-b.example.org',
        display_name: 'Relay B',
        effective_provider: 'sub2api',
        inferred_provider: 'sub2api',
        effective_cny_rate: 7.3,
        custom_cny_rate: false,
        config: { name: 'Relay B', provider_type: 'sub2api' },
        effective_alert_enabled: true,
        enabled_channel_count: 1,
        limited_channel_count: 0,
        low_channel_count: 0,
        snapshot: {
          site_key: 'https://relay-b.example.org',
          provider_type: 'sub2api',
          status: 'low',
          balance_cny: 10,
          balance_usd: 5,
          remaining_percent: 10,
          currency_rate: 2,
        },
        channels: [
          {
            channel_id: 3,
            channel_name: 'Relay B Claude',
            channel_type: 14,
            channel_type_name: 'Anthropic',
            channel_status: 1,
            group: 'vip',
            models: 'claude-sonnet-4,claude-opus-4',
            weight: 1,
            priority: 5,
            tag: '',
            base_url: 'https://relay-b.example.org/v1',
            is_multi_key: false,
            key_count: 1,
            effective_provider: 'sub2api',
            config: {},
            effective_alert_enabled: true,
            snapshot: {
              channel_id: 3,
              site_key: 'https://relay-b.example.org',
              provider_type: 'sub2api',
              status: 'follows_site',
              has_independent_limit: false,
              follows_site_balance: true,
            },
          },
        ],
      },
    ],
  }
}

describe('UpstreamBalance Upstream Flow tab', () => {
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

  it('shows independent channel and group multipliers without refetching on filters', async () => {
    const user = userEvent.setup()
    const fixture = buildOverviewFixture()
    const pages: number[] = []
    const get = vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
      if (url === '/api/upstream_balance') {
        return { data: { success: true, message: '', data: fixture } }
      }
      if (url === '/api/group/') {
        return {
          data: {
            success: true,
            group_ratio: { default: 0, vip: 1.23456, backup: -1 },
          },
        }
      }
      if (url === '/api/channel') {
        const page = (config?.params as { p?: number } | undefined)?.p ?? 0
        pages.push(page)
        const items =
          page === 1
            ? [
                { id: 1, setting: '{"upstream_group_ratio":0}' },
                { id: 2, setting: 'malformed' },
              ]
            : [
                { id: 3, setting: '{"upstream_group_ratio":0.75}' },
                { id: 4, setting: '{}' },
              ]
        return {
          data: {
            success: true,
            data: { items, total: 6, page, page_size: 2 },
          },
        }
      }
      throw new Error(`Unexpected GET ${url}`)
    })

    renderWithQuery(<UpstreamBalance />)

    await waitFor(() => {
      expect(screen.getByTestId('sankey-node-channel:3')).toHaveTextContent(
        '0.75x'
      )
      expect(screen.getByTestId('sankey-node-group:vip')).toHaveTextContent(
        '1.23456x'
      )
    })
    expect(screen.getByTestId('sankey-node-channel:1')).toHaveTextContent('0x')
    expect(screen.getByTestId('sankey-node-channel:2')).not.toHaveTextContent(
      /\dx/
    )
    expect(screen.getByTestId('sankey-node-group:default')).toHaveTextContent(
      '0x'
    )
    expect(
      screen.getByTestId('sankey-node-group:backup')
    ).not.toHaveTextContent(/\dx/)
    expect(get).toHaveBeenCalledWith('/api/group/', {
      params: { scope: 'billing' },
    })
    await user.click(screen.getByRole('tab', { name: 'Balance' }))
    await user.click(
      screen.getByRole('switch', { name: 'Enabled channels only' })
    )
    expect(pages).toEqual([1, 2])
  })

  it('defaults to Topology mode without querying /api/data/flow and drills down into configured models on click', async () => {
    const user = userEvent.setup()
    const fixture = buildOverviewFixture()
    const getSpy = vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/upstream_balance') {
        return { data: { success: true, message: '', data: fixture } }
      }
      if (url === '/api/channel' || url === '/api/group/') {
        return { data: { success: true } }
      }
      throw new Error(`Unexpected GET ${url}`)
    })

    renderWithQuery(<UpstreamBalance />)

    const chart = await screen.findByTestId('mock-vchart')
    // All channels shown by default so channel & group availability are visible:
    // 2 upstreams + 3 channels (including disabled #2) + 3 groups (including unavailable backup) = 8 nodes.
    expect(chart).toHaveAttribute('data-node-count', '8')
    expect(
      screen.getByTestId('sankey-node-upstream:https://relay-a.example.com')
        .textContent
    ).toContain('¥200')
    expect(
      screen.getByTestId('sankey-node-channel:1').textContent
    ).not.toContain('¥')
    expect(screen.getByTestId('sankey-node-channel:2').textContent).toContain(
      'Manual disabled'
    )
    expect(
      screen.getByTestId('sankey-node-group:backup').textContent
    ).toContain('Not available')
    expect(
      screen.getByTestId('sankey-node-channel:3').textContent
    ).not.toContain('¥')
    expect(getSpy.mock.calls.map(([url]) => url)).not.toContain(
      '/api/data/flow'
    )
    expect(screen.queryByRole('tab', { name: '7d' })).not.toBeInTheDocument()

    // Click interactive unavailable group pill -> opens quick-jump tray and drills down into backup group.
    const unavailablePill = screen.getByRole('button', {
      name: /1 unavailable group\(s\)/i,
    })
    await user.click(unavailablePill)
    expect(unavailablePill).toHaveAttribute('aria-pressed', 'true')
    const statusTray = document.querySelector(
      '[data-slot="upstream-flow-status-groups"]'
    )
    expect(statusTray).not.toBeNull()
    const backupChip = within(statusTray as HTMLElement).getByRole('button', {
      name: /backup/i,
    })
    await user.click(backupChip)
    expect(backupChip).toHaveAttribute('aria-pressed', 'true')
    await user.click(
      within(statusTray as HTMLElement).getByRole('button', {
        name: 'Clear selection',
      })
    )
    expect(
      document.querySelector('[data-slot="upstream-flow-status-groups"]')
    ).toBeNull()

    // Switch to Balance weight mode without calling /api/data/flow.
    await user.click(screen.getByRole('tab', { name: 'Balance' }))
    expect(getSpy.mock.calls.map(([url]) => url)).not.toContain(
      '/api/data/flow'
    )
    expect(
      screen.getByText('Upstream Balance Distribution')
    ).toBeInTheDocument()

    // Switch back to Topology and toggle ON "Enabled channels only" -> hides disabled channel 2 & backup group.
    await user.click(screen.getByRole('tab', { name: 'Topology' }))
    await user.click(
      screen.getByRole('switch', { name: 'Enabled channels only' })
    )
    expect(screen.getByTestId('mock-vchart')).toHaveAttribute(
      'data-node-count',
      '6'
    )

    // Click alert upstream quick-select chip for Relay B -> shows drill-down and links site cards below.
    const alertsBar = document.querySelector(
      '[data-slot="upstream-flow-alerts"]'
    )
    expect(alertsBar).not.toBeNull()
    const alertChip = within(alertsBar as HTMLElement).getByRole('button', {
      name: /Relay B/i,
    })
    await user.click(alertChip)
    expect(alertChip).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('claude-sonnet-4')).toBeInTheDocument()
    expect(screen.getByText('claude-opus-4')).toBeInTheDocument()
    const linkageBar = document.querySelector(
      '[data-slot="upstream-flow-linkage-bar"]'
    )
    expect(linkageBar).not.toBeNull()
    await user.click(
      within(linkageBar as HTMLElement).getByRole('button', {
        name: /Only linked \(1\)/i,
      })
    )
    expect(
      document.querySelectorAll('[data-slot="upstream-balance-site-card"]')
    ).toHaveLength(1)

    // Clear selection restores the unfiltered cards and closes drill-down.
    await user.click(screen.getByRole('button', { name: 'Clear selection' }))
    expect(screen.queryByText('claude-opus-4')).not.toBeInTheDocument()
    expect(
      document.querySelectorAll('[data-slot="upstream-balance-site-card"]')
    ).toHaveLength(2)
  })

  it('does not request multiplier metadata when there are no links to display', async () => {
    const fixture = buildOverviewFixture()
    fixture.sites = []
    const getSpy = vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, message: '', data: fixture },
    })
    renderWithQuery(<UpstreamBalance />)
    expect(
      await screen.findByText('No upstream topology links available')
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('region', { name: 'Upstream Supply Topology' })
    ).not.toBeInTheDocument()
    expect(getSpy.mock.calls.map(([url]) => url)).toEqual([
      '/api/upstream_balance',
    ])
  })

  it('keeps the mode controls visible and keyboard scrolling local to the populated diagram on narrow screens', async () => {
    const user = userEvent.setup()
    const fixture = buildOverviewFixture()
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/upstream_balance') {
        return { data: { success: true, data: fixture } }
      }
      return { data: { success: true } }
    })
    renderWithQuery(<UpstreamBalance />)
    const viewport = await screen.findByRole('region', {
      name: 'Upstream Supply Topology',
    })
    expect(viewport).toHaveClass('overflow-x-auto')
    expect(viewport).toHaveAttribute('tabindex', '0')
    const plot = within(viewport).getByTestId('mock-vchart')
    expect(plot.parentElement).toHaveClass('w-full', 'min-w-[800px]')
    const modes = screen.getByRole('tablist', { name: 'Weight basis' })
    expect(viewport).not.toContainElement(modes)
    expect(modes).toHaveClass(
      'max-w-full',
      'flex-wrap',
      'group-data-horizontal/tabs:h-auto'
    )
    expect(within(modes).getAllByRole('tab')).toHaveLength(5)
    await user.click(within(modes).getByRole('tab', { name: 'Balance' }))
    expect(
      screen.getByRole('region', { name: 'Upstream Balance Distribution' })
    ).toHaveAttribute('tabindex', '0')
    await user.click(screen.getByRole('button', { name: 'Collapse' }))
    expect(
      screen.queryByRole('region', { name: 'Upstream Balance Distribution' })
    ).not.toBeInTheDocument()
  })

  it('switches to Quota and Requests modes, fetches /api/data/flow, and supports optional model column', async () => {
    const user = userEvent.setup()
    const fixture = buildOverviewFixture()
    const getSpy = vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/upstream_balance') {
        return { data: { success: true, message: '', data: fixture } }
      }
      if (url === '/api/channel') {
        return { data: { success: false, message: 'Unavailable' } }
      }
      if (url === '/api/group/') {
        return { data: { success: true, group_ratio: { vip: 0.375 } } }
      }
      if (url === '/api/data/flow') {
        return {
          data: {
            success: true,
            data: [
              {
                channel_id: 1,
                use_group: 'default',
                model_name: 'gpt-4o',
                count: 120,
                token_used: 40000,
                quota: 500000,
              },
              {
                channel_id: 3,
                use_group: 'vip',
                model_name: 'claude-sonnet-4',
                count: 30,
                token_used: 15000,
                quota: 250000,
              },
            ],
          },
        }
      }
      throw new Error(`Unexpected GET ${url}`)
    })

    renderWithQuery(<UpstreamBalance />)
    await screen.findByTestId('mock-vchart')

    await user.click(screen.getByRole('tab', { name: 'Quota' }))

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith(
        '/api/data/flow',
        expect.objectContaining({
          params: expect.objectContaining({
            start_timestamp: expect.any(Number),
            end_timestamp: expect.any(Number),
          }),
        })
      )
    })

    // 3 columns by default: 2 upstreams + 2 channels + 2 groups = 6 nodes.
    await waitFor(() => {
      expect(screen.getByTestId('mock-vchart')).toHaveAttribute(
        'data-node-count',
        '6'
      )
    })
    expect(screen.getByTestId('sankey-node-group:vip')).toHaveTextContent(
      '0.375x'
    )
    expect(screen.getByTestId('sankey-node-channel:3')).not.toHaveTextContent(
      /\dx/
    )

    // Enable optional 4th column ("Show model column") -> adds 2 model nodes = 8 nodes.
    await user.click(screen.getByRole('switch', { name: 'Show model column' }))
    expect(screen.getByTestId('mock-vchart')).toHaveAttribute(
      'data-node-count',
      '8'
    )

    // Click channel:1 in chart -> drills down into usage model breakdown for gpt-4o only.
    await user.click(screen.getByTestId('sankey-node-channel:1'))
    const drilldown = document.querySelector(
      '[data-slot="upstream-flow-drilldown"]'
    )
    expect(drilldown).not.toBeNull()
    expect(
      within(drilldown as HTMLElement).getByText('Model breakdown (1)')
    ).toBeInTheDocument()
    expect(
      within(drilldown as HTMLElement).getByText('gpt-4o')
    ).toBeInTheDocument()
    expect(
      within(drilldown as HTMLElement).queryByText('claude-sonnet-4')
    ).not.toBeInTheDocument()
  })

  it('shows an error alert with retry when /api/data/flow fails', async () => {
    const user = userEvent.setup()
    const fixture = buildOverviewFixture()
    let flowAttempts = 0
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/upstream_balance') {
        return { data: { success: true, message: '', data: fixture } }
      }
      if (url === '/api/channel' || url === '/api/group/') {
        return { data: { success: true } }
      }
      if (url === '/api/data/flow') {
        flowAttempts += 1
        if (flowAttempts === 1) {
          return {
            data: { success: false, message: 'Database unavailable' },
          }
        }
        return {
          data: {
            success: true,
            data: [
              {
                channel_id: 1,
                use_group: 'default',
                model_name: 'gpt-4o',
                count: 10,
                token_used: 1000,
                quota: 50000,
              },
            ],
          },
        }
      }
      throw new Error(`Unexpected GET ${url}`)
    })

    renderWithQuery(<UpstreamBalance />)
    await screen.findByTestId('mock-vchart')
    await user.click(screen.getByRole('tab', { name: 'Requests' }))

    expect(
      await screen.findByText('Failed to load flow data')
    ).toBeInTheDocument()
    expect(screen.getByText('Database unavailable')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => {
      expect(screen.getByTestId('mock-vchart')).toHaveAttribute(
        'data-node-count',
        '3'
      )
    })
  })
})
