import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { DesktopAppImport } from '../desktop-app-import'

const settings = {
  apiBaseUrl: 'https://relay.example/gateway',
  keyId: 43,
  keyName: 'My desktop',
  displayKey: 'sk-…',
  supportedModels: new Map([
    ['anthropic', 'claude-fixture'],
    ['openai-response', 'codex-fixture'],
  ]),
  client: 'claude',
  onClientChange: vi.fn(),
} as const

beforeEach(() => {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'reader', role: 1 })
  vi.spyOn(window, 'open').mockReturnValue(null)
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { key: 'test-only-value' } },
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
})

it.each(['CC Switch', 'Magpie'] as const)(
  'hands off only to local %s after explicit consent, never through a web page',
  async (app) => {
    const user = userEvent.setup()
    render(<DesktopAppImport {...settings} app={app} />)
    const trigger = screen.getByRole('button', { name: `Import into ${app}` })
    await user.click(trigger)
    const confirmation = within(screen.getByRole('alertdialog'))
    expect(confirmation.getByText(/full API key/)).toBeVisible()
    expect(confirmation.getByText(/My desktop/)).toBeVisible()
    expect(confirmation.getByText(settings.apiBaseUrl)).toBeVisible()
    await user.click(confirmation.getByRole('button', { name: 'Cancel' }))
    expect(api.post).not.toHaveBeenCalled()
    expect(window.open).not.toHaveBeenCalled()

    await user.click(trigger)
    await user.click(screen.getByRole('button', { name: `Open ${app}` }))
    expect(api.post).toHaveBeenCalledExactlyOnceWith('/api/token/43/key')
    expect(window.open).toHaveBeenCalledTimes(1)
    const [link, target, features] = vi.mocked(window.open).mock.calls[0]
    const handoff = new URL(String(link))
    expect(target).toBe('_self')
    expect(features).toBe('noopener,noreferrer')
    if (app === 'CC Switch') {
      expect(handoff.protocol).toBe('ccswitch:')
      expect(handoff.searchParams.get('model')).toBe('claude-fixture')
      expect(handoff.searchParams.get('endpoint')).toBe(settings.apiBaseUrl)
      expect(handoff.searchParams.get('apiKey')).toBe('sk-test-only-value')
      expect(handoff.searchParams.has('enabled')).toBe(false)
    } else {
      expect(handoff.protocol).toBe('magpie:')
      expect(handoff.searchParams.get('responses')).toBe(
        `${settings.apiBaseUrl}/v1`
      )
      expect(handoff.searchParams.get('key')).toBe('sk-test-only-value')
    }
    expect(document.body.innerHTML).not.toContain('test-only-value')
    expect(await screen.findByText(/Confirm the import/)).toBeVisible()
  }
)

it.each([
  {
    endpoints: ['openai', 'openai-response', 'anthropic'],
    preferred: 'responses',
    excluded: 'chat',
  },
  { endpoints: ['openai'], preferred: 'chat', excluded: 'responses' },
])(
  'sends only the preferred OpenAI protocol for Magpie with $endpoints',
  async ({ endpoints, preferred, excluded }) => {
    const user = userEvent.setup()
    const supportedModels = new Map(endpoints.map((id) => [id, 'fixture']))
    render(
      <DesktopAppImport
        {...settings}
        app='Magpie'
        supportedModels={supportedModels}
      />
    )
    await user.click(screen.getByRole('button', { name: 'Import into Magpie' }))
    const confirmation = within(screen.getByRole('alertdialog'))
    expect(confirmation.getByText(`${settings.apiBaseUrl}/v1`)).toBeVisible()
    await user.click(confirmation.getByRole('button', { name: 'Open Magpie' }))
    const params = new URL(String(vi.mocked(window.open).mock.calls[0][0]))
      .searchParams
    expect(params.get(preferred)).toBe(`${settings.apiBaseUrl}/v1`)
    expect(params.has(excluded)).toBe(false)
    expect(params.has('anthropic')).toBe(endpoints.includes('anthropic'))
    expect(params.has('gemini')).toBe(false)
  }
)

it('disables import for missing keys, unsupported models and unsafe destinations', () => {
  const view = render(
    <DesktopAppImport {...settings} app='CC Switch' keyId={undefined} />
  )
  const trigger = screen.getByRole('button', { name: 'Import into CC Switch' })
  expect(trigger).toBeDisabled()
  view.rerender(
    <DesktopAppImport
      {...settings}
      app='CC Switch'
      supportedModels={new Map()}
    />
  )
  expect(trigger).toBeDisabled()
  for (const apiBaseUrl of [
    'http://relay.example',
    'https://relay.example/?origin=other',
    'https://relay.example/,https://another.example',
    'https://untrusted@relay.example',
  ]) {
    view.rerender(
      <DesktopAppImport {...settings} app='CC Switch' apiBaseUrl={apiBaseUrl} />
    )
    expect(trigger).toBeDisabled()
  }
  expect(api.post).not.toHaveBeenCalled()
  expect(window.open).not.toHaveBeenCalled()
})

it('does not launch if the key is unavailable or the user changes while waiting', async () => {
  const user = userEvent.setup()
  render(<DesktopAppImport {...settings} app='Magpie' />)
  await user.click(screen.getByRole('button', { name: 'Import into Magpie' }))
  vi.mocked(api.post).mockResolvedValueOnce({ data: { success: false } })
  const confirm = screen.getByRole('button', { name: 'Open Magpie' })
  await user.click(confirm)
  expect(window.open).not.toHaveBeenCalled()
  expect(confirm).toBeEnabled()

  let finish!: () => void
  vi.mocked(api.post).mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      finish = resolve
    })
    return { data: { success: true, data: { key: 'test-only-value' } } }
  })
  await user.click(confirm)
  expect(confirm).toBeDisabled()
  await act(async () => {
    useAuthStore.getState().auth.setUser({ id: 2, username: 'other', role: 1 })
    finish()
  })
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(window.open).not.toHaveBeenCalled()
})

it('keeps the manual route available when the OS rejects the app link', async () => {
  const user = userEvent.setup()
  vi.mocked(window.open).mockImplementationOnce((link) => {
    throw new Error(String(link))
  })
  render(<DesktopAppImport {...settings} app='Magpie' />)
  await user.click(screen.getByRole('button', { name: 'Import into Magpie' }))
  await user.click(screen.getByRole('button', { name: 'Open Magpie' }))
  expect(await screen.findByText(/Could not open Magpie/)).toBeVisible()
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(document.body.innerHTML).not.toContain('test-only-value')
})
