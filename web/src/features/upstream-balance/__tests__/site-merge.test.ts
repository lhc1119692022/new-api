import { describe, expect, it } from 'vitest'

import {
  extractRootDomain,
  mergeUpstreamSitesByOrigin,
} from '../lib/site-merge'
import type { UpstreamBalanceSiteView } from '../types'

function makeSite(
  overrides: Partial<UpstreamBalanceSiteView> & { site_key: string }
): UpstreamBalanceSiteView {
  return {
    display_name: overrides.site_key,
    effective_provider: 'sub2api',
    inferred_provider: 'sub2api',
    effective_cny_rate: 1,
    custom_cny_rate: false,
    config: { name: '', provider_type: 'sub2api' },
    effective_alert_enabled: true,
    enabled_channel_count: 1,
    limited_channel_count: 0,
    low_channel_count: 0,
    snapshot: {
      site_key: overrides.site_key,
      provider_type: 'sub2api',
      status: 'ok',
      balance_cny: 50,
      balance_usd: 50,
      currency_rate: 1,
    },
    channels: [],
    ...overrides,
  }
}

describe('site-merge utilities', () => {
  it('extracts root domains cleanly for subdomains, multi-part TLDs, IPv4, and localhost', () => {
    expect(extractRootDomain('https://ezaiclub.com')).toBe('ezaiclub.com')
    expect(extractRootDomain('https://api-direct.ezaiclub.com/v1')).toBe(
      'ezaiclub.com'
    )
    expect(extractRootDomain('https://api.v2.provider.com.cn')).toBe(
      'provider.com.cn'
    )
    expect(extractRootDomain('http://87.83.206.165:3000')).toBe('87.83.206.165')
    expect(extractRootDomain('http://localhost:8080')).toBe('localhost')
  })

  it('merges configured and unconfigured sibling subdomains into a single primary origin card', () => {
    const primary = makeSite({
      site_key: 'https://ezaiclub.com',
      display_name: 'ezaiclub.com',
      enabled_channel_count: 2,
      snapshot: {
        site_key: 'https://ezaiclub.com',
        provider_type: 'sub2api',
        status: 'low',
        balance_cny: 12.26,
        balance_usd: 12.26,
        currency_rate: 1,
      },
      channels: [
        {
          channel_id: 2,
          channel_name: 'EzAI Pro',
          channel_type: 1,
          channel_type_name: 'OpenAI',
          channel_status: 1,
          group: 'vip',
          tag: '',
          base_url: 'https://ezaiclub.com',
          is_multi_key: false,
          key_count: 1,
          effective_provider: 'sub2api',
          config: {},
          effective_alert_enabled: true,
          snapshot: {
            channel_id: 2,
            site_key: 'https://ezaiclub.com',
            provider_type: 'sub2api',
            status: 'follows_site',
            has_independent_limit: false,
            follows_site_balance: true,
          },
        },
      ],
    })

    const unconfiguredSibling = makeSite({
      site_key: 'https://api-direct.ezaiclub.com',
      display_name: 'api-direct.ezaiclub.com',
      effective_provider: '',
      inferred_provider: '',
      config: { name: '', provider_type: 'auto' },
      enabled_channel_count: 1,
      snapshot: {
        site_key: 'https://api-direct.ezaiclub.com',
        provider_type: '',
        status: 'unconfigured',
        currency_rate: 1,
      },
      channels: [
        {
          channel_id: 1,
          channel_name: 'EzAI Direct',
          channel_type: 1,
          channel_type_name: 'OpenAI',
          channel_status: 1,
          group: 'default',
          tag: '',
          base_url: 'https://api-direct.ezaiclub.com',
          is_multi_key: false,
          key_count: 1,
          effective_provider: '',
          config: {},
          effective_alert_enabled: true,
          snapshot: {
            channel_id: 1,
            site_key: 'https://api-direct.ezaiclub.com',
            provider_type: '',
            status: 'unconfigured',
            has_independent_limit: false,
            follows_site_balance: false,
          },
        },
      ],
    })

    const merged = mergeUpstreamSitesByOrigin([unconfiguredSibling, primary])
    expect(merged).toHaveLength(1)
    expect(merged[0].isMergedOrigin).toBe(true)
    expect(merged[0].site_key).toBe('https://ezaiclub.com')
    expect(merged[0].originDomain).toBe('ezaiclub.com')
    expect(merged[0].constituentSites).toHaveLength(2)
    expect(merged[0].enabled_channel_count).toBe(3)
    expect(merged[0].snapshot.status).toBe('low')
    expect(merged[0].snapshot.balance_cny).toBe(12.26)
    expect(merged[0].channels.map((ch) => ch.channel_id)).toEqual([1, 2])
  })

  it('sums CNY and USD balances when merging multiple monitored subdomains', () => {
    const a = makeSite({
      site_key: 'https://us.relay.io',
      snapshot: {
        site_key: 'https://us.relay.io',
        provider_type: 'manual',
        status: 'ok',
        balance_cny: 100,
        balance_usd: 50,
        currency_rate: 2,
      },
    })
    const b = makeSite({
      site_key: 'https://eu.relay.io',
      snapshot: {
        site_key: 'https://eu.relay.io',
        provider_type: 'manual',
        status: 'low',
        balance_cny: 25.5,
        balance_usd: 12.75,
        currency_rate: 2,
      },
    })

    const merged = mergeUpstreamSitesByOrigin([a, b])
    expect(merged).toHaveLength(1)
    expect(merged[0].snapshot.status).toBe('low')
    expect(merged[0].snapshot.balance_cny).toBe(125.5)
    expect(merged[0].snapshot.balance_usd).toBe(62.75)
  })

  it('keeps preserved balance, error details, and failing last_success_at when merging an errored subdomain', () => {
    const healthy = makeSite({
      site_key: 'https://hk.relay.io',
      snapshot: {
        site_key: 'https://hk.relay.io',
        provider_type: 'sub2api',
        status: 'low',
        balance_cny: 100,
        balance_usd: 100,
        currency_rate: 1,
        checked_at: 1796817000,
        last_success_at: 1796817000,
      },
    })
    const errored = makeSite({
      site_key: 'https://us.relay.io',
      snapshot: {
        site_key: 'https://us.relay.io',
        provider_type: 'sub2api',
        status: 'error',
        error: 'query /v1/usage failed: context deadline exceeded',
        balance_cny: 45.5,
        balance_usd: 45.5,
        currency_rate: 1,
        checked_at: 1796817000,
        last_success_at: 1796815200,
      },
    })

    const merged = mergeUpstreamSitesByOrigin([healthy, errored])
    expect(merged).toHaveLength(1)
    expect(merged[0].snapshot.status).toBe('error')
    expect(merged[0].snapshot.error).toContain('context deadline exceeded')
    expect(merged[0].snapshot.balance_cny).toBe(145.5)
    expect(merged[0].snapshot.balance_usd).toBe(145.5)
    expect(merged[0].snapshot.last_success_at).toBe(1796815200)
  })
})
