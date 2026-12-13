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

it('does not offer the authenticated workspace card to visitors', () => {
  expect(
    buildConsoleNavigation(language.t, 0)
      .flatMap((group) => group.items)
      .some((item) => item.url === '/playground')
  ).toBe(false)
})

it.each([1, 10, 100])(
  'labels the actual creative workspace separately from chat for role %i',
  (role) => {
    const items = buildConsoleNavigation(language.t, role).flatMap(
      (group) => group.items
    )
    const workspace = items.filter((item) => item.url === '/playground')

    expect(workspace.map((item) => item.title)).toEqual(['Canvas / Playground'])
    expect(items.find((item) => item.type === 'chat-presets')?.title).toBe(
      'Chat'
    )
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
  'puts the site reports together before Model Square for role %i',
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
      'models',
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
