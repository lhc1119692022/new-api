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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  act,
  cleanup,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { NavGroup } from '@/components/layout/components/nav-group'
import { buildConsoleNavigation } from '@/components/layout/config/console-navigation'
import { checkIsActive } from '@/components/layout/lib/url-utils'
import { SidebarProvider } from '@/components/ui/sidebar'
import { invalidateModelPricing } from '@/features/model-pricing/api'
import {
  parseSidebarModulesAdmin,
  serializeSidebarModulesAdmin,
} from '@/features/system-settings/maintenance/config'
import {
  MODEL_PRICING_ISSUES_QUERY_KEY,
  type ModelPricingIssue,
} from '@/features/system-settings/models/pricing-issues'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { useSidebarConfig } from '../use-sidebar-config'
import { useSidebarData } from '../use-sidebar-data'
import { useSidebarView } from '../use-sidebar-view'

beforeEach(() => {
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => undefined,
    removeItem: () => undefined,
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useAuthStore.getState().auth.reset()
})

function sidebarFor(
  admin?: object,
  user?: object,
  canConfigure = true,
  header?: object
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  client.setQueryData(['status'], {
    SidebarModulesAdmin: admin ? JSON.stringify(admin) : '',
    HeaderNavModules: header ? JSON.stringify(header) : '',
  })
  useAuthStore.getState().auth.setUser({
    id: 1,
    username: 'alice',
    role: 1,
    permissions: { sidebar_settings: canConfigure },
    sidebar_modules: user ? JSON.stringify(user) : '',
  })
  function Wrapper(props: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        {props.children}
      </QueryClientProvider>
    )
  }
  const result = renderHook(
    () => useSidebarConfig(useSidebarData().navGroups),
    { wrapper: Wrapper }
  )
  return result
}

describe('external chat presets visibility', () => {
  it.each([
    [undefined, undefined, true],
    [{ chat: { playground: true } }, undefined, true],
    [{ chat: { enabled: false, playground: true } }, undefined, false],
    [{ chat: { playground: false } }, { chat: { playground: true } }, true],
    [undefined, { chat: { enabled: false } }, false],
    [undefined, { chat: { playground: false } }, true],
    [{ chat: { chat: false } }, undefined, false],
  ] as const)(
    'never restores the legacy playground footer card and gates external chat links (%j, %j)',
    (site, personal, chat) => {
      const { result } = sidebarFor(site, personal)
      const items = result.current.flatMap((group) => group.items)
      expect(
        result.current.some((group) => group.id === 'workspace-footer')
      ).toBe(false)
      expect(items.some((item) => item.url === '/playground')).toBe(false)
      expect(items.some((item) => item.type === 'chat-presets')).toBe(chat)
    }
  )
})

describe('security sidebar visibility', () => {
  it('keeps the old dashboard preference when boards is absent and honors its explicit override', () => {
    const old = sidebarFor({ console: { enabled: true, detail: false } })
    expect(
      old.result.current.flatMap((group) => group.items.map((item) => item.url))
    ).not.toContain('/model-analytics')
    old.unmount()
    const enabled = sidebarFor({
      console: { enabled: true, detail: false, boards: true },
    })
    expect(
      enabled.result.current.flatMap((group) =>
        group.items.map((item) => item.url)
      )
    ).toContain('/model-analytics')
  })

  it('honors old explicit string and numeric switches from both configuration levels', () => {
    const { result } = sidebarFor(
      { console: { enabled: 'true', boards: 1, token: 'true' } },
      { console: { detail: '0', token: 0, model_square: 'false' } }
    )
    const urls = result.current.flatMap((group) =>
      group.items.map((item) => item.url)
    )
    expect(urls).not.toContain('/model-analytics')
    expect(urls).not.toContain('/pricing')
    expect(urls).not.toContain('/keys')
  })

  it('never displays a catalog link when its public route module is disabled', () => {
    const { result } = sidebarFor(
      { console: { enabled: true, model_square: true } },
      undefined,
      true,
      { pricing: { enabled: false } }
    )
    expect(
      result.current.flatMap((group) =>
        group.items.map((item) => item.sidebarKey)
      )
    ).not.toContain('models')
  })

  it('old configurations show Security immediately after Account and keep API Keys', () => {
    const { result } = sidebarFor(
      { personal: { enabled: true, personal: true, topup: true } },
      { personal: { enabled: true, personal: true } }
    )
    expect(
      result.current
        .find((group) => group.id === 'personal')
        ?.items.map((item) => item.title)
    ).toEqual(['Account', 'Security', 'Support', 'Developer documentation'])
    expect(
      result.current
        .flatMap((group) => group.items)
        .some((item) => item.title === 'API Keys')
    ).toBe(true)
  })
  it.each([
    [{ personal: { enabled: true, security: false } }, undefined],
    [{ personal: { enabled: false } }, { personal: { security: true } }],
    [undefined, { personal: { enabled: true, security: false } }],
    [undefined, { personal: { enabled: false } }],
  ])('admin or user disablement hides Security (%j, %j)', (admin, user) => {
    const { result } = sidebarFor(admin, user)
    expect(
      result.current
        .flatMap((group) => group.items)
        .some((item) => item.sidebarKey === 'security')
    ).toBe(false)
  })
  it('users without sidebar configuration permission retain the admin view', () => {
    const { result } = sidebarFor(
      undefined,
      { personal: { security: false } },
      false
    )
    expect(
      result.current
        .flatMap((group) => group.items)
        .some((item) => item.sidebarKey === 'security')
    ).toBe(true)
  })
})

describe('audit log sidebar entry', () => {
  it.each([
    [
      { console: { task: '0', midjourney: true } },
      undefined,
      '/usage-logs/drawing',
    ],
    [
      { console: { task: true, midjourney: true } },
      { console: { task: false } },
      '/usage-logs/drawing',
    ],
    [
      { console: { task: true, midjourney: true } },
      undefined,
      '/usage-logs/task',
    ],
    [{ console: { task: false, midjourney: false } }, undefined, undefined],
  ] as const)(
    'opens the first allowed task-log tab instead of a hidden tab (%j, %j)',
    (admin, user, destination) => {
      const { result } = sidebarFor(admin, user)
      const task = result.current
        .flatMap((group) => group.items)
        .find((item) => item.sidebarKey === 'task-logs')
      expect(task?.url).toBe(destination)
    }
  )

  it('admin settings default Audit Logs to visible and preserve its independent toggle when saved', () => {
    const config = parseSidebarModulesAdmin(
      '{"console":{"enabled":true,"log":true}}'
    )
    expect(config.console.audit).toBe(true)
    config.console.audit = false
    const saved = parseSidebarModulesAdmin(serializeSidebarModulesAdmin(config))
    const { result } = sidebarFor(saved)
    const titles = result.current
      .flatMap((group) => group.items)
      .map((item) => item.title)
    expect(titles).not.toContain('Audit Logs')
    expect(titles).toContain('LLM Logs')
  })

  it('places LLM Logs before Task Logs and keeps Audit Logs separate in the Account area', () => {
    const { result } = sidebarFor(
      { console: { enabled: true, log: true } },
      { console: { enabled: true, log: true } }
    )
    const items =
      result.current.find((group) => group.id === 'general')?.items ?? []
    const usageIndex = items.findIndex((item) => item.sidebarKey === 'llm-logs')
    const taskIndex = items.findIndex((item) => item.sidebarKey === 'task-logs')
    const auditIndex = items.findIndex((item) => item.sidebarKey === 'audit')
    expect(usageIndex).toBeGreaterThanOrEqual(0)
    expect(taskIndex).toBe(usageIndex + 1)
    expect(auditIndex).toBe(taskIndex + 1)
    expect(items[auditIndex]).toMatchObject({
      title: 'Audit Logs',
      url: '/usage-logs/audit',
    })
    const selected = items.filter((item) =>
      checkIsActive('/usage-logs/audit', item)
    )
    expect(selected.map((item) => item.title)).toEqual(['Audit Logs'])
  })

  it.each([
    [{ console: { enabled: true, audit: false } }, undefined],
    [{ console: { enabled: false } }, { console: { audit: true } }],
    [undefined, { console: { enabled: true, audit: false } }],
    [undefined, { console: { enabled: false } }],
  ])(
    'admin and personal visibility rules can hide Audit Logs (%j, %j)',
    (admin, user) => {
      const { result } = sidebarFor(admin, user)
      expect(
        result.current
          .flatMap((group) => group.items)
          .some((item) => item.title === 'Audit Logs')
      ).toBe(false)
    }
  )

  it('hiding Usage Logs does not hide the independently configured Audit Logs entry', () => {
    const { result } = sidebarFor({ console: { enabled: true, log: false } })
    const titles = result.current
      .flatMap((group) => group.items)
      .map((item) => item.title)
    expect(titles).not.toContain('LLM Logs')
    expect(titles).toContain('Audit Logs')
  })
})

describe('model pricing badge', () => {
  function issue(modelName: string, pluginKey: string): ModelPricingIssue {
    return {
      model_name: modelName,
      plugin_key: pluginKey,
      plugin_name: pluginKey,
      reason: 'unconfigured',
    }
  }

  /** Lists the sidebar entries of the current view that carry a badge. */
  function BadgedEntries() {
    const { navGroups } = useSidebarView()
    const entries = navGroups
      .flatMap((group) => group.items)
      .flatMap((item) => [item, ...(item.items ?? [])])
      .filter((item) => item.badge)
    return (
      <ul aria-label='Badged entries'>
        {entries.map((item) => (
          <li key={item.title}>{`${item.title}: ${item.badge}`}</li>
        ))}
      </ul>
    )
  }

  async function renderSidebar(
    path: string,
    role: number,
    issues: () => ModelPricingIssue[]
  ) {
    const get = vi.spyOn(api, 'get').mockImplementation(async (url) => ({
      data: {
        success: true,
        data: url === '/api/option/model_pricing/issues' ? issues() : {},
      },
    }))
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(['status'], { SidebarModulesAdmin: '' })
    useAuthStore.getState().auth.setUser({ id: 1, username: 'root', role })
    const router = createRouter({
      routeTree: createRootRoute({ component: BadgedEntries }),
      history: createMemoryHistory({ initialEntries: [path] }),
    })
    await router.load()
    render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    )
    return { client, get }
  }

  function badgedEntries() {
    return screen
      .getByRole('list', { name: 'Badged entries' })
      .querySelectorAll('li')
  }

  it('counts each task model once on the System Settings entry of the main sidebar', async () => {
    await renderSidebar('/dashboard/overview', ROLE.SUPER_ADMIN, () => [
      issue('kling-v3', 'kling'),
      issue('shared-video', 'alpha'),
      issue('shared-video', 'beta'),
    ])

    expect(await screen.findByText('System Settings: 2')).toBeInTheDocument()
    expect(badgedEntries()).toHaveLength(1)
  })

  it('inside System Settings shows the count on Billing & Payment and Model Pricing', async () => {
    await renderSidebar('/system-settings/site', ROLE.SUPER_ADMIN, () => [
      issue('kling-v3', 'kling'),
    ])

    expect(await screen.findByText('Model Pricing: 1')).toBeInTheDocument()
    expect(screen.getByText('Billing & Payment: 1')).toBeInTheDocument()
    expect(badgedEntries()).toHaveLength(2)
  })

  it('follows plugin changes and saved prices without a page reload', async () => {
    let issues = [issue('kling-v3', 'kling')]
    const { client } = await renderSidebar(
      '/dashboard/overview',
      ROLE.SUPER_ADMIN,
      () => issues
    )
    await screen.findByText('System Settings: 1')

    // A plugin action refreshes the count it may have changed.
    issues = [issue('kling-v3', 'kling'), issue('vidu-q3', 'vidu')]
    await act(() =>
      client.invalidateQueries({ queryKey: MODEL_PRICING_ISSUES_QUERY_KEY })
    )
    expect(await screen.findByText('System Settings: 2')).toBeInTheDocument()

    // Every pricing save runs this invalidation.
    issues = []
    await act(() => invalidateModelPricing(client))
    await waitFor(() => expect(badgedEntries()).toHaveLength(0))
  })

  it('never asks for the count below the super administrator role', async () => {
    const { get } = await renderSidebar(
      '/dashboard/overview',
      ROLE.ADMIN,
      () => [issue('kling-v3', 'kling')]
    )

    expect(
      await screen.findByRole('list', { name: 'Badged entries' })
    ).toBeInTheDocument()
    expect(get).not.toHaveBeenCalledWith('/api/option/model_pricing/issues')
    expect(badgedEntries()).toHaveLength(0)
  })
})

describe('AI Studio sidebar group', () => {
  it('places AI Studio before Configuration with live destinations from status', () => {
    const { result } = sidebarFor(undefined, undefined, true, {
      creation: true,
      workspaceUrl: '/workspace/',
      canvasUrl: 'https://canvas.example.test/editor',
    })
    const creationIndex = result.current.findIndex(
      (group) => group.id === 'creation'
    )
    const configIndex = result.current.findIndex(
      (group) => group.id === 'config'
    )
    expect(creationIndex).toBeGreaterThanOrEqual(0)
    expect(configIndex).toBe(creationIndex + 1)
    expect(result.current[creationIndex]?.title).toBe('AI Studio')
    expect(
      result.current[creationIndex]?.items.map((item) => item.sidebarKey)
    ).toEqual([
      'creation-workspace',
      'creation-canvas',
      'creation-center',
      'models',
    ])
    expect(result.current[creationIndex]?.items[0]).toMatchObject({
      url: '/workspace/',
      external: true,
    })
    expect(result.current[creationIndex]?.items[1]).toMatchObject({
      url: 'https://canvas.example.test/editor',
      external: true,
    })
  })

  it('hides creation entries and clears the heading when creation is disabled while Model Square remains visible', () => {
    const { result } = sidebarFor(undefined, undefined, true, {
      creation: false,
      pricing: { enabled: true },
    })
    const creation = result.current.find((group) => group.id === 'creation')
    expect(creation?.title).toBe('')
    expect(creation?.items.map((item) => item.sidebarKey)).toEqual(['models'])
  })

  it('removes the AI Studio group completely when both creation and pricing are disabled', () => {
    const { result } = sidebarFor(undefined, undefined, true, {
      creation: false,
      pricing: { enabled: false },
    })
    expect(
      result.current.find((group) => group.id === 'creation')
    ).toBeUndefined()
  })

  it('hides AI Studio, Configuration, and Account area groups for signed-out guests', () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(['status'], {
      SidebarModulesAdmin: '',
      HeaderNavModules: JSON.stringify({
        creation: true,
        workspaceUrl: '/workspace/',
        canvasUrl: '/canvas/',
      }),
    })
    useAuthStore.getState().auth.setUser(null)
    function Wrapper(props: { children: ReactNode }) {
      return (
        <QueryClientProvider client={client}>
          {props.children}
        </QueryClientProvider>
      )
    }
    const { result } = renderHook(
      () => useSidebarConfig(useSidebarData().navGroups),
      { wrapper: Wrapper }
    )
    expect(result.current.map((group) => group.id)).toEqual([
      'shell',
      'personal',
    ])
    expect(result.current[0]?.items.map((item) => item.sidebarKey)).toEqual([
      'home-console',
      'models',
    ])
  })

  it('renders external links, disabled placeholders, direct /create link, and active Model Square state', async () => {
    const t = (key: string) => key
    const configured = buildConsoleNavigation(
      t as never,
      ROLE.USER,
      {},
      {
        HeaderNavModules: JSON.stringify({
          workspaceUrl: '/workspace/',
          canvasUrl: '',
        }),
      }
    ).find((group) => group.id === 'creation')
    if (!configured) throw new Error('Expected creation group')

    const router = createRouter({
      routeTree: createRootRoute({
        component: () => (
          <SidebarProvider>
            <NavGroup {...configured} />
          </SidebarProvider>
        ),
      }),
      history: createMemoryHistory({ initialEntries: ['/pricing'] }),
    })
    await router.load()
    render(<RouterProvider router={router} />)

    const workspace = await screen.findByRole('link', { name: 'Workspace' })
    expect(workspace).toHaveAttribute('href', '/workspace/')
    expect(workspace).toHaveAttribute('target', '_blank')
    expect(workspace).toHaveAttribute('rel', 'noopener noreferrer')

    const canvas = screen.getByRole('button', { name: /Canvas/ })
    expect(canvas).toBeDisabled()
    expect(canvas).toHaveAttribute('aria-disabled', 'true')
    expect(canvas).toHaveTextContent('Under construction')

    const center = screen.getByRole('link', { name: 'AI Creation Center' })
    expect(center).toHaveAttribute('href', '/create')

    const models = screen.getByRole('link', { name: 'Model Square' })
    expect(models).toHaveAttribute('href', '/pricing')
    expect(models).toHaveAttribute('aria-current', 'page')
  })

  it('links signed-in users directly to /create without redirecting through sign-in', async () => {
    const t = (key: string) => key
    const configured = buildConsoleNavigation(
      t as never,
      ROLE.USER,
      {},
      {
        HeaderNavModules: JSON.stringify({
          workspaceUrl: '/workspace/',
          canvasUrl: '/canvas/',
        }),
      }
    ).find((group) => group.id === 'creation')
    if (!configured) throw new Error('Expected creation group')

    const router = createRouter({
      routeTree: createRootRoute({
        component: () => (
          <SidebarProvider>
            <NavGroup {...configured} />
          </SidebarProvider>
        ),
      }),
      history: createMemoryHistory({ initialEntries: ['/dashboard/overview'] }),
    })
    await router.load()
    render(<RouterProvider router={router} />)

    expect(
      await screen.findByRole('link', { name: 'AI Creation Center' })
    ).toHaveAttribute('href', '/create')
    expect(screen.getByRole('link', { name: 'Canvas' })).toHaveAttribute(
      'href',
      '/canvas/'
    )
    expect(
      screen.getByRole('link', { name: 'Model Square' })
    ).not.toHaveAttribute('aria-current')
  })
})
