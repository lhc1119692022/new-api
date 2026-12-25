import { readFileSync } from 'node:fs'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { SIDEBAR_DRAWER_BREAKPOINT } from '@/components/ui/sidebar'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { Pricing } from '..'

vi.mock('@visactor/react-vchart', () => ({ VChart: () => null }))
vi.mock('@visactor/vchart', () => ({
  ThemeManager: { setCurrentTheme: vi.fn() },
}))

const originalUser = useAuthStore.getState().auth.user
let client: QueryClient

afterEach(() => {
  client.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  useAuthStore.getState().auth.setUser(originalUser)
})

async function visitCatalog(width: number, role: number, pending = false) {
  vi.stubGlobal('innerWidth', width)
  useAuthStore
    .getState()
    .auth.setUser(
      role === ROLE.GUEST ? null : { id: 1, username: 'Preview', role }
    )
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (pending && path === '/api/pricing') return new Promise<never>(() => {})
    return { data: { success: true, data: [] } }
  })
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  client.setQueryData(['status'], {})
  client.setQueryData(['notice'], { success: true, data: '' })
  if (!pending) {
    client.setQueryData(['pricing'], { success: true, data: [], vendors: [] })
  }
  const root = createRootRoute()
  const pricing = createRoute({
    getParentRoute: () => root,
    path: 'pricing/',
    component: Pricing,
  })
  const router = createRouter({
    routeTree: root.addChildren([pricing]),
    history: createMemoryHistory({
      initialEntries: ['/pricing?search=example'],
    }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  if (width < SIDEBAR_DRAWER_BREAKPOINT) {
    expect(
      screen.queryByRole('complementary', { name: 'Console' })
    ).not.toBeInTheDocument()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Expand sidebar' })
    )
  }
  return screen.findByRole('complementary', { name: 'Console' })
}

test('the pending navigation drawer reserves the configured rows without exposing inactive links', async () => {
  const sidebar = await visitCatalog(390, ROLE.USER, true)
  const placeholder = sidebar.querySelector('[data-sidebar-key="models"]')
  expect(placeholder).toBeInTheDocument()
  expect(placeholder?.closest('[inert]')).toHaveAttribute('aria-hidden', 'true')
  expect(
    within(sidebar).queryByRole('link', { name: 'Model Square' })
  ).toBeNull()
  client.setQueryData(['pricing'], { success: true, data: [], vendors: [] })
  expect(
    await within(sidebar).findByRole('link', { name: 'Model Square' })
  ).toBe(placeholder)
})

test('the sidebar toggle controls the loading rail and retains the chosen width when the catalog arrives', async () => {
  const sidebar = await visitCatalog(1280, ROLE.USER, true)
  expect(sidebar).toHaveAttribute('aria-busy', 'true')
  await userEvent.click(
    screen.getByRole('button', { name: 'Collapse sidebar' })
  )
  client.setQueryData(['pricing'], { success: true, data: [], vendors: [] })
  expect(
    await within(sidebar).findByRole('link', { name: 'Model Square' })
  ).toBeVisible()
  expect(sidebar.closest('[data-state]')).toHaveAttribute(
    'data-state',
    'collapsed'
  )
  expect(sidebar).not.toHaveAttribute('aria-busy', 'true')
})

test('the catalog toolbar uses the compact search height and controls the actual sidebar by keyboard', async () => {
  const user = userEvent.setup()
  const sidebar = await visitCatalog(1280, ROLE.USER)
  render(<style>{readFileSync('src/styles/magirouter.css', 'utf8')}</style>)
  expect(screen.getByRole('button', { name: 'Search models...' })).toHaveStyle({
    height: '32px',
  })
  const toggle = screen.getByRole('button', { name: 'Collapse sidebar' })
  expect(toggle).toHaveAttribute('aria-controls', sidebar.id)
  toggle.focus()
  await user.keyboard('{Enter}')
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(sidebar.closest('[data-state]')).toHaveAttribute(
    'data-state',
    'collapsed'
  )
  await user.keyboard(' ')
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
})

test('a filtered catalog marks the active row, preserves disabled actions and shows the admin sort hint as a badge', async () => {
  const sidebar = await visitCatalog(1280, ROLE.SUPER_ADMIN)
  const nav = within(sidebar)
  const current = nav.getByRole('link', {
    name: 'Model Square',
    current: 'page',
  })
  expect(current).toHaveAttribute('data-active')
  expect(current.closest('[data-sidebar="content"]')).toHaveClass(
    'no-scrollbar'
  )
  expect(
    nav.getByRole('button', { name: 'Activity · unavailable' })
  ).toBeDisabled()
  const management = nav.getByRole('link', { name: /Model management/ })
  expect(within(management).getByText('Sort')).toHaveAttribute(
    'data-slot',
    'badge'
  )
  await userEvent.click(nav.getByText('More tools'))
  expect(nav.getByRole('link', { name: 'Redemption Codes' })).toBeVisible()
})

test('a narrow guest catalog opens its navigation as a drawer with the login action and without admin tools', async () => {
  const sidebar = await visitCatalog(390, ROLE.GUEST)
  expect(sidebar).toHaveAttribute('data-mobile', 'true')
  const nav = within(sidebar)
  expect(nav.getByRole('link', { name: 'Platform home' })).toBeVisible()
  expect(
    nav.getByRole('link', { name: 'Model Square', current: 'page' })
  ).toBeVisible()
  expect(
    nav.getByRole('link', { name: 'Developer documentation' })
  ).toBeVisible()
  expect(nav.getByRole('button', { name: 'Log in / Register' })).toBeVisible()
  expect(nav.queryByText('AI Studio')).toBeNull()
  expect(nav.queryByText('Configuration')).toBeNull()
  expect(nav.queryByText('Account area')).toBeNull()
  expect(nav.queryByRole('link', { name: 'API Keys' })).toBeNull()
  expect(nav.queryByRole('link', { name: 'Top up & billing' })).toBeNull()
  expect(nav.queryByRole('link', { name: /Model management/ })).toBeNull()
})
