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
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { channelSchema } from '../../types'
import { ChannelsPrimaryButtons } from '../channels-primary-buttons'
import { ChannelsProvider } from '../channels-provider'
import { ChannelsTable } from '../channels-table'

const originalAuth = useAuthStore.getState().auth
const channelName = 'Production routing for long-context inference requests'
let client: QueryClient

beforeEach(() => {
  localStorage.clear()
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  useAuthStore.setState({
    auth: {
      ...originalAuth,
      user: { id: 1, username: 'root', role: ROLE.SUPER_ADMIN },
    },
  })
  const channel = channelSchema.parse({
    id: 1,
    name: channelName,
    type: 1,
    key: '',
    status: 1,
    created_time: 1,
    test_time: 0,
    response_time: 0,
    balance_updated_time: 0,
    priority: 25,
    weight: 10,
    group: 'primary,backup',
    models: 'gpt-4o',
    setting: '{"upstream_group_ratio":0.0000125}',
    settings:
      '{"upstream_ratio_update_check_enabled":true,"upstream_ratio_update_last_status":"unsupported"}',
  })
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/channel') {
      const disabled = { ...channel, id: 2, name: 'Paused', status: 2 }
      return {
        data: {
          success: true,
          data: { items: [channel, disabled], total: 2, type_counts: { 1: 2 } },
        },
      }
    }
    return { data: { success: true, data: [] } }
  })
})

afterEach(() => {
  cleanup()
  client.clear()
  localStorage.clear()
  vi.restoreAllMocks()
  useAuthStore.setState({ auth: originalAuth })
})

async function renderCards() {
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const channels = createRoute({
    getParentRoute: () => auth,
    path: '/channels/',
    component: () => (
      <ChannelsProvider>
        <ChannelsPrimaryButtons />
        <ChannelsTable />
      </ChannelsProvider>
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([channels])]),
    history: createMemoryHistory({ initialEntries: ['/channels/'] }),
  })
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return screen.findByRole('article', { name: channelName })
}

test('channel cards share a single surface and reflow metrics when narrow', async () => {
  const card = await renderCards()
  const surface = card.closest('[data-slot="data-table-card"]')
  expect(surface?.parentElement).toHaveClass(
    'flat-grid',
    'is-cells',
    'grid-cols-[repeat(auto-fill,minmax(min(100%,23rem),1fr))]'
  )
  expect(
    card.querySelector('.mr-card, .mr-card-inset, .mr-card-paper')
  ).toBeNull()
  expect(card).toHaveClass('@container', 'min-w-0')
  expect(card.querySelector('dl')).toHaveClass(
    'grid-cols-2',
    '@xs:grid-cols-[minmax(0,1fr)_auto_auto]'
  )
  // Metrics sit between the title and the groups without lines around them.
  expect(card.querySelector('.border-y, .border-t, .border-b')).toBeNull()
  expect(within(card).getByText(channelName)).toBeVisible()
  expect(within(card).getByText('primary')).toBeVisible()
  expect(within(card).getByText('backup')).toBeVisible()
  expect(within(card).getByRole('button', { name: 'Disable' })).toBeEnabled()
  const paused = screen.getByRole('article', { name: 'Paused' })
  expect(within(paused).getByRole('button', { name: 'Enable' })).toBeEnabled()
  expect(paused.closest('[data-slot="data-table-card"]')).toHaveClass(
    '[--data-table-card-bg:var(--table-disabled)]'
  )
})

test('a small upstream multiplier keeps its precision in both views', async () => {
  const user = userEvent.setup()
  const card = await renderCards()
  expect(within(card).getByText('0.0000125x')).toBeVisible()
  expect(
    within(card).getByRole('img', {
      name: 'Upstream does not expose public group ratios for auto-detection',
    })
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Table view' }))
  const table = await screen.findByRole('table')
  expect(within(table).getAllByText('0.0000125x')).toHaveLength(2)
  expect(
    within(table).getAllByRole('img', {
      name: 'Upstream does not expose public group ratios for auto-detection',
    })
  ).toHaveLength(2)
})

test('card controls remain editable and selection carries through view switches', async () => {
  const user = userEvent.setup()
  const card = await renderCards()
  await user.click(within(card).getByRole('button', { name: '25' }))
  expect(within(card).getByRole('textbox')).toHaveValue('25')
  await user.keyboard('{Escape}')
  expect(within(card).getByRole('button', { name: '10' })).toBeEnabled()
  expect(
    within(card).getByRole('button', { name: 'Test Connection' })
  ).toBeEnabled()
  await user.click(screen.getByRole('switch', { name: 'Batch Operations' }))
  await user.click(within(card).getByRole('checkbox', { name: 'Select row' }))
  expect(card.closest('[data-slot="data-table-card"]')).toHaveAttribute(
    'data-state',
    'selected'
  )
  await user.click(screen.getByRole('button', { name: 'Table view' }))
  const table = await screen.findByRole('table')
  expect(
    within(table).getAllByRole('checkbox', { name: 'Select row' })[0]
  ).toBeChecked()
  await user.click(screen.getByRole('button', { name: 'Card view' }))
  const restored = await screen.findByRole('article', { name: channelName })
  expect(
    within(restored).getByRole('checkbox', { name: 'Select row' })
  ).toBeChecked()
})
