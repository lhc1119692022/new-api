import { readFileSync } from 'node:fs'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  act,
  cleanup,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import dayjs from 'dayjs'
import type { PropsWithChildren } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { TokenUsageTrendPanel } from '../token-usage-trend-panel'
import { UsageActivityPanel } from '../usage-activity-panel'
import {
  useOverviewDailyReport,
  useOverviewReport,
} from '../use-overview-report'

let client: QueryClient

type UsageParams = {
  start_timestamp: number
  end_timestamp: number
  default_time: string
}

beforeEach(() => {
  useAuthStore
    .getState()
    .auth.setUser({ id: 12, username: 'reader', role: 100 })
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(['status'], { log_max_range_days: 365 })
})

afterEach(() => {
  cleanup()
  client.clear()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function Provider(props: PropsWithChildren) {
  return (
    <QueryClientProvider client={client}>{props.children}</QueryClientProvider>
  )
}

it('shares fixed personal daily queries and retains one bucket for every day in both windows', async () => {
  const received: UsageParams[] = []
  vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
    expect(url).toBe('/api/data/self')
    const params = config?.params as UsageParams
    received.push(params)
    return {
      data: {
        success: true,
        data: [
          {
            created_at: params.end_timestamp,
            model_name: 'model-a',
            count: 10,
            token_used: 100,
            cache_read_tokens: 30,
            cache_creation_tokens: 10,
          },
          {
            created_at: params.end_timestamp,
            model_name: 'model-b',
            count: 5,
            token_used: 80,
            cache_read_tokens: 20,
            cache_creation_tokens: 5,
          },
          {
            created_at: dayjs
              .unix(params.end_timestamp)
              .subtract(1, 'day')
              .unix(),
            count: 4,
            token_used: 40,
          },
          {
            created_at: params.start_timestamp - 1,
            count: 1000,
            token_used: 1000,
          },
          {
            created_at: params.end_timestamp + 1,
            count: 1000,
            token_used: 1000,
          },
        ],
      },
    }
  })
  const { result } = renderHook(
    () => ({
      year: useOverviewDailyReport(365),
      duplicate: useOverviewDailyReport(365),
      month: useOverviewDailyReport(30),
    }),
    { wrapper: Provider }
  )
  await waitFor(() =>
    expect(
      result.current.year.query.isSuccess &&
        result.current.month.query.isSuccess
    ).toBe(true)
  )
  expect(received).toHaveLength(2)
  expect(received.every((request) => request.default_time === 'day')).toBe(true)
  expect(result.current.year.buckets).toHaveLength(365)
  expect(result.current.month.buckets).toHaveLength(30)
  expect(result.current.year.rows).toHaveLength(3)
  expect(result.current.year.buckets.at(-1)).toMatchObject({
    count: 15,
    token: 180,
    cacheRead: 50,
    cacheCreation: 15,
  })
  expect(result.current.year.buckets.at(-2)).toMatchObject({
    count: 4,
    token: 40,
  })
  expect(result.current.year.buckets[0]).toMatchObject({ count: 0, token: 0 })
  expect(result.current.duplicate.rows).toEqual(result.current.year.rows)
  expect(dayjs.unix(result.current.year.start).hour()).toBe(0)
  expect(
    dayjs
      .unix(result.current.year.end)
      .startOf('day')
      .diff(dayjs.unix(result.current.year.start), 'day')
  ).toBe(364)
})

it('retrieves a year of seven-day windows without gaps, duplicate monthly requests or more than three concurrent requests', async () => {
  client.setQueryData(['status'], { log_max_range_days: 7 })
  const windows: { start_timestamp: number; end_timestamp: number }[] = []
  let inFlight = 0
  let peak = 0
  vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
    expect(url).toBe('/api/data/self')
    const params = config?.params as UsageParams
    if (params.default_time === 'hour') {
      return { data: { success: true, data: [] } }
    }
    windows.push(params)
    inFlight++
    peak = Math.max(peak, inFlight)
    await Promise.resolve()
    inFlight--
    return {
      data: {
        success: true,
        data: [
          { created_at: params.end_timestamp, count: 1, token_used: 10 },
          {
            created_at: params.start_timestamp - 1,
            count: 1000,
            token_used: 1000,
          },
        ],
      },
    }
  })
  const { result } = renderHook(
    () => ({
      selected: useOverviewReport(),
      month: useOverviewDailyReport(30),
      year: useOverviewDailyReport(365),
    }),
    { wrapper: Provider }
  )
  await waitFor(() => expect(result.current.year.query.isSuccess).toBe(true))
  expect(peak).toBeLessThanOrEqual(3)
  expect(
    windows.every(
      (window) => window.end_timestamp - window.start_timestamp <= 7 * 86400
    )
  ).toBe(true)
  windows.sort((left, right) => right.end_timestamp - left.end_timestamp)
  expect(windows[0].end_timestamp).toBe(result.current.year.end)
  expect(windows.at(-1)?.start_timestamp).toBe(result.current.year.start)
  for (let index = 1; index < windows.length; index++) {
    expect(windows[index - 1].start_timestamp).toBe(
      windows[index].end_timestamp + 1
    )
  }
  const requests = windows.length
  expect(result.current.year.rows).toHaveLength(requests)
  expect(result.current.month.buckets).toHaveLength(30)
  expect(result.current.year.buckets).toHaveLength(365)
  act(() => result.current.selected.setRange('30d'))
  expect(result.current.selected.buckets).toEqual(result.current.month.buckets)
  expect(result.current.selected.meta).toBe('Daily buckets')
  expect(windows).toHaveLength(requests)
})

it('retries a failed window without presenting missing days as zero or fetching completed windows again', async () => {
  client.setQueryData(['status'], { log_max_range_days: 7 })
  let fail = true
  const get = vi.spyOn(api, 'get').mockImplementation(async (_, config) => {
    if (fail) {
      fail = false
      throw new Error('unavailable')
    }
    const params = config?.params as UsageParams
    return {
      data: {
        success: true,
        data: [{ created_at: params.end_timestamp, count: 2, token_used: 20 }],
      },
    }
  })
  const { result } = renderHook(() => useOverviewDailyReport(30), {
    wrapper: Provider,
  })
  await waitFor(() => expect(result.current.query.isError).toBe(true))
  expect(result.current.query.isSuccess).toBe(false)
  const requests = get.mock.calls.length
  await act(async () => {
    await result.current.query.refetch()
  })
  await waitFor(() => expect(result.current.query.isSuccess).toBe(true))
  expect(get).toHaveBeenCalledTimes(requests + 1)
  expect(result.current.rows).toHaveLength(requests)
})

it('aborts both in-flight and queued history requests when the heatmap unmounts', async () => {
  client.setQueryData(['status'], { log_max_range_days: 7 })
  const signals: AbortSignal[] = []
  vi.spyOn(api, 'get').mockImplementation(async (_, config) => {
    const signal = config?.signal
    if (!(signal instanceof AbortSignal)) throw new Error('Missing AbortSignal')
    signals.push(signal)
    await new Promise<void>((resolve) => {
      signal.addEventListener('abort', () => resolve(), { once: true })
    })
    return { data: { success: true, data: [] } }
  })
  const { unmount } = renderHook(() => useOverviewDailyReport(365), {
    wrapper: Provider,
  })
  await waitFor(() => expect(signals).toHaveLength(3))
  unmount()
  await waitFor(() =>
    expect(signals.every((signal) => signal.aborted)).toBe(true)
  )
  expect(signals).toHaveLength(3)
})

it('exposes daily totals through focus, arrow keys, and one shared hover tooltip', async () => {
  vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
    expect(url).toBe('/api/data/self')
    const params = config?.params as UsageParams
    return {
      data: {
        success: true,
        data: [
          { created_at: params.end_timestamp, count: 12, token_used: 240 },
          {
            created_at: dayjs
              .unix(params.end_timestamp)
              .subtract(1, 'day')
              .unix(),
            count: 3,
            token_used: 90,
          },
        ],
      },
    }
  })
  function Page() {
    const report = useOverviewDailyReport(365)
    return <UsageActivityPanel report={report} />
  }
  render(<Page />, { wrapper: Provider })
  const panel = within(
    await screen.findByRole('region', { name: 'Usage heatmap' })
  )
  const latest = await panel.findByRole('gridcell', {
    name: /12 requests · 240 Tokens/,
  })
  const cells = panel.getAllByRole('gridcell')
  const first = cells.find((cell) => cell.dataset.dayIndex === '0')
  expect(cells).toHaveLength(365)
  expect(first).toHaveAttribute('data-level', '0')
  expect(first).toHaveAccessibleName(expect.stringContaining('0 requests'))
  expect(latest).toHaveAttribute('data-level', '4')
  const yesterday = panel.getByRole('gridcell', {
    name: /3 requests · 90 Tokens/,
  })
  expect(yesterday).toHaveAttribute('data-level', '1')
  expect(cells.filter((cell) => cell.tabIndex === 0)).toEqual([latest])
  const user = userEvent.setup()
  await user.tab()
  expect(latest).toHaveFocus()
  expect(await screen.findByRole('tooltip')).toHaveTextContent('12 requests')
  expect(screen.getByRole('tooltip')).toHaveTextContent('240 Tokens')
  await user.keyboard('{ArrowUp}')
  expect(yesterday).toHaveFocus()
  await user.keyboard('{Home}')
  expect(first).toHaveFocus()
  expect(await screen.findByRole('tooltip')).toHaveTextContent('0 requests')
  await user.keyboard('{End}')
  expect(latest).toHaveFocus()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('tooltip')).toBeNull()
  await user.hover(yesterday)
  expect(await screen.findByRole('tooltip')).toHaveTextContent('90 Tokens')
  await user.unhover(yesterday)
  expect(screen.queryByRole('tooltip')).toBeNull()
})

it('uses the same neutral zero and four brand orange levels for calendar days and the legend in both themes', async () => {
  vi.spyOn(api, 'get').mockImplementation(async (_, config) => {
    const params = config?.params as UsageParams
    return {
      data: {
        success: true,
        data: [1, 2, 3, 4].map((count) => ({
          created_at: dayjs
            .unix(params.end_timestamp)
            .subtract(count, 'day')
            .unix(),
          count,
          token_used: count,
        })),
      },
    }
  })
  const styles = document.createElement('style')
  styles.textContent = readFileSync(
    'src/styles/overview-usage-charts.css',
    'utf8'
  )
  document.head.append(styles)
  const previousTheme = document.documentElement.dataset.theme
  function Page() {
    return <UsageActivityPanel report={useOverviewDailyReport(365)} />
  }
  try {
    render(<Page />, { wrapper: Provider })
    await screen.findByRole('grid', { name: 'Daily request activity' })
    const panel = screen.getByRole('region', { name: 'Usage heatmap' })
    expect(
      within(panel).getByRole('heading', { name: 'Usage heatmap' })
    ).toBeVisible()
    for (const theme of ['light', 'dark']) {
      document.documentElement.dataset.theme = theme
      const swatches = panel.querySelectorAll('.overview-activity-swatch')
      expect(swatches).toHaveLength(5)
      const colors = Array.from(swatches, (swatch, index) => {
        const cell = panel.querySelector(
          `.overview-activity-day[data-level="${index}"]`
        )
        const color = getComputedStyle(swatch).backgroundColor
        expect(getComputedStyle(cell as HTMLElement).backgroundColor).toBe(
          color
        )
        return color
      })
      expect(new Set(colors).size).toBe(5)
      expect(colors[0]).toContain('var(--ink-muted)')
      expect(
        colors.slice(1).every((color) => color.includes('var(--mr-orange)'))
      ).toBe(true)
      if (theme === 'dark') expect(colors[4]).toContain('white')
      else expect(colors[4]).toBe('var(--mr-orange)')
    }
  } finally {
    if (previousTheme) document.documentElement.dataset.theme = previousTheme
    else delete document.documentElement.dataset.theme
    styles.remove()
  }
})

it('renders a request-free calendar with a scrollable year and no invented activity', async () => {
  let resize: (() => void) | undefined
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback
      }
      observe() {}
      disconnect() {}
    }
  )
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2025, 6, 29, 12))
  client.setQueryData(['status'], { log_max_range_days: 365 })
  vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockReturnValue(700)
  const viewport = vi
    .spyOn(Element.prototype, 'clientWidth', 'get')
    .mockReturnValue(700)
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: [] } })
  const styles = document.createElement('style')
  styles.textContent = readFileSync(
    'src/styles/overview-usage-charts.css',
    'utf8'
  )
  document.head.append(styles)
  function Page() {
    return <UsageActivityPanel report={useOverviewDailyReport(365)} />
  }
  try {
    render(<Page />, { wrapper: Provider })
    const panel = within(
      await screen.findByRole('region', { name: 'Usage heatmap' })
    )
    expect(await panel.findByText('0 requests')).toBeVisible()
    expect(panel.getByText('0 active days')).toBeVisible()
    const calendar = panel.getByRole('grid', { name: 'Daily request activity' })
    expect(
      within(calendar)
        .getAllByRole('gridcell')
        .every((cell) => cell.dataset.level === '0')
    ).toBe(true)
    expect(getComputedStyle(calendar).display).toBe('grid')
    expect(getComputedStyle(calendar).minWidth).toBe('600px')
    const scroll = calendar.parentElement as HTMLElement
    expect(getComputedStyle(scroll).overflowX).toBe('auto')
    expect(scroll.scrollLeft).toBe(0)
    viewport.mockReturnValue(300)
    resize?.()
    expect(scroll.scrollLeft).toBe(400)
    scroll.scrollLeft = 100
    viewport.mockReturnValue(360)
    resize?.()
    expect(scroll.scrollLeft).toBe(100)
    const labels = [
      ...calendar.querySelectorAll<HTMLElement>('.overview-activity-month'),
    ]
    expect(labels[0]).toHaveTextContent('Aug')
    expect(labels.at(-1)).toHaveTextContent('Jul')
  } finally {
    styles.remove()
  }
})

it('retries unavailable activity without displaying fabricated zero totals', async () => {
  const get = vi
    .spyOn(api, 'get')
    .mockRejectedValue(new Error('usage unavailable'))
  function Page() {
    return <UsageActivityPanel report={useOverviewDailyReport(365)} />
  }
  render(<Page />, { wrapper: Provider })
  const panel = within(
    await screen.findByRole('region', { name: 'Usage heatmap' })
  )
  expect(await panel.findByRole('alert')).toHaveTextContent('Failed to load')
  expect(panel.queryByText('0 requests')).toBeNull()
  get.mockResolvedValue({ data: { success: true, data: [] } })
  await userEvent.click(panel.getByRole('button', { name: 'Retry' }))
  expect(await panel.findByText('0 requests')).toBeVisible()
})

it('orders all six token metrics, distinguishes missing history and weights cache hits by input', async () => {
  let withCache = false
  vi.spyOn(api, 'get').mockImplementation(async (_, config) => {
    const params = config?.params as UsageParams
    return {
      data: {
        success: true,
        data: [
          {
            created_at: params.end_timestamp,
            token_used: 1200000,
            ...(withCache
              ? {
                  input_tokens: 900000,
                  output_tokens: 300000,
                  cache_read_tokens: 600000,
                  cache_creation_tokens: 12000,
                }
              : {}),
          },
          {
            created_at: params.end_timestamp,
            token_used: 200000,
            input_tokens: 100000,
            output_tokens: 100000,
            cache_read_tokens: 0,
            cache_creation_tokens: 0,
          },
        ],
      },
    }
  })
  function Page() {
    return <TokenUsageTrendPanel report={useOverviewReport()} />
  }
  render(<Page />, { wrapper: Provider })
  const panel = within(
    await screen.findByRole('region', { name: 'Token usage trend' })
  )
  await panel.findByText('1.4M')
  expect(panel.getAllByRole('term').map((term) => term.textContent)).toEqual([
    'Total tokens',
    'Input',
    'Output',
    'Cache Creation',
    'Cache Read',
    'Cache hit rate',
  ])
  const totals = () =>
    panel.getAllByRole('definition').map((item) => item.textContent)
  expect(totals()).toEqual(['1.4M', '—', '—', '—', '—', '—'])
  withCache = true
  await client.invalidateQueries({
    queryKey: ['dashboard', 'overview', 'report'],
  })
  await panel.findByText('60%')
  expect(totals()).toEqual(['1.4M', '1M', '400K', '12K', '600K', '60%'])
})

it('keeps the token chart empty and retryable when the personal report is empty or fails', async () => {
  const get = vi
    .spyOn(api, 'get')
    .mockRejectedValue(new Error('usage unavailable'))
  function Page() {
    return <TokenUsageTrendPanel report={useOverviewReport()} />
  }
  render(<Page />, { wrapper: Provider })
  const panel = within(
    await screen.findByRole('region', { name: 'Token usage trend' })
  )
  expect(await panel.findByRole('alert')).toHaveTextContent('Failed to load')
  expect(panel.queryByText('Total tokens')).toBeNull()
  get.mockResolvedValue({ data: { success: true, data: [] } })
  await userEvent.click(panel.getByRole('button', { name: 'Retry' }))
  expect(await panel.findByText('No data available')).toBeVisible()
  expect(panel.queryByRole('definition')).toBeNull()
})
