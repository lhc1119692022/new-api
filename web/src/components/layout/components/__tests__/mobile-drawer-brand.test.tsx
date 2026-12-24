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
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { DEFAULT_LOGO, DEFAULT_SYSTEM_NAME } from '@/lib/constants'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { MobileDrawer } from '../mobile-drawer'
import { PublicHeader } from '../public-header'

vi.mock('@/hooks/use-status', () => ({
  useStatus: () => ({
    status: { HeaderNavModules: {} },
    loading: false,
  }),
}))

vi.mock('@/context/theme-provider', () => ({
  useTheme: () => ({ resolvedTheme: 'light', setTheme: vi.fn() }),
}))

function resetSystemConfigStore() {
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
}

async function renderWithRouter(ui: () => ReactNode) {
  const root = createRootRoute({ component: ui })
  const home = createRoute({ getParentRoute: () => root, path: '/' })
  const router = createRouter({
    routeTree: root.addChildren([home]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return router
}

beforeEach(() => {
  resetSystemConfigStore()
  useSystemConfigStore.getState().setLoading(false)
  useSystemConfigStore.getState().setConfig({
    systemName: DEFAULT_SYSTEM_NAME,
    logo: DEFAULT_LOGO,
  })
})

afterEach(() => {
  resetSystemConfigStore()
})

test('opening the mobile drawer from PublicHeader renders the default wordmark once without duplicate site text', async () => {
  const user = userEvent.setup()
  await renderWithRouter(() => (
    <PublicHeader showBanner={false} showNotifications={false} />
  ))

  await user.click(
    screen.getByRole('button', { name: /Open menu|打开导航菜单/ })
  )

  const drawer = within(await screen.findByRole('dialog'))
  const brandLink = drawer.getByRole('link', {
    name: /MagiRouter (Home|主页)/,
  })
  expect(brandLink).toHaveAttribute('href', '/')
  expect(
    within(brandLink).getByRole('img', { name: 'MagiRouter' })
  ).toHaveAttribute('viewBox', '0 0 2762 512')
  expect(within(brandLink).queryByText('MagiRouter')).toBeNull()
  expect(brandLink.textContent?.trim()).toBe('')
})

test('opening the mobile drawer with a custom site name renders the site name once without duplication', async () => {
  const user = userEvent.setup()
  useSystemConfigStore.getState().setConfig({
    systemName: 'Operator Portal',
    logo: DEFAULT_LOGO,
  })
  await renderWithRouter(() => (
    <PublicHeader showBanner={false} showNotifications={false} />
  ))

  await user.click(
    screen.getByRole('button', { name: /Open menu|打开导航菜单/ })
  )

  const drawer = within(await screen.findByRole('dialog'))
  const brandLink = drawer.getByRole('link', {
    name: /Operator Portal (Home|主页)/,
  })
  expect(within(brandLink).getAllByText('Operator Portal')).toHaveLength(1)
})

test('MobileDrawer keeps rendering an icon logo alongside an explicit site name for icon-only callers', async () => {
  await renderWithRouter(() => (
    <MobileDrawer
      isOpen
      onClose={vi.fn()}
      homeUrl='/'
      displayLogo={<img src='/logo.png' alt='Custom icon' />}
      displaySiteName='Custom Gateway'
      loading={false}
      logoLoaded
      mobileLinksList={[]}
      showAuthButtons={false}
      user={null}
    />
  ))

  const drawer = within(await screen.findByRole('dialog'))
  const brandLink = drawer.getByRole('link', { name: /Custom Gateway/ })
  expect(
    within(brandLink).getByRole('img', { name: 'Custom icon' })
  ).toBeVisible()
  expect(within(brandLink).getAllByText('Custom Gateway')).toHaveLength(1)
})

test('MobileDrawer gives sign in and sign up an equal half of the row so neither leaves the screen', async () => {
  await renderWithRouter(() => (
    <MobileDrawer
      isOpen
      onClose={vi.fn()}
      homeUrl='/'
      displayLogo={null}
      loading={false}
      logoLoaded
      mobileLinksList={[]}
      showAuthButtons
      user={null}
    />
  ))

  const drawer = within(await screen.findByRole('dialog'))
  const signIn = drawer.getByRole('button', { name: 'Sign in' })
  const signUp = drawer.getByRole('button', { name: 'Sign up' })
  expect(signIn.parentElement).toBe(signUp.parentElement)
  expect(signIn.parentElement).toHaveClass('grid', 'grid-cols-2')
  for (const action of [signIn, signUp]) {
    expect(action).toHaveClass('w-full', 'min-w-0')
  }
})

test('MobileDrawer replaces a full brand lockup with a loading skeleton while brand config is loading', async () => {
  await renderWithRouter(() => (
    <MobileDrawer
      isOpen
      onClose={vi.fn()}
      homeUrl='/'
      displayLogo={<span>Loaded Lockup</span>}
      brandAriaLabel='MagiRouter Home'
      loading
      logoLoaded
      mobileLinksList={[]}
      showAuthButtons={false}
      user={null}
    />
  ))

  const drawer = within(await screen.findByRole('dialog'))
  const brandLink = drawer.getByRole('link', { name: 'MagiRouter Home' })
  expect(within(brandLink).queryByText('Loaded Lockup')).toBeNull()
})
