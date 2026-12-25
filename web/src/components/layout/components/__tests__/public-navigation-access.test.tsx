/// <reference types="vitest/jsdom" />

import { readFileSync } from 'node:fs'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { expect, test, vi } from 'vitest'

import zh from '@/i18n/locales/zh.json'
import { useAuthStore } from '@/stores/auth-store'

import { PublicHeader } from '../public-header'

const config = vi.hoisted(() => ({
  modules: {} as Record<string, unknown>,
  docs: '',
  version: '',
}))
vi.mock('@/hooks/use-status', () => ({
  useStatus: () => ({
    status: {
      HeaderNavModules: config.modules,
      docs_link: config.docs,
      version: config.version,
    },
    loading: false,
  }),
}))
vi.mock('@/context/theme-provider', () => ({
  useTheme: () => ({ resolvedTheme: 'light', setTheme: vi.fn() }),
}))

async function renderHeader(
  modules: Record<string, unknown>,
  docs = '',
  path = '/'
) {
  config.modules = modules
  config.docs = docs
  const root = createRootRoute({
    component: () => (
      <PublicHeader showBanner={false} showNotifications={false} />
    ),
  })
  const pages = [
    '/',
    '/create',
    '/create/canvas',
    '/playground',
    '/sign-in',
  ].map((destination) =>
    createRoute({ getParentRoute: () => root, path: destination })
  )
  const router = createRouter({
    routeTree: root.addChildren(pages),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await screen.findByRole('button', { name: i18next.t('Open menu') })
  return router
}

test('public navigation uses the same compact search and theme controls as console navigation', async () => {
  await renderHeader({ pricing: true })
  const header = screen.getByRole('banner')
  const layout = header.parentElement
  if (!layout) throw new Error('Expected a header container')
  render(<style>{readFileSync('src/styles/magirouter.css', 'utf8')}</style>)
  for (const shell of ['console-shell', 'magi-public']) {
    layout.className = shell
    expect(
      within(header).getByRole('button', { name: 'Search models...' })
    ).toHaveStyle({ height: '32px' })
    expect(
      within(header).getByRole('button', { name: 'Toggle theme' })
    ).toHaveStyle({ width: '32px', height: '32px' })
  }
})

test('disabled header modules stay hidden on desktop and in the mobile menu, including when every module is off', async () => {
  const user = userEvent.setup()
  await renderHeader({
    home: false,
    console: false,
    pricing: false,
    docs: false,
    rankings: false,
    about: false,
  })
  expect(
    screen.queryByRole('link', { name: /^(Docs|文档|Model Square|模型广场)$/ })
  ).toBeNull()
  await user.click(
    screen.getByRole('button', { name: /Open menu|打开导航菜单/ })
  )
  const menu = await screen.findByRole('dialog', { name: /Navigation|导航/ })
  expect(
    within(menu).queryByRole('link', {
      name: /^(Docs|文档|Model Square|模型广场|Console|控制台)$/,
    })
  ).toBeNull()
})

test('both navigation surfaces preserve an external documentation link and the sign-in destination for protected pricing', async () => {
  const user = userEvent.setup()
  await renderHeader(
    { pricing: { enabled: true, requireAuth: true }, docs: true },
    'https://docs.example.test/start'
  )
  const assertLinks = (surface: typeof screen | ReturnType<typeof within>) => {
    const docs = surface.getByRole('link', {
      name: /^(Docs|Documentation|文档)$/,
    })
    expect(docs).toHaveAttribute('href', 'https://docs.example.test/start')
    expect(docs).toHaveAttribute('target', '_blank')
    const url = new URL(
      surface
        .getByRole('link', { name: /^(Model Square|模型广场)$/ })
        .getAttribute('href') ?? '',
      'https://app.example.test'
    )
    expect(url.pathname).toBe('/sign-in')
    expect(url.searchParams.get('redirect')).toBe('/pricing')
  }
  assertLinks(screen)
  await user.click(
    screen.getByRole('button', { name: /Open menu|打开导航菜单/ })
  )
  assertLinks(
    within(await screen.findByRole('dialog', { name: /Navigation|导航/ }))
  )
})

test('publishing a studio destination enables only that item and rejects unsafe destinations', async () => {
  const user = userEvent.setup()
  await renderHeader({
    canvasUrl: 'https://canvas.example.test/editor',
    workspaceUrl: 'javascript:void(0)',
  })
  await user.click(screen.getByRole('button', { name: 'AI Studio' }))
  const menu = within(screen.getByRole('group', { name: 'AI Studio menu' }))
  expect(menu.getByRole('link', { name: /Canvas/ })).toHaveAttribute(
    'href',
    'https://canvas.example.test/editor'
  )
  expect(
    menu.getByRole('button', { name: /Workspace.*Under construction/ })
  ).toBeDisabled()
})

test('when both tools are available, AI Studio orders Workspace, Canvas, AI Creation Center, and All creative models', async () => {
  const user = userEvent.setup()
  await renderHeader({ canvasUrl: '/canvas/', workspaceUrl: '/workspace/' })
  await user.click(screen.getByRole('button', { name: 'AI Studio' }))
  const menu = within(screen.getByRole('group', { name: 'AI Studio menu' }))
  const links = menu.getAllByRole('link')
  expect(links).toHaveLength(4)
  expect(links[0]).toHaveAccessibleName(/^Workspace/)
  expect(links[1]).toHaveAccessibleName(/^Canvas/)
  expect(links[2]).toHaveAccessibleName(/^AI Creation Center/)
  expect(links[3]).toHaveAccessibleName(/^All creative models/)
})

test('Chinese AI Studio descriptions distinguish the four creation paths in 8–15 characters', async ({
  onTestFinished,
}) => {
  const language = i18next.language
  i18next.addResourceBundle('zhCN', 'translation', zh.translation)
  onTestFinished(async () => {
    await i18next.changeLanguage(language)
    i18next.removeResourceBundle('zhCN', 'translation')
  })
  await i18next.changeLanguage('zhCN')
  const user = userEvent.setup()
  await renderHeader({ canvasUrl: '/canvas/', workspaceUrl: '/workspace/' })
  await user.click(screen.getByRole('button', { name: 'AI 创作' }))
  const menu = within(screen.getByRole('group', { name: 'AI 创作菜单' }))
  const links = menu.getAllByRole('link')
  expect(links[0]).toHaveAccessibleName(/^工作台/)
  expect(links[1]).toHaveAccessibleName(/^画布/)
  expect(links[2]).toHaveAccessibleName(/^AI 创作中心/)
  expect(links[3]).toHaveAccessibleName(/^全部创作模型/)
  const descriptions = [
    /对话.*电商.*短漫剧/,
    /素材.*模型.*流程/,
    /场景.*预设/,
    /模型.*从零/,
  ]
  descriptions.forEach((pattern, index) => {
    const text = within(links[index]).getByText(pattern).textContent
    expect(text).toMatch(/^.{8,15}$/u)
  })
})

test('desktop AI Studio menu opens on mouse hover without clicking and closes on unhover', async () => {
  const user = userEvent.setup()
  await renderHeader({ canvasUrl: '/canvas/', workspaceUrl: '/workspace/' })
  const trigger = screen.getByRole('button', { name: 'AI Studio' })
  await user.hover(trigger)
  expect(trigger).toHaveAttribute('aria-expanded', 'true')
  const menu = within(screen.getByRole('group', { name: 'AI Studio menu' }))
  const workspaceLink = menu.getByRole('link', { name: /^Workspace/ })
  await user.hover(workspaceLink)
  expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await user.unhover(workspaceLink)
  await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'))
})

test('hovering then immediately clicking AI Studio keeps it open and a second click closes it', async () => {
  const user = userEvent.setup()
  await renderHeader({ canvasUrl: '/canvas/', workspaceUrl: '/workspace/' })
  const trigger = screen.getByRole('button', { name: 'AI Studio' })
  await user.hover(trigger)
  expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await user.click(trigger)
  expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await user.click(trigger)
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
})

test('mobile drawer AI Studio trigger does not open on hover and still toggles on click', async () => {
  const user = userEvent.setup()
  await renderHeader({ canvasUrl: '/canvas/', workspaceUrl: '/workspace/' })
  await user.click(screen.getByRole('button', { name: /Open menu/ }))
  const drawer = within(
    await screen.findByRole('dialog', { name: /Navigation/ })
  )
  const trigger = drawer.getByRole('button', { name: 'AI Studio' })
  await user.hover(trigger)
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await user.click(trigger)
  expect(trigger).toHaveAttribute('aria-expanded', 'true')
})

function loadNavigationStyles() {
  const stylesheet = document.createElement('style')
  stylesheet.textContent = readFileSync(
    'src/styles/elevenlabs-spec.css',
    'utf8'
  )
  document.head.appendChild(stylesheet)
  return () => stylesheet.remove()
}

test('opening AI Studio uses the solid theme surface over page content', async ({
  onTestFinished,
}) => {
  onTestFinished(loadNavigationStyles())
  const user = userEvent.setup()
  await renderHeader({ canvasUrl: '/canvas/', workspaceUrl: '/workspace/' })
  await user.click(screen.getByRole('button', { name: 'AI Studio' }))
  const panel = screen.getByRole('group', { name: 'AI Studio menu' })
  expect(getComputedStyle(panel).background).toBe('var(--popover)')
})

test('AI Studio centers icons beside single-line descriptions for available and disabled items', async ({
  onTestFinished,
}) => {
  onTestFinished(loadNavigationStyles())

  const user = userEvent.setup()
  await renderHeader({})
  await user.click(screen.getByRole('button', { name: 'AI Studio' }))
  const menu = within(screen.getByRole('group', { name: 'AI Studio menu' }))
  const items = [...menu.getAllByRole('link'), ...menu.getAllByRole('button')]
  for (const item of items) {
    expect(item).toHaveStyle({ display: 'flex', 'align-items': 'center' })
    expect(item.querySelector('.dropdown-desc')).toHaveStyle({
      'white-space': 'nowrap',
    })
  }
})

test('a same-origin standalone canvas subpath opens directly without routing through new-api SPA auth', async () => {
  const user = userEvent.setup()
  await renderHeader({
    canvasUrl: '/canvas/',
  })
  await user.click(screen.getByRole('button', { name: 'AI Studio' }))
  const menu = within(screen.getByRole('group', { name: 'AI Studio menu' }))
  const canvasLink = menu.getByRole('link', { name: /Canvas/ })
  expect(canvasLink).toHaveAttribute('href', '/canvas/')
  expect(canvasLink).toHaveAttribute('target', '_blank')
})

test.each([
  ['http://127.0.0.1:18081/', 'v1-local-20261213-190429', true],
  ['http://127.0.0.1:33232/', 'v1-local-20261213-190429', true],
  ['http://127.0.0.1:18081/', 'v1', false],
  ['https://app.example.test/', 'v1-local-20261213-190429', false],
] as const)(
  'AI Studio at %s with version %s uses local preview apps only for a loopback snapshot',
  async (url, version, preview) => {
    const originalUrl = window.location.href
    jsdom.reconfigure({ url })
    config.version = version
    try {
      const user = userEvent.setup()
      await renderHeader({ canvasUrl: '/canvas/', workspaceUrl: '' })
      await user.click(screen.getByRole('button', { name: 'AI Studio' }))
      const menu = within(screen.getByRole('group', { name: 'AI Studio menu' }))
      const canvas = menu.getByRole('link', { name: /Canvas/ })
      if (!preview) {
        expect(canvas).toHaveAttribute('href', '/canvas/')
        expect(menu.getByRole('button', { name: /Workspace/ })).toBeDisabled()
        return
      }
      expect(canvas).toHaveAttribute('href', 'http://127.0.0.1:5173/')
      expect(canvas).toHaveAttribute('target', '_blank')
      const workspace = menu.getByRole('link', { name: /Workspace/ })
      expect(workspace).toHaveAttribute('href', 'http://127.0.0.1:5174/')
      expect(workspace).toHaveAttribute('target', '_blank')
    } finally {
      jsdom.reconfigure({ url: originalUrl })
      config.version = ''
    }
  }
)

test('neither the header nor its mobile drawer offers a second language switcher', async () => {
  const user = userEvent.setup()
  await renderHeader({ docs: true })
  expect(screen.queryByRole('button', { name: /Change language/ })).toBeNull()
  await user.click(screen.getByRole('button', { name: /Open menu/ }))
  const drawer = await screen.findByRole('dialog', { name: /Navigation/ })
  expect(
    within(drawer).queryByRole('button', { name: /Change language/ })
  ).toBeNull()
})

test('a touch opens the navigation; Tab remains inside and Escape restores focus to the trigger', async () => {
  const user = userEvent.setup()
  await renderHeader({ docs: true })
  const trigger = screen.getByRole('button', { name: /Open menu|打开导航菜单/ })
  await user.pointer([
    { keys: '[TouchA>]', target: trigger },
    { keys: '[/TouchA]' },
  ])
  const menu = await screen.findByRole('dialog', { name: /Navigation|导航/ })
  await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true))
  for (let step = 0; step < 12; step++) {
    await user.tab()
    expect(menu.contains(document.activeElement)).toBe(true)
  }
  await user.keyboard('{Escape}')
  await waitFor(() =>
    expect(screen.queryByRole('dialog', { name: /Navigation|导航/ })).toBeNull()
  )
  expect(trigger).toHaveFocus()
})

test('the AI Studio label and arrow toggle one button without navigating; protected destinations live inside', async () => {
  const user = userEvent.setup()
  const router = await renderHeader({
    pricing: { enabled: true, requireAuth: true },
  })
  const navigation = within(
    screen.getByRole('navigation', { name: 'Navigation links' })
  )
  expect(navigation.queryByRole('link', { name: 'AI Studio' })).toBeNull()
  expect(
    navigation.getAllByRole('link').map((link) => link.textContent)
  ).toEqual(['Home', 'Console', 'Model Square', 'Docs', 'Timeline'])
  const disclosure = navigation.getByRole('button', { name: 'AI Studio' })
  expect(disclosure.querySelector('a,button')).toBeNull()
  await user.click(within(disclosure).getByText('AI Studio'))
  expect(disclosure).toHaveAttribute('aria-expanded', 'true')
  const arrow = disclosure.querySelector('svg')
  if (!arrow) throw new Error('Missing disclosure arrow')
  await user.click(arrow)
  expect(disclosure).toHaveAttribute('aria-expanded', 'false')
  expect(router.state.location.href).toBe('/')
  await user.keyboard('{Enter}')
  const menu = within(navigation.getByRole('group', { name: 'AI Studio menu' }))
  const links = menu.getAllByRole('link')
  const center = links[0]
  expect(center).toHaveAccessibleName(/AI Creation Center/)
  const target = new URL(center.getAttribute('href') ?? '', 'http://localhost')
  expect(target.pathname).toBe('/sign-in')
  expect(target.searchParams.get('redirect')).toBe('/create')
  await user.tab()
  expect(center).toHaveFocus()
  expect(
    menu.getByRole('button', { name: /Canvas.*Under construction/ })
  ).toBeDisabled()
  expect(menu.getByRole('button', { name: /Workspace/ })).toBeDisabled()
  expect(
    new URL(
      menu
        .getByRole('link', { name: /All creative models/ })
        .getAttribute('href') ?? '',
      'http://localhost'
    ).searchParams.get('redirect')
  ).toBe('/pricing?task=creative')
  await user.keyboard('{Escape}')
  expect(disclosure).toHaveFocus()
  expect(disclosure).toHaveAttribute('aria-expanded', 'false')
})

test('mobile gives signed-in users the same creation destinations and keeps legacy ranking visibility separate from timeline', async () => {
  const user = userEvent.setup()
  const { auth } = useAuthStore.getState()
  const previous = auth.user
  auth.setUser({
    id: 99,
    username: 'fixture',
    role: 1,
    status: 1,
    group: 'default',
  } as NonNullable<typeof previous>)
  try {
    const router = await renderHeader(
      { rankings: false, about: true, pricing: false },
      '',
      '/playground'
    )
    await user.click(
      screen.getByRole('button', { name: /Open menu|打开导航菜单/ })
    )
    const drawer = within(await screen.findByRole('dialog'))
    const disclosure = drawer.getByRole('button', { name: 'AI Studio' })
    expect(disclosure).toHaveAttribute('aria-current', 'location')
    await user.pointer([
      { keys: '[TouchA>]', target: disclosure },
      { keys: '[/TouchA]' },
    ])
    expect(router.state.location.pathname).toBe('/playground')
    const center = drawer.getByRole('link', { name: /AI Creation Center/ })
    expect(center).toHaveAttribute('href', '/create')
    expect(
      drawer.getByRole('button', { name: /Canvas.*Under construction/ })
    ).toBeDisabled()
    expect(
      drawer.queryByRole('link', { name: /All creative models/ })
    ).not.toBeInTheDocument()
    expect(drawer.getByRole('link', { name: 'Timeline' })).toHaveAttribute(
      'href',
      '/about'
    )
    await user.tab()
    expect(center).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(disclosure).toHaveFocus()
    expect(disclosure).toHaveAttribute('aria-expanded', 'false')
    await user.keyboard(' ')
    await user.click(drawer.getByRole('link', { name: /AI Creation Center/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/create'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  } finally {
    auth.setUser(previous)
  }
})

test('disabling about hides the timeline without renaming the ranking route or reintroducing a duplicate link', async () => {
  await renderHeader({ rankings: true, about: false, console: false })
  const navigation = within(
    screen.getByRole('navigation', { name: 'Navigation links' })
  )
  expect(
    navigation.queryByRole('link', { name: 'Timeline' })
  ).not.toBeInTheDocument()
  expect(
    navigation.queryByRole('button', { name: 'AI Studio' })
  ).not.toBeInTheDocument()
})

test('an explicit creation switch overrides its legacy console fallback without enabling the console', async () => {
  await renderHeader({ console: false, creation: true })
  const navigation = within(
    screen.getByRole('navigation', { name: 'Navigation links' })
  )
  expect(navigation.getByRole('button', { name: 'AI Studio' })).toBeVisible()
  expect(
    navigation.queryByRole('link', { name: 'Console' })
  ).not.toBeInTheDocument()
})

test('desktop AI Studio trigger enables the glow effect while the mobile drawer trigger does not', async ({
  onTestFinished,
}) => {
  const css = readFileSync('src/styles/magirouter.css', 'utf8')
  const stylesheet = document.createElement('style')
  stylesheet.textContent = css
  document.head.appendChild(stylesheet)
  onTestFinished(() => stylesheet.remove())

  const user = userEvent.setup()
  await renderHeader({ canvasUrl: '/canvas/', workspaceUrl: '/workspace/' })

  const navigation = within(
    screen.getByRole('navigation', { name: 'Navigation links' })
  )
  const desktopTrigger = navigation.getByRole('button', { name: 'AI Studio' })
  expect(desktopTrigger).toHaveAttribute('data-creation-glow', 'true')
  expect(desktopTrigger).toHaveClass('creation-nav-glow')
  expect(getComputedStyle(desktopTrigger).boxShadow).not.toBe('')
  expect(css).toContain('@keyframes creation-nav-glow-spin')
  expect(css).toContain('prefers-reduced-motion: reduce')

  await user.click(screen.getByRole('button', { name: /Open menu/ }))
  const drawer = within(
    await screen.findByRole('dialog', { name: /Navigation/ })
  )
  const mobileTrigger = drawer.getByRole('button', { name: 'AI Studio' })
  expect(mobileTrigger).not.toHaveAttribute('data-creation-glow')
  expect(mobileTrigger).not.toHaveClass('creation-nav-glow')
})
