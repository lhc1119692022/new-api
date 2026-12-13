import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, render, screen, within } from '@testing-library/react'
import i18next from 'i18next'
import { afterEach, expect, test } from 'vitest'

import zh from '@/i18n/locales/zh.json'

import { IntegrationSection } from '../components/integration-section'

afterEach(async () => {
  cleanup()
  await i18next.changeLanguage('en')
  i18next.removeResourceBundle('zhCN', 'translation')
})

async function renderOnboarding(isAuthenticated: boolean, language = 'zhCN') {
  i18next.addResourceBundle('zhCN', 'translation', zh.translation)
  await i18next.changeLanguage(language)
  const root = createRootRoute()
  const home = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => <IntegrationSection isAuthenticated={isAuthenticated} />,
  })
  const router = createRouter({
    routeTree: root.addChildren([home]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  return render(<RouterProvider router={router} />)
}

test('keeps each numbered step and its action on an independent card, stacked on small screens', async () => {
  await renderOnboarding(true, 'en')

  const workflow = screen.getByRole('region', {
    name: 'Three steps to get started',
  })
  const cards = within(workflow).getAllByRole('article')
  expect(cards).toHaveLength(3)
  const grid = cards[0].parentElement
  expect(grid).toHaveClass('grid-cols-1', 'gap-4', 'lg:grid-cols-3')
  expect(grid).not.toHaveClass('mr-ruled-grid')
  const steps = [
    ['Create an account and top up', 'Online top-up'],
    ['Choose models & create key', 'Create API Key'],
    ['Connect your AI apps', 'View setup guide'],
  ]
  for (const [index, card] of cards.entries()) {
    const [title, action] = steps[index]
    expect(card).toHaveClass('mr-card-paper')
    const heading = within(card).getByRole('heading', {
      name: `${index + 1} ${title}`,
    })
    expect(heading).toAppearBefore(
      within(card).getByRole('link', { name: action })
    )
  }
})

test.each([
  { signedIn: true, action: 'Go to Dashboard' },
  { signedIn: false, action: 'Register an account' },
])(
  'stacks $action above top-up with large icon links instead of a separate illustration',
  async ({ signedIn, action }) => {
    await renderOnboarding(signedIn, 'en')

    const firstStep = screen.getAllByRole('article')[0]
    const account = within(firstStep).getByRole('link', { name: action })
    const wallet = within(firstStep).getByRole('link', {
      name: 'Online top-up',
    })
    expect(account.parentElement).toHaveClass('flex-col', 'w-full')
    expect(account.parentElement).toContainElement(wallet)
    expect(account).toAppearBefore(wallet)
    expect(firstStep.querySelectorAll('svg')).toHaveLength(2)
    for (const link of [account, wallet]) {
      expect(link).toHaveClass('el-btn-xl')
      expect(link.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    }
  }
)

test('renders three beginner-friendly workflow cards with model and app icons for signed-in users', async () => {
  await renderOnboarding(true)

  expect(
    await screen.findByRole('heading', { name: '三步快速上手' })
  ).toBeVisible()
  expect(screen.getByRole('link', { name: '前往仪表板' })).toHaveAttribute(
    'href',
    '/dashboard'
  )
  expect(screen.getByRole('link', { name: '在线充值' })).toHaveAttribute(
    'href',
    '/wallet'
  )
  expect(screen.getByRole('link', { name: /创建 API 密钥/ })).toHaveAttribute(
    'href',
    '/keys'
  )
  expect(screen.getByRole('link', { name: /查看接入指南/ })).toHaveAttribute(
    'href',
    '/docs'
  )
  expect(screen.getByLabelText('支持的主流模型品牌')).toHaveTextContent(
    'Claude'
  )
  expect(screen.getByLabelText('Magpie')).toBeInTheDocument()
  expect(screen.getByLabelText('CC Switch')).toBeInTheDocument()
  expect(screen.getByLabelText('Codex')).toBeInTheDocument()
  expect(screen.getByLabelText('Claude Code')).toBeInTheDocument()
  expect(screen.getByLabelText('WorkBuddy')).toBeInTheDocument()
  expect(screen.getByLabelText('豆包工作')).toBeInTheDocument()
  expect(screen.getByLabelText('ZCode')).toBeInTheDocument()
  expect(screen.getByLabelText('Qoder')).toBeInTheDocument()
})

test('routes unauthenticated users to sign-up and sign-in redirects', async () => {
  await renderOnboarding(false)

  expect(await screen.findByRole('link', { name: '注册账号' })).toHaveAttribute(
    'href',
    '/sign-up'
  )
  expect(screen.getByRole('link', { name: '在线充值' })).toHaveAttribute(
    'href',
    '/sign-in?redirect=%2Fwallet'
  )
  expect(screen.getByRole('link', { name: /创建 API 密钥/ })).toHaveAttribute(
    'href',
    '/sign-in?redirect=%2Fkeys'
  )
})
