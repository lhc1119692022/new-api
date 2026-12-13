import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import * as session from '@/lib/auth-session'
import { Route as rootGuard } from '@/routes/__root'
import { Route as protectedGuard } from '@/routes/_authenticated/route'
import { useAuthStore, type AuthBundle } from '@/stores/auth-store'

const bundle: AuthBundle = {
  access_token: 'fixture',
  token_type: 'Bearer',
  access_expires_at: Math.floor(Date.now() / 1000) + 600,
  user: { id: 42, username: 'fixture-user', role: 1 },
  session: {
    sid: 'fixture-session',
    current: true,
    login_method: 'password',
    ip: '127.0.0.1',
    user_agent: 'fixture',
    created_at: 100,
    last_active_at: 100,
    expires_at: 1000,
  },
}
const profile = '/profile?view=preferences#language'
const clients: QueryClient[] = []

afterEach(() => {
  cleanup()
  clients.splice(0).forEach((client) => client.clear())
  vi.restoreAllMocks()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
})

function visit(path = profile, coldStatus = false) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(queryClient)
  if (!coldStatus) queryClient.setQueryData(['status'], { setup: true })
  const root = createRootRouteWithContext<{ queryClient: QueryClient }>()({
    beforeLoad: rootGuard.options.beforeLoad,
    component: coldStatus ? rootGuard.options.component : undefined,
  })
  const protectedRoute = createRoute({
    getParentRoute: () => root,
    id: '_authenticated',
    beforeLoad: protectedGuard.options.beforeLoad,
    errorComponent: protectedGuard.options.errorComponent,
  })
  const loadData = vi.fn(() => 'loaded')
  const router = createRouter({
    context: { queryClient },
    history: createMemoryHistory({ initialEntries: [path] }),
    routeTree: root.addChildren([
      protectedRoute.addChildren([
        createRoute({
          getParentRoute: () => protectedRoute,
          path: '/profile',
          loader: loadData,
          component: () => <div>Private profile</div>,
        }),
      ]),
      createRoute({
        getParentRoute: () => root,
        path: '/sign-in',
        component: () => <div>Sign in page</div>,
      }),
      createRoute({
        getParentRoute: () => root,
        path: '/pricing',
        component: () => <div>Public pricing</div>,
      }),
    ]),
  })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return { router, loadData }
}

it('keeps the protected URL on a throttled bootstrap, waits and retries only on request', async () => {
  const user = userEvent.setup()
  const bootstrap = vi
    .spyOn(session, 'bootstrapAuthentication')
    .mockResolvedValue({
      kind: 'transient_error',
      error: { response: { status: 429, headers: { 'retry-after': '1' } } },
    })
  const resolve = vi
    .spyOn(session, 'resolveAuthentication')
    .mockResolvedValue({ kind: 'authenticated', bundle })
  const { router, loadData } = visit()
  const retry = await screen.findByRole('button', { name: 'Retry' })
  expect(screen.getByText('Too many requests')).toBeVisible()
  expect(retry).toBeDisabled()
  expect(router.state.location.href).toBe(profile)
  expect(screen.queryByText('Private profile')).toBeNull()
  expect(screen.queryByText('Sign in page')).toBeNull()
  expect(loadData).not.toHaveBeenCalled()
  await waitFor(() => expect(retry).toBeEnabled(), { timeout: 2500 })
  expect(bootstrap).toHaveBeenCalledTimes(1)
  expect(resolve).not.toHaveBeenCalled()
  bootstrap.mockImplementation(async () => {
    useAuthStore.getState().auth.setBundle(bundle)
    return { kind: 'authenticated', bundle }
  })
  await user.click(retry)
  expect(await screen.findByText('Private profile')).toBeVisible()
  expect(bootstrap).toHaveBeenCalledTimes(2)
  expect(loadData).toHaveBeenCalledTimes(1)
  expect(router.state.location.href).toBe(profile)
})

it('blocks stale credentials when a refresh is temporarily unavailable', async () => {
  useAuthStore.getState().auth.setBundle({ ...bundle, access_expires_at: 1 })
  vi.spyOn(session, 'bootstrapAuthentication').mockResolvedValue({
    kind: 'transient_error',
    error: { response: { status: 503 } },
  })
  const resolve = vi
    .spyOn(session, 'resolveAuthentication')
    .mockResolvedValue({ kind: 'anonymous' })
  const { loadData } = visit()
  expect(await screen.findByRole('button', { name: 'Retry' })).toBeEnabled()
  expect(resolve).not.toHaveBeenCalled()
  expect(loadData).not.toHaveBeenCalled()
  expect(screen.queryByText('Private profile')).toBeNull()
})

it('does not repeat the throttled public status request while showing the session retry screen', async () => {
  const limited = { response: { status: 429 } }
  const get = vi.spyOn(api, 'get').mockRejectedValue(limited)
  vi.spyOn(session, 'bootstrapAuthentication').mockResolvedValue({
    kind: 'transient_error',
    error: limited,
  })
  const resolve = vi.spyOn(session, 'resolveAuthentication')
  visit(profile, true)
  expect(await screen.findByRole('button', { name: 'Retry' })).toBeEnabled()
  expect(get.mock.calls.map(([url]) => url)).toEqual(['/api/status'])
  expect(resolve).not.toHaveBeenCalled()
})

it('checks a hintless session and preserves the original address on a confirmed anonymous retry', async () => {
  const user = userEvent.setup()
  vi.spyOn(session, 'bootstrapAuthentication').mockResolvedValue({
    kind: 'anonymous',
  })
  const resolve = vi
    .spyOn(session, 'resolveAuthentication')
    .mockResolvedValueOnce({
      kind: 'transient_error',
      error: { response: { status: 429 } },
    })
    .mockResolvedValue({ kind: 'anonymous' })
  const { router, loadData } = visit()
  const retry = await screen.findByRole('button', { name: 'Retry' })
  expect(resolve).toHaveBeenCalledTimes(1)
  expect(loadData).not.toHaveBeenCalled()
  expect(retry).toBeEnabled()
  await user.click(retry)
  expect(await screen.findByText('Sign in page')).toBeVisible()
  expect(router.state.location.search).toMatchObject({ redirect: profile })
  expect(resolve).toHaveBeenCalledTimes(2)
})

it('does not block public pages during a temporary bootstrap failure', async () => {
  vi.spyOn(session, 'bootstrapAuthentication').mockResolvedValue({
    kind: 'transient_error',
    error: { response: { status: 429 } },
  })
  const resolve = vi.spyOn(session, 'resolveAuthentication')
  visit('/pricing')
  expect(await screen.findByText('Public pricing')).toBeVisible()
  expect(resolve).not.toHaveBeenCalled()
})
