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
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { Route as forgot } from '@/routes/(auth)/forgot-password'
import { Route as reset } from '@/routes/(auth)/user/reset'

import { UserAuthForm } from '../sign-in/components/user-auth-form'

const clients: QueryClient[] = []
afterEach(() => {
  cleanup()
  clients.splice(0).forEach((client) => client.clear())
  vi.restoreAllMocks()
})

it.each(['/workbench/#/drama', '/canvas/#/flows/aaa?node=one'])(
  'keeps %s across reset email and return to sign in',
  async (redirect) => {
    const user = userEvent.setup()
    const client = new QueryClient()
    clients.push(client)
    const get = vi
      .spyOn(api, 'get')
      .mockResolvedValue({ data: { success: true, data: {} } })
    const post = vi
      .spyOn(api, 'post')
      .mockResolvedValue({ data: { success: true, data: 'fixture-password' } })
    const root = createRootRoute()
    const auth = createRoute({ getParentRoute: () => root, id: '(auth)' })
    const routeTree = root.addChildren([
      auth.addChildren([
        createRoute({
          getParentRoute: () => auth,
          path: '/sign-in',
          component: () => <UserAuthForm redirectTo={redirect} />,
        }),
        createRoute({
          getParentRoute: () => auth,
          path: '/forgot-password',
          component: forgot.options.component,
          validateSearch: forgot.options.validateSearch,
        }),
        createRoute({
          getParentRoute: () => auth,
          path: '/user/reset',
          component: reset.options.component,
        }),
      ]),
    ])
    const router = createRouter({
      routeTree,
      history: createMemoryHistory({ initialEntries: ['/sign-in'] }),
    })
    await router.load()
    render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    )
    await user.click(
      await screen.findByRole('link', { name: 'Forgot password?' })
    )
    expect(router.state.location.search).toMatchObject({ redirect })
    await user.type(await screen.findByLabelText('Email'), 'user@example.test')
    await user.click(screen.getByRole('button', { name: 'Send reset email' }))
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith(
        '/api/reset_password',
        expect.objectContaining({
          params: expect.objectContaining({ redirect }),
        })
      )
    )
    router.history.push(
      `/user/reset?email=user%40example.test&token=reset-fixture&redirect=${encodeURIComponent(redirect)}`
    )
    await user.click(
      await screen.findByRole('button', {
        name: 'auth.resetPasswordConfirm.confirm',
      })
    )
    await user.click(
      await screen.findByRole('button', {
        name: 'auth.resetPasswordConfirm.backToLogin',
      })
    )
    expect(post).toHaveBeenCalledWith(
      '/api/user/reset',
      { email: 'user@example.test', token: 'reset-fixture' },
      expect.anything()
    )
    expect(router.state.location.pathname).toBe('/sign-in')
    expect(router.state.location.search).toMatchObject({ redirect })
  }
)
