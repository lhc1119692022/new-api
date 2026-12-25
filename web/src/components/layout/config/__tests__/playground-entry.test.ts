import i18next from 'i18next'
import { beforeAll, expect, it } from 'vitest'

import { resolveSidebarView } from '@/components/layout/lib/sidebar-view-registry'
import { checkIsActive } from '@/components/layout/lib/url-utils'
import { ROLE } from '@/lib/roles'

import { buildConsoleNavigation } from '../console-navigation'
import { sidebarModuleForRoute } from '../sidebar-modules'

const language = i18next.createInstance()

beforeAll(async () => {
  await language.init({ lng: 'en', resources: { en: { translation: {} } } })
})

it.each([ROLE.GUEST, ROLE.USER, ROLE.ADMIN, ROLE.SUPER_ADMIN])(
  'never exposes a direct /playground entry or legacy footer group for role %i',
  (role) => {
    const groups = buildConsoleNavigation(language.t, role)
    expect(groups.some((group) => group.id === 'workspace-footer')).toBe(false)
    expect(
      groups
        .flatMap((group) => group.items)
        .some((item) => item.url === '/playground')
    ).toBe(false)
  }
)

it.each([1, 10, 100])(
  'labels third-party chat links as External chat and drops the hidden placeholder for role %i',
  (role) => {
    const groups = buildConsoleNavigation(language.t, role)
    const items = groups.flatMap((group) => group.items)

    expect(items.find((item) => item.type === 'chat-presets')?.title).toBe(
      'External chat'
    )
    expect(
      groups
        .find((group) => group.id === 'general')
        ?.items.some((item) => item.sidebarKey === 'chat')
    ).toBe(false)
  }
)

it.each([ROLE.GUEST, ROLE.USER])(
  'hides all site reports and the management group for role %i',
  (role) => {
    const groups = buildConsoleNavigation(language.t, role)
    expect(groups.some((group) => group.id === 'admin')).toBe(false)
    const urls = groups.flatMap((group) => group.items.map((item) => item.url))
    expect(urls).not.toContain('/site-overview')
    expect(urls).not.toContain('/profit-analytics')
    expect(urls).not.toContain('/media-traffic')
  }
)

it.each([
  ['/profit-analytics', 'profit_analytics'],
  ['/media-traffic', 'media_traffic'],
])(
  'keeps the admin visibility setting and a single active link for %s',
  (path, module) => {
    const items = buildConsoleNavigation(language.t, ROLE.ADMIN).flatMap(
      (group) => group.items
    )
    const active = items.filter((item) => checkIsActive(`${path}?days=7`, item))
    expect(active.map((item) => item.url)).toEqual([path])
    expect(sidebarModuleForRoute(path)).toEqual(['admin', module])
  }
)

it('does not offer model analytics to visitors', () => {
  const items = buildConsoleNavigation(language.t, 0).flatMap(
    (group) => group.items
  )
  expect(items.some((item) => item.url === '/model-analytics')).toBe(false)
})

it('keeps group pricing beside channels in the main sidebar for the role allowed to open settings', () => {
  const pricing = '/group-pricing'
  const items =
    buildConsoleNavigation(language.t, ROLE.SUPER_ADMIN).find(
      (group) => group.id === 'admin'
    )?.items ?? []
  const channels = items.findIndex((item) => item.url === '/channels')
  expect(items[channels - 1]).toMatchObject({
    title: 'Group Pricing',
    url: pricing,
  })
  expect(resolveSidebarView(pricing)).toBeNull()
  expect(items.filter((item) => checkIsActive(pricing, item))).toEqual([
    items[channels - 1],
  ])
  expect(items.some((item) => item.url === '/system-settings/site')).toBe(true)
  expect(sidebarModuleForRoute(pricing)).toEqual(['admin', 'setting'])
  for (const role of [ROLE.GUEST, ROLE.USER, ROLE.ADMIN]) {
    const links = buildConsoleNavigation(language.t, role).flatMap(
      (group) => group.items
    )
    expect(links.some((item) => item.url === pricing)).toBe(false)
  }
})

it('keeps the original group pricing entry inside system settings', () => {
  const path = '/system-settings/billing/group-pricing'
  const settings = resolveSidebarView(path)
  const nestedItems = settings
    ?.getNavGroups(language.t, {})
    .flatMap((group) => group.items.flatMap((item) => item.items ?? []))
  expect(nestedItems).toContainEqual(
    expect.objectContaining({ title: 'Group Pricing', url: path })
  )
})

it('highlights only call analytics while viewing flow, including bookmarked queries', () => {
  const items = buildConsoleNavigation(language.t, ROLE.USER).flatMap(
    (group) => group.items
  )
  const selected = items.filter((item) =>
    checkIsActive('/dashboard/flow?view=requests', item)
  )
  expect(selected.map((item) => item.url)).toEqual(['/model-analytics'])
  expect(sidebarModuleForRoute('/dashboard/flow')).toEqual([
    'console',
    'boards',
  ])
})

it.each([1, 10, 100])(
  'places a single model analytics entry immediately after Console for role %i',
  (role) => {
    const groups = buildConsoleNavigation(language.t, role)
    const shell = groups.find((group) => group.id === 'shell')
    expect(shell?.items[0]?.url).toBe('/dashboard/overview')
    expect(shell?.items[1]).toMatchObject({
      title: 'Model Call Analytics',
      url: '/model-analytics',
    })
    const urls = groups.flatMap((group) => group.items.map((item) => item.url))
    expect(urls.filter((url) => url === '/model-analytics')).toHaveLength(1)
    expect(urls).not.toContain('/dashboard/models')
  }
)

it.each([ROLE.ADMIN, ROLE.SUPER_ADMIN])(
  'puts the site reports together in shell and moves Model Square into AI Studio for role %i',
  (role) => {
    const groups = buildConsoleNavigation(language.t, role)
    const shellItems = groups.find((group) => group.id === 'shell')?.items ?? []
    expect(shellItems.map((item) => item.sidebarKey)).toEqual([
      'home-console',
      'model-analytics',
      'site-overview',
      'admin-upstream-balance',
      'admin-profit',
      'admin-media-traffic',
    ])
    expect(shellItems.slice(2, 6)).toMatchObject([
      { title: 'Site Overview', url: '/site-overview' },
      { title: 'Upstream Balance', url: '/upstream-balance' },
      { title: 'Profit Analysis', url: '/profit-analytics' },
      { title: 'Storage & Traffic', url: '/media-traffic' },
    ])
    const management = groups.find((group) => group.id === 'admin')
    const urls = management?.items.map((item) => item.url)
    expect(urls).not.toContain('/upstream-balance')
    expect(urls).not.toContain('/profit-analytics')
    expect(urls).not.toContain('/media-traffic')
  }
)

it.each([ROLE.USER, ROLE.ADMIN, ROLE.SUPER_ADMIN])(
  'places the AI Studio group immediately before Configuration with Model Square moved intact for role %i',
  (role) => {
    const groups = buildConsoleNavigation(language.t, role)
    const creationIndex = groups.findIndex((group) => group.id === 'creation')
    const configIndex = groups.findIndex((group) => group.id === 'config')

    expect(creationIndex).toBeGreaterThanOrEqual(0)
    expect(configIndex).toBe(creationIndex + 1)
    expect(groups[creationIndex]?.title).toBe('AI Studio')
    expect(groups[configIndex]?.title).toBe('Configuration')

    const creationItems = groups[creationIndex]?.items ?? []
    expect(creationItems.map((item) => item.sidebarKey)).toEqual([
      'creation-workspace',
      'creation-canvas',
      'creation-center',
      'models',
    ])
    expect(creationItems.map((item) => item.title)).toEqual([
      'Workspace',
      'Canvas',
      'AI Creation Center',
      'Model Square',
    ])
    expect(creationItems[2]).toMatchObject({ url: '/create' })
    expect(creationItems[3]).toMatchObject({ url: '/pricing' })

    const allModelEntries = groups
      .flatMap((group) => group.items)
      .filter((item) => item.url === '/pricing')
    expect(allModelEntries).toHaveLength(1)
    expect(allModelEntries[0]?.title).toBe('Model Square')
  }
)

it('resolves Workspace and Canvas sidebar items from HeaderNavModules and rejects unsafe URLs', () => {
  const configured = buildConsoleNavigation(
    language.t,
    ROLE.USER,
    {},
    {
      HeaderNavModules: JSON.stringify({
        workspaceUrl: 'https://workspace.example.test/app',
        canvasUrl: '/canvas/',
      }),
    }
  )
  const configuredItems =
    configured.find((group) => group.id === 'creation')?.items ?? []
  expect(configuredItems[0]).toMatchObject({
    sidebarKey: 'creation-workspace',
    url: 'https://workspace.example.test/app',
    external: true,
    requiresAuth: false,
  })
  expect(configuredItems[1]).toMatchObject({
    sidebarKey: 'creation-canvas',
    url: '/canvas/',
    external: true,
    requiresAuth: false,
  })

  const unsafe = buildConsoleNavigation(
    language.t,
    ROLE.USER,
    {},
    {
      HeaderNavModules: JSON.stringify({
        workspaceUrl: 'javascript:void(0)',
        canvasUrl: '',
      }),
    }
  )
  const unsafeItems =
    unsafe.find((group) => group.id === 'creation')?.items ?? []
  expect(unsafeItems[0]).toMatchObject({
    sidebarKey: 'creation-workspace',
    disabled: true,
    hint: 'Under construction',
  })
  expect(unsafeItems[1]).toMatchObject({
    sidebarKey: 'creation-canvas',
    disabled: true,
    hint: 'Under construction',
  })
})

it('hides AI Studio, Configuration, and Account area groups for guests while keeping Model Square under Platform home', () => {
  const groups = buildConsoleNavigation(
    language.t,
    ROLE.GUEST,
    {},
    {
      HeaderNavModules: JSON.stringify({
        workspaceUrl: '/workspace/',
        canvasUrl: '/canvas/',
      }),
    }
  )
  expect(groups.map((group) => group.id)).toEqual(['shell', 'personal'])
  expect(groups[0]?.items.map((item) => item.title)).toEqual([
    'Platform home',
    'Model Square',
  ])
  expect(groups[0]?.items[1]).toMatchObject({
    sidebarKey: 'models',
    url: '/pricing',
  })
  expect(groups[1]?.items.map((item) => item.title)).toEqual([
    'Developer documentation',
  ])
})
