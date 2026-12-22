import { describe, expect, it } from 'vitest'

import type { FlowQuotaDataItem } from '@/features/dashboard/types'
import type { PricingData } from '@/features/pricing/types'

import {
  buildUpstreamFlowData,
  buildUpstreamFlowSankeySpec,
} from '../lib/upstream-flow'
import {
  EMPTY_UPSTREAM_FLOW_FILTERS,
  UNASSIGNED_VENDOR_KEY,
  buildUpstreamFlowFilterFacets,
  buildUpstreamFlowVendorCatalog,
  pruneIncompatibleModelFilters,
  resolveFlowModelVendor,
  resolveFlowModelVendorKey,
} from '../lib/upstream-flow-filters'
import type { UpstreamBalanceOverview } from '../types'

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
      low_sites: 0,
      error_sites: 0,
      unconfigured_sites: 0,
      ignored_sites: 0,
      total_channels: 4,
      limited_channels: 0,
      low_channels: 0,
      total_balance_cny: 300,
      total_balance_usd: 150,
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
            channel_name: 'Relay A OpenAI',
            channel_type: 1,
            channel_type_name: 'OpenAI',
            channel_status: 1,
            group: 'default,vip',
            models: 'gpt-4o,gpt-4o-mini,gemini-2.5-pro',
            weight: 2,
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
            channel_name: 'Relay A Claude Backup',
            channel_type: 14,
            channel_type_name: 'Anthropic',
            channel_status: 2,
            group: 'vip',
            models: 'claude-sonnet-4,custom-opaque-model',
            weight: 1,
            priority: 5,
            tag: '',
            base_url: 'https://relay-a.example.com/v1',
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
            channel_name: 'Relay A Qwen Cap',
            channel_type: 1,
            channel_type_name: 'OpenAI',
            channel_status: 1,
            group: 'default',
            models: 'qwen-max,gpt-4o',
            weight: 1,
            priority: 5,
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
              status: 'ok',
              has_independent_limit: true,
              follows_site_balance: false,
              balance_cny: 40,
              effective_balance_cny: 40,
              remaining_percent: 40,
            },
          },
        ],
      },
      {
        site_key: 'https://relay-b.example.org',
        display_name: 'Relay B',
        effective_provider: 'sub2api',
        inferred_provider: 'sub2api',
        effective_cny_rate: 2,
        custom_cny_rate: false,
        config: { name: 'Relay B', provider_type: 'sub2api' },
        effective_alert_enabled: true,
        enabled_channel_count: 1,
        limited_channel_count: 0,
        low_channel_count: 0,
        snapshot: {
          site_key: 'https://relay-b.example.org',
          provider_type: 'sub2api',
          status: 'ok',
          balance_cny: 100,
          balance_usd: 50,
          remaining_percent: 50,
          currency_rate: 2,
        },
        channels: [
          {
            channel_id: 4,
            channel_name: 'Relay B Claude',
            channel_type: 14,
            channel_type_name: 'Anthropic',
            channel_status: 1,
            group: 'vip',
            models: 'claude-sonnet-4,claude-opus-4',
            weight: 1,
            priority: 8,
            tag: '',
            base_url: 'https://relay-b.example.org/v1',
            is_multi_key: false,
            key_count: 1,
            effective_provider: 'sub2api',
            config: {},
            effective_alert_enabled: true,
            snapshot: {
              channel_id: 4,
              site_key: 'https://relay-b.example.org',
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

function buildPricingFixture(): PricingData {
  return {
    success: true,
    vendors: [
      { id: 1, name: 'Google', icon: 'Gemini.Color' },
      { id: 2, name: 'Alibaba', icon: 'Qwen.Color' },
      { id: 3, name: 'Anthropic', icon: 'Claude.Color' },
    ],
    data: [
      {
        id: 10,
        model_name: 'gemini-custom-proxy',
        vendor_id: 1,
        quota_type: 0,
        model_ratio: 1,
        completion_ratio: 1,
        enable_groups: ['default'],
      },
      {
        id: 11,
        model_name: 'claude-sonnet-4',
        vendor_id: 3,
        quota_type: 0,
        model_ratio: 1,
        completion_ratio: 1,
        enable_groups: ['vip'],
      },
    ],
    group_ratio: {},
    usable_group: {},
    supported_endpoint: {},
    auto_groups: [],
  }
}

describe('upstream-flow vendor resolution & cross-filters', () => {
  it('resolves pricing catalog vendors, reconciles fallback aliases, guards malformed payloads, and buckets unknown models', () => {
    const catalog = buildUpstreamFlowVendorCatalog(buildPricingFixture(), {
      vendors: ['Anthropic', 'Google', 'Alibaba'],
    })

    expect(resolveFlowModelVendor('gemini-custom-proxy', catalog)).toEqual({
      name: 'Google',
      icon: 'Gemini.Color',
    })
    // Fallback alias Gemini reconciles into existing catalog vendor Google.
    expect(resolveFlowModelVendor('gemini-2.5-pro', catalog)).toEqual({
      name: 'Google',
      icon: 'Gemini.Color',
    })
    // Fallback alias Qwen reconciles into existing catalog vendor Alibaba.
    expect(resolveFlowModelVendor('qwen-max', catalog)).toEqual({
      name: 'Alibaba',
      icon: 'Qwen.Color',
    })
    // Unknown opaque model falls back to UNASSIGNED_VENDOR_KEY.
    expect(resolveFlowModelVendor('custom-opaque-model', catalog)).toBeNull()
    expect(resolveFlowModelVendorKey('custom-opaque-model', catalog)).toBe(
      UNASSIGNED_VENDOR_KEY
    )

    // Non-array mock payloads do not throw.
    const emptyCatalog = buildUpstreamFlowVendorCatalog(
      { success: true, data: { unexpected: true } } as unknown as PricingData,
      undefined
    )
    expect(emptyCatalog.modelVendorMap.size).toBe(0)
    expect(emptyCatalog.vendorIconMap.size).toBe(0)
    expect(resolveFlowModelVendor('gpt-4o', emptyCatalog)?.name).toBe('OpenAI')
  })

  it('prunes incompatible selected models only when vendor filter is non-empty', () => {
    const catalog = buildUpstreamFlowVendorCatalog(buildPricingFixture())
    const models = ['gpt-4o', 'claude-sonnet-4', 'custom-opaque-model']

    expect(pruneIncompatibleModelFilters([], models, catalog)).toEqual(models)
    expect(
      pruneIncompatibleModelFilters(['Anthropic'], models, catalog)
    ).toEqual(['claude-sonnet-4'])
    expect(
      pruneIncompatibleModelFilters(
        ['OpenAI', UNASSIGNED_VENDOR_KEY],
        models,
        catalog
      )
    ).toEqual(['gpt-4o', 'custom-opaque-model'])
  })

  it('expands static topology to 4 stages on vendor/model filters, tracks model availability, preserves flow conservation, and drills down accurately', () => {
    const overview = buildOverviewFixture()
    const catalog = buildUpstreamFlowVendorCatalog(buildPricingFixture())

    // Filtering by custom-opaque-model alone expands to 4 columns; only disabled channel #2 remains -> group & model are unavailable.
    const opaqueOnly = buildUpstreamFlowData({
      overview,
      mode: 'topology',
      enabledOnly: false,
      vendorCatalog: catalog,
      filters: { models: ['custom-opaque-model'] },
    })
    expect(opaqueOnly.stages).toEqual(['upstream', 'channel', 'group', 'model'])
    expect(opaqueOnly.nodes.map((node) => node.id).sort()).toEqual([
      'channel:2',
      'group:vip',
      'model:custom-opaque-model',
      'upstream:https://relay-a.example.com',
    ])
    const vipNode = opaqueOnly.nodes.find((node) => node.id === 'group:vip')
    const opaqueModelNode = opaqueOnly.nodes.find(
      (node) => node.id === 'model:custom-opaque-model'
    )
    expect(vipNode?.groupAvailability).toBe('unavailable')
    expect(vipNode?.modelCount).toBe(1)
    expect(opaqueModelNode?.modelAvailability).toBe('unavailable')
    expect(opaqueOnly.matchedSiteKeys).toEqual(['https://relay-a.example.com'])

    // Filtering by Anthropic expands to 4 columns with all Anthropic models; claude-sonnet-4 has 1 enabled + 1 disabled channel -> partial.
    const anthropicAll = buildUpstreamFlowData({
      overview,
      mode: 'topology',
      enabledOnly: false,
      vendorCatalog: catalog,
      filters: { vendors: ['Anthropic'] },
    })
    expect(anthropicAll.stages).toEqual([
      'upstream',
      'channel',
      'group',
      'model',
    ])
    const sonnetNode = anthropicAll.nodes.find(
      (node) => node.id === 'model:claude-sonnet-4'
    )
    const opusNode = anthropicAll.nodes.find(
      (node) => node.id === 'model:claude-opus-4'
    )
    expect(sonnetNode?.modelAvailability).toBe('partial')
    expect(opusNode?.modelAvailability).toBe('available')

    // Exact flow conservation across all 4 stages (upstream -> channel -> group -> model).
    const assertConserved = (
      nodeId: string,
      links: typeof anthropicAll.links
    ) => {
      const inflow = links
        .filter((link) => link.target === nodeId)
        .reduce((sum, link) => sum + link.value, 0)
      const outflow = links
        .filter((link) => link.source === nodeId)
        .reduce((sum, link) => sum + link.value, 0)
      expect(inflow).toBeCloseTo(outflow, 6)
    }
    assertConserved('channel:2', anthropicAll.links)
    assertConserved('channel:4', anthropicAll.links)
    assertConserved('group:vip', anthropicAll.links)

    // Clicking a 4th-column model node drills down to only that model and its exact sites/channels.
    const opusDrilldown = buildUpstreamFlowData({
      overview,
      mode: 'topology',
      enabledOnly: false,
      vendorCatalog: catalog,
      filters: { vendors: ['Anthropic'] },
      selection: {
        type: 'node',
        kind: 'model',
        id: 'model:claude-opus-4',
      },
    })
    expect(opusDrilldown.selectionDetail?.modelAvailability).toBe('available')
    expect(
      opusDrilldown.selectionDetail?.models.map((item) => item.model)
    ).toEqual(['claude-opus-4'])
    expect(
      opusDrilldown.selectionDetail?.channels.map((item) => item.channelId)
    ).toEqual([4])

    // Clicking a group -> model link drills down to only that model.
    const sonnetLinkDrilldown = buildUpstreamFlowData({
      overview,
      mode: 'topology',
      enabledOnly: false,
      vendorCatalog: catalog,
      filters: { vendors: ['Anthropic'] },
      selection: {
        type: 'link',
        source: 'group:vip',
        target: 'model:claude-sonnet-4',
      },
    })
    expect(
      sonnetLinkDrilldown.selectionDetail?.models.map((item) => item.model)
    ).toEqual(['claude-sonnet-4'])
    expect(
      sonnetLinkDrilldown.selectionDetail?.channels.map(
        (item) => item.channelId
      )
    ).toEqual([2, 4])

    // Filtering by OpenAI scopes upstream node selectionDetail.models to OpenAI models only.
    const openaiOnRelayA = buildUpstreamFlowData({
      overview,
      mode: 'topology',
      enabledOnly: true,
      vendorCatalog: catalog,
      filters: { vendors: ['OpenAI'] },
      selection: {
        type: 'node',
        kind: 'upstream',
        id: 'upstream:https://relay-a.example.com',
      },
    })
    expect(openaiOnRelayA.stages).toEqual([
      'upstream',
      'channel',
      'group',
      'model',
    ])
    expect(
      openaiOnRelayA.selectionDetail?.models.map((item) => item.model)
    ).toEqual(['gpt-4o', 'gpt-4o-mini'])
    // Flow conservation in 4-column OpenAI topology.
    assertConserved('channel:1', openaiOnRelayA.links)
    assertConserved('channel:3', openaiOnRelayA.links)
    assertConserved('group:default', openaiOnRelayA.links)
    assertConserved('group:vip', openaiOnRelayA.links)
  })

  it('redistributes shared site wallets across matching channels in balance mode without double-counting and conserves 4-stage flow', () => {
    const overview = buildOverviewFixture()
    const catalog = buildUpstreamFlowVendorCatalog(buildPricingFixture())

    const gpt4oBalance = buildUpstreamFlowData({
      overview,
      mode: 'balance',
      enabledOnly: true,
      vendorCatalog: catalog,
      filters: { models: ['gpt-4o'] },
    })

    // Relay A site balance is 200; channel #3 has independent cap 40 -> channel #1 gets remaining 160.
    expect(gpt4oBalance.stages).toEqual([
      'upstream',
      'channel',
      'group',
      'model',
    ])
    const relayA = gpt4oBalance.nodes.find(
      (node) => node.id === 'upstream:https://relay-a.example.com'
    )
    const ch1 = gpt4oBalance.nodes.find((node) => node.id === 'channel:1')
    const ch3 = gpt4oBalance.nodes.find((node) => node.id === 'channel:3')
    const gpt4oModel = gpt4oBalance.nodes.find(
      (node) => node.id === 'model:gpt-4o'
    )
    expect(relayA?.value).toBeCloseTo(200, 6)
    expect(ch1?.value).toBeCloseTo(160, 6)
    expect(ch3?.value).toBeCloseTo(40, 6)
    expect(gpt4oModel?.value).toBeCloseTo(200, 6)
    expect(gpt4oBalance.matchedSiteKeys).toEqual([
      'https://relay-a.example.com',
    ])
  })

  it('auto-expands usage mode to 4 stages without topModelLimit truncation when filtered, while capping unfiltered views', () => {
    const overview = buildOverviewFixture()
    const catalog = buildUpstreamFlowVendorCatalog(buildPricingFixture())
    const flowRows: FlowQuotaDataItem[] = [
      {
        channel_id: 1,
        use_group: 'default',
        model_name: 'gpt-4o',
        count: 50,
        token_used: 10000,
        quota: 900000,
      },
      {
        channel_id: 1,
        use_group: 'vip',
        model_name: 'gpt-4o-mini',
        count: 40,
        token_used: 8000,
        quota: 200000,
      },
      {
        channel_id: 1,
        use_group: 'vip',
        model_name: 'gemini-2.5-pro',
        count: 30,
        token_used: 6000,
        quota: 150000,
      },
      {
        channel_id: 4,
        use_group: 'vip',
        model_name: 'claude-sonnet-4',
        count: 20,
        token_used: 5000,
        quota: 800000,
      },
    ]

    // Filtered by OpenAI with showModelColumn=false and topModelLimit=1 still expands ALL OpenAI models.
    const filtered = buildUpstreamFlowData({
      overview,
      mode: 'quota',
      flowRows,
      showModelColumn: false,
      topModelLimit: 1,
      otherModelLabel: 'Other models',
      vendorCatalog: catalog,
      filters: {
        vendors: ['OpenAI'],
      },
    })

    expect(filtered.stages).toEqual(['upstream', 'channel', 'group', 'model'])
    expect(filtered.summary.totalQuota).toBe(1100000)
    expect(filtered.matchedSiteKeys).toEqual(['https://relay-a.example.com'])
    expect(
      filtered.nodes
        .filter((node) => node.kind === 'model')
        .map((node) => node.id)
        .sort()
    ).toEqual(['model:gpt-4o', 'model:gpt-4o-mini'])

    // Unfiltered usage mode with showModelColumn=true still applies topModelLimit and folds remaining models.
    const unfiltered = buildUpstreamFlowData({
      overview,
      mode: 'quota',
      flowRows,
      showModelColumn: true,
      topModelLimit: 1,
      otherModelLabel: 'Other models',
      vendorCatalog: catalog,
    })
    expect(
      unfiltered.nodes
        .filter((node) => node.kind === 'model')
        .map((node) => node.id)
        .sort()
    ).toEqual(['model:__other__', 'model:gpt-4o'])
  })

  it('builds vendor/model facet counts, honors vendor order, preserves zero-match selections, and sums usage metrics', () => {
    const overview = buildOverviewFixture()
    const catalog = buildUpstreamFlowVendorCatalog(buildPricingFixture(), {
      vendors: ['Anthropic', 'Google', 'Alibaba'],
    })

    const staticFacets = buildUpstreamFlowFilterFacets({
      sites: overview.sites,
      mode: 'topology',
      enabledOnly: false,
      catalog,
      unassignedVendorLabel: 'Unassigned',
      filters: {
        ...EMPTY_UPSTREAM_FLOW_FILTERS,
        models: ['non-existent-selected-model'],
      },
    })

    // Vendors ordered by pricing_filter_order first, then unordered alphabetically, with Unassigned last.
    expect(staticFacets.vendors.map((item) => item.value)).toEqual([
      'Anthropic',
      'Google',
      'Alibaba',
      'OpenAI',
      UNASSIGNED_VENDOR_KEY,
    ])
    const anthropic = staticFacets.vendors.find(
      (item) => item.value === 'Anthropic'
    )
    expect(anthropic?.enabledChannelCount).toBe(1)
    expect(anthropic?.channelCount).toBe(2)
    expect(anthropic?.modelCount).toBe(2)

    // Selected model with 0 matching channels remains visible so user can uncheck it.
    const ghost = staticFacets.models.find(
      (item) => item.value === 'non-existent-selected-model'
    )
    expect(ghost).toMatchObject({
      enabledChannelCount: 0,
      channelCount: 0,
      statusTone: 'neutral',
    })

    // Usage mode accumulates quota per facet option and scopes models to selected vendors.
    const usageFacets = buildUpstreamFlowFilterFacets({
      sites: overview.sites,
      mode: 'quota',
      catalog,
      unassignedVendorLabel: 'Unassigned',
      filters: {
        ...EMPTY_UPSTREAM_FLOW_FILTERS,
        vendors: ['Anthropic'],
      },
      flowRows: [
        {
          channel_id: 1,
          use_group: 'default',
          model_name: 'gpt-4o',
          count: 10,
          token_used: 1000,
          quota: 100,
        },
        {
          channel_id: 4,
          use_group: 'vip',
          model_name: 'claude-sonnet-4',
          count: 20,
          token_used: 2000,
          quota: 500,
        },
      ],
    })
    expect(usageFacets.models.map((item) => item.value)).toEqual([
      'claude-sonnet-4',
    ])
    expect(usageFacets.models[0]?.usageValue).toBe(500)
    // Vendor facet ignores active vendor filter so user can switch/add OpenAI.
    expect(usageFacets.vendors.map((item) => item.value)).toEqual([
      'Anthropic',
      'OpenAI',
    ])
  })

  it('focuses group and channel subgraphs in 4 stages with flow conservation, composes with vendor/model filters, and scopes facets', () => {
    const overview = buildOverviewFixture()
    const catalog = buildUpstreamFlowVendorCatalog(buildPricingFixture())

    // Group focus (vip) isolates to vip and expands to 4 columns with all matching models.
    const vipFocused = buildUpstreamFlowData({
      overview,
      mode: 'topology',
      enabledOnly: false,
      vendorCatalog: catalog,
      filters: { groups: ['vip'] },
    })
    expect(vipFocused.stages).toEqual(['upstream', 'channel', 'group', 'model'])
    expect(
      vipFocused.nodes.filter((n) => n.kind === 'group').map((n) => n.id)
    ).toEqual(['group:vip'])
    expect(
      vipFocused.nodes
        .filter((n) => n.kind === 'model')
        .map((n) => n.id)
        .sort()
    ).toEqual([
      'model:claude-opus-4',
      'model:claude-sonnet-4',
      'model:custom-opaque-model',
      'model:gemini-2.5-pro',
      'model:gpt-4o',
      'model:gpt-4o-mini',
    ])
    const vipIn = vipFocused.links
      .filter((link) => link.target === 'group:vip')
      .reduce((sum, link) => sum + link.value, 0)
    const vipOut = vipFocused.links
      .filter((link) => link.source === 'group:vip')
      .reduce((sum, link) => sum + link.value, 0)
    expect(vipIn).toBeCloseTo(vipOut, 6)

    // Channel focus (channel 1 serves default & vip) reverse-infers ALL peer channels serving default or vip.
    const ch1Inferred = buildUpstreamFlowData({
      overview,
      mode: 'topology',
      enabledOnly: false,
      vendorCatalog: catalog,
      filters: { channelIds: [1] },
      selection: { type: 'node', kind: 'channel', id: 'channel:1' },
    })
    expect(ch1Inferred.stages).toEqual([
      'upstream',
      'channel',
      'group',
      'model',
    ])
    expect(ch1Inferred.hasPeerContext).toBe(true)
    expect(
      ch1Inferred.nodes
        .filter((n) => n.kind === 'channel')
        .map((n) => n.id)
        .sort()
    ).toEqual(['channel:1', 'channel:2', 'channel:3', 'channel:4'])
    expect(
      ch1Inferred.nodes
        .filter((n) => n.kind === 'group')
        .map((n) => n.id)
        .sort()
    ).toEqual(['group:default', 'group:vip'])
    expect(
      ch1Inferred.nodes.find((n) => n.id === 'channel:1')?.highlighted
    ).toBe(true)
    expect(ch1Inferred.nodes.find((n) => n.id === 'channel:4')?.dimmed).toBe(
      true
    )
    const ch1In = ch1Inferred.links
      .filter((link) => link.target === 'channel:1')
      .reduce((sum, link) => sum + link.value, 0)
    const ch1Out = ch1Inferred.links
      .filter((link) => link.source === 'channel:1')
      .reduce((sum, link) => sum + link.value, 0)
    expect(ch1In).toBeCloseTo(ch1Out, 6)

    // Verify peer context uses higher dimmed opacity than standard dimming.
    const stubLabels = {
      upstream: 'Upstream',
      channel: 'Channel',
      group: 'Group',
      model: 'Model',
      channels: 'Channels',
      groups: 'Groups',
      upstreamSites: 'Sites',
      configuredModels: 'Models',
      upstreamRatio: 'Ratio',
      groupRatio: 'Group Ratio',
      channelStatus: 'Status',
      enabled: 'Enabled',
      disabled: 'Disabled',
      manualDisabled: 'Manual',
      autoDisabled: 'Auto',
      availability: 'Availability',
      groupAvailable: 'Available',
      groupPartial: 'Partial',
      groupUnavailable: 'Unavailable',
      availableRatio: (e: number, t: number) => `${e}/${t}`,
      alerts: 'Alerts',
      lowBalanceBadge: 'Low',
      queryErrorBadge: 'Err',
      errorShort: 'Err',
      unlimitedShort: 'Inf',
      groupLowBalanceAlert: (c: number) => `${c}`,
      groupQueryErrorAlert: (c: number) => `${c}`,
      priorityWeight: 'P/W',
      balance: 'Balance',
      channelBalance: 'Balance',
      groupBalancePool: 'Pool',
      balanceIndependent: 'Indep',
      balanceShared: 'Shared',
      quota: 'Quota',
      tokens: 'Tokens',
      requests: 'Requests',
      share: 'Share',
      supplyLinks: 'Links',
      formatQuota: (v: number) => String(v),
      formatCny: (v: number | null | undefined) => String(v ?? ''),
      formatBalance: () => '',
      theme: 'light' as const,
    }
    const peerSpec = buildUpstreamFlowSankeySpec(
      ch1Inferred,
      'Peer View',
      stubLabels
    )
    expect(peerSpec.node.style.fillOpacity({ dimmed: true })).toBe(0.65)
    expect(peerSpec.link.style.fillOpacity({ dimmed: true })).toBe(0.12)

    const standardDimData = buildUpstreamFlowData({
      overview,
      mode: 'topology',
      enabledOnly: false,
      vendorCatalog: catalog,
      selection: { type: 'node', kind: 'channel', id: 'channel:1' },
    })
    expect(standardDimData.hasPeerContext).toBe(false)
    const stdSpec = buildUpstreamFlowSankeySpec(
      standardDimData,
      'Standard View',
      stubLabels
    )
    expect(stdSpec.node.style.fillOpacity({ dimmed: true })).toBe(0.16)
    expect(stdSpec.link.style.fillOpacity({ dimmed: true })).toBe(0.025)

    // Channel 1 + vendor OpenAI pulls in Channel 1 and OpenAI peer Channel 3 (default), excluding Channel 2 & 4.
    const ch1OpenAiBalance = buildUpstreamFlowData({
      overview,
      mode: 'balance',
      enabledOnly: true,
      vendorCatalog: catalog,
      filters: { channelIds: [1], vendors: ['OpenAI'] },
    })
    expect(ch1OpenAiBalance.stages).toEqual([
      'upstream',
      'channel',
      'group',
      'model',
    ])
    expect(ch1OpenAiBalance.hasPeerContext).toBe(true)
    expect(
      ch1OpenAiBalance.nodes
        .filter((n) => n.kind === 'channel')
        .map((n) => n.id)
        .sort()
    ).toEqual(['channel:1', 'channel:3'])
    expect(
      ch1OpenAiBalance.nodes
        .filter((n) => n.kind === 'model')
        .map((n) => n.id)
        .sort()
    ).toEqual(['model:gpt-4o', 'model:gpt-4o-mini'])

    // Channel 1 + group vip narrows reverse inference strictly to vip peers (excludes default-only channel 3).
    const ch1Vip = buildUpstreamFlowData({
      overview,
      mode: 'topology',
      enabledOnly: false,
      vendorCatalog: catalog,
      filters: { channelIds: [1], groups: ['vip'] },
    })
    expect(
      ch1Vip.nodes
        .filter((n) => n.kind === 'channel')
        .map((n) => n.id)
        .sort()
    ).toEqual(['channel:1', 'channel:2', 'channel:4'])
    expect(
      ch1Vip.nodes.filter((n) => n.kind === 'group').map((n) => n.id)
    ).toEqual(['group:vip'])

    // Channel with zero configured models stays 3 columns cleanly without empty links or NaN.
    const zeroModelOverview = buildOverviewFixture()
    zeroModelOverview.sites[0].channels[0].models = ''
    zeroModelOverview.sites[0].channels[2].models = ''
    zeroModelOverview.sites[0].channels[1].models = ''
    zeroModelOverview.sites[1].channels[0].models = ''
    const emptyModelsFocused = buildUpstreamFlowData({
      overview: zeroModelOverview,
      mode: 'topology',
      enabledOnly: true,
      vendorCatalog: catalog,
      filters: { channelIds: [1] },
    })
    expect(emptyModelsFocused.stages).toEqual(['upstream', 'channel', 'group'])
    expect(emptyModelsFocused.links.length).toBeGreaterThan(0)
    for (const link of emptyModelsFocused.links) {
      expect(Number.isFinite(link.value)).toBe(true)
    }

    // Usage mode with channel focus reverse-infers default & vip, pulling in peer channel 4 in vip without topModelLimit truncation.
    const usageChannelFocused = buildUpstreamFlowData({
      overview,
      mode: 'quota',
      showModelColumn: false,
      topModelLimit: 1,
      otherModelLabel: 'Other models',
      vendorCatalog: catalog,
      filters: { channelIds: [1] },
      flowRows: [
        {
          channel_id: 1,
          use_group: 'vip',
          model_name: 'gpt-4o',
          count: 10,
          token_used: 1000,
          quota: 100,
        },
        {
          channel_id: 4,
          use_group: 'vip',
          model_name: 'claude-sonnet-4',
          count: 20,
          token_used: 2000,
          quota: 500,
        },
        {
          channel_id: 1,
          use_group: 'default',
          model_name: 'gemini-2.5-pro',
          count: 30,
          token_used: 3000,
          quota: 900,
        },
      ],
    })
    expect(usageChannelFocused.hasPeerContext).toBe(true)
    expect(
      usageChannelFocused.nodes
        .filter((n) => n.kind === 'channel')
        .map((n) => n.id)
        .sort()
    ).toEqual(['channel:1', 'channel:4'])
    expect(
      usageChannelFocused.nodes
        .filter((n) => n.kind === 'model')
        .map((n) => n.id)
        .sort()
    ).toEqual(['model:claude-sonnet-4', 'model:gemini-2.5-pro', 'model:gpt-4o'])

    // Usage mode with group focus auto-expands column 4 without topModelLimit truncation.
    const usageGroupFocused = buildUpstreamFlowData({
      overview,
      mode: 'quota',
      showModelColumn: false,
      topModelLimit: 1,
      otherModelLabel: 'Other models',
      vendorCatalog: catalog,
      filters: { groups: ['vip'] },
      flowRows: [
        {
          channel_id: 1,
          use_group: 'vip',
          model_name: 'gpt-4o',
          count: 10,
          token_used: 1000,
          quota: 100,
        },
        {
          channel_id: 4,
          use_group: 'vip',
          model_name: 'claude-sonnet-4',
          count: 20,
          token_used: 2000,
          quota: 500,
        },
        {
          channel_id: 1,
          use_group: 'default',
          model_name: 'gemini-2.5-pro',
          count: 30,
          token_used: 3000,
          quota: 900,
        },
      ],
    })
    expect(usageGroupFocused.stages).toEqual([
      'upstream',
      'channel',
      'group',
      'model',
    ])
    expect(
      usageGroupFocused.nodes
        .filter((n) => n.kind === 'model')
        .map((n) => n.id)
        .sort()
    ).toEqual(['model:claude-sonnet-4', 'model:gpt-4o'])

    // Facets scope vendors and models to the focused channel/group.
    const scopedFacets = buildUpstreamFlowFilterFacets({
      sites: overview.sites,
      mode: 'topology',
      enabledOnly: false,
      catalog,
      unassignedVendorLabel: 'Unassigned',
      filters: {
        ...EMPTY_UPSTREAM_FLOW_FILTERS,
        channelIds: [3],
      },
    })
    expect(scopedFacets.vendors.map((v) => v.value)).toEqual([
      'Alibaba',
      'OpenAI',
    ])
    expect(scopedFacets.models.map((m) => m.value)).toEqual([
      'gpt-4o',
      'qwen-max',
    ])
  })
})
