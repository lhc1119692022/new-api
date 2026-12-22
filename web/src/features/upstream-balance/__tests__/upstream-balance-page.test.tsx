import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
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

beforeEach(() => {
  useAuthStore.getState().auth.setUser({
    id: 1,
    username: 'root',
    role: ROLE.SUPER_ADMIN,
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('UpstreamBalance page', () => {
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
