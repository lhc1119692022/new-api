import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { UpstreamBalance } from '../index'
import type { UpstreamBalanceOverview } from '../types'

vi.mock('@tanstack/react-router', () => ({
  Link: (props: {
    children?: ReactNode
    to?: string
    [key: string]: unknown
  }) => {
    const { children, to, ...rest } = props
    return (
      <a href={to ?? '#'} {...rest}>
        {children}
      </a>
    )
  },
}))

vi.mock('@visactor/react-vchart', () => ({
  VChart: () => <div data-testid='mock-vchart' />,
}))

function renderWithQuery(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

function buildOverviewFixture(): UpstreamBalanceOverview {
  return {
    settings: {
      enabled: true,
      check_interval_minutes: 30,
      alert_cooldown_minutes: 1440,
      notify_emails: 'ops@example.com',
      default_min_balance_cny: 50,
      default_min_percent: 20,
      sites: {
        'https://relay-a.example.com': {
          name: 'Relay A',
          provider_type: 'new_api',
          cny_rate: 2,
          has_access_token: false,
        },
      },
      channels: {},
    },
    meta: {
      default_usd_exchange_rate: 7.3,
      email_configured: true,
      server_address: 'https://router.example.com',
      last_checked_at: 1795669427,
      skipped_channels_count: 0,
    },
    summary: {
      total_sites: 2,
      monitored_sites: 1,
      low_sites: 0,
      error_sites: 0,
      unconfigured_sites: 1,
      ignored_sites: 0,
      total_channels: 3,
      limited_channels: 1,
      low_channels: 1,
      total_balance_cny: 200,
      total_balance_usd: 100,
    },
    sites: [
      {
        site_key: 'https://relay-a.example.com',
        display_name: 'Relay A',
        effective_provider: 'new_api',
        inferred_provider: '',
        effective_cny_rate: 2,
        custom_cny_rate: true,
        config: {
          name: 'Relay A',
          provider_type: 'new_api',
          cny_rate: 2,
        },
        effective_alert_enabled: true,
        effective_min_balance_cny: 50,
        effective_min_percent: 20,
        enabled_channel_count: 2,
        limited_channel_count: 1,
        low_channel_count: 1,
        snapshot: {
          site_key: 'https://relay-a.example.com',
          provider_type: 'new_api',
          status: 'ok',
          balance_source: 'token_user_quota',
          balance_usd: 100,
          used_usd: 400,
          total_usd: 500,
          balance_cny: 200,
          total_cny: 1000,
          remaining_percent: 20,
          percent_source: 'account_total',
          currency_rate: 2,
          checked_at: 1795669427,
        },
        channels: [
          {
            channel_id: 1,
            channel_name: 'Relay A OpenAI',
            channel_type: 1,
            channel_type_name: 'OpenAI',
            channel_status: 1,
            group: 'default',
            tag: '',
            base_url: 'https://relay-a.example.com/v1',
            is_multi_key: false,
            key_count: 1,
            effective_provider: 'new_api',
            config: {},
            effective_alert_enabled: true,
            effective_min_balance_cny: 50,
            effective_min_percent: 20,
            snapshot: {
              channel_id: 1,
              site_key: 'https://relay-a.example.com',
              provider_type: 'new_api',
              status: 'follows_site',
              has_independent_limit: false,
              follows_site_balance: true,
              unlimited: true,
              checked_at: 1795669427,
            },
          },
          {
            channel_id: 2,
            channel_name: 'Relay A Claude Limited',
            channel_type: 14,
            channel_type_name: 'Anthropic',
            channel_status: 1,
            group: 'default',
            tag: '',
            base_url: 'https://relay-a.example.com',
            is_multi_key: false,
            key_count: 1,
            effective_provider: 'new_api',
            config: {},
            effective_alert_enabled: true,
            effective_min_balance_cny: 50,
            effective_min_percent: 20,
            snapshot: {
              channel_id: 2,
              site_key: 'https://relay-a.example.com',
              provider_type: 'new_api',
              status: 'low',
              has_independent_limit: true,
              follows_site_balance: false,
              balance_usd: 5,
              total_usd: 50,
              balance_cny: 10,
              total_cny: 100,
              remaining_percent: 10,
              percent_source: 'token_total',
              checked_at: 1795669427,
              alert_reasons: ['amount', 'percent'],
            },
          },
        ],
      },
      {
        site_key: 'https://sub2-b.example.org',
        display_name: 'sub2-b.example.org',
        effective_provider: '',
        inferred_provider: '',
        effective_cny_rate: 7.3,
        custom_cny_rate: false,
        config: {
          name: '',
          provider_type: 'auto',
        },
        effective_alert_enabled: true,
        effective_min_balance_cny: 50,
        effective_min_percent: 20,
        enabled_channel_count: 1,
        limited_channel_count: 0,
        low_channel_count: 0,
        snapshot: {
          site_key: 'https://sub2-b.example.org',
          provider_type: '',
          status: 'unconfigured',
          currency_rate: 7.3,
        },
        channels: [
          {
            channel_id: 3,
            channel_name: 'Generic Claude',
            channel_type: 14,
            channel_type_name: 'Anthropic',
            channel_status: 1,
            group: 'default',
            tag: '',
            base_url: 'https://sub2-b.example.org',
            is_multi_key: false,
            key_count: 1,
            effective_provider: '',
            config: {},
            effective_alert_enabled: true,
            effective_min_balance_cny: 50,
            effective_min_percent: 20,
            snapshot: {
              channel_id: 3,
              site_key: 'https://sub2-b.example.org',
              provider_type: '',
              status: 'unconfigured',
              has_independent_limit: false,
              follows_site_balance: false,
            },
          },
        ],
      },
    ],
  }
}

function buildOfficialOverview() {
  const fixture = buildOverviewFixture()
  const site = fixture.sites[1]
  site.site_key = 'official:41'
  site.official_provider = 'Google Vertex AI'
  site.display_name = 'Google Vertex AI'
  site.effective_provider = 'manual'
  site.snapshot.site_key = site.site_key
  site.snapshot.provider_type = 'manual'
  const channel = site.channels[0]
  channel.channel_name = 'Vertex AI nano'
  channel.channel_type = 41
  channel.channel_type_name = 'VertexAI'
  channel.base_url = ''
  channel.effective_provider = 'manual'
  channel.snapshot.site_key = site.site_key
  channel.snapshot.provider_type = 'manual'
  return fixture
}

function buildManualOverview(): UpstreamBalanceOverview {
  const fixture = buildOverviewFixture()
  const site = fixture.sites[0]
  site.effective_provider = 'manual'
  site.config = {
    name: 'Relay A',
    provider_type: 'manual',
    manual_balance_cny: 100,
  }
  fixture.settings.sites[site.site_key] = site.config
  site.snapshot = {
    site_key: site.site_key,
    provider_type: 'manual',
    status: 'ok',
    balance_source: 'manual',
    balance_cny: 62.5,
    currency_rate: 2,
  }
  const pending = {
    kind: 'pending' as const,
    at: 1795669427,
    channel_id: 1,
    model: 'text-mini',
    delta_cny: 0,
    reason: 'usage' as const,
  }
  site.manual_usage = {
    version: 'site-v1',
    spent_cny: 37.5,
    refunded_cny: 0.000002,
    last_debit_at: 1795669367,
    pending_count: 2,
    last_pending: pending,
    recent: [
      pending,
      { ...pending, kind: 'refund', delta_cny: -0.000002, source: 'credit' },
      { ...pending, kind: 'debit', delta_cny: 0.012345, source: 'reference' },
    ],
  }
  const shared = site.channels[0]
  shared.effective_provider = 'manual'
  shared.snapshot.provider_type = 'manual'
  const channel = site.channels[1]
  channel.effective_provider = 'manual'
  channel.config = { provider_override: 'manual', manual_balance_cny: 20 }
  fixture.settings.channels[channel.channel_id] = channel.config
  channel.snapshot.provider_type = 'manual'
  channel.manual_usage = {
    version: 'channel-v1',
    spent_cny: 10,
    legacy_spent_cny: 8,
    refunded_cny: 0.25,
    pending_count: 1,
  }
  return fixture
}

beforeEach(() => {
  useAuthStore.getState().auth.setUser({
    id: 1,
    username: 'root',
    role: ROLE.SUPER_ADMIN,
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('UpstreamBalance page', () => {
  it('shows site and independent channel usage once, with pending details and signed recent changes', async () => {
    const user = userEvent.setup()
    const fixture = buildManualOverview()
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: fixture },
    })
    renderWithQuery(<UpstreamBalance />)
    await screen.findByText('Relay A OpenAI')
    expect(screen.getByText('3 pending price checks')).toBeVisible()
    expect(screen.getAllByText('Net spend')).toHaveLength(2)
    expect(screen.getByText('¥37.500002')).toBeVisible()
    expect(screen.getByText('¥0.000002')).toBeVisible()
    expect(screen.getByText('¥37.50')).toBeVisible()
    expect(screen.getByText(/Last debit:/)).toBeVisible()
    expect(screen.getByText(/Earlier net spend: ¥8.00/)).toBeVisible()
    expect(screen.getByText('¥2.25')).toBeVisible()
    expect(screen.getByText(/Latest pending:/).parentElement).toHaveTextContent(
      'text-mini'
    )
    const trigger = screen.getByRole('button', {
      name: 'Recent balance changes',
    })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    trigger.focus()
    await user.keyboard('{Enter}')
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('+¥0.000002')).toBeVisible()
    expect(screen.getByText('-¥0.012345')).toBeVisible()
    expect(screen.getByText('Official price estimate')).toBeVisible()
    expect(screen.getByText('Gift credit')).toBeVisible()
    expect(screen.getAllByText(/Missing usage/).length).toBeGreaterThan(0)
  })

  it('keeps merged endpoints separate for pending counts and opens the actual primary balance, not the combined total', async () => {
    const user = userEvent.setup()
    const fixture = buildManualOverview()
    const other = fixture.sites[1]
    other.site_key = 'https://relay-b.example.com'
    other.effective_provider = 'manual'
    other.config = { name: '', provider_type: 'manual', manual_balance_cny: 60 }
    other.snapshot = {
      ...fixture.sites[0].snapshot,
      site_key: other.site_key,
      balance_cny: 50,
    }
    other.manual_usage = {
      version: 'site-v2',
      spent_cny: 10,
      refunded_cny: 0,
      pending_count: 4,
    }
    fixture.settings.sites[other.site_key] = other.config
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: fixture },
    })
    renderWithQuery(<UpstreamBalance />)
    await screen.findByText('Merged (2)')
    await user.click(screen.getByRole('button', { name: 'Configure' }))
    expect(
      await screen.findByLabelText('Manual upstream balance (CNY ¥)')
    ).toHaveValue(62.5)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByText('7 pending price checks')).toBeVisible()
    expect(screen.getAllByText('Net spend')).toHaveLength(3)
    expect(screen.getByText('¥112.50')).toBeVisible()
    await user.click(screen.getByRole('switch', { name: 'Merge same origin' }))
    expect(screen.getByText('7 pending price checks')).toBeVisible()
    expect(screen.getAllByText('Net spend')).toHaveLength(3)
  })

  it('polls only the local overview every 30 seconds without resetting edits', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const fixture = buildManualOverview()
    const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/upstream_balance') {
        return { data: { success: true, data: structuredClone(fixture) } }
      }
      if (url === '/api/pricing') {
        return { data: { success: true, data: [], vendors: [] } }
      }
      return { data: { success: true } }
    })
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: {} })
    renderWithQuery(<UpstreamBalance />)
    await screen.findByText('Relay A OpenAI')
    const count = (path: string) =>
      get.mock.calls.filter(([url]) => url === path).length
    // The topology loads its first channel ratios after the chart theme resolves.
    await waitFor(() => expect(count('/api/channel')).toBe(1))
    fixture.sites[0].snapshot.balance_cny = 60.123456
    await act(() => vi.advanceTimersByTimeAsync(29_999))
    expect(count('/api/upstream_balance')).toBe(1)
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(count('/api/upstream_balance')).toBe(2)
    await waitFor(() =>
      expect(screen.getAllByText('¥60.123456').length).toBeGreaterThan(0)
    )
    fireEvent.click(screen.getByRole('button', { name: 'Alert Settings' }))
    const draft = await screen.findByLabelText(
      'Default low-balance amount (CNY ¥)'
    )
    fireEvent.change(draft, { target: { value: '88' } })
    fixture.settings.default_min_balance_cny = 70
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(draft).toHaveValue(88)
    expect(count('/api/channel')).toBe(1)
    expect(post).not.toHaveBeenCalled()
  })

  it('preserves the principal for numerically identical input and does not send version guards for other settings', async () => {
    const user = userEvent.setup()
    const fixture = buildManualOverview()
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: fixture },
    })
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true, data: fixture } })
    renderWithQuery(<UpstreamBalance />)
    await user.click(
      (await screen.findAllByRole('button', { name: 'Configure' }))[0]
    )
    const input = await screen.findByLabelText(
      'Manual upstream balance (CNY ¥)'
    )
    fireEvent.change(input, { target: { value: '62.50' } })
    await user.type(screen.getByLabelText('Note'), 'audit')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(put).toHaveBeenCalledOnce()
    const saved = (put.mock.calls[0][1] as UpstreamBalanceOverview['settings'])
      .sites[fixture.sites[0].site_key]
    expect(saved).toMatchObject({
      manual_balance_cny: 100,
      reset_manual_spent: false,
      note: 'audit',
    })
    expect(saved).not.toHaveProperty('expected_manual_version')
  })

  it('previews a supplier correction, allows cancel and saves the confirmed amount with the original version', async () => {
    const user = userEvent.setup()
    const fixture = buildManualOverview()
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: fixture },
    })
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true, data: fixture } })
    renderWithQuery(<UpstreamBalance />)
    await user.click(
      (await screen.findAllByRole('button', { name: 'Configure' }))[0]
    )
    const input = await screen.findByLabelText(
      'Manual upstream balance (CNY ¥)'
    )
    fireEvent.change(input, { target: { value: '52.499999' } })
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(put).not.toHaveBeenCalled()
    const preview = within(screen.getByRole('alertdialog'))
    expect(preview.getByText('¥62.50')).toBeVisible()
    expect(preview.getByText('¥52.499999')).toBeVisible()
    expect(preview.getByText('-¥10.000001')).toBeVisible()
    expect(preview.getByText(/2 pending price checks/)).toBeVisible()
    await user.click(preview.getByRole('button', { name: 'Cancel' }))
    expect(put).not.toHaveBeenCalled()
    expect(input).toHaveValue(52.499999)
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await user.click(
      screen.getByRole('button', { name: 'Confirm calibration' })
    )
    expect(put).toHaveBeenCalledOnce()
    const saved = (put.mock.calls[0][1] as UpstreamBalanceOverview['settings'])
      .sites[fixture.sites[0].site_key]
    expect(saved).toMatchObject({
      manual_balance_cny: 52.499999,
      reset_manual_spent: true,
      expected_manual_version: 'site-v1',
    })
  })

  it('requires confirmation even at the same channel balance when clearing pending checks', async () => {
    const user = userEvent.setup()
    const fixture = buildManualOverview()
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: fixture },
    })
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true, data: fixture } })
    renderWithQuery(<UpstreamBalance />)
    await user.click(
      await screen.findByRole('button', {
        name: 'Configure channel Relay A Claude Limited',
      })
    )
    await user.click(
      screen.getByRole('switch', { name: 'Clear pending price checks' })
    )
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(put).not.toHaveBeenCalled()
    await user.click(
      screen.getByRole('button', { name: 'Confirm calibration' })
    )
    const saved = (put.mock.calls[0][1] as UpstreamBalanceOverview['settings'])
      .channels[2]
    expect(saved).toMatchObject({
      manual_balance_cny: 10,
      reset_manual_spent: true,
      expected_manual_version: 'channel-v1',
    })
  })

  it('calibrates a paused independent channel from its net balance with its original version', async () => {
    const user = userEvent.setup()
    const fixture = buildOfficialOverview()
    const site = fixture.sites[1]
    site.effective_provider = 'ignore'
    site.config = { name: site.display_name, provider_type: 'ignore' }
    site.snapshot.status = 'ignored'
    site.snapshot.provider_type = 'ignore'
    fixture.settings.sites[site.site_key] = site.config
    const channel = site.channels[0]
    channel.effective_provider = 'ignore'
    channel.snapshot.status = 'ignored'
    channel.snapshot.provider_type = 'ignore'
    channel.config = { provider_override: 'manual', manual_balance_cny: 20 }
    channel.manual_usage = {
      version: 'paused-v1',
      spent_cny: 4.5,
      refunded_cny: 0,
      pending_count: 0,
    }
    fixture.settings.channels[channel.channel_id] = channel.config
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: fixture },
    })
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true, data: fixture } })
    renderWithQuery(<UpstreamBalance />)
    await user.click(
      await screen.findByRole('button', {
        name: 'Configure channel Vertex AI nano',
      })
    )
    const input = screen.getByLabelText('Manual channel balance (CNY ¥)')
    expect(input).toHaveValue(15.5)
    fireEvent.change(input, { target: { value: '12' } })
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(put).not.toHaveBeenCalled()
    await user.click(
      screen.getByRole('button', { name: 'Confirm calibration' })
    )
    const saved = (put.mock.calls[0][1] as UpstreamBalanceOverview['settings'])
      .channels[channel.channel_id]
    expect(saved).toMatchObject({
      manual_balance_cny: 12,
      reset_manual_spent: true,
      expected_manual_version: 'paused-v1',
    })
  })

  it('guards removal when an independent channel switches to the shared site balance', async () => {
    const user = userEvent.setup()
    const fixture = buildManualOverview()
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: fixture },
    })
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true, data: fixture } })
    renderWithQuery(<UpstreamBalance />)
    await user.click(
      await screen.findByRole('button', {
        name: 'Configure channel Relay A Claude Limited',
      })
    )
    await user.selectOptions(screen.getByLabelText('Query method override'), '')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(put).not.toHaveBeenCalled()
    await user.click(
      screen.getByRole('button', { name: 'Remove manual balance' })
    )
    const saved = (put.mock.calls[0][1] as UpstreamBalanceOverview['settings'])
      .channels[2]
    expect(saved).toMatchObject({
      provider_override: '',
      manual_balance_cny: null,
      expected_manual_version: 'channel-v1',
    })
  })

  it('validates a gift credit price without converting a shared balance to an independent balance', async () => {
    const user = userEvent.setup()
    const fixture = buildManualOverview()
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: fixture },
    })
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true, data: fixture } })
    renderWithQuery(<UpstreamBalance />)
    await user.click(
      await screen.findByRole('button', {
        name: 'Configure channel Relay A OpenAI',
      })
    )
    const input = screen.getByLabelText('Gift credit per request (CNY ¥)')
    for (const value of ['0', '-1', '0.0000001', '100000001']) {
      fireEvent.change(input, { target: { value } })
      expect(input).toHaveAttribute('aria-invalid', 'true')
      await user.click(screen.getByRole('button', { name: 'Save' }))
      expect(put).not.toHaveBeenCalled()
    }
    fireEvent.change(input, { target: { value: '0.000003' } })
    expect(input).not.toBeInvalid()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    const saved = (put.mock.calls[0][1] as UpstreamBalanceOverview['settings'])
      .channels[1]
    expect(saved).toMatchObject({
      provider_override: '',
      manual_balance_cny: null,
      credit_per_request_cny: 0.000003,
      reset_manual_spent: false,
    })
  })

  it('keeps edits after a calibration conflict and uses the refreshed balance when reopened', async () => {
    const user = userEvent.setup()
    const fixture = buildManualOverview()
    const changed = structuredClone(fixture)
    changed.sites[0].snapshot.balance_cny = 58.55
    const message =
      'Manual balance changed. Reload and confirm the current balance.'
    const error = vi.spyOn(toast, 'error')
    let attempted = false
    vi.spyOn(api, 'get').mockImplementation(async () => ({
      data: { success: true, data: attempted ? changed : fixture },
    }))
    const put = vi.spyOn(api, 'put').mockImplementation(async () => {
      attempted = true
      throw { response: { status: 409, data: { message } } }
    })
    renderWithQuery(<UpstreamBalance />)
    await user.click(
      (await screen.findAllByRole('button', { name: 'Configure' }))[0]
    )
    const input = screen.getByLabelText('Manual upstream balance (CNY ¥)')
    fireEvent.change(input, { target: { value: '59.25' } })
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await user.click(
      screen.getByRole('button', { name: 'Confirm calibration' })
    )
    await waitFor(() => expect(error).toHaveBeenCalledWith(message))
    await screen.findAllByText('¥58.55')
    expect(input).toHaveValue(59.25)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.click(screen.getAllByRole('button', { name: 'Configure' })[0])
    expect(
      screen.getByLabelText('Manual upstream balance (CNY ¥)')
    ).toHaveValue(58.55)
    expect(put).toHaveBeenCalledOnce()
  })

  it('updates small manual amounts when the interface language changes', async () => {
    const fixture = buildManualOverview()
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: fixture },
    })
    renderWithQuery(<UpstreamBalance />)
    expect(await screen.findByText('¥0.000002')).toBeVisible()
    const original = i18next.language
    i18next.addResourceBundle('fr', 'translation', {
      'Net spend': 'Dépenses nettes',
    })
    try {
      await act(async () => {
        await i18next.changeLanguage('fr')
      })
      expect(screen.getByText('¥0,000002')).toBeVisible()
    } finally {
      await act(async () => {
        await i18next.changeLanguage(original)
      })
      i18next.removeResourceBundle('fr', 'translation')
    }
  })

  it('shows exhausted manual balance as routing paused without legacy monitoring badge', async () => {
    const fixture = buildOfficialOverview()
    const site = fixture.sites[1]
    site.snapshot.status = 'ok'
    site.snapshot.balance_cny = 0
    site.snapshot.used_usd = 5.48
    site.budget_stopped = true
    site.config.manual_balance_cny = 40
    site.channels[0].budget_stopped = true
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: fixture },
    })
    renderWithQuery(<UpstreamBalance />)
    expect(
      (await screen.findAllByText('Budget exhausted · routing paused')).length
    ).toBeGreaterThan(0)
    expect(screen.queryByText('Monitoring only')).not.toBeInTheDocument()
  })

  it('shows official channels by name and saves manual balance with recalibration without per-attempt budget', async () => {
    const user = userEvent.setup()
    const fixture = buildOfficialOverview()
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: fixture },
    })
    const save = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true, data: fixture } })
    renderWithQuery(<UpstreamBalance />)

    const search = await screen.findByPlaceholderText(
      'Search site, URL, or channel...'
    )
    await user.type(search, 'nano')
    expect(
      screen.getByRole('heading', { name: 'Google Vertex AI' })
    ).toBeVisible()
    expect(screen.getByText('Vertex AI nano')).toBeVisible()
    expect(screen.queryByText('official:41')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Set as (New API|Sub2API)/ })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Refresh' })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Configure' }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByLabelText('Upstream type')).toHaveValue('manual')
    expect(
      dialog.queryByRole('option', { name: /New API|Sub2API|Auto detect/ })
    ).not.toBeInTheDocument()
    await user.type(
      dialog.getByLabelText('Manual upstream balance (CNY ¥)'),
      '40'
    )
    expect(
      dialog.queryByLabelText('Budget per attempt (CNY ¥)')
    ).not.toBeInTheDocument()
    await user.type(
      dialog.getByLabelText('Reference budget total (CNY ¥)'),
      '200'
    )
    await user.type(dialog.getByLabelText('Min remaining percentage (%)'), '25')
    await user.click(dialog.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        '/api/option/upstream_balance',
        expect.objectContaining({
          sites: expect.objectContaining({
            'official:41': expect.objectContaining({
              provider_type: 'manual',
              manual_balance_cny: 40,
              reset_manual_spent: true,
              reference_total_cny: 200,
              min_percent: 25,
            }),
            'https://relay-a.example.com':
              fixture.settings.sites['https://relay-a.example.com'],
          }),
        })
      )
    )
  })

  it('preserves baseline manual balance without resetting spent when only editing note', async () => {
    const user = userEvent.setup()
    const fixture = buildOfficialOverview()
    const site = fixture.sites[1]
    site.effective_provider = 'manual'
    site.config.provider_type = 'manual'
    site.config.manual_balance_cny = 100
    site.snapshot.status = 'ok'
    site.snapshot.balance_cny = 62.5
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: fixture },
    })
    const save = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true, data: fixture } })
    renderWithQuery(<UpstreamBalance />)
    const search = await screen.findByPlaceholderText(
      'Search site, URL, or channel...'
    )
    await user.type(search, 'nano')
    await user.click(screen.getByRole('button', { name: 'Configure' }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(
      dialog.getByLabelText('Manual upstream balance (CNY ¥)')
    ).toHaveValue(62.5)
    await user.type(dialog.getByLabelText('Note'), 'ops note')
    await user.click(dialog.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        '/api/option/upstream_balance',
        expect.objectContaining({
          sites: expect.objectContaining({
            'official:41': expect.objectContaining({
              provider_type: 'manual',
              manual_balance_cny: 100,
              reset_manual_spent: false,
              note: 'ops note',
            }),
          }),
        })
      )
    )
  })

  it('lets an official channel override the shared balance with zero and its own alert threshold', async () => {
    const user = userEvent.setup()
    const fixture = buildOfficialOverview()
    fixture.sites[1].channels[0].config.provider_override = 'sub2api'
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: fixture },
    })
    const save = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true, data: fixture } })
    renderWithQuery(<UpstreamBalance />)
    await user.click(
      await screen.findByRole('button', {
        name: 'Configure channel Vertex AI nano',
      })
    )
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.queryByText('official:41')).not.toBeInTheDocument()
    expect(dialog.getByLabelText('Query method override')).toHaveValue('')
    expect(
      dialog.queryByRole('option', { name: /New API|Sub2API/ })
    ).not.toBeInTheDocument()
    await user.type(
      dialog.getByLabelText('Manual channel balance (CNY ¥)'),
      '0'
    )
    await user.type(
      dialog.getByLabelText('Reference budget total (CNY ¥)'),
      '100'
    )
    await user.type(dialog.getByLabelText('Min balance threshold (CNY ¥)'), '5')
    await user.click(dialog.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        '/api/option/upstream_balance',
        expect.objectContaining({
          channels: {
            '3': expect.objectContaining({
              provider_override: 'manual',
              manual_balance_cny: 0,
              reference_total_cny: 100,
              min_balance_cny: 5,
            }),
          },
        })
      )
    )
  })

  it('wraps status filters within the page width on mobile', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, message: '', data: buildOverviewFixture() },
    })

    renderWithQuery(<UpstreamBalance />)

    const statusTab = await screen.findByRole('tab', { name: /All/ })
    const statusFilters = statusTab.closest('[data-slot="tabs-list"]')
    const statusFilterGroup = statusTab.closest('[data-slot="tabs"]')
    expect(statusFilters).not.toBeNull()
    expect(statusFilterGroup).not.toBeNull()
    if (!statusFilters || !statusFilterGroup) {
      throw new Error('The status filter group is missing')
    }
    expect(statusFilters).toHaveClass(
      'h-auto',
      'w-full',
      'max-w-full',
      'flex-wrap',
      'sm:flex-nowrap'
    )
    expect(statusFilterGroup).toHaveClass(
      'min-w-0',
      'w-full',
      'max-w-full',
      'sm:w-fit'
    )
  })

  it('displays site balance, channel independent limits, and supports quick provider setup', async () => {
    const user = userEvent.setup()
    const fixture = buildOverviewFixture()

    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, message: '', data: fixture },
    })
    const putSpy = vi.spyOn(api, 'put').mockResolvedValue({
      data: { success: true, message: '', data: fixture },
    })
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        message: '',
        data: {
          summary: {
            refreshed_sites: 1,
            refreshed_channels: 1,
            alerts_triggered: 0,
            alert_email_sent: false,
          },
          overview: fixture,
        },
      },
    })

    renderWithQuery(<UpstreamBalance />)

    expect(
      (await screen.findAllByText('Relay A')).length
    ).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('¥200.00').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('Relay A OpenAI')).toBeInTheDocument()
    expect(screen.getByText('Relay A Claude Limited')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Set as Sub2API' }))

    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith(
        '/api/option/upstream_balance',
        expect.objectContaining({
          sites: expect.objectContaining({
            'https://sub2-b.example.org': expect.objectContaining({
              provider_type: 'sub2api',
            }),
          }),
        })
      )
    })

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/api/upstream_balance/refresh', {
        site_key: 'https://sub2-b.example.org',
        send_alerts: false,
      })
    })
  })

  it('lets root configure CNY/percentage thresholds and send a test alert email', async () => {
    const user = userEvent.setup()
    const fixture = buildOverviewFixture()

    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, message: '', data: fixture },
    })
    const putSpy = vi.spyOn(api, 'put').mockResolvedValue({
      data: { success: true, message: '', data: fixture },
    })
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, message: 'Test alert email sent', data: null },
    })

    renderWithQuery(<UpstreamBalance />)

    await screen.findAllByText('Relay A')
    await user.click(screen.getByRole('button', { name: 'Alert Settings' }))

    const minCnyInput = await screen.findByLabelText(
      'Default low-balance amount (CNY ¥)'
    )
    await user.clear(minCnyInput)
    await user.type(minCnyInput, '80')

    await user.click(screen.getByRole('button', { name: 'Send test email' }))
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/api/option/upstream_balance/test_email',
        { notify_emails: 'ops@example.com' }
      )
    })

    await user.click(screen.getByRole('button', { name: 'Save settings' }))
    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith(
        '/api/option/upstream_balance',
        expect.objectContaining({
          default_min_balance_cny: 80,
        })
      )
    })
  })

  it('hides root-only settings controls for standard admin users', async () => {
    useAuthStore.getState().auth.setUser({
      id: 2,
      username: 'admin',
      role: ROLE.ADMIN,
    })
    const fixture = buildOverviewFixture()
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, message: '', data: fixture },
    })

    renderWithQuery(<UpstreamBalance />)
    await screen.findAllByText('Relay A')

    expect(
      screen.getByRole('button', { name: 'Refresh all' })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Alert Settings' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Set as Sub2API' })
    ).not.toBeInTheDocument()
  })

  it('accepts integer and decimal CNY exchange rates in the site config dialog', async () => {
    const user = userEvent.setup()
    const fixture = buildOverviewFixture()

    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, message: '', data: fixture },
    })
    const putSpy = vi.spyOn(api, 'put').mockResolvedValue({
      data: { success: true, message: '', data: fixture },
    })

    renderWithQuery(<UpstreamBalance />)

    await screen.findAllByText('Relay A')
    const configureButtons = screen.getAllByRole('button', {
      name: 'Configure',
    })
    await user.click(configureButtons[0])

    const rateInput = (await screen.findByLabelText(
      'CNY exchange rate (1 USD = ¥)'
    )) as HTMLInputElement
    expect(rateInput).toHaveAttribute('step', 'any')

    await user.clear(rateInput)
    await user.type(rateInput, '0.1')
    expect(rateInput.checkValidity()).toBe(true)
    expect(rateInput.validity.stepMismatch).toBe(false)

    await user.clear(rateInput)
    await user.type(rateInput, '0')
    expect(rateInput.checkValidity()).toBe(false)
    expect(rateInput.validity.rangeUnderflow).toBe(true)

    await user.clear(rateInput)
    await user.type(rateInput, '10')
    expect(rateInput.checkValidity()).toBe(true)
    expect(rateInput.validity.stepMismatch).toBe(false)

    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith(
        '/api/option/upstream_balance',
        expect.objectContaining({
          sites: expect.objectContaining({
            'https://relay-a.example.com': expect.objectContaining({
              cny_rate: 10,
            }),
          }),
        })
      )
    })
  })

  it('renders upstream sites in a responsive multi-column card grid with independent collapsible channels', async () => {
    const user = userEvent.setup()
    const fixture = buildOverviewFixture()

    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, message: '', data: fixture },
    })

    const { container } = renderWithQuery(<UpstreamBalance />)

    await screen.findAllByText('Relay A')

    const flowPanel = container.querySelector(
      '[data-slot="upstream-flow-panel"]'
    )
    const grid = container.querySelector(
      '[data-slot="upstream-balance-site-grid"]'
    )
    expect(flowPanel).not.toBeNull()
    expect(grid).not.toBeNull()
    expect(
      Boolean(
        flowPanel &&
        grid &&
        flowPanel.compareDocumentPosition(grid) &
          Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true)
    expect(grid).toHaveClass(
      'grid',
      'grid-cols-1',
      'items-start',
      'md:grid-cols-2',
      'xl:grid-cols-3'
    )

    const cards = container.querySelectorAll(
      '[data-slot="upstream-balance-site-card"]'
    )
    expect(cards).toHaveLength(2)

    const summaries = container.querySelectorAll(
      '[data-slot="upstream-balance-site-summary"]'
    )
    expect(summaries).toHaveLength(2)
    for (const summary of summaries) {
      expect(summary).toHaveClass('h-[316px]')
    }

    expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Configure' })).toHaveLength(2)

    const unconfiguredChannelsTrigger = screen.getByRole('button', {
      name: /Associated channels \(1\)/i,
    })
    expect(unconfiguredChannelsTrigger).toHaveAttribute(
      'aria-expanded',
      'false'
    )

    await user.click(unconfiguredChannelsTrigger)
    expect(unconfiguredChannelsTrigger).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Generic Claude')).toBeInTheDocument()
  })

  it('aligns page header action buttons in SectionPageLayout.Actions, merges same-origin cards, and supports manual upstream balance', async () => {
    const user = userEvent.setup()
    const fixture = buildOverviewFixture()
    fixture.sites[0].site_key = 'https://ezaiclub.com'
    fixture.sites[0].display_name = 'ezaiclub.com'
    fixture.sites[1].site_key = 'https://api-direct.ezaiclub.com'
    fixture.sites[1].display_name = 'api-direct.ezaiclub.com'

    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, message: '', data: fixture },
    })
    const putSpy = vi.spyOn(api, 'put').mockResolvedValue({
      data: { success: true, message: '', data: fixture },
    })

    const { container } = renderWithQuery(<UpstreamBalance />)
    await screen.findAllByText('ezaiclub.com')

    // Header action buttons live inside .console-head-right rather than .console-head-left.
    const headRight = container.querySelector('.console-head-right')
    expect(headRight).not.toBeNull()
    expect(
      headRight?.textContent?.includes('Refresh all') &&
        headRight?.textContent?.includes('Alert Settings')
    ).toBe(true)

    // "Merge same origin" is enabled by default, collapsing sibling subdomains into 1 merged card.
    const mergeSwitch = screen.getByRole('switch', {
      name: 'Merge same origin',
    })
    expect(mergeSwitch).toBeChecked()
    expect(
      container.querySelectorAll('[data-slot="upstream-balance-site-card"]')
    ).toHaveLength(1)
    expect(screen.getByText('Merged (2)')).toBeInTheDocument()

    // Merged card exposes a direct button to configure manual balance for the unconfigured endpoint.
    await user.click(screen.getByRole('button', { name: '1 need balance' }))
    const manualInput = await screen.findByLabelText(
      'Manual upstream balance (CNY ¥)'
    )
    await user.type(manualInput, '188.5')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith(
        '/api/option/upstream_balance',
        expect.objectContaining({
          sites: expect.objectContaining({
            'https://api-direct.ezaiclub.com': expect.objectContaining({
              provider_type: 'manual',
              manual_balance_cny: 188.5,
            }),
          }),
        })
      )
    })

    // Toggling merge off splits the merged card back into 2 individual site cards.
    await user.click(mergeSwitch)
    expect(
      container.querySelectorAll('[data-slot="upstream-balance-site-card"]')
    ).toHaveLength(2)
  })

  it('displays preserved last known site and channel balances alongside errors while keeping fixed card height', async () => {
    const fixture = buildOverviewFixture()
    fixture.summary.error_sites = 1
    fixture.sites[0].snapshot = {
      ...fixture.sites[0].snapshot,
      status: 'error',
      error: 'query /v1/usage failed: context deadline exceeded',
      checked_at: 1795671227,
      last_success_at: 1795669427,
    }
    fixture.sites[0].channels[1].snapshot = {
      ...fixture.sites[0].channels[1].snapshot,
      status: 'error',
      error: 'token probe timeout',
      checked_at: 1795671227,
      last_success_at: 1795669427,
    }
    fixture.sites[1].effective_provider = 'sub2api'
    fixture.sites[1].snapshot = {
      site_key: fixture.sites[1].site_key,
      provider_type: 'sub2api',
      status: 'error',
      error: 'initial query failed',
      currency_rate: 1,
      checked_at: 1795671227,
    }

    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, message: '', data: fixture },
    })

    const { container } = renderWithQuery(<UpstreamBalance />)

    await screen.findByText('query /v1/usage failed: context deadline exceeded')
    expect(screen.getAllByText(/¥200\.00/).length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText(/Last known balance ·/).length).toBe(2)
    expect(screen.getByText('token probe timeout')).toBeInTheDocument()
    expect(screen.getByText('initial query failed')).toBeInTheDocument()

    const summaries = container.querySelectorAll(
      '[data-slot="upstream-balance-site-summary"]'
    )
    expect(summaries).toHaveLength(2)
    for (const summary of summaries) {
      expect(summary).toHaveClass('h-[316px]')
    }
  })
})
