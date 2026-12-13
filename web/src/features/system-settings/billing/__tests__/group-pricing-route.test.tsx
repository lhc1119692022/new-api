import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { Route as pricing } from '@/routes/_authenticated/group-pricing'
import { Route as billing } from '@/routes/_authenticated/system-settings/billing/$section'
import { useAuthStore } from '@/stores/auth-store'

let client: QueryClient

afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
})

async function openPricing(path: string, role: number) {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'operator', role })
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/option/') {
      return {
        data: {
          success: true,
          data: [{ key: 'GroupRatio', value: '{"standard":0.75}' }],
        },
      }
    }
    if (url === '/api/option/model_pricing') {
      return { data: { success: true, data: { entries: [], options: {} } } }
    }
    throw new Error(`Unexpected request: ${url}`)
  })
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const standalone = createRoute({
    getParentRoute: () => auth,
    path: 'group-pricing',
    component: pricing.options.component,
    beforeLoad: pricing.options.beforeLoad as () => void,
  })
  const settings = createRoute({
    getParentRoute: () => auth,
    path: 'system-settings/billing/$section',
    component: billing.options.component,
  })
  const forbidden = createRoute({ getParentRoute: () => root, path: '403' })
  const router = createRouter({
    routeTree: root.addChildren([
      auth.addChildren([standalone, settings]),
      forbidden,
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return { router, get }
}

it.each(['/group-pricing', '/system-settings/billing/group-pricing'])(
  'opens the group editor with its saved values and page actions at %s without a redirect',
  async (path) => {
    const { router } = await openPricing(path, ROLE.SUPER_ADMIN)
    expect(await screen.findByDisplayValue('standard')).toBeVisible()
    expect(router.state.location.pathname).toBe(path)
    expect(
      screen.getByRole('heading', { level: 1, name: 'Group Pricing' })
    ).toBeVisible()
    expect(screen.getByRole('spinbutton', { name: 'Ratio' })).toHaveValue(0.75)
    expect(
      screen.getByRole('button', { name: 'Save group settings' })
    ).toBeVisible()
  }
)

it.each([ROLE.USER, ROLE.ADMIN])(
  'blocks direct access for role %i before loading system settings',
  async (role) => {
    const { router, get } = await openPricing('/group-pricing', role)
    expect(router.state.location.pathname).toBe('/403')
    expect(get).not.toHaveBeenCalled()
  }
)
