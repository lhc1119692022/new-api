import { describe, expect, it } from 'vitest'

import type { FlowQuotaDataItem } from '@/features/dashboard/types'

import {
  UPSTREAM_FLOW_DARK_PALETTE,
  UPSTREAM_FLOW_LIGHT_PALETTE,
  UPSTREAM_FLOW_SEMANTIC_COLORS,
  buildUpstreamFlowData,
  buildUpstreamFlowSankeySpec,
  computeUpstreamFlowRangeTimestamps,
  extractUpstreamFlowChartDatum,
  parseChannelGroups,
  parseChannelModels,
  upstreamFlowSelectionFromDatum,
} from '../lib/upstream-flow'
import type { UpstreamBalanceOverview } from '../types'

it('uses the gateway green first in both upstream flow palettes', () => {
  expect(UPSTREAM_FLOW_LIGHT_PALETTE[0]).toBe('#00BC7D')
  expect(UPSTREAM_FLOW_DARK_PALETTE[0]).toBe('#00BC7D')
})

function buildOverviewFixture(): UpstreamBalanceOverview {
  return {
    settings: {
      enabled: true,
      check_interval_minutes: 30,
      alert_cooldown_minutes: 1440,
      notify_emails: '',
      default_min_balance_cny: 50,
      default_min_percent: 20,
      sites: {},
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
      monitored_sites: 2,
      low_sites: 1,
      error_sites: 0,
      unconfigured_sites: 0,
      ignored_sites: 0,
      total_channels: 4,
      limited_channels: 0,
      low_channels: 0,
      total_balance_cny: 220,
      total_balance_usd: 110,
    },
    sites: [
      {
        site_key: 'https://relay-a.example.com',
        display_name: 'Relay A',
        effective_provider: 'new_api',
        inferred_provider: 'new_api',
        effective_cny_rate: 2,
        custom_cny_rate: true,
        config: { name: 'Relay A', provider_type: 'new_api' },
        effective_alert_enabled: true,
        enabled_channel_count: 2,
        limited_channel_count: 0,
        low_channel_count: 0,
        snapshot: {
          site_key: 'https://relay-a.example.com',
          provider_type: 'new_api',
          status: 'ok',
          balance_cny: 200,
          balance_usd: 100,
          remaining_percent: 50,
          currency_rate: 2,
        },
        channels: [
          {
            channel_id: 1,
            channel_name: 'Shared Name',
            channel_type: 1,
            channel_type_name: 'OpenAI',
            channel_status: 1,
            group: 'default, vip',
            models: 'gpt-4o, gpt-4o-mini',
            weight: 3,
            priority: 10,
            tag: '',
            base_url: 'https://relay-a.example.com/v1',
            is_multi_key: false,
            key_count: 1,
            effective_provider: 'new_api',
            config: {},
            effective_alert_enabled: true,
            snapshot: {
              channel_id: 1,
              site_key: 'https://relay-a.example.com',
              provider_type: 'new_api',
              status: 'follows_site',
              has_independent_limit: false,
              follows_site_balance: true,
            },
          },
          {
            channel_id: 2,
            channel_name: 'Relay A Claude',
            channel_type: 14,
            channel_type_name: 'Anthropic',
            channel_status: 1,
            group: 'vip',
            models: 'claude-sonnet-4, gpt-4o',
            weight: 1,
            priority: 5,
            tag: '',
            base_url: 'https://relay-a.example.com',
            is_multi_key: false,
            key_count: 1,
            effective_provider: 'new_api',
            config: {},
            effective_alert_enabled: true,
            snapshot: {
              channel_id: 2,
              site_key: 'https://relay-a.example.com',
              provider_type: 'new_api',
              status: 'follows_site',
              has_independent_limit: false,
              follows_site_balance: true,
            },
          },
          {
            channel_id: 3,
            channel_name: 'Relay A Disabled',
            channel_type: 1,
            channel_type_name: 'OpenAI',
            channel_status: 2,
            group: 'backup',
            models: 'o3-mini',
            weight: 0,
            priority: 0,
            tag: '',
            base_url: 'https://relay-a.example.com/v1',
            is_multi_key: false,
            key_count: 1,
            effective_provider: 'new_api',
            config: {},
            effective_alert_enabled: true,
            snapshot: {
              channel_id: 3,
              site_key: 'https://relay-a.example.com',
              provider_type: 'new_api',
              status: 'follows_site',
              has_independent_limit: false,
              follows_site_balance: true,
            },
          },
        ],
      },
      {
        site_key: 'https://relay-b.example.com',
        display_name: 'Relay B',
        effective_provider: 'sub2api',
        inferred_provider: 'sub2api',
        effective_cny_rate: 7.3,
        custom_cny_rate: false,
        config: { name: 'Relay B', provider_type: 'sub2api' },
        effective_alert_enabled: true,
        enabled_channel_count: 1,
        limited_channel_count: 0,
        low_channel_count: 0,
        snapshot: {
          site_key: 'https://relay-b.example.com',
          provider_type: 'sub2api',
          status: 'low',
          balance_cny: 20,
          balance_usd: 10,
          remaining_percent: 10,
          currency_rate: 2,
        },
        channels: [
          {
            channel_id: 4,
            channel_name: 'Shared Name',
            channel_type: 14,
            channel_type_name: 'Anthropic',
            channel_status: 1,
            group: 'default',
            models: 'claude-opus-4',
            weight: 2,
            priority: 8,
            tag: '',
            base_url: 'https://relay-b.example.com/v1',
            is_multi_key: false,
            key_count: 1,
            effective_provider: 'sub2api',
            config: {},
            effective_alert_enabled: true,
            snapshot: {
              channel_id: 4,
              site_key: 'https://relay-b.example.com',
              provider_type: 'sub2api',
              status: 'follows_site',
              has_independent_limit: false,
              follows_site_balance: true,
            },
          },
        ],
      },
    ],
  }
}

describe('upstream-flow pure builders', () => {
  it('keeps an exhausted manual channel in topology without allocating it shared funds', () => {
    const overview = buildOverviewFixture()
    const site = overview.sites[0]
    site.site_key = 'official:41'
    site.display_name = 'Google Vertex AI'
    site.official_provider = site.display_name
    site.effective_provider = 'manual'
    site.snapshot.site_key = site.site_key
    site.snapshot.provider_type = 'manual'
    const channel = site.channels[0]
    channel.channel_name = 'Vertex AI nano'
    channel.snapshot = {
      channel_id: channel.channel_id,
      site_key: site.site_key,
      provider_type: 'manual',
      status: 'low',
      has_independent_limit: true,
      follows_site_balance: false,
      balance_cny: 0,
    }

    const topology = buildUpstreamFlowData({
      overview,
      mode: 'topology',
      enabledOnly: true,
    })
    expect(topology.nodes.find((node) => node.id === 'channel:1')?.label).toBe(
      'Vertex AI nano'
    )
    const balance = buildUpstreamFlowData({
      overview,
      mode: 'balance',
      enabledOnly: true,
    })
    expect(
      balance.nodes.find((node) => node.id === 'channel:1')
    ).toBeUndefined()
    expect(balance.nodes.find((node) => node.id === 'channel:2')?.value).toBe(
      200
    )
  })

  it('parses comma-separated groups and models with trimming and deduplication', () => {
    expect(parseChannelGroups(' default , vip, default ')).toEqual([
      'default',
      'vip',
    ])
    expect(parseChannelGroups('')).toEqual(['default'])
    expect(parseChannelModels(' gpt-4o, claude-4 , gpt-4o ')).toEqual([
      'gpt-4o',
      'claude-4',
    ])
    expect(parseChannelModels(undefined)).toEqual([])
  })

  it('splits each channel equally across groups in topology mode and respects enabledOnly', () => {
    const overview = buildOverviewFixture()

    const enabledResult = buildUpstreamFlowData({
      overview,
      mode: 'topology',
      enabledOnly: true,
      showModelColumn: true,
    })

    // Topology mode stays strictly 3 columns even if showModelColumn is passed.
    expect(enabledResult.stages).toEqual(['upstream', 'channel', 'group'])
    expect(enabledResult.summary.siteCount).toBe(2)
    expect(enabledResult.summary.channelCount).toBe(3)
    expect(enabledResult.summary.groupCount).toBe(2)

    const relayA = enabledResult.nodes.find(
      (node) => node.id === 'upstream:https://relay-a.example.com'
    )
    const relayB = enabledResult.nodes.find(
      (node) => node.id === 'upstream:https://relay-b.example.com'
    )
    const ch1 = enabledResult.nodes.find((node) => node.id === 'channel:1')
    const ch4 = enabledResult.nodes.find((node) => node.id === 'channel:4')
    const defaultGroup = enabledResult.nodes.find(
      (node) => node.id === 'group:default'
    )
    const vipGroup = enabledResult.nodes.find((node) => node.id === 'group:vip')

    expect(relayA?.value).toBeCloseTo(2, 6)
    expect(relayB?.value).toBeCloseTo(1, 6)
    expect(relayB?.color).toBe(UPSTREAM_FLOW_SEMANTIC_COLORS.light.low)
    expect(relayA?.displayLabel).toContain('¥200')
    expect(relayB?.displayLabel).toContain('⚠')
    expect(relayB?.displayLabel).toContain('¥20')
    // Channel column labels stay clean without redundant balance tags.
    expect(ch1?.displayLabel).toBe('Shared Name (#1)')
    expect(ch1?.displayLabel).not.toContain('¥')
    expect(ch4?.displayLabel).toBe('Shared Name (#4)')
    expect(ch4?.displayLabel).not.toContain('¥')
    // Duplicate channel names are disambiguated with channel IDs.
    expect(ch1?.label).toBe('Shared Name (#1)')
    expect(ch4?.label).toBe('Shared Name (#4)')
    expect(ch1?.value).toBeCloseTo(1, 6)
    // Channel 1 splits 0.5/0.5 across default & vip; channel 4 adds 1 to default; channel 2 adds 1 to vip.
    expect(defaultGroup?.value).toBeCloseTo(1.5, 6)
    expect(defaultGroup?.channelCount).toBe(2)
    expect(defaultGroup?.siteCount).toBe(2)
    expect(vipGroup?.value).toBeCloseTo(1.5, 6)
    expect(vipGroup?.channelCount).toBe(2)

    // Flow conservation check at channel:1 (inflow == outflow).
    const ch1In = enabledResult.links
      .filter((link) => link.target === 'channel:1')
      .reduce((sum, link) => sum + link.value, 0)
    const ch1Out = enabledResult.links
      .filter((link) => link.source === 'channel:1')
      .reduce((sum, link) => sum + link.value, 0)
    expect(ch1In).toBeCloseTo(1, 6)
    expect(ch1Out).toBeCloseTo(1, 6)

    const allResult = buildUpstreamFlowData({
      overview,
      mode: 'topology',
      enabledOnly: false,
    })
    expect(allResult.summary.channelCount).toBe(4)
    expect(allResult.summary.availableChannelCount).toBe(3)
    expect(allResult.summary.disabledChannelCount).toBe(1)
    expect(allResult.summary.unavailableGroupCount).toBe(1)
    const disabledChannel = allResult.nodes.find(
      (node) => node.id === 'channel:3'
    )
    const backupGroup = allResult.nodes.find(
      (node) => node.id === 'group:backup'
    )
    expect(disabledChannel?.color).toBe(
      UPSTREAM_FLOW_SEMANTIC_COLORS.light.disabled
    )
    expect(disabledChannel?.channelAvailability).toBe('manually_disabled')
    expect(disabledChannel?.displayLabel).toContain('Manual off')
    expect(backupGroup?.groupAvailability).toBe('unavailable')
    expect(backupGroup?.color).toBe(
      UPSTREAM_FLOW_SEMANTIC_COLORS.light.unavailable
    )
    expect(backupGroup?.displayLabel).toContain('Unavailable')
    expect(allResult.unavailableGroups.map((g) => g.name)).toEqual(['backup'])
    expect(allResult.partialGroups).toEqual([])
    for (const link of allResult.links) {
      expect(link.linkAlpha).toBeLessThanOrEqual(0.2)
    }

    // Verify auto-disabled channel and partially available group states.
    const partialOverview = buildOverviewFixture()
    partialOverview.sites[0].channels[2].channel_status = 3
    partialOverview.sites[0].channels[2].group = 'vip'
    const partialResult = buildUpstreamFlowData({
      overview: partialOverview,
      mode: 'topology',
      enabledOnly: false,
    })
    const autoDisabledCh = partialResult.nodes.find(
      (node) => node.id === 'channel:3'
    )
    const partialVipGroup = partialResult.nodes.find(
      (node) => node.id === 'group:vip'
    )
    expect(autoDisabledCh?.channelAvailability).toBe('auto_disabled')
    expect(autoDisabledCh?.color).toBe(
      UPSTREAM_FLOW_SEMANTIC_COLORS.light.error
    )
    expect(autoDisabledCh?.displayLabel).toContain('Auto-disabled')
    expect(partialVipGroup?.groupAvailability).toBe('partial')
    expect(partialVipGroup?.color).toBe(
      UPSTREAM_FLOW_SEMANTIC_COLORS.light.partial
    )
    expect(partialVipGroup?.displayLabel).toContain('2/3 active')
    expect(partialResult.partialGroups.map((g) => g.name)).toEqual(['vip'])

    // Group-status selection highlights only matching partial groups and their paths.
    const partialSelected = buildUpstreamFlowData({
      overview: partialOverview,
      mode: 'topology',
      enabledOnly: false,
      selection: { type: 'group_status', status: 'partial' },
    })
    expect(
      partialSelected.nodes.find((n) => n.id === 'group:vip')?.highlighted
    ).toBe(true)
    expect(
      partialSelected.nodes.find((n) => n.id === 'group:default')?.dimmed
    ).toBe(true)
    expect(partialSelected.selectionDetail?.groups).toEqual(['vip'])

    // Distinct group alert causes: query error vs low balance (no bare ⚠).
    const errorOverview = buildOverviewFixture()
    errorOverview.sites[1].snapshot.status = 'error'
    const errorResult = buildUpstreamFlowData({
      overview: errorOverview,
      mode: 'topology',
      enabledOnly: true,
    })
    const defaultErrGroup = errorResult.nodes.find(
      (node) => node.id === 'group:default'
    )
    expect(defaultErrGroup?.hasQueryErrorAlert).toBe(true)
    expect(defaultErrGroup?.hasLowBalanceAlert).toBe(false)
    expect(defaultErrGroup?.color).toBe(
      UPSTREAM_FLOW_SEMANTIC_COLORS.light.error
    )
    expect(defaultErrGroup?.displayLabel).toContain('Bal err')
    expect(defaultErrGroup?.displayLabel).not.toContain('⚠')
  })

  it('weights by available CNY balance without double-counting shared site wallets', () => {
    const overview = buildOverviewFixture()
    overview.sites[0].channels[1].snapshot = {
      channel_id: 2,
      site_key: 'https://relay-a.example.com',
      provider_type: 'new_api',
      status: 'ok',
      has_independent_limit: true,
      follows_site_balance: false,
      balance_cny: 50,
      effective_balance_cny: 50,
      remaining_percent: 25,
    }

    const result = buildUpstreamFlowData({
      overview,
      mode: 'balance',
      enabledOnly: true,
      locale: 'en-US',
    })

    expect(result.stages).toEqual(['upstream', 'channel', 'group'])
    const relayA = result.nodes.find(
      (node) => node.id === 'upstream:https://relay-a.example.com'
    )
    const relayB = result.nodes.find(
      (node) => node.id === 'upstream:https://relay-b.example.com'
    )
    const ch1 = result.nodes.find((node) => node.id === 'channel:1')
    const ch2 = result.nodes.find((node) => node.id === 'channel:2')

    expect(relayA?.value).toBeCloseTo(200, 6)
    expect(relayB?.value).toBeCloseTo(20, 6)
    expect(ch2?.value).toBeCloseTo(50, 6)
    expect(ch1?.value).toBeCloseTo(150, 6)
    expect(ch2?.displayLabel).toBe('Relay A Claude')
    expect(ch2?.balanceCny).toBe(50)
    expect(ch2?.remainingPercent).toBe(25)
  })

  it('highlights only matching paths and returns deduplicated models on topology selection', () => {
    const overview = buildOverviewFixture()

    const result = buildUpstreamFlowData({
      overview,
      mode: 'topology',
      enabledOnly: true,
      selection: {
        type: 'node',
        kind: 'upstream',
        id: 'upstream:https://relay-a.example.com',
      },
    })

    const relayA = result.nodes.find(
      (node) => node.id === 'upstream:https://relay-a.example.com'
    )
    const relayB = result.nodes.find(
      (node) => node.id === 'upstream:https://relay-b.example.com'
    )
    expect(relayA?.highlighted).toBe(true)
    expect(relayB?.dimmed).toBe(true)

    expect(result.selectionDetail).not.toBeNull()
    expect(result.selectionDetail?.channels.map((ch) => ch.channelId)).toEqual([
      2, 1,
    ])
    expect(result.selectionDetail?.groups).toEqual(['default', 'vip'])
    // gpt-4o is configured on both channel 1 and channel 2 -> channelCount 2 first.
    expect(result.selectionDetail?.models).toEqual([
      expect.objectContaining({ model: 'gpt-4o', channelCount: 2 }),
      expect.objectContaining({ model: 'claude-sonnet-4', channelCount: 1 }),
      expect.objectContaining({ model: 'gpt-4o-mini', channelCount: 1 }),
    ])
  })

  it('maps usage flow rows by channel_id into same-origin upstreams and supports optional top-N model column', () => {
    const overview = buildOverviewFixture()
    const flowRows: FlowQuotaDataItem[] = [
      {
        channel_id: 1,
        use_group: 'default',
        model_name: 'gpt-4o',
        count: 100,
        token_used: 50000,
        quota: 500000,
      },
      {
        channel_id: 2,
        use_group: 'vip',
        model_name: 'claude-sonnet-4',
        count: 40,
        token_used: 20000,
        quota: 300000,
      },
      {
        channel_id: 4,
        use_group: 'default',
        model_name: 'claude-opus-4',
        count: 10,
        token_used: 8000,
        quota: 200000,
      },
      {
        // Unmapped channel (e.g. deleted or without base_url) is skipped and counted.
        channel_id: 999,
        use_group: 'default',
        model_name: 'unknown-model',
        count: 50,
        token_used: 1000,
        quota: 100000,
      },
    ]

    const threeCol = buildUpstreamFlowData({
      overview,
      mode: 'quota',
      flowRows,
      showModelColumn: false,
      selection: {
        type: 'link',
        source: 'channel:1',
        target: 'group:default',
      },
    })

    expect(threeCol.stages).toEqual(['upstream', 'channel', 'group'])
    expect(threeCol.summary.unmappedFlowRowCount).toBe(1)
    expect(threeCol.summary.totalQuota).toBe(1_000_000)
    expect(threeCol.summary.totalRequests).toBe(150)
    expect(threeCol.selectionDetail?.kind).toBe('link')
    expect(threeCol.selectionDetail?.models).toEqual([
      expect.objectContaining({
        model: 'gpt-4o',
        quota: 500000,
        requests: 100,
        share: 1,
      }),
    ])

    const fourCol = buildUpstreamFlowData({
      overview,
      mode: 'requests',
      flowRows,
      showModelColumn: true,
      topModelLimit: 2,
      otherModelLabel: 'Other models',
    })

    expect(fourCol.stages).toEqual(['upstream', 'channel', 'group', 'model'])
    const modelIds = fourCol.nodes
      .filter((node) => node.kind === 'model')
      .map((node) => node.id)
    expect(modelIds).toContain('model:gpt-4o')
    expect(modelIds).toContain('model:claude-sonnet-4')
    expect(modelIds).toContain('model:__other__')
    expect(modelIds).not.toContain('model:claude-opus-4')
  })

  it('extracts node and link selections from VChart events and builds a valid sankey spec', () => {
    const overview = buildOverviewFixture()
    const data = buildUpstreamFlowData({ overview, mode: 'topology' })

    expect(
      upstreamFlowSelectionFromDatum(
        extractUpstreamFlowChartDatum({
          datum: {
            key: 'upstream:https://relay-a.example.com',
            kind: 'upstream',
          },
        })
      )
    ).toEqual({
      type: 'node',
      kind: 'upstream',
      id: 'upstream:https://relay-a.example.com',
    })

    expect(
      upstreamFlowSelectionFromDatum(
        extractUpstreamFlowChartDatum({
          item: {
            context: {
              data: [{ source: 'channel:1', target: 'group:default' }],
            },
          },
        })
      )
    ).toEqual({
      type: 'link',
      source: 'channel:1',
      target: 'group:default',
    })

    expect(
      upstreamFlowSelectionFromDatum(extractUpstreamFlowChartDatum({}))
    ).toBeUndefined()

    const range = computeUpstreamFlowRangeTimestamps('7d', 1_700_000_000_000)
    expect(range.end_timestamp - range.start_timestamp).toBe(7 * 24 * 3600)

    const spec = buildUpstreamFlowSankeySpec(data, 'Upstream Supply Topology', {
      upstream: 'Upstream Source',
      channel: 'Channel',
      group: 'Group',
      model: 'Model',
      channels: 'Channels',
      groups: 'Groups',
      upstreamSites: 'Upstream Sites',
      configuredModels: 'Configured models',
      upstreamRatio: 'Upstream ratio',
      groupRatio: 'Group Ratio',
      channelStatus: 'Status',
      enabled: 'Enabled',
      disabled: 'Disabled',
      manualDisabled: 'Manual disabled',
      autoDisabled: 'Auto-disabled',
      availability: 'Group availability',
      groupAvailable: 'Available',
      groupPartial: 'Partially available',
      groupUnavailable: 'Not available',
      availableRatio: (enabled, total) => `${enabled}/${total} available`,
      alerts: 'Alerts',
      lowBalanceBadge: 'Low upstream balance',
      queryErrorBadge: 'Balance error',
      errorShort: 'Error',
      unlimitedShort: 'Unlimited',
      groupLowBalanceAlert: (count) =>
        `Low upstream balance (${count} channel(s))`,
      groupQueryErrorAlert: (count) =>
        `Balance query failed (${count} channel(s))`,
      priorityWeight: 'Priority / Weight',
      balance: 'Upstream balance',
      channelBalance: 'Channel balance',
      groupBalancePool: 'Upstream balance pool',
      balanceIndependent: 'Channel cap',
      balanceShared: 'Shared site wallet',
      quota: 'Quota',
      tokens: 'Tokens',
      requests: 'Requests',
      share: 'Share',
      supplyLinks: 'Supply channels',
      formatQuota: (v) => `$${v}`,
      formatCny: (v) => (v == null ? '-' : `¥${v}`),
      formatBalance: () => 'Healthy',
      locale: 'en-US',
      theme: 'light',
    })
    expect(spec.type).toBe('sankey')
    expect(spec.emphasis).toEqual({ enable: false })
    expect(spec.data[0].values[0].nodes.length).toBe(data.nodes.length)
    expect(spec.data[0].values[0].links.length).toBe(data.links.length)
    expect(spec.node.style.cornerRadius).toBe(0)
    expect(spec.node.style.lineWidth).toBe(0)
    expect(spec.node.state.hover.lineWidth).toBe(0)
    expect(spec.node.state.selected.lineWidth).toBe(0)
    expect(spec.label.offset).toBe(6)

    // Rich label formatter renders distinct badge spans for disabled channels & alerted groups.
    const fullData = buildUpstreamFlowData({
      overview,
      mode: 'topology',
      enabledOnly: false,
    })
    const fullSpec = buildUpstreamFlowSankeySpec(
      fullData,
      'Upstream Supply Topology',
      {
        upstream: 'Upstream Source',
        channel: 'Channel',
        group: 'Group',
        model: 'Model',
        channels: 'Channels',
        groups: 'Groups',
        upstreamSites: 'Upstream Sites',
        configuredModels: 'Configured models',
        upstreamRatio: 'Upstream ratio',
        groupRatio: 'Group Ratio',
        channelStatus: 'Status',
        enabled: 'Enabled',
        disabled: 'Disabled',
        manualDisabled: 'Manual disabled',
        autoDisabled: 'Auto-disabled',
        availability: 'Group availability',
        groupAvailable: 'Available',
        groupPartial: 'Partially available',
        groupUnavailable: 'Not available',
        availableRatio: (enabled, total) => `${enabled}/${total} available`,
        alerts: 'Alerts',
        lowBalanceBadge: 'Low upstream balance',
        queryErrorBadge: 'Balance error',
        errorShort: 'Error',
        unlimitedShort: 'Unlimited',
        groupLowBalanceAlert: (count) =>
          `Low upstream balance (${count} channel(s))`,
        groupQueryErrorAlert: (count) =>
          `Balance query failed (${count} channel(s))`,
        priorityWeight: 'Priority / Weight',
        balance: 'Upstream balance',
        channelBalance: 'Channel balance',
        groupBalancePool: 'Upstream balance pool',
        balanceIndependent: 'Channel cap',
        balanceShared: 'Shared site wallet',
        quota: 'Quota',
        tokens: 'Tokens',
        requests: 'Requests',
        share: 'Share',
        supplyLinks: 'Supply channels',
        formatQuota: (v) => `$${v}`,
        formatCny: (v) => (v == null ? '-' : `¥${v}`),
        formatBalance: () => 'Healthy',
        locale: 'en-US',
        theme: 'light',
      },
      undefined,
      {
        channels: { 1: 1.125, 3: 0 },
        groups: { default: 0.75, backup: 0, vip: 1.25 },
      }
    )
    const manualChNode = fullSpec.data[0].values[0].nodes.find(
      (n: { key: string }) => n.key === 'channel:3'
    )
    const manualRich = fullSpec.label.formatMethod(
      manualChNode.name,
      manualChNode
    )
    expect(manualRich.type).toBe('rich')
    expect(manualRich.text[0].lineThrough).toBe(true)
    expect(manualRich.text[1].text.trim()).toBe('0x')
    expect(manualRich.text[1].lineThrough).toBeFalsy()
    expect(manualRich.text.at(-1).text).toContain('Manual disabled')
    expect(manualRich.text.at(-1).background).toBeTruthy()

    const unavailGroupNode = fullSpec.data[0].values[0].nodes.find(
      (n: { key: string }) => n.key === 'group:backup'
    )
    const unavailRich = fullSpec.label.formatMethod(
      unavailGroupNode.name,
      unavailGroupNode
    )
    expect(unavailRich.type).toBe('rich')
    expect(unavailRich.text[1].text.trim()).toBe('0x')
    expect(unavailRich.text.at(-1).text).toContain('Not available')
    expect(unavailRich.text.at(-1).background).toBe('#DC2626')

    const lowAlertGroupNode = fullSpec.data[0].values[0].nodes.find(
      (n: { key: string }) => n.key === 'group:default'
    )
    const lowAlertRich = fullSpec.label.formatMethod(
      lowAlertGroupNode.name,
      lowAlertGroupNode
    )
    expect(lowAlertRich.type).toBe('rich')
    expect(lowAlertRich.text[1].text.trim()).toBe('0.75x')
    expect(lowAlertRich.text.at(-1).text).toContain('Low upstream balance')
    const richTooltip = fullSpec.tooltip.mark.content
    const channelRatio = richTooltip.find(
      (entry: { key: string }) => entry.key === 'Upstream ratio'
    )
    const groupRatio = richTooltip.find(
      (entry: { key: string }) => entry.key === 'Group Ratio'
    )
    expect(channelRatio.visible(manualChNode)).toBe(true)
    expect(channelRatio.value(manualChNode)).toBe('0x')
    expect(channelRatio.visible(lowAlertGroupNode)).toBe(false)
    expect(groupRatio.visible(lowAlertGroupNode)).toBe(true)
    expect(groupRatio.value({ datum: [lowAlertGroupNode] })).toBe('0.75x')
    expect(groupRatio.visible(manualChNode)).toBe(false)
  })
})
