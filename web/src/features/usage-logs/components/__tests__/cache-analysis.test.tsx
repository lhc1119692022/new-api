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
import i18next from 'i18next'
import { toast } from 'sonner'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { STATUS_QUERY_KEY } from '@/lib/status-query'
import { useAuthStore } from '@/stores/auth-store'

import { UsageLogs } from '../../index'

const analyze = { name: 'Analyze cache' }
const record = {
  type: 2,
  model_name: 'model-a',
  channel: 42,
  prompt_tokens: 16000,
  completion_tokens: 20,
  username: 'private-user',
  request_id: 'private-request',
  other: JSON.stringify({ request_path: '/v1/responses', cache_tokens: 0 }),
}
const success = (count: number) => ({ success: true, data: { count } })
const stream = (...rows: unknown[]) =>
  new Response(rows.map((row) => JSON.stringify(row)).join('\n'))

let client: QueryClient

afterEach(() => {
  cleanup()
  client.clear()
  useAuthStore.getState().auth.reset()
  vi.restoreAllMocks()
})

function renderLogs(role: number, query = '') {
  useAuthStore.setState((state) => ({
    auth: {
      ...state.auth,
      user: { id: 7, username: 'viewer', role },
      accessToken: 'test-token',
      accessExpiresAt: Math.floor(Date.now() / 1000) + 3600,
    },
  }))
  vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
    if (url.includes('/stat')) {
      return { data: { success: true, data: { quota: 0, rpm: 0, tpm: 0 } } }
    }
    if (url === '/api/subscription/admin/plans' || url === '/api/group/') {
      return { data: { success: true, data: [] } }
    }
    if (url === '/api/subscription/self') {
      return { data: { success: true, data: { subscriptions: [] } } }
    }
    if (url === '/api/user/self/groups') {
      return { data: { success: true, data: {} } }
    }
    return { data: { success: true, data: { items: [], total: 200 } } }
  })
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const logs = createRoute({
    getParentRoute: () => auth,
    path: '/usage-logs/$section',
    component: UsageLogs,
    validateSearch: (search: Record<string, unknown>) => search,
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([logs])]),
    history: createMemoryHistory({
      initialEntries: [`/usage-logs/common${query}`],
    }),
  })
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  client.setQueryData(STATUS_QUERY_KEY, { log_export_enabled: false })
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return router
}

it('never offers analysis or initiates an export for ordinary users', async () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(stream())
  renderLogs(ROLE.USER)
  await screen.findByRole('heading', { name: 'LLM Logs' })
  expect(screen.queryByRole('button', analyze)).toBeNull()
  expect(fetchSpy).not.toHaveBeenCalled()
})

it('runs only on demand, applies all users-only filters without pagination and shows complete weighted results', async () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    stream(
      record,
      {
        ...record,
        prompt_tokens: 48000,
        other: JSON.stringify({
          request_path: '/v1/responses',
          cache_tokens: 32000,
        }),
      },
      { ...record, prompt_tokens: 900 },
      success(3)
    )
  )
  const user = userEvent.setup()
  renderLogs(
    ROLE.ADMIN,
    '?page=3&pageSize=1&type=%5B%222%22%5D&startTime=1760000000000&endTime=1760000600000&channel=42&model=model-a&token=key-a&group=group-a&username=user-a&requestId=req-a&upstreamRequestId=up-a'
  )
  await user.click(await screen.findByRole('tab', { name: 'Users Only' }))
  const trigger = screen.getByRole('button', analyze)
  expect(fetchSpy).not.toHaveBeenCalled()
  trigger.focus()
  await user.keyboard('{Enter}')
  const dialog = within(await screen.findByRole('dialog'))
  const table = await dialog.findByRole('table')
  expect(fetchSpy).toHaveBeenCalledTimes(1)
  const url = new URL(String(fetchSpy.mock.calls[0][0]), 'http://localhost')
  expect(url.pathname).toBe('/api/log/export')
  expect(Object.fromEntries(url.searchParams)).toEqual({
    start_timestamp: '1760000000',
    end_timestamp: '1760000600',
    channel: '42',
    type: '2',
    token_name: 'key-a',
    model_name: 'model-a',
    group: 'group-a',
    username: 'user-a',
    request_id: 'req-a',
    upstream_request_id: 'up-a',
    exclude_admins: 'true',
  })
  expect(
    within(table)
      .getAllByRole('cell')
      .map((cell) => cell.textContent)
  ).toEqual(['#42', 'Responses', 'model-a', '2', '1 (50%)', '1 (50%)', '50%'])
  expect(dialog.getByText('Eligible requests: 2 of 3 logs')).toBeVisible()
  expect(dialog.getByText(/Older logs counted as zero: 1/)).toBeVisible()
  expect(dialog.queryByText(/private-/)).toBeNull()
  await user.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await user.click(screen.getByRole('tab', { name: 'Only Mine' }))
  expect(screen.queryByRole('button', analyze)).toBeNull()
  expect(fetchSpy).toHaveBeenCalledTimes(1)
})

it('switches only the weighted denominator without another export and omits the rate for all-zero groups', async () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    stream(
      record,
      {
        ...record,
        prompt_tokens: 48000,
        other: JSON.stringify({
          request_path: '/v1/responses',
          cache_tokens: 32000,
        }),
      },
      { ...record, channel: 43 },
      success(3)
    )
  )
  const user = userEvent.setup()
  renderLogs(ROLE.ADMIN)
  await user.click(await screen.findByRole('button', analyze))
  const dialog = within(await screen.findByRole('dialog'))
  const table = within(await dialog.findByRole('table'))
  const toggle = dialog.getByRole('checkbox', {
    name: 'Exclude zero reads from the weighted rate',
  })
  expect(toggle).not.toBeChecked()
  expect(table.getByRole('row', { name: /#42/ })).toHaveTextContent(/50%$/)
  expect(table.getByRole('row', { name: /#43/ })).toHaveTextContent(/0%$/)
  toggle.focus()
  await user.keyboard(' ')
  expect(toggle).toBeChecked()
  expect(table.getByRole('row', { name: /#42/ })).toHaveTextContent(/66\.67%$/)
  expect(table.getByRole('row', { name: /#43/ })).toHaveTextContent(/—$/)
  const previous = i18next.language
  i18next.addResourceBundle('fr', 'translation', { Channel: 'Canal' })
  try {
    await act(async () => {
      await i18next.changeLanguage('fr')
    })
    expect(table.getByRole('row', { name: /#42/ })).toHaveTextContent(/66,67%$/)
  } finally {
    await act(async () => {
      await i18next.changeLanguage(previous)
    })
    i18next.removeResourceBundle('fr', 'translation')
  }
  await user.click(toggle)
  expect(table.getByRole('row', { name: /#42/ })).toHaveTextContent(/50%$/)
  expect(fetchSpy).toHaveBeenCalledTimes(1)
})

it.each([
  ['missing success line', [record]],
  [
    'server failure',
    [record, { success: false, message: 'Failed to export logs' }],
  ],
  ['mismatched count', [record, success(2)]],
])(
  'does not publish partial results on %s and retries from scratch',
  async (_, rows) => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(stream(...rows))
      .mockResolvedValueOnce(stream({ ...record, other: '' }, success(1)))
    const user = userEvent.setup()
    renderLogs(ROLE.ADMIN)
    await user.click(await screen.findByRole('button', analyze))
    const dialog = within(await screen.findByRole('dialog'))
    expect(await dialog.findByText('Cache analysis failed')).toBeVisible()
    expect(dialog.queryByRole('table')).toBeNull()
    await user.click(dialog.getByRole('button', { name: 'Retry' }))
    expect(await dialog.findByText('No eligible requests')).toBeVisible()
    expect(dialog.getByText('Eligible requests: 0 of 1 logs')).toBeVisible()
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  }
)

it('cancels a pending stream, ignores its late completion and removes the result when filters change', async () => {
  let finish!: (response: Response) => void
  const fetchSpy = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve
        })
    )
    .mockResolvedValueOnce(stream(success(0)))
  const toastSpy = vi.spyOn(toast, 'error')
  const user = userEvent.setup()
  const router = renderLogs(ROLE.SUPER_ADMIN)
  await user.click(await screen.findByRole('button', analyze))
  const dialog = within(await screen.findByRole('dialog'))
  expect(dialog.getByRole('status')).toHaveTextContent('Scanning logs')
  await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1))
  const signal = fetchSpy.mock.calls[0][1]?.signal
  expect(signal?.aborted).toBe(false)
  await user.click(dialog.getByRole('button', { name: 'Cancel' }))
  expect(signal?.aborted).toBe(true)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await user.click(screen.getByRole('button', analyze))
  await screen.findByText('Eligible requests: 0 of 0 logs')
  await act(async () => finish(stream(record, success(1))))
  expect(screen.getByText('No eligible requests')).toBeVisible()
  expect(toastSpy).not.toHaveBeenCalled()
  await act(() =>
    router.navigate({
      to: '/usage-logs/$section',
      params: { section: 'common' },
      search: { model: 'new' },
    })
  )
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

it('aborts in-flight analysis when the viewer loses administrator access', async () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
    (_, init) =>
      new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(init.signal?.reason)
        )
      })
  )
  const user = userEvent.setup()
  renderLogs(ROLE.ADMIN)
  await user.click(await screen.findByRole('button', analyze))
  await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1))
  const signal = fetchSpy.mock.calls[0][1]?.signal
  act(() =>
    useAuthStore
      .getState()
      .auth.setUser({ id: 7, username: 'viewer', role: ROLE.USER })
  )
  await waitFor(() => expect(signal?.aborted).toBe(true))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByRole('button', analyze)).toBeNull()
})
