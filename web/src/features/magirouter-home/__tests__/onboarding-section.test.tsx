import { readFileSync } from 'node:fs'

import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { afterEach, expect, test, vi } from 'vitest'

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
  expect(grid).toHaveClass('flat-grid', 'grid-cols-1', 'lg:grid-cols-3')
  const steps = [
    ['Create an account and top up', 'Online top-up'],
    ['Choose models & create key', 'Create API Key'],
    ['Connect your AI apps', 'View setup guide'],
  ]
  for (const [index, card] of cards.entries()) {
    const [title, action] = steps[index]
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
  expect(screen.getByRole('img', { name: 'DeepSeek Harness' })).toBeVisible()
})

test('lets visitors copy the localized AI instructions by keyboard before the manual guide', async () => {
  const user = userEvent.setup()
  await renderOnboarding(false)
  const step = within(screen.getAllByRole('article')[2])
  const copy = step.getByRole('button', { name: '复制接入指令' })
  expect(copy).toAppearBefore(step.getByRole('link', { name: '查看接入指南' }))
  copy.focus()
  await user.keyboard('{Enter}')
  const prompt = await navigator.clipboard.readText()
  expect(prompt).toContain('保留')
  expect(prompt).toContain('优先选择 OpenAI Responses')
  expect(prompt).toContain('Chat Completions')
  expect(prompt).toContain('密钥')
  const urls = prompt.match(/https?:\/\/[\w./?&=-]+/g) ?? []
  expect(urls).toEqual(['https://magirouter.com/connect.txt'])
  const guide = readFileSync('public/connect.txt', 'utf8')
  expect(guide).toMatch(/^# MagiRouter API setup/)
  for (const app of [
    'Codex',
    'Claude Code',
    'CC Switch',
    'Magpie',
    'WorkBuddy 国内版',
    'Qoder CN',
    'DeepSeek Harness',
  ]) {
    expect(guide).toContain(`### ${app}`)
  }
  expect(guide).toContain('prefer OpenAI Responses over Chat Completions')
  const workbuddy = guide.split('### WorkBuddy 国内版')[1].split('### ')[0]
  expect(workbuddy).toContain('BASE/v1/chat/completions')
  expect(workbuddy).toContain('doc=client-workbuddy')
  const qoder = guide.split('### Qoder CN')[1].split('### ')[0]
  expect(qoder).toContain('本地直连')
  expect(qoder).toContain('校验并添加模型')
  expect(qoder).toContain('doc=client-qoder')
  const harness = guide.split('### DeepSeek Harness')[1].split('### ')[0]
  expect(harness).toContain('desktop app only')
  expect(harness).toContain('自定义模型 API')
  expect(harness).toContain('OpenAI Responses → BASE/v1')
  expect(harness).toContain('Anthropic Messages → BASE;')
  expect(harness).toContain('Gemini API → BASE/v1beta')
  expect(harness).toContain('separate approval before selection')
  expect(harness).toContain('doc=client-deepseek-harness')
  expect(harness).not.toMatch(/\bCLI\b|\bdsh\b|sk-/i)
  expect(guide).toContain('CONFIGURED BUT UNVERIFIED')
  expect(guide).toContain('TEST FAILED')
})

test('offers selectable instructions on clipboard denial and clears them after a successful retry', async () => {
  const user = userEvent.setup()
  await renderOnboarding(true, 'en')
  const write = vi.spyOn(navigator.clipboard, 'writeText')
  const original = Object.getOwnPropertyDescriptor(document, 'execCommand')
  Object.defineProperty(document, 'execCommand', {
    configurable: true,
    value: () => false,
  })
  try {
    write.mockRejectedValueOnce(new Error('Permission denied'))
    const copy = screen.getByRole('button', { name: 'Copy setup instructions' })
    await user.click(copy)
    const fallback = await screen.findByRole('textbox', {
      name: 'Select and copy the instructions manually',
    })
    expect(fallback).toHaveAttribute('readonly')
    expect(fallback).toHaveValue(write.mock.calls[0][0])
    expect(copy).toHaveAccessibleName('Copy setup instructions')
    await user.click(copy)
    expect(await navigator.clipboard.readText()).toEqual(write.mock.calls[0][0])
    expect(fallback).not.toBeInTheDocument()
    expect(copy).toHaveAccessibleName('Copied')
  } finally {
    write.mockRestore()
    if (original) Object.defineProperty(document, 'execCommand', original)
    else Reflect.deleteProperty(document, 'execCommand')
  }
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
