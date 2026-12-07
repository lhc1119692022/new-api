import { useQuery } from '@tanstack/react-query'
import { VChart } from '@visactor/react-vchart'
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Coins,
  GitBranch,
  Hash,
  Info,
  Search,
  Wallet,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { getFlowQuotaDates } from '@/features/dashboard/api'
import { formatNumber, formatQuota } from '@/lib/format'
import { useThemeColor } from '@/lib/theme-color'
import { useChartTheme } from '@/lib/use-chart-theme'
import { cn } from '@/lib/utils'
import { VCHART_OPTION } from '@/lib/vchart'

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
  upstreamFlowSelectionFromDatum,
  type UpstreamFlowSelection,
  type UpstreamFlowSelectionDetail,
  type UpstreamFlowStage,
  type UpstreamFlowThemeMode,
  type UpstreamFlowTimeRange,
  type UpstreamFlowWeightMode,
} from '../lib/upstream-flow'
import type {
  UpstreamBalanceOverview,
  UpstreamBalanceSiteView,
  UpstreamBalanceStatus,
} from '../types'

interface UpstreamFlowPanelProps {
  overview: UpstreamBalanceOverview
  sites?: UpstreamBalanceSiteView[]
  locale: string | undefined
  selection?: UpstreamFlowSelection
  onSelectionChange?: (selection: UpstreamFlowSelection | undefined) => void
  onSelectionDetailChange?: (detail: UpstreamFlowSelectionDetail | null) => void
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
  if (status === 'error') return t('Query failed')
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
  const [uncontrolledSelection, setUncontrolledSelection] = useState<
    UpstreamFlowSelection | undefined
  >(undefined)
  const [modelKeyword, setModelKeyword] = useState('')
  const [showAllModels, setShowAllModels] = useState(false)
  const [anchorMs, setAnchorMs] = useState(() => Date.now())

  const isControlledSelection = props.onSelectionChange !== undefined
  const activeSelection = isControlledSelection
    ? props.selection
    : uncontrolledSelection

  const updateSelection = (next: UpstreamFlowSelection | undefined) => {
    setModelKeyword('')
    setShowAllModels(false)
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
        theme: themeMode,
        locale: props.locale,
        nodeLabels: {
          errorLabel: t('Error'),
          unlimitedLabel: t('Unlimited'),
          capPrefix: t('Cap '),
          disabledSuffix: t('Disabled'),
          autoDisabledLabel: t('Auto-disabled'),
          unavailableLabel: t('Not available'),
          availableRatioSuffix: t('available'),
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
      themeMode,
      props.locale,
      t,
    ]
  )

  const onSelectionDetailChange = props.onSelectionDetailChange
  useEffect(() => {
    onSelectionDetailChange?.(flowData.selectionDetail)
  }, [flowData.selectionDetail, onSelectionDetailChange])

  const modeTitle = getModeTitle(mode, t)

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
          channelStatus: t('Channel status'),
          enabled: t('Available'),
          disabled: t('Disabled'),
          autoDisabled: t('Auto-disabled'),
          availability: t('Group availability'),
          groupAvailable: t('Available'),
          groupPartial: t('Partially available'),
          groupUnavailable: t('Not available'),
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
        textColor
      ),
    [flowData, modeTitle, props.locale, textColor, themeMode, t]
  )

  const chartHeight = useMemo(() => {
    const stageCounts = new Map<UpstreamFlowStage, number>()
    for (const node of flowData.nodes) {
      stageCounts.set(node.kind, (stageCounts.get(node.kind) ?? 0) + 1)
    }
    const maxStageNodes = Math.max(1, ...stageCounts.values())
    return Math.max(400, Math.min(860, maxStageNodes * 26 + 88))
  }, [flowData.nodes])

  const handleModeChange = (nextMode: UpstreamFlowWeightMode) => {
    setMode(nextMode)
    if (isUsageWeightMode(nextMode) && !usageMode) {
      setAnchorMs(Date.now())
    }
    updateSelection(undefined)
  }

  const handleTimeRangeChange = (nextRange: UpstreamFlowTimeRange) => {
    setTimeRange(nextRange)
    setAnchorMs(Date.now())
    updateSelection(undefined)
  }

  const handleChartPointerDown = (event: unknown) => {
    const datum = extractUpstreamFlowChartDatum(event)
    const clicked = upstreamFlowSelectionFromDatum(datum)
    if (!clicked) return
    if (isSameUpstreamFlowSelection(activeSelection, clicked)) {
      updateSelection(undefined)
      return
    }
    updateSelection(clicked)
  }

  const detail = flowData.selectionDetail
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
              'Ensure channels have custom upstream Base URLs configured, or disable the enabled-only filter.'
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

    const chartKey = [
      mode,
      timeRange,
      enabledOnly ? 'enabled' : 'all',
      showModelColumn ? 'models' : '3col',
      activeSites.length,
      flowData.nodes.length,
      flowData.links.length,
      themeMode,
    ].join('-')

    return (
      <div className='px-4 pt-2 pb-1'>
        <div style={{ height: `${chartHeight}px` }} className='w-full'>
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
        !props.embedded &&
          'bg-card overflow-hidden rounded-2xl border shadow-xs'
      )}
    >
      <div className='flex flex-wrap items-center justify-between gap-3 border-b px-4 py-2.5'>
        <div className='flex flex-wrap items-center gap-2'>
          <Tabs
            value={mode}
            onValueChange={(value) =>
              handleModeChange(value as UpstreamFlowWeightMode)
            }
          >
            <TabsList aria-label={t('Weight basis')}>
              <TabsTrigger value='topology' className='gap-1.5'>
                <GitBranch className='h-3.5 w-3.5' aria-hidden='true' />
                {t('Topology')}
              </TabsTrigger>
              <TabsTrigger value='balance' className='gap-1.5'>
                <Wallet className='h-3.5 w-3.5' aria-hidden='true' />
                {t('Balance')}
              </TabsTrigger>
              <TabsTrigger value='requests' className='gap-1.5'>
                <Activity className='h-3.5 w-3.5' aria-hidden='true' />
                {t('Requests')}
              </TabsTrigger>
              <TabsTrigger value='tokens' className='gap-1.5'>
                <Hash className='h-3.5 w-3.5' aria-hidden='true' />
                {t('Tokens')}
              </TabsTrigger>
              <TabsTrigger value='quota' className='gap-1.5'>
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
        </div>

        <div className='flex flex-wrap items-center gap-3'>
          {!usageMode ? (
            <div className='flex items-center gap-2'>
              <Switch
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
                id='upstream-flow-show-models'
                checked={showModelColumn}
                onCheckedChange={(checked) => {
                  setShowModelColumn(checked)
                  updateSelection(undefined)
                }}
              />
              <Label
                htmlFor='upstream-flow-show-models'
                className='cursor-pointer text-xs font-normal'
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
                    {t(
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

      <div className='bg-muted/15 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-xs'>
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
          </span>
          {flowData.summary.partialGroupCount > 0 ? (
            <Badge
              variant='outline'
              className='h-5 border-amber-500/40 px-1.5 text-[11px] font-normal text-amber-600 dark:text-amber-400'
            >
              {t('{{count}} partial group(s)', {
                count: flowData.summary.partialGroupCount,
              })}
            </Badge>
          ) : null}
          {flowData.summary.unavailableGroupCount > 0 ? (
            <Badge
              variant='destructive'
              className='h-5 px-1.5 text-[11px] font-normal'
            >
              {t('{{count}} unavailable group(s)', {
                count: flowData.summary.unavailableGroupCount,
              })}
            </Badge>
          ) : null}
          {weightBasisHint ? (
            <span className='text-muted-foreground/80 hidden xl:inline'>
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
          {renderChartBody()}

          <div className='text-muted-foreground flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-[11px]'>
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
                {t('Auto-disabled / Unavailable')}
              </span>
              <span className='inline-flex items-center gap-1.5'>
                <span
                  className='inline-block h-2 w-2 rounded-full'
                  style={{ backgroundColor: semanticColors.disabled }}
                  aria-hidden='true'
                />
                {t('Disabled / Unconfigured')}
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
              className='bg-muted/20 space-y-3 border-t px-4 py-3.5'
            >
              <div className='flex flex-wrap items-start justify-between gap-2'>
                <div className='min-w-0 space-y-1'>
                  <div className='flex flex-wrap items-center gap-2'>
                    <Badge variant='secondary' className='text-[11px]'>
                      {getStageLabel(detail.kind, t)}
                    </Badge>
                    <h3 className='text-sm font-semibold'>{detail.title}</h3>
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

                <Button
                  type='button'
                  size='xs'
                  variant='outline'
                  onClick={() => updateSelection(undefined)}
                  className='gap-1'
                >
                  <X className='h-3.5 w-3.5' aria-hidden='true' />
                  {t('Clear selection')}
                </Button>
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
                        return (
                          <span
                            key={ch.channelId}
                            className={cn(
                              'bg-background inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs',
                              avail === 'auto_disabled' &&
                                'border-destructive/40 text-destructive',
                              avail === 'manually_disabled' &&
                                'text-muted-foreground opacity-75'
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
                            <span className='font-medium'>
                              {ch.channelName}
                            </span>
                            {avail !== 'available' ? (
                              <span className='text-[10px]'>
                                (
                                {avail === 'auto_disabled'
                                  ? t('Auto disabled')
                                  : t('Disabled')}
                                )
                              </span>
                            ) : null}
                          </span>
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
                        {detail.groups.map((group) => (
                          <Badge
                            key={group}
                            variant='secondary'
                            className='text-[11px] font-normal'
                          >
                            {group}
                          </Badge>
                        ))}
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
                        {visibleDetailModels.map((item) => (
                          <span
                            key={item.model}
                            className='bg-background inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs tabular-nums'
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
                          </span>
                        ))}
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
