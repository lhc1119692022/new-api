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
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'

import { VendorMutateDialog } from '@/features/models/components/dialogs/vendor-mutate-dialog'
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { ReportingPeriod, UsageTrendPanel } from '../usage-trend-panel'
import {
  buildOverviewBuckets,
  overviewModelColors,
  summarizeOverviewModels,
  useOverviewReport,
} from '../use-overview-report'

let client: QueryClient
let vendorName = 'Assigned vendor'
let rejectUsage = false
let rejectCatalog = false

afterEach(() => {
  cleanup()
  client.clear()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vendorName = 'Assigned vendor'
  rejectUsage = false
  rejectCatalog = false
})

async function loadReport(
  showDistributions = true,
  editVendor = false,
  empty = false,
  configuredTokens = 100,
  categories: [string, string] = ['text', 'text'],
  admin = false,
  legacy = false
) {
  useAuthStore.getState().auth.setUser({
    id: 12,
    username: 'reader',
    role: admin || editVendor ? 10 : 1,
  })
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(['status'], {
    log_max_range_days: 365,
    enable_data_export: false,
  })
  const received: { start_timestamp: number; end_timestamp: number }[] = []
  const vendor = {
    id: 3,
    name: vendorName,
    status: 1,
    created_time: 1,
    updated_time: 1,
    version: 'sample-v1',
  }
  const get = vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
    if (url === '/api/data') {
      if (!config?.params) throw new Error('Missing probe range')
      const { start_timestamp, end_timestamp, section } = config.params as {
        start_timestamp: number
        end_timestamp: number
        section: string
      }
      if (section !== 'probes') throw new Error('Expected only probe totals')
      const quota = end_timestamp - start_timestamp > 86400 ? 250000 : 125000
      return { data: { success: true, data: { quota, count: 3 } } }
    }
    if (url === '/api/vendors/3' && editVendor) {
      return { data: { success: true, data: { ...vendor, name: vendorName } } }
    }
    if (url === '/api/pricing') {
      if (rejectCatalog) throw new Error('catalog is unavailable')
      return {
        data: {
          success: true,
          vendors: [{ id: 3, name: vendorName }],
          data: [
            {
              model_name: 'configured-model',
              vendor_id: 3,
              tags: `@mr:catalog:v1=${categories[0]}`,
            },
          ],
        },
      }
    }
    if (url !== '/api/data/self') throw new Error(`Unexpected request: ${url}`)
    const params = config?.params
    if (
      typeof params !== 'object' ||
      params === null ||
      !('start_timestamp' in params) ||
      typeof params.start_timestamp !== 'number' ||
      !('end_timestamp' in params) ||
      typeof params.end_timestamp !== 'number'
    ) {
      throw new Error('The report must request a numeric time range')
    }
    const range = {
      start_timestamp: params.start_timestamp,
      end_timestamp: params.end_timestamp,
    }
    received.push(range)
    if (rejectUsage) throw new Error('usage is unavailable')
    const quota = range.start_timestamp === 0 ? 1000000 : 500000
    return {
      data: {
        success: true,
        data: empty
          ? []
          : [
              {
                created_at: range.end_timestamp,
                model_name: 'configured-model',
                quota,
                text_inference: legacy ? undefined : categories[0] === 'text',
                official_quota: quota * 2,
                count: 3,
                token_used: configuredTokens,
              },
              {
                created_at: range.end_timestamp,
                model_name: 'retired-model',
                quota: 500000,
                text_inference: categories[1] === 'text',
                official_quota: 1000000,
                count: 2,
                token_used: 50,
              },
            ],
      },
    }
  })
  const root = createRootRoute()
  function ReportPage() {
    const report = useOverviewReport()
    const [open, setOpen] = useState(editVendor)
    return (
      <>
        <ReportingPeriod report={report} />
        <UsageTrendPanel
          report={report}
          showDistributions={showDistributions}
        />
        <aside>Site notices</aside>
        {editVendor && (
          <VendorMutateDialog
            open={open}
            onOpenChange={setOpen}
            currentVendor={vendor}
          />
        )}
      </>
    )
  }
  const report = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: ReportPage,
  })
  const details = createRoute({
    getParentRoute: () => root,
    path: '/pricing/$modelId',
  })
  const analytics = createRoute({
    getParentRoute: () => root,
    path: '/model-analytics',
  })
  const router = createRouter({
    routeTree: root.addChildren([report, details, analytics]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return { get, received }
}

it('shares the monthly personal report with the period controls and keeps annual activity independent', async () => {
  const { received } = await loadReport()
  const ranges = within(
    await screen.findByRole('group', { name: 'Reporting period' })
  )
  expect(ranges.getByRole('button', { name: 'Today' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  expect(
    ranges.getAllByRole('button').map((button) => button.textContent)
  ).toEqual(['Today', '7 Days', '30 days', 'All'])
  const models = within(
    await screen.findByRole('region', { name: 'Model spending share' })
  )
  const vendors = within(
    screen.getByRole('region', { name: 'Vendor spending breakdown' })
  )
  const configured = await models.findByRole('link', {
    name: /configured-model/,
  })
  expect(configured).toHaveAttribute('href', '/pricing/configured-model')
  expect(configured).toHaveTextContent('$1')
  expect(configured).not.toHaveTextContent('%')
  expect(models.queryByRole('link', { name: /retired-model/ })).toBeNull()
  expect(await vendors.findByText('Assigned vendor')).toBeVisible()
  expect(vendors.getByText('Unassigned vendor')).toBeVisible()
  expect(received).toHaveLength(3)
  const today = new Date(
    Math.max(...received.map((entry) => entry.start_timestamp)) * 1000
  )
  expect(today.getHours()).toBe(0)
  const yearStart = new Date(today)
  yearStart.setDate(yearStart.getDate() - 364)
  expect(
    received.some(
      (entry) => entry.start_timestamp === yearStart.getTime() / 1000
    )
  ).toBe(true)
  for (const [label, dayOffset] of [
    ['7 Days', 6],
    ['30 days', 29],
  ] as const) {
    await userEvent.click(ranges.getByRole('button', { name: label }))
    const expected = new Date(today)
    expected.setDate(expected.getDate() - dayOffset)
    await waitFor(() => {
      expect(
        received.filter(
          (entry) => entry.start_timestamp === expected.getTime() / 1000
        )
      ).toHaveLength(1)
    })
    expect(ranges.getByRole('button', { name: label })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(await screen.findByText('Assigned vendor')).toBeVisible()
  }
  await userEvent.click(ranges.getByRole('button', { name: 'All' }))
  expect(
    await screen.findByRole('heading', { name: 'Usage trend' })
  ).toBeVisible()
  expect(
    await screen.findByRole('link', { name: /configured-model.*\$2/ })
  ).toBeVisible()
  expect(received).toHaveLength(5)
  expect(received.at(-1)?.start_timestamp).toBe(0)
  expect(
    screen.getByRole('link', { name: /View detailed analytics/ })
  ).toHaveAttribute('href', '/model-analytics')
})

it('reflects a saved rename from the original vendor editor without changing the underlying spending', async () => {
  const put = vi.spyOn(api, 'put').mockImplementation(async (url, values) => {
    if (url !== '/api/vendors/') throw new Error(`Unexpected write: ${url}`)
    vendorName = (values as { name: string }).name
    return {
      data: {
        success: true,
        data: { ...(values as object), name: vendorName },
      },
    }
  })
  await loadReport(true, true)
  const name = await screen.findByLabelText('Vendor Name *')
  await waitFor(() => expect(name).toHaveValue('Assigned vendor'))
  const user = userEvent.setup()
  await user.clear(name)
  await user.type(name, 'Renamed vendor')
  await user.click(screen.getByRole('button', { name: 'Save metadata' }))
  const panel = within(
    await screen.findByRole('region', { name: 'Vendor spending breakdown' })
  )
  expect(await panel.findByText('Renamed vendor')).toBeVisible()
  expect(put).toHaveBeenCalledWith(
    '/api/vendors/',
    expect.objectContaining({
      name: 'Renamed vendor',
      id: 3,
      version: 'sample-v1',
    })
  )
  expect(panel.getByText('3 requests')).toBeVisible()
  expect(screen.queryByText('Assigned vendor')).toBeNull()
})

it('keeps a truthful empty state without model lookups, fabricated bars or placeholder vendors', async () => {
  const { get } = await loadReport(true, false, true)
  const share = within(
    await screen.findByRole('region', { name: 'Model spending share' })
  )
  expect(await share.findByText('No data available')).toBeVisible()
  expect(screen.queryByRole('slider')).not.toBeInTheDocument()
  expect(screen.queryByText('Unassigned vendor')).not.toBeInTheDocument()
  expect(get.mock.calls.some(([url]) => url === '/api/pricing')).toBe(false)
})

it('loads the annual history once when the activity section approaches the viewport', async () => {
  type OnIntersection = (
    entries: Pick<IntersectionObserverEntry, 'target' | 'isIntersecting'>[]
  ) => void
  let onIntersection: OnIntersection | undefined
  let target: Element | undefined
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: OnIntersection) {
        onIntersection = callback
      }
      observe(element: Element) {
        target = element
      }
      unobserve() {}
      disconnect() {}
    }
  )
  const { received } = await loadReport()
  await screen.findByRole('slider', { name: 'Usage trend' })
  expect(received).toHaveLength(2)
  expect(target).toHaveClass('overview-activity-slot')
  if (!target) throw new Error('Missing observed activity section')
  const entry = { target, isIntersecting: true }
  act(() => onIntersection?.([entry]))
  await screen.findByRole('grid', { name: 'Daily request activity' })
  expect(received).toHaveLength(3)
})

it('shares the column tracks of model totals with the header and keeps exact values available', async () => {
  const styles = document.createElement('style')
  styles.textContent =
    readFileSync('src/styles/overview-report.css', 'utf8') +
    readFileSync('src/styles/overview-usage-charts.css', 'utf8')
  document.head.append(styles)
  try {
    await loadReport()
    const model = await screen.findByRole('link', { name: /configured-model/ })
    const header = screen
      .getByRole('region', { name: 'Model spending share' })
      .querySelector('.dash-pie-head-row')
    expect(header).not.toBeNull()
    expect(getComputedStyle(header as HTMLElement).gridTemplateColumns).toBe(
      'subgrid'
    )
    expect(getComputedStyle(model).gridTemplateColumns).toBe('subgrid')
    expect(within(model).getByTitle('3 requests')).toHaveTextContent('3')
    expect(within(model).getByTitle('$1')).toBeVisible()
    const legend = model.closest('.dash-pie-legend') as HTMLElement
    expect(getComputedStyle(legend).columnGap).toContain('16px')
    const tokenStyle = getComputedStyle(within(model).getByTitle('100 Tokens'))
    const standardStyle = getComputedStyle(
      within(model).getByTitle(/Official pricing/)
    )
    expect(standardStyle.color).toBe(tokenStyle.color)
    expect(standardStyle.fontWeight).toBe(tokenStyle.fontWeight)
    expect(getComputedStyle(within(model).getByText('$1')).color).not.toBe(
      tokenStyle.color
    )
    const summary = screen
      .getByRole('region', { name: 'Token usage trend' })
      .querySelector('dl')
    if (!summary) throw new Error('Missing token summary')
    expect(getComputedStyle(summary).display).toBe('flex')
    expect(getComputedStyle(summary).flexWrap).toBe('wrap')
    const metrics = within(summary).getAllByRole('definition')
    expect(metrics).toHaveLength(6)
    for (const metric of metrics) {
      const pair = metric.parentElement
      if (!pair) throw new Error('Missing token metric')
      const label = within(pair).getByRole('term')
      expect(getComputedStyle(label).fontSize).toBe('11px')
      expect(getComputedStyle(metric).fontSize).toBe('11px')
      expect(getComputedStyle(pair).display).toBe('flex')
      expect(getComputedStyle(pair).alignItems).toBe('baseline')
      expect(getComputedStyle(label).display).not.toBe('flex')
      expect(getComputedStyle(label).lineHeight).toBe(
        getComputedStyle(metric).lineHeight
      )
      expect(getComputedStyle(pair).whiteSpace).toBe('nowrap')
    }
  } finally {
    styles.remove()
  }
})

it('keeps compact units on model rows and totals when switching languages', async () => {
  await loadReport(true, false, false, 1250000)
  const model = await screen.findByRole('link', { name: /configured-model/ })
  const { default: i18n } = await import('i18next')
  const previous = i18n.language
  try {
    for (const language of [
      'zhCN',
      'zhTW',
      'en',
      'fr',
      'ru',
      'ja',
      'vi',
      'bad_locale',
    ]) {
      await act(() => i18n.changeLanguage(language))
      expect(within(model).getByText('1.3M')).toBeVisible()
      expect(screen.getAllByText('1.3M').length).toBeGreaterThanOrEqual(3)
    }
  } finally {
    await act(() => i18n.changeLanguage(previous))
  }
})

it('shows separately filtered probe spend to admins and never fetches it after switching to a reader', async () => {
  const { get } = await loadReport(
    true,
    false,
    false,
    100,
    ['text', 'text'],
    true
  )
  const region = await screen.findByRole('region', {
    name: 'Model spending share',
  })
  const panel = within(region)
  expect(await panel.findByText(/Probe consumption.*\$0\.25/)).toBeVisible()
  expect(panel.getByText('Total $2')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: '7 Days' }))
  expect(await panel.findByText(/Probe consumption.*\$0\.5/)).toBeVisible()
  act(() =>
    useAuthStore
      .getState()
      .auth.setUser({ id: 12, username: 'reader', role: 1 })
  )
  expect(panel.queryByText(/Probe consumption/)).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: '30 days' }))
  await panel.findByText('Total $2')
  expect(get.mock.calls.filter(([url]) => url === '/api/data')).toHaveLength(2)
})

it('uses catalog categories for old unclassified rows without inferring a price from spend', async () => {
  await loadReport(true, false, false, 100, ['text', 'audio'], false, true)
  const report = within(
    await screen.findByRole('region', { name: 'Model spending share' })
  )
  expect(await report.findByText('Standard $2')).toBeVisible()
  expect(
    await report.findByRole('button', { name: 'Standard pricing scope' })
  ).toBeVisible()
})

it('keeps all actual spend but excludes non-text rows from the standard total, legend and focus details', async () => {
  const user = userEvent.setup()
  await loadReport(true, false, false, 100, ['image', 'text'])
  const region = await screen.findByRole('region', {
    name: 'Model spending share',
  })
  const panel = within(region)
  const media = await panel.findByRole('link', { name: /configured-model/ })
  expect(panel.getByText('Total $2')).toBeVisible()
  expect(panel.getByText('Standard $2')).toBeVisible()
  expect(within(media).queryByTitle(/Official pricing/)).toBeNull()
  expect(within(media).queryByText(/—|\$2/)).toBeNull()
  await user.hover(media)
  expect(region.querySelector('.dash-pie-center-official')).toBeNull()
  const segment = within(panel.getByRole('img')).getByText(
    /^configured-model ·/
  )
  expect(segment).not.toHaveTextContent('Standard')
  const warning = panel.getByRole('button', { name: 'Standard pricing scope' })
  await user.hover(warning)
  expect(await screen.findByRole('tooltip')).toHaveTextContent(
    /text inference only/i
  )
  await user.unhover(warning)
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
  act(() => media.focus())
  await user.tab({ shift: true })
  expect(warning).toHaveFocus()
  expect(await screen.findByRole('tooltip')).toHaveTextContent(
    /image, video, audio/i
  )
  await user.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
})

it('hides the entire standard price column and badge for a non-text report even with old numeric prices', async () => {
  await loadReport(true, false, false, 100, ['video', 'audio'])
  const region = await screen.findByRole('region', {
    name: 'Model spending share',
  })
  const panel = within(region)
  await panel.findByRole('link', { name: /configured-model/ })
  expect(panel.getByText('Total $2')).toBeVisible()
  expect(panel.queryByText(/Standard/)).toBeNull()
  expect(panel.queryByRole('button')).toBeNull()
  expect(region.querySelector('.dash-pie-legend')).not.toHaveClass(
    'has-standard'
  )
  expect(region.querySelector('.dash-pie-official')).toBeNull()
})

it('includes only text inference in model and time bucket standard totals without losing mixed usage', async () => {
  await loadReport()
  const text = {
    created_at: 1,
    model_name: 'a',
    quota: 15,
    official_quota: 30,
    text_inference: true,
  }
  const media = {
    ...text,
    quota: 25,
    official_quota: 500,
    text_inference: false,
  }
  for (const rows of [
    [text, media],
    [media, text],
  ]) {
    expect(summarizeOverviewModels(rows)[0]).toMatchObject({
      quota: 40,
      officialQuota: 30,
    })
    expect(buildOverviewBuckets(rows, '7d', 1, 2)[0]).toMatchObject({
      quota: 40,
      officialQuota: 30,
    })
  }
  expect(
    buildOverviewBuckets([media], '7d', 1, 2)[0].officialQuota
  ).toBeUndefined()
})

it('never fills a missing standard charge with the actual charge in either order', async () => {
  await loadReport()
  const known = {
    created_at: 1,
    model_name: 'a',
    quota: 15,
    official_quota: 30,
    text_inference: true,
  }
  const missing = {
    created_at: 2,
    model_name: 'a',
    quota: 25,
    text_inference: true,
  }
  for (const rows of [
    [known, missing],
    [missing, known],
  ]) {
    const [model] = summarizeOverviewModels(rows)
    expect(model.quota).toBe(40)
    expect(model.officialQuota).toBeUndefined()
    expect(
      buildOverviewBuckets(rows, '7d', 1, 2)[0].officialQuota
    ).toBeUndefined()
  }
})

it('switches monthly trend metrics and inspects the last day with the keyboard without reloading spending', async () => {
  const { received } = await loadReport()
  const user = userEvent.setup()
  const chart = await screen.findByRole('slider', { name: 'Usage trend' })
  expect(chart).toHaveAttribute('aria-valuemax', '30')
  await user.click(screen.getByRole('button', { name: 'Requests' }))
  expect(screen.getByRole('button', { name: 'Requests' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  chart.focus()
  await user.keyboard('{End}')
  expect(chart).toHaveAttribute('aria-valuenow', '30')
  expect(chart).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('Requests 5')
  )
  expect(chart).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('Tokens 150')
  )
  expect(chart).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('configured-model 3')
  )
  expect(chart).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('retired-model 2')
  )
  await user.keyboard('{ArrowLeft}')
  expect(chart).toHaveAttribute('aria-valuenow', '29')
  expect(chart).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('Requests 0')
  )
  await user.click(screen.getByRole('button', { name: 'Tokens' }))
  expect(screen.getByRole('button', { name: 'Tokens' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  const legend = screen.getByRole('link', { name: /configured-model/ })
  legend.focus()
  await user.keyboard('{Enter}')
  await waitFor(() =>
    expect(
      screen.queryByRole('group', { name: 'Reporting period' })
    ).not.toBeInTheDocument()
  )
  expect(received).toHaveLength(3)
})

it('reports catalogue failure without disguising it as missing vendor assignments', async () => {
  rejectCatalog = true
  await loadReport()
  const vendors = within(
    await screen.findByRole('region', { name: 'Vendor spending breakdown' })
  )
  expect(
    await vendors.findByText('Failed to load model metadata')
  ).toBeVisible()
  expect(vendors.queryByText('Unassigned vendor')).toBeNull()
  rejectCatalog = false
  await userEvent.click(vendors.getByRole('button', { name: 'Retry' }))
  expect(await vendors.findByText('Assigned vendor')).toBeVisible()
})

it('does not fetch the model directory or render the distribution panels when switched off', async () => {
  const { get } = await loadReport(false)
  expect(
    await screen.findByRole('heading', {
      name: 'Usage trend',
    })
  ).toBeVisible()
  expect(
    screen.queryByRole('region', { name: 'Model spending share' })
  ).toBeNull()
  expect(
    screen.queryByRole('region', { name: 'Vendor spending breakdown' })
  ).toBeNull()
  expect(
    screen.getByRole('region', { name: 'Token usage trend' })
  ).toBeVisible()
  expect(get.mock.calls.some(([url]) => url === '/api/pricing')).toBe(false)
})

it('retries a failed report instead of displaying zero spend or dropping site notices', async () => {
  rejectUsage = true
  await loadReport()
  expect(await screen.findByText('Site notices')).toBeVisible()
  const trend = await screen.findByRole('region', {
    name: 'Usage trend',
  })
  expect(await within(trend).findByText('Failed to load')).toBeVisible()
  expect(within(trend).getByRole('button', { name: 'Retry' })).toBeEnabled()
  expect(
    screen.queryByRole('region', { name: 'Model spending share' })
  ).not.toBeInTheDocument()
  expect(screen.queryByText('No data available')).toBeNull()
  rejectUsage = false
  await userEvent.click(within(trend).getByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('Assigned vendor')).toBeVisible()
  expect(
    within(trend).getByRole('slider', { name: 'Usage trend' })
  ).toBeVisible()
  expect(
    within(screen.getByRole('region', { name: 'Usage heatmap' })).getByRole(
      'alert'
    )
  ).toBeVisible()
})

it('keeps the final time label on the thirty-day plot without overlapping adjacent date labels', async () => {
  await loadReport()
  const ranges = within(
    await screen.findByRole('group', { name: 'Reporting period' })
  )
  await userEvent.click(ranges.getByRole('button', { name: '30 days' }))
  const chart = await screen.findByRole('slider', { name: 'Usage trend' })
  const ticks = [...chart.querySelectorAll('text[text-anchor="middle"]')]
  const positions = ticks.map((tick) => Number(tick.getAttribute('x')))
  expect(positions.length).toBeGreaterThan(1)
  for (let index = 1; index < positions.length; index++) {
    expect(positions[index] - positions[index - 1]).toBeGreaterThanOrEqual(60)
  }
  expect(positions.at(-1)).toBeGreaterThan(585)
})

it('always builds a full 24-hour bucket series for today with per-model totals', () => {
  const midnight = Math.floor(new Date(2026, 4, 15, 0, 0, 0).getTime() / 1000)
  const earlyMorning = Math.floor(
    new Date(2026, 4, 15, 2, 15, 0).getTime() / 1000
  )
  const hourOne = Math.floor(new Date(2026, 4, 15, 1, 20, 0).getTime() / 1000)
  const buckets = buildOverviewBuckets(
    [
      {
        created_at: hourOne,
        model_name: 'model-a',
        quota: 200,
        count: 2,
        token_used: 120,
      },
      {
        created_at: hourOne + 300,
        model_name: 'model-a',
        quota: 100,
        count: 1,
        token_used: 80,
      },
      {
        created_at: hourOne,
        model_name: 'model-b',
        quota: 500,
        count: 4,
        token_used: 300,
      },
    ],
    'today',
    midnight,
    earlyMorning
  )

  expect(buckets).toHaveLength(24)
  expect(new Date(buckets[0].startedAt * 1000).getHours()).toBe(0)
  expect(new Date(buckets[23].startedAt * 1000).getHours()).toBe(23)
  expect(buckets[1].quota).toBe(800)
  expect(buckets[1].count).toBe(7)
  expect(buckets[1].token).toBe(500)
  expect(buckets[1].models.get('model-a')).toEqual({
    quota: 300,
    count: 3,
    token: 200,
  })
  expect(buckets[1].models.get('model-b')).toEqual({
    quota: 500,
    count: 4,
    token: 300,
  })
  expect(buckets[18].quota).toBe(0)
  expect(buckets[18].models.size).toBe(0)
})

it('filters the daily line by model and restores the total when the model is deselected', async () => {
  await loadReport()
  const user = userEvent.setup()
  const chart = await screen.findByRole('slider', { name: 'Usage trend' })
  expect(chart.querySelector('path.overview-usage-line')).toBeInTheDocument()

  const modelLegend = within(screen.getByRole('group', { name: 'Models' }))
  const configuredButton = modelLegend.getByRole('button', {
    name: 'configured-model',
  })
  const retiredButton = modelLegend.getByRole('button', {
    name: 'retired-model',
  })
  expect(configuredButton).toHaveAttribute('aria-pressed', 'false')

  await user.click(configuredButton)
  expect(configuredButton).toHaveAttribute('aria-pressed', 'true')
  expect(retiredButton).toHaveAttribute('aria-pressed', 'false')
  chart.focus()
  await user.keyboard('{End}')
  expect(chart).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('Requests 3')
  )

  await user.click(configuredButton)
  expect(configuredButton).toHaveAttribute('aria-pressed', 'false')
  chart.focus()
  await user.keyboard('{End}')
  expect(chart).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('Requests 5')
  )
})

it('assigns distinct chart colors beyond the first twelve models', () => {
  const summaries = summarizeOverviewModels([
    { created_at: 1, model_name: 'm1', quota: 100, count: 1, token_used: 10 },
    { created_at: 1, model_name: 'm2', quota: 90, count: 1, token_used: 10 },
    { created_at: 1, model_name: 'm3', quota: 80, count: 1, token_used: 10 },
    { created_at: 1, model_name: 'm4', quota: 70, count: 1, token_used: 10 },
    { created_at: 1, model_name: 'm5', quota: 60, count: 1, token_used: 10 },
    { created_at: 1, model_name: 'm6', quota: 50, count: 1, token_used: 10 },
    { created_at: 1, model_name: 'm7', quota: 40, count: 1, token_used: 10 },
    { created_at: 1, model_name: 'm8', quota: 30, count: 1, token_used: 10 },
    { created_at: 1, model_name: 'm9', quota: 20, count: 1, token_used: 10 },
    { created_at: 1, model_name: 'm10', quota: 15, count: 1, token_used: 10 },
    { created_at: 1, model_name: 'm11', quota: 10, count: 1, token_used: 10 },
    { created_at: 1, model_name: 'm12', quota: 5, count: 1, token_used: 10 },
    { created_at: 1, model_name: 'm13', quota: 1, count: 1, token_used: 10 },
  ])
  expect(new Set(summaries.map((item) => item.color)).size).toBe(13)
  expect(summaries.map((item) => item.color)).toEqual(
    overviewModelColors.slice(0, summaries.length)
  )
})

it('pairs model share with token trends above daily monthly usage and vendor spending, followed by annual activity', async () => {
  const { received } = await loadReport()
  const modelShare = await screen.findByRole('region', {
    name: 'Model spending share',
  })
  const tokens = screen.getByRole('region', { name: 'Token usage trend' })
  const trend = screen.getByRole('region', { name: 'Usage trend' })
  const vendors = await screen.findByRole('region', {
    name: 'Vendor spending breakdown',
  })
  const activity = screen.getByRole('region', { name: 'Usage heatmap' })
  expect(modelShare.closest('.overview-model-token-row')).toContainElement(
    tokens
  )
  expect(trend.closest('.overview-monthly-row')).toContainElement(vendors)
  expect(within(vendors).getByText('Last 30 days')).toBeVisible()
  expect(modelShare).toAppearBefore(trend)
  expect(tokens).toAppearBefore(trend)
  expect(vendors).toAppearBefore(activity)
  const monthly = await within(trend).findByRole('slider', {
    name: 'Usage trend',
  })
  expect(monthly).toHaveAttribute('aria-valuemax', '30')
  expect(received).toHaveLength(3)
  const monthlyStart = received
    .map((range) => range.start_timestamp)
    .sort((left, right) => left - right)[1]
  await userEvent.click(screen.getByRole('button', { name: '7 Days' }))
  await waitFor(() => expect(received).toHaveLength(4))
  expect(
    within(trend).getByRole('slider', { name: 'Usage trend' })
  ).toHaveAttribute('aria-valuemax', '30')
  expect(
    received.filter((range) => range.start_timestamp === monthlyStart)
  ).toHaveLength(1)

  const share = within(modelShare)
  expect(await share.findByText(/Standard\s+\$4\b/)).toBeVisible()
  expect(share.queryByText(/Official standard/)).not.toBeInTheDocument()
  const configuredLink = await share.findByRole('link', {
    name: /configured-model/,
  })
  expect(configuredLink).toHaveTextContent('3 requests')
  expect(configuredLink).toHaveTextContent('100')
  expect(configuredLink).toHaveTextContent('$2')
  expect(configuredLink).not.toHaveTextContent('%')
})
