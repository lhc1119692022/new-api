import { formatChannelRatio } from '@/features/channels/lib/channel-ratio'
import type { FlowQuotaDataItem } from '@/features/dashboard/types'
import { MINT_GREEN } from '@/lib/colors'
import { formatNumber } from '@/lib/format'

import type {
  UpstreamBalanceChannelView,
  UpstreamBalanceOverview,
  UpstreamBalanceSiteView,
  UpstreamBalanceStatus,
} from '../types'
import {
  isChannelEnabled,
  parseChannelGroups,
  parseChannelModels,
  resolveFlowModelVendorKey,
  type UpstreamFlowFilters,
  type UpstreamFlowVendorCatalog,
} from './upstream-flow-filters'

export { isChannelEnabled, parseChannelGroups, parseChannelModels }

export type UpstreamFlowWeightMode =
  | 'topology'
  | 'balance'
  | 'requests'
  | 'tokens'
  | 'quota'

export type UpstreamFlowTimeRange = '24h' | '7d' | '30d'

export type UpstreamFlowStage = 'upstream' | 'channel' | 'group' | 'model'

export type UpstreamFlowThemeMode = 'light' | 'dark'

export type UpstreamChannelBalanceSource =
  | 'independent'
  | 'follows_site'
  | 'unconfigured'

export type UpstreamChannelAvailability =
  | 'available'
  | 'manually_disabled'
  | 'auto_disabled'

export type UpstreamGroupAvailability = 'available' | 'partial' | 'unavailable'

export type UpstreamFlowSelection =
  | {
      type: 'node'
      kind: UpstreamFlowStage
      id: string
    }
  | {
      type: 'link'
      source: string
      target: string
    }
  | {
      type: 'group_status'
      status: 'partial' | 'unavailable'
    }

export interface UpstreamFlowNode {
  id: string
  label: string
  displayLabel: string
  kind: UpstreamFlowStage
  value: number
  share: number
  color: string
  highlighted?: boolean
  dimmed?: boolean
  siteKey?: string
  siteName?: string
  channelId?: number
  channelStatus?: number
  channelAvailability?: UpstreamChannelAvailability
  groupAvailability?: UpstreamGroupAvailability
  modelAvailability?: UpstreamGroupAvailability
  channelTypeName?: string
  balanceStatus?: UpstreamBalanceStatus
  balanceSource?: UpstreamChannelBalanceSource
  balanceCny?: number | null
  balanceUsd?: number | null
  remainingPercent?: number | null
  hasBalanceAlert?: boolean
  hasLowBalanceAlert?: boolean
  hasQueryErrorAlert?: boolean
  lowBalanceChannelCount?: number
  queryErrorChannelCount?: number
  autoDisabledChannelCount?: number
  manualDisabledChannelCount?: number
  channelCount: number
  enabledChannelCount?: number
  siteCount?: number
  groupCount?: number
  modelCount?: number
  weight?: number
  priority?: number
  quota: number
  tokens: number
  requests: number
}

export interface UpstreamFlowLink {
  source: string
  target: string
  sourceLabel: string
  targetLabel: string
  sourceKind: UpstreamFlowStage
  targetKind: UpstreamFlowStage
  value: number
  share: number
  color: string
  linkColor: string
  hoverColor: string
  linkAlpha: number
  zIndex: number
  highlighted?: boolean
  dimmed?: boolean
  isDisabledLink?: boolean
  channelCount: number
  quota: number
  tokens: number
  requests: number
}

export interface UpstreamFlowModelDetail {
  model: string
  channelCount: number
  quota: number
  tokens: number
  requests: number
  value: number
  share: number
}

export interface UpstreamFlowSiteSummaryItem {
  id: string
  siteKey: string
  displayName: string
  status: UpstreamBalanceStatus
  balanceCny?: number | null
  balanceUsd?: number | null
  remainingPercent?: number | null
}

export interface UpstreamFlowGroupSummaryItem {
  id: string
  name: string
  availability: UpstreamGroupAvailability
  enabledChannelCount: number
  channelCount: number
  autoDisabledChannelCount: number
  manualDisabledChannelCount: number
  hasLowBalanceAlert: boolean
  hasQueryErrorAlert: boolean
}

export interface UpstreamFlowChannelSummaryItem {
  channelId: number
  channelName: string
  siteName: string
  status: number
  balanceStatus: UpstreamBalanceStatus
  balanceSource: UpstreamChannelBalanceSource
  balanceCny?: number | null
  remainingPercent?: number | null
  groups: string[]
  modelCount: number
  weight: number
  priority: number
}

export interface UpstreamFlowSelectionDetail {
  selection: UpstreamFlowSelection
  title: string
  kind: UpstreamFlowStage | 'link'
  subtitle?: string
  balanceStatus?: UpstreamBalanceStatus
  balanceCny?: number | null
  balanceUsd?: number | null
  remainingPercent?: number | null
  groupAvailability?: UpstreamGroupAvailability
  modelAvailability?: UpstreamGroupAvailability
  hasLowBalanceAlert?: boolean
  hasQueryErrorAlert?: boolean
  lowBalanceChannelCount?: number
  queryErrorChannelCount?: number
  sites: UpstreamFlowSiteSummaryItem[]
  channels: UpstreamFlowChannelSummaryItem[]
  groups: string[]
  models: UpstreamFlowModelDetail[]
  totalQuota: number
  totalTokens: number
  totalRequests: number
  value: number
  share: number
}

export interface UpstreamFlowSummary {
  siteCount: number
  channelCount: number
  availableChannelCount: number
  disabledChannelCount: number
  autoDisabledChannelCount: number
  groupCount: number
  availableGroupCount: number
  partialGroupCount: number
  unavailableGroupCount: number
  modelCount: number
  alertSiteCount: number
  totalQuota: number
  totalTokens: number
  totalRequests: number
  unmappedFlowRowCount: number
}

export interface UpstreamFlowBuildResult {
  mode: UpstreamFlowWeightMode
  stages: UpstreamFlowStage[]
  nodes: UpstreamFlowNode[]
  links: UpstreamFlowLink[]
  summary: UpstreamFlowSummary
  selectionDetail: UpstreamFlowSelectionDetail | null
  alertSites: UpstreamFlowSiteSummaryItem[]
  partialGroups: UpstreamFlowGroupSummaryItem[]
  unavailableGroups: UpstreamFlowGroupSummaryItem[]
  matchedSiteKeys: string[]
  hasPeerContext?: boolean
}

export interface UpstreamFlowNodeLabelStrings {
  lowBadge?: string
  errorLabel?: string
  unlimitedLabel?: string
  capPrefix?: string
  disabledSuffix?: string
  manualDisabledLabel?: string
  autoDisabledLabel?: string
  unavailableLabel?: string
  availableRatioSuffix?: string
  lowBalanceBadge?: string
  queryErrorBadge?: string
  partialGroupsTitle?: string
  unavailableGroupsTitle?: string
}

export interface UpstreamFlowBuildParams {
  overview: UpstreamBalanceOverview
  sites?: UpstreamBalanceSiteView[]
  mode: UpstreamFlowWeightMode
  flowRows?: FlowQuotaDataItem[]
  enabledOnly?: boolean
  showModelColumn?: boolean
  topModelLimit?: number
  otherModelLabel?: string
  selection?: UpstreamFlowSelection
  theme?: UpstreamFlowThemeMode
  locale?: string
  nodeLabels?: UpstreamFlowNodeLabelStrings
  palette?: readonly string[]
  filters?: Partial<UpstreamFlowFilters>
  vendorCatalog?: UpstreamFlowVendorCatalog
}

export interface UpstreamFlowSankeyLabels {
  upstream: string
  channel: string
  group: string
  model: string
  channels: string
  groups: string
  upstreamSites: string
  configuredModels: string
  upstreamRatio: string
  groupRatio: string
  channelStatus: string
  enabled: string
  disabled: string
  manualDisabled: string
  autoDisabled: string
  availability: string
  modelAvailability?: string
  groupAvailable: string
  groupPartial: string
  groupUnavailable: string
  availableRatio: (enabled: number, total: number) => string
  alerts: string
  lowBalanceBadge: string
  queryErrorBadge: string
  errorShort: string
  unlimitedShort: string
  groupLowBalanceAlert: (count: number) => string
  groupQueryErrorAlert: (count: number) => string
  priorityWeight: string
  balance: string
  channelBalance: string
  groupBalancePool: string
  balanceIndependent: string
  balanceShared: string
  quota: string
  tokens: string
  requests: string
  share: string
  supplyLinks: string
  formatQuota: (value: number) => string
  formatCny: (value: number | null | undefined) => string
  formatBalance: (
    status: UpstreamBalanceStatus | undefined,
    balanceCny: number | null | undefined,
    remainingPercent: number | null | undefined
  ) => string
  locale?: string
  theme?: UpstreamFlowThemeMode
}

const CHANNEL_STATUS_AUTO_DISABLED = 3
const DEFAULT_TOP_MODEL_LIMIT = 15
const OTHER_MODEL_NODE_ID = 'model:__other__'
const DEFAULT_NODE_COLOR = '#3B8BFF'
const DEFAULT_LABEL_COLOR = '#475569'

// High-luminance cool/fresh screen palettes strictly partitioned away from
// warm traffic-light warning amber and danger crimson so alerts pop immediately.
export const UPSTREAM_FLOW_LIGHT_PALETTE = [
  MINT_GREEN,
  '#2490FF', // electric azure
  '#8B5CF6', // luminous neon violet
  '#00BCEB', // glacier cyan
  '#14C374', // vivid spring emerald
  '#5B6CFF', // luminous cobalt indigo
  '#A855F7', // bright amethyst purple
  '#0FB5AE', // crisp luminous teal
] as const

export const UPSTREAM_FLOW_DARK_PALETTE = [
  MINT_GREEN,
  '#57B2FF',
  '#A78BFA',
  '#36DCFF',
  '#34E391',
  '#8190FF',
  '#C084FC',
  '#2DD4BF',
] as const

export const UPSTREAM_FLOW_SEMANTIC_COLORS = {
  light: {
    low: '#EA7A00',
    partial: '#EA7A00',
    error: '#DC2626',
    unavailable: '#DC2626',
    unconfigured: '#94A3B8',
    disabled: '#64748B',
    nodeStroke: 'rgba(255, 255, 255, 0.9)',
  },
  dark: {
    low: '#F59E0B',
    partial: '#F59E0B',
    error: '#EF4444',
    unavailable: '#EF4444',
    unconfigured: '#64748B',
    disabled: '#64748B',
    nodeStroke: 'rgba(15, 23, 42, 0.65)',
  },
} as const

const UPSTREAM_FLOW_STAGES = new Set<UpstreamFlowStage>([
  'upstream',
  'channel',
  'group',
  'model',
])

const TIME_RANGE_SECONDS: Record<UpstreamFlowTimeRange, number> = {
  '24h': 24 * 3600,
  '7d': 7 * 24 * 3600,
  '30d': 30 * 24 * 3600,
}

interface StageNodeRef {
  id: string
  label: string
  kind: UpstreamFlowStage
}

interface IndexedChannel {
  site: UpstreamBalanceSiteView
  channel: UpstreamBalanceChannelView
  channelLabel: string
  groups: string[]
  models: string[]
  effectiveBalanceStatus: UpstreamBalanceStatus
  effectiveBalanceSource: UpstreamChannelBalanceSource
  effectiveBalanceCny: number | null
  effectiveBalanceUsd: number | null
  effectiveRemainingPercent: number | null
}

interface PreparedPathRecord {
  nodes: StageNodeRef[]
  value: number
  quota: number
  tokens: number
  requests: number
  site: UpstreamBalanceSiteView
  channel: UpstreamBalanceChannelView
  indexed: IndexedChannel
  channelLabel: string
  group: string
  models: string[]
  rawModelName?: string
}

function finiteNumber(value: unknown): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

export function getChannelAvailability(
  status: number
): UpstreamChannelAvailability {
  if (isChannelEnabled(status)) return 'available'
  if (status === CHANNEL_STATUS_AUTO_DISABLED) return 'auto_disabled'
  return 'manually_disabled'
}

export function computeUpstreamFlowRangeTimestamps(
  range: UpstreamFlowTimeRange,
  anchorMs: number
): { start_timestamp: number; end_timestamp: number } {
  const endTimestamp = Math.floor(anchorMs / 1000)
  const spanSeconds = TIME_RANGE_SECONDS[range]
  return {
    start_timestamp: Math.max(0, endTimestamp - spanSeconds),
    end_timestamp: endTimestamp,
  }
}

export function isSameUpstreamFlowSelection(
  a: UpstreamFlowSelection | undefined,
  b: UpstreamFlowSelection | undefined
): boolean {
  if (!a || !b || a.type !== b.type) return false
  if (a.type === 'node' && b.type === 'node') {
    return a.kind === b.kind && a.id === b.id
  }
  if (a.type === 'link' && b.type === 'link') {
    return a.source === b.source && a.target === b.target
  }
  if (a.type === 'group_status' && b.type === 'group_status') {
    return a.status === b.status
  }
  return false
}

export function upstreamNodeId(siteKey: string): string {
  return `upstream:${siteKey}`
}

export function parseChannelNodeId(id: string): number | null {
  if (!id.startsWith('channel:')) return null
  const parsed = Number(id.slice('channel:'.length))
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null
}

export function parseGroupNodeId(id: string): string | null {
  if (!id.startsWith('group:')) return null
  const groupName = id.slice('group:'.length)
  return groupName.length > 0 ? groupName : null
}

function channelNodeId(channelId: number): string {
  return `channel:${channelId}`
}

function groupNodeId(groupName: string): string {
  return `group:${groupName}`
}

function modelNodeId(modelName: string): string {
  return `model:${modelName}`
}

function stableLinkKey(source: string, target: string): string {
  return `${source}\u0000${target}`
}

function usageMetricValue(
  mode: Exclude<UpstreamFlowWeightMode, 'topology' | 'balance'>,
  row: FlowQuotaDataItem
): number {
  if (mode === 'requests') return finiteNumber(row.count)
  if (mode === 'tokens') return finiteNumber(row.token_used)
  return finiteNumber(row.quota)
}

function formatCompactCnyTag(
  value: number | null | undefined,
  locale: string | undefined
): string | null {
  if (value == null || !Number.isFinite(value)) return null
  const absVal = Math.abs(value)
  let formatted: string
  if (absVal >= 10_000) {
    formatted = `${new Intl.NumberFormat(locale, {
      maximumFractionDigits: 1,
    }).format(absVal / 1000)}k`
  } else if (absVal >= 100) {
    formatted = new Intl.NumberFormat(locale, {
      maximumFractionDigits: 0,
    }).format(absVal)
  } else {
    formatted = new Intl.NumberFormat(locale, {
      minimumFractionDigits: absVal < 10 ? 2 : 1,
      maximumFractionDigits: 2,
    }).format(absVal)
  }
  return value < 0 ? `-¥${formatted}` : `¥${formatted}`
}

function formatUpstreamDisplayLabel(
  label: string,
  site: UpstreamBalanceSiteView,
  locale: string | undefined,
  nodeLabels: UpstreamFlowNodeLabelStrings
): string {
  const status = site.snapshot.status
  const errorLabel = nodeLabels.errorLabel ?? 'Error'
  const unlimitedLabel = nodeLabels.unlimitedLabel ?? '∞'

  if (status === 'error') {
    return `${label} · ${errorLabel}`
  }
  if (status === 'unlimited') {
    return `${label} · ${unlimitedLabel}`
  }
  const money = formatCompactCnyTag(site.snapshot.balance_cny, locale)
  if (!money) return label
  const pct =
    site.snapshot.remaining_percent != null &&
    Number.isFinite(site.snapshot.remaining_percent)
      ? ` (${Math.round(site.snapshot.remaining_percent)}%)`
      : ''
  const warnPrefix = status === 'low' ? '⚠ ' : ''
  return `${label} · ${warnPrefix}${money}${pct}`
}

function formatChannelDisplayLabel(
  indexed: IndexedChannel,
  nodeLabels: UpstreamFlowNodeLabelStrings
): string {
  const availability = getChannelAvailability(indexed.channel.channel_status)
  if (availability === 'auto_disabled') {
    return `${indexed.channelLabel} · ${nodeLabels.autoDisabledLabel ?? 'Auto-disabled'}`
  }
  if (availability === 'manually_disabled') {
    return `${indexed.channelLabel} · ${nodeLabels.manualDisabledLabel ?? nodeLabels.disabledSuffix ?? 'Manual off'}`
  }
  return indexed.channelLabel
}

export function buildSiteColorMap(
  sites: UpstreamBalanceSiteView[],
  theme: UpstreamFlowThemeMode,
  palette?: readonly string[]
): Map<string, string> {
  const sorted = [...sites].sort((a, b) => a.site_key.localeCompare(b.site_key))
  const semantic = UPSTREAM_FLOW_SEMANTIC_COLORS[theme]
  const basePalette =
    theme === 'dark' ? UPSTREAM_FLOW_DARK_PALETTE : UPSTREAM_FLOW_LIGHT_PALETTE
  const colors = palette && palette.length > 0 ? palette : basePalette
  const result = new Map<string, string>()
  let paletteIndex = 0
  for (const site of sorted) {
    if (site.snapshot.status === 'error') {
      result.set(site.site_key, semantic.error)
      continue
    }
    if (site.snapshot.status === 'low') {
      result.set(site.site_key, semantic.low)
      continue
    }
    if (
      site.snapshot.status === 'unconfigured' ||
      site.snapshot.status === 'ignored'
    ) {
      result.set(site.site_key, semantic.unconfigured)
      continue
    }
    const color =
      colors[paletteIndex % colors.length] ?? colors[0] ?? DEFAULT_NODE_COLOR
    result.set(site.site_key, color)
    paletteIndex += 1
  }
  return result
}

function resolveChannelNodeColor(
  indexed: IndexedChannel,
  siteColor: string,
  theme: UpstreamFlowThemeMode
): string {
  const semantic = UPSTREAM_FLOW_SEMANTIC_COLORS[theme]
  const availability = getChannelAvailability(indexed.channel.channel_status)
  if (availability === 'auto_disabled') {
    return semantic.error
  }
  if (availability === 'manually_disabled') {
    return semantic.disabled
  }
  if (indexed.effectiveBalanceStatus === 'error') return semantic.error
  if (indexed.effectiveBalanceStatus === 'low') return semantic.low
  if (
    indexed.effectiveBalanceStatus === 'unconfigured' ||
    indexed.effectiveBalanceStatus === 'ignored'
  ) {
    return semantic.unconfigured
  }
  return siteColor
}

function indexChannels(
  sites: UpstreamBalanceSiteView[]
): Map<number, IndexedChannel> {
  const nameCounts = new Map<string, number>()
  for (const site of sites) {
    for (const channel of site.channels) {
      const baseName = channel.channel_name.trim() || `#${channel.channel_id}`
      nameCounts.set(baseName, (nameCounts.get(baseName) ?? 0) + 1)
    }
  }

  const byId = new Map<number, IndexedChannel>()
  for (const site of sites) {
    for (const channel of site.channels) {
      const baseName = channel.channel_name.trim() || `#${channel.channel_id}`
      const isDuplicate = (nameCounts.get(baseName) ?? 0) > 1
      let effectiveBalanceSource: UpstreamChannelBalanceSource = 'unconfigured'
      let effectiveBalanceStatus: UpstreamBalanceStatus =
        channel.snapshot.status
      let effectiveBalanceCny: number | null = null
      let effectiveBalanceUsd: number | null = null
      let effectiveRemainingPercent: number | null = null

      if (channel.snapshot.has_independent_limit) {
        effectiveBalanceSource = 'independent'
        effectiveBalanceCny =
          channel.snapshot.effective_balance_cny ??
          channel.snapshot.balance_cny ??
          null
        effectiveBalanceUsd =
          channel.snapshot.effective_balance_usd ??
          channel.snapshot.balance_usd ??
          null
        effectiveRemainingPercent = channel.snapshot.remaining_percent ?? null
      } else if (
        channel.snapshot.follows_site_balance ||
        channel.snapshot.status === 'follows_site'
      ) {
        effectiveBalanceSource = 'follows_site'
        effectiveBalanceStatus = site.snapshot.status
        effectiveBalanceCny =
          channel.snapshot.effective_balance_cny ??
          site.snapshot.balance_cny ??
          null
        effectiveBalanceUsd =
          channel.snapshot.effective_balance_usd ??
          site.snapshot.balance_usd ??
          null
        effectiveRemainingPercent =
          channel.snapshot.remaining_percent ??
          site.snapshot.remaining_percent ??
          null
      } else {
        effectiveBalanceCny = channel.snapshot.balance_cny ?? null
        effectiveBalanceUsd = channel.snapshot.balance_usd ?? null
        effectiveRemainingPercent = channel.snapshot.remaining_percent ?? null
      }

      byId.set(channel.channel_id, {
        site,
        channel,
        channelLabel: isDuplicate
          ? `${baseName} (#${channel.channel_id})`
          : baseName,
        groups: parseChannelGroups(channel.group),
        models: parseChannelModels(channel.models),
        effectiveBalanceStatus,
        effectiveBalanceSource,
        effectiveBalanceCny,
        effectiveBalanceUsd,
        effectiveRemainingPercent,
      })
    }
  }
  return byId
}

function computeSiteChannelBalanceWeights(
  site: UpstreamBalanceSiteView,
  channels: IndexedChannel[]
): Map<number, number> {
  const weights = new Map<number, number>()
  if (channels.length === 0) return weights

  const siteBalance =
    site.snapshot.balance_cny != null &&
    Number.isFinite(site.snapshot.balance_cny) &&
    site.snapshot.balance_cny > 0
      ? site.snapshot.balance_cny
      : 0

  const indepChannels: Array<{ id: number; amount: number }> = []
  const sharedChannels: IndexedChannel[] = []
  let indepTotal = 0

  for (const item of channels) {
    if (item.effectiveBalanceStatus === 'ignored') continue
    if (item.effectiveBalanceSource === 'independent') {
      if (item.effectiveBalanceCny == null || item.effectiveBalanceCny <= 0) {
        continue
      }
      const capped =
        siteBalance > 0
          ? Math.min(item.effectiveBalanceCny, siteBalance)
          : item.effectiveBalanceCny
      indepChannels.push({ id: item.channel.channel_id, amount: capped })
      indepTotal += capped
    } else if (siteBalance > 0) {
      sharedChannels.push(item)
    }
  }

  if (siteBalance <= 0) {
    for (const item of indepChannels) {
      weights.set(item.id, item.amount)
    }
    return weights
  }

  if (indepChannels.length === 0) {
    if (sharedChannels.length === 0) return weights
    const share = siteBalance / sharedChannels.length
    for (const item of sharedChannels) {
      weights.set(item.channel.channel_id, share)
    }
    return weights
  }

  if (sharedChannels.length === 0) {
    const scale = indepTotal > siteBalance ? siteBalance / indepTotal : 1
    for (const item of indepChannels) {
      weights.set(item.id, item.amount * scale)
    }
    return weights
  }

  if (indepTotal < siteBalance) {
    for (const item of indepChannels) {
      weights.set(item.id, item.amount)
    }
    const remaining = (siteBalance - indepTotal) / sharedChannels.length
    for (const item of sharedChannels) {
      weights.set(item.channel.channel_id, remaining)
    }
    return weights
  }

  const avgIndep = indepTotal / indepChannels.length
  const virtualTotal = indepTotal + sharedChannels.length * avgIndep
  for (const item of indepChannels) {
    weights.set(item.id, (item.amount / virtualTotal) * siteBalance)
  }
  for (const item of sharedChannels) {
    weights.set(
      item.channel.channel_id,
      (avgIndep / virtualTotal) * siteBalance
    )
  }
  return weights
}

function assignGraduatedLinkAlpha(
  links: UpstreamFlowLink[],
  theme: UpstreamFlowThemeMode
): void {
  const minAlpha = theme === 'dark' ? 0.15 : 0.11
  const spread = theme === 'dark' ? 0.07 : 0.06
  const singleAlpha = theme === 'dark' ? 0.18 : 0.14
  const disabledAlpha = theme === 'dark' ? 0.07 : 0.05
  const bySource = new Map<string, UpstreamFlowLink[]>()
  for (const link of links) {
    const list = bySource.get(link.source) ?? []
    list.push(link)
    bySource.set(link.source, list)
  }
  for (const list of bySource.values()) {
    const sorted = [...list].sort(
      (a, b) =>
        b.value - a.value ||
        stableLinkKey(a.source, a.target).localeCompare(
          stableLinkKey(b.source, b.target)
        )
    )
    const denom = Math.max(sorted.length - 1, 1)
    sorted.forEach((link, idx) => {
      if (link.isDisabledLink) {
        link.linkAlpha = disabledAlpha
        return
      }
      link.linkAlpha =
        sorted.length === 1 ? singleAlpha : minAlpha + (idx / denom) * spread
    })
  }
}

function pathMatchesSelection(
  nodes: StageNodeRef[],
  selection: UpstreamFlowSelection,
  groupAvailabilityById: Map<string, UpstreamGroupAvailability>
): boolean {
  if (selection.type === 'node') {
    return nodes.some((node) => node.id === selection.id)
  }
  if (selection.type === 'group_status') {
    return nodes.some(
      (node) =>
        node.kind === 'group' &&
        groupAvailabilityById.get(node.id) === selection.status
    )
  }
  for (let index = 0; index < nodes.length - 1; index += 1) {
    const source = nodes[index]
    const target = nodes[index + 1]
    if (
      source &&
      target &&
      source.id === selection.source &&
      target.id === selection.target
    ) {
      return true
    }
  }
  return false
}

function buildSelectionDetail(
  selection: UpstreamFlowSelection,
  matchingPaths: PreparedPathRecord[],
  mode: UpstreamFlowWeightMode,
  totalGraphValue: number,
  nodeMap: Map<string, UpstreamFlowNode>,
  linkMap: Map<string, UpstreamFlowLink>,
  nodeLabels: UpstreamFlowNodeLabelStrings
): UpstreamFlowSelectionDetail | null {
  if (matchingPaths.length === 0) return null

  const siteMap = new Map<string, UpstreamFlowSiteSummaryItem>()
  const channelMap = new Map<number, UpstreamFlowChannelSummaryItem>()
  const groupSet = new Set<string>()
  const modelAccMap = new Map<
    string,
    {
      model: string
      channelIds: Set<number>
      quota: number
      tokens: number
      requests: number
      value: number
    }
  >()

  let totalQuota = 0
  let totalTokens = 0
  let totalRequests = 0
  let totalValue = 0

  for (const record of matchingPaths) {
    totalQuota += record.quota
    totalTokens += record.tokens
    totalRequests += record.requests
    totalValue += record.value

    if (!siteMap.has(record.site.site_key)) {
      siteMap.set(record.site.site_key, {
        id: upstreamNodeId(record.site.site_key),
        siteKey: record.site.site_key,
        displayName: record.site.display_name || record.site.site_key,
        status: record.site.snapshot.status,
        balanceCny: record.site.snapshot.balance_cny ?? null,
        balanceUsd: record.site.snapshot.balance_usd ?? null,
        remainingPercent: record.site.snapshot.remaining_percent ?? null,
      })
    }

    if (!channelMap.has(record.channel.channel_id)) {
      channelMap.set(record.channel.channel_id, {
        channelId: record.channel.channel_id,
        channelName: record.channelLabel,
        siteName: record.site.display_name || record.site.site_key,
        status: record.channel.channel_status,
        balanceStatus: record.indexed.effectiveBalanceStatus,
        balanceSource: record.indexed.effectiveBalanceSource,
        balanceCny: record.indexed.effectiveBalanceCny,
        remainingPercent: record.indexed.effectiveRemainingPercent,
        groups: parseChannelGroups(record.channel.group),
        modelCount: record.models.length,
        weight: record.channel.weight ?? 0,
        priority: record.channel.priority ?? 0,
      })
    }

    groupSet.add(record.group)

    if (record.rawModelName) {
      const modelName = record.rawModelName
      const existing = modelAccMap.get(modelName) ?? {
        model: modelName,
        channelIds: new Set<number>(),
        quota: 0,
        tokens: 0,
        requests: 0,
        value: 0,
      }
      existing.channelIds.add(record.channel.channel_id)
      if (mode !== 'topology' && mode !== 'balance') {
        existing.quota += record.quota
        existing.tokens += record.tokens
        existing.requests += record.requests
        existing.value += record.value
      }
      modelAccMap.set(modelName, existing)
    } else if (mode === 'topology' || mode === 'balance') {
      for (const modelName of record.models) {
        const existing = modelAccMap.get(modelName) ?? {
          model: modelName,
          channelIds: new Set<number>(),
          quota: 0,
          tokens: 0,
          requests: 0,
          value: 0,
        }
        existing.channelIds.add(record.channel.channel_id)
        modelAccMap.set(modelName, existing)
      }
    }
  }

  const matchedChannelCount = channelMap.size
  const models: UpstreamFlowModelDetail[] = [...modelAccMap.values()]
    .map((entry) => {
      const count = entry.channelIds.size
      let share = 0
      if (mode === 'topology' || mode === 'balance') {
        share = matchedChannelCount > 0 ? count / matchedChannelCount : 0
      } else if (totalValue > 0) {
        share = entry.value / totalValue
      }
      return {
        model: entry.model,
        channelCount: count,
        quota: entry.quota,
        tokens: entry.tokens,
        requests: entry.requests,
        value: mode === 'topology' || mode === 'balance' ? count : entry.value,
        share,
      }
    })
    .sort(
      (a, b) =>
        b.value - a.value ||
        b.channelCount - a.channelCount ||
        a.model.localeCompare(b.model)
    )

  let title = ''
  let kind: UpstreamFlowStage | 'link' = 'link'
  let subtitle: string | undefined
  let balanceStatus: UpstreamBalanceStatus | undefined
  let balanceCny: number | null | undefined
  let balanceUsd: number | null | undefined
  let remainingPercent: number | null | undefined
  let groupAvailability: UpstreamGroupAvailability | undefined
  let modelAvailability: UpstreamGroupAvailability | undefined
  let hasLowBalanceAlert: boolean | undefined
  let hasQueryErrorAlert: boolean | undefined
  let lowBalanceChannelCount: number | undefined
  let queryErrorChannelCount: number | undefined

  if (selection.type === 'node') {
    const node = nodeMap.get(selection.id)
    title = node?.label ?? selection.id
    kind = node?.kind ?? selection.kind
    if (node?.kind === 'upstream') {
      subtitle = node.siteKey
      balanceStatus = node.balanceStatus
      balanceCny = node.balanceCny
      balanceUsd = node.balanceUsd
      remainingPercent = node.remainingPercent
    } else if (node?.kind === 'channel') {
      subtitle = node.siteName
      balanceStatus = node.balanceStatus
      balanceCny = node.balanceCny
      balanceUsd = node.balanceUsd
      remainingPercent = node.remainingPercent
    } else if (node?.kind === 'group') {
      groupAvailability = node.groupAvailability
      hasLowBalanceAlert = node.hasLowBalanceAlert
      hasQueryErrorAlert = node.hasQueryErrorAlert
      lowBalanceChannelCount = node.lowBalanceChannelCount
      queryErrorChannelCount = node.queryErrorChannelCount
    } else if (node?.kind === 'model') {
      modelAvailability = node.modelAvailability
    }
  } else if (selection.type === 'group_status') {
    kind = 'group'
    groupAvailability = selection.status
    title =
      selection.status === 'unavailable'
        ? (nodeLabels.unavailableGroupsTitle ?? 'Unavailable groups')
        : (nodeLabels.partialGroupsTitle ?? 'Partially available groups')
  } else {
    const link = linkMap.get(stableLinkKey(selection.source, selection.target))
    title = link
      ? `${link.sourceLabel} → ${link.targetLabel}`
      : `${selection.source} → ${selection.target}`
    kind = 'link'
    const firstSite = [...siteMap.values()][0]
    if (siteMap.size === 1 && firstSite) {
      balanceStatus = firstSite.status
      balanceCny = firstSite.balanceCny
      balanceUsd = firstSite.balanceUsd
      remainingPercent = firstSite.remainingPercent
    }
  }

  return {
    selection,
    title,
    kind,
    subtitle,
    balanceStatus,
    balanceCny,
    balanceUsd,
    remainingPercent,
    groupAvailability,
    modelAvailability,
    hasLowBalanceAlert,
    hasQueryErrorAlert,
    lowBalanceChannelCount,
    queryErrorChannelCount,
    sites: [...siteMap.values()],
    channels: [...channelMap.values()].sort((a, b) =>
      a.channelName.localeCompare(b.channelName)
    ),
    groups: [...groupSet].sort((a, b) => a.localeCompare(b)),
    models,
    totalQuota,
    totalTokens,
    totalRequests,
    value: totalValue,
    share: totalGraphValue > 0 ? totalValue / totalGraphValue : 0,
  }
}

export function buildUpstreamFlowData(
  params: UpstreamFlowBuildParams
): UpstreamFlowBuildResult {
  const {
    overview,
    sites: sitesOverride,
    mode,
    flowRows = [],
    enabledOnly = true,
    showModelColumn = false,
    topModelLimit = DEFAULT_TOP_MODEL_LIMIT,
    otherModelLabel = 'Other models',
    selection,
    theme = 'light',
    locale,
    nodeLabels = {},
    palette,
    filters,
    vendorCatalog,
  } = params

  const activeSites = sitesOverride ?? overview.sites
  const vendorFilterSet = new Set(filters?.vendors ?? [])
  const modelFilterSet = new Set(filters?.models ?? [])
  const channelFilterSet = new Set(filters?.channelIds ?? [])
  const groupFilterSet = new Set(filters?.groups ?? [])
  const hasVendorFilter = vendorFilterSet.size > 0
  const hasModelFilter = modelFilterSet.size > 0
  const hasChannelFilter = channelFilterSet.size > 0
  const hasGroupFilter = groupFilterSet.size > 0
  const hasModelScope = hasVendorFilter || hasModelFilter
  const hasFocusScope = hasChannelFilter || hasGroupFilter

  const vendorKeyCache = new Map<string, string>()
  const matchesModelScope = (modelName: string): boolean => {
    if (hasModelFilter && !modelFilterSet.has(modelName)) return false
    if (!hasVendorFilter) return true
    let vendorKey = vendorKeyCache.get(modelName)
    if (vendorKey === undefined) {
      vendorKey = resolveFlowModelVendorKey(modelName, vendorCatalog)
      vendorKeyCache.set(modelName, vendorKey)
    }
    return vendorFilterSet.has(vendorKey)
  }
  const semantic = UPSTREAM_FLOW_SEMANTIC_COLORS[theme]
  let healthyPalette: readonly string[] =
    theme === 'dark' ? UPSTREAM_FLOW_DARK_PALETTE : UPSTREAM_FLOW_LIGHT_PALETTE
  if (palette && palette.length > 0) {
    healthyPalette = palette
  }
  const semanticOnlyColors = new Set<string>([
    semantic.low,
    semantic.partial,
    semantic.error,
    semantic.unavailable,
    semantic.unconfigured,
    semantic.disabled,
  ])
  const isStaticMode = mode === 'topology' || mode === 'balance'
  const wantsModelStage =
    hasModelScope || hasFocusScope || (!isStaticMode && showModelColumn)

  const siteColorMap = buildSiteColorMap(activeSites, theme, palette)
  const channelIndex = indexChannels(activeSites)

  const preparedPaths: PreparedPathRecord[] = []
  let unmappedFlowRowCount = 0

  if (isStaticMode) {
    let effectiveGroupFilterSet: ReadonlySet<string> | null = hasGroupFilter
      ? groupFilterSet
      : null
    let emptyInferredGroups = false

    if (hasChannelFilter) {
      const inferredGroupSet = new Set<string>()
      for (const site of activeSites) {
        for (const channel of site.channels) {
          if (!channelFilterSet.has(channel.channel_id)) continue
          if (enabledOnly && !isChannelEnabled(channel.channel_status)) {
            continue
          }
          const indexed = channelIndex.get(channel.channel_id)
          if (!indexed) continue
          const matchedGroups = hasGroupFilter
            ? indexed.groups.filter((groupName) =>
                groupFilterSet.has(groupName)
              )
            : indexed.groups
          if (matchedGroups.length === 0) continue
          const matchedModels = hasModelScope
            ? indexed.models.filter(matchesModelScope)
            : indexed.models
          if (hasModelScope && matchedModels.length === 0) continue
          for (const groupName of matchedGroups) {
            inferredGroupSet.add(groupName)
          }
        }
      }
      if (inferredGroupSet.size === 0) {
        emptyInferredGroups = true
      } else {
        effectiveGroupFilterSet = inferredGroupSet
      }
    }

    if (!emptyInferredGroups) {
      for (const site of activeSites) {
        const siteDisplayName = site.display_name || site.site_key
        const uNode: StageNodeRef = {
          id: upstreamNodeId(site.site_key),
          label: siteDisplayName,
          kind: 'upstream',
        }
        const includedEntries: Array<{
          indexed: IndexedChannel
          matchedGroups: string[]
          matchedModels: string[]
        }> = []
        for (const channel of site.channels) {
          if (enabledOnly && !isChannelEnabled(channel.channel_status)) {
            continue
          }
          const indexed = channelIndex.get(channel.channel_id)
          if (!indexed) continue
          const matchedGroups = effectiveGroupFilterSet
            ? indexed.groups.filter((groupName) =>
                effectiveGroupFilterSet.has(groupName)
              )
            : indexed.groups
          if (matchedGroups.length === 0) continue
          const matchedModels = hasModelScope
            ? indexed.models.filter(matchesModelScope)
            : indexed.models
          if (hasModelScope && matchedModels.length === 0) continue
          includedEntries.push({ indexed, matchedGroups, matchedModels })
        }

        const balanceWeights =
          mode === 'balance'
            ? computeSiteChannelBalanceWeights(
                site,
                includedEntries.map((entry) => entry.indexed)
              )
            : null

        for (const entry of includedEntries) {
          const { indexed, matchedGroups, matchedModels } = entry
          const channelWeight =
            balanceWeights !== null
              ? (balanceWeights.get(indexed.channel.channel_id) ?? 0)
              : 1
          if (channelWeight <= 0) continue
          const perGroupWeight = channelWeight / matchedGroups.length
          const cNode: StageNodeRef = {
            id: channelNodeId(indexed.channel.channel_id),
            label: indexed.channelLabel,
            kind: 'channel',
          }
          for (const groupName of matchedGroups) {
            const gNode: StageNodeRef = {
              id: groupNodeId(groupName),
              label: groupName,
              kind: 'group',
            }
            if (wantsModelStage && matchedModels.length > 0) {
              const perModelWeight = perGroupWeight / matchedModels.length
              for (const modelName of matchedModels) {
                const mNode: StageNodeRef = {
                  id: modelNodeId(modelName),
                  label: modelName,
                  kind: 'model',
                }
                preparedPaths.push({
                  nodes: [uNode, cNode, gNode, mNode],
                  value: perModelWeight,
                  quota: 0,
                  tokens: 0,
                  requests: 0,
                  site,
                  channel: indexed.channel,
                  indexed,
                  channelLabel: indexed.channelLabel,
                  group: groupName,
                  models: matchedModels,
                  rawModelName: modelName,
                })
              }
            } else {
              preparedPaths.push({
                nodes: [uNode, cNode, gNode],
                value: perGroupWeight,
                quota: 0,
                tokens: 0,
                requests: 0,
                site,
                channel: indexed.channel,
                indexed,
                channelLabel: indexed.channelLabel,
                group: groupName,
                models: matchedModels,
              })
            }
          }
        }
      }
    }
  } else {
    let effectiveGroupFilterSet: ReadonlySet<string> | null = hasGroupFilter
      ? groupFilterSet
      : null
    if (hasChannelFilter) {
      const inferredGroupSet = new Set<string>()
      for (const channelId of channelFilterSet) {
        const indexed = channelIndex.get(channelId)
        if (!indexed) continue
        for (const groupName of indexed.groups) {
          if (!hasGroupFilter || groupFilterSet.has(groupName)) {
            inferredGroupSet.add(groupName)
          }
        }
      }
      for (const row of flowRows) {
        const value = usageMetricValue(mode, row)
        if (value <= 0) continue
        const channelId = finiteNumber(row.channel_id)
        if (!channelFilterSet.has(channelId)) continue
        const groupName = row.use_group?.trim() || 'default'
        if (!hasGroupFilter || groupFilterSet.has(groupName)) {
          inferredGroupSet.add(groupName)
        }
      }
      effectiveGroupFilterSet = inferredGroupSet
    }

    const modelTotals = new Map<string, number>()
    const validRows: Array<{
      row: FlowQuotaDataItem
      indexed: IndexedChannel
      value: number
      quota: number
      tokens: number
      requests: number
      groupName: string
      modelName: string
    }> = []

    for (const row of flowRows) {
      const value = usageMetricValue(mode, row)
      if (value <= 0) continue
      const channelId = finiteNumber(row.channel_id)
      const indexed = channelIndex.get(channelId)
      if (!indexed) {
        unmappedFlowRowCount += 1
        continue
      }
      const groupName = row.use_group?.trim() || 'default'
      if (effectiveGroupFilterSet && !effectiveGroupFilterSet.has(groupName)) {
        continue
      }
      const modelName = row.model_name?.trim() || 'unknown'
      if (hasModelScope && !matchesModelScope(modelName)) {
        continue
      }
      validRows.push({
        row,
        indexed,
        value,
        quota: finiteNumber(row.quota),
        tokens: finiteNumber(row.token_used),
        requests: finiteNumber(row.count),
        groupName,
        modelName,
      })
      modelTotals.set(modelName, (modelTotals.get(modelName) ?? 0) + value)
    }

    let topModelSet: Set<string> | undefined
    if (
      wantsModelStage &&
      !hasModelScope &&
      !hasFocusScope &&
      topModelLimit > 0
    ) {
      const rankedModels = [...modelTotals.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, topModelLimit)
        .map(([name]) => name)
      topModelSet = new Set(rankedModels)
    }

    for (const item of validRows) {
      const { indexed, value, quota, tokens, requests, groupName, modelName } =
        item
      const siteDisplayName = indexed.site.display_name || indexed.site.site_key
      const nodes: StageNodeRef[] = [
        {
          id: upstreamNodeId(indexed.site.site_key),
          label: siteDisplayName,
          kind: 'upstream',
        },
        {
          id: channelNodeId(indexed.channel.channel_id),
          label: indexed.channelLabel,
          kind: 'channel',
        },
        {
          id: groupNodeId(groupName),
          label: groupName,
          kind: 'group',
        },
      ]
      if (wantsModelStage) {
        const isTop = !topModelSet || topModelSet.has(modelName)
        nodes.push({
          id: isTop ? modelNodeId(modelName) : OTHER_MODEL_NODE_ID,
          label: isTop ? modelName : otherModelLabel,
          kind: 'model',
        })
      }
      preparedPaths.push({
        nodes,
        value,
        quota,
        tokens,
        requests,
        site: indexed.site,
        channel: indexed.channel,
        indexed,
        channelLabel: indexed.channelLabel,
        group: groupName,
        models: indexed.models,
        rawModelName: modelName,
      })
    }
  }

  const hasRenderedModelStage =
    wantsModelStage &&
    preparedPaths.some((record) =>
      record.nodes.some((node) => node.kind === 'model')
    )
  const stages: UpstreamFlowStage[] = hasRenderedModelStage
    ? ['upstream', 'channel', 'group', 'model']
    : ['upstream', 'channel', 'group']

  // Sort paths descending so downstream nodes inherit color from their dominant upstream.
  preparedPaths.sort(
    (a, b) =>
      b.value - a.value ||
      Number(isChannelEnabled(b.channel.channel_status)) -
        Number(isChannelEnabled(a.channel.channel_status)) ||
      a.site.site_key.localeCompare(b.site.site_key) ||
      a.channel.channel_id - b.channel.channel_id ||
      a.group.localeCompare(b.group) ||
      (a.rawModelName ?? '').localeCompare(b.rawModelName ?? '')
  )

  const nodeMap = new Map<string, UpstreamFlowNode>()
  const linkMap = new Map<string, UpstreamFlowLink>()

  // Distinct sets for accurate entity counts on nodes and summary.
  const nodeChannels = new Map<string, Set<number>>()
  const nodeEnabledChannels = new Map<string, Set<number>>()
  const nodeAutoDisabledChannels = new Map<string, Set<number>>()
  const nodeManualDisabledChannels = new Map<string, Set<number>>()
  const nodeSites = new Map<string, Set<string>>()
  const nodeSiteBalanceMap = new Map<string, Map<string, number>>()
  const nodeLowBalanceChannels = new Map<string, Set<number>>()
  const nodeQueryErrorChannels = new Map<string, Set<number>>()
  const nodeGroups = new Map<string, Set<string>>()
  const nodeModels = new Map<string, Set<string>>()
  const linkChannels = new Map<string, Set<number>>()

  const summarySites = new Set<string>()
  const summaryChannels = new Set<number>()
  const summaryGroups = new Set<string>()
  const summaryModels = new Set<string>()
  let totalQuota = 0
  let totalTokens = 0
  let totalRequests = 0
  let totalGraphValue = 0

  const trackNodeSet = <T>(
    store: Map<string, Set<T>>,
    nodeId: string,
    item: T
  ) => {
    let set = store.get(nodeId)
    if (!set) {
      set = new Set<T>()
      store.set(nodeId, set)
    }
    set.add(item)
  }

  for (const record of preparedPaths) {
    const siteColor =
      siteColorMap.get(record.site.site_key) ?? DEFAULT_NODE_COLOR
    const channelColor = resolveChannelNodeColor(
      record.indexed,
      siteColor,
      theme
    )
    totalGraphValue += record.value
    totalQuota += record.quota
    totalTokens += record.tokens
    totalRequests += record.requests
    summarySites.add(record.site.site_key)
    summaryChannels.add(record.channel.channel_id)
    summaryGroups.add(record.group)

    if (record.rawModelName) {
      summaryModels.add(record.rawModelName)
    } else if (isStaticMode) {
      for (const modelName of record.models) {
        summaryModels.add(modelName)
      }
    }

    for (const ref of record.nodes) {
      let existing = nodeMap.get(ref.id)
      if (!existing) {
        let color = siteColor
        if (ref.kind === 'channel') {
          color = channelColor
        }
        let displayLabel = ref.label
        if (ref.kind === 'upstream') {
          displayLabel = formatUpstreamDisplayLabel(
            ref.label,
            record.site,
            locale,
            nodeLabels
          )
        } else if (ref.kind === 'channel') {
          displayLabel = formatChannelDisplayLabel(record.indexed, nodeLabels)
        }
        existing = {
          id: ref.id,
          label: ref.label,
          displayLabel,
          kind: ref.kind,
          value: 0,
          share: 0,
          color,
          channelCount: 0,
          quota: 0,
          tokens: 0,
          requests: 0,
        }
        if (ref.kind === 'upstream') {
          existing.siteKey = record.site.site_key
          existing.balanceStatus = record.site.snapshot.status
          existing.balanceCny = record.site.snapshot.balance_cny ?? null
          existing.balanceUsd = record.site.snapshot.balance_usd ?? null
          existing.remainingPercent =
            record.site.snapshot.remaining_percent ?? null
          existing.hasBalanceAlert =
            record.site.snapshot.status === 'low' ||
            record.site.snapshot.status === 'error'
        } else if (ref.kind === 'channel') {
          existing.siteKey = record.site.site_key
          existing.siteName = record.site.display_name || record.site.site_key
          existing.channelId = record.channel.channel_id
          existing.channelStatus = record.channel.channel_status
          existing.channelAvailability = getChannelAvailability(
            record.channel.channel_status
          )
          existing.channelTypeName = record.channel.channel_type_name
          existing.balanceStatus = record.indexed.effectiveBalanceStatus
          existing.balanceSource = record.indexed.effectiveBalanceSource
          existing.balanceCny = record.indexed.effectiveBalanceCny
          existing.balanceUsd = record.indexed.effectiveBalanceUsd
          existing.remainingPercent = record.indexed.effectiveRemainingPercent
          existing.hasBalanceAlert =
            record.indexed.effectiveBalanceStatus === 'low' ||
            record.indexed.effectiveBalanceStatus === 'error'
          existing.weight = record.channel.weight ?? 0
          existing.priority = record.channel.priority ?? 0
        }
        nodeMap.set(ref.id, existing)
      }
      existing.value += record.value
      existing.quota += record.quota
      existing.tokens += record.tokens
      existing.requests += record.requests

      trackNodeSet(nodeChannels, ref.id, record.channel.channel_id)
      const channelAvail = getChannelAvailability(record.channel.channel_status)
      if (channelAvail === 'available') {
        trackNodeSet(nodeEnabledChannels, ref.id, record.channel.channel_id)
      } else if (channelAvail === 'auto_disabled') {
        trackNodeSet(
          nodeAutoDisabledChannels,
          ref.id,
          record.channel.channel_id
        )
      } else {
        trackNodeSet(
          nodeManualDisabledChannels,
          ref.id,
          record.channel.channel_id
        )
      }
      trackNodeSet(nodeSites, ref.id, record.site.site_key)
      if (ref.kind === 'group') {
        let siteBalances = nodeSiteBalanceMap.get(ref.id)
        if (!siteBalances) {
          siteBalances = new Map<string, number>()
          nodeSiteBalanceMap.set(ref.id, siteBalances)
        }
        if (
          record.site.snapshot.balance_cny != null &&
          Number.isFinite(record.site.snapshot.balance_cny)
        ) {
          siteBalances.set(
            record.site.site_key,
            record.site.snapshot.balance_cny
          )
        }
        if (channelAvail === 'available') {
          if (record.indexed.effectiveBalanceStatus === 'low') {
            trackNodeSet(
              nodeLowBalanceChannels,
              ref.id,
              record.channel.channel_id
            )
          } else if (record.indexed.effectiveBalanceStatus === 'error') {
            trackNodeSet(
              nodeQueryErrorChannels,
              ref.id,
              record.channel.channel_id
            )
          }
        }
      }
      trackNodeSet(nodeGroups, ref.id, record.group)
      if (record.rawModelName) {
        trackNodeSet(nodeModels, ref.id, record.rawModelName)
      } else if (isStaticMode) {
        for (const modelName of record.models) {
          trackNodeSet(nodeModels, ref.id, modelName)
        }
      }
    }

    for (let index = 0; index < record.nodes.length - 1; index += 1) {
      const source = record.nodes[index]
      const target = record.nodes[index + 1]
      if (!source || !target) continue
      const key = stableLinkKey(source.id, target.id)
      let existing = linkMap.get(key)
      if (!existing) {
        const disabledPath = !isChannelEnabled(record.channel.channel_status)
        let linkBaseColor = source.kind === 'channel' ? channelColor : siteColor
        if (disabledPath) {
          linkBaseColor = channelColor
        }
        existing = {
          source: source.id,
          target: target.id,
          sourceLabel: source.label,
          targetLabel: target.label,
          sourceKind: source.kind,
          targetKind: target.kind,
          value: 0,
          share: 0,
          color: linkBaseColor,
          linkColor: linkBaseColor,
          hoverColor: linkBaseColor,
          linkAlpha: disabledPath ? 0.06 : 0.13,
          zIndex: 0,
          isDisabledLink: disabledPath,
          channelCount: 0,
          quota: 0,
          tokens: 0,
          requests: 0,
        }
        linkMap.set(key, existing)
      } else if (isChannelEnabled(record.channel.channel_status)) {
        existing.isDisabledLink = false
      }
      existing.value += record.value
      existing.quota += record.quota
      existing.tokens += record.tokens
      existing.requests += record.requests
      trackNodeSet(linkChannels, key, record.channel.channel_id)
    }
  }

  for (const node of nodeMap.values()) {
    node.share = totalGraphValue > 0 ? node.value / totalGraphValue : 0
    node.channelCount = nodeChannels.get(node.id)?.size ?? 0
    node.enabledChannelCount = nodeEnabledChannels.get(node.id)?.size ?? 0
    node.autoDisabledChannelCount =
      nodeAutoDisabledChannels.get(node.id)?.size ?? 0
    node.manualDisabledChannelCount =
      nodeManualDisabledChannels.get(node.id)?.size ?? 0
    node.siteCount = nodeSites.get(node.id)?.size ?? 0
    node.groupCount = nodeGroups.get(node.id)?.size ?? 0
    node.modelCount = nodeModels.get(node.id)?.size ?? 0
    if (node.kind === 'group') {
      const siteBalances = nodeSiteBalanceMap.get(node.id)
      if (siteBalances && siteBalances.size > 0) {
        let pool = 0
        for (const amount of siteBalances.values()) {
          pool += amount
        }
        node.balanceCny = pool
      }
      const lowBalanceCount = nodeLowBalanceChannels.get(node.id)?.size ?? 0
      const queryErrorCount = nodeQueryErrorChannels.get(node.id)?.size ?? 0
      node.lowBalanceChannelCount = lowBalanceCount
      node.queryErrorChannelCount = queryErrorCount
      node.hasLowBalanceAlert = lowBalanceCount > 0
      node.hasQueryErrorAlert = queryErrorCount > 0
      node.hasBalanceAlert = lowBalanceCount > 0 || queryErrorCount > 0
      const enabledCount = node.enabledChannelCount ?? 0
      const totalCount = node.channelCount
      let groupAvailability: UpstreamGroupAvailability = 'available'
      if (totalCount > 0 && enabledCount === 0) {
        groupAvailability = 'unavailable'
      } else if (enabledCount < totalCount) {
        groupAvailability = 'partial'
      }
      node.groupAvailability = groupAvailability

      if (groupAvailability === 'unavailable') {
        node.color = semantic.unavailable
        node.displayLabel = `${node.label} · ${nodeLabels.unavailableLabel ?? 'Unavailable'}`
      } else if (groupAvailability === 'partial') {
        node.color = semantic.partial
        const ratioSuffix = nodeLabels.availableRatioSuffix ?? 'active'
        node.displayLabel = `${node.label} · ${enabledCount}/${totalCount} ${ratioSuffix}`
      } else if (node.hasQueryErrorAlert) {
        node.color = semantic.error
        node.displayLabel = `${node.label} · ${nodeLabels.queryErrorBadge ?? 'Bal err'}`
      } else if (node.hasLowBalanceAlert) {
        node.color = semantic.low
        node.displayLabel = `${node.label} · ${nodeLabels.lowBalanceBadge ?? 'Low bal'}`
      } else if (semanticOnlyColors.has(node.color)) {
        node.color = healthyPalette[0] ?? DEFAULT_NODE_COLOR
      }
    } else if (node.kind === 'model' && node.id !== OTHER_MODEL_NODE_ID) {
      const enabledCount = node.enabledChannelCount ?? 0
      const totalCount = node.channelCount
      let modelAvailability: UpstreamGroupAvailability = 'available'
      if (totalCount > 0 && enabledCount === 0) {
        modelAvailability = 'unavailable'
      } else if (enabledCount < totalCount) {
        modelAvailability = 'partial'
      }
      node.modelAvailability = modelAvailability

      if (modelAvailability === 'unavailable') {
        node.color = semantic.unavailable
        node.displayLabel = `${node.label} · ${nodeLabels.unavailableLabel ?? 'Unavailable'}`
      } else if (modelAvailability === 'partial') {
        node.color = semantic.partial
        const ratioSuffix = nodeLabels.availableRatioSuffix ?? 'active'
        node.displayLabel = `${node.label} · ${enabledCount}/${totalCount} ${ratioSuffix}`
      } else if (semanticOnlyColors.has(node.color)) {
        node.color = healthyPalette[0] ?? DEFAULT_NODE_COLOR
      }
    }
  }

  const groupAvailabilityById = new Map<string, UpstreamGroupAvailability>()
  for (const node of nodeMap.values()) {
    if (node.kind === 'group' && node.groupAvailability) {
      groupAvailabilityById.set(node.id, node.groupAvailability)
    }
  }

  for (const [key, link] of linkMap.entries()) {
    link.share = totalGraphValue > 0 ? link.value / totalGraphValue : 0
    link.channelCount = linkChannels.get(key)?.size ?? 0
  }
  assignGraduatedLinkAlpha([...linkMap.values()], theme)

  let selectionDetail: UpstreamFlowSelectionDetail | null = null
  if (selection) {
    const matchingPaths = preparedPaths.filter((record) =>
      pathMatchesSelection(record.nodes, selection, groupAvailabilityById)
    )
    if (matchingPaths.length > 0) {
      const highlightedNodes = new Set<string>()
      const highlightedLinks = new Set<string>()
      for (const record of matchingPaths) {
        for (const ref of record.nodes) {
          highlightedNodes.add(ref.id)
        }
        for (let index = 0; index < record.nodes.length - 1; index += 1) {
          const source = record.nodes[index]
          const target = record.nodes[index + 1]
          if (source && target) {
            highlightedLinks.add(stableLinkKey(source.id, target.id))
          }
        }
      }
      for (const node of nodeMap.values()) {
        const isHighlighted = highlightedNodes.has(node.id)
        node.highlighted = isHighlighted
        node.dimmed = !isHighlighted
      }
      for (const [key, link] of linkMap.entries()) {
        const isHighlighted = highlightedLinks.has(key)
        link.highlighted = isHighlighted
        link.dimmed = !isHighlighted
      }
      selectionDetail = buildSelectionDetail(
        selection,
        matchingPaths,
        mode,
        totalGraphValue,
        nodeMap,
        linkMap,
        nodeLabels
      )
    }
  }

  const nodes = [...nodeMap.values()].sort(
    (a, b) => b.value - a.value || a.label.localeCompare(b.label)
  )

  const links = [...linkMap.values()]
    .filter((link) => link.value > 0)
    .sort(
      (a, b) =>
        b.value - a.value ||
        a.source.localeCompare(b.source) ||
        a.target.localeCompare(b.target)
    )
    .map((link, index) => {
      let zIndex = 100_000 + index
      if (link.highlighted) {
        zIndex = 1_000_000 + index
      } else if (link.dimmed) {
        zIndex = index
      }
      return { ...link, zIndex }
    })

  const alertSites: UpstreamFlowSiteSummaryItem[] = activeSites
    .filter(
      (site) =>
        summarySites.has(site.site_key) &&
        (site.snapshot.status === 'low' ||
          site.snapshot.status === 'error' ||
          site.low_channel_count > 0)
    )
    .map((site) => ({
      id: upstreamNodeId(site.site_key),
      siteKey: site.site_key,
      displayName: site.display_name || site.site_key,
      status: site.snapshot.status,
      balanceCny: site.snapshot.balance_cny ?? null,
      balanceUsd: site.snapshot.balance_usd ?? null,
      remainingPercent: site.snapshot.remaining_percent ?? null,
    }))

  let availableChannelCount = 0
  let disabledChannelCount = 0
  let autoDisabledChannelCount = 0
  let availableGroupCount = 0
  let partialGroupCount = 0
  let unavailableGroupCount = 0
  const partialGroups: UpstreamFlowGroupSummaryItem[] = []
  const unavailableGroups: UpstreamFlowGroupSummaryItem[] = []
  for (const node of nodes) {
    if (node.kind === 'channel') {
      if (node.channelAvailability === 'available') {
        availableChannelCount += 1
      } else if (node.channelAvailability === 'auto_disabled') {
        autoDisabledChannelCount += 1
        disabledChannelCount += 1
      } else {
        disabledChannelCount += 1
      }
    } else if (node.kind === 'group') {
      if (node.groupAvailability === 'unavailable') {
        unavailableGroupCount += 1
        unavailableGroups.push({
          id: node.id,
          name: node.label,
          availability: 'unavailable',
          enabledChannelCount: node.enabledChannelCount ?? 0,
          channelCount: node.channelCount,
          autoDisabledChannelCount: node.autoDisabledChannelCount ?? 0,
          manualDisabledChannelCount: node.manualDisabledChannelCount ?? 0,
          hasLowBalanceAlert: node.hasLowBalanceAlert === true,
          hasQueryErrorAlert: node.hasQueryErrorAlert === true,
        })
      } else if (node.groupAvailability === 'partial') {
        partialGroupCount += 1
        partialGroups.push({
          id: node.id,
          name: node.label,
          availability: 'partial',
          enabledChannelCount: node.enabledChannelCount ?? 0,
          channelCount: node.channelCount,
          autoDisabledChannelCount: node.autoDisabledChannelCount ?? 0,
          manualDisabledChannelCount: node.manualDisabledChannelCount ?? 0,
          hasLowBalanceAlert: node.hasLowBalanceAlert === true,
          hasQueryErrorAlert: node.hasQueryErrorAlert === true,
        })
      } else {
        availableGroupCount += 1
      }
    }
  }

  partialGroups.sort(
    (a, b) =>
      a.enabledChannelCount / Math.max(a.channelCount, 1) -
        b.enabledChannelCount / Math.max(b.channelCount, 1) ||
      a.name.localeCompare(b.name)
  )
  unavailableGroups.sort(
    (a, b) =>
      b.autoDisabledChannelCount - a.autoDisabledChannelCount ||
      a.name.localeCompare(b.name)
  )

  const hasPeerContext =
    hasChannelFilter &&
    [...summaryChannels].some((id) => !channelFilterSet.has(id))

  return {
    mode,
    stages,
    nodes,
    links,
    summary: {
      siteCount: summarySites.size,
      channelCount: summaryChannels.size,
      availableChannelCount,
      disabledChannelCount,
      autoDisabledChannelCount,
      groupCount: summaryGroups.size,
      availableGroupCount,
      partialGroupCount,
      unavailableGroupCount,
      modelCount: summaryModels.size,
      alertSiteCount: alertSites.length,
      totalQuota,
      totalTokens,
      totalRequests,
      unmappedFlowRowCount,
    },
    selectionDetail,
    alertSites,
    partialGroups,
    unavailableGroups,
    matchedSiteKeys: [...summarySites],
    hasPeerContext,
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : undefined
}

function sankeyDatumSource(
  datum: Record<string, unknown>
): Record<string, unknown> {
  const nested = datum.datum
  if (Array.isArray(nested)) {
    const depth = finiteNumber(datum.depth)
    return asRecord(nested[depth]) ?? asRecord(nested[0]) ?? datum
  }
  return asRecord(nested) ?? datum
}

function sankeyDatumField(
  datum: Record<string, unknown>,
  key: string
): unknown {
  if (datum[key] !== undefined) return datum[key]
  return sankeyDatumSource(datum)[key]
}

function isUpstreamFlowStage(value: unknown): value is UpstreamFlowStage {
  return (
    typeof value === 'string' &&
    UPSTREAM_FLOW_STAGES.has(value as UpstreamFlowStage)
  )
}

export function extractUpstreamFlowChartDatum(event: unknown): unknown {
  const record = asRecord(event)
  if (!record) return undefined
  if (record.datum !== undefined && record.datum !== null) return record.datum

  const itemRecord = asRecord(record.item)
  if (itemRecord?.datum !== undefined && itemRecord.datum !== null) {
    return itemRecord.datum
  }
  const contextRecord = asRecord(itemRecord?.context)
  const contextData = contextRecord?.data
  if (Array.isArray(contextData)) return contextData[0]
  if (contextData !== undefined && contextData !== null) return contextData

  const itemData = itemRecord?.data
  if (Array.isArray(itemData)) return itemData[0]
  if (itemData !== undefined && itemData !== null) return itemData

  return undefined
}

export function upstreamFlowSelectionFromDatum(
  datum: unknown
): UpstreamFlowSelection | undefined {
  const record = asRecord(datum)
  if (!record) return undefined

  const source = sankeyDatumField(record, 'source')
  const target = sankeyDatumField(record, 'target')
  if (typeof source === 'string' && typeof target === 'string') {
    return { type: 'link', source, target }
  }

  const key = sankeyDatumField(record, 'key')
  const kind = sankeyDatumField(record, 'kind')
  if (typeof key === 'string' && isUpstreamFlowStage(kind)) {
    return { type: 'node', kind, id: key }
  }
  return undefined
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type UpstreamFlowVChartSpec = Record<string, any>

export function buildUpstreamFlowSankeySpec(
  data: UpstreamFlowBuildResult,
  title: string,
  labels: UpstreamFlowSankeyLabels,
  textColor?: string,
  ratios?: {
    channels?: Record<number, number>
    groups?: Record<string, number>
  }
): UpstreamFlowVChartSpec {
  const labelColor = textColor ?? DEFAULT_LABEL_COLOR
  const isStaticMode = data.mode === 'topology' || data.mode === 'balance'
  const peerContext = data.hasPeerContext === true
  const locale = labels.locale
  const theme = labels.theme ?? 'light'

  const isLinkDatum = (datum: Record<string, unknown>) =>
    sankeyDatumField(datum, 'source') !== undefined &&
    sankeyDatumField(datum, 'target') !== undefined

  const datumNumber = (datum: Record<string, unknown>, key: string) =>
    finiteNumber(sankeyDatumField(datum, key))

  const datumFlag = (datum: Record<string, unknown>, key: string) =>
    sankeyDatumField(datum, key) === true

  const formatSharePct = (datum: Record<string, unknown>) =>
    `${(datumNumber(datum, 'share') * 100).toFixed(1)}%`

  const richPalette =
    theme === 'dark'
      ? {
          text: labelColor,
          muted: '#94A3B8',
          dangerText: '#FCA5A5',
          dangerBadgeBg: '#DC2626',
          dangerBadgeText: '#FFFFFF',
          errorTintBg: '#7F1D1D',
          errorTintText: '#FECACA',
          warnBadgeBg: '#92400E',
          warnBadgeText: '#FEF3C7',
          manualBadgeBg: '#334155',
          manualBadgeText: '#CBD5E1',
        }
      : {
          text: labelColor,
          muted: '#64748B',
          dangerText: '#B91C1C',
          dangerBadgeBg: '#DC2626',
          dangerBadgeText: '#FFFFFF',
          errorTintBg: '#FEE2E2',
          errorTintText: '#B91C1C',
          warnBadgeBg: '#FDE68A',
          warnBadgeText: '#78350F',
          manualBadgeBg: '#E2E8F0',
          manualBadgeText: '#475569',
        }

  const trimForBadge = (text: string, maxChars = 24) =>
    text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text

  const nodeLabels = (node: UpstreamFlowNode) => {
    let ratio: number | undefined
    if (node.kind === 'channel' && node.channelId != null) {
      ratio = ratios?.channels?.[node.channelId]
    } else if (node.kind === 'group') {
      ratio = ratios?.groups?.[node.label]
    }
    const ratioLabel = formatChannelRatio(ratio, locale)
    return {
      name: ratioLabel
        ? `${node.displayLabel} · ${ratioLabel}`
        : node.displayLabel,
      rawLabel: node.label,
      ratioLabel,
    }
  }

  const buildNodeRichLabel = (
    fallbackText: string,
    datum: Record<string, unknown> | undefined
  ) => {
    if (!datum) return fallbackText
    const rawLabel = String(
      sankeyDatumField(datum, 'rawLabel') ?? fallbackText ?? ''
    )
    const kind = sankeyDatumField(datum, 'kind') as
      | UpstreamFlowStage
      | undefined
    const dimmed = datumFlag(datum, 'dimmed')
    let textOpacity = 1
    let badgeBgOpacity = 1
    if (dimmed) {
      textOpacity = peerContext ? 0.82 : 0.36
      badgeBgOpacity = peerContext ? 0.72 : 0.32
    }

    const makeBadge = (text: string, bg: string, fg: string) => ({
      text: ` ${text} `,
      fill: fg,
      background: bg,
      fontSize: 10,
      fontWeight: '600',
      lineHeight: 15,
      fillOpacity: textOpacity,
      backgroundOpacity: badgeBgOpacity,
    })

    const spacer = { text: '  ', fontSize: 11, lineHeight: 16 }

    if (kind === 'upstream') {
      const status = sankeyDatumField(datum, 'balanceStatus') as
        | UpstreamBalanceStatus
        | undefined
      const balanceCny = sankeyDatumField(datum, 'balanceCny') as
        | number
        | null
        | undefined
      const remainingPercent = sankeyDatumField(datum, 'remainingPercent') as
        | number
        | null
        | undefined
      const nameSpan = {
        text:
          status === 'error' || status === 'low'
            ? trimForBadge(rawLabel, 22)
            : rawLabel,
        fill: status === 'error' ? richPalette.dangerText : richPalette.text,
        fontSize: 11,
        fontWeight: status === 'error' || status === 'low' ? '600' : '500',
        lineHeight: 16,
        fillOpacity: textOpacity,
      }
      if (status === 'error') {
        return {
          type: 'rich',
          text: [
            nameSpan,
            spacer,
            makeBadge(
              `! ${labels.errorShort}`,
              richPalette.dangerBadgeBg,
              richPalette.dangerBadgeText
            ),
          ],
        }
      }
      if (status === 'unlimited') {
        return {
          type: 'rich',
          text: [
            nameSpan,
            spacer,
            {
              text: labels.unlimitedShort,
              fill: richPalette.muted,
              fontSize: 10.5,
              fontWeight: '500',
              lineHeight: 16,
              fillOpacity: textOpacity,
            },
          ],
        }
      }
      const money = formatCompactCnyTag(balanceCny, locale)
      if (!money) {
        return { type: 'rich', text: [nameSpan] }
      }
      const pct =
        remainingPercent != null && Number.isFinite(remainingPercent)
          ? ` (${Math.round(remainingPercent)}%)`
          : ''
      if (status === 'low') {
        return {
          type: 'rich',
          text: [
            nameSpan,
            spacer,
            makeBadge(
              `▲ ${money}${pct}`,
              richPalette.warnBadgeBg,
              richPalette.warnBadgeText
            ),
          ],
        }
      }
      return {
        type: 'rich',
        text: [
          nameSpan,
          spacer,
          {
            text: `${money}${pct}`,
            fill: richPalette.muted,
            fontSize: 10.5,
            fontWeight: '500',
            lineHeight: 16,
            fillOpacity: textOpacity,
          },
        ],
      }
    }

    if (kind === 'channel') {
      const avail = sankeyDatumField(datum, 'channelAvailability') as
        | UpstreamChannelAvailability
        | undefined
      if (avail === 'auto_disabled') {
        return {
          type: 'rich',
          text: [
            {
              text: trimForBadge(rawLabel, 22),
              fill: richPalette.dangerText,
              fontSize: 11,
              fontWeight: '600',
              lineHeight: 16,
              fillOpacity: textOpacity,
            },
            spacer,
            makeBadge(
              `! ${labels.autoDisabled}`,
              richPalette.dangerBadgeBg,
              richPalette.dangerBadgeText
            ),
          ],
        }
      }
      if (avail === 'manually_disabled') {
        return {
          type: 'rich',
          text: [
            {
              text: trimForBadge(rawLabel, 22),
              fill: richPalette.muted,
              fontSize: 11,
              fontWeight: '400',
              lineThrough: true,
              lineHeight: 16,
              fillOpacity: textOpacity,
            },
            spacer,
            makeBadge(
              `⊘ ${labels.manualDisabled}`,
              richPalette.manualBadgeBg,
              richPalette.manualBadgeText
            ),
          ],
        }
      }
      return {
        type: 'rich',
        text: [
          {
            text: rawLabel,
            fill: richPalette.text,
            fontSize: 11,
            fontWeight: '500',
            lineHeight: 16,
            fillOpacity: textOpacity,
          },
        ],
      }
    }

    if (kind === 'group') {
      const avail = sankeyDatumField(datum, 'groupAvailability') as
        | UpstreamGroupAvailability
        | undefined
      const enabledCount = datumNumber(datum, 'enabledChannelCount')
      const totalCount = datumNumber(datum, 'channelCount')
      const hasLow = datumFlag(datum, 'hasLowBalanceAlert')
      const hasErr = datumFlag(datum, 'hasQueryErrorAlert')

      if (avail === 'unavailable') {
        return {
          type: 'rich',
          text: [
            {
              text: trimForBadge(rawLabel, 22),
              fill: richPalette.dangerText,
              fontSize: 11,
              fontWeight: '600',
              lineHeight: 16,
              fillOpacity: textOpacity,
            },
            spacer,
            makeBadge(
              `✕ ${labels.groupUnavailable}`,
              richPalette.dangerBadgeBg,
              richPalette.dangerBadgeText
            ),
          ],
        }
      }
      if (avail === 'partial') {
        return {
          type: 'rich',
          text: [
            {
              text: trimForBadge(rawLabel, 22),
              fill: richPalette.text,
              fontSize: 11,
              fontWeight: '600',
              lineHeight: 16,
              fillOpacity: textOpacity,
            },
            spacer,
            makeBadge(
              `▲ ${labels.availableRatio(enabledCount, totalCount)}`,
              richPalette.warnBadgeBg,
              richPalette.warnBadgeText
            ),
          ],
        }
      }
      if (hasErr) {
        return {
          type: 'rich',
          text: [
            {
              text: trimForBadge(rawLabel, 22),
              fill: richPalette.text,
              fontSize: 11,
              fontWeight: '500',
              lineHeight: 16,
              fillOpacity: textOpacity,
            },
            spacer,
            makeBadge(
              `! ${labels.queryErrorBadge}`,
              richPalette.errorTintBg,
              richPalette.errorTintText
            ),
          ],
        }
      }
      if (hasLow) {
        return {
          type: 'rich',
          text: [
            {
              text: trimForBadge(rawLabel, 22),
              fill: richPalette.text,
              fontSize: 11,
              fontWeight: '500',
              lineHeight: 16,
              fillOpacity: textOpacity,
            },
            spacer,
            makeBadge(
              `▲ ${labels.lowBalanceBadge}`,
              richPalette.warnBadgeBg,
              richPalette.warnBadgeText
            ),
          ],
        }
      }
    }

    if (kind === 'model') {
      const avail = sankeyDatumField(datum, 'modelAvailability') as
        | UpstreamGroupAvailability
        | undefined
      const enabledCount = datumNumber(datum, 'enabledChannelCount')
      const totalCount = datumNumber(datum, 'channelCount')

      if (avail === 'unavailable') {
        return {
          type: 'rich',
          text: [
            {
              text: trimForBadge(rawLabel, 24),
              fill: richPalette.dangerText,
              fontSize: 11,
              fontWeight: '600',
              lineHeight: 16,
              fillOpacity: textOpacity,
            },
            spacer,
            makeBadge(
              `✕ ${labels.groupUnavailable}`,
              richPalette.dangerBadgeBg,
              richPalette.dangerBadgeText
            ),
          ],
        }
      }
      if (avail === 'partial') {
        return {
          type: 'rich',
          text: [
            {
              text: trimForBadge(rawLabel, 24),
              fill: richPalette.text,
              fontSize: 11,
              fontWeight: '600',
              lineHeight: 16,
              fillOpacity: textOpacity,
            },
            spacer,
            makeBadge(
              `▲ ${labels.availableRatio(enabledCount, totalCount)}`,
              richPalette.warnBadgeBg,
              richPalette.warnBadgeText
            ),
          ],
        }
      }
    }

    return {
      type: 'rich',
      text: [
        {
          text: rawLabel,
          fill: richPalette.text,
          fontSize: 11,
          fontWeight: '500',
          lineHeight: 16,
          fillOpacity: textOpacity,
        },
      ],
    }
  }

  const groupAlertSummary = (datum: Record<string, unknown>) => {
    const parts: string[] = []
    const lowCount = datumNumber(datum, 'lowBalanceChannelCount')
    const errCount = datumNumber(datum, 'queryErrorChannelCount')
    if (lowCount > 0) parts.push(labels.groupLowBalanceAlert(lowCount))
    if (errCount > 0) parts.push(labels.groupQueryErrorAlert(errCount))
    return parts.join(' · ')
  }

  const balanceLineText = (datum: Record<string, unknown>) => {
    const status = sankeyDatumField(datum, 'balanceStatus') as
      | UpstreamBalanceStatus
      | undefined
    const source = sankeyDatumField(datum, 'balanceSource') as
      | UpstreamChannelBalanceSource
      | undefined
    const balanceCny = sankeyDatumField(datum, 'balanceCny') as
      | number
      | null
      | undefined
    const remainingPercent = sankeyDatumField(datum, 'remainingPercent') as
      | number
      | null
      | undefined
    const base = labels.formatBalance(status, balanceCny, remainingPercent)
    if (!base) return ''
    if (source === 'independent') {
      return `${labels.balanceIndependent} · ${base}`
    }
    if (source === 'follows_site') {
      return `${labels.balanceShared} · ${base}`
    }
    return base
  }

  const formatAvailabilityText = (
    avail: UpstreamGroupAvailability | undefined,
    en: number,
    total: number
  ) => {
    if (avail === 'unavailable') {
      return `${labels.groupUnavailable} (${en}/${total})`
    }
    if (avail === 'partial') {
      return `${labels.groupPartial} (${en}/${total})`
    }
    return `${labels.groupAvailable} (${en}/${total})`
  }

  const tooltipContent = isStaticMode
    ? [
        {
          key: labels.upstream,
          value: (datum: Record<string, unknown>) =>
            String(sankeyDatumField(datum, 'siteName') ?? ''),
          visible: (datum: Record<string, unknown>) =>
            !isLinkDatum(datum) &&
            sankeyDatumField(datum, 'kind') === 'channel' &&
            Boolean(sankeyDatumField(datum, 'siteName')),
        },
        {
          key: labels.channelBalance,
          value: (datum: Record<string, unknown>) => balanceLineText(datum),
          visible: (datum: Record<string, unknown>) =>
            !isLinkDatum(datum) &&
            sankeyDatumField(datum, 'kind') === 'channel' &&
            Boolean(balanceLineText(datum)),
        },
        {
          key: labels.balance,
          value: (datum: Record<string, unknown>) => balanceLineText(datum),
          visible: (datum: Record<string, unknown>) =>
            !isLinkDatum(datum) &&
            sankeyDatumField(datum, 'kind') === 'upstream' &&
            Boolean(balanceLineText(datum)),
        },
        {
          key: labels.groupBalancePool,
          value: (datum: Record<string, unknown>) =>
            labels.formatCny(
              sankeyDatumField(datum, 'balanceCny') as number | null | undefined
            ),
          visible: (datum: Record<string, unknown>) =>
            !isLinkDatum(datum) &&
            sankeyDatumField(datum, 'kind') === 'group' &&
            sankeyDatumField(datum, 'balanceCny') != null,
        },
        {
          key: labels.channelStatus,
          value: (datum: Record<string, unknown>) => {
            const avail = getChannelAvailability(
              datumNumber(datum, 'channelStatus')
            )
            if (avail === 'available') return labels.enabled
            if (avail === 'auto_disabled') return labels.autoDisabled
            return labels.manualDisabled
          },
          visible: (datum: Record<string, unknown>) =>
            !isLinkDatum(datum) &&
            sankeyDatumField(datum, 'kind') === 'channel',
        },
        {
          key: labels.availability,
          value: (datum: Record<string, unknown>) =>
            formatAvailabilityText(
              sankeyDatumField(datum, 'groupAvailability') as
                | UpstreamGroupAvailability
                | undefined,
              datumNumber(datum, 'enabledChannelCount'),
              datumNumber(datum, 'channelCount')
            ),
          visible: (datum: Record<string, unknown>) =>
            !isLinkDatum(datum) && sankeyDatumField(datum, 'kind') === 'group',
        },
        {
          key: labels.modelAvailability ?? labels.availability,
          value: (datum: Record<string, unknown>) =>
            formatAvailabilityText(
              sankeyDatumField(datum, 'modelAvailability') as
                | UpstreamGroupAvailability
                | undefined,
              datumNumber(datum, 'enabledChannelCount'),
              datumNumber(datum, 'channelCount')
            ),
          visible: (datum: Record<string, unknown>) =>
            !isLinkDatum(datum) &&
            sankeyDatumField(datum, 'kind') === 'model' &&
            sankeyDatumField(datum, 'key') !== OTHER_MODEL_NODE_ID,
        },
        {
          key: labels.alerts,
          value: (datum: Record<string, unknown>) => groupAlertSummary(datum),
          visible: (datum: Record<string, unknown>) =>
            !isLinkDatum(datum) &&
            sankeyDatumField(datum, 'kind') === 'group' &&
            Boolean(groupAlertSummary(datum)),
        },
        {
          key: labels.channels,
          value: (datum: Record<string, unknown>) =>
            formatNumber(datumNumber(datum, 'channelCount'), locale),
          visible: (datum: Record<string, unknown>) =>
            isLinkDatum(datum) || sankeyDatumField(datum, 'kind') !== 'channel',
        },
        {
          key: labels.upstreamSites,
          value: (datum: Record<string, unknown>) =>
            formatNumber(datumNumber(datum, 'siteCount'), locale),
          visible: (datum: Record<string, unknown>) =>
            !isLinkDatum(datum) &&
            (sankeyDatumField(datum, 'kind') === 'group' ||
              sankeyDatumField(datum, 'kind') === 'model'),
        },
        {
          key: labels.groups,
          value: (datum: Record<string, unknown>) =>
            formatNumber(datumNumber(datum, 'groupCount'), locale),
          visible: (datum: Record<string, unknown>) =>
            !isLinkDatum(datum) && sankeyDatumField(datum, 'kind') !== 'group',
        },
        {
          key: labels.configuredModels,
          value: (datum: Record<string, unknown>) =>
            formatNumber(datumNumber(datum, 'modelCount'), locale),
          visible: (datum: Record<string, unknown>) =>
            !isLinkDatum(datum) && sankeyDatumField(datum, 'kind') !== 'model',
        },
        {
          key: labels.priorityWeight,
          value: (datum: Record<string, unknown>) =>
            `${formatNumber(datumNumber(datum, 'priority'), locale)} / ${formatNumber(datumNumber(datum, 'weight'), locale)}`,
          visible: (datum: Record<string, unknown>) =>
            !isLinkDatum(datum) &&
            sankeyDatumField(datum, 'kind') === 'channel' &&
            (datumNumber(datum, 'priority') !== 0 ||
              datumNumber(datum, 'weight') !== 0),
        },
        {
          key: labels.share,
          value: formatSharePct,
          visible: (datum: Record<string, unknown>) =>
            datumNumber(datum, 'share') > 0,
        },
      ]
    : [
        {
          key: labels.quota,
          value: (datum: Record<string, unknown>) =>
            labels.formatQuota(datumNumber(datum, 'quota')),
        },
        {
          key: labels.tokens,
          value: (datum: Record<string, unknown>) =>
            formatNumber(datumNumber(datum, 'tokens'), locale),
        },
        {
          key: labels.requests,
          value: (datum: Record<string, unknown>) =>
            formatNumber(datumNumber(datum, 'requests'), locale),
        },
        {
          key: labels.channelStatus,
          value: (datum: Record<string, unknown>) => {
            const avail = getChannelAvailability(
              datumNumber(datum, 'channelStatus')
            )
            if (avail === 'available') return labels.enabled
            if (avail === 'auto_disabled') return labels.autoDisabled
            return labels.manualDisabled
          },
          visible: (datum: Record<string, unknown>) =>
            !isLinkDatum(datum) &&
            sankeyDatumField(datum, 'kind') === 'channel',
        },
        {
          key: labels.availability,
          value: (datum: Record<string, unknown>) =>
            formatAvailabilityText(
              sankeyDatumField(datum, 'groupAvailability') as
                | UpstreamGroupAvailability
                | undefined,
              datumNumber(datum, 'enabledChannelCount'),
              datumNumber(datum, 'channelCount')
            ),
          visible: (datum: Record<string, unknown>) =>
            !isLinkDatum(datum) && sankeyDatumField(datum, 'kind') === 'group',
        },
        {
          key: labels.modelAvailability ?? labels.availability,
          value: (datum: Record<string, unknown>) =>
            formatAvailabilityText(
              sankeyDatumField(datum, 'modelAvailability') as
                | UpstreamGroupAvailability
                | undefined,
              datumNumber(datum, 'enabledChannelCount'),
              datumNumber(datum, 'channelCount')
            ),
          visible: (datum: Record<string, unknown>) =>
            !isLinkDatum(datum) &&
            sankeyDatumField(datum, 'kind') === 'model' &&
            sankeyDatumField(datum, 'key') !== OTHER_MODEL_NODE_ID,
        },
        {
          key: labels.alerts,
          value: (datum: Record<string, unknown>) => groupAlertSummary(datum),
          visible: (datum: Record<string, unknown>) =>
            !isLinkDatum(datum) &&
            sankeyDatumField(datum, 'kind') === 'group' &&
            Boolean(groupAlertSummary(datum)),
        },
        {
          key: labels.balance,
          value: (datum: Record<string, unknown>) => balanceLineText(datum),
          visible: (datum: Record<string, unknown>) =>
            !isLinkDatum(datum) &&
            sankeyDatumField(datum, 'kind') !== 'group' &&
            Boolean(balanceLineText(datum)),
        },
        {
          key: labels.groupBalancePool,
          value: (datum: Record<string, unknown>) =>
            labels.formatCny(
              sankeyDatumField(datum, 'balanceCny') as number | null | undefined
            ),
          visible: (datum: Record<string, unknown>) =>
            !isLinkDatum(datum) &&
            sankeyDatumField(datum, 'kind') === 'group' &&
            sankeyDatumField(datum, 'balanceCny') != null,
        },
        {
          key: labels.share,
          value: formatSharePct,
          visible: (datum: Record<string, unknown>) =>
            datumNumber(datum, 'share') > 0,
        },
      ]

  const stageCounts = new Map<UpstreamFlowStage, number>()
  for (const node of data.nodes) {
    stageCounts.set(node.kind, (stageCounts.get(node.kind) ?? 0) + 1)
  }
  const maxStageNodes = Math.max(1, ...stageCounts.values())
  let nodeGap = 14
  let minNodeHeight = 10
  if (maxStageNodes > 36) {
    nodeGap = 4
    minNodeHeight = 6
  } else if (maxStageNodes > 20) {
    nodeGap = 8
    minNodeHeight = 8
  }

  return {
    type: 'sankey',
    data: [
      {
        id: 'upstream-flow',
        values: [
          {
            nodes: data.nodes.map((node) => ({
              key: node.id,
              ...nodeLabels(node),
              kind: node.kind,
              value: node.value,
              share: node.share,
              color: node.color,
              highlighted: node.highlighted,
              dimmed: node.dimmed,
              siteKey: node.siteKey,
              siteName: node.siteName,
              channelId: node.channelId,
              channelStatus: node.channelStatus,
              channelAvailability: node.channelAvailability,
              groupAvailability: node.groupAvailability,
              modelAvailability: node.modelAvailability,
              balanceStatus: node.balanceStatus,
              balanceSource: node.balanceSource,
              balanceCny: node.balanceCny,
              remainingPercent: node.remainingPercent,
              hasBalanceAlert: node.hasBalanceAlert,
              hasLowBalanceAlert: node.hasLowBalanceAlert,
              hasQueryErrorAlert: node.hasQueryErrorAlert,
              lowBalanceChannelCount: node.lowBalanceChannelCount,
              queryErrorChannelCount: node.queryErrorChannelCount,
              channelCount: node.channelCount,
              enabledChannelCount: node.enabledChannelCount,
              siteCount: node.siteCount,
              groupCount: node.groupCount,
              modelCount: node.modelCount,
              weight: node.weight,
              priority: node.priority,
              quota: node.quota,
              tokens: node.tokens,
              requests: node.requests,
            })),
            links: data.links.map((link) => ({
              source: link.source,
              target: link.target,
              linkKey: stableLinkKey(link.source, link.target),
              sourceLabel: link.sourceLabel,
              targetLabel: link.targetLabel,
              value: link.value,
              share: link.share,
              color: link.color,
              linkColor: link.linkColor,
              linkAlpha: link.linkAlpha,
              hoverColor: link.hoverColor,
              highlighted: link.highlighted,
              dimmed: link.dimmed,
              zIndex: link.zIndex,
              channelCount: link.channelCount,
              quota: link.quota,
              tokens: link.tokens,
              requests: link.requests,
            })),
          },
        ],
      },
    ],
    categoryField: 'name',
    sourceField: 'source',
    targetField: 'target',
    valueField: 'value',
    nodeKey: 'key',
    direction: 'horizontal',
    nodeAlign: 'justify',
    crossNodeAlign: 'middle',
    linkSortBy: (
      a: { value?: number; source?: string; target?: string; index?: number },
      b: { value?: number; source?: string; target?: string; index?: number }
    ) =>
      finiteNumber(b.value) - finiteNumber(a.value) ||
      `${a.source ?? ''}\u0000${a.target ?? ''}`.localeCompare(
        `${b.source ?? ''}\u0000${b.target ?? ''}`
      ) ||
      finiteNumber(a.index) - finiteNumber(b.index),
    nodeGap,
    nodeWidth: 12,
    minLinkHeight: 2,
    minNodeHeight,
    title: {
      visible: false,
      text: title,
    },
    legends: { visible: false },
    label: {
      visible: true,
      position: 'outside',
      offset: 6,
      limit: data.stages.length >= 4 ? 150 : 300,
      interactive: false,
      formatMethod: (text: string, datum: Record<string, unknown>) => {
        const label = buildNodeRichLabel(text, datum)
        if (typeof label === 'string') return label
        const ratio = sankeyDatumField(datum, 'ratioLabel')
        if (typeof ratio !== 'string') return label
        const [name, ...status] = label.text
        let ratioOpacity = 1
        if (datumFlag(datum, 'dimmed')) {
          ratioOpacity = peerContext ? 0.82 : 0.36
        }
        return {
          ...label,
          text: [
            { ...name, text: trimForBadge(name.text, status.length ? 16 : 22) },
            {
              text: `  ${ratio}`,
              fill: richPalette.muted,
              fontSize: 11,
              fontWeight: '500',
              lineHeight: 16,
              fillOpacity: ratioOpacity,
            },
            ...status,
          ],
        }
      },
      style: {
        fill: labelColor,
        fontSize: 11,
        fontWeight: 500,
        textAlign: 'center',
        textBaseline: 'middle',
        singleLine: true,
        ellipsis: true,
      },
    },
    node: {
      interactive: true,
      style: {
        cornerRadius: 0,
        fill: (datum: Record<string, unknown>) =>
          String(sankeyDatumField(datum, 'color') ?? DEFAULT_NODE_COLOR),
        fillOpacity: (datum: Record<string, unknown>) => {
          if (datumFlag(datum, 'dimmed')) return peerContext ? 0.65 : 0.16
          if (datumFlag(datum, 'highlighted')) return 1
          if (
            sankeyDatumField(datum, 'kind') === 'channel' &&
            sankeyDatumField(datum, 'channelAvailability') ===
              'manually_disabled'
          ) {
            return 0.78
          }
          return sankeyDatumField(datum, 'kind') === 'group' ? 0.95 : 0.96
        },
        stroke: 'transparent',
        lineWidth: 0,
        cursor: 'pointer',
        pickMode: 'accurate',
      },
      state: {
        hover: {
          fillOpacity: 1,
          stroke: 'transparent',
          lineWidth: 0,
        },
        selected: {
          fillOpacity: 1,
          stroke: 'transparent',
          lineWidth: 0,
        },
        blur: {
          fillOpacity: 0.18,
          stroke: 'transparent',
          lineWidth: 0,
        },
      },
    },
    link: {
      interactive: true,
      style: {
        fill: (datum: Record<string, unknown>) =>
          String(
            sankeyDatumField(datum, 'linkColor') ??
              sankeyDatumField(datum, 'color') ??
              DEFAULT_NODE_COLOR
          ),
        fillOpacity: (datum: Record<string, unknown>) => {
          if (datumFlag(datum, 'dimmed')) {
            if (peerContext) return theme === 'dark' ? 0.16 : 0.12
            return 0.025
          }
          if (datumFlag(datum, 'highlighted')) {
            return theme === 'dark' ? 0.52 : 0.48
          }
          return (
            finiteNumber(sankeyDatumField(datum, 'linkAlpha')) ||
            (theme === 'dark' ? 0.18 : 0.14)
          )
        },
        cursor: 'pointer',
        pickMode: 'accurate',
        boundsMode: 'accurate',
        zIndex: (datum: Record<string, unknown>) => {
          const zIndex = sankeyDatumField(datum, 'zIndex')
          if (zIndex !== undefined) return finiteNumber(zIndex)
          return 1_000_000_000 - datumNumber(datum, 'value')
        },
      },
      state: {
        hover: {
          fill: (datum: Record<string, unknown>) =>
            String(
              sankeyDatumField(datum, 'hoverColor') ??
                sankeyDatumField(datum, 'color') ??
                DEFAULT_NODE_COLOR
            ),
          fillOpacity: theme === 'dark' ? 0.52 : 0.48,
        },
        selected: {
          fill: (datum: Record<string, unknown>) =>
            String(
              sankeyDatumField(datum, 'hoverColor') ??
                sankeyDatumField(datum, 'color') ??
                DEFAULT_NODE_COLOR
            ),
          fillOpacity: theme === 'dark' ? 0.52 : 0.48,
        },
        blur: {
          fillOpacity: 0.08,
        },
      },
    },
    emphasis: { enable: false },
    tooltip: {
      trigger: 'hover',
      activeType: 'mark',
      dimension: { visible: false },
      group: { visible: false },
      mark: {
        checkOverlap: true,
        positionMode: 'pointer',
        visible: (datum: Record<string, unknown>) =>
          isLinkDatum(datum) || sankeyDatumField(datum, 'key') !== undefined,
        title: {
          value: (datum: Record<string, unknown>) => {
            const source = sankeyDatumField(datum, 'source')
            const target = sankeyDatumField(datum, 'target')
            if (source && target) {
              const sourceLabel = sankeyDatumField(datum, 'sourceLabel')
              const targetLabel = sankeyDatumField(datum, 'targetLabel')
              return `${String(sourceLabel ?? source)} → ${String(targetLabel ?? target)}`
            }
            return String(
              sankeyDatumField(datum, 'rawLabel') ??
                sankeyDatumField(datum, 'name') ??
                ''
            )
          },
        },
        content: [
          {
            key: labels.upstreamRatio,
            value: (datum: Record<string, unknown>) =>
              String(sankeyDatumField(datum, 'ratioLabel') ?? ''),
            visible: (datum: Record<string, unknown>) =>
              sankeyDatumField(datum, 'kind') === 'channel' &&
              Boolean(sankeyDatumField(datum, 'ratioLabel')),
          },
          {
            key: labels.groupRatio,
            value: (datum: Record<string, unknown>) =>
              String(sankeyDatumField(datum, 'ratioLabel') ?? ''),
            visible: (datum: Record<string, unknown>) =>
              sankeyDatumField(datum, 'kind') === 'group' &&
              Boolean(sankeyDatumField(datum, 'ratioLabel')),
          },
          ...tooltipContent,
        ],
      },
    },
    background: { fill: 'transparent' },
    animation: false,
  }
}
