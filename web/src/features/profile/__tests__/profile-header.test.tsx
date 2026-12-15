import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { formatDateStr } from '@/lib/format'

import { ProfileHeader } from '../components/profile-header'
import type { UserProfile } from '../types'

const BASE_PROFILE: UserProfile = {
  id: 7,
  username: 'alice',
  display_name: 'Alice',
  role: 1,
  email: 'alice@example.com',
  group: 'vip',
  quota: 1000000,
  used_quota: 250000,
  request_count: 42,
  status: 1,
  aff_count: 0,
  aff_quota: 0,
  aff_history_quota: 0,
  created_time: 1700000000,
}

function getConcurrencyMetricContainer(): HTMLElement {
  const term = screen.getByText('Concurrency Limit')
  const container = term.parentElement
  if (!container) {
    throw new Error('Missing concurrency metric container')
  }
  return container
}

it.each([
  ['林 Qing', 'alice', '林Q'],
  ['   ', 'alice', 'A'],
  ['', '', '?'],
])(
  'uses themed account initials for display name "%s" and username "%s"',
  (displayName, username, initials) => {
    render(
      <ProfileHeader
        loading={false}
        profile={{ ...BASE_PROFILE, display_name: displayName, username }}
      />
    )
    const avatar = screen.getByText(initials)
    expect(avatar).toHaveClass('user-portrait')
    expect(avatar.closest('[data-slot="avatar"]')).toHaveClass('size-14')
    expect(avatar.style.backgroundColor).toBe('')
  }
)

describe('ProfileHeader concurrency limit stat', () => {
  it('renders four metric skeletons while loading', () => {
    const { container } = render(<ProfileHeader profile={null} loading />)
    const metrics = container.querySelector('.identity-metrics')
    expect(metrics).not.toBeNull()
    expect(metrics?.children).toHaveLength(4)
    expect(
      container.querySelector('.identity-hero-person [data-slot="skeleton"]')
    ).toHaveClass('size-14')
  })

  it('shows unlimited when concurrency limit is disabled', () => {
    render(
      <ProfileHeader
        loading={false}
        profile={{
          ...BASE_PROFILE,
          max_concurrency: 10,
          concurrency_limit: {
            enabled: false,
            user_override: 10,
            effective_limit: 0,
            source: 'disabled',
          },
        }}
      />
    )

    const metric = getConcurrencyMetricContainer()
    expect(within(metric).getByText('Unlimited')).toBeInTheDocument()
    expect(
      within(metric).getByText('Concurrency limit disabled')
    ).toBeInTheDocument()
  })

  it('shows formatted effective limit for a custom user override', () => {
    render(
      <ProfileHeader
        loading={false}
        profile={{
          ...BASE_PROFILE,
          max_concurrency: 1200,
          concurrency_limit: {
            enabled: true,
            user_override: 1200,
            effective_limit: 1200,
            source: 'user',
          },
        }}
      />
    )

    const metric = getConcurrencyMetricContainer()
    expect(within(metric).getByText('1,200')).toBeInTheDocument()
    expect(within(metric).getByText('Custom user limit')).toBeInTheDocument()
  })

  it('shows group policy limit when enforced by user group', () => {
    render(
      <ProfileHeader
        loading={false}
        profile={{
          ...BASE_PROFILE,
          concurrency_limit: {
            enabled: true,
            user_override: 0,
            effective_limit: 16,
            source: 'group',
          },
        }}
      />
    )

    const metric = getConcurrencyMetricContainer()
    expect(within(metric).getByText('16')).toBeInTheDocument()
    expect(within(metric).getByText('Group policy (vip)')).toBeInTheDocument()
  })

  it('shows unlimited when group policy has no cap', () => {
    render(
      <ProfileHeader
        loading={false}
        profile={{
          ...BASE_PROFILE,
          concurrency_limit: {
            enabled: true,
            user_override: 0,
            effective_limit: 0,
            source: 'group',
          },
        }}
      />
    )

    const metric = getConcurrencyMetricContainer()
    expect(within(metric).getByText('Unlimited')).toBeInTheDocument()
    expect(within(metric).getByText('Group policy (vip)')).toBeInTheDocument()
  })

  it('shows default policy limit when enforced by global default', () => {
    render(
      <ProfileHeader
        loading={false}
        profile={{
          ...BASE_PROFILE,
          concurrency_limit: {
            enabled: true,
            user_override: 0,
            effective_limit: 8,
            source: 'default',
          },
        }}
      />
    )

    const metric = getConcurrencyMetricContainer()
    expect(within(metric).getByText('8')).toBeInTheDocument()
    expect(
      within(metric).getByText('Default concurrency policy')
    ).toBeInTheDocument()
  })

  it('shows unlimited when default policy has no cap', () => {
    render(
      <ProfileHeader
        loading={false}
        profile={{
          ...BASE_PROFILE,
          concurrency_limit: {
            enabled: true,
            user_override: 0,
            effective_limit: 0,
            source: 'default',
          },
        }}
      />
    )

    const metric = getConcurrencyMetricContainer()
    expect(within(metric).getByText('Unlimited')).toBeInTheDocument()
    expect(
      within(metric).getByText('Default concurrency policy')
    ).toBeInTheDocument()
  })

  it('falls back to max_concurrency when concurrency_limit is absent', () => {
    const { rerender } = render(
      <ProfileHeader
        loading={false}
        profile={{
          ...BASE_PROFILE,
          max_concurrency: 15,
        }}
      />
    )

    let metric = getConcurrencyMetricContainer()
    expect(within(metric).getByText('15')).toBeInTheDocument()
    expect(within(metric).getByText('Custom user limit')).toBeInTheDocument()

    rerender(
      <ProfileHeader
        loading={false}
        profile={{
          ...BASE_PROFILE,
          max_concurrency: 0,
        }}
      />
    )

    metric = getConcurrencyMetricContainer()
    expect(within(metric).getByText('Unlimited')).toBeInTheDocument()
    expect(
      within(metric).getByText('Simultaneous requests')
    ).toBeInTheDocument()
  })

  it('shows concurrency before registration date and replaces API Requests', () => {
    const createdAt = 1795232131
    const { container } = render(
      <ProfileHeader
        loading={false}
        profile={{
          ...BASE_PROFILE,
          created_at: createdAt,
          created_time: undefined,
        }}
      />
    )

    const labels = [...container.querySelectorAll('.identity-metrics dt')].map(
      (node) => node.textContent
    )
    expect(labels).toEqual([
      'Current Balance',
      'Total Usage',
      'Concurrency Limit',
      'Registration Date',
    ])
    expect(screen.queryByText('API Requests')).not.toBeInTheDocument()

    const regTerm = screen.getByText('Registration Date')
    const regContainer = regTerm.parentElement as HTMLElement
    expect(
      within(regContainer).getByText(formatDateStr(new Date(createdAt * 1000)))
    ).toBeInTheDocument()
    expect(
      within(regContainer).getByText('Account created')
    ).toBeInTheDocument()
  })

  it('shows a placeholder when registration timestamp is missing', () => {
    render(
      <ProfileHeader
        loading={false}
        profile={{
          ...BASE_PROFILE,
          created_at: 0,
          created_time: 0,
        }}
      />
    )

    const regTerm = screen.getByText('Registration Date')
    const regContainer = regTerm.parentElement as HTMLElement
    expect(within(regContainer).getByText('—')).toBeInTheDocument()
  })
})
