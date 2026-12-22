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
      if (url === '/api/pricing') {
        return { data: { success: true, data: [], vendors: [] } }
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
      if (url === '/api/pricing') {
        return { data: { success: true, data: [], vendors: [] } }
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
    // Duplicate "Clear selection" button is removed from the tray; unified top bar handles clearing.
    expect(
      within(statusTray as HTMLElement).queryByRole('button', {
        name: 'Clear selection',
      })
    ).not.toBeInTheDocument()
    const activeBar = document.querySelector(
      '[data-slot="upstream-flow-active-filters"]'
    )
    expect(activeBar).not.toBeNull()
    expect(
      within(activeBar as HTMLElement).getByText('backup')
    ).toBeInTheDocument()
    await user.click(
      within(activeBar as HTMLElement).getByRole('button', {
        name: 'Clear filters',
      })
    )
    expect(
      document.querySelector('[data-slot="upstream-flow-status-groups"]')
    ).toBeNull()
    expect(
      document.querySelector('[data-slot="upstream-flow-active-filters"]')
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

    // Duplicate "Clear selection" button is removed from bottom drilldown; unified top bar clears everything.
    const drilldown = document.querySelector(
      '[data-slot="upstream-flow-drilldown"]'
    )
    expect(drilldown).not.toBeNull()
    expect(
      within(drilldown as HTMLElement).queryByRole('button', {
        name: 'Clear selection',
      })
    ).not.toBeInTheDocument()
    const drilldownActiveBar = document.querySelector(
      '[data-slot="upstream-flow-active-filters"]'
    )
    expect(drilldownActiveBar).not.toBeNull()
    await user.click(
      within(drilldownActiveBar as HTMLElement).getByRole('button', {
        name: 'Clear filters',
      })
    )
    expect(screen.queryByText('claude-opus-4')).not.toBeInTheDocument()
    expect(
      document.querySelectorAll('[data-slot="upstream-balance-site-card"]')
    ).toHaveLength(2)
  })

  it.each(['Clear filters', 'Remove filter Channel: Relay A Disabled Backup'])(
    'resets Only linked after %s clears both channel focus and the last filter',
    async (action) => {
      const user = userEvent.setup()
      const fixture = buildOverviewFixture()
      vi.spyOn(api, 'get').mockImplementation(async (url) => {
        if (url === '/api/upstream_balance') {
          return { data: { success: true, data: fixture } }
        }
        if (url === '/api/pricing') {
          return { data: { success: true, data: [], vendors: [] } }
        }
        if (url === '/api/channel' || url === '/api/group/') {
          return { data: { success: true } }
        }
        throw new Error(`Unexpected GET ${url}`)
      })
      renderWithQuery(<UpstreamBalance />)

      await user.click(await screen.findByTestId('sankey-node-channel:2'))
      await user.click(screen.getByRole('button', { name: 'Only linked (1)' }))
      expect(screen.queryByRole('heading', { name: 'Relay B' })).toBeNull()

      await user.click(screen.getByRole('button', { name: action }))
      expect(screen.getByRole('heading', { name: 'Relay B' })).toBeVisible()
      await user.click(screen.getByTestId('sankey-node-channel:2'))
      expect(screen.queryByRole('heading', { name: 'Relay B' })).toBeVisible()
      expect(screen.getByRole('button', { name: 'Only linked (1)' })).toBeVisible()
    }
  )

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
      if (url === '/api/pricing') {
        return { data: { success: true, data: [], vendors: [] } }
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
      if (url === '/api/pricing') {
        return { data: { success: true, data: [], vendors: [] } }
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

  it('renders only inline manufacturer and model triggers, expands to 4 columns with all vendor models, links site cards, and supports Escape', async () => {
    const user = userEvent.setup()
    const fixture = buildOverviewFixture()
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/upstream_balance') {
        return { data: { success: true, message: '', data: fixture } }
      }
      if (url === '/api/pricing') {
        return {
          data: {
            success: true,
            vendors: [
              { id: 1, name: 'Anthropic', icon: 'Claude.Color' },
              { id: 2, name: 'OpenAI', icon: 'OpenAI.Color' },
            ],
            data: [
              {
                id: 1,
                model_name: 'claude-sonnet-4',
                vendor_id: 1,
                quota_type: 0,
                model_ratio: 1,
                completion_ratio: 1,
                enable_groups: ['vip'],
              },
              {
                id: 2,
                model_name: 'gpt-4o',
                vendor_id: 2,
                quota_type: 0,
                model_ratio: 1,
                completion_ratio: 1,
                enable_groups: ['default', 'vip'],
              },
            ],
          },
        }
      }
      if (url === '/api/channel' || url === '/api/group/') {
        return { data: { success: true } }
      }
      throw new Error(`Unexpected GET ${url}`)
    })

    renderWithQuery(<UpstreamBalance />)
    const initialChart = await screen.findByTestId('mock-vchart')
    expect(initialChart.parentElement).toHaveClass('min-w-[800px]')

    // Only Manufacturer and Model triggers exist inline alongside Weight basis; no active filter strip when unfiltered.
    const modes = screen.getByRole('tablist', { name: 'Weight basis' })
    const vendorTrigger = screen.getByRole('button', {
      name: 'Filter by manufacturer',
    })
    const modelTrigger = screen.getByRole('button', {
      name: 'Filter by model',
    })
    const row1Left = modes.parentElement?.parentElement
    expect(row1Left).not.toBeNull()
    expect(row1Left).toContainElement(vendorTrigger)
    expect(row1Left).toContainElement(modelTrigger)
    expect(
      screen.queryByRole('button', { name: 'Filter by group' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Filter by upstream source' })
    ).not.toBeInTheDocument()
    expect(
      document.querySelector('[data-slot="upstream-flow-active-filters"]')
    ).toBeNull()

    // Open Manufacturer popover, select Anthropic, and close with Escape.
    await user.click(vendorTrigger)
    const vendorOption = await screen.findByRole('option', {
      name: /Anthropic/i,
    })
    await user.click(vendorOption)
    expect(vendorOption).toHaveAttribute('data-checked', 'true')
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(
        screen.queryByPlaceholderText('Search manufacturers...')
      ).not.toBeInTheDocument()
    })

    // Expands to 4 columns: Relay B -> channel:3 -> vip -> [claude-sonnet-4, claude-opus-4] (5 nodes).
    await waitFor(() => {
      expect(screen.getByTestId('mock-vchart')).toHaveAttribute(
        'data-node-count',
        '5'
      )
    })
    expect(vendorTrigger).toHaveTextContent('1')
    expect(vendorTrigger).not.toHaveTextContent('Anthropic')
    expect(screen.getByTestId('mock-vchart').parentElement).toHaveClass(
      'min-w-[800px]'
    )
    expect(
      document.querySelector('[data-slot="upstream-flow-active-filters"]')
    ).not.toBeNull()
    expect(screen.getByText(/2 model\(s\)/i)).toBeInTheDocument()
    expect(
      screen.getByTestId('sankey-node-upstream:https://relay-b.example.org')
    ).toBeInTheDocument()
    expect(
      screen.getByTestId('sankey-node-model:claude-sonnet-4')
    ).toBeInTheDocument()
    expect(
      screen.getByTestId('sankey-node-model:claude-opus-4')
    ).toBeInTheDocument()

    // Site cards linkage bar activates for the matched upstream site.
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

    // Model dropdown is scoped to Anthropic models only.
    await user.click(modelTrigger)
    expect(
      await screen.findByText('Scoped by selected manufacturers', {
        exact: false,
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('option', { name: /claude-sonnet-4/i })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('option', { name: /gpt-4o/i })
    ).not.toBeInTheDocument()
    await user.keyboard('{Escape}')

    // Clearing filters collapses back to 3 columns (8 nodes), removes active filter strip, and restores cards.
    await user.click(screen.getByRole('button', { name: 'Clear filters' }))
    await waitFor(() => {
      expect(screen.getByTestId('mock-vchart')).toHaveAttribute(
        'data-node-count',
        '8'
      )
    })
    expect(screen.getByTestId('mock-vchart').parentElement).toHaveClass(
      'min-w-[800px]'
    )
    expect(
      document.querySelector('[data-slot="upstream-flow-active-filters"]')
    ).toBeNull()
    expect(
      document.querySelectorAll('[data-slot="upstream-balance-site-card"]')
    ).toHaveLength(2)
  })

  it('tracks a disabled model in 4 columns, supports clicking model node drill-down, recovery, and quick model filtering', async () => {
    const user = userEvent.setup()
    const fixture = buildOverviewFixture()
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/upstream_balance') {
        return { data: { success: true, message: '', data: fixture } }
      }
      if (url === '/api/pricing') {
        return { data: { success: true, data: [], vendors: [] } }
      }
      if (url === '/api/channel' || url === '/api/group/') {
        return { data: { success: true } }
      }
      throw new Error(`Unexpected GET ${url}`)
    })

    renderWithQuery(<UpstreamBalance />)
    await screen.findByTestId('mock-vchart')

    // Filter to o3-mini (configured only on disabled channel #2) -> 4 nodes (upstream + channel + group + model).
    await user.click(screen.getByRole('button', { name: 'Filter by model' }))
    const modelSearch = await screen.findByPlaceholderText('Search models')
    await user.type(modelSearch, 'o3-mini')
    const o3Option = await screen.findByRole('option', { name: /o3-mini/i })
    await user.keyboard('{Enter}')
    expect(o3Option).toHaveAttribute('data-checked', 'true')
    await user.keyboard('{Escape}')

    await waitFor(() => {
      expect(screen.getByTestId('mock-vchart')).toHaveAttribute(
        'data-node-count',
        '4'
      )
    })
    expect(screen.getByTestId('sankey-node-channel:2')).toHaveTextContent(
      'Manual disabled'
    )
    expect(screen.getByTestId('sankey-node-group:backup')).toHaveTextContent(
      'Not available'
    )
    expect(screen.getByTestId('sankey-node-model:o3-mini')).toHaveTextContent(
      'Not available'
    )

    // Clicking the 4th-column model node opens drilldown with Not available badge.
    await user.click(screen.getByTestId('sankey-node-model:o3-mini'))
    const modelDrilldown = document.querySelector(
      '[data-slot="upstream-flow-drilldown"]'
    )
    expect(modelDrilldown).not.toBeNull()
    expect(
      within(modelDrilldown as HTMLElement).getByText('Not available')
    ).toBeInTheDocument()

    // Enable "Enabled channels only" -> shows filtered empty state with both recovery buttons.
    await user.click(
      screen.getByRole('switch', { name: 'Enabled channels only' })
    )
    expect(
      await screen.findByText('No matching routes for current filters')
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Include disabled channels' })
    ).toBeInTheDocument()

    // Click Include disabled channels to recover the route view.
    await user.click(
      screen.getByRole('button', { name: 'Include disabled channels' })
    )
    await waitFor(() => {
      expect(screen.getByTestId('mock-vchart')).toHaveAttribute(
        'data-node-count',
        '4'
      )
    })

    // Remove the model chip and test drill-down model click-to-filter -> expands to 4 columns (5 nodes).
    await user.click(
      screen.getByRole('button', { name: 'Remove filter Model: o3-mini' })
    )
    await waitFor(() => {
      expect(screen.getByTestId('mock-vchart')).toHaveAttribute(
        'data-node-count',
        '8'
      )
    })
    await user.click(screen.getByTestId('sankey-node-channel:1'))
    const drilldown = document.querySelector(
      '[data-slot="upstream-flow-drilldown"]'
    )
    expect(drilldown).not.toBeNull()
    const gpt4oMiniBtn = within(drilldown as HTMLElement).getByRole('button', {
      name: /gpt-4o-mini/i,
    })
    expect(gpt4oMiniBtn).toHaveAttribute('aria-pressed', 'false')
    await user.click(gpt4oMiniBtn)
    expect(gpt4oMiniBtn).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => {
      expect(screen.getByTestId('mock-vchart')).toHaveAttribute(
        'data-node-count',
        '5'
      )
    })
    expect(
      screen.getByTestId('sankey-node-model:gpt-4o-mini')
    ).toBeInTheDocument()
  })

  it('auto-expands Quota mode to 4 columns with all matching vendor models and locks the model column switch', async () => {
    const user = userEvent.setup()
    const fixture = buildOverviewFixture()
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/upstream_balance') {
        return { data: { success: true, message: '', data: fixture } }
      }
      if (url === '/api/pricing') {
        return { data: { success: true, data: [], vendors: [] } }
      }
      if (url === '/api/channel' || url === '/api/group/') {
        return { data: { success: true } }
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
                count: 100,
                token_used: 30000,
                quota: 400000,
              },
              {
                channel_id: 1,
                use_group: 'vip',
                model_name: 'gpt-4o-mini',
                count: 50,
                token_used: 10000,
                quota: 100000,
              },
              {
                channel_id: 3,
                use_group: 'vip',
                model_name: 'claude-sonnet-4',
                count: 25,
                token_used: 8000,
                quota: 300000,
              },
            ],
          },
        }
      }
      throw new Error(`Unexpected GET ${url}`)
    })

    renderWithQuery(<UpstreamBalance />)
    await screen.findByTestId('mock-vchart')

    // Select Manufacturer = OpenAI -> Topology expands to 4 columns (Relay A + ch1 + ch2 + default + vip + backup + gpt-4o + gpt-4o-mini + o3-mini = 9 nodes).
    await user.click(
      screen.getByRole('button', { name: 'Filter by manufacturer' })
    )
    await user.click(await screen.findByRole('option', { name: /OpenAI/i }))
    await user.keyboard('{Escape}')

    await waitFor(() => {
      expect(screen.getByTestId('mock-vchart')).toHaveAttribute(
        'data-node-count',
        '9'
      )
    })
    expect(screen.getByTestId('sankey-node-model:o3-mini')).toBeInTheDocument()

    // Switch to Quota mode -> keeps OpenAI filter, auto-expands 4th column with ALL OpenAI models, and locks switch checked & disabled.
    await user.click(screen.getByRole('tab', { name: 'Quota' }))
    await waitFor(() => {
      expect(screen.getByTestId('mock-vchart')).toHaveAttribute(
        'data-node-count',
        '6'
      )
    })
    const showModelSwitch = screen.getByRole('switch', {
      name: 'Show model column',
    })
    expect(showModelSwitch).toBeChecked()
    expect(showModelSwitch).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByTestId('sankey-node-model:gpt-4o')).toBeInTheDocument()
    expect(
      screen.getByTestId('sankey-node-model:gpt-4o-mini')
    ).toBeInTheDocument()
    expect(
      screen.queryByTestId('sankey-node-model:claude-sonnet-4')
    ).not.toBeInTheDocument()
  })

  it('focuses group and channel nodes into 4 columns, composes with vendor filter in one top bar, and persists across Quota mode', async () => {
    const user = userEvent.setup()
    const fixture = buildOverviewFixture()
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/upstream_balance') {
        return { data: { success: true, message: '', data: fixture } }
      }
      if (url === '/api/pricing') {
        return { data: { success: true, data: [], vendors: [] } }
      }
      if (url === '/api/channel' || url === '/api/group/') {
        return { data: { success: true } }
      }
      if (url === '/api/data/flow') {
        return {
          data: {
            success: true,
            data: [
              {
                channel_id: 1,
                use_group: 'vip',
                model_name: 'gpt-4o',
                count: 50,
                token_used: 10000,
                quota: 200000,
              },
              {
                channel_id: 3,
                use_group: 'vip',
                model_name: 'claude-sonnet-4',
                count: 80,
                token_used: 20000,
                quota: 500000,
              },
            ],
          },
        }
      }
      throw new Error(`Unexpected GET ${url}`)
    })

    renderWithQuery(<UpstreamBalance />)
    await screen.findByTestId('mock-vchart')

    // Click group:vip -> isolates & expands to 4 columns (Relay A, Relay B, ch1, ch3, vip, gpt-4o, gpt-4o-mini, claude-sonnet-4, claude-opus-4 = 9 nodes).
    await user.click(screen.getByTestId('sankey-node-group:vip'))
    await waitFor(() => {
      expect(screen.getByTestId('mock-vchart')).toHaveAttribute(
        'data-node-count',
        '9'
      )
    })
    const activeBar = document.querySelector(
      '[data-slot="upstream-flow-active-filters"]'
    )
    expect(activeBar).not.toBeNull()
    expect(
      within(activeBar as HTMLElement).getAllByText(/Group:/i)
    ).toHaveLength(1)
    expect(
      screen.queryByRole('button', { name: 'Clear selection' })
    ).not.toBeInTheDocument()

    // Compose with Manufacturer: Anthropic and Channel focus (channel:3).
    await user.click(
      screen.getByRole('button', { name: 'Filter by manufacturer' })
    )
    await user.click(await screen.findByRole('option', { name: /Anthropic/i }))
    await user.keyboard('{Escape}')

    await user.click(screen.getByTestId('sankey-node-channel:3'))
    await waitFor(() => {
      expect(screen.getByTestId('mock-vchart')).toHaveAttribute(
        'data-node-count',
        '5'
      )
    })
    const updatedBar = document.querySelector(
      '[data-slot="upstream-flow-active-filters"]'
    ) as HTMLElement
    expect(within(updatedBar).getByText('Anthropic')).toBeInTheDocument()
    expect(within(updatedBar).getByText('Relay B Claude')).toBeInTheDocument()
    expect(within(updatedBar).getByText('vip')).toBeInTheDocument()

    // Switch to Quota mode -> keeps focus & auto-expands 4th column, locking Show model column switch.
    await user.click(screen.getByRole('tab', { name: 'Quota' }))
    await waitFor(() => {
      expect(screen.getByTestId('mock-vchart')).toHaveAttribute(
        'data-node-count',
        '4'
      )
    })
    const showModelSwitch = screen.getByRole('switch', {
      name: 'Show model column',
    })
    expect(showModelSwitch).toBeChecked()
    expect(showModelSwitch).toHaveAttribute('aria-disabled', 'true')
    expect(
      screen.getByTestId('sankey-node-model:claude-sonnet-4')
    ).toBeInTheDocument()

    // Clicking the single Clear filters button clears everything at once.
    await user.click(
      within(updatedBar).getByRole('button', { name: 'Clear filters' })
    )
    await waitFor(() => {
      expect(
        document.querySelector('[data-slot="upstream-flow-active-filters"]')
      ).toBeNull()
    })
  })

  it('reverse-infers peer channels and upstreams sharing focused channel groups, allows switching to peers, and links all peer site cards', async () => {
    const user = userEvent.setup()
    const fixture = buildOverviewFixture()
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/upstream_balance') {
        return { data: { success: true, message: '', data: fixture } }
      }
      if (url === '/api/pricing') {
        return { data: { success: true, data: [], vendors: [] } }
      }
      if (url === '/api/channel' || url === '/api/group/') {
        return { data: { success: true } }
      }
      throw new Error(`Unexpected GET ${url}`)
    })

    renderWithQuery(<UpstreamBalance />)
    await screen.findByTestId('mock-vchart')

    // Focus channel:1 (serves default & vip) -> reverse-infers channel:3 (vip peer) and excludes channel:2 (backup).
    await user.click(screen.getByTestId('sankey-node-channel:1'))
    await waitFor(() => {
      expect(screen.getByTestId('sankey-node-channel:3')).toBeInTheDocument()
    })
    expect(
      screen.queryByTestId('sankey-node-channel:2')
    ).not.toBeInTheDocument()
    expect(screen.getByTestId('sankey-node-group:default')).toBeInTheDocument()
    expect(screen.getByTestId('sankey-node-group:vip')).toBeInTheDocument()

    // Top unified bar reports the peer channel count.
    const activeBar = document.querySelector(
      '[data-slot="upstream-flow-active-filters"]'
    ) as HTMLElement
    expect(
      within(activeBar).getByText('+1 peer channel(s) in shared groups')
    ).toBeInTheDocument()

    // Site-card linkage bar includes BOTH Relay A and peer upstream Relay B.
    const linkageBar = document.querySelector(
      '[data-slot="upstream-flow-linkage-bar"]'
    ) as HTMLElement
    expect(
      within(linkageBar).getByRole('button', { name: /Only linked \(2\)/i })
    ).toBeInTheDocument()

    // Drilldown lists clickable peer channel; clicking Relay B Claude switches focus to channel:3 (vip only -> omits default).
    const drilldown = document.querySelector(
      '[data-slot="upstream-flow-drilldown"]'
    ) as HTMLElement
    expect(
      within(drilldown).getByText('Peer channels in shared groups (1)')
    ).toBeInTheDocument()
    await user.click(
      within(drilldown).getByRole('button', { name: /Relay B Claude/i })
    )
    await waitFor(() => {
      expect(
        screen.queryByTestId('sankey-node-group:default')
      ).not.toBeInTheDocument()
    })
    expect(screen.getByTestId('sankey-node-group:vip')).toBeInTheDocument()
    expect(screen.getByTestId('sankey-node-channel:1')).toBeInTheDocument()
    expect(within(activeBar).getByText('Relay B Claude')).toBeInTheDocument()
  })
})
