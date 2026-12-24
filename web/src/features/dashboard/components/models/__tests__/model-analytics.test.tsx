import { readFileSync } from 'node:fs'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'

import type { buildQueryParams } from '@/features/dashboard/lib/filters'
import { api } from '@/lib/api'
import { Route as dashboardRoute } from '@/routes/_authenticated/dashboard/$section'
import { Route as analyticsRoute } from '@/routes/_authenticated/model-analytics'
import { useAnalyticsStore } from '@/stores/analytics-store'
import { useAuthStore } from '@/stores/auth-store'

vi.mock('@visactor/react-vchart', () => ({ VChart: () => null }))
vi.mock('@visactor/vchart', () => ({
  ThemeManager: { setCurrentTheme: vi.fn() },
}))

type ReportParams = ReturnType<typeof buildQueryParams>

const now = new Date(2026, 6, 14, 10, 25).getTime() / 1000
const midnight = new Date(2026, 6, 14).getTime() / 1000
const usage = [
  {
    model_name: 'small/free',
    created_at: now - 4000,
    count: 3,
    quota: 0,
    token_used: 80,
    cache_read_tokens: 20,
    cache_creation_tokens: 5,
  },
  {
    model_name: 'small/free',
    created_at: now - 8000,
    count: 2,
    quota: 0,
    token_used: 20,
    cache_read_tokens: 10,
    cache_creation_tokens: 2,
  },
  {
    model_name: 'large-paid',
    created_at: now - 4000,
    count: 6,
    quota: 500000,
    token_used: 150,
  },
]
let client: QueryClient

async function openModels(
  role = 1,
  failure = false,
  path = '/model-analytics',
  maxDays = 90
) {
  useAuthStore
    .getState()
    .auth.setUser({ id: 31, username: 'report-reader', role })
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const request = vi
    .spyOn(api, 'get')
    .mockImplementation(async (url, config) => {
      if (url === '/api/status') {
        return {
          data: { success: true, data: { log_max_range_days: maxDays } },
        }
      }
      const params = config?.params as ReportParams
      if (
        role === 1 &&
        params.end_timestamp - params.start_timestamp > maxDays * 86400 &&
        params.start_timestamp
      ) {
        return { data: { success: false, message: 'Range too long' } }
      }
      if (url === (role === 1 ? '/api/data/flow/self' : '/api/data/flow')) {
        return { data: { success: true, data: [] } }
      }
      if (url === (role === 1 ? '/api/data/self' : '/api/data')) {
        if (failure) {
          failure = false
          return { data: { success: false, message: 'Unavailable' } }
        }
        const rows = usage.filter(
          (row) =>
            row.created_at >= params.start_timestamp &&
            row.created_at <= params.end_timestamp
        )
        return {
          data: {
            success: true,
            data: rows,
            probes: [
              {
                model_name: 'large-paid',
                created_at: now - 500,
                quota: 125000,
                count: 4,
              },
            ],
          },
        }
      }
      throw new Error(`Unexpected report request: ${url}`)
    })
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const dashboard = createRoute({
    getParentRoute: () => auth,
    path: 'dashboard/$section',
    beforeLoad: dashboardRoute.options.beforeLoad as (context: {
      params: { section: string }
    }) => void,
    component: dashboardRoute.options.component,
  })
  const analytics = createRoute({
    getParentRoute: () => auth,
    path: 'model-analytics',
    component: analyticsRoute.options.component,
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([dashboard, analytics])]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return { request, router }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now * 1000)
})

afterEach(() => {
  cleanup()
  client.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
  useAnalyticsStore.setState(useAnalyticsStore.getInitialState(), true)
  useAuthStore.setState(useAuthStore.getInitialState(), true)
  localStorage.clear()
})

it.each(['/dashboard/models', '/dashboard/users'])(
  'sends a reader visiting %s to the standalone personal report',
  async (path) => {
    const { request, router } = await openModels(1, false, path)
    await screen.findByRole('table', { name: 'Model usage details' })
    expect(router.state.location.pathname).toBe('/model-analytics')
    expect(screen.queryByText(/Probe consumption/)).toBeNull()
    expect(request).toHaveBeenCalledWith('/api/data/self', expect.anything())
    expect(request).not.toHaveBeenCalledWith('/api/data', expect.anything())
  }
)

it.each([
  [1, '/api/data/flow/self'],
  [100, '/api/data/flow'],
] as const)(
  'switches between overview and flow inside the analytics header with role %i',
  async (role, endpoint) => {
    const user = userEvent.setup()
    const { request, router } = await openModels(role)
    await screen.findByRole('table')
    const navigation = () => {
      const heading = screen.getByRole('heading', {
        level: 1,
        name: 'Model Call Analytics',
      })
      const tabs = screen.getByRole('navigation', {
        name: 'Model Call Analytics',
      })
      const header = heading.closest('.console-head-bar')
      expect(header?.querySelector('.console-head-left')).toContainElement(
        heading
      )
      expect(header?.querySelector('.console-head-right')).toContainElement(
        tabs
      )
      return within(tabs)
    }
    expect(navigation().getAllByRole('link')).toHaveLength(2)
    expect(
      navigation().getByRole('link', { current: 'page' })
    ).toHaveTextContent('Overview')
    expect(request).not.toHaveBeenCalledWith(endpoint, expect.anything())
    navigation().getByRole('link', { name: 'Flow' }).focus()
    await user.keyboard('{Enter}')
    expect(await screen.findByText('No flow data available')).toBeVisible()
    expect(router.state.location.pathname).toBe('/dashboard/flow')
    expect(
      navigation().getByRole('link', { current: 'page' })
    ).toHaveTextContent('Flow')
    expect(request).toHaveBeenCalledWith(endpoint, {
      params: {
        start_timestamp: midnight,
        end_timestamp: now,
        default_time: 'hour',
      },
    })
    expect(screen.getByRole('button', { name: 'Filter' })).toBeVisible()
    await user.click(
      screen.getByRole('button', { name: 'Hide sensitive data' })
    )
    expect(
      screen.getByRole('button', { name: 'Show sensitive data' })
    ).toBeVisible()
    await user.click(navigation().getByRole('link', { name: 'Overview' }))
    expect(await screen.findByRole('table')).toBeVisible()
    expect(router.state.location.pathname).toBe('/model-analytics')
  }
)

it('shows an hourly curve with keyboard-readable totals and recalculates them for the selected model', async () => {
  const user = userEvent.setup()
  await openModels()
  await screen.findByRole('table')
  const chart = screen.getByRole('slider', { name: 'Quota consumption trend' })
  expect(chart).toHaveAttribute('aria-valuemax', '11')
  expect(chart.querySelector('path.overview-usage-line')).toHaveAttribute(
    'd',
    expect.stringMatching(/^M.+C/)
  )
  chart.focus()
  await user.keyboard('{End}{ArrowLeft}')
  expect(chart).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('Requests 9')
  )
  await user.click(screen.getByRole('combobox', { name: 'Model' }))
  await user.click(await screen.findByRole('option', { name: /small\/free/ }))
  await user.click(screen.getByRole('button', { name: 'Requests' }))
  const filtered = screen.getByRole('slider', { name: 'Request count trend' })
  filtered.focus()
  await user.keyboard('{End}{ArrowLeft}')
  expect(filtered).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('Requests 3')
  )
  expect(filtered).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('Tokens 80')
  )
})

it('keeps the chosen dates and masking across the two analytics views', async () => {
  const user = userEvent.setup()
  const { request } = await openModels(100)
  await screen.findByRole('table')
  await user.click(screen.getByRole('button', { name: 'Last 7 days' }))
  await screen.findByRole('table')
  await user.click(screen.getByRole('link', { name: 'Flow' }))
  await screen.findByText('No flow data available')
  expect(request).toHaveBeenCalledWith('/api/data/flow', {
    params: {
      start_timestamp: new Date(2026, 6, 8).getTime() / 1000,
      end_timestamp: now,
      default_time: 'day',
    },
  })
  await user.click(screen.getByRole('button', { name: 'Hide sensitive data' }))
  await user.click(screen.getByRole('link', { name: 'Overview' }))
  await screen.findByRole('table')
  expect(
    screen.getByRole('button', { name: 'Last 7 days', pressed: true })
  ).toBeVisible()
  await user.click(screen.getByRole('link', { name: 'Flow' }))
  expect(
    await screen.findByRole('button', { name: 'Show sensitive data' })
  ).toBeVisible()
})

it.each([7, 30])(
  'shows exactly %i local dates ending today for a daily preset',
  async (days) => {
    const user = userEvent.setup()
    const { request } = await openModels()
    await screen.findByRole('table')
    const name = `Last ${days} days`
    await user.click(screen.getByRole('button', { name }))
    const chart = await screen.findByRole('slider')
    expect(screen.getByRole('button', { name, pressed: true })).toBeVisible()
    expect(chart).toHaveAttribute('aria-valuemax', String(days))
    expect(request).toHaveBeenCalledWith('/api/data/self', {
      params: {
        start_timestamp: new Date(2026, 6, 15 - days).getTime() / 1000,
        end_timestamp: now,
        default_time: 'day',
      },
    })
  }
)

it('uses the same bounded personal date windows for overview and flow on a seven-day server', async () => {
  const user = userEvent.setup()
  const { request } = await openModels(1, false, '/model-analytics', 7)
  await screen.findByRole('table')
  await user.click(screen.getByRole('button', { name: 'Last 30 days' }))
  await screen.findByRole('table')
  expect(screen.getByRole('slider')).toHaveAttribute('aria-valuemax', '30')
  await user.click(screen.getByRole('link', { name: 'Flow' }))
  await screen.findByText('No flow data available')
  const ranges = (url: string) =>
    request.mock.calls
      .filter(([path]) => path === url)
      .map(([, config]) => config?.params as ReportParams)
      .filter((params) => params.default_time === 'day')
  const overview = ranges('/api/data/self')
  expect(overview).toHaveLength(5)
  expect(ranges('/api/data/flow/self')).toEqual(overview)
  for (let index = 1; index < overview.length; index++) {
    expect(overview[index].end_timestamp + 1).toBe(
      overview[index - 1].start_timestamp
    )
  }
})

it('transfers the actual first recorded date to flow for an all-time report', async () => {
  const user = userEvent.setup()
  const { request } = await openModels(100)
  await screen.findByRole('table')
  await user.click(screen.getByRole('button', { name: 'All' }))
  await screen.findByRole('table')
  await user.click(screen.getByRole('link', { name: 'Flow' }))
  await screen.findByText('No flow data available')
  expect(request).toHaveBeenCalledWith('/api/data/flow', {
    params: {
      start_timestamp: now - 8000,
      end_timestamp: now,
      default_time: 'week',
    },
  })
})

it('opens the personal report from local midnight and filters its metrics, trend and table together without dropping free models', async () => {
  const user = userEvent.setup()
  const { request } = await openModels()
  const table = await screen.findByRole('table', {
    name: 'Model usage details',
  })
  expect(
    screen.getByRole('heading', { level: 1, name: 'Model Call Analytics' })
  ).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Today (report)', pressed: true })
  ).toBeVisible()
  expect(request).toHaveBeenCalledWith('/api/data/self', {
    params: {
      start_timestamp: midnight,
      end_timestamp: now,
      default_time: 'hour',
    },
  })
  expect(within(table).getAllByRole('row')).toHaveLength(3)
  expect(
    within(table).getByRole('link', { name: 'small/free' })
  ).toHaveAttribute('href', '/pricing/small%2Ffree')
  await user.click(screen.getByRole('combobox', { name: 'Model' }))
  await user.click(await screen.findByRole('option', { name: /small\/free/ }))
  expect(within(table).queryByText('large-paid')).not.toBeInTheDocument()
  expect(within(table).getByText('30 / 7')).toBeVisible()
  const strip = screen.getByRole('group', { name: 'Model Call Analytics' })
  expect(within(strip).getByText('30.0%')).toBeVisible()
  expect(within(strip).getByText('5')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Requests' }))
  expect(
    screen.getByRole('heading', { name: 'Request count trend' })
  ).toBeVisible()
  expect(
    request.mock.calls.filter(([url]) => url === '/api/data/self')
  ).toHaveLength(1)
  expect(screen.getByRole('link', { name: 'Flow' })).toHaveAttribute(
    'href',
    '/dashboard/flow'
  )
  expect(
    screen.queryByRole('link', { name: 'User Analytics' })
  ).not.toBeInTheDocument()
})

function enableDialogAnimations() {
  if (!('getAnimations' in HTMLElement.prototype)) {
    Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
      configurable: true,
      value: () => [],
    })
    onTestFinished(() => {
      Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
    })
  }
}

it('returns to seven calendar days when the quick filter is applied in flow', async () => {
  enableDialogAnimations()
  const user = userEvent.setup()
  await openModels(1, false, '/dashboard/flow')
  await screen.findByText('No flow data available')
  await user.click(screen.getByRole('button', { name: 'Filter' }))
  await user.click(await screen.findByRole('button', { name: '7 Days' }))
  await user.click(screen.getByRole('button', { name: 'Apply Filters' }))
  await user.click(screen.getByRole('link', { name: 'Overview' }))
  const chart = await screen.findByRole('slider')
  expect(chart).toHaveAttribute('aria-valuemax', '7')
  expect(
    screen.getByRole('button', { name: 'Last 7 days', pressed: true })
  ).toBeVisible()
})

it('resets to the same local calendar day as the Today preset using the current time', async () => {
  enableDialogAnimations()
  const user = userEvent.setup()
  const { request } = await openModels()
  await screen.findByRole('table')
  await user.click(screen.getByRole('button', { name: 'Last 7 days' }))
  await screen.findByRole('table')
  vi.setSystemTime((now + 600) * 1000)
  await user.click(screen.getByRole('button', { name: 'Filter' }))
  await user.click(await screen.findByRole('button', { name: 'Reset' }))
  await screen.findByRole('table')
  expect(
    screen.getByRole('button', { name: 'Today (report)', pressed: true })
  ).toBeVisible()
  expect(request).toHaveBeenCalledWith('/api/data/self', {
    params: {
      start_timestamp: midnight,
      end_timestamp: now + 600,
      default_time: 'hour',
    },
  })
})

it('keeps saved preferences, advanced controls and user analytics for administrators, querying the administrative scope', async () => {
  localStorage.setItem(
    'dashboard_models_chart_preferences',
    JSON.stringify({ defaultTimeRangeDays: 14, defaultTimeGranularity: 'week' })
  )
  const { request } = await openModels(10)
  await screen.findByRole('table', { name: 'Model usage details' })
  expect(request).toHaveBeenCalledWith('/api/data', {
    params: {
      start_timestamp: now - 14 * 86400,
      end_timestamp: now,
      default_time: 'week',
    },
  })
  expect(request).not.toHaveBeenCalledWith('/api/data/self', expect.anything())
  expect(screen.getByRole('button', { name: 'Preferences' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Filter' })).toBeVisible()
  expect(screen.getByRole('link', { name: 'User Analytics' })).toHaveAttribute(
    'href',
    '/dashboard/users'
  )
})

it('shows probe spend separately for administrators and filters it by model without adding it to user totals', async () => {
  const user = userEvent.setup()
  await openModels(10)
  const table = await screen.findByRole('table', {
    name: 'Model usage details',
  })
  expect(await screen.findByText(/Probe consumption.*\$0\.25/)).toBeVisible()
  expect(screen.getByText('2 models · Total $1')).toBeVisible()
  expect(within(table).getByText('$1')).toBeVisible()
  await user.click(screen.getByRole('combobox', { name: 'Model' }))
  await user.click(await screen.findByRole('option', { name: /small\/free/ }))
  expect(screen.queryByText(/Probe consumption.*\$0\.25/)).toBeNull()
})

it('keeps the selected model across ranges and resets it only when the successful report no longer includes it', async () => {
  const user = userEvent.setup()
  const { request } = await openModels()
  await screen.findByRole('table')
  const selector = screen.getByRole('combobox', { name: 'Model' })
  await user.click(selector)
  await user.click(await screen.findByRole('option', { name: /small\/free/ }))
  await user.click(screen.getByRole('button', { name: 'Last 30 days' }))
  let table = await screen.findByRole('table')
  expect(
    within(table).queryByRole('link', { name: 'large-paid' })
  ).not.toBeInTheDocument()
  request.mockResolvedValueOnce({
    data: { success: true, data: usage.slice(2) },
  })
  await user.click(screen.getByRole('button', { name: 'Last 7 days' }))
  table = await screen.findByRole('table')
  expect(within(table).getByRole('link', { name: 'large-paid' })).toBeVisible()
  expect(
    within(table).queryByRole('link', { name: 'small/free' })
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Today (report)' }))
  expect(
    within(await screen.findByRole('table')).getAllByRole('row')
  ).toHaveLength(3)
})

it('keeps a rejected report distinct from zero usage and permits retry', async () => {
  const user = userEvent.setup()
  await openModels(1, true)
  expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load')
  expect(screen.queryByRole('table')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByRole('link', { name: 'large-paid' })).toBeVisible()
})

it('separates both rows and columns inside the clipped top stat strip on model analytics', async () => {
  const css = readFileSync(
    'src/features/dashboard/components/models/model-analytics.css',
    'utf8'
  )
  await openModels()
  await screen.findByRole('table', { name: 'Model usage details' })
  render(<style>{css}</style>)

  const strip = screen.getByRole('group', { name: 'Model Call Analytics' })
  const cells = strip.querySelectorAll('.analytics-stat-cell')
  expect(cells).toHaveLength(8)

  const stripStyles = getComputedStyle(strip)
  expect(stripStyles.overflow).toBe('clip')

  const cellStyles = getComputedStyle(cells[0])
  expect(cellStyles.marginInlineStart).toBe('-1px')
  expect(cellStyles.borderInlineStart).toBe('var(--flat-rule)')
  expect(cellStyles.marginBlockStart).toBe('-1px')
  expect(cellStyles.borderBlockStart).toBe('var(--flat-rule)')
})
