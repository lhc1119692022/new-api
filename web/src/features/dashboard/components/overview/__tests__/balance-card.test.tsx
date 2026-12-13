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
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { Route as keysFileRoute } from '@/routes/_authenticated/keys'
import { useAuthStore } from '@/stores/auth-store'

import { SummaryCards } from '../summary-cards'
import { ReportingPeriod } from '../usage-trend-panel'
import { useOverviewReport } from '../use-overview-report'

let client: QueryClient

afterEach(() => {
  cleanup()
  client.clear()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
})

async function renderBalance(
  quota: number | undefined,
  dailyUsage: number | null,
  options: {
    keyCount?: number
    usedQuota?: number
    requestCount?: number
    reportUsage?: number | null
    onCreateKey?: () => void
  } = {}
) {
  useAuthStore.getState().auth.setUser({
    id: 2,
    username: 'reader',
    role: 1,
    quota,
    used_quota: options.usedQuota,
    request_count: options.requestCount,
  })
  vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
    if (url !== '/api/data/self') throw new Error(`Unexpected request: ${url}`)
    const params = config?.params as {
      start_timestamp: number
      end_timestamp: number
    }
    const isRecentWindow =
      params.end_timestamp - params.start_timestamp === 86400
    const usage =
      isRecentWindow || options.reportUsage === undefined
        ? dailyUsage
        : options.reportUsage
    if (usage === null) throw new Error('Usage unavailable')
    return {
      data: {
        success: true,
        data: usage
          ? [
              {
                created_at: isRecentWindow
                  ? params.end_timestamp
                  : params.start_timestamp,
                quota: usage,
                count: 4,
                token_used: 12500,
              },
            ]
          : [],
      },
    }
  })
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(['status'], {})
  const root = createRootRoute()
  const summary = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: function SummaryView() {
      const report = useOverviewReport()
      return (
        <SummaryCards
          report={report}
          keyCount={options.keyCount}
          onCreateKey={options.onCreateKey}
          controls={<ReportingPeriod report={report} />}
        />
      )
    },
  })
  const wallet = createRoute({ getParentRoute: () => root, path: 'wallet' })
  const keys = createRoute({
    getParentRoute: () => root,
    path: 'keys',
    validateSearch: keysFileRoute.options.validateSearch,
  })
  const router = createRouter({
    routeTree: root.addChildren([summary, wallet, keys]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return within(
    await screen.findByRole('region', { name: 'Available Balance' })
  )
}

it('puts the period selector above six flat metrics and keeps recharge and key creation in their account cells', async () => {
  const balance = await renderBalance(100000000, 10000000, {
    keyCount: 26,
    usedQuota: 25000000,
  })
  expect(await balance.findByText('Sufficient balance')).toBeVisible()
  const amount = balance.getByText('$200')
  const recentUsage = balance.getByText('Last 24h usage')
  expect(balance.getByText('$20')).toBeVisible()
  expect(balance.queryByText(/Runway/)).not.toBeInTheDocument()
  expect(balance.queryByText(/~10 days/)).not.toBeInTheDocument()
  const topUp = balance.getByRole('link', { name: 'Top up balance' })
  const create = screen.getByRole('link', { name: 'Create key' })
  expect(topUp).toAppearBefore(amount)
  expect(amount).toAppearBefore(recentUsage)
  expect(create).toAppearBefore(topUp)
  expect(topUp).toHaveAttribute('href', '/wallet')
  expect(create).toHaveAttribute('href', '/keys?action=create')
  expect(balance.queryByRole('link', { name: 'Create key' })).toBeNull()
  expect(screen.getByRole('link', { name: /API Keys.*26/ })).toHaveAttribute(
    'href',
    '/keys'
  )
  const usage = screen.getByRole('region', { name: 'Usage at a glance' })
  const periods = within(usage).getByRole('group', {
    name: 'Reporting period',
  })
  const accountMetrics = usage.querySelector('.dash-account-metrics')
  const periodMetrics = usage.querySelector('.dash-period-metrics')
  expect(accountMetrics).not.toBeNull()
  expect(periodMetrics).not.toBeNull()
  expect(periods).toAppearBefore(periodMetrics as HTMLElement)
  expect(periodMetrics as HTMLElement).toAppearBefore(
    accountMetrics as HTMLElement
  )
  expect(usage).not.toHaveClass('mr-card', 'mr-card-paper', 'dash-panel')
  const metrics = usage.querySelectorAll<HTMLElement>('.dash-kpi-card')
  expect(
    Array.from(metrics, (metric) => metric.getAttribute('data-kpi'))
  ).toEqual(['tokens', 'requests', 'spend', 'lifetime', 'keys', 'balance'])
  const [tokens, requests, spend, lifetime, keys, balanceCard] = metrics
  expect(within(lifetime).getByText('$50')).toBeVisible()
  expect(within(requests).getByText('4')).toBeVisible()
  const tokenCard = within(tokens)
  expect(tokenCard.getByText('Today’s token usage')).toBeVisible()
  expect(tokenCard.getByText('12.5K')).toBeVisible()
  expect(usage.querySelector('.dash-kpi-delta')).toBeNull()
  for (const metric of metrics) {
    expect(Array.from(metric.children, (row) => row.classList[0])).toEqual([
      'dash-kpi-top',
      'dash-kpi-value-row',
      'dash-kpi-foot',
    ])
  }
  const balanceTop = balanceCard.querySelector('.dash-kpi-top') as HTMLElement
  expect(within(balanceTop).getByText('Available Balance')).toBeVisible()
  expect(within(balanceTop).getByRole('link', { name: 'Top up balance' })).toBe(
    topUp
  )
  const balanceValue = balanceCard.querySelector(
    '.dash-kpi-value-row'
  ) as HTMLElement
  expect(within(balanceValue).getByText('$200')).toBe(amount)
  expect(within(balanceValue).getByText('Sufficient balance')).toBeVisible()
  expect(
    within(
      balanceCard.querySelector('.dash-kpi-foot') as HTMLElement
    ).getByText('Last 24h usage')
  ).toBeVisible()
  const keyTop = keys.querySelector('.dash-kpi-top') as HTMLElement
  expect(within(keyTop).getByText('API Keys')).toBeVisible()
  expect(within(keyTop).getByRole('link', { name: 'Create key' })).toBe(create)
  const keyValue = keys.querySelector('.dash-kpi-value-row') as HTMLElement
  expect(
    within(keyValue).getByRole('link', { name: 'API Keys 26' })
  ).toHaveTextContent('26')
  const viewAll = within(keys).getByRole('link', {
    name: 'View all',
  })
  expect(viewAll).toHaveAttribute('href', '/keys')
  expect(
    within(keys.querySelector('.dash-kpi-foot') as HTMLElement).getByRole(
      'link',
      { name: 'View all' }
    )
  ).toBe(viewAll)
  expect(lifetime.querySelector('.dash-kpi-foot')).toBeEmptyDOMElement()
  for (const metric of [tokens, requests, spend]) {
    expect(
      within(metric.querySelector('.dash-kpi-foot') as HTMLElement).getByRole(
        'group'
      )
    ).toBeVisible()
  }
})

it('opens key creation through the supplied action and keeps the current summary visible', async () => {
  const user = userEvent.setup()
  const onCreateKey = vi.fn()
  await renderBalance(100000000, 0, { onCreateKey })
  expect(screen.queryByRole('link', { name: 'Create key' })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Create key' }))
  expect(onCreateKey).toHaveBeenCalledOnce()
  expect(
    screen.getByRole('region', { name: 'Usage at a glance' })
  ).toBeVisible()
})

it('keeps account totals and rolling usage independent when the reporting period changes', async () => {
  const user = userEvent.setup()
  const balance = await renderBalance(100000000, 10000000, {
    usedQuota: 25000000,
    keyCount: 26,
    requestCount: 1350,
    reportUsage: 5000000,
  })
  expect(await balance.findByText('$20')).toBeVisible()
  expect(screen.getByText('$50')).toBeVisible()
  expect(
    await screen.findByRole('group', { name: 'Today’s requests' })
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: '7 Days' }))
  expect(
    await screen.findByRole('group', { name: 'Requests in the last 7 days' })
  ).toBeVisible()
  expect(balance.getByText('$200')).toBeVisible()
  expect(balance.getByText('$20')).toBeVisible()
  expect(screen.getByText('$50')).toBeVisible()
  const lifetime = within(
    document.querySelector('[data-kpi="lifetime"]') as HTMLElement
  )
  expect(lifetime.getByText('Total requests made')).toBeVisible()
  expect(lifetime.getByText('1,350')).toBeVisible()
  expect(screen.getByRole('link', { name: /API Keys.*26/ })).toHaveAttribute(
    'href',
    '/keys'
  )
  const recentRequests = vi.mocked(api.get).mock.calls.filter(([, config]) => {
    const params = config?.params as {
      start_timestamp: number
      end_timestamp: number
    }
    return params.end_timestamp - params.start_timestamp === 86400
  })
  expect(recentRequests).toHaveLength(1)
})

it('shows unavailable period totals while preserving loaded balance, lifetime spending and key total', async () => {
  const balance = await renderBalance(100000000, 10000000, {
    usedQuota: 25000000,
    keyCount: 26,
    reportUsage: null,
  })
  expect(await balance.findByText('$20')).toBeVisible()
  expect(screen.getByText('$50')).toBeVisible()
  for (const metric of document.querySelectorAll(
    '.dash-period-metrics .dash-kpi-card'
  )) {
    expect(within(metric as HTMLElement).getByText('—')).toBeVisible()
    expect(within(metric as HTMLElement).queryByRole('group')).toBeNull()
    expect(metric.querySelector('.dash-kpi-foot')).toBeEmptyDOMElement()
  }
  expect(screen.getByRole('link', { name: /API Keys.*26/ })).toHaveAttribute(
    'href',
    '/keys'
  )
})

it('exposes request bucket counts and associated usage when the request sparkline is inspected with the keyboard', async () => {
  const user = userEvent.setup()
  await renderBalance(100000000, 10000000)
  const sparkline = await screen.findByRole('group', {
    name: 'Today’s requests',
  })
  sparkline.focus()
  await user.keyboard('{Home}')
  const tooltip = within(screen.getByRole('tooltip'))
  expect(tooltip.getByText('4 Requests')).toBeVisible()
  expect(tooltip.getByText('Spend')).toBeVisible()
  expect(tooltip.getByText('$20')).toBeVisible()
  expect(tooltip.getByText('Tokens')).toBeVisible()
  expect(tooltip.getByText('12,500')).toBeVisible()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('tooltip')).toBeNull()
})

it('shows successful empty period metrics as zero with account totals left unavailable', async () => {
  await renderBalance(100000000, 0)
  await screen.findByRole('group', { name: 'Today’s requests' })
  const periodMetrics = document.querySelectorAll(
    '.dash-period-metrics .dash-kpi-val'
  )
  expect(Array.from(periodMetrics, (metric) => metric.textContent)).toEqual([
    '0',
    '0',
    '$0',
  ])
  expect(
    within(
      document.querySelector('[data-kpi="lifetime"]') as HTMLElement
    ).getByText('—')
  ).toBeVisible()
  expect(screen.getByRole('link', { name: /API Keys.*—/ })).toHaveAttribute(
    'href',
    '/keys'
  )
})

it.each([
  {
    quota: 0,
    usage: 0,
    health: 'Insufficient balance',
    usageLabel: '$0',
  },
  {
    quota: 1000000,
    usage: 500000,
    health: 'Consider topping up',
    usageLabel: '$1',
  },
  {
    quota: 500000,
    usage: 0,
    health: 'Sufficient balance',
    usageLabel: '$0',
  },
])(
  'keeps the actual balance status and 24h usage without runway estimate when quota=$quota and daily usage=$usage',
  async ({ quota, usage, health, usageLabel }) => {
    const balance = await renderBalance(quota, usage)
    expect(await balance.findByText(health)).toBeVisible()
    const recentUsage = balance.getByText('Last 24h usage').parentElement
    expect(recentUsage).not.toBeNull()
    expect(
      await within(recentUsage as HTMLElement).findByText(usageLabel)
    ).toBeVisible()
    expect(balance.queryByText(/Runway/)).not.toBeInTheDocument()
  }
)

it('does not claim spending is zero or the balance is healthy when usage cannot be loaded', async () => {
  const balance = await renderBalance(100000000, null)
  expect(await balance.findByText('Not available')).toBeVisible()
  expect(balance.queryByText('No recent usage')).not.toBeInTheDocument()
  expect(balance.queryByText('Sufficient balance')).not.toBeInTheDocument()
  expect(balance.getByText('$200')).toBeVisible()
})

it('does not label missing account quota as a depleted balance', async () => {
  const balance = await renderBalance(undefined, 0)
  expect(await balance.findByText('—')).toBeVisible()
  expect(balance.queryByText('Insufficient balance')).not.toBeInTheDocument()
  expect(balance.queryByText('Sufficient balance')).not.toBeInTheDocument()
})
