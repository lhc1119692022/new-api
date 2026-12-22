import { useQuery, useQueryClient } from '@tanstack/react-query'
import { VChart } from '@visactor/react-vchart'
import {
  Activity,
  AlertTriangle,
  Ban,
  ChevronDown,
  ChevronUp,
  Coins,
  GitBranch,
  Hash,
  Info,
  Search,
  Wallet,
  XCircle,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { getGroups } from '@/features/channels/api'
import { channelsQueryKeys } from '@/features/channels/lib/channel-actions'
import { getFlowQuotaDates } from '@/features/dashboard/api'
import { getPricing } from '@/features/pricing/api'
import { parsePricingFilterOrderConfig } from '@/features/pricing/lib/filter-order-config'
import { formatNumber, formatQuota } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'
import {
  readCachedStatus,
  STATUS_QUERY_KEY,
  type StatusData,
} from '@/lib/status-query'
import { useThemeColor } from '@/lib/theme-color'
import { useChartTheme } from '@/lib/use-chart-theme'
import { cn } from '@/lib/utils'
import { VCHART_OPTION } from '@/lib/vchart'

import { getUpstreamChannelRatios } from '../api'
import { formatCNY, formatPercentValue } from '../lib/format'
import {
  UPSTREAM_FLOW_DARK_PALETTE,
  UPSTREAM_FLOW_LIGHT_PALETTE,
  UPSTREAM_FLOW_SEMANTIC_COLORS,
  buildUpstreamFlowData,
  buildUpstreamFlowSankeySpec,
  computeUpstreamFlowRangeTimestamps,
  extractUpstreamFlowChartDatum,
  getChannelAvailability,
  isSameUpstreamFlowSelection,
  parseChannelNodeId,
  parseGroupNodeId,
  upstreamFlowSelectionFromDatum,
  type UpstreamFlowSelection,
  type UpstreamFlowSelectionDetail,
  type UpstreamFlowStage,
  type UpstreamFlowThemeMode,
  type UpstreamFlowTimeRange,
  type UpstreamFlowWeightMode,
} from '../lib/upstream-flow'
import {
  EMPTY_UPSTREAM_FLOW_FILTERS,
  buildUpstreamFlowFilterFacets,
  buildUpstreamFlowVendorCatalog,
  hasActiveUpstreamFlowFilters,
  pruneIncompatibleModelFilters,
  type UpstreamFlowFilters,
} from '../lib/upstream-flow-filters'
import type {
  UpstreamBalanceOverview,
  UpstreamBalanceSiteView,
  UpstreamBalanceStatus,
} from '../types'
import {
  UpstreamFlowActiveFiltersBar,
  UpstreamFlowFilterTriggers,
  type UpstreamFlowSelectionChip,
} from './upstream-flow-filter-bar'

interface UpstreamFlowPanelProps {
  overview: UpstreamBalanceOverview
  sites?: UpstreamBalanceSiteView[]
  locale: string | undefined
  selection?: UpstreamFlowSelection
  onSelectionChange?: (selection: UpstreamFlowSelection | undefined) => void
  onSelectionDetailChange?: (detail: UpstreamFlowSelectionDetail | null) => void
  filters?: UpstreamFlowFilters
  onFiltersChange?: (filters: UpstreamFlowFilters) => void
  onMatchedSiteKeysChange?: (siteKeys: string[]) => void
  embedded?: boolean
}

const DEFAULT_VISIBLE_MODELS = 16

function isUsageWeightMode(mode: UpstreamFlowWeightMode): boolean {
  return mode === 'requests' || mode === 'tokens' || mode === 'quota'
}

function getWeightBasisHint(
  mode: UpstreamFlowWeightMode,
  t: (key: string) => string
): string | null {
  if (mode === 'topology') {
    return t('Equal weight per channel (1), split evenly by group')
  }
  if (mode === 'balance') {
    return t(
      'Weighted by available CNY balance without double-counting shared wallets'
    )
  }
  return null
}

function getAvailabilityDotColor(
  availability: 'available' | 'manually_disabled' | 'auto_disabled',
  healthyColor: string,
  unavailableColor: string,
  disabledColor: string
): string {
  if (availability === 'available') return healthyColor
  if (availability === 'auto_disabled') return unavailableColor
  return disabledColor
}

function formatDrilldownModelMetric(
  mode: UpstreamFlowWeightMode,
  item: {
    channelCount: number
    quota: number
    tokens: number
    requests: number
  },
  locale: string | undefined
): string {
  if (!isUsageWeightMode(mode)) {
    return `${item.channelCount}ch`
  }
  if (mode === 'quota') return formatQuota(item.quota)
  if (mode === 'tokens') return formatNumber(item.tokens, locale)
  return formatNumber(item.requests, locale)
}

function getModeTitle(
  mode: UpstreamFlowWeightMode,
  t: (key: string) => string
): string {
  switch (mode) {
    case 'balance':
      return t('Upstream Balance Distribution')
    case 'requests':
      return t('Upstream Request Flow')
    case 'tokens':
      return t('Upstream Token Flow')
    case 'quota':
      return t('Upstream Quota Flow')
    default:
      return t('Upstream Supply Topology')
  }
}

function getStageLabel(
  kind: UpstreamFlowStage | 'link',
  t: (key: string) => string
): string {
  switch (kind) {
    case 'upstream':
      return t('Upstream Source')
    case 'channel':
      return t('Channel')
    case 'group':
      return t('Group')
    case 'model':
      return t('Model')
    default:
      return t('Link')
  }
}

function formatFlowBalanceSummary(
  status: UpstreamBalanceStatus | undefined,
  balanceCny: number | null | undefined,
  remainingPercent: number | null | undefined,
  locale: string | undefined,
  t: (key: string) => string
): string {
  if (status === 'error') {
    if (balanceCny != null && Number.isFinite(balanceCny)) {
      return `${formatCNY(balanceCny, locale)} (${t('Query failed')})`
    }
    return t('Query failed')
  }
  if (status === 'unlimited') return t('Unlimited')
  if (status === 'ignored') return t('Ignored')
  if (status === 'unconfigured') return t('Unconfigured')
  if (balanceCny == null || !Number.isFinite(balanceCny)) return ''
  const cnyText = formatCNY(balanceCny, locale)
  if (remainingPercent != null && Number.isFinite(remainingPercent)) {
    return `${cnyText} (${formatPercentValue(remainingPercent, locale)})`
  }
  return cnyText
}

export function UpstreamFlowPanel(props: UpstreamFlowPanelProps) {
  const { t } = useTranslation()
  const { resolvedTheme, themeReady } = useChartTheme()
  const textColor = useThemeColor('--foreground')
  const themeMode: UpstreamFlowThemeMode =
    resolvedTheme === 'dark' ? 'dark' : 'light'

  const [mode, setMode] = useState<UpstreamFlowWeightMode>('topology')
  const [timeRange, setTimeRange] = useState<UpstreamFlowTimeRange>('7d')
  const [enabledOnly, setEnabledOnly] = useState(false)
  const [showModelColumn, setShowModelColumn] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [activeGroupTray, setActiveGroupTray] = useState<
    'partial' | 'unavailable' | null
  >(null)
  const queryClient = useQueryClient()
  const [uncontrolledSelection, setUncontrolledSelection] = useState<
    UpstreamFlowSelection | undefined
  >(undefined)
  const [uncontrolledFilters, setUncontrolledFilters] =
    useState<UpstreamFlowFilters>(EMPTY_UPSTREAM_FLOW_FILTERS)
  const [modelKeyword, setModelKeyword] = useState('')
  const [showAllModels, setShowAllModels] = useState(false)
  const [anchorMs, setAnchorMs] = useState(() => Date.now())

  const isControlledSelection = props.onSelectionChange !== undefined
  const activeSelection = isControlledSelection
    ? props.selection
    : uncontrolledSelection

  const isControlledFilters = props.onFiltersChange !== undefined
  const activeFilters = isControlledFilters
    ? (props.filters ?? EMPTY_UPSTREAM_FLOW_FILTERS)
    : uncontrolledFilters
  const hasActiveFilters = hasActiveUpstreamFlowFilters(activeFilters)

  const updateSelection = (next: UpstreamFlowSelection | undefined) => {
    setModelKeyword('')
    setShowAllModels(false)
    if (!next) {
      setActiveGroupTray(null)
    }
    if (isControlledSelection) {
      props.onSelectionChange?.(next)
    } else {
      setUncontrolledSelection(next)
    }
  }

  const usageMode = isUsageWeightMode(mode)

  const rangeTimestamps = useMemo(
    () => computeUpstreamFlowRangeTimestamps(timeRange, anchorMs),
    [timeRange, anchorMs]
  )

  const flowQuery = useQuery({
    queryKey: [
      'upstream-flow-usage',
      timeRange,
      rangeTimestamps.start_timestamp,
      rangeTimestamps.end_timestamp,
    ],
    enabled: usageMode,
    queryFn: async () => {
      const response = await getFlowQuotaDates(
        {
          start_timestamp: rangeTimestamps.start_timestamp,
          end_timestamp: rangeTimestamps.end_timestamp,
        },
        true
      )
      if (!response.success) {
        throw new Error(response.message || t('Failed to load flow data'))
      }
      return response.data ?? []
    },
  })

  const activeSites = props.sites ?? props.overview.sites

  const channelLabelMap = useMemo(() => {
    const nameCounts = new Map<string, number>()
    for (const site of activeSites) {
      for (const channel of site.channels) {
        const baseName = channel.channel_name.trim() || `#${channel.channel_id}`
        nameCounts.set(baseName, (nameCounts.get(baseName) ?? 0) + 1)
      }
    }
    const labels = new Map<number, string>()
    for (const site of activeSites) {
      for (const channel of site.channels) {
        const baseName = channel.channel_name.trim() || `#${channel.channel_id}`
        const isDuplicate = (nameCounts.get(baseName) ?? 0) > 1
        labels.set(
          channel.channel_id,
          isDuplicate ? `${baseName} (#${channel.channel_id})` : baseName
        )
      }
    }
    return labels
  }, [activeSites])

  const hasFlowDataSource =
    !collapsed &&
    (activeSites.some((site) => site.channels.length > 0) ||
      (usageMode && (flowQuery.data?.length ?? 0) > 0))

  const pricingCatalogQuery = useQuery({
    queryKey: ['pricing'],
    queryFn: async () => requireServerSuccess(await getPricing()),
    enabled: hasFlowDataSource,
    staleTime: 5 * 60 * 1000,
    retry: false,
    refetchOnWindowFocus: false,
    meta: { errorToast: false },
  })

  const cachedStatusRef = queryClient.getQueryData<StatusData>(STATUS_QUERY_KEY)
  const statusSnapshot = useMemo(
    () => cachedStatusRef ?? readCachedStatus(),
    [cachedStatusRef]
  )
  const filterOrder = useMemo(
    () =>
      parsePricingFilterOrderConfig(
        statusSnapshot?.pricing_filter_order ??
          (statusSnapshot?.data as StatusData | undefined)?.pricing_filter_order
      ),
    [statusSnapshot]
  )

  const vendorCatalog = useMemo(
    () => buildUpstreamFlowVendorCatalog(pricingCatalogQuery.data, filterOrder),
    [pricingCatalogQuery.data, filterOrder]
  )

  const updateFilters = (next: UpstreamFlowFilters) => {
    const vendorsChanged =
      next.vendors.length !== activeFilters.vendors.length ||
      next.vendors.some(
        (vendor, index) => vendor !== activeFilters.vendors[index]
      )
    const normalized: UpstreamFlowFilters = vendorsChanged
      ? {
          ...next,
          models: pruneIncompatibleModelFilters(
            next.vendors,
            next.models,
            vendorCatalog
          ),
        }
      : next
    if (
      activeSelection?.type === 'node' &&
      activeSelection.kind === 'model' &&
      !hasActiveUpstreamFlowFilters(normalized) &&
      !(usageMode && showModelColumn)
    ) {
      updateSelection(undefined)
    }
    if (isControlledFilters) {
      props.onFiltersChange?.(normalized)
    } else {
      setUncontrolledFilters(normalized)
    }
  }

  const clearAllFiltersAndSelection = () => {
    setActiveGroupTray(null)
    updateSelection(undefined)
    if (isControlledFilters) {
      props.onFiltersChange?.(EMPTY_UPSTREAM_FLOW_FILTERS)
    } else {
      setUncontrolledFilters(EMPTY_UPSTREAM_FLOW_FILTERS)
    }
  }

  const handleRemoveChannelFilter = (channelId: number) => {
    const nextChannelIds = activeFilters.channelIds.filter(
      (id) => id !== channelId
    )
    const nextFilters: UpstreamFlowFilters = {
      ...activeFilters,
      channelIds: nextChannelIds,
    }
    updateFilters(nextFilters)
    if (
      activeSelection?.type === 'node' &&
      activeSelection.kind === 'channel' &&
      parseChannelNodeId(activeSelection.id) === channelId
    ) {
      if (activeFilters.groups.length === 1 && activeFilters.groups[0]) {
        updateSelection({
          type: 'node',
          kind: 'group',
          id: `group:${activeFilters.groups[0]}`,
        })
      } else {
        updateSelection(undefined)
      }
    }
  }

  const handleRemoveGroupFilter = (groupName: string) => {
    const nextGroups = activeFilters.groups.filter((item) => item !== groupName)
    const nextFilters: UpstreamFlowFilters = {
      ...activeFilters,
      groups: nextGroups,
    }
    updateFilters(nextFilters)
    if (
      activeSelection?.type === 'node' &&
      activeSelection.kind === 'group' &&
      parseGroupNodeId(activeSelection.id) === groupName
    ) {
      if (
        activeFilters.channelIds.length === 1 &&
        activeFilters.channelIds[0] !== undefined
      ) {
        updateSelection({
          type: 'node',
          kind: 'channel',
          id: `channel:${activeFilters.channelIds[0]}`,
        })
      } else {
        updateSelection(undefined)
      }
    }
  }

  const handleFocusChannel = (channelId: number) => {
    if (activeFilters.channelIds.includes(channelId)) {
      handleRemoveChannelFilter(channelId)
      return
    }
    setActiveGroupTray(null)
    updateFilters({
      ...activeFilters,
      channelIds: [channelId],
    })
    updateSelection({
      type: 'node',
      kind: 'channel',
      id: `channel:${channelId}`,
    })
  }

  const handleFocusGroup = (
    groupName: string,
    options?: { keepTray?: boolean }
  ) => {
    if (activeFilters.groups.includes(groupName)) {
      if (options?.keepTray && activeGroupTray) {
        updateFilters({
          ...activeFilters,
          groups: activeFilters.groups.filter((item) => item !== groupName),
        })
        updateSelection({
          type: 'group_status',
          status: activeGroupTray,
        })
        return
      }
      handleRemoveGroupFilter(groupName)
      return
    }
    if (!options?.keepTray && activeGroupTray) {
      setActiveGroupTray(null)
    }
    updateFilters({
      ...activeFilters,
      groups: [groupName],
    })
    updateSelection({
      type: 'node',
      kind: 'group',
      id: `group:${groupName}`,
    })
  }

  const toggleModelFilter = (modelName: string) => {
    const exists = activeFilters.models.includes(modelName)
    const nextModels = exists
      ? activeFilters.models.filter((item) => item !== modelName)
      : [...activeFilters.models, modelName]
    updateFilters({
      ...activeFilters,
      models: nextModels,
    })
  }

  const filterFacets = useMemo(
    () =>
      buildUpstreamFlowFilterFacets({
        sites: activeSites,
        mode,
        flowRows: usageMode ? (flowQuery.data ?? []) : [],
        enabledOnly,
        filters: activeFilters,
        catalog: vendorCatalog,
        unassignedVendorLabel: t('Unassigned'),
      }),
    [
      activeSites,
      mode,
      usageMode,
      flowQuery.data,
      enabledOnly,
      activeFilters,
      vendorCatalog,
      t,
    ]
  )

  const flowData = useMemo(
    () =>
      buildUpstreamFlowData({
        overview: props.overview,
        sites: activeSites,
        mode,
        flowRows: usageMode ? (flowQuery.data ?? []) : [],
        enabledOnly,
        showModelColumn: usageMode && showModelColumn,
        otherModelLabel: t('Other models'),
        selection: activeSelection,
        filters: activeFilters,
        vendorCatalog,
        theme: themeMode,
        locale: props.locale,
        nodeLabels: {
          errorLabel: t('Error'),
          unlimitedLabel: t('Unlimited'),
          capPrefix: t('Cap '),
          disabledSuffix: t('Disabled'),
          manualDisabledLabel: t('Manual disabled'),
          autoDisabledLabel: t('Auto-disabled'),
          unavailableLabel: t('Not available'),
          availableRatioSuffix: t('available'),
          lowBalanceBadge: t('Low upstream balance'),
          queryErrorBadge: t('Balance error'),
          partialGroupsTitle: t('Partially available groups'),
          unavailableGroupsTitle: t('Unavailable groups'),
        },
      }),
    [
      props.overview,
      activeSites,
      mode,
      usageMode,
      flowQuery.data,
      enabledOnly,
      showModelColumn,
      activeSelection,
      activeFilters,
      vendorCatalog,
      themeMode,
      props.locale,
      t,
    ]
  )

  const onSelectionDetailChange = props.onSelectionDetailChange
  useEffect(() => {
    onSelectionDetailChange?.(flowData.selectionDetail)
  }, [flowData.selectionDetail, onSelectionDetailChange])

  const onMatchedSiteKeysChange = props.onMatchedSiteKeysChange
  useEffect(() => {
    onMatchedSiteKeysChange?.(flowData.matchedSiteKeys)
  }, [flowData.matchedSiteKeys, onMatchedSiteKeysChange])

  const modeTitle = getModeTitle(mode, t)

  const channelIds = useMemo(
    () =>
      activeSites
        .flatMap((site) => site.channels.map((channel) => channel.channel_id))
        .sort((left, right) => left - right),
    [activeSites]
  )
  const showRatios =
    !collapsed &&
    themeReady &&
    textColor !== undefined &&
    flowData.links.length > 0 &&
    !(usageMode && flowQuery.isError)
  const channelRatios = useQuery({
    queryKey: [...channelsQueryKeys.lists(), 'upstream-ratios', channelIds],
    queryFn: ({ signal }) => getUpstreamChannelRatios(channelIds, signal),
    enabled: showRatios && channelIds.length > 0,
    staleTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
    meta: { errorToast: false },
  })
  const billingGroups = useQuery({
    queryKey: ['groups', 'billing'],
    queryFn: async () => requireServerSuccess(await getGroups()),
    enabled: showRatios,
    staleTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
    meta: { errorToast: false },
  })

  const sankeySpec = useMemo(
    () =>
      buildUpstreamFlowSankeySpec(
        flowData,
        modeTitle,
        {
          upstream: t('Upstream Source'),
          channel: t('Channel'),
          group: t('Group'),
          model: t('Model'),
          channels: t('Channels'),
          groups: t('Groups'),
          upstreamSites: t('Upstream Sites'),
          configuredModels: t('Configured models'),
          upstreamRatio: t('Upstream ratio'),
          groupRatio: t('Group Ratio'),
          channelStatus: t('Channel status'),
          enabled: t('Available'),
          disabled: t('Disabled'),
          manualDisabled: t('Manual disabled'),
          autoDisabled: t('Auto-disabled'),
          availability: t('Group availability'),
          modelAvailability: t('Model availability'),
          groupAvailable: t('Available'),
          groupPartial: t('Partially available'),
          groupUnavailable: t('Not available'),
          availableRatio: (enabled, total) =>
            t('{{enabled}}/{{total}} available', { enabled, total }),
          alerts: t('Alerts'),
          lowBalanceBadge: t('Low upstream balance'),
          queryErrorBadge: t('Balance error'),
          errorShort: t('Error'),
          unlimitedShort: t('Unlimited'),
          groupLowBalanceAlert: (count) =>
            t('Low upstream balance ({{count}} channel(s))', { count }),
          groupQueryErrorAlert: (count) =>
            t('Balance query failed ({{count}} channel(s))', { count }),
          priorityWeight: t('Priority / Weight'),
          balance: t('Upstream balance'),
          channelBalance: t('Channel balance'),
          groupBalancePool: t('Upstream balance pool'),
          balanceIndependent: t('Channel cap'),
          balanceShared: t('Shared site wallet'),
          quota: t('Quota'),
          tokens: t('Tokens'),
          requests: t('Requests'),
          share: t('Share'),
          supplyLinks: t('Supply channels'),
          formatQuota: (value) => formatQuota(value),
          formatCny: (value) => formatCNY(value, props.locale),
          formatBalance: (status, balanceCny, remainingPercent) =>
            formatFlowBalanceSummary(
              status,
              balanceCny,
              remainingPercent,
              props.locale,
              t
            ),
          locale: props.locale,
          theme: themeMode,
        },
        textColor,
        {
          channels: channelRatios.data,
          groups: billingGroups.data?.group_ratio,
        }
      ),
    [
      flowData,
      modeTitle,
      props.locale,
      textColor,
      themeMode,
      channelRatios.data,
      billingGroups.data?.group_ratio,
      t,
    ]
  )

  const isFourColumn = flowData.stages.length >= 4
  const modelColumnForced = hasActiveFilters

  const chartHeight = useMemo(() => {
    const stageCounts = new Map<UpstreamFlowStage, number>()
    for (const node of flowData.nodes) {
      stageCounts.set(node.kind, (stageCounts.get(node.kind) ?? 0) + 1)
    }
    const maxStageNodes = Math.max(1, ...stageCounts.values())
    if (isFourColumn) {
      return Math.max(420, Math.min(1200, maxStageNodes * 24 + 88))
    }
    return Math.max(400, Math.min(860, maxStageNodes * 26 + 88))
  }, [flowData.nodes, isFourColumn])

  const handleModeChange = (nextMode: UpstreamFlowWeightMode) => {
    setMode(nextMode)
    if (isUsageWeightMode(nextMode) && !usageMode) {
      setAnchorMs(Date.now())
    }
    if (
      activeFilters.channelIds.length === 1 &&
      activeFilters.channelIds[0] !== undefined
    ) {
      updateSelection({
        type: 'node',
        kind: 'channel',
        id: `channel:${activeFilters.channelIds[0]}`,
      })
    } else {
      updateSelection(undefined)
    }
  }

  const handleTimeRangeChange = (nextRange: UpstreamFlowTimeRange) => {
    setTimeRange(nextRange)
    setAnchorMs(Date.now())
    if (
      activeFilters.channelIds.length === 1 &&
      activeFilters.channelIds[0] !== undefined
    ) {
      updateSelection({
        type: 'node',
        kind: 'channel',
        id: `channel:${activeFilters.channelIds[0]}`,
      })
    } else {
      updateSelection(undefined)
    }
  }

  const trayBaseFlowData = useMemo(() => {
    if (!activeGroupTray) return null
    return buildUpstreamFlowData({
      overview: props.overview,
      sites: activeSites,
      mode,
      flowRows: usageMode ? (flowQuery.data ?? []) : [],
      enabledOnly,
      showModelColumn: false,
      filters: {
        ...activeFilters,
        channelIds: [],
        groups: [],
      },
      vendorCatalog,
      theme: themeMode,
      locale: props.locale,
    })
  }, [
    activeGroupTray,
    props.overview,
    activeSites,
    mode,
    usageMode,
    flowQuery.data,
    enabledOnly,
    activeFilters,
    vendorCatalog,
    themeMode,
    props.locale,
  ])

  const handleChartPointerDown = (event: unknown) => {
    const datum = extractUpstreamFlowChartDatum(event)
    const clicked = upstreamFlowSelectionFromDatum(datum)
    if (!clicked) return
    if (clicked.type === 'node' && clicked.kind === 'channel') {
      const channelId = parseChannelNodeId(clicked.id)
      if (channelId !== null) {
        handleFocusChannel(channelId)
        return
      }
    }
    if (clicked.type === 'node' && clicked.kind === 'group') {
      const groupName = parseGroupNodeId(clicked.id)
      if (groupName !== null) {
        handleFocusGroup(groupName)
        return
      }
    }
    if (isSameUpstreamFlowSelection(activeSelection, clicked)) {
      updateSelection(undefined)
      return
    }
    if (activeGroupTray) {
      setActiveGroupTray(null)
    }
    updateSelection(clicked)
  }

  const handleToggleGroupStatusTray = (status: 'partial' | 'unavailable') => {
    const candidate: UpstreamFlowSelection = {
      type: 'group_status',
      status,
    }
    if (
      activeGroupTray === status &&
      isSameUpstreamFlowSelection(activeSelection, candidate)
    ) {
      updateSelection(undefined)
      return
    }
    setCollapsed(false)
    setActiveGroupTray(status)
    if (activeFilters.groups.length > 0) {
      updateFilters({
        ...activeFilters,
        groups: [],
      })
    }
    updateSelection(candidate)
  }

  const traySource = trayBaseFlowData ?? flowData
  let activeTrayGroups = traySource.partialGroups
  if (activeGroupTray === 'unavailable') {
    activeTrayGroups = traySource.unavailableGroups
  } else if (activeGroupTray === null) {
    activeTrayGroups = []
  }
  const isUnavailableTray = activeGroupTray === 'unavailable'
  const trayActiveChipClass = isUnavailableTray
    ? 'border-red-600 bg-red-600 text-white'
    : 'border-amber-600 bg-amber-500 text-white dark:text-slate-950'
  const trayIdleChipClass = isUnavailableTray
    ? 'border-red-500/35 bg-background text-red-700 hover:bg-red-500/12 dark:text-red-300'
    : 'border-amber-500/35 bg-background text-amber-900 hover:bg-amber-500/12 dark:text-amber-200'
  const trayIdleRatioClass = isUnavailableTray
    ? 'bg-red-500/15 text-red-700 dark:text-red-200'
    : 'bg-amber-500/15 text-amber-800 dark:text-amber-200'

  const isPartialStatusSelected =
    activeGroupTray === 'partial' ||
    (activeSelection?.type === 'group_status' &&
      activeSelection.status === 'partial')
  const isUnavailableStatusSelected =
    activeGroupTray === 'unavailable' ||
    (activeSelection?.type === 'group_status' &&
      activeSelection.status === 'unavailable')

  const peerChannels = useMemo(() => {
    if (activeFilters.channelIds.length === 0) return []
    const focusedIds = new Set(activeFilters.channelIds)
    const items: Array<{
      channelId: number
      channelName: string
      siteName: string
      status: number
    }> = []
    for (const node of flowData.nodes) {
      if (
        node.kind !== 'channel' ||
        node.channelId === undefined ||
        focusedIds.has(node.channelId)
      ) {
        continue
      }
      items.push({
        channelId: node.channelId,
        channelName: node.label,
        siteName: node.siteName ?? node.siteKey ?? '',
        status: node.channelStatus ?? 0,
      })
    }
    return items.sort(
      (a, b) =>
        Number(getChannelAvailability(b.status) === 'available') -
          Number(getChannelAvailability(a.status) === 'available') ||
        a.channelName.localeCompare(b.channelName)
    )
  }, [activeFilters.channelIds, flowData.nodes])

  const detail = flowData.selectionDetail
  const detailAvailability =
    detail?.groupAvailability ?? detail?.modelAvailability

  let selectionChip: UpstreamFlowSelectionChip | null = null
  if (activeSelection && detail) {
    const channelId =
      activeSelection.type === 'node' && activeSelection.kind === 'channel'
        ? parseChannelNodeId(activeSelection.id)
        : null
    const groupName =
      activeSelection.type === 'node' && activeSelection.kind === 'group'
        ? parseGroupNodeId(activeSelection.id)
        : null
    const coveredByChannelFilter =
      channelId !== null && activeFilters.channelIds.includes(channelId)
    const coveredByGroupFilter =
      groupName !== null && activeFilters.groups.includes(groupName)
    const coveredByModelFilter =
      activeSelection.type === 'node' &&
      activeSelection.kind === 'model' &&
      activeFilters.models.includes(detail.title)
    if (
      !coveredByChannelFilter &&
      !coveredByGroupFilter &&
      !coveredByModelFilter
    ) {
      selectionChip = {
        prefix: getStageLabel(detail.kind, t),
        label: detail.title,
        monospace: detail.kind === 'model',
        onRemove: () => updateSelection(undefined),
      }
    }
  }
  const filteredDetailModels = useMemo(() => {
    if (!detail) return []
    const query = modelKeyword.trim().toLowerCase()
    if (!query) return detail.models
    return detail.models.filter((item) =>
      item.model.toLowerCase().includes(query)
    )
  }, [detail, modelKeyword])

  const visibleDetailModels = showAllModels
    ? filteredDetailModels
    : filteredDetailModels.slice(0, DEFAULT_VISIBLE_MODELS)

  const semanticColors = UPSTREAM_FLOW_SEMANTIC_COLORS[themeMode]
  const healthyDotColor =
    themeMode === 'dark'
      ? UPSTREAM_FLOW_DARK_PALETTE[0]
      : UPSTREAM_FLOW_LIGHT_PALETTE[0]

  const weightBasisHint = getWeightBasisHint(mode, t)

  const renderChartBody = () => {
    if (usageMode && flowQuery.isLoading) {
      return (
        <div className='p-4'>
          <Skeleton className='h-[400px] w-full rounded-xl' />
        </div>
      )
    }

    if (usageMode && flowQuery.isError) {
      const errorMessage =
        flowQuery.error instanceof Error
          ? flowQuery.error.message
          : t('Please try again later.')
      return (
        <div className='p-6'>
          <ErrorState
            title={t('Failed to load flow data')}
            description={errorMessage}
            onRetry={() => {
              void flowQuery.refetch()
            }}
          />
        </div>
      )
    }

    if (flowData.links.length === 0) {
      if (hasActiveFilters) {
        return (
          <div className='p-6'>
            <EmptyState
              title={t('No matching routes for current filters')}
              description={t('Try adjusting or clearing the current filters.')}
              action={
                <div className='flex flex-wrap items-center justify-center gap-2'>
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    onClick={clearAllFiltersAndSelection}
                  >
                    {t('Clear filters')}
                  </Button>
                  {usageMode ? (
                    <Button
                      type='button'
                      size='sm'
                      variant='outline'
                      onClick={() => handleModeChange('topology')}
                    >
                      {t('Topology')}
                    </Button>
                  ) : null}
                  {!usageMode && enabledOnly ? (
                    <Button
                      type='button'
                      size='sm'
                      variant='outline'
                      onClick={() => setEnabledOnly(false)}
                    >
                      {t('Include disabled channels')}
                    </Button>
                  ) : null}
                </div>
              }
            />
          </div>
        )
      }

      if (usageMode) {
        return (
          <div className='p-6'>
            <EmptyState
              title={t('No upstream flow data in this time range')}
              description={t(
                'Switch to a wider time range or return to Topology mode to inspect configured channels.'
              )}
              action={
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  onClick={() => handleModeChange('topology')}
                >
                  {t('Topology')}
                </Button>
              }
            />
          </div>
        )
      }

      if (mode === 'balance') {
        return (
          <div className='p-6'>
            <EmptyState
              title={t('No monitored upstream balances available')}
              description={t(
                'Configure upstream balance monitoring below or switch back to Topology mode.'
              )}
              action={
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  onClick={() => handleModeChange('topology')}
                >
                  {t('Topology')}
                </Button>
              }
            />
          </div>
        )
      }

      return (
        <div className='p-6'>
          <EmptyState
            title={t('No upstream topology links available')}
            description={t(
              'Add channels in Channel Management or turn off the enabled-only filter.'
            )}
            action={
              enabledOnly ? (
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  onClick={() => setEnabledOnly(false)}
                >
                  {t('Include disabled channels')}
                </Button>
              ) : undefined
            }
          />
        </div>
      )
    }

    if (!themeReady || textColor === undefined) {
      return (
        <div className='p-4'>
          <Skeleton className='h-[400px] w-full rounded-xl' />
        </div>
      )
    }

    const filterKey = [
      activeFilters.vendors.join(','),
      activeFilters.models.join(','),
      activeFilters.channelIds.join(','),
      activeFilters.groups.join(','),
    ].join('|')
    const chartKey = [
      mode,
      timeRange,
      enabledOnly ? 'enabled' : 'all',
      isFourColumn ? '4col' : '3col',
      activeSites.length,
      flowData.nodes.length,
      flowData.links.length,
      themeMode,
      filterKey,
    ].join('-')

    return (
      <div
        role='region'
        aria-label={modeTitle}
        tabIndex={0}
        className='focus-visible:outline-ring overflow-x-auto px-4 pt-2 pb-1 focus-visible:-outline-offset-2'
      >
        <div
          style={{ height: `${chartHeight}px` }}
          className='w-full min-w-[800px]'
        >
          <VChart
            key={`upstream-flow-${chartKey}`}
            spec={sankeySpec}
            option={VCHART_OPTION}
            onPointerDown={handleChartPointerDown}
          />
        </div>
      </div>
    )
  }

  return (
    <section
      data-slot='upstream-flow-panel'
      className={cn(
        'min-w-0',
        !props.embedded && 'mr-card-paper overflow-hidden'
      )}
    >
      <div className='@container/flow flex flex-wrap items-center justify-between gap-3 px-4 py-2.5'>
        <div className='flex max-w-full min-w-0 flex-wrap items-center gap-2 @max-md/flow:w-full'>
          <Tabs
            value={mode}
            className='max-w-full min-w-0 @max-md/flow:w-full'
            onValueChange={(value) =>
              handleModeChange(value as UpstreamFlowWeightMode)
            }
          >
            <TabsList
              aria-label={t('Weight basis')}
              className='max-w-full flex-wrap group-data-horizontal/tabs:h-auto @max-md/flow:w-full @max-md/flow:[&_svg]:hidden'
            >
              <TabsTrigger value='topology' className='h-[26px] flex-auto'>
                <GitBranch className='h-3.5 w-3.5' aria-hidden='true' />
                {t('Topology')}
              </TabsTrigger>
              <TabsTrigger value='balance' className='h-[26px] flex-auto'>
                <Wallet className='h-3.5 w-3.5' aria-hidden='true' />
                {t('Balance')}
              </TabsTrigger>
              <TabsTrigger value='requests' className='h-[26px] flex-auto'>
                <Activity className='h-3.5 w-3.5' aria-hidden='true' />
                {t('Requests')}
              </TabsTrigger>
              <TabsTrigger value='tokens' className='h-[26px] flex-auto'>
                <Hash className='h-3.5 w-3.5' aria-hidden='true' />
                {t('Tokens')}
              </TabsTrigger>
              <TabsTrigger value='quota' className='h-[26px] flex-auto'>
                <Coins className='h-3.5 w-3.5' aria-hidden='true' />
                {t('Quota')}
              </TabsTrigger>
            </TabsList>
          </Tabs>

          {usageMode ? (
            <Tabs
              value={timeRange}
              onValueChange={(value) =>
                handleTimeRangeChange(value as UpstreamFlowTimeRange)
              }
            >
              <TabsList>
                <TabsTrigger value='24h'>24h</TabsTrigger>
                <TabsTrigger value='7d'>7d</TabsTrigger>
                <TabsTrigger value='30d'>30d</TabsTrigger>
              </TabsList>
            </Tabs>
          ) : null}

          {hasFlowDataSource || hasActiveFilters ? (
            <>
              <Separator
                orientation='vertical'
                className='mx-0.5 hidden h-4 sm:block'
              />
              <UpstreamFlowFilterTriggers
                facets={filterFacets}
                filters={activeFilters}
                mode={mode}
                locale={props.locale}
                themeMode={themeMode}
                onChange={updateFilters}
              />
            </>
          ) : null}
        </div>

        <div className='flex flex-wrap items-center gap-3'>
          {!usageMode ? (
            <div className='flex items-center gap-2'>
              <Switch
                key='upstream-flow-enabled-only'
                id='upstream-flow-enabled-only'
                checked={enabledOnly}
                onCheckedChange={(checked) => {
                  setEnabledOnly(checked)
                  updateSelection(undefined)
                }}
              />
              <Label
                htmlFor='upstream-flow-enabled-only'
                className='cursor-pointer text-xs font-normal'
              >
                {t('Enabled channels only')}
              </Label>
            </div>
          ) : (
            <div className='flex items-center gap-1.5'>
              <Switch
                key='upstream-flow-show-models'
                id='upstream-flow-show-models'
                checked={modelColumnForced || showModelColumn}
                disabled={modelColumnForced}
                onCheckedChange={(checked) => {
                  setShowModelColumn(checked)
                  updateSelection(undefined)
                }}
              />
              <Label
                htmlFor='upstream-flow-show-models'
                className={cn(
                  'text-xs font-normal',
                  modelColumnForced
                    ? 'text-muted-foreground cursor-not-allowed'
                    : 'cursor-pointer'
                )}
              >
                {t('Show model column')}
              </Label>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type='button'
                      className='text-muted-foreground hover:text-foreground inline-flex items-center'
                      aria-label={t('About model column')}
                    />
                  }
                >
                  <Info className='h-3.5 w-3.5' aria-hidden='true' />
                </TooltipTrigger>
                <TooltipContent>
                  <p className='max-w-xs text-xs'>
                    {modelColumnForced
                      ? t(
                          'Model column is expanded automatically while filters or channel/group focus are active.'
                        )
                      : t(
                          'Append the top 15 models as a 4th column and merge remaining models into Other.'
                        )}
                  </p>
                </TooltipContent>
              </Tooltip>
            </div>
          )}

          <Button
            type='button'
            size='xs'
            variant='ghost'
            onClick={() => setCollapsed((prev) => !prev)}
            className='text-muted-foreground hover:text-foreground gap-1'
          >
            {collapsed ? (
              <>
                <ChevronDown className='h-3.5 w-3.5' aria-hidden='true' />
                {t('Expand')}
              </>
            ) : (
              <>
                <ChevronUp className='h-3.5 w-3.5' aria-hidden='true' />
                {t('Collapse')}
              </>
            )}
          </Button>
        </div>
      </div>

      <div className='flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs'>
        <div className='flex flex-wrap items-center gap-x-2.5 gap-y-1'>
          <span className='text-foreground font-medium'>{modeTitle}</span>
          <span className='text-muted-foreground tabular-nums'>
            {t(
              '{{sites}} upstream · {{availableChannels}}/{{channels}} channels active · {{availableGroups}}/{{groups}} groups available',
              {
                sites: flowData.summary.siteCount,
                availableChannels: flowData.summary.availableChannelCount,
                channels: flowData.summary.channelCount,
                availableGroups:
                  flowData.summary.availableGroupCount +
                  flowData.summary.partialGroupCount,
                groups: flowData.summary.groupCount,
              }
            )}
            {flowData.stages.includes('model')
              ? ` · ${t('{{count}} model(s)', {
                  count: flowData.summary.modelCount,
                })}`
              : ''}
          </span>
          {flowData.summary.partialGroupCount > 0 ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type='button'
                    aria-pressed={isPartialStatusSelected}
                    aria-expanded={activeGroupTray === 'partial'}
                    onClick={() => handleToggleGroupStatusTray('partial')}
                    className={cn(
                      'inline-flex h-5 cursor-pointer items-center gap-1 rounded-full border px-2 text-[11px] font-medium transition-colors',
                      isPartialStatusSelected
                        ? 'border-amber-600 bg-amber-500 text-white shadow-2xs dark:border-amber-400 dark:bg-amber-500 dark:text-slate-950'
                        : 'border-amber-500/50 bg-amber-500/12 text-amber-800 hover:bg-amber-500/20 dark:border-amber-400/50 dark:bg-amber-500/15 dark:text-amber-200 dark:hover:bg-amber-500/25'
                    )}
                  />
                }
              >
                <AlertTriangle
                  className='h-3 w-3 shrink-0'
                  aria-hidden='true'
                />
                <span>
                  {t('{{count}} partial group(s)', {
                    count: flowData.summary.partialGroupCount,
                  })}
                </span>
                {activeGroupTray === 'partial' ? (
                  <ChevronUp className='h-3 w-3 shrink-0' aria-hidden='true' />
                ) : (
                  <ChevronDown
                    className='h-3 w-3 shrink-0'
                    aria-hidden='true'
                  />
                )}
              </TooltipTrigger>
              <TooltipContent className='max-w-xs space-y-1 text-xs'>
                <p className='font-medium'>
                  {t('Click to highlight in topology')}
                </p>
                <ul className='space-y-0.5 tabular-nums'>
                  {flowData.partialGroups.slice(0, 8).map((group) => (
                    <li key={group.id}>
                      {group.name} ({group.enabledChannelCount}/
                      {group.channelCount})
                    </li>
                  ))}
                </ul>
              </TooltipContent>
            </Tooltip>
          ) : null}
          {flowData.summary.unavailableGroupCount > 0 ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type='button'
                    aria-pressed={isUnavailableStatusSelected}
                    aria-expanded={activeGroupTray === 'unavailable'}
                    onClick={() => handleToggleGroupStatusTray('unavailable')}
                    className={cn(
                      'inline-flex h-5 cursor-pointer items-center gap-1 rounded-full border px-2 text-[11px] font-medium transition-colors',
                      isUnavailableStatusSelected
                        ? 'border-red-600 bg-red-600 text-white shadow-2xs dark:border-red-500 dark:bg-red-500 dark:text-white'
                        : 'border-red-500/55 bg-red-600/12 text-red-700 hover:bg-red-600/20 dark:border-red-400/50 dark:bg-red-500/18 dark:text-red-200 dark:hover:bg-red-500/28'
                    )}
                  />
                }
              >
                <XCircle className='h-3 w-3 shrink-0' aria-hidden='true' />
                <span>
                  {t('{{count}} unavailable group(s)', {
                    count: flowData.summary.unavailableGroupCount,
                  })}
                </span>
                {activeGroupTray === 'unavailable' ? (
                  <ChevronUp className='h-3 w-3 shrink-0' aria-hidden='true' />
                ) : (
                  <ChevronDown
                    className='h-3 w-3 shrink-0'
                    aria-hidden='true'
                  />
                )}
              </TooltipTrigger>
              <TooltipContent className='max-w-xs space-y-1 text-xs'>
                <p className='font-medium'>
                  {t('Click to highlight in topology')}
                </p>
                <ul className='space-y-0.5 tabular-nums'>
                  {flowData.unavailableGroups.slice(0, 8).map((group) => (
                    <li key={group.id}>
                      {group.name} (0/{group.channelCount})
                    </li>
                  ))}
                </ul>
              </TooltipContent>
            </Tooltip>
          ) : null}
          {weightBasisHint ? (
            <span className='text-muted-foreground hidden xl:inline'>
              · {weightBasisHint}
            </span>
          ) : null}
        </div>

        <div className='flex flex-wrap items-center gap-1.5'>
          {flowData.alertSites.length > 0 ? (
            <div
              data-slot='upstream-flow-alerts'
              className='flex flex-wrap items-center gap-1.5'
            >
              <span className='inline-flex items-center gap-1 font-medium text-amber-600 dark:text-amber-400'>
                <AlertTriangle className='h-3.5 w-3.5' aria-hidden='true' />
                {t('Balance alerts in view')}:
              </span>
              {flowData.alertSites.map((alertSite) => {
                const candidate: UpstreamFlowSelection = {
                  type: 'node',
                  kind: 'upstream',
                  id: alertSite.id,
                }
                const pressed = isSameUpstreamFlowSelection(
                  activeSelection,
                  candidate
                )
                return (
                  <button
                    key={alertSite.id}
                    type='button'
                    aria-pressed={pressed}
                    onClick={() =>
                      updateSelection(pressed ? undefined : candidate)
                    }
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium tabular-nums transition-colors',
                      pressed
                        ? 'border-amber-500 bg-amber-500/20 text-amber-800 dark:text-amber-200'
                        : 'border-amber-500/35 bg-amber-500/8 text-amber-700 hover:bg-amber-500/15 dark:text-amber-300'
                    )}
                  >
                    <span>{alertSite.displayName}</span>
                    {alertSite.balanceCny != null ? (
                      <span>
                        · {formatCNY(alertSite.balanceCny, props.locale)}
                      </span>
                    ) : null}
                  </button>
                )
              })}
            </div>
          ) : (
            <div className='text-muted-foreground hidden items-center gap-1 text-[11px] sm:flex'>
              {flowData.stages.map((stage, idx) => (
                <span key={stage} className='inline-flex items-center gap-1'>
                  {idx > 0 ? <span aria-hidden='true'>›</span> : null}
                  <span className='bg-muted/70 rounded px-1.5 py-0.5'>
                    {getStageLabel(stage, t)}
                  </span>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {!collapsed ? (
        <>
          <UpstreamFlowActiveFiltersBar
            facets={filterFacets}
            filters={activeFilters}
            channelLabelMap={channelLabelMap}
            peerChannelCount={peerChannels.length}
            selectionChip={selectionChip}
            onChange={updateFilters}
            onRemoveChannel={handleRemoveChannelFilter}
            onRemoveGroup={handleRemoveGroupFilter}
            onClearAll={clearAllFiltersAndSelection}
          />

          {activeGroupTray && activeTrayGroups.length > 0 ? (
            <div
              data-slot='upstream-flow-status-groups'
              className={cn(
                'flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs',
                activeGroupTray === 'unavailable'
                  ? 'bg-red-500/6 dark:bg-red-500/10'
                  : 'bg-amber-500/6 dark:bg-amber-500/10'
              )}
            >
              <div className='flex flex-wrap items-center gap-1.5'>
                <span
                  className={cn(
                    'inline-flex items-center gap-1 font-medium',
                    activeGroupTray === 'unavailable'
                      ? 'text-red-700 dark:text-red-300'
                      : 'text-amber-800 dark:text-amber-300'
                  )}
                >
                  {activeGroupTray === 'unavailable' ? (
                    <XCircle className='h-3.5 w-3.5' aria-hidden='true' />
                  ) : (
                    <AlertTriangle className='h-3.5 w-3.5' aria-hidden='true' />
                  )}
                  {activeGroupTray === 'unavailable'
                    ? t('Unavailable groups')
                    : t('Partially available groups')}{' '}
                  ({activeTrayGroups.length}):
                </span>
                {activeTrayGroups.length > 1 ? (
                  <button
                    type='button'
                    aria-pressed={
                      activeSelection?.type === 'group_status' &&
                      activeSelection.status === activeGroupTray
                    }
                    onClick={() => {
                      if (activeFilters.groups.length > 0) {
                        updateFilters({
                          ...activeFilters,
                          groups: [],
                        })
                      }
                      updateSelection({
                        type: 'group_status',
                        status: activeGroupTray,
                      })
                    }}
                    className={cn(
                      'inline-flex cursor-pointer items-center rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors',
                      activeSelection?.type === 'group_status' &&
                        activeSelection.status === activeGroupTray
                        ? trayActiveChipClass
                        : 'border-border bg-background text-foreground hover:bg-muted'
                    )}
                  >
                    {t('Highlight all')}
                  </button>
                ) : null}
                {activeTrayGroups.map((group) => {
                  const pressed = activeFilters.groups.includes(group.name)
                  return (
                    <button
                      key={group.id}
                      type='button'
                      aria-pressed={pressed}
                      onClick={() =>
                        handleFocusGroup(group.name, { keepTray: true })
                      }
                      className={cn(
                        'inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium tabular-nums transition-colors',
                        pressed ? trayActiveChipClass : trayIdleChipClass
                      )}
                    >
                      <span>{group.name}</span>
                      <span
                        className={cn(
                          'rounded px-1 text-[10px] font-semibold',
                          pressed
                            ? 'bg-black/15 text-current'
                            : trayIdleRatioClass
                        )}
                      >
                        {group.enabledChannelCount}/{group.channelCount}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          ) : null}

          {renderChartBody()}

          <div className='text-muted-foreground flex flex-wrap items-center justify-between gap-2 px-4 pt-2 pb-3 text-[11px]'>
            <div className='flex flex-wrap items-center gap-x-4 gap-y-1'>
              <span className='inline-flex items-center gap-1.5'>
                <span
                  className='inline-block h-2 w-2 rounded-full'
                  style={{ backgroundColor: healthyDotColor }}
                  aria-hidden='true'
                />
                {t('Active / Healthy')}
              </span>
              <span className='inline-flex items-center gap-1.5'>
                <span
                  className='inline-block h-2 w-2 rounded-full'
                  style={{ backgroundColor: semanticColors.low }}
                  aria-hidden='true'
                />
                {t('Low balance / Partial group')}
              </span>
              <span className='inline-flex items-center gap-1.5'>
                <span
                  className='inline-block h-2 w-2 rounded-full'
                  style={{ backgroundColor: semanticColors.unavailable }}
                  aria-hidden='true'
                />
                {t('Auto-disabled / Unavailable / Query failed')}
              </span>
              <span className='inline-flex items-center gap-1.5'>
                <span
                  className='inline-block h-2 w-2 rounded-full'
                  style={{ backgroundColor: semanticColors.disabled }}
                  aria-hidden='true'
                />
                {t('Manual disabled / Unconfigured')}
              </span>
            </div>
            <span>
              {t(
                'Click any node or link to highlight its path and sync with site cards below'
              )}
            </span>
          </div>

          {detail ? (
            <div
              data-slot='upstream-flow-drilldown'
              className='space-y-3 border-t px-4 py-3.5'
            >
              <div className='flex flex-wrap items-start justify-between gap-2'>
                <div className='min-w-0 space-y-1'>
                  <div className='flex flex-wrap items-center gap-2'>
                    <Badge variant='secondary' className='text-[11px]'>
                      {getStageLabel(detail.kind, t)}
                    </Badge>
                    <h3 className='text-sm font-semibold'>{detail.title}</h3>
                    {detailAvailability === 'unavailable' ? (
                      <Badge variant='destructive' className='text-[11px]'>
                        {t('Not available')}
                      </Badge>
                    ) : null}
                    {detailAvailability === 'partial' ? (
                      <Badge
                        variant='outline'
                        className='border-amber-500/50 bg-amber-500/12 text-[11px] text-amber-800 dark:text-amber-200'
                      >
                        {t('Partially available')}
                      </Badge>
                    ) : null}
                    {detail.hasLowBalanceAlert ? (
                      <Badge
                        variant='outline'
                        className='gap-1 border-amber-500/50 bg-amber-500/12 text-[11px] text-amber-800 dark:text-amber-200'
                      >
                        <AlertTriangle className='h-3 w-3' aria-hidden='true' />
                        {t('Low upstream balance ({{count}} channel(s))', {
                          count: detail.lowBalanceChannelCount ?? 1,
                        })}
                      </Badge>
                    ) : null}
                    {detail.hasQueryErrorAlert ? (
                      <Badge
                        variant='outline'
                        className='gap-1 border-red-500/45 bg-red-500/10 text-[11px] text-red-700 dark:text-red-300'
                      >
                        <XCircle className='h-3 w-3' aria-hidden='true' />
                        {t('Balance query failed ({{count}} channel(s))', {
                          count: detail.queryErrorChannelCount ?? 1,
                        })}
                      </Badge>
                    ) : null}
                    {detail.balanceStatus ? (
                      <Badge
                        variant='outline'
                        className='text-[11px] tabular-nums'
                      >
                        {formatFlowBalanceSummary(
                          detail.balanceStatus,
                          detail.balanceCny,
                          detail.remainingPercent,
                          props.locale,
                          t
                        )}
                      </Badge>
                    ) : null}
                  </div>
                  <div className='text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs tabular-nums'>
                    {detail.subtitle ? (
                      <span className='font-mono'>{detail.subtitle}</span>
                    ) : null}
                    <span>
                      {t('{{count}} upstream site(s)', {
                        count: detail.sites.length,
                      })}
                    </span>
                    <span>
                      {t('{{count}} channel(s)', {
                        count: detail.channels.length,
                      })}
                    </span>
                    <span>
                      {t('{{count}} group(s)', {
                        count: detail.groups.length,
                      })}
                    </span>
                    {usageMode ? (
                      <>
                        <span>
                          {t('Quota')}: {formatQuota(detail.totalQuota)}
                        </span>
                        <span>
                          {t('Requests')}:{' '}
                          {formatNumber(detail.totalRequests, props.locale)}
                        </span>
                      </>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className='grid grid-cols-1 gap-3 lg:grid-cols-12'>
                <div className='space-y-2.5 lg:col-span-5'>
                  <div className='space-y-1.5'>
                    <p className='text-muted-foreground text-xs font-medium'>
                      {t('Matched channels')} ({detail.channels.length})
                    </p>
                    <div className='flex max-h-40 flex-wrap gap-1.5 overflow-y-auto pr-1'>
                      {detail.channels.map((ch) => {
                        const avail = getChannelAvailability(ch.status)
                        const isFocusedChannel =
                          activeFilters.channelIds.includes(ch.channelId)
                        return (
                          <button
                            key={ch.channelId}
                            type='button'
                            aria-pressed={isFocusedChannel}
                            title={t('Click to focus this channel')}
                            onClick={() => handleFocusChannel(ch.channelId)}
                            className={cn(
                              'bg-background hover:bg-muted inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors',
                              avail === 'auto_disabled' &&
                                'border-red-500/45 bg-red-500/8 text-red-700 dark:text-red-300',
                              avail === 'manually_disabled' &&
                                'border-border bg-muted/50 text-muted-foreground',
                              isFocusedChannel &&
                                'border-primary/60 bg-primary/10 text-foreground'
                            )}
                          >
                            <span
                              className='h-1.5 w-1.5 shrink-0 rounded-full'
                              style={{
                                backgroundColor: getAvailabilityDotColor(
                                  avail,
                                  healthyDotColor,
                                  semanticColors.unavailable,
                                  semanticColors.disabled
                                ),
                              }}
                              aria-hidden='true'
                            />
                            <span
                              className={cn(
                                'font-medium',
                                avail === 'manually_disabled' && 'line-through'
                              )}
                            >
                              {ch.channelName}
                            </span>
                            {avail === 'auto_disabled' ? (
                              <span className='inline-flex items-center gap-0.5 rounded bg-red-600 px-1.5 py-0.5 text-[10px] leading-none font-semibold text-white'>
                                <AlertTriangle
                                  className='h-2.5 w-2.5'
                                  aria-hidden='true'
                                />
                                {t('Auto-disabled')}
                              </span>
                            ) : null}
                            {avail === 'manually_disabled' ? (
                              <span className='bg-muted text-muted-foreground inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] leading-none font-medium'>
                                <Ban
                                  className='h-2.5 w-2.5'
                                  aria-hidden='true'
                                />
                                {t('Manual disabled')}
                              </span>
                            ) : null}
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {detail.groups.length > 0 ? (
                    <div className='space-y-1.5'>
                      <p className='text-muted-foreground text-xs font-medium'>
                        {t('Matched groups')} ({detail.groups.length})
                      </p>
                      <div className='flex flex-wrap gap-1.5'>
                        {detail.groups.map((group) => {
                          const isFocusedGroup =
                            activeFilters.groups.includes(group)
                          return (
                            <button
                              key={group}
                              type='button'
                              aria-pressed={isFocusedGroup}
                              onClick={() => handleFocusGroup(group)}
                              className={cn(
                                'bg-secondary text-secondary-foreground hover:bg-secondary/80 inline-flex cursor-pointer items-center rounded-md border border-transparent px-2 py-0.5 text-[11px] font-normal transition-colors',
                                isFocusedGroup &&
                                  'border-primary/60 bg-primary/10 text-foreground'
                              )}
                            >
                              {group}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ) : null}

                  {activeFilters.channelIds.length > 0 &&
                  peerChannels.length > 0 ? (
                    <div className='space-y-1.5'>
                      <p className='text-muted-foreground text-xs font-medium'>
                        {t('Peer channels in shared groups')} (
                        {peerChannels.length})
                      </p>
                      <div className='flex max-h-32 flex-wrap gap-1.5 overflow-y-auto pr-1'>
                        {peerChannels.map((peer) => {
                          const avail = getChannelAvailability(peer.status)
                          return (
                            <button
                              key={peer.channelId}
                              type='button'
                              title={
                                peer.siteName
                                  ? `${peer.siteName} · ${t('Click to focus this channel')}`
                                  : t('Click to focus this channel')
                              }
                              onClick={() => handleFocusChannel(peer.channelId)}
                              className={cn(
                                'bg-background hover:bg-muted inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] transition-colors',
                                avail === 'auto_disabled' &&
                                  'border-red-500/45 bg-red-500/8 text-red-700 dark:text-red-300',
                                avail === 'manually_disabled' &&
                                  'border-border bg-muted/50 text-muted-foreground'
                              )}
                            >
                              <span
                                className='h-1.5 w-1.5 shrink-0 rounded-full'
                                style={{
                                  backgroundColor: getAvailabilityDotColor(
                                    avail,
                                    healthyDotColor,
                                    semanticColors.unavailable,
                                    semanticColors.disabled
                                  ),
                                }}
                                aria-hidden='true'
                              />
                              <span
                                className={cn(
                                  avail === 'manually_disabled' &&
                                    'line-through'
                                )}
                              >
                                {peer.channelName}
                              </span>
                              {avail === 'auto_disabled' ? (
                                <span className='rounded bg-red-600 px-1 py-0.5 text-[10px] leading-none font-semibold text-white'>
                                  {t('Auto-disabled')}
                                </span>
                              ) : null}
                              {avail === 'manually_disabled' ? (
                                <span className='bg-muted text-muted-foreground rounded px-1 py-0.5 text-[10px] leading-none font-medium'>
                                  {t('Manual disabled')}
                                </span>
                              ) : null}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ) : null}
                </div>

                <div className='space-y-2 lg:col-span-7'>
                  <div className='flex flex-wrap items-center justify-between gap-2'>
                    <p className='text-muted-foreground text-xs font-medium'>
                      {usageMode
                        ? `${t('Model breakdown')} (${detail.models.length})`
                        : `${t('Configured models')} (${detail.models.length})`}
                    </p>
                    {detail.models.length > 6 ? (
                      <div className='relative w-48'>
                        <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2 h-3.5 w-3.5 -translate-y-1/2' />
                        <Input
                          value={modelKeyword}
                          onChange={(event) =>
                            setModelKeyword(event.target.value)
                          }
                          placeholder={t('Filter models')}
                          className='h-7 pl-7 text-xs'
                        />
                      </div>
                    ) : null}
                  </div>

                  {detail.models.length === 0 ? (
                    <p className='text-muted-foreground text-xs'>
                      {t('No models available on this path.')}
                    </p>
                  ) : null}
                  {detail.models.length > 0 &&
                  visibleDetailModels.length === 0 ? (
                    <p className='text-muted-foreground text-xs'>
                      {t('No models match your filter.')}
                    </p>
                  ) : null}
                  {detail.models.length > 0 &&
                  visibleDetailModels.length > 0 ? (
                    <>
                      <div className='flex flex-wrap gap-1.5'>
                        {visibleDetailModels.map((item) => {
                          const isFilteredModel = activeFilters.models.includes(
                            item.model
                          )
                          return (
                            <button
                              key={item.model}
                              type='button'
                              aria-pressed={isFilteredModel}
                              title={t(
                                'Click to filter routing for this model'
                              )}
                              onClick={() => toggleModelFilter(item.model)}
                              className={cn(
                                'bg-background hover:bg-muted inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs tabular-nums transition-colors',
                                isFilteredModel &&
                                  'border-primary/60 bg-primary/10 text-foreground'
                              )}
                            >
                              <span className='font-mono text-[11px]'>
                                {item.model}
                              </span>
                              <span className='text-muted-foreground text-[11px]'>
                                {formatDrilldownModelMetric(
                                  mode,
                                  item,
                                  props.locale
                                )}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                      {filteredDetailModels.length > DEFAULT_VISIBLE_MODELS &&
                      !showAllModels ? (
                        <Button
                          type='button'
                          size='xs'
                          variant='ghost'
                          onClick={() => setShowAllModels(true)}
                        >
                          {t('Show all {{count}} models', {
                            count: filteredDetailModels.length,
                          })}
                        </Button>
                      ) : null}
                    </>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  )
}
