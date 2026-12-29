import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { afterEach, expect, test, vi } from 'vitest'

import en from '@/i18n/locales/en.json'
import zhCN from '@/i18n/locales/zh.json'
import { api } from '@/lib/api'

import { SignUpForm } from '../components/sign-up-form'

const redirectToLogin = vi.hoisted(() => vi.fn())

vi.mock('@/features/auth/hooks/use-auth-redirect', () => ({
  useAuthRedirect: () => ({
    redirectToLogin,
    handleLoginResult: vi.fn(),
  }),
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

async function renderRegistration(
  emailVerification = true
): Promise<HTMLInputElement> {
  const testI18n = createInstance()
  await testI18n.use(initReactI18next).init({
    lng: 'zhCN',
    fallbackLng: 'en',
    resources: {
      en,
      zhCN,
    },
    interpolation: {
      escapeValue: false,
    },
  })

  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        email_verification: emailVerification,
        turnstile_check: false,
      },
    },
  })

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })

  render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={testI18n}>
        <SignUpForm redirectTo='/workspace/#/agent/story' />
      </I18nextProvider>
    </QueryClientProvider>
  )

  await waitFor(() => expect(queryClient.isFetching()).toBe(0))
  return screen.getByLabelText<HTMLInputElement>('邮箱', { selector: 'input' })
}

test('registration always shows the fixed QQ suffix and code field even with a disabled legacy setting', async () => {
  const emailInput = await renderRegistration(false)
  expect(emailInput).toHaveValue('')
  expect(emailInput).toHaveAccessibleDescription('@qq.com')
  expect(emailInput).toHaveAttribute('autocomplete', 'off')
  expect(screen.getByRole('button', { name: '发送验证码' })).toBeDisabled()
  expect(screen.getByRole('button', { name: '注册' })).toBeDisabled()
  const codeInput = screen.getByLabelText('验证码')
  expect(codeInput).toHaveAttribute('inputmode', 'numeric')
  expect(codeInput).toHaveAttribute('autocomplete', 'one-time-code')
})

test.each(['12345678', '12345678@QQ.COM'])(
  'sends to one QQ address for %s',
  async (value) => {
    const emailInput = await renderRegistration()
    fireEvent.change(emailInput, { target: { value } })
    expect(emailInput).toHaveValue('12345678')
    expect(screen.getByText('@qq.com')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '发送验证码' }))
    await waitFor(() =>
      expect(api.get).toHaveBeenCalledWith('/api/verification', {
        params: expect.objectContaining({ email: '12345678@qq.com' }),
      })
    )
  }
)

test('typing a partial or complete QQ domain keeps the same recipient', async () => {
  const user = userEvent.setup()
  const email = await renderRegistration()
  await user.type(email, '12345678@')
  await user.tab()
  expect(email).toHaveValue('12345678')
  expect(screen.getByText('@qq.com')).toBeVisible()
  await user.type(email, '@qq.com')
  expect(email).toHaveValue('12345678')
  await user.click(screen.getByRole('button', { name: '发送验证码' }))
  expect(api.get).toHaveBeenCalledWith('/api/verification', {
    params: expect.objectContaining({ email: '12345678@qq.com' }),
  })
})

test('typing a non-QQ domain cannot address a different QQ mailbox', async () => {
  const user = userEvent.setup()
  const email = await renderRegistration()
  await user.type(email, 'someone@gmail.com')
  await user.tab()
  expect(email).toHaveValue('')
  expect(email).toBeInvalid()
  expect(screen.getByRole('button', { name: '发送验证码' })).toBeDisabled()
})

test('delivery failure allows a retry and a successful send starts the countdown', async () => {
  const user = userEvent.setup()
  const email = await renderRegistration(false)
  await user.type(email, '12345678')
  const send = screen.getByRole('button', { name: '发送验证码' })
  vi.mocked(api.get).mockResolvedValueOnce({
    data: { success: false, message: 'Failed to send verification email' },
  })
  await user.click(send)
  await waitFor(() => expect(send).toBeEnabled())
  await user.click(send)
  expect(await screen.findByRole('button', { name: /重新发送/ })).toBeDisabled()
})

test('rejects an autofilled foreign address without replacing the fixed suffix or reusing its prefix', async () => {
  const emailInput = await renderRegistration()
  fireEvent.change(emailInput, { target: { value: 'user@example.com' } })
  expect(await screen.findByText('仅支持QQ邮箱')).toBeVisible()
  expect(emailInput).toHaveValue('')
  expect(screen.getByText('@qq.com')).toBeVisible()
  expect(emailInput).toBeInvalid()
  const send = screen.getByRole('button', { name: '发送验证码' })
  expect(send).toBeDisabled()
  fireEvent.change(emailInput, { target: { value: 'user' } })
  await waitFor(() => expect(emailInput).toBeValid())
  expect(send).toBeEnabled()
})

test.each([
  { invalidLength: 7, validLength: 8 },
  { invalidLength: 129, validLength: 128 },
])(
  'rejects matching $invalidLength-character passwords and accepts $validLength characters live',
  async ({ invalidLength, validLength }) => {
    const email = await renderRegistration()
    fireEvent.change(screen.getByLabelText('用户名'), {
      target: { value: 'tester' },
    })
    fireEvent.change(email, { target: { value: '12345678' } })
    fireEvent.change(screen.getByLabelText('验证码'), {
      target: { value: '123456' },
    })
    const password = screen.getByLabelText('密码')
    const confirmation = screen.getByLabelText('确认密码')
    const submit = screen.getByRole('button', { name: '注册' })
    const invalid = '😄'.repeat(invalidLength)
    const valid = '😄'.repeat(validLength)
    const lengthHint = '密码长度必须为 8–128 个字符。'
    expect(screen.queryByText(lengthHint)).toBeNull()
    fireEvent.change(password, { target: { value: invalid } })
    expect(await screen.findByText(lengthHint)).toBeVisible()
    expect(password).toBeInvalid()
    fireEvent.change(confirmation, { target: { value: invalid } })
    expect(screen.queryByText('两次输入的密码一致')).toBeNull()
    expect(submit).toBeDisabled()

    fireEvent.change(password, { target: { value: valid } })
    await waitFor(() => expect(password).toBeValid())
    expect(screen.queryByText(lengthHint)).toBeNull()
    expect(screen.getByText('密码不匹配')).toBeVisible()
    expect(submit).toBeDisabled()
    fireEvent.change(confirmation, { target: { value: valid } })
    expect(screen.getByText('两次输入的密码一致')).toBeVisible()
    expect(submit).toBeEnabled()
    fireEvent.change(password, { target: { value: 'another-password' } })
    expect(screen.getByText('密码不匹配')).toBeVisible()
    expect(submit).toBeDisabled()
  }
)

test('registration sends the full address and clears a code when the address changes', async () => {
  const emailInput = await renderRegistration(false)
  const register = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true } })
  fireEvent.change(screen.getByLabelText('用户名'), {
    target: { value: 'tester' },
  })
  for (const label of ['密码', '确认密码']) {
    fireEvent.change(screen.getByLabelText(label), {
      target: { value: 'Example123!' },
    })
  }
  fireEvent.change(emailInput, { target: { value: '12345678' } })
  const code = screen.getByLabelText('验证码')
  fireEvent.change(code, { target: { value: '123456' } })
  fireEvent.change(emailInput, { target: { value: '87654321' } })
  expect(code).toHaveValue('')
  const submit = screen.getByRole('button', { name: '注册' })
  expect(submit).toBeDisabled()
  fireEvent.change(code, { target: { value: '12345' } })
  expect(submit).toBeDisabled()
  fireEvent.change(code, { target: { value: 'abcdef' } })
  expect(submit).toBeDisabled()
  fireEvent.change(code, { target: { value: '654321' } })
  fireEvent.click(submit)
  await waitFor(() =>
    expect(register).toHaveBeenCalledWith(
      '/api/user/register',
      expect.objectContaining({
        email: '87654321@qq.com',
        verification_code: '654321',
      }),
      expect.anything()
    )
  )
  await waitFor(() =>
    expect(redirectToLogin).toHaveBeenCalledWith('/workspace/#/agent/story')
  )
})
