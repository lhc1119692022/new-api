import { readFileSync } from 'node:fs'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { Route as channelStatusRoute } from '@/routes/_authenticated/channel-status'
import { useAuthStore } from '@/stores/auth-store'

import { GroupStatusPanel } from '../group-status-panel'

const realMetricsFixture = {
  window_hours: 24,
  window_start: 1764000000,
  window_end: 1764086400,
  bucket_seconds: 3600,
  summary: {
    total_groups: 3,
    operational_groups: 2,
    degraded_groups: 1,
    outage_groups: 0,
    idle_groups: 0,
    total_requests: 1280,
    success_rate: 98.5,
    avg_latency_ms: 1180,
    avg_ttft_ms: 480,
    avg_tps: 68.4,
  },
  groups: [
    {
      group: 'default',
      description: 'Default routing pool',
      ratio: 1,
      status: 'operational',
      capabilities: ['text'],
      vendors: ['Anthropic', 'OpenAI'],
      media_only: false,
      metric_focus: 'cache_rate',
      enabled_models: 18,
      has_active_channels: true,
      request_count: 1000,
      success_count: 996,
      success_rate: 99.6,
      avg_latency_ms: 1100,
      avg_ttft_ms: 450,
      avg_tps: 71.2,
      cache_hit_rate: 42.8,
      series: [
        {
          ts: 1764082800,
          request_count: 500,
          success_count: 498,
          success_rate: 99.6,
          avg_latency_ms: 1120,
          avg_ttft_ms: 460,
          avg_tps: 70.4,
        },
        {
          ts: 1764086400,
          request_count: 500,
          success_count: 498,
          success_rate: 99.6,
          avg_latency_ms: 1080,
          avg_ttft_ms: 440,
          avg_tps: 72.0,
        },
      ],
      top_models: [
        {
          model_name: 'claude-sonnet-4-5',
          model_kind: 'text',
          metric_focus: 'cache_rate',
          request_count: 620,
          success_count: 618,
          success_rate: 99.68,
          avg_latency_ms: 1200,
          avg_ttft_ms: 470,
          avg_tps: 74.5,
          cache_hit_rate: 46.2,
        },
      ],
      recent_probe: {
        last_tested_at: 1764086000,
        tested_model: 'gpt-4o-mini',
        success: true,
        latency_ms: 340,
        recent_samples: 8,
        recent_success_rate: 100,
        recent_models: ['gpt-4o-mini', 'claude-sonnet-4-5'],
      },
    },
    {
      group: 'media-studio',
      description: 'Image and video generation pool',
      ratio: 1,
      status: 'operational',
      capabilities: ['image', 'video'],
      vendors: ['OpenAI'],
      media_only: true,
      metric_focus: 'duration',
      enabled_models: 5,
      has_active_channels: true,
      request_count: 80,
      success_count: 79,
      success_rate: 98.75,
      avg_latency_ms: 18400,
      last_latency_ms: 14200,
      last_sample_at: 1764086350,
      avg_ttft_ms: 0,
      avg_tps: 0,
      series: [
        {
          ts: 1764086400,
          request_count: 80,
          success_count: 79,
          success_rate: 98.75,
          avg_latency_ms: 18400,
          avg_ttft_ms: 0,
          avg_tps: 0,
        },
      ],
      top_models: [
        {
          model_name: 'sora-2',
          model_kind: 'video',
          metric_focus: 'duration',
          request_count: 50,
          success_count: 49,
          success_rate: 98.0,
          avg_latency_ms: 24500,
          avg_ttft_ms: 0,
          avg_tps: 0,
        },
      ],
    },
    {
      group: 'vip',
      description: 'Priority route',
      ratio: 1.5,
      status: 'degraded',
      capabilities: ['text'],
      vendors: ['Anthropic'],
      media_only: false,
      metric_focus: 'cache_rate',
      enabled_models: 6,
      has_active_channels: true,
      request_count: 200,
      success_count: 186,
      success_rate: 93.0,
      avg_latency_ms: 1580,
      avg_ttft_ms: 630,
      avg_tps: 54.4,
      cache_hit_rate: 19.5,
      series: [
        {
          ts: 1764086400,
          request_count: 200,
          success_count: 186,
          success_rate: 93.0,
          avg_latency_ms: 1580,
          avg_ttft_ms: 630,
          avg_tps: 54.4,
        },
      ],
      top_models: [],
    },
  ],
  vendors: [
    { name: 'Anthropic', icon: 'Claude.Color' },
    { name: 'OpenAI', icon: 'OpenAI' },
  ],
}

let client: QueryClient

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
  client?.clear()
})

async function renderAt(
  path: string,
  withUptime = false,
  metricsOverride?: Record<string, unknown>,
  compact = false
) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(['status'], { uptime_kuma_enabled: true })
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/perf-metrics/groups') {
      return {
        data: {
          success: true,
          data: metricsOverride
            ? { ...realMetricsFixture, ...metricsOverride }
            : realMetricsFixture,
        },
      }
    }
    return {
      data: {
        success: true,
        data: withUptime
          ? [
              {
                categoryName: 'LA Probe VPS',
                monitors: [
                  {
                    name: 'us.magirouter.com',
                    group: 'Gateway',
                    status: 1,
                    uptime: 0.9995,
                    uptimeKnown: true,
                    latencyMs: 42,
                  },
                ],
              },
            ]
          : [],
      },
    }
  })

  const root = createRootRoute()
  const overview = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => <GroupStatusPanel compact={compact} />,
  })
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const status = createRoute({
    getParentRoute: () => auth,
    path: 'channel-status',
    component: channelStatusRoute.options.component,
    validateSearch: channelStatusRoute.options.validateSearch,
  })
  const router = createRouter({
    routeTree: root.addChildren([overview, auth.addChildren([status])]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return { get }
}

describe('channel status real-request metrics', () => {
  it('defaults to list rows and preserves the filtered groups and details across view switches', async () => {
    const user = userEvent.setup()
    const { get } = await renderAt('/channel-status')
    const list = await screen.findByRole('button', { name: 'List view' })
    const cards = screen.getByRole('button', { name: 'Card view' })
    const groups = screen.getByRole('list', { name: 'Group status' })
    expect(list).toHaveAttribute('aria-pressed', 'true')
    expect(cards).toHaveAttribute('aria-pressed', 'false')
    expect(groups).toHaveClass('channel-groups-list')
    expect(within(groups).getAllByRole('listitem')).toHaveLength(3)
    expect(groups.querySelector('.gm-spark-svg')).toBeNull()

    const search = screen.getByRole('searchbox')
    await user.type(search, 'claude')
    await user.click(cards)
    expect(cards).toHaveAttribute('aria-pressed', 'true')
    expect(groups).toHaveClass('channel-groups-grid')
    expect(groups.querySelector('.gm-card-metrics')).not.toBeNull()
    expect(within(groups).getAllByRole('listitem')).toHaveLength(1)
    expect(within(groups).getByText('default')).toBeVisible()

    await user.click(list)
    expect(list).toHaveAttribute('aria-pressed', 'true')
    expect(search).toHaveValue('claude')
    expect(within(groups).getAllByRole('listitem')).toHaveLength(1)
    expect(get).toHaveBeenCalledTimes(1)
    const row = within(groups).getByRole('button', {
      name: 'View model details for default',
    })
    row.focus()
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('dialog')).toHaveTextContent(
      'claude-sonnet-4-5'
    )
  })

  it('toggles models from the arrow, label, row background and keyboard', async () => {
    const user = userEvent.setup()
    await renderAt('/channel-status')
    const name = 'Model status for default'
    const row = await screen.findByRole('button', { name })
    const arrow = row.querySelector('.gm-chevron')
    expect.assert(arrow)
    await user.click(arrow)
    expect(row).toHaveAttribute('aria-expanded', 'true')
    expect(row).toHaveAttribute(
      'aria-controls',
      screen.getByRole('group', { name }).id
    )
    await user.click(within(row).getByText('default'))
    expect(row).toHaveAttribute('aria-expanded', 'false')
    await user.click(row)
    expect(screen.getByRole('group', { name })).toBeVisible()
    await user.keyboard(' ')
    expect(row).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('group', { name })).not.toBeInTheDocument()
  })

  it('does not toggle models when inspecting a trend bucket or opening the details drawer', async () => {
    const user = userEvent.setup()
    await renderAt('/channel-status')
    const row = await screen.findByRole('button', {
      name: 'Model status for default',
    })
    const trend = within(row).getByRole('img', {
      name: 'Recent request buckets for default',
    })
    await user.click(within(trend).getAllByTitle(/No traffic in bucket/)[0])
    expect(row).toHaveAttribute('aria-expanded', 'false')
    const details = screen.getByRole('button', {
      name: 'View model details for default',
    })
    expect(details).toHaveAttribute('aria-haspopup', 'dialog')
    await user.click(details)
    expect(await screen.findByRole('dialog')).toHaveTextContent(
      'claude-sonnet-4-5'
    )
    expect(row).toHaveAttribute('aria-expanded', 'false')
  })

  it('lets users inspect a card trend before opening details', async () => {
    const user = userEvent.setup()
    await renderAt('/channel-status')
    await user.click(await screen.findByRole('button', { name: 'Card view' }))
    const card = screen.getByRole('button', {
      name: 'View model details for default',
    })
    const trend = within(card).getByRole('img')
    await user.click(within(trend).getAllByTitle(/No traffic in bucket/)[0])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(within(card).getByText('default'))
    expect(await screen.findByRole('dialog')).toHaveTextContent(
      'claude-sonnet-4-5'
    )
  })

  it('shows probes only on group rows and keeps expanded histories independent', async () => {
    const user = userEvent.setup()
    const first = realMetricsFixture.groups[0]
    const { get } = await renderAt('/channel-status', false, {
      model_bucket_seconds: 3600,
      groups: [
        {
          ...first,
          enabled_models: 2,
          recent_probe: { ...first.recent_probe, median_latency_ms: 680 },
          top_models: [
            {
              ...first.top_models[0],
              status: 'degraded',
              series: [
                {
                  ...first.series[0],
                  ts: realMetricsFixture.window_start,
                  success_count: 250,
                  success_rate: 50,
                },
              ],
            },
            {
              model_name: 'idle-text',
              status: 'idle',
              request_count: 0,
              success_count: 0,
              success_rate: 0,
              avg_latency_ms: 0,
              avg_ttft_ms: 0,
              avg_tps: 0,
            },
          ],
        },
        ...realMetricsFixture.groups.slice(1),
      ],
    })
    const groups = await screen.findByRole('list', { name: 'Group status' })
    const toggle = (group: string) =>
      within(groups).getByRole('button', { name: `Model status for ${group}` })
    expect(get).toHaveBeenCalledWith('/api/perf-metrics/groups', {
      params: { hours: 24, include_models: true },
    })
    expect(toggle('default')).toHaveAttribute('aria-expanded', 'false')
    expect(groups).not.toHaveTextContent('Default routing pool')
    expect(within(groups).getByText('Probe')).toBeVisible()
    const probe = toggle('default').querySelector('.gm-probe-info')
    expect(probe).toHaveTextContent('gpt-4o-mini')
    expect(probe).toHaveTextContent('0.34s')
    expect(probe).toHaveAttribute('title', expect.stringContaining('Success'))
    expect(toggle('vip')).toHaveTextContent('Active user traffic')
    expect(toggle('media-studio')).toHaveTextContent('Real user traffic only')
    expect(groups).not.toHaveTextContent('idle-text')
    expect(toggle('media-studio')).toHaveTextContent('18.40s')
    toggle('default').focus()
    await user.keyboard('{Enter}')
    const expanded = within(groups).getByRole('group', {
      name: 'Model status for default',
    })
    expect(toggle('default')).toHaveAttribute('aria-controls', expanded.id)
    expect(expanded).not.toHaveTextContent('gpt-4o-mini')
    expect(expanded.querySelector('.gm-probe-info')).toBeNull()
    expect(expanded).toHaveTextContent('claude-sonnet-4-5')
    expect(expanded).toHaveTextContent('Degraded')
    expect(expanded).toHaveTextContent('Awaiting data')
    expect(expanded).not.toHaveTextContent('0.00%')
    const tracks = within(expanded).getAllByRole('img')
    expect(tracks[0].children).toHaveLength(24)
    expect(tracks[0].firstChild).toHaveAttribute('data-level', 'warning')
    expect(tracks[1].querySelectorAll('[data-level="unknown"]')).toHaveLength(
      24
    )
    await user.click(toggle('vip'))
    expect(toggle('default')).toHaveAttribute('aria-expanded', 'true')
    expect(toggle('vip')).toHaveAttribute('aria-expanded', 'true')
    expect(groups).toHaveTextContent('No real user model samples')
    await user.click(toggle('vip'))
    expect(toggle('vip')).toHaveAttribute('aria-expanded', 'false')
    await user.click(screen.getByRole('button', { name: 'Expand all models' }))
    expect(toggle('media-studio')).toHaveAttribute('aria-expanded', 'true')
    await user.click(
      screen.getByRole('button', { name: 'Collapse all models' })
    )
    expect(groups).not.toHaveTextContent('idle-text')
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('distinguishes failed and missing probes without adding any requests', async () => {
    const [first, , vip] = realMetricsFixture.groups
    await renderAt('/channel-status', false, {
      groups: [
        {
          ...first,
          recent_probe: { ...first.recent_probe, success: false },
          request_count: 0,
          series: [],
        },
        { ...vip, request_count: 0, series: [] },
      ],
    })
    const groups = await screen.findByRole('list', { name: 'Group status' })
    const [failed, idle] = groups.querySelectorAll('.group-monitor-row')
    expect(failed.querySelector('.gm-probe-info')).toHaveTextContent('Failed')
    expect(failed.querySelector('.gm-requests')).toHaveTextContent('0')
    expect(idle.querySelector('.gm-probe-info')).toHaveTextContent('—')
  })

  it('fits list and drawer histories to their widths without splitting model readings', async () => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(
      function (this: Element) {
        if (!this.matches('.gm-probe-track')) return 0
        return this.closest('.gm-drawer-body') ? 535 : 240
      }
    )
    const user = userEvent.setup()
    const first = realMetricsFixture.groups[0]
    await renderAt('/channel-status', false, {
      bucket_seconds: 900,
      model_bucket_seconds: 3600,
      groups: [
        {
          ...first,
          capabilities: ['text', 'image'],
          top_models: [{ ...first.top_models[0], series: [first.series[0]] }],
        },
      ],
    })
    const row = await screen.findByRole('button', {
      name: 'Model status for default',
    })
    const expectTrack = (
      container: HTMLElement,
      strokes: number,
      periods: number
    ) => {
      const track = within(container).getByRole('img')
      expect(track.querySelectorAll('.gm-probe-bar')).toHaveLength(strokes)
      expect(track.querySelectorAll('.gm-probe-period')).toHaveLength(periods)
      expect(track.querySelectorAll('[title*="498/500"]')).toHaveLength(1)
    }
    expectTrack(row, 48, 48)
    await user.click(row)
    expectTrack(
      screen.getByRole('group', { name: 'Model status for default' }),
      48,
      24
    )
    await user.click(screen.getByRole('button', { name: 'Card view' }))
    const card = screen.getByRole('button', {
      name: 'View model details for default',
    })
    await user.click(card)
    expectTrack(await screen.findByRole('dialog'), 107, 96)
    await user.keyboard('{Escape}')
    await user.click(
      screen.getByRole('button', { name: /Reasoning generation/ })
    )
    await user.click(card)
    expectTrack(await screen.findByRole('dialog'), 107, 24)
  })

  it('uses a flat summary, slim history cells and two inline metric rows per card', async () => {
    await renderAt('/channel-status', false, {
      groups: [{ ...realMetricsFixture.groups[0], avg_tps: 184.5 }],
    })
    const groups = await screen.findByRole('list', { name: 'Group status' })
    const styles = readFileSync('src/styles/overview-publication.css', 'utf8')
    render(<style>{styles}</style>)
    const summary = screen.getByRole('button', { name: /^Monitored groups/ })
    expect(getComputedStyle(summary).backgroundColor).toBe('rgba(0, 0, 0, 0)')
    expect(getComputedStyle(groups).boxShadow || 'none').toBe('none')
    expect(groups.querySelector('.gm-rate-line')).toBeNull()
    expect(within(groups).getByText('Healthy')).toBeVisible()
    expect(within(groups).getByText('99.60%').children).toHaveLength(0)
    await userEvent.click(screen.getByRole('button', { name: 'Card view' }))
    const card = within(groups).getByRole('button', {
      name: 'View model details for default',
    })
    expect(groups).toHaveClass('flat-grid', 'is-cells')
    expect(getComputedStyle(card).boxShadow || 'none').toBe('none')
    const lines = card.querySelectorAll('.gm-metric-line')
    expect(lines).toHaveLength(2)
    for (const line of lines) {
      expect(line.children).toHaveLength(3)
      expect(getComputedStyle(line).whiteSpace).toBe('nowrap')
    }
    expect(lines[0]).toHaveTextContent('184.5 t/s')
    expect(lines[1]).toHaveTextContent('42.8%')
    const [bar] = card.querySelectorAll('.gm-probe-bar')
    expect(getComputedStyle(bar).borderRadius).toMatch(/^0(px)?$/)
    expect(getComputedStyle(bar).flexGrow).toBe('0')
  })

  it('uses inference latency in all tasks and scopes mixed groups by model including audio', async () => {
    const user = userEvent.setup()
    const [text, media] = realMetricsFixture.groups
    const model = (
      kind: string,
      count: number,
      success: number,
      ms: number
    ) => {
      const sample = {
        request_count: count,
        success_count: success,
        success_rate: count ? (success * 100) / count : 0,
        avg_latency_ms: ms,
        avg_ttft_ms: kind === 'text' ? 350 : 0,
        avg_tps: kind === 'text' ? 52 : 0,
      }
      return {
        ...sample,
        model_name: `studio-${kind}`,
        model_kind: kind,
        metric_focus: kind === 'text' ? 'cache_rate' : 'duration',
        status: count === success ? 'operational' : 'degraded',
        series: count
          ? [{ ...sample, ts: realMetricsFixture.window_start }]
          : [],
      }
    }
    const mixed = {
      ...text,
      group: 'studio',
      capabilities: ['text', 'image', 'video', 'audio'],
      enabled_models: 4,
      request_count: 21,
      success_count: 17,
      avg_latency_ms: 24667,
      top_models: [
        model('text', 10, 10, 1000),
        model('image', 4, 3, 20000),
        model('video', 5, 3, 84000),
        model('audio', 2, 1, 4000),
      ],
    }
    const { get } = await renderAt('/channel-status', false, {
      groups: [
        mixed,
        {
          ...text,
          group: 'reasoning',
          request_count: 30,
          success_count: 30,
          avg_latency_ms: 2000,
        },
        {
          ...media,
          group: 'cinema',
          capabilities: ['video'],
          request_count: 5,
          success_count: 5,
          avg_latency_ms: 120000,
        },
      ],
    })
    const header = await screen.findByRole('region', { name: 'Group health' })
    const summary = within(header)
    expect(summary.getByText('Avg inference latency')).toBeVisible()
    expect(summary.getByText('1.75s')).toBeVisible()
    expect(summary.getByText('92.86%')).toBeVisible()
    const capability = (name: RegExp) => screen.getByRole('button', { name })
    for (const [name, time, rate] of [
      [/Image Generation/, '20.00s', '75.00%'],
      [/Video Generation/, '102.00s', '80.00%'],
      [/Audio generation/, '4.00s', '50.00%'],
    ] as const) {
      await user.click(capability(name))
      expect(summary.getByText(time)).toBeVisible()
      expect(summary.getByText(rate)).toBeVisible()
      expect(header).not.toHaveTextContent(/Throughput|TTFT/)
      expect(screen.queryByText('Throughput')).not.toBeInTheDocument()
      expect(header.querySelector('.gm-probe-bar')).toHaveAttribute(
        'data-level',
        'warning'
      )
      await user.click(capability(name))
    }
    await user.click(capability(/Audio generation/))
    await user.click(capability(/Model status for studio/))
    expect(screen.getByText('studio-audio')).toBeVisible()
    expect(screen.queryByText('studio-video')).not.toBeInTheDocument()
    await user.click(capability(/Image Generation/))
    expect(summary.getByText('14.67s')).toBeVisible()
    expect(summary.getByText('66.67%')).toBeVisible()
    await user.click(capability(/^Reset$/))
    expect(summary.getByText('1.75s')).toBeVisible()
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('renders real-request cards with cache rate for token groups, avg duration for media groups, and opens slide-over detail drawer on click', async () => {
    useAuthStore
      .getState()
      .auth.setUser({ id: 2, username: 'admin', role: ROLE.ADMIN })
    await renderAt('/channel-status', true)
    await userEvent.click(
      await screen.findByRole('button', { name: 'Card view' })
    )

    expect(await screen.findByText('default')).toBeVisible()
    expect(screen.getByText('99.60%')).toBeVisible()
    expect(screen.getByText('0.45s')).toBeVisible()
    expect(screen.getByText('42.8%')).toBeVisible()
    expect(screen.getByTitle('gpt-4o-mini · 0.34s')).toHaveTextContent('0.34s')
    expect(screen.getByText('media-studio')).toBeVisible()
    expect(screen.getByText('Live requests')).toBeVisible()
    expect(screen.getByText('18.40s')).toBeVisible()
    expect(screen.getByText('us.magirouter.com')).toBeVisible()

    // Click the card to open the slide-over detail drawer
    await userEvent.click(
      screen.getByRole('button', { name: 'View model details for default' })
    )
    expect(await screen.findByText('Model details (1)')).toBeVisible()
    expect(
      screen.getAllByText('claude-sonnet-4-5').length
    ).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('46.2%')).toBeVisible()

    // Close drawer then test status filtering
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: /^Degraded$/ }))
    expect(screen.getByText('vip')).toBeVisible()
    expect(screen.queryByText('default')).not.toBeInTheDocument()

    // Reset and test Model-Plaza-style capability filtering
    await userEvent.click(screen.getByRole('button', { name: /^Reset$/ }))
    await userEvent.click(
      screen.getByRole('button', { name: /Video Generation/ })
    )
    expect(screen.getByText('media-studio')).toBeVisible()
    expect(screen.queryByText('default')).not.toBeInTheDocument()
    expect(screen.queryByText('vip')).not.toBeInTheDocument()

    // Reset back to all capabilities
    await userEvent.click(screen.getByRole('button', { name: /^Reset$/ }))
    expect(screen.getByText('default')).toBeVisible()
    expect(screen.getByText('media-studio')).toBeVisible()
  })

  it('shows real-request group summary rows in overview GroupStatusPanel without Uptime Kuma', async () => {
    await renderAt('/', false)
    const defaultRow = await screen.findByRole('link', { name: /default/ })
    expect(defaultRow).toHaveTextContent('99.60%')
    expect(defaultRow).toHaveAttribute('href', '/channel-status?group=default')
  })

  it('shows first-token time and health beside the real group name without a success rate', async () => {
    await renderAt('/', false, undefined, true)
    const defaultRow = await screen.findByRole('link', { name: /default/ })
    expect(defaultRow).toHaveAttribute('data-compact', 'true')
    expect(defaultRow).toHaveTextContent('Operational')
    expect(within(defaultRow).getByText('TTFT 450ms')).toBeVisible()
    expect(defaultRow).not.toHaveTextContent(/%|1x/)
    const mediaRow = screen.getByRole('link', { name: /media-studio/ })
    expect(mediaRow).toHaveTextContent('Operational')
    expect(mediaRow).not.toHaveTextContent(/TTFT|18\.40s|%/)
    expect(within(defaultRow).getByText('default')).toHaveAttribute(
      'title',
      'default'
    )
    expect(defaultRow).toHaveAttribute('href', '/channel-status?group=default')
  })

  it('distinguishes missing first-token samples from the measured probe latency', async () => {
    const group = realMetricsFixture.groups[0]
    await renderAt(
      '/',
      false,
      {
        groups: [
          { ...group, request_count: 0, avg_ttft_ms: 0, status: 'idle' },
        ],
      },
      true
    )
    const row = await screen.findByRole('link', { name: /default/ })
    expect(row).toHaveTextContent('TTFT —')
    expect(row).toHaveTextContent('Awaiting data')
    expect(row).not.toHaveTextContent(/340ms|0ms|%/)
  })

  it('hides group reorder controls for non-admin users', async () => {
    useAuthStore
      .getState()
      .auth.setUser({ id: 7, username: 'member', role: ROLE.USER })

    await renderAt('/channel-status')
    expect(await screen.findByText('default')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Reorder groups' })
    ).not.toBeInTheDocument()
  })

  it('lets administrators reorder group rows, save to server, and render the updated order', async () => {
    useAuthStore
      .getState()
      .auth.setUser({ id: 2, username: 'admin', role: ROLE.ADMIN })
    const user = userEvent.setup()

    let currentGroups = [...realMetricsFixture.groups]
    let currentCustomOrder: string[] | undefined

    client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    client.setQueryData(['status'], { uptime_kuma_enabled: true })
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/perf-metrics/groups') {
        return {
          data: {
            success: true,
            data: {
              ...realMetricsFixture,
              groups: currentGroups,
              custom_order: currentCustomOrder,
            },
          },
        }
      }
      return { data: { success: true, data: [] } }
    })
    const putSpy = vi
      .spyOn(api, 'put')
      .mockImplementation(async (_url, body) => {
        const payload = body as { groups: string[] }
        currentCustomOrder =
          payload.groups.length > 0 ? payload.groups : undefined
        const byName = new Map(
          realMetricsFixture.groups.map((item) => [item.group, item])
        )
        currentGroups = payload.groups
          .map((name) => byName.get(name))
          .filter(
            (item): item is NonNullable<typeof item> => item !== undefined
          )
        return {
          data: { success: true, data: { groups: payload.groups } },
        }
      })

    const root = createRootRoute()
    const auth = createRoute({
      getParentRoute: () => root,
      id: '_authenticated',
    })
    const status = createRoute({
      getParentRoute: () => auth,
      path: 'channel-status',
      component: channelStatusRoute.options.component,
      validateSearch: channelStatusRoute.options.validateSearch,
    })
    const router = createRouter({
      routeTree: root.addChildren([auth.addChildren([status])]),
      history: createMemoryHistory({ initialEntries: ['/channel-status'] }),
    })
    await router.load()
    render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    )

    expect(await screen.findByText('default')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Reorder groups' }))

    const orderList = screen.getByRole('list', {
      name: 'Channel group order',
    })
    expect(orderList).toHaveClass('ch-reorder-list')
    expect(orderList).not.toHaveClass('channel-groups-grid')
    const rows = within(orderList).getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent('Default routing pool')
    expect(rows[0]).toHaveTextContent('Healthy')
    expect(rows[0]).not.toHaveClass('group-monitor-card')
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()

    await user.click(
      within(orderList).getByRole('button', { name: 'Move vip to top' })
    )

    const itemsAfterPin = within(orderList).getAllByRole('listitem')
    expect(itemsAfterPin[0]).toHaveTextContent('vip')
    expect(itemsAfterPin[1]).toHaveTextContent('default')
    expect(itemsAfterPin[2]).toHaveTextContent('media-studio')

    const dataTransfer = {
      effectAllowed: 'move',
      dropEffect: 'move',
      setData: vi.fn(),
    }
    fireEvent.dragStart(itemsAfterPin[2], { dataTransfer })
    fireEvent.dragOver(itemsAfterPin[1], { dataTransfer })
    fireEvent.drop(itemsAfterPin[1], { dataTransfer })
    fireEvent.dragEnd(itemsAfterPin[2], { dataTransfer })

    const itemsAfterDrag = within(orderList).getAllByRole('listitem')
    expect(itemsAfterDrag[0]).toHaveTextContent('vip')
    expect(itemsAfterDrag[1]).toHaveTextContent('media-studio')
    expect(itemsAfterDrag[2]).toHaveTextContent('default')

    const defaultHandle = within(orderList).getByRole('button', {
      name: 'Drag default to reorder',
    })
    defaultHandle.focus()
    await user.keyboard('{ArrowUp}')
    expect(
      within(orderList)
        .getAllByRole('listitem')
        .map((el) => el.textContent)
    ).toEqual([
      expect.stringContaining('vip'),
      expect.stringContaining('default'),
      expect.stringContaining('media-studio'),
    ])
    await user.keyboard('{ArrowDown}')

    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith('/api/perf-metrics/groups/order', {
        groups: ['vip', 'media-studio', 'default'],
      })
    })

    await waitFor(() => {
      expect(
        screen.queryByRole('list', { name: 'Channel group order' })
      ).not.toBeInTheDocument()
    })

    const cardLabels = screen
      .getAllByRole('button', { name: /^View model details for / })
      .map((el) => el.getAttribute('aria-label'))
    expect(cardLabels).toEqual([
      'View model details for vip',
      'View model details for media-studio',
      'View model details for default',
    ])
  })

  it('lets administrators reset a custom order back to default and supports cancel/error recovery', async () => {
    useAuthStore
      .getState()
      .auth.setUser({ id: 1, username: 'root', role: ROLE.SUPER_ADMIN })
    const user = userEvent.setup()

    const customGroups = [
      realMetricsFixture.groups[2],
      realMetricsFixture.groups[1],
      realMetricsFixture.groups[0],
    ]
    await renderAt('/channel-status', false, {
      groups: customGroups,
      custom_order: ['vip', 'media-studio', 'default'],
    })

    expect(await screen.findByText('vip')).toBeVisible()
    const putSpy = vi
      .spyOn(api, 'put')
      .mockRejectedValueOnce(new Error('network error'))
      .mockResolvedValueOnce({ data: { success: true, data: { groups: [] } } })

    await user.click(screen.getByRole('button', { name: 'Reorder groups' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(
      screen.queryByRole('list', { name: 'Channel group order' })
    ).not.toBeInTheDocument()
    expect(putSpy).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Reorder groups' }))
    const orderList = screen.getByRole('list', {
      name: 'Channel group order',
    })
    await user.click(screen.getByRole('button', { name: 'Reset to default' }))

    const resetItems = within(orderList).getAllByRole('listitem')
    expect(resetItems[0]).toHaveTextContent('default')
    expect(resetItems[1]).toHaveTextContent('vip')
    expect(resetItems[2]).toHaveTextContent('media-studio')

    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledTimes(1)
    })
    expect(
      screen.getByRole('list', { name: 'Channel group order' })
    ).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(putSpy).toHaveBeenLastCalledWith(
        '/api/perf-metrics/groups/order',
        {
          groups: [],
        }
      )
    })
  })

  it('displays TTFT for active LLM groups and median Probe latency for idle groups in GroupStatusPanel', async () => {
    await renderAt('/', false, {
      groups: [
        ...realMetricsFixture.groups,
        {
          group: 'idle-probe-only',
          description: 'Idle standby route',
          ratio: 1,
          status: 'operational',
          capabilities: ['text'],
          media_only: false,
          metric_focus: 'cache_rate',
          enabled_models: 2,
          has_active_channels: true,
          request_count: 0,
          success_count: 0,
          success_rate: 0,
          avg_latency_ms: 0,
          avg_ttft_ms: 0,
          avg_tps: 0,
          series: [],
          top_models: [],
          recent_probe: {
            last_tested_at: 1764086000,
            tested_model: 'gpt-mini',
            success: true,
            latency_ms: 9200,
            median_latency_ms: 680,
            recent_samples: 5,
            recent_success_rate: 100,
          },
        },
      ],
    })

    const defaultRow = await screen.findByRole('link', { name: /default/ })
    expect(defaultRow).toHaveTextContent('TTFT 450 ms')

    const mediaRow = screen.getByRole('link', { name: /media-studio/ })
    expect(mediaRow).toHaveTextContent('18,400 ms')
    expect(mediaRow).not.toHaveTextContent('TTFT')

    const idleRow = screen.getByRole('link', { name: /idle-probe-only/ })
    expect(idleRow).toHaveTextContent('Probe 680 ms')
  })

  it('keeps showing cache hit rate instead of avg duration for text reasoning groups without prompt-token cache samples', async () => {
    const user = userEvent.setup()
    await renderAt('/channel-status', false, {
      groups: [
        {
          group: 'gpt-plus-mix',
          description: 'Plus/Pro mixed pool',
          ratio: 0.09,
          status: 'operational',
          capabilities: ['text'],
          vendors: ['OpenAI'],
          media_only: false,
          metric_focus: 'duration',
          enabled_models: 6,
          has_active_channels: true,
          request_count: 14,
          success_count: 11,
          success_rate: 78.57,
          avg_latency_ms: 7210,
          avg_ttft_ms: 0,
          avg_tps: 0,
          series: [],
          top_models: [
            {
              model_name: 'gpt-6.2-sol',
              model_kind: 'text',
              metric_focus: 'duration',
              request_count: 14,
              success_count: 11,
              success_rate: 78.57,
              avg_latency_ms: 7210,
              avg_ttft_ms: 0,
              avg_tps: 0,
            },
          ],
        },
        realMetricsFixture.groups[1],
      ],
    })

    await user.click(await screen.findByRole('button', { name: 'Card view' }))
    const textCard = await screen.findByRole('button', {
      name: 'View model details for gpt-plus-mix',
    })
    expect(within(textCard).getByTitle('Cache hit rate')).toBeVisible()
    expect(within(textCard).queryByText('Avg duration')).not.toBeInTheDocument()
    expect(within(textCard).queryByText('7.21s')).not.toBeInTheDocument()

    const mediaCard = screen.getByRole('button', {
      name: 'View model details for media-studio',
    })
    expect(within(mediaCard).getByText('Latest')).toBeVisible()
    expect(within(mediaCard).getByText('14.20s')).toBeVisible()
    expect(within(mediaCard).getByTitle('Success rate')).toBeVisible()
    expect(within(mediaCard).getByText('98.75%')).toBeVisible()
    expect(within(mediaCard).getByText('Avg')).toBeVisible()
    expect(within(mediaCard).getByText('18.40s')).toBeVisible()
    expect(within(mediaCard).getByLabelText('Valid samples')).toBeVisible()
    expect(within(mediaCard).getByText('80')).toBeVisible()
    expect(within(mediaCard).getByText('Last sample')).toBeVisible()
    expect(within(mediaCard).getByText('Source')).toBeVisible()
    expect(within(mediaCard).getByText('Live requests')).toBeVisible()
    expect(within(mediaCard).queryByTitle('Throughput')).not.toBeInTheDocument()
    expect(
      within(mediaCard).queryByTitle('First token')
    ).not.toBeInTheDocument()

    await user.click(textCard)
    const drawer = await screen.findByRole('dialog')
    expect(within(drawer).getAllByText('Cache hit rate')).toHaveLength(2)
    expect(
      within(drawer).queryByText('Real user traffic only')
    ).not.toBeInTheDocument()
  })

  it('shows dashes for idle media-only groups without real-request samples', async () => {
    await renderAt('/channel-status', false, {
      groups: [
        {
          group: 'image-idle',
          description: 'Idle image pool',
          ratio: 1,
          status: 'idle',
          capabilities: ['image'],
          media_only: true,
          metric_focus: 'duration',
          enabled_models: 4,
          has_active_channels: true,
          request_count: 0,
          success_count: 0,
          success_rate: 0,
          avg_latency_ms: 0,
          avg_ttft_ms: 0,
          avg_tps: 0,
          series: [],
          top_models: [],
        },
      ],
    })

    await userEvent.click(
      await screen.findByRole('button', { name: 'Card view' })
    )
    const idleMediaCard = await screen.findByRole('button', {
      name: 'View model details for image-idle',
    })
    expect(within(idleMediaCard).getByText('Latest')).toBeVisible()
    expect(within(idleMediaCard).getByTitle('Success rate')).toBeVisible()
    expect(within(idleMediaCard).getByText('Avg')).toBeVisible()
    expect(within(idleMediaCard).getByText('Last sample')).toBeVisible()
    expect(within(idleMediaCard).getAllByText('—')).toHaveLength(4)
  })

  it('filters channel status groups and summary metrics by manufacturer and combines with status filters', async () => {
    const user = userEvent.setup()
    await renderAt('/channel-status', false)

    expect(await screen.findByText('default')).toBeVisible()
    expect(screen.getByText('media-studio')).toBeVisible()
    expect(screen.getByText('vip')).toBeVisible()

    const vendorTrigger = screen.getByRole('combobox', {
      name: 'Filter by manufacturer',
    })
    await user.click(vendorTrigger)

    const anthropicOption = await screen.findByRole('option', {
      name: /Anthropic/,
    })
    await user.click(anthropicOption)

    expect(screen.getByText('default')).toBeVisible()
    expect(screen.getByText('vip')).toBeVisible()
    expect(screen.queryByText('media-studio')).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /Monitored groups/ })
    ).toHaveTextContent('2')

    await user.click(screen.getByRole('button', { name: /^Degraded$/ }))
    expect(screen.getByText('vip')).toBeVisible()
    expect(screen.queryByText('default')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /^Reset$/ }))
    expect(screen.getByText('default')).toBeVisible()
    expect(screen.getByText('media-studio')).toBeVisible()
    expect(screen.getByText('vip')).toBeVisible()
    expect(vendorTrigger).toHaveTextContent('All manufacturers')
  })

  it('hides external probes from regular users on channel status and never queries /api/uptime/status on load or refresh', async () => {
    const user = userEvent.setup()
    useAuthStore
      .getState()
      .auth.setUser({ id: 7, username: 'member', role: ROLE.USER })

    const { get } = await renderAt('/channel-status', true)
    client.setQueryData(
      ['uptime-status'],
      [
        {
          categoryName: 'LA Probe VPS',
          monitors: [
            {
              name: 'us.magirouter.com',
              group: 'Gateway',
              status: 1,
              uptime: 0.9995,
              uptimeKnown: true,
              latencyMs: 42,
            },
          ],
        },
      ]
    )

    expect(await screen.findByText('default')).toBeVisible()
    expect(screen.queryByText('External probes')).not.toBeInTheDocument()
    expect(screen.queryByText('LA Probe VPS')).not.toBeInTheDocument()
    expect(screen.queryByText('us.magirouter.com')).not.toBeInTheDocument()
    expect(get).not.toHaveBeenCalledWith('/api/uptime/status')

    await user.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => {
      expect(
        get.mock.calls.filter(([url]) => url === '/api/perf-metrics/groups')
      ).toHaveLength(2)
    })
    expect(get).not.toHaveBeenCalledWith('/api/uptime/status')
  })

  it('hides external probes from regular users in overview GroupStatusPanel while keeping them visible to administrators', async () => {
    useAuthStore
      .getState()
      .auth.setUser({ id: 7, username: 'member', role: ROLE.USER })

    const regularView = await renderAt('/', true)
    expect(await screen.findByRole('link', { name: /default/ })).toBeVisible()
    expect(screen.queryByText('LA Probe VPS')).not.toBeInTheDocument()
    expect(regularView.get).not.toHaveBeenCalledWith('/api/uptime/status')

    cleanup()
    vi.restoreAllMocks()
    client.clear()

    useAuthStore
      .getState()
      .auth.setUser({ id: 2, username: 'admin', role: ROLE.ADMIN })
    const adminView = await renderAt('/', true)
    expect(await screen.findByRole('link', { name: /default/ })).toBeVisible()
    expect(
      await screen.findByRole('link', { name: /LA Probe VPS/ })
    ).toBeVisible()
    expect(adminView.get).toHaveBeenCalledWith('/api/uptime/status')
  })

  it('shows error state instead of stalling on loading when real metrics fail for regular users', async () => {
    const user = userEvent.setup()
    useAuthStore
      .getState()
      .auth.setUser({ id: 7, username: 'member', role: ROLE.USER })

    client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(['status'], { uptime_kuma_enabled: true })
    const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/perf-metrics/groups') {
        throw new Error('metrics unavailable')
      }
      return { data: { success: true, data: [] } }
    })

    const root = createRootRoute()
    const overview = createRoute({
      getParentRoute: () => root,
      path: '/',
      component: GroupStatusPanel,
    })
    const router = createRouter({
      routeTree: root.addChildren([overview]),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    })
    await router.load()
    render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    )

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load')
    expect(get).not.toHaveBeenCalledWith('/api/uptime/status')

    await user.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => {
      expect(
        get.mock.calls.filter(([url]) => url === '/api/perf-metrics/groups')
      ).toHaveLength(2)
    })
    expect(get).not.toHaveBeenCalledWith('/api/uptime/status')
  })
})
