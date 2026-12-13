import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createRootRoute,
  createRoute,
  createRouter,
  createMemoryHistory,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { Route as channelStatusRoute } from '@/routes/_authenticated/channel-status'
import { useAuthStore } from '@/stores/auth-store'

import { GroupStatusPanel } from '../group-status-panel'

const sample = [
  {
    categoryName: 'North',
    monitors: [
      {
        name: 'Chat A',
        status: 1,
        uptime: 0.99,
        uptimeKnown: true,
        latencyMs: 120,
      },
      {
        name: 'Chat B',
        status: 0,
        uptime: 0.95,
        uptimeKnown: true,
        latencyMs: 80,
      },
    ],
  },
  {
    categoryName: 'South',
    monitors: [{ name: 'Voice', status: 1, uptime: 1, uptimeKnown: true }],
  },
  {
    categoryName: 'No signal',
    monitors: [
      { name: 'New model', status: -1, uptime: 0, uptimeKnown: false },
    ],
  },
]

let client: QueryClient

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
  client.clear()
})

async function setup(
  enabled: boolean,
  path = '/',
  role: number = ROLE.ADMIN,
  compact = false,
  groups = sample
) {
  useAuthStore.getState().auth.setUser({
    id: role >= ROLE.ADMIN ? 2 : 7,
    username: role >= ROLE.ADMIN ? 'admin' : 'member',
    role,
  })
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(['status'], { uptime_kuma_enabled: enabled })
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValue({ data: { success: true, data: groups } })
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
  return { get, router }
}

it('navigates from partial group health to the original filtered monitor list and allows clearing the filter', async () => {
  const { router } = await setup(true)
  const group = await screen.findByRole('link', { name: /North/ })
  expect(group).toHaveTextContent('Degraded')
  expect(group).toHaveTextContent('97.00%')
  expect(group).toHaveAttribute('href', '/channel-status?group=North')
  expect(
    within(await screen.findByRole('link', { name: /No signal/ })).getByText(
      'Awaiting data'
    )
  ).toBeVisible()
  expect(screen.queryByText('0.00%')).not.toBeInTheDocument()
  await userEvent.click(group)
  expect(await screen.findByText('Chat A')).toBeVisible()
  expect(screen.queryByText('Voice')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('link', { name: 'Show all groups' }))
  expect(await screen.findByText('Voice')).toBeVisible()
  expect(router.state.location.search).not.toHaveProperty('group')
})

it('keeps compact group names and individual route states accessible without success rates or latency', async () => {
  const groupName = 'North international traffic extended routing group'
  await setup(true, '/', ROLE.ADMIN, true, [
    {
      categoryName: groupName,
      monitors: [
        {
          name: '⚡ Primary route',
          status: 1,
          uptime: 0.99,
          uptimeKnown: true,
          latencyMs: 120,
        },
        {
          name: '备用线路',
          status: 0,
          uptime: 0.95,
          uptimeKnown: true,
          latencyMs: 80,
        },
      ],
    },
    sample[2],
  ])

  const group = await screen.findByRole('link', { name: new RegExp(groupName) })
  const row = within(group)
  expect(group).toHaveAttribute('data-compact', 'true')
  expect(row.getByText(groupName)).toHaveAttribute('title', groupName)
  expect(row.getByText(groupName)).toHaveClass('truncate')
  const primary = row.getByRole('img', {
    name: '⚡ Primary route · Operational',
  })
  expect(primary).toHaveTextContent('⚡')
  expect(primary).toHaveAttribute('title', '⚡ Primary route · Operational')
  expect(primary).toHaveAttribute('data-tone', 'healthy')
  expect(row.getByRole('img', { name: '备用线路 · Outage' })).toHaveTextContent(
    '备'
  )
  expect(group).not.toHaveTextContent(/%|\bms\b|Monitors:/)
  expect(
    screen.getByRole('img', { name: 'New model · Awaiting data' })
  ).toHaveAttribute('data-tone', 'unknown')

  await userEvent.click(group)
  expect(await screen.findByText('⚡ Primary route')).toBeVisible()
  expect(screen.queryByText('New model')).not.toBeInTheDocument()
})

it('does not query monitoring on a disabled status-page deep link', async () => {
  const { get } = await setup(false, '/channel-status?group=North')
  expect(await screen.findByText('Monitoring is not published.')).toBeVisible()
  expect(get).not.toHaveBeenCalled()
  expect(screen.queryByText('Chat A')).not.toBeInTheDocument()
})

it('shows a confirmed zero but leaves a zero from the previous server without availability metadata unknown', async () => {
  const { get } = await setup(true, '/channel-status')
  await screen.findByText('Chat A')
  get.mockResolvedValue({
    data: {
      success: true,
      data: [
        {
          categoryName: 'Comparison',
          monitors: [
            { name: 'Legacy monitor', group: 'Example', status: 0, uptime: 0 },
            {
              name: 'Measured monitor',
              group: 'Example',
              status: 0,
              uptime: 0,
              uptimeKnown: true,
            },
          ],
        },
      ],
    },
  })
  await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  await screen.findByText('Measured monitor')
  expect(screen.getAllByText('0.00%')).toHaveLength(1)
  expect(screen.getByText('—')).toBeVisible()
})

it('distinguishes an obsolete group link from all groups instead of silently showing the wrong monitors', async () => {
  await setup(true, '/channel-status?group=Retired')
  expect(
    await screen.findByText('This group is no longer published.')
  ).toBeVisible()
  expect(screen.queryByText('Voice')).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Show all groups' })).toBeVisible()
})

it('hides Uptime Kuma groups and skips /api/uptime/status for non-admin users on overview and channel status', async () => {
  const { get } = await setup(true, '/', ROLE.USER)
  expect(
    await screen.findByText('No uptime monitoring configured')
  ).toBeVisible()
  expect(screen.queryByText('North')).not.toBeInTheDocument()
  expect(get).not.toHaveBeenCalledWith('/api/uptime/status')

  cleanup()
  client.clear()
  vi.restoreAllMocks()

  const statusView = await setup(true, '/channel-status', ROLE.USER)
  expect(
    await screen.findByText('No uptime monitoring configured')
  ).toBeVisible()
  expect(screen.queryByText('Chat A')).not.toBeInTheDocument()
  expect(statusView.get).not.toHaveBeenCalledWith('/api/uptime/status')
})
