import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { useState } from 'react'
import { afterEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { MediaRelaySettingsSection } from '../media-relay-settings-section'

function Fixture() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <div ref={setContainer} />
      <SettingsPageProvider actionsContainer={container}>
        <MediaRelaySettingsSection />
      </SettingsPageProvider>
    </>
  )
}

const config = {
  enabled: false,
  bucket: 'media',
  default_daily_traffic_mb: 400,
  group_daily_bonus_mb: { vip: 800 },
  storage_limit_mb: 500,
  daily_download_limit_mb: 500,
  download_bonuses_enabled: false,
  storage_price_usd_per_gib_month: 0,
  download_price_usd_per_gib: 0,
}

function renderSettings(settings = config) {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/option/media_relay/users/19') {
      const mib = 1024 * 1024
      return {
        data: {
          success: true,
          data: {
            user: { id: 19, username: 'nova' },
            quota: {
              storage_used_bytes: 32.5 * mib,
              storage_limit_bytes: 500 * mib,
              used_bytes: 170 * mib,
              download_bytes: 80 * mib,
              daily_download_used_bytes: 5 * mib,
              effective_daily_bytes: 500 * mib,
            },
          },
        },
      }
    }
    return {
      data: {
        success: true,
        data: url === '/api/option/media_relay' ? settings : { items: [] },
      },
    }
  })
  vi.spyOn(api, 'put').mockImplementation(async (_url, payload) => ({
    data: { success: true, data: payload },
  }))
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <Fixture />
    </QueryClientProvider>
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

test('does not offer a save action if the server is missing the new limits', async () => {
  renderSettings({ ...config, storage_limit_mb: 0, daily_download_limit_mb: 0 })
  expect(await screen.findByRole('button', { name: 'Retry' })).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Save media relay settings' })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByLabelText('Storage limit per user (MiB)')
  ).not.toBeInTheDocument()
})

test('loads saved limits and rates instead of replacing them with the defaults', async () => {
  renderSettings({
    ...config,
    storage_limit_mb: 1200,
    daily_download_limit_mb: 375,
    storage_price_usd_per_gib_month: 0.036,
  })
  await screen.findByDisplayValue('1200')
  expect(
    screen.getByLabelText('Daily download limit per user (MiB)')
  ).toHaveValue(375)
  expect(screen.getByLabelText('Storage price (USD/GiB-month)')).toHaveValue(
    0.036
  )
})

test('shows separate limits and keeps legacy bonuses inactive until enabled', async () => {
  renderSettings()
  await screen.findByDisplayValue('media')
  expect(screen.queryByText('Unlimited')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Storage limit per user (MiB)')).toHaveValue(500)
  expect(
    screen.getByLabelText('Daily download limit per user (MiB)')
  ).toHaveValue(500)
  expect(
    screen.getByRole('switch', { name: 'Enable extra download allowances' })
  ).not.toBeChecked()
  expect(
    screen.queryByRole('button', { name: 'Add Group Rule' })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Save Targeted Boost' })
  ).not.toBeInTheDocument()
})

test('saves download and storage limits and fractional prices without changing the old upload setting', async () => {
  const user = userEvent.setup()
  renderSettings()
  await screen.findByDisplayValue('media')
  fireEvent.change(screen.getByLabelText('Storage limit per user (MiB)'), {
    target: { value: '750' },
  })
  fireEvent.change(
    screen.getByLabelText('Daily download limit per user (MiB)'),
    { target: { value: '410' } }
  )
  fireEvent.change(screen.getByLabelText('Storage price (USD/GiB-month)'), {
    target: { value: '0.026' },
  })
  fireEvent.change(screen.getByLabelText('Download price (USD/GiB)'), {
    target: { value: '0.087' },
  })
  await user.click(
    screen.getByRole('switch', { name: 'Enable extra download allowances' })
  )
  expect(screen.getByDisplayValue('vip')).toBeVisible()
  await user.click(
    screen.getByRole('button', { name: 'Save media relay settings' })
  )
  await waitFor(() =>
    expect(api.put).toHaveBeenCalledWith(
      '/api/option/media_relay',
      expect.objectContaining({
        ...config,
        storage_limit_mb: 750,
        daily_download_limit_mb: 410,
        storage_price_usd_per_gib_month: 0.026,
        download_price_usd_per_gib: 0.087,
        download_bonuses_enabled: true,
        access_key_secret: '',
      })
    )
  )
  expect(
    await screen.findByRole('button', { name: 'Save Targeted Boost' })
  ).toBeEnabled()
})

test.each([
  ['Storage limit per user (MiB)', '0'],
  ['Daily download limit per user (MiB)', '0.25'],
  ['Daily download limit per user (MiB)', '1048577'],
  ['Download price (USD/GiB)', '-0.1'],
  ['Storage price (USD/GiB-month)', '1000001'],
])(
  'blocks invalid %s value %s without silently changing the quota',
  async (label, value) => {
    renderSettings()
    await screen.findByDisplayValue('media')
    const field = screen.getByLabelText(label)
    fireEvent.change(field, { target: { value } })
    await waitFor(() => expect(field).toHaveAttribute('aria-invalid', 'true'))
    expect(
      screen.getByRole('button', { name: 'Save media relay settings' })
    ).toBeDisabled()
    expect(api.put).not.toHaveBeenCalled()
  }
)

test('inspects storage and download allowance after a reset even when bonuses are off', async () => {
  const user = userEvent.setup()
  renderSettings()
  await screen.findByDisplayValue('media')
  await user.type(screen.getByLabelText('User ID'), '19')
  await user.click(screen.getByRole('button', { name: 'User limits' }))
  expect(
    await screen.findByText('Storage used: 32.5 MiB / 500 MiB')
  ).toBeVisible()
  expect(screen.getByText('Today’s downloads: 5 MiB / 500 MiB')).toBeVisible()
  vi.spyOn(api, 'post').mockResolvedValue({ data: { success: true } })
  await user.click(
    screen.getByRole('button', { name: 'Reset download allowance' })
  )
  expect(api.post).not.toHaveBeenCalled()
  await user.click(await screen.findByRole('button', { name: 'Reset today' }))
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      '/api/option/media_relay/usage/19/reset'
    )
  )
})

test('formats binary units in the selected interface language and falls back for an invalid language', async () => {
  const user = userEvent.setup()
  renderSettings()
  await screen.findByDisplayValue('media')
  await user.type(screen.getByLabelText('User ID'), '19')
  await user.click(screen.getByRole('button', { name: 'User limits' }))
  await screen.findByText(/^Storage used:/)
  const values = {
    en: '32.5',
    zhCN: '32.5',
    zhTW: '32.5',
    fr: '32,5',
    ja: '32.5',
    ru: '32,5',
    vi: '32,5',
    'invalid locale': (32.5).toLocaleString(),
  }
  try {
    for (const [language, display] of Object.entries(values)) {
      await act(() => i18next.changeLanguage(language))
      expect(screen.getByText(/^Storage used:/)).toHaveTextContent(
        `${display} MiB / 500 MiB`
      )
    }
  } finally {
    await act(() => i18next.changeLanguage('en'))
  }
})
