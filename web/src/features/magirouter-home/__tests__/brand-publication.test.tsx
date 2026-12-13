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
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import type { PropsWithChildren } from 'react'
import { afterEach, assert, expect, test, vi } from 'vitest'

import { MagiRouterWordmark } from '@/components/layout/components/magirouter-wordmark'
import { useUpdateOption } from '@/features/system-settings/hooks/use-update-option'
import zh from '@/i18n/locales/zh.json'
import { api } from '@/lib/api'
import { statusQueryOptions } from '@/lib/status-query'

import { BrandFooter } from '../components/brand-footer'

const clients: QueryClient[] = []

afterEach(async () => {
  cleanup()
  await i18next.changeLanguage('en')
  i18next.removeResourceBundle('zhCN', 'translation')
  clients.splice(0).forEach((client) => client.clear())
  localStorage.clear()
  vi.restoreAllMocks()
})

async function openSite(initial: Record<string, unknown>) {
  const published = { ...initial }
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    expect(url).toBe('/api/status')
    return { data: { success: true, data: { ...published } } }
  })
  vi.spyOn(api, 'put').mockImplementation(async (url, payload) => {
    expect(url).toBe('/api/option/')
    const { key, value } = payload as { key: string; value: string }
    const publicFields: Record<string, string> = {
      SystemName: 'system_name',
      Logo: 'logo',
      Footer: 'footer_html',
    }
    published[publicFields[key]] = value
    return { data: { success: true } }
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  await client.fetchQuery(statusQueryOptions)
  const root = createRootRoute()
  const home = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => (
      <>
        <header>
          <MagiRouterWordmark />
        </header>
        <BrandFooter />
      </>
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([home]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const { container } = render(<RouterProvider router={router} />, { wrapper })
  const footer = within(await screen.findByRole('contentinfo'))
  const update = renderHook(useUpdateOption, { wrapper })
  return {
    container,
    footer,
    save: (key: string, value: string) =>
      act(async () => {
        await update.result.current.mutateAsync({ key, value })
      }),
  }
}

test.each([
  ['home', ''],
  ['create-hub', ''],
  ['about', ''],
  ['models', 'models-footer-slot'],
  ['console', 'pg-document-page'],
])('uses the correct footer width and gutters on %s', async (page, slot) => {
  const { container } = await openSite({})
  container.className = slot
  const previousPage = document.body.dataset.currentPage
  document.body.dataset.currentPage = page
  const styles = document.createElement('style')
  styles.textContent = [
    readFileSync('src/styles/elevenlabs-spec.css', 'utf8'),
    readFileSync('src/features/playground/studio-document.css', 'utf8'),
  ].join('\n')
  document.head.append(styles)
  try {
    const footer = screen.getByRole('contentinfo')
    const inner = footer.querySelector('.el-container')
    const columns = footer.querySelector('.footer-cols')
    assert(inner && columns)
    const layout = getComputedStyle(inner)
    expect(layout.maxWidth).toBe(slot ? 'none' : 'var(--container-max)')
    expect(layout.paddingInline).toBe(
      slot ? 'var(--console-page-inline-padding)' : 'var(--outer-gutter)'
    )
    expect(layout.marginInline).toBe('auto')
    expect(getComputedStyle(columns).gap).toBe(
      page === 'models' ? '28px' : '32px'
    )
  } finally {
    styles.remove()
    if (previousPage === undefined) delete document.body.dataset.currentPage
    else document.body.dataset.currentPage = previousPage
  }
})

test('saved site identity and footer reach both published wordmarks without reloading or removing project credit', async () => {
  const { footer, save } = await openSite({
    system_name: 'Original site',
    logo: 'https://assets.example/first.svg',
    footer_html: '<p>Previous footer</p>',
  })
  const header = within(screen.getByRole('banner'))
  expect(footer.getByText('Previous footer')).toBeVisible()
  await save('SystemName', 'Operator Portal')
  expect(await header.findByText('Operator Portal')).toBeVisible()
  expect(footer.getByRole('link', { name: 'Operator Portal' })).toHaveAttribute(
    'href',
    '/'
  )
  await save('Logo', 'https://assets.example/new.svg')
  await waitFor(() =>
    expect(
      header.getByRole('img', { name: 'Operator Portal' })
    ).toHaveAttribute('src', 'https://assets.example/new.svg')
  )
  expect(footer.getByRole('img', { name: 'Operator Portal' })).toHaveAttribute(
    'src',
    'https://assets.example/new.svg'
  )
  await save('Footer', '<b>Published footer</b>')
  await waitFor(() =>
    expect(footer.getByText('Published footer')).toBeVisible()
  )
  expect(footer.queryByText('Previous footer')).toBeNull()
  expect(
    screen
      .getByRole('contentinfo')
      .querySelector('a[href="https://github.com/QuantumNous/new-api"]')
  ).toBeVisible()
})

test('disabled public navigation modules have no duplicate footer shortcuts; the default design wordmark and project credit stay visible', async () => {
  const { footer } = await openSite({
    HeaderNavModules: JSON.stringify({
      home: false,
      console: false,
      docs: false,
      pricing: false,
      creation: false,
      rankings: false,
      about: false,
    }),
  })
  const panel = screen.getByRole('contentinfo')
  expect(
    footer.queryByRole('button', { name: /^(Console|控制台)$/ })
  ).toBeNull()
  expect(footer.queryByRole('link', { name: /^(Console|控制台)$/ })).toBeNull()
  expect(
    panel.querySelector('a[href="/#home-billing"],a[href="/#home-integration"]')
  ).toBeNull()
  expect(
    footer.queryByRole('link', { name: 'Developer documentation' })
  ).toBeNull()
  expect(footer.getByRole('img', { name: 'MagiRouter' })).toHaveAttribute(
    'viewBox',
    '0 0 2762 512'
  )
  expect(
    panel.querySelector('a[href="https://github.com/QuantumNous/new-api"]')
  ).toBeVisible()
})

test('enabled footer shortcuts and the configured external documentation stay available', async () => {
  const { footer } = await openSite({
    HeaderNavModules: '{}',
    docs_link: 'https://docs.example/guides#setup',
  })
  const panel = screen.getByRole('contentinfo')
  expect(
    footer.getByRole('link', { name: 'Developer documentation' })
  ).toHaveAttribute('href', 'https://docs.example/guides#setup')
  expect(panel.querySelector('a[href="/#home-billing"]')).toBeVisible()
  expect(panel.querySelector('a[href="/#home-integration"]')).toBeVisible()
})

test('the shared footer lists the four supported protocols without ranking them', async () => {
  const { footer } = await openSite({})
  expect(
    footer.getByText(
      'One gateway for OpenAI Responses, Chat Completions, Anthropic Messages and Gemini.'
    )
  ).toBeVisible()
  expect(
    footer.getByRole('link', { name: /support@magirouter\.com/ })
  ).toHaveAttribute('href', 'mailto:support@magirouter.com')
})

test('choosing a footer language closes the menu and updates the label and checked option', async () => {
  const user = userEvent.setup()
  i18next.addResourceBundle('zhCN', 'translation', zh.translation)
  const { footer } = await openSite({ footer_html: '<p>Custom footer</p>' })
  const trigger = footer.getByRole('button', { name: /Change language/ })
  expect(trigger).toHaveTextContent('English')
  expect(footer.getByRole('link', { name: 'Terms of Service' })).toBeVisible()
  await user.click(trigger)
  expect(trigger).toHaveAttribute('aria-expanded', 'true')
  expect(
    await screen.findByRole('menuitemradio', { name: 'English', checked: true })
  ).toBeVisible()
  await user.click(
    screen.getByRole('menuitemradio', { name: '简体中文', checked: false })
  )
  await waitFor(() => expect(trigger).toHaveTextContent('简体中文'))
  expect(footer.getByRole('link', { name: '服务条款' })).toBeVisible()
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await user.click(trigger)
  expect(
    await screen.findByRole('menuitemradio', {
      name: '简体中文',
      checked: true,
    })
  ).toBeVisible()
})

test('Escape dismisses the footer language menu without changing language and returns keyboard focus', async () => {
  const user = userEvent.setup()
  const { footer } = await openSite({})
  const trigger = footer.getByRole('button', { name: /Change language/ })
  trigger.focus()
  await user.keyboard('{ArrowDown}')
  const first = await screen.findByRole('menuitemradio', { name: '简体中文' })
  await waitFor(() => expect(first).toHaveFocus())
  await user.keyboard('{Escape}')
  await waitFor(() => expect(trigger).toHaveFocus())
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  expect(trigger).toHaveTextContent('English')
})
