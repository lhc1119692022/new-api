import { readFileSync } from 'node:fs'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { MagiRouterHome } from '../index'

const catalogModel = {
  id: 1,
  model_name: 'catalog-text',
  quota_type: 0,
  model_ratio: 2,
  completion_ratio: 1,
  enable_groups: ['default'],
  supported_endpoint_types: ['openai-response'],
}

const clients: QueryClient[] = []
const injectedStyles: HTMLStyleElement[] = []

function getMatchedStyleRules(
  sheet: CSSStyleSheet,
  element: Element
): CSSStyleRule[] {
  const matched: CSSStyleRule[] = []
  for (const rule of sheet.cssRules) {
    if (!(rule instanceof CSSStyleRule)) continue
    try {
      if (element.matches(rule.selectorText)) {
        matched.push(rule)
      }
    } catch {
      // Skip selectors containing vendor pseudo-elements unsupported by jsdom.
    }
  }
  return matched
}

async function renderHome(models: object[]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)

  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/pricing') {
      return {
        data: {
          success: true,
          data: models,
          vendors: [],
          usable_group: { default: {} },
          group_ratio: { default: 1 },
        },
      }
    }
    return { data: { success: true, data: {} } }
  })

  const styles = document.createElement('style')
  styles.textContent = readFileSync('src/styles/elevenlabs-spec.css', 'utf8')
  document.head.append(styles)
  injectedStyles.push(styles)

  const root = createRootRoute()
  const home = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => <MagiRouterHome isAuthenticated={false} />,
  })
  const router = createRouter({
    routeTree: root.addChildren([home]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()

  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await waitFor(() =>
    expect(client.getQueryState(['pricing'])?.fetchStatus).toBe('idle')
  )
  if (!styles.sheet) {
    throw new Error('Expected injected stylesheet to be parsed')
  }
  return styles.sheet
}

afterEach(() => {
  cleanup()
  injectedStyles.splice(0).forEach((el) => el.remove())
  clients.splice(0).forEach((client) => client.clear())
  vi.restoreAllMocks()
})

test('unifies homepage section and footer backgrounds with the hero page surface while keeping hairline dividers', async () => {
  const sheet = await renderHome([catalogModel])

  const hero = document.querySelector<HTMLElement>('.hero-section')
  const models = document.querySelector<HTMLElement>('#home-models')
  const billing = document.querySelector<HTMLElement>('#home-billing')
  const integration = document.querySelector<HTMLElement>('#home-integration')
  const footer = document.querySelector<HTMLElement>('#site-footer')
  const badge = integration?.querySelector<HTMLElement>('.section-title-badge')

  expect(hero).not.toBeNull()
  expect(models).not.toBeNull()
  expect(billing).not.toBeNull()
  expect(integration).not.toBeNull()
  expect(footer).not.toBeNull()
  expect(badge).not.toBeNull()
  if (!hero || !models || !billing || !integration || !footer || !badge) {
    throw new Error('Expected all homepage sections and footer to render')
  }

  expect(models).not.toHaveClass('el-breakout-cream')
  expect(integration).not.toHaveClass('el-breakout-cream')

  const heroBg = getComputedStyle(hero).backgroundColor
  for (const section of [hero, models, billing, integration]) {
    const bg = getComputedStyle(section).backgroundColor
    expect(bg).toBe(heroBg)
    expect(bg).not.toBe('var(--muted)')
    const sectionRules = getMatchedStyleRules(sheet, section)
    expect(
      sectionRules.map((rule) => rule.style.background).filter(Boolean)
    ).toEqual([])
    expect(
      sectionRules.map((rule) => rule.style.backgroundColor).filter(Boolean)
    ).toEqual([])
  }

  const footerRules = getMatchedStyleRules(sheet, footer)
  expect(getComputedStyle(footer).background).toBe('var(--bg-page)')
  expect(
    footerRules.map((rule) => rule.style.background).filter(Boolean)
  ).toEqual(['var(--bg-page)'])
  const magirouterCss = readFileSync('src/styles/magirouter.css', 'utf8')
  expect(magirouterCss).toMatch(
    /body,\s*\.dark\s*\{[^}]*--bg-page:\s*var\(--background\);/
  )

  const heroRules = getMatchedStyleRules(sheet, hero)
  expect(heroRules.map((rule) => rule.style.borderTop).filter(Boolean)).toEqual(
    []
  )
  for (const band of [models, billing, integration, footer]) {
    const borderTops = getMatchedStyleRules(sheet, band)
      .map((rule) => rule.style.borderTop)
      .filter(Boolean)
    expect(borderTops).toEqual(['var(--hairline) solid var(--divider-color)'])
  }
  const integrationRules = getMatchedStyleRules(sheet, integration)
  expect(
    integrationRules.map((rule) => rule.style.borderBottom).filter(Boolean)
  ).toEqual([])

  expect(getComputedStyle(badge).background).toBe('var(--bg-cream)')
  const badgeBackgrounds = getMatchedStyleRules(sheet, badge)
    .map((rule) => rule.style.background)
    .filter(Boolean)
  expect(badgeBackgrounds).toEqual(['var(--bg-cream)'])
})

test('preserves a top hairline divider on billing when the top models section is omitted', async () => {
  const sheet = await renderHome([])

  const hero = document.querySelector<HTMLElement>('.hero-section')
  const models = document.querySelector<HTMLElement>('#home-models')
  const billing = document.querySelector<HTMLElement>('#home-billing')

  expect(hero).not.toBeNull()
  expect(models).toBeNull()
  expect(billing).not.toBeNull()
  if (!hero || !billing) {
    throw new Error('Expected hero and billing sections to render')
  }

  expect(hero.nextElementSibling).toBe(billing)
  const borderTops = getMatchedStyleRules(sheet, billing)
    .map((rule) => rule.style.borderTop)
    .filter(Boolean)
  expect(borderTops).toEqual(['var(--hairline) solid var(--divider-color)'])
})
