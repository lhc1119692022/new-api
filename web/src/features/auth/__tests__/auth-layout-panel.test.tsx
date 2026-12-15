import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { ThemeProvider } from '@/context/theme-provider'
import { api } from '@/lib/api'
import { getRetryAfterSeconds } from '@/lib/server-error-message'

import { SignIn } from '../sign-in'
import { SignUp } from '../sign-up'

async function renderAuthLayout(
  statusData: Record<string, unknown>,
  path = '/sign-up'
) {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: statusData,
    },
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const root = createRootRoute()
  const auth = createRoute({
    getParentRoute: () => root,
    id: '(auth)',
  })
  const signUp = createRoute({
    getParentRoute: () => auth,
    path: '/sign-up',
    component: SignUp,
  })
  const signIn = createRoute({
    getParentRoute: () => auth,
    path: '/sign-in',
    component: SignIn,
  })
  const home = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => <div>Home</div>,
  })
  const router = createRouter({
    routeTree: root.addChildren([home, auth.addChildren([signIn, signUp])]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  await router.load()

  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  window.localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

test('reads the retry time from wrapped login failures without treating malformed headers as a delay', () => {
  const now = Date.UTC(2026, 11, 14, 12)
  vi.spyOn(Date, 'now').mockReturnValue(now)
  const retry = (header: string) =>
    getRetryAfterSeconds(
      new Error('login', {
        cause: {
          response: { status: 429, headers: { 'Retry-After': header } },
        },
      })
    )
  expect(retry('180')).toBe(180)
  expect(retry(new Date(now + 37_000).toUTCString())).toBe(37)
  expect(retry('unknown')).toBeUndefined()
  expect(retry('0')).toBeUndefined()
})

test('a throttled login waits for Retry-After before accepting a manual retry without losing the form', async () => {
  const user = userEvent.setup()
  const post = vi
    .spyOn(api, 'post')
    .mockRejectedValueOnce({
      response: { status: 429, headers: { 'retry-after': '1' } },
    })
    .mockRejectedValueOnce({ response: { status: 429, headers: {} } })
  await renderAuthLayout({}, '/sign-in')
  await user.type(await screen.findByLabelText('Username or Email'), 'example')
  await user.type(screen.getByLabelText('Password'), 'fixture-value')
  const submit = screen.getByRole('button', { name: 'Sign in' })
  await user.click(submit)
  expect(await screen.findByText(/Try signing in again in 1 s/)).toBeVisible()
  expect(submit).toBeDisabled()
  await user.click(submit)
  await waitFor(() => expect(submit).toBeEnabled(), { timeout: 2500 })
  expect(screen.getByLabelText('Username or Email')).toHaveValue('example')
  expect(post).toHaveBeenCalledTimes(1)
  await user.click(submit)
  expect(
    await screen.findByText(
      'Too many attempts. Please wait a moment and try again.'
    )
  ).toBeVisible()
  expect(post).toHaveBeenCalledTimes(2)
  expect(submit).toBeEnabled()
})

test.each(['/workspace/#/agent/story', '/canvas/#/flows/scenes'])(
  'keeps the original project %s when switching between login and registration',
  async (target) => {
    const user = userEvent.setup()
    await renderAuthLayout(
      { register_enabled: true },
      `/sign-in?redirect=${encodeURIComponent(target)}`
    )
    const register = await screen.findByRole('link', { name: 'Sign up' })
    expect(
      new URL(
        register.getAttribute('href') ?? '',
        window.location.origin
      ).searchParams.get('redirect')
    ).toBe(target)
    await user.click(register)
    const login = await screen.findByRole('link', { name: 'Sign in' })
    expect(
      new URL(
        login.getAttribute('href') ?? '',
        window.location.origin
      ).searchParams.get('redirect')
    ).toBe(target)
  }
)

test.each(['/sign-in', '/sign-up'])(
  '%s centers a compact form without a surrounding card',
  async (path) => {
    await renderAuthLayout({}, path)
    const body = await screen.findByLabelText('Password')
    expect(body.closest('.auth-card')).toBeNull()
    expect(body.closest('.auth-content')).toHaveClass(
      'w-full',
      'max-w-[364px]',
      'justify-self-center'
    )
  }
)

test.each([
  {
    path: '/sign-in',
    submit: 'Sign in',
    link: 'Sign up',
    heading: 'Create an account',
  },
  {
    path: '/sign-up',
    submit: 'Sign up',
    link: 'Sign in',
    heading: 'Welcome back!',
  },
])(
  '$path shows a single keyboard-accessible account link after the submit button',
  async ({ path, submit, link, heading }) => {
    const user = userEvent.setup()
    await renderAuthLayout({ register_enabled: true }, path)
    const action = await screen.findByRole('button', { name: submit })
    const shortcut = screen.getByRole('link', { name: link })
    expect(shortcut).toAppearAfter(action)
    expect(shortcut).toHaveClass('underline')
    shortcut.focus()
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('heading', { name: heading })).toBeVisible()
  }
)

test.each(['/sign-in', '/sign-up'])(
  '%s lists each enabled policy once with the consent checkbox',
  async (path) => {
    await renderAuthLayout(
      { user_agreement_enabled: true, privacy_policy_enabled: true },
      path
    )
    const consent = await screen.findByRole('checkbox', {
      name: /I have read and agree/,
    })
    expect(consent).not.toBeChecked()
    expect(
      screen.getByRole('link', { name: 'User Agreement' })
    ).toHaveAttribute('href', '/user-agreement')
    expect(
      screen.getByRole('link', { name: 'Privacy Policy' })
    ).toHaveAttribute('href', '/privacy-policy')
  }
)

test.each([{ register_enabled: false }, { self_use_mode_enabled: true }])(
  'sign in hides all sign-up links when access is restricted by %o',
  async (settings) => {
    await renderAuthLayout(
      { ...settings, user_agreement_enabled: true },
      '/sign-in'
    )
    await screen.findByRole('checkbox')
    expect(screen.queryByRole('link', { name: 'Sign up' })).toBeNull()
  }
)

test.each(['/sign-in', '/sign-up'])(
  '%s has no standalone language switcher when there is no site footer',
  async (path) => {
    await renderAuthLayout({}, path)
    await screen.findByRole('banner')
    expect(screen.queryByRole('button', { name: /Change language/ })).toBeNull()
  }
)

test('shows platform advantages, QQ email note, and spam folder hint when auth domains are disabled', async () => {
  await renderAuthLayout({
    auth_domains_enabled: false,
    api_info_enabled: true,
    api_info: [
      { id: 1, route: '主站直连', url: 'https://magirouter.com' },
      { id: 2, route: '备用节点', url: 'https://us.magirouter.com' },
    ],
  })

  expect(await screen.findByText(/One API Key\./)).toBeVisible()
  expect(
    screen.getByText('Registration currently supports QQ Mail (@qq.com) only')
  ).toBeVisible()
  expect(
    screen.getByText(
      'Missing verification code? Check your Spam / Trash folder'
    )
  ).toBeVisible()
  expect(
    screen.queryByText('https://us.magirouter.com')
  ).not.toBeInTheDocument()
})

test('syncs only actual configured domains without fabricating extra entries when enabled', async () => {
  await renderAuthLayout({
    auth_domains_enabled: true,
    auth_domains: [
      { id: 1, route: '主站直连', url: 'https://magirouter.com/v1' },
      { id: 2, route: '香港备用', url: 'https://hk.magirouter.com/' },
    ],
  })

  expect(await screen.findByText('https://magirouter.com')).toBeVisible()
  expect(screen.getByText('https://hk.magirouter.com')).toBeVisible()
  expect(document.body).not.toHaveTextContent('cn.magirouter.com')
  expect(document.body).not.toHaveTextContent('cf.magirouter.com')
  expect(document.body).not.toHaveTextContent('us.magirouter.com')
})
