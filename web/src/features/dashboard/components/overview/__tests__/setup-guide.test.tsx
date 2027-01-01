/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { readFileSync } from 'node:fs'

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
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import type { ModelContract } from '@/lib/model-contract'
import { ROLE } from '@/lib/roles'
import { Route as analyticsRoute } from '@/routes/_authenticated/model-analytics'
import { type AuthUser, useAuthStore } from '@/stores/auth-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { OverviewDashboard } from '../overview-dashboard'

const storageKey = 'dashboard_overview_setup_guide_expanded'
const guideUser = {
  id: 1,
  username: 'dashboard-user',
  role: ROLE.USER,
  quota: 1000000,
  used_quota: 0,
  request_count: 0,
}
const createdGuideKey = {
  id: 73,
  name: 'Quickstart key',
  key: 'masked',
  status: 1,
  unlimited_quota: true,
  expired_time: -1,
  model_limits_enabled: false,
}
let client: QueryClient
let latestUser: AuthUser | undefined
let keyLookupError: Error | null
let modelNames: string[]
let modelsForKey: string[] | undefined
let hasActiveGuideKey: boolean
let createdGuideKeyPage: number | undefined
let guideKeyModels: string | null
let supportedProtocols: string[]
let keyContracts: Record<string, ModelContract> | undefined

beforeEach(() => {
  window.localStorage.clear()
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  latestUser = undefined
  useAuthStore.getState().auth.setUser(guideUser)
  client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  keyLookupError = null
  modelNames = ['fixture-model-qa']
  modelsForKey = undefined
  keyContracts = undefined
  hasActiveGuideKey = true
  createdGuideKeyPage = undefined
  guideKeyModels = null
  supportedProtocols = ['openai-response', 'openai', 'anthropic']
  vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
    switch (url) {
      case '/api/user/self':
        return {
          data: {
            success: true,
            data: latestUser ?? useAuthStore.getState().auth.user,
          },
        }
      case '/api/token/?p=1&size=10':
        if (keyLookupError) throw keyLookupError
        return {
          data: {
            success: true,
            data: {
              items: [
                {
                  id: 1,
                  name: 'App key',
                  key: 'masked',
                  status: hasActiveGuideKey ? 1 : 2,
                  model_limits_enabled: guideKeyModels !== null,
                  model_limits: guideKeyModels,
                },
                ...(createdGuideKeyPage === 1 ? [createdGuideKey] : []),
              ],
              total: createdGuideKeyPage ? 27 : 26,
            },
          },
        }
      case '/api/token/73':
        if (!createdGuideKeyPage) throw new Error('Key not created yet')
        return { data: { success: true, data: createdGuideKey } }
      case '/api/user/self/groups':
        return { data: { success: true, data: { default: { ratio: 1 } } } }
      case '/api/token/auto-groups':
        return { data: { success: true, data: { groups: [], max_count: 5 } } }
      case '/api/status':
        return {
          data: {
            data: {
              api_info_enabled: false,
              announcements_enabled: false,
              faq_enabled: false,
              uptime_kuma_enabled: false,
            },
          },
        }
      case '/api/user/models': {
        const params = config?.params
        if (
          params &&
          typeof params === 'object' &&
          'billing_key_id' in params
        ) {
          return {
            data: {
              success: true,
              billing_key_id: params.billing_key_id,
              group: 'default',
              data: modelsForKey ?? modelNames,
              model_contracts: keyContracts,
            },
          }
        }
        return { data: { success: true, data: modelNames } }
      }
      case '/api/pricing':
        return {
          data: {
            success: true,
            vendors: [],
            data: modelNames.map((model_name) => ({
              model_name,
              supported_endpoint_types: supportedProtocols,
            })),
          },
        }
      case '/api/data':
        return { data: { success: true, data: { count: 0, quota: 0 } } }
      case '/api/data/self':
        return { data: { success: true, data: [] } }
      default:
        throw new Error(`Unexpected dashboard request: ${url}`)
    }
  })
})

afterEach(() => {
  cleanup()
  client.clear()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  window.localStorage.clear()
})

async function renderOverview() {
  const rootRoute = createRootRoute()
  const overview = createRoute({
    getParentRoute: () => rootRoute,
    path: '/dashboard/overview',
    component: OverviewDashboard,
  })
  const models = createRoute({
    getParentRoute: () => rootRoute,
    path: '/model-analytics',
    component: analyticsRoute.options.component,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([overview, models]),
    history: createMemoryHistory({ initialEntries: ['/dashboard/overview'] }),
  })
  await router.load()
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return { ...view, router }
}

describe('overview setup guide', () => {
  it('honors the site overview settings without changing the reader’s personal disclosure or wallet access', async () => {
    localStorage.setItem(storageKey, 'expanded')
    client.setQueryData(['status'], {
      SidebarModulesAdmin: JSON.stringify({
        overview_panels: {
          overview_quickstart_enabled: false,
          overview_report_enabled: false,
        },
      }),
      announcements_enabled: false,
      faq_enabled: false,
      uptime_kuma_enabled: false,
      api_info_enabled: false,
    })
    await renderOverview()
    expect(
      screen.queryByRole('region', { name: 'Quickstart' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: 'View detailed analytics' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('group', { name: 'Reporting period' })
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Usage heatmap' })).toBeNull()
    expect(
      screen.queryByRole('region', { name: 'Token usage trend' })
    ).toBeNull()
    expect(
      screen.queryByRole('button', { name: 'Hide information panel' })
    ).toBeNull()
    expect(
      screen.getByRole('region', { name: 'Usage at a glance' })
    ).toBeVisible()
    expect(
      screen.getByRole('link', { name: 'Top up balance' })
    ).toHaveAttribute('href', '/wallet')
    expect(localStorage.getItem(storageKey)).toBe('expanded')
  })
  it('shows the Console title without a redundant view switcher above the setup guide', async () => {
    useAuthStore.getState().auth.setUser({ id: 1, username: 'reader', role: 1 })
    await renderOverview()
    expect(
      screen.getByRole('heading', { level: 1, name: 'Console' })
    ).toBeVisible()
    expect(
      screen.queryByRole('navigation', { name: 'Console' })
    ).not.toBeInTheDocument()
    const toggle = await screen.findByRole('button', {
      name: 'Hide setup guide',
    })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(toggle).toAppearBefore(
      screen.getByRole('heading', { name: 'Usage at a glance' })
    )
    expect(
      screen.queryByRole('heading', {
        name: 'Build on your API gateway in minutes',
      })
    ).not.toBeInTheDocument()
  })

  it('keeps the report link when the site hides only the analytics sidebar shortcut', async () => {
    client.setQueryData(['status'], {
      SidebarModulesAdmin: JSON.stringify({
        console: { enabled: true, detail: true, boards: false },
      }),
    })
    await renderOverview()
    expect(
      screen.getByRole('link', { name: 'View detailed analytics' })
    ).toHaveAttribute('href', '/model-analytics')
  })

  it('opens the standalone analytics page from the usage report without giving a reader administrator links', async () => {
    const user = userEvent.setup()
    await renderOverview()
    await user.click(
      await screen.findByRole('link', { name: 'View detailed analytics' })
    )
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Model Call Analytics',
      })
    ).toBeVisible()
    expect(
      screen.queryByRole('navigation', { name: 'Console' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: 'User Analytics' })
    ).not.toBeInTheDocument()
  })

  it('does not add analytics tabs when an administrator hides the personal shortcut', async () => {
    useAuthStore.getState().auth.setUser({
      id: 1,
      username: 'admin-fixture',
      role: 10,
      sidebar_modules: JSON.stringify({ console: { boards: false } }),
    })
    await renderOverview()
    expect(
      await screen.findByRole('link', { name: 'View detailed analytics' })
    ).toHaveAttribute('href', '/model-analytics')
    expect(
      screen.queryByRole('navigation', { name: 'Console' })
    ).not.toBeInTheDocument()
  })

  it('does not invent a model or offer a runnable request when the account model list is empty', async () => {
    modelNames = []
    const user = userEvent.setup()
    const reveal = vi.spyOn(api, 'post')
    try {
      await renderOverview()
      expect(await screen.findByText('No available models')).toBeVisible()
      expect(
        screen.queryByRole('button', { name: 'Copy first request' })
      ).not.toBeInTheDocument()
      await user.click(
        screen.getByRole('button', { name: 'Developer cURL example' })
      )
      expect(screen.getAllByText('No available models').length).toBeGreaterThan(
        0
      )
      expect(
        screen.queryByRole('button', { name: 'Copy cURL' })
      ).not.toBeInTheDocument()
      expect(
        document.querySelector('.setup-snippet-pre code')
      ).not.toBeInTheDocument()
      expect(reveal).not.toHaveBeenCalled()
    } finally {
      reveal.mockRestore()
    }
  })

  it('offers key creation instead of copying with an inactive key', async () => {
    hasActiveGuideKey = false
    const reveal = vi.spyOn(api, 'post')
    try {
      await renderOverview()
      const guide = within(
        await screen.findByRole('region', { name: 'Quickstart' })
      )
      const create = await guide.findByRole('button', {
        name: 'Create API Key',
      })
      expect(create).toHaveAttribute('aria-haspopup', 'dialog')
      expect(create).not.toHaveAttribute('aria-expanded')
      expect(guide.queryByRole('link', { name: 'Create API Key' })).toBeNull()
      expect(guide.queryByRole('button', { name: 'Copy API key' })).toBeNull()
      expect(guide.getByRole('button', { name: 'Copy URL' })).toBeEnabled()
      await userEvent.click(
        guide.getByRole('button', { name: 'Developer cURL example' })
      )
      expect(
        guide.getAllByRole('button', { name: 'Create API Key' })
      ).toHaveLength(1)
      expect(guide.queryByRole('button', { name: 'Copy cURL' })).toBeNull()
      expect(
        screen.queryByRole('button', { name: 'Copy first request' })
      ).not.toBeInTheDocument()
      expect(reveal).not.toHaveBeenCalled()
    } finally {
      reveal.mockRestore()
    }
  })

  it('copies the compact request with the real selected model and resolves the key only on click', async () => {
    const user = userEvent.setup()
    const fixture = 'only-on-click-test-value'
    const reveal = vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: fixture } },
    })
    try {
      client.setQueryData(['status'], {
        server_address: 'https://fallback.example',
        api_info_enabled: true,
        api_info: [
          { url: 'https://published.example/gateway/v1', route: 'Gateway' },
        ],
      })
      await renderOverview()
      await user.click(
        await screen.findByRole('button', { name: 'Hide setup guide' })
      )
      const copy = await screen.findByRole('button', {
        name: 'Copy first request',
      })
      expect(reveal).not.toHaveBeenCalled()
      await user.click(copy)
      expect(reveal).toHaveBeenCalledExactlyOnceWith('/api/token/1/key')
      const copied = await navigator.clipboard.readText()
      expect(copied).toContain('https://published.example/gateway/v1/responses')
      expect(copied).toContain('"model":"fixture-model-qa"')
      expect(copied).toContain(`Bearer sk-${fixture}`)
      expect(document.body.textContent).not.toContain(fixture)
      await user.click(screen.getByRole('button', { name: 'Show setup guide' }))
      expect(document.body.textContent).not.toContain(fixture)
      expect(reveal).toHaveBeenCalledTimes(1)
    } finally {
      reveal.mockRestore()
    }
  })

  it.each([ROLE.USER, ROLE.ADMIN, ROLE.SUPER_ADMIN])(
    'shows role %s a single published route list and no tools drawer in the user overview',
    async (role) => {
      useAuthStore.getState().auth.setUser({ id: 1, username: 'reader', role })
      const entry = { url: 'https://public.example/v1', route: 'Public line' }
      client.setQueryData(['status'], {
        api_info_enabled: true,
        api_info: [entry],
        uptime_kuma_enabled: false,
      })
      await renderOverview()
      expect(
        await screen.findByRole('heading', { name: 'API routes' })
      ).toBeVisible()
      expect(screen.getAllByText(entry.url)).toHaveLength(1)
      expect(screen.queryByText('API Info')).not.toBeInTheDocument()
      expect(screen.queryByText('More tools')).not.toBeInTheDocument()
      expect(
        screen.queryByRole('link', { name: 'Edit overview content' })
      ).not.toBeInTheDocument()
      expect(screen.getByRole('link', { name: /API Keys/ })).toHaveAttribute(
        'href',
        '/keys'
      )
      expect(
        screen.getByRole('link', { name: 'View detailed analytics' })
      ).toHaveAttribute('href', '/model-analytics')
      expect(vi.mocked(api.get).mock.calls.map(([url]) => url)).not.toContain(
        '/api/data/perf-metrics/summary'
      )
    }
  )

  it('links the account-wide key count to the key manager instead of counting the first page', async () => {
    await renderOverview()

    const counter = await screen.findByRole('link', { name: /API Keys.*26/ })
    expect(counter).toHaveAttribute('href', '/keys')
  })

  it('places the period toolbar above both metric rows and preserves account actions when the period changes', async () => {
    const user = userEvent.setup()
    await renderOverview()
    const balance = screen.getByRole('region', { name: 'Available Balance' })
    const keys = await screen.findByRole('link', { name: /API Keys.*26/ })
    const usage = screen.getByRole('region', { name: 'Usage at a glance' })
    const periods = within(usage).getByRole('group', {
      name: 'Reporting period',
    })
    const current = within(usage).getByText('Today’s token usage')
    expect(usage).toContainElement(balance)
    expect(usage).toContainElement(keys)
    expect(periods).toAppearBefore(balance)
    expect(periods).toAppearBefore(keys)
    expect(periods).toAppearBefore(current)
    const options = within(periods).getAllByRole('button')
    options[1].focus()
    await user.keyboard('{Enter}')
    expect(options[1]).toHaveAttribute('aria-pressed', 'true')
    expect(options[1]).toHaveFocus()
    expect(within(usage).queryByText('Today’s token usage')).toBeNull()
    expect(balance).toBeVisible()
    expect(keys).toHaveAttribute('href', '/keys')
  })

  it('keeps quickstart first and published resources beside the usage content in a separate unframed rail', async () => {
    client.setQueryData(['status'], {
      api_info_enabled: true,
      api_info: [{ url: 'https://public.example/v1', route: 'Public line' }],
      announcements_enabled: true,
      announcements: [],
      faq_enabled: true,
      faq: [{ question: 'Where do I start?', answer: 'Create an API key.' }],
      uptime_kuma_enabled: false,
    })
    await renderOverview()
    const guide = await screen.findByRole('region', { name: 'Quickstart' })
    const usage = screen.getByRole('region', { name: 'Usage at a glance' })
    const resources = screen.getByRole('complementary', {
      name: 'Information panel',
    })
    expect(guide).toAppearBefore(usage)
    expect(guide).toAppearBefore(resources)
    expect(guide.closest('.overview-main')).toContainElement(usage)
    expect(guide.closest('.overview-main')).not.toContainElement(resources)
    expect(guide.closest('.overview-workspace')).toContainElement(resources)
    expect(resources).not.toContainElement(usage)
    expect(resources).toContainElement(
      screen.getByRole('region', { name: 'API routes' })
    )
    expect(resources).toContainElement(
      screen.getByRole('region', { name: 'Recent notices' })
    )
    expect(resources).toContainElement(
      screen.getByRole('region', { name: 'Frequently asked questions (FAQ)' })
    )
    expect(guide).not.toHaveClass('mr-card')
    expect(resources).not.toHaveClass('mr-card', 'dash-panel')
    expect(
      screen.getByRole('button', { name: /Where do I start/ })
    ).toHaveAttribute('aria-expanded', 'true')
  })

  it('keeps the desktop rail outside the page gutters and returns only part of its width when hidden', async () => {
    client.setQueryData(['status'], {
      api_info_enabled: true,
      api_info: [{ url: 'https://public.example/v1', route: 'Public line' }],
    })
    const user = userEvent.setup()
    await renderOverview()
    const resources = await screen.findByRole('complementary', {
      name: 'Information panel',
    })
    const usage = screen.getByRole('region', { name: 'Usage at a glance' })
    const column = usage.closest('.console-page-inner')
    const workspace = resources.closest('.overview-workspace')
    const dashboard = resources.closest('.dashboard-overview')
    assert(column && workspace && dashboard)
    expect(column).toContainElement(screen.getByRole('heading', { level: 1 }))
    expect(resources.closest('.console-page-inner')).toBeNull()

    const styles = document.createElement('style')
    styles.textContent = [
      readFileSync('src/styles/console-document.css', 'utf8'),
      readFileSync('src/styles/dashboard-overview.css', 'utf8'),
    ].join('\n')
    document.head.append(styles)
    try {
      // jsdom parses container queries but does not evaluate their sizes.
      const sheet = styles.sheet
      assert(sheet)
      const desktop = [...sheet.cssRules].find(
        (rule): rule is CSSContainerRule =>
          rule instanceof CSSContainerRule &&
          rule.conditionText.startsWith('dashboard (min-width:')
      )
      assert(desktop)
      for (const rule of desktop.cssRules) {
        sheet.insertRule(rule.cssText, sheet.cssRules.length)
      }
      for (const outer of [dashboard, workspace]) {
        expect(getComputedStyle(outer).paddingInline).toMatch(/^(0(px)?)?$/)
      }
      expect(getComputedStyle(column).paddingInline).toBe(
        'var(--console-page-inline-padding)'
      )
      const openTracks = getComputedStyle(workspace).gridTemplateColumns
      expect(openTracks).toContain('var(--overview-resource-rail-width)')
      const openWidth = getComputedStyle(column).width
      const toggle = screen.getByRole('button', {
        name: 'Hide information panel',
      })
      await user.click(toggle)
      expect(getComputedStyle(workspace).gridTemplateColumns).toBe(
        'minmax(0, 1fr)'
      )
      expect(getComputedStyle(column).marginInline).toBe('auto')
      expect(getComputedStyle(column).width).toBe(
        'calc(100% - 0.75 * var(--overview-resource-rail-width))'
      )
      await user.click(toggle)
      expect(getComputedStyle(workspace).gridTemplateColumns).toBe(openTracks)
      expect(getComputedStyle(column).width).toBe(openWidth)
    } finally {
      styles.remove()
    }
  })

  it('collapses and expands the information panel with the keyboard while keeping the main content available', async () => {
    client.setQueryData(['status'], {
      api_info_enabled: true,
      api_info: [{ url: 'https://public.example/v1', route: 'Public line' }],
      announcements_enabled: false,
      faq_enabled: false,
      uptime_kuma_enabled: false,
    })
    const user = userEvent.setup()
    await renderOverview()
    const toggle = screen.getByRole('button', {
      name: 'Hide information panel',
    })
    const guide = screen.getByRole('region', { name: 'Quickstart' })
    const usage = screen.getByRole('region', { name: 'Usage at a glance' })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(toggle).toHaveTextContent('Hide information panel')
    toggle.focus()
    await user.keyboard('{Enter}')
    expect(toggle).toHaveFocus()
    expect(toggle).toHaveAccessibleName('Show information panel')
    expect(toggle).toHaveTextContent('Show information panel')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(
      screen.queryByRole('complementary', { name: 'Information panel' })
    ).toBeNull()
    expect(guide).toBeVisible()
    expect(usage).toBeVisible()
    await user.keyboard('{Enter}')
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(
      screen.getByRole('complementary', { name: 'Information panel' })
    ).toBeVisible()
    expect(guide).toBeVisible()
  })

  it('opens and completes inline key creation when the site hides quickstart without changing its saved disclosure', async () => {
    localStorage.setItem(storageKey, 'collapsed')
    client.setQueryData(['status'], {
      SidebarModulesAdmin: JSON.stringify({
        overview_panels: { overview_quickstart_enabled: false },
      }),
      api_info_enabled: false,
      announcements_enabled: false,
      faq_enabled: false,
      uptime_kuma_enabled: false,
    })
    const post = vi.spyOn(api, 'post').mockImplementation(async (url) => {
      if (url !== '/api/token/') throw new Error(`Unexpected POST ${url}`)
      createdGuideKeyPage = 1
      return { data: { success: true, data: { id: createdGuideKey.id } } }
    })
    const user = userEvent.setup()
    const { router } = await renderOverview()
    const usage = screen.getByRole('region', { name: 'Usage at a glance' })
    await user.click(within(usage).getByRole('button', { name: 'Create key' }))
    const drawer = within(
      await screen.findByRole('dialog', { name: 'Create API Key' })
    )
    const save = drawer.getByRole('button', { name: 'Save changes' })
    await waitFor(() => expect(save).toBeEnabled())
    await user.type(
      drawer.getByRole('textbox', { name: /Name/i }),
      createdGuideKey.name
    )
    await user.click(save)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(
      await within(usage).findByRole('link', { name: /API Keys.*27/ })
    ).toBeVisible()
    expect(router.state.location.href).toBe('/dashboard/overview')
    expect(localStorage.getItem(storageKey)).toBe('collapsed')
    expect(screen.queryByRole('region', { name: 'Quickstart' })).toBeNull()
    expect(post).toHaveBeenCalledExactlyOnceWith(
      '/api/token/',
      expect.objectContaining({ name: createdGuideKey.name })
    )
  })

  it('keeps the resource rail and FAQ entries unframed when shared editorial styles load later', async () => {
    const styles = document.createElement('style')
    styles.textContent = [
      readFileSync('src/styles/dashboard-overview.css', 'utf8'),
      readFileSync('src/styles/dashboard-editorial.css', 'utf8'),
    ].join('\n')
    document.head.append(styles)
    client.setQueryData(['status'], {
      api_info_enabled: true,
      api_info: [{ url: 'https://public.example/v1', route: 'Public line' }],
      announcements_enabled: true,
      announcements: [],
      faq_enabled: true,
      faq: [{ question: 'Where do I start?', answer: 'Create an API key.' }],
      uptime_kuma_enabled: false,
    })
    try {
      await renderOverview()
      const guide = await screen.findByRole('region', { name: 'Quickstart' })
      const resources = screen.getByRole('complementary', {
        name: 'Information panel',
      })
      const faq = within(resources).getByRole('button', {
        name: /Where do I start/,
      })
      const surfaces = [
        guide,
        within(resources).getByRole('region', { name: 'API routes' }),
        within(resources).getByRole('region', { name: 'Recent notices' }),
        within(resources).getByRole('region', {
          name: 'Frequently asked questions (FAQ)',
        }),
        faq.closest('.dash-faq-item'),
      ]
      for (const surface of surfaces) {
        const computed = getComputedStyle(surface as HTMLElement)
        expect(computed.backgroundColor).toBe('rgba(0, 0, 0, 0)')
        expect(computed.boxShadow, surface?.className).toBe('none')
        expect(computed.borderRadius).toBe('0px')
      }
    } finally {
      styles.remove()
    }
  })

  it('places three distinct cards side by side when space permits, above the app instructions', async () => {
    await renderOverview()
    const guide = within(
      await screen.findByRole('region', { name: 'Quickstart' })
    )
    const steps = guide.getByRole('list')
    expect(steps).toHaveClass(
      'grid',
      'grid-cols-1',
      '@min-[630px]/overview-main:grid-cols-3'
    )
    const cards = within(steps).getAllByRole('listitem')
    expect(cards).toHaveLength(3)
    for (const card of cards) {
      expect(card).toHaveClass('mr-card-paper')
      expect(within(card).getByRole('heading', { level: 3 })).toBeVisible()
    }
    const apps = guide.getByRole('group', {
      name: 'Choose an AI app to see setup steps',
    })
    expect(steps).not.toContainElement(apps)
    expect(steps).toAppearBefore(apps)
    expect(apps).toAppearBefore(guide.getByText(/Open CC Switch/))
  })

  it.each(['light', 'dark'])(
    'uses the standard success green for completed steps and neutral primary actions in the %s theme',
    async (theme) => {
      const styles = document.createElement('style')
      styles.textContent = [
        readFileSync('src/styles/elevenlabs-spec.css', 'utf8'),
        readFileSync('src/styles/dashboard-overview.css', 'utf8'),
      ].join('\n')
      const wasDark = document.documentElement.classList.contains('dark')
      const originalTheme = document.documentElement.getAttribute('data-theme')
      document.documentElement.classList.toggle('dark', theme === 'dark')
      document.documentElement.setAttribute('data-theme', theme)
      document.head.append(styles)
      hasActiveGuideKey = false
      useAuthStore.getState().auth.setUser({
        id: 1,
        username: 'new-user',
        role: ROLE.USER,
        quota: 1000000,
        request_count: 0,
      })
      try {
        await renderOverview()
        const guide = await screen.findByRole('region', { name: 'Quickstart' })
        const createKey = await within(guide).findByRole('button', {
          name: 'Create API Key',
        })
        const steps = within(guide).getAllByRole('listitem')
        expect(steps[0]).toHaveAttribute('data-complete', 'true')
        expect(steps[1]).toHaveAttribute('data-complete', 'false')
        expect(steps[1]).toHaveAttribute('aria-current', 'step')
        expect(steps[2]).toHaveAttribute('data-complete', 'false')
        const numbers = guide.querySelectorAll('.onboarding-step-num')
        expect(numbers).toHaveLength(3)
        expect(getComputedStyle(numbers[0]).color).toBe(
          'var(--step-complete-ink)'
        )
        expect(
          getComputedStyle(numbers[0])
            .getPropertyValue('--step-complete-bg')
            .replaceAll(/\s/g, '')
        ).toBe(
          'color-mix(in srgb, var(--el-green-600) 10%, var(--card-paper))'.replaceAll(
            ' ',
            ''
          )
        )
        expect(
          getComputedStyle(numbers[0])
            .getPropertyValue('--step-complete-ink')
            .replaceAll(/\s/g, '')
        ).toBe(
          'color-mix(in srgb, var(--el-green-600) 65%, var(--ink-strong))'.replaceAll(
            ' ',
            ''
          )
        )
        expect(
          getComputedStyle(document.documentElement)
            .getPropertyValue('--el-green-600')
            .trim()
        ).toBe('#00a63e')
        expect(getComputedStyle(numbers[1]).color).toBe('var(--btn-primary-fg)')
        expect(getComputedStyle(numbers[2]).color).toBe('var(--ink-muted)')
        const primaryStyle = getComputedStyle(createKey)
        expect(primaryStyle.color).toBe('var(--btn-primary-fg)')
        expect(primaryStyle.getPropertyValue('--btn-primary-bg').trim()).toBe(
          theme === 'dark' ? '#fdfcfc' : '#000000'
        )
        expect(createKey.querySelector('svg')).toHaveStyle({
          color: 'var(--btn-primary-fg)',
        })
      } finally {
        styles.remove()
        document.documentElement.classList.toggle('dark', wasDark)
        if (originalTheme === null) {
          document.documentElement.removeAttribute('data-theme')
        } else {
          document.documentElement.setAttribute('data-theme', originalTheme)
        }
      }
    }
  )

  it('shows all three steps and both copy fields when a returning user reopens the guide', async () => {
    useAuthStore.getState().auth.setUser({ ...guideUser, request_count: 1 })
    await renderOverview()

    const toggle = await screen.findByRole('button', {
      name: 'Show setup guide',
    })
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(
      await screen.findByRole('heading', { name: 'Model spending share' })
    ).toAppearBefore(
      screen.getByRole('heading', { name: 'Vendor spending breakdown' })
    )
    expect(screen.queryByText('Setup guide complete')).not.toBeInTheDocument()
    expect(await screen.findByText('Setup progress: 3/3')).toBeVisible()
    for (const name of ['API Keys', 'Channels', 'Usage Logs', 'Pricing']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
    const panel = document.querySelector(
      `#${toggle.getAttribute('aria-controls') ?? ''}`
    )
    expect(panel).toBeInTheDocument()
    expect(panel).toBeVisible()
    const guide = within(screen.getByRole('region', { name: 'Quickstart' }))
    const steps = guide.getAllByRole('listitem')
    expect(steps).toHaveLength(3)
    for (const step of steps) {
      expect(step).toHaveAttribute('data-complete', 'true')
    }
    expect(guide.queryByRole('listitem', { current: 'step' })).toBeNull()
    expect(
      within(steps[0]).getByRole('link', { name: 'Online top-up' })
    ).toHaveAttribute('href', '/wallet')
    expect(
      within(steps[0]).getByRole('link', { name: 'Browse models & pricing' })
    ).toHaveAttribute('href', '/pricing')
    expect(within(steps[1]).getByText('Current key')).toBeVisible()
    expect(within(steps[1]).getByText('App key')).toBeVisible()
    expect(
      within(steps[2]).getByRole('button', { name: 'Copy URL' })
    ).toBeVisible()
    expect(
      within(steps[2]).getByRole('button', { name: 'Copy API key' })
    ).toBeVisible()
    expect(guide.getByLabelText('API Base URL')).toHaveValue(
      'http://localhost:3000'
    )
    expect(guide.getByLabelText('Active API key')).toHaveValue('sk-…')
    expect(guide.getByRole('link', { name: 'Manage Keys' })).toHaveAttribute(
      'href',
      '/keys'
    )
    expect(guide.queryByRole('button', { name: 'Create API Key' })).toBeNull()
    expect(guide.getByRole('link', { name: 'Docs' })).toHaveAttribute(
      'href',
      '/docs'
    )
    expect(guide.queryByText('Unlimited')).toBeNull()
    expect(guide.queryByText('All models')).toBeNull()
  })

  it('guides a beginner from top-up to key creation and the first message without hiding later steps', async () => {
    hasActiveGuideKey = false
    const account = { id: 1, username: 'new-user', role: 1, quota: 0 }
    useAuthStore.getState().auth.setUser(account)
    await renderOverview()
    const guide = within(
      await screen.findByRole('region', { name: 'Quickstart' })
    )
    expect(await guide.findByText('Setup progress: 0/3')).toBeVisible()
    const steps = guide.getAllByRole('listitem')
    expect(steps[0]).toHaveAttribute('aria-current', 'step')
    expect(steps[0]).toHaveTextContent(/paid models/i)
    expect(steps[1]).toHaveTextContent(/billing group/i)
    expect(steps[1]).toHaveTextContent(/Save changes/i)
    expect(steps[2]).toHaveTextContent(/choose an app below/i)
    expect(steps[2]).toHaveTextContent(/complete step 2/i)
    expect(guide.getByText(/send “Hello” in Claude Code/)).toBeVisible()
    expect(guide.getByRole('button', { name: 'CC Switch' })).toBeVisible()
    expect(
      guide.getByRole('button', { name: 'Import into CC Switch' })
    ).toBeDisabled()
    expect(
      within(steps[1]).getByRole('button', { name: 'Create API Key' })
    ).toBeVisible()
    expect(guide.getAllByRole('button', { expanded: true })).toHaveLength(1)
    expect(guide.queryByRole('button', { expanded: false })).toBeNull()

    act(() => {
      useAuthStore.getState().auth.setUser({ ...account, quota: 1000000 })
    })
    expect(guide.getByRole('listitem', { current: 'step' })).toBe(steps[1])
    expect(steps[0]).toHaveTextContent(/skip this step/i)
  })

  it('groups app instructions with three peer cards and paired copy controls in an unframed quickstart section', async () => {
    await renderOverview()
    const panel = await screen.findByRole('region', { name: 'Quickstart' })
    const guide = within(panel)
    expect(panel).not.toHaveClass('mr-card')
    expect(guide.getByRole('list')).toHaveClass(
      'grid-cols-1',
      '@min-[630px]/overview-main:grid-cols-3'
    )
    const steps = guide.getAllByRole('listitem')
    expect(steps).toHaveLength(3)
    for (const step of steps) expect(step).toHaveClass('mr-card-paper')
    expect(guide.getByText(/Open CC Switch/)).toBeVisible()
    for (const [name, field, action] of [
      ['API address (Base URL)', 'API Base URL', 'Copy URL'],
      ['Secret key (API Key)', 'Active API key', 'Copy API key'],
    ]) {
      const row = within(steps[2]).getByRole('group', { name })
      expect(row).toHaveClass('grid', 'items-center')
      expect(await within(row).findByLabelText(field)).toBeVisible()
      expect(
        within(row).getByRole('button', { name: action })
      ).toHaveTextContent(/^Copy$/)
    }
  })

  it('uses only the key’s routed models even if another model comes first in the catalog', async () => {
    client.setQueryData(['status'], { server_address: 'https://relay.example' })
    modelNames = ['other-group', 'key-group']
    modelsForKey = ['key-group']
    supportedProtocols = ['gemini']
    const user = userEvent.setup()
    await renderOverview()
    const guide = within(
      await screen.findByRole('region', { name: 'Quickstart' })
    )
    expect(await guide.findByText(/send “Hello” in Gemini CLI/)).toBeVisible()
    expect(guide.queryByText('No available models')).toBeNull()
    await user.click(
      guide.getByRole('button', { name: 'Import into CC Switch' })
    )
    const dialog = within(screen.getByRole('alertdialog'))
    expect(dialog.getByText('key-group')).toBeVisible()
    expect(dialog.queryByText('other-group')).toBeNull()
  })

  it.each([
    ['gemini-2.5-flash-thinking-*', 'gemini-2.5-flash-thinking-8192'],
    ['claude-3-7-sonnet', 'claude-3-7-sonnet@thinking:on'],
  ])(
    'keeps the server-authorized model %s available for request examples',
    async (limit, model) => {
      guideKeyModels = limit
      modelNames = [model]
      modelsForKey = [model]
      const user = userEvent.setup()
      await renderOverview()
      await user.click(
        await screen.findByRole('button', { name: 'Developer cURL example' })
      )
      expect(
        await screen.findByRole('button', { name: 'Copy cURL' })
      ).toBeEnabled()
      expect(
        screen.getByRole('region', { name: 'Quickstart' }).querySelector('code')
      ).toHaveTextContent(model)
    }
  )

  it('copies the correct China client base and preserves the unversioned Claude address', async () => {
    const user = userEvent.setup()
    client.setQueryData(['status'], {
      server_address: 'https://relay.example/gateway/v1/',
    })
    await renderOverview()
    const guide = within(
      await screen.findByRole('region', { name: 'Quickstart' })
    )
    await guide.findByLabelText('Active API key')
    for (const [app, suffix, hint] of [
      ['WorkBuddy', '/v1', /Chat Completions/],
      ['Qoder', '/v1', /Anthropic Compatible/],
      ['Claude Code', '', /ANTHROPIC_BASE_URL/],
    ] as const) {
      await user.click(guide.getByRole('button', { name: app }))
      const address = `https://relay.example/gateway${suffix}`
      expect(await guide.findByLabelText('API Base URL')).toHaveValue(address)
      const addressRow = guide.getByRole('group', {
        name: 'API address (Base URL)',
      })
      await user.click(within(addressRow).getByRole('button'))
      expect(await navigator.clipboard.readText()).toBe(address)
      expect(guide.getByText(hint)).toBeVisible()
    }
  })

  it('copies the selected Harness desktop protocol base without requesting a key or importing', async () => {
    const user = userEvent.setup()
    client.setQueryData(['status'], {
      api_info_enabled: true,
      api_info: [
        { url: 'https://public.example/gateway/v1beta/', route: 'Route' },
      ],
    })
    supportedProtocols = ['openai', 'openai-response', 'anthropic', 'gemini']
    const reveal = vi.spyOn(api, 'post')
    try {
      await renderOverview()
      const guide = within(
        await screen.findByRole('region', { name: 'Quickstart' })
      )
      await guide.findByLabelText('Active API key')
      await user.click(guide.getByRole('button', { name: 'DeepSeek Harness' }))
      const choices = within(
        await guide.findByRole('group', { name: 'API protocol' })
      )
      expect(
        guide.getByText(/DeepSeek Harness desktop:.*Custom model API/)
      ).toBeVisible()
      expect(
        guide.getByText(/changes the default for new sessions/)
      ).toBeVisible()
      expect(guide.queryByRole('button', { name: /Import into/ })).toBeNull()
      expect(choices.getByRole('button', { pressed: true })).toHaveTextContent(
        'OpenAI Responses'
      )
      const copy = guide.getByRole('button', { name: 'Copy URL' })
      for (const [name, suffix] of [
        ['OpenAI Chat Completions', '/v1'],
        ['Anthropic Messages', ''],
        ['Gemini API', '/v1beta'],
        ['OpenAI Responses', '/v1'],
      ]) {
        const button = choices.getByRole('button', { name })
        await user.click(button)
        expect(button).toHaveAttribute('aria-pressed', 'true')
        const address = `https://public.example/gateway${suffix}`
        expect(guide.getByLabelText('API Base URL')).toHaveValue(address)
        await user.click(copy)
        expect(await navigator.clipboard.readText()).toBe(address)
      }
      await user.click(
        choices.getByRole('button', { name: 'OpenAI Chat Completions' })
      )
      await user.click(guide.getByRole('button', { name: 'Qoder' }))
      expect(guide.getByText(/OpenAI Responses/)).toBeVisible()
      expect(guide.queryByRole('group', { name: 'API protocol' })).toBeNull()
      expect(guide.getByLabelText('API Base URL')).toHaveValue(
        'https://public.example/gateway/v1'
      )
      await user.click(guide.getByRole('button', { name: 'DeepSeek Harness' }))
      expect(
        guide.getByRole('button', {
          name: 'OpenAI Chat Completions',
          pressed: true,
        })
      ).toBeVisible()
      expect(reveal).not.toHaveBeenCalled()
    } finally {
      reveal.mockRestore()
    }
  })

  it('uses only the key’s Chat route when the public model also lists Responses', async () => {
    keyContracts = {
      'fixture-model-qa': {
        version: 'key',
        variants: [
          {
            group: 'default',
            category: 'text',
            protocol: 'chatCompletions',
            endpoints: ['openai'],
            capabilities: {},
          },
          {
            group: 'other',
            category: 'text',
            protocol: 'responses',
            endpoints: ['openai-response'],
            capabilities: {},
          },
        ],
      },
    }
    const user = userEvent.setup()
    await renderOverview()
    const guide = within(
      await screen.findByRole('region', { name: 'Quickstart' })
    )
    await guide.findByLabelText('Active API key')
    await user.click(guide.getByRole('button', { name: 'DeepSeek Harness' }))
    const options = within(
      await guide.findByRole('group', { name: 'API protocol' })
    )
    expect(options.getAllByRole('button')).toHaveLength(1)
    expect(options.getByRole('button', { pressed: true })).toHaveTextContent(
      'OpenAI Chat Completions'
    )
    await user.click(
      guide.getByRole('button', { name: 'Developer cURL example' })
    )
    const group = within(
      guide.getByRole('group', { name: 'First API request' })
    )
    expect(group.getByRole('button', { name: 'Responses' })).toBeDisabled()
    expect(group.getByRole('button', { pressed: true })).toHaveTextContent(
      'Chat'
    )
    expect(guide.getByText(/curl '/)).toHaveTextContent('/v1/chat/completions')
    expect(guide.getByText(/curl '/)).toHaveTextContent('"messages"')
  })

  it('uses the authorized Responses wire format for dual clients but not Chat-only WorkBuddy', async () => {
    const user = userEvent.setup()
    client.setQueryData(['status'], {
      server_address: 'https://relay.example/gateway/v1beta/',
    })
    supportedProtocols = ['openai', 'openai-response']
    await renderOverview()
    const guide = within(
      await screen.findByRole('region', { name: 'Quickstart' })
    )
    await guide.findByLabelText('Active API key')
    for (const app of ['Qoder', 'Magpie']) {
      await user.click(guide.getByRole('button', { name: app }))
      expect(await guide.findByText(/OpenAI Responses/)).toBeVisible()
      expect(guide.getByLabelText('API Base URL')).toHaveValue(
        'https://relay.example/gateway/v1'
      )
    }
    await user.click(guide.getByRole('button', { name: 'WorkBuddy' }))
    expect(guide.getByText(/Chat Completions/)).toBeVisible()
    expect(guide.queryByText(/OpenAI Responses/)).toBeNull()
    await user.click(
      guide.getByRole('button', { name: 'Developer cURL example' })
    )
    const code = guide.getByText(/curl '/)
    expect(code).toHaveTextContent('https://relay.example/gateway/v1/responses')
    expect(code).toHaveTextContent('"input"')
    await user.click(guide.getByRole('button', { name: 'Chat' }))
    expect(code).toHaveTextContent(
      'https://relay.example/gateway/v1/chat/completions'
    )
    expect(code).toHaveTextContent('"messages"')
  })

  it('offers no WorkBuddy Chat address for a Responses-only key', async () => {
    supportedProtocols = ['openai-response']
    const user = userEvent.setup()
    await renderOverview()
    const guide = within(
      await screen.findByRole('region', { name: 'Quickstart' })
    )
    await guide.findByLabelText('Active API key')
    await user.click(guide.getByRole('button', { name: 'WorkBuddy' }))
    expect(
      await guide.findByText('No compatible model for WorkBuddy')
    ).toBeVisible()
    expect(guide.queryByLabelText('API Base URL')).toBeNull()
  })

  it('selects only Anthropic Messages for a Harness key restricted to that protocol', async () => {
    supportedProtocols = ['anthropic']
    const user = userEvent.setup()
    await renderOverview()
    const guide = within(
      await screen.findByRole('region', { name: 'Quickstart' })
    )
    await guide.findByLabelText('Active API key')
    await user.click(guide.getByRole('button', { name: 'DeepSeek Harness' }))
    const options = within(
      await guide.findByRole('group', { name: 'API protocol' })
    )
    expect(options.getAllByRole('button')).toHaveLength(1)
    expect(
      options.getByRole('button', { name: 'Anthropic Messages', pressed: true })
    ).toBeVisible()
    expect(guide.getByLabelText('API Base URL')).toHaveValue(
      'http://localhost:3000'
    )
  })

  it('does not offer a Harness address when only image generation is allowed', async () => {
    supportedProtocols = ['image-generation']
    const user = userEvent.setup()
    await renderOverview()
    const guide = within(
      await screen.findByRole('region', { name: 'Quickstart' })
    )
    await guide.findByLabelText('Active API key')
    await user.click(guide.getByRole('button', { name: 'DeepSeek Harness' }))
    expect(await guide.findByText('No available models')).toBeVisible()
    expect(guide.queryByRole('button', { name: 'Copy URL' })).toBeNull()
    expect(guide.queryByRole('group', { name: 'API protocol' })).toBeNull()
  })

  it('keeps the chosen CC Switch client in sync with the preview and manual setup', async () => {
    const user = userEvent.setup()
    client.setQueryData(['status'], { server_address: 'https://relay.example' })
    const reveal = vi.spyOn(api, 'post')
    try {
      await renderOverview()
      const guide = within(
        await screen.findByRole('region', { name: 'Quickstart' })
      )
      const trigger = { name: 'Import into CC Switch' }
      await waitFor(() =>
        expect(guide.getByRole('button', trigger)).toBeEnabled()
      )
      await user.click(guide.getByRole('button', trigger))
      const dialog = within(screen.getByRole('alertdialog'))
      expect(dialog.getByRole('radio', { name: 'Claude Code' })).toBeChecked()
      expect(dialog.queryByRole('radio', { name: 'Gemini CLI' })).toBeNull()
      await user.click(dialog.getByRole('radio', { name: 'Codex' }))
      expect(dialog.getByText('https://relay.example/v1')).toBeVisible()
      await user.click(dialog.getByRole('button', { name: 'Cancel' }))
      expect(guide.getByLabelText('API Base URL')).toHaveValue(
        'https://relay.example/v1'
      )
      expect(guide.getByText(/send “Hello” in Codex/)).toBeVisible()
      await user.click(guide.getByRole('button', { name: 'Magpie' }))
      expect(
        guide.getByRole('button', { name: 'Import into Magpie' })
      ).toBeEnabled()
      expect(guide.getByLabelText('API Base URL')).toHaveValue(
        'https://relay.example/v1'
      )
      await user.click(guide.getByRole('button', { name: 'Claude Code' }))
      expect(guide.queryByRole('button', { name: /Import into/ })).toBeNull()
      expect(guide.getByLabelText('API Base URL')).toHaveValue(
        'https://relay.example'
      )
      expect(reveal).not.toHaveBeenCalled()
    } finally {
      reveal.mockRestore()
    }
  })

  it.each([1, 2])(
    'offers the new key from page %i without leaving the selected app or navigating away',
    async (page) => {
      useAuthStore.getState().auth.setUser({
        id: 1,
        username: 'new-user',
        role: 1,
        quota: 1000000,
      })
      hasActiveGuideKey = false
      const user = userEvent.setup()
      const post = vi.spyOn(api, 'post').mockImplementation(async (url) => {
        if (url !== '/api/token/') throw new Error(`Unexpected POST ${url}`)
        hasActiveGuideKey = true
        createdGuideKeyPage = page
        return { data: { success: true, data: { id: createdGuideKey.id } } }
      })
      const { router } = await renderOverview()
      const guide = within(
        await screen.findByRole('region', { name: 'Quickstart' })
      )
      expect(await guide.findByText('Setup progress: 1/3')).toBeVisible()
      expect(guide.getByText(/Open CC Switch/)).toBeVisible()
      await user.click(guide.getByRole('button', { name: 'Codex' }))
      await user.click(guide.getByRole('button', { name: 'Create API Key' }))
      const drawer = within(
        await screen.findByRole('dialog', { name: 'Create API Key' })
      )
      const save = drawer.getByRole('button', { name: 'Save changes' })
      await waitFor(() => expect(save).toBeEnabled())
      expect(drawer.queryByRole('spinbutton', { name: 'Quantity' })).toBeNull()
      await user.type(
        drawer.getByRole('textbox', { name: /Name/i }),
        createdGuideKey.name
      )
      await user.click(save)

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(await guide.findByText(createdGuideKey.name)).toBeVisible()
      expect(
        await screen.findByRole('link', { name: /API Keys.*27/ })
      ).toBeVisible()
      expect(guide.getByText('Setup progress: 2/3')).toBeVisible()
      expect(router.state.location.href).toBe('/dashboard/overview')
      expect(
        guide.getByRole('button', { name: 'Codex', pressed: true })
      ).toBeVisible()
      const connection = guide.getByRole('listitem', { current: 'step' })
      expect(connection).toHaveTextContent(/choose an app below/i)
      expect(within(connection).getByLabelText('Active API key')).toBeVisible()
      expect(guide.queryByRole('button', { name: 'Create API Key' })).toBeNull()
      expect(post).toHaveBeenCalledExactlyOnceWith(
        '/api/token/',
        expect.objectContaining({ name: createdGuideKey.name })
      )
      post.mockResolvedValueOnce({
        data: { success: true, data: { key: 'fixture' } },
      })
      await user.click(
        within(connection).getByRole('button', { name: 'Copy API key' })
      )
      expect(post).toHaveBeenLastCalledWith('/api/token/73/key')
    }
  )

  it('keeps a failed key creation open for correction and leaves the guide unchanged on cancel', async () => {
    hasActiveGuideKey = false
    const user = userEvent.setup()
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: false, message: 'Creation refused' },
    })
    const { router } = await renderOverview()
    const guide = within(
      await screen.findByRole('region', { name: 'Quickstart' })
    )
    await user.click(
      await guide.findByRole('button', { name: 'Create API Key' })
    )
    const drawer = within(
      await screen.findByRole('dialog', { name: 'Create API Key' })
    )
    const save = drawer.getByRole('button', { name: 'Save changes' })
    await waitFor(() => expect(save).toBeEnabled())
    const name = drawer.getByRole('textbox', { name: /Name/i })
    await user.type(name, createdGuideKey.name)
    await user.click(save)
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    expect(name).toHaveValue(createdGuideKey.name)
    expect(save).toBeEnabled()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(router.state.location.href).toBe('/dashboard/overview')
    expect(guide.getByRole('button', { name: 'Create API Key' })).toBeVisible()
    expect(guide.queryByRole('button', { name: 'Copy API key' })).toBeNull()
    expect(screen.getByRole('link', { name: /API Keys.*26/ })).toBeVisible()
  })

  it('opens the collapsed guide with the key drawer and keeps all steps visible after cancel', async () => {
    hasActiveGuideKey = false
    localStorage.setItem(storageKey, 'collapsed')
    const user = userEvent.setup()
    const post = vi
      .spyOn(api, 'post')
      .mockRejectedValue(new Error('Unexpected write'))
    const { router } = await renderOverview()
    const guide = within(
      await screen.findByRole('region', { name: 'Quickstart' })
    )
    expect(
      guide.getByRole('button', { name: 'Show setup guide' })
    ).toBeVisible()
    await user.click(
      await guide.findByRole('button', { name: 'Create API Key' })
    )
    expect(
      await screen.findByRole('dialog', { name: 'Create API Key' })
    ).toBeVisible()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(
      guide.getByRole('button', { name: 'Hide setup guide' })
    ).toHaveAttribute('aria-expanded', 'true')
    expect(guide.getAllByRole('listitem')).toHaveLength(3)
    expect(router.state.location.href).toBe('/dashboard/overview')
    expect(post).not.toHaveBeenCalled()
  })

  it('does not tell a returning user with no remaining balance to skip top-up', async () => {
    useAuthStore.getState().auth.setUser({
      id: 1,
      username: 'returning-user',
      role: 1,
      quota: 0,
      used_quota: 1000000,
      request_count: 1,
    })
    await renderOverview()
    const guide = within(
      await screen.findByRole('region', { name: 'Quickstart' })
    )
    expect(await guide.findByText('Setup progress: 3/3')).toBeVisible()
    await userEvent.click(
      guide.getByRole('button', { name: 'Show setup guide' })
    )
    expect(guide.getAllByRole('listitem')[0]).toHaveTextContent(/paid models/i)
    expect(guide.queryByText(/skip this step/i)).toBeNull()
  })

  it('toggles the completed guide with the keyboard and restores focus after hiding it', async () => {
    const user = userEvent.setup()
    useAuthStore
      .getState()
      .auth.setUser({ ...guideUser, has_successful_request: true })
    await renderOverview()
    const toggle = await screen.findByRole('button', {
      name: 'Show setup guide',
    })

    for (
      let index = 0;
      index < 8 && document.activeElement !== toggle;
      index++
    ) {
      await user.tab()
    }
    expect(toggle).toHaveFocus()
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(
      document.querySelector(`#${toggle.getAttribute('aria-controls') ?? ''}`)
    ).not.toBeVisible()

    await user.keyboard('{Enter}')
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(toggle).toHaveFocus()
    expect(screen.getByRole('link', { name: 'Try online' })).toHaveAttribute(
      'href',
      '/playground'
    )
    await user.keyboard(' ')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveFocus()
  })

  it('restores the incomplete guide preference after remounting', async () => {
    const user = userEvent.setup()
    const first = await renderOverview()
    await user.click(
      await screen.findByRole('button', { name: 'Hide setup guide' })
    )
    first.unmount()

    const second = await renderOverview()
    expect(
      await screen.findByRole('button', { name: 'Show setup guide' })
    ).toHaveAttribute('aria-expanded', 'false')
    await user.click(screen.getByRole('button', { name: 'Show setup guide' }))
    second.unmount()

    await renderOverview()
    expect(
      await screen.findByRole('button', { name: 'Hide setup guide' })
    ).toHaveAttribute('aria-expanded', 'true')
    expect(screen.queryByText('Setup guide complete')).not.toBeInTheDocument()
  })

  it('completes every step after a free request even with no balance or active key', async () => {
    hasActiveGuideKey = false
    useAuthStore.getState().auth.setUser({
      ...guideUser,
      quota: 0,
      has_successful_request: true,
    })
    await renderOverview()

    const panel = await screen.findByRole('region', { name: 'Quickstart' })
    const guide = within(panel)
    expect(guide.getByText('Setup progress: 3/3')).toBeVisible()
    expect(
      panel.querySelectorAll('.setup-step-track [data-complete=true]')
    ).toHaveLength(3)
    expect(guide.queryByRole('list')).toBeNull()
    await userEvent.click(
      guide.getByRole('button', { name: 'Show setup guide' })
    )
    const steps = guide.getAllByRole('listitem')
    expect(steps).toHaveLength(3)
    for (const step of steps) {
      expect(step).toHaveAttribute('data-complete', 'true')
      expect(step).not.toHaveAttribute('aria-current')
    }
    expect(
      await guide.findByRole('button', { name: 'Create API Key' })
    ).toBeVisible()
    expect(guide.queryByText(/skip this step|complete step 2/i)).toBeNull()
    expect(guide.queryByRole('button', { name: 'Copy API key' })).toBeNull()
  })

  it('keeps a successful request complete even when key lookup fails', async () => {
    keyLookupError = new Error('Key lookup unavailable')
    useAuthStore
      .getState()
      .auth.setUser({ ...guideUser, has_successful_request: true })
    await renderOverview()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Show setup guide' })
    )
    expect(await screen.findByText('Failed to load API keys')).toBeVisible()
    expect(screen.getByText('Setup progress: 3/3')).toBeVisible()
  })

  it('starts completed visits collapsed despite a saved expansion or reopening on the previous visit', async () => {
    const user = userEvent.setup()
    localStorage.setItem(storageKey, 'expanded')
    useAuthStore
      .getState()
      .auth.setUser({ ...guideUser, has_successful_request: true })
    const first = await renderOverview()
    const toggle = await screen.findByRole('button', {
      name: 'Show setup guide',
    })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    first.unmount()

    await renderOverview()
    expect(
      await screen.findByRole('button', { name: 'Show setup guide' })
    ).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('Setup progress: 3/3')).toBeVisible()
  })

  it('picks up a successful request made elsewhere on returning with a stale account snapshot', async () => {
    useAuthStore.getState().auth.setUser({
      ...guideUser,
      request_count: 1,
      has_successful_request: false,
    })
    const first = await renderOverview()
    expect(await screen.findByText('Setup progress: 2/3')).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Hide setup guide' })
    ).toBeVisible()
    first.unmount()

    latestUser = { ...guideUser, has_successful_request: true }
    await renderOverview()
    expect(await screen.findByText('Setup progress: 3/3')).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Show setup guide' })
    ).toHaveAttribute('aria-expanded', 'false')
  })

  it('keeps a single guide at the same position before usage in both disclosure states', async () => {
    useAuthStore
      .getState()
      .auth.setUser({ id: 1, username: 'new-user', role: 1 })
    window.localStorage.setItem(storageKey, 'expanded')
    await renderOverview()

    const summary = screen.getByRole('heading', { name: 'Usage at a glance' })
    const card = await screen.findByRole('region', { name: 'Quickstart' })
    const toggle = within(card).getByRole('button', {
      name: 'Hide setup guide',
    })
    const target = document.querySelector<HTMLElement>(
      `#${toggle.getAttribute('aria-controls') ?? ''}`
    )
    expect(card).toContainElement(target)
    expect(card).toAppearBefore(summary)
    const user = userEvent.setup()
    await user.click(toggle)
    expect(card).toAppearBefore(summary)
    expect(target).not.toBeVisible()
    await user.click(toggle)
    expect(card).toContainElement(target)
    expect(target).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Usage at a glance' })).toBe(
      summary
    )
  })

  it('switches supported request examples without looking up the full key', async () => {
    const user = userEvent.setup()
    const reveal = vi.spyOn(api, 'post')
    try {
      await renderOverview()
      await user.click(
        await screen.findByRole('button', { name: 'Developer cURL example' })
      )
      const protocols = within(
        screen.getByRole('group', { name: 'First API request' })
      )
      expect(
        protocols.getByRole('button', { name: 'Responses' })
      ).toHaveAttribute('aria-pressed', 'true')
      for (const [name, path, header] of [
        ['Chat', '/v1/chat/completions', 'Authorization'],
        ['Anthropic', '/v1/messages', 'anthropic-version'],
        ['Responses', '/v1/responses', 'Authorization'],
      ]) {
        await user.click(protocols.getByRole('button', { name }))
        const example = screen
          .getByRole('region', { name: 'Quickstart' })
          .querySelector('code')
        expect(example).toHaveTextContent(path)
        expect(example).toHaveTextContent(header)
        expect(example).toHaveTextContent('fixture-model-qa')
      }
      expect(reveal).not.toHaveBeenCalled()
    } finally {
      reveal.mockRestore()
    }
  })

  it('does not offer an executable request for a catalog model with no supported text protocol', async () => {
    supportedProtocols = ['image-generation']
    await renderOverview()
    expect(await screen.findByText('No available models')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: /Copy first request|Copy cURL/ })
    ).not.toBeInTheDocument()
  })

  it('does not offer an otherwise public model excluded by the selected key', async () => {
    guideKeyModels = 'another-model'
    modelsForKey = []
    await renderOverview()
    expect(await screen.findByText('No available models')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Copy first request' })
    ).not.toBeInTheDocument()
  })

  it('keeps the existing progress banner when an incomplete guide is manually collapsed', async () => {
    const user = userEvent.setup()
    window.localStorage.setItem(storageKey, 'expanded')
    useAuthStore
      .getState()
      .auth.setUser({ id: 1, username: 'new-user', role: 1 })
    await renderOverview()

    await user.click(
      await screen.findByRole('button', { name: 'Hide setup guide' })
    )
    expect(screen.getByText('Setup progress: 1/3')).toBeVisible()
    expect(screen.getByText('Quickstart')).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Copy first request' })
    ).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Setup guide' })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show setup guide' }))
    expect(
      screen.getByRole('button', { name: 'Hide setup guide' })
    ).toBeVisible()
  })

  it.each(['expanded', 'collapsed'])(
    'collapses an initially %s guide as soon as the first request succeeds',
    async (initialState) => {
      window.localStorage.setItem(storageKey, initialState)
      await renderOverview()
      expect(await screen.findByText('Setup progress: 2/3')).toBeVisible()

      act(() => {
        useAuthStore.getState().auth.setUser({
          ...guideUser,
          has_successful_request: true,
        })
      })
      expect(
        await screen.findByRole('button', { name: 'Show setup guide' })
      ).toHaveAttribute('aria-expanded', 'false')
      expect(await screen.findByText('Setup progress: 3/3')).toBeVisible()
    }
  )

  it('offers retry rather than a false empty key state when the lookup fails', async () => {
    keyLookupError = new Error('Key lookup unavailable')
    await renderOverview()

    const guide = within(
      await screen.findByRole('region', { name: 'Quickstart' })
    )
    expect(await guide.findByText('Failed to load API keys')).toBeVisible()
    expect(guide.queryByText(/Setup progress:/)).not.toBeInTheDocument()
    expect(guide.queryByRole('button', { name: 'Create API Key' })).toBeNull()
    keyLookupError = null
    await userEvent.click(guide.getByRole('button', { name: 'Retry' }))
    expect(
      await guide.findByRole('button', { name: 'Copy API key' })
    ).toBeEnabled()
  })

  it('copies only public instructions without fetching credentials or counting a successful request', async () => {
    const user = userEvent.setup()
    client.setQueryData(['status'], { server_address: 'https://relay.example' })
    const reveal = vi
      .spyOn(api, 'post')
      .mockRejectedValue(new Error('Unexpected request'))
    try {
      await renderOverview()
      const guide = within(
        await screen.findByRole('region', { name: 'Quickstart' })
      )
      await guide.findByText('Setup progress: 2/3')
      const step = guide.getByRole('listitem', { current: 'step' })
      const copy = within(step).getByRole('button', {
        name: 'Copy setup instructions',
      })
      expect(copy).toAppearBefore(
        within(step).getByRole('button', { name: 'Copy URL' })
      )
      await user.click(guide.getByRole('button', { name: 'Codex' }))
      await user.click(copy)
      const prompt = await navigator.clipboard.readText()
      expect(prompt).toContain('https://magirouter.com/connect.txt')
      expect(prompt).toContain('Never ask for my API key in chat')
      expect(prompt).not.toMatch(
        /sk-|masked|App key|relay\.example|fixture-model|dashboard-user|[?#]/
      )
      expect(reveal).not.toHaveBeenCalled()
      expect(guide.getByText('Setup progress: 2/3')).toBeVisible()
      expect(guide.getByRole('button', { name: 'Codex' })).toHaveAttribute(
        'aria-pressed',
        'true'
      )
      expect(guide.getByLabelText('API Base URL')).toHaveValue(
        'https://relay.example/v1'
      )
    } finally {
      reveal.mockRestore()
    }
  })

  it('copies the URL independently and retrieves the key only on explicit copy', async () => {
    const user = userEvent.setup()
    const fixture = 'beginner-copy-key-fixture'
    const reveal = vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: fixture } },
    })
    try {
      await renderOverview()
      const baseUrlInput = await screen.findByLabelText('API Base URL')
      expect((baseUrlInput as HTMLInputElement).value).toBe(
        'http://localhost:3000'
      )
      expect((baseUrlInput as HTMLInputElement).value).not.toMatch(/\/v1\/?$/)

      await user.click(screen.getByRole('button', { name: 'Copy URL' }))
      expect(await navigator.clipboard.readText()).toBe('http://localhost:3000')

      await user.click(screen.getByRole('button', { name: 'Magpie' }))
      expect(screen.getByRole('button', { name: 'Magpie' })).toHaveAttribute(
        'aria-pressed',
        'true'
      )
      expect(screen.getByText(/Model Providers/)).toBeVisible()
      expect(screen.getByText(/choose a model in Magpie/)).toBeVisible()
      expect(reveal).not.toHaveBeenCalled()

      await user.click(screen.getByRole('button', { name: 'Copy API key' }))
      expect(reveal).toHaveBeenCalledExactlyOnceWith('/api/token/1/key')
      expect(await navigator.clipboard.readText()).toBe(`sk-${fixture}`)
      expect(screen.getByLabelText('Active API key')).toHaveValue('sk-…')
      expect(document.body.textContent).not.toContain(fixture)
    } finally {
      reveal.mockRestore()
    }
  })

  it('lets the keyboard switch directly between app instructions and the developer example', async () => {
    const user = userEvent.setup()
    await renderOverview()
    const clients = within(
      await screen.findByRole('group', {
        name: 'Choose an AI app to see setup steps',
      })
    )
    expect(clients.getAllByRole('button')).toHaveLength(10)
    expect(clients.getByRole('button', { pressed: true })).toHaveTextContent(
      'CC Switch'
    )
    expect(screen.getByText(/Open CC Switch/)).toBeVisible()
    const claude = clients.getByRole('button', { name: 'Claude Code' })
    const developer = clients.getByRole('button', {
      name: 'Developer cURL example',
    })
    claude.focus()
    await user.keyboard('{Enter}')
    expect(claude).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(/ANTHROPIC_BASE_URL/)).toBeVisible()
    await user.click(developer)
    expect(clients.getByRole('button', { pressed: true })).toBe(developer)
    expect(claude).toBeVisible()
    expect(screen.queryByText(/ANTHROPIC_BASE_URL/)).toBeNull()
    expect(
      screen.getByRole('group', { name: 'First API request' })
    ).toBeVisible()
    await user.click(claude)
    expect(clients.getByRole('button', { pressed: true })).toBe(claude)
    expect(screen.getByText(/ANTHROPIC_BASE_URL/)).toBeVisible()
    expect(
      screen.queryByRole('group', { name: 'First API request' })
    ).toBeNull()
  })

  it('shows and copies the versioned address for Codex and the root for Claude Code', async () => {
    const user = userEvent.setup()
    client.setQueryData(['status'], {
      server_address: 'https://example.com/gateway/v1/',
    })
    await renderOverview()
    await user.click(await screen.findByRole('button', { name: 'Codex' }))
    const address = screen.getByLabelText('API Base URL')
    expect(address).toHaveAttribute('readonly')
    expect(address).toHaveClass('field-sizing-content', 'wrap-anywhere')
    expect(address).toHaveValue('https://example.com/gateway/v1')
    await user.click(screen.getByRole('button', { name: 'Copy URL' }))
    expect(await navigator.clipboard.readText()).toBe(
      'https://example.com/gateway/v1'
    )
    await user.click(screen.getByRole('button', { name: 'Claude Code' }))
    expect(address).toHaveValue('https://example.com/gateway')
    await user.click(screen.getByRole('button', { name: 'Copy URL' }))
    expect(await navigator.clipboard.readText()).toBe(
      'https://example.com/gateway'
    )
  })

  it.each([
    { action: 'Copy API key', interruption: 'unmount' },
    { action: 'Copy API key', interruption: 'account switch' },
    { action: 'Copy cURL', interruption: 'unmount' },
    { action: 'Copy cURL', interruption: 'account switch' },
  ])(
    'never writes pending $action to the clipboard after $interruption',
    async ({ action, interruption }) => {
      const user = userEvent.setup()
      const write = vi
        .spyOn(navigator.clipboard, 'writeText')
        .mockResolvedValue()
      let finish!: () => void
      const reveal = vi.spyOn(api, 'post').mockImplementationOnce(async () => {
        await new Promise<void>((resolve) => {
          finish = resolve
        })
        return {
          data: { success: true, data: { key: 'delayed-copy-test-only' } },
        }
      })
      const view = await renderOverview()
      if (action === 'Copy cURL') {
        await user.click(
          await screen.findByRole('button', {
            name: 'Developer cURL example',
          })
        )
      }
      const copy = await screen.findByRole('button', { name: action })
      await user.click(copy)
      expect(reveal).toHaveBeenCalledExactlyOnceWith('/api/token/1/key')
      expect(copy).toBeDisabled()

      if (interruption === 'unmount') view.unmount()
      await act(async () => {
        if (interruption === 'account switch') {
          useAuthStore.getState().auth.setUser({
            id: 2,
            username: 'other-user',
            role: 1,
          })
        }
        finish()
      })

      expect(write).not.toHaveBeenCalled()
      expect(document.body.textContent).not.toContain('delayed-copy-test-only')
    }
  )
})
