import { Link } from '@tanstack/react-router'
import {
  Activity,
  ArrowUpDown,
  AudioLines,
  Boxes,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  CornerDownRight,
  Film,
  Image,
  LayoutGrid,
  Mic,
  PanelRightOpen,
  Type,
} from 'lucide-react'
import {
  memo,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  DATA_TABLE_VIEW_MODES,
  DataTableViewModeToggle,
  useDataTableViewMode,
} from '@/components/data-table'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import {
  useGroupChannelStatus,
  usePublicMonitoring,
  useUpdateGroupChannelStatusOrder,
} from '@/features/dashboard/hooks/use-public-monitoring'
import {
  buildTimelineBars,
  type ChannelStatusWindow,
  type TimelineSource,
} from '@/features/dashboard/lib/channel-status-buckets'
import {
  areStringListsEqual,
  getGroupStatusBadgeMeta,
  moveOrderItem,
  sortGroupChannelStatusDefault,
} from '@/features/dashboard/lib/channel-status-order'
import {
  buildScopedSummary,
  channelHealth,
  filterChannelCapabilities,
  resolveGroupCapabilities,
} from '@/features/dashboard/lib/channel-status-scope'
import {
  measuredAvailability,
  monitorHealth,
} from '@/features/dashboard/lib/public-monitoring'
import type {
  GroupChannelHealthStatus,
  GroupChannelStatusItem,
  GroupChannelStatusModel,
  GroupChannelStatusPoint,
  GroupChannelStatusVendor,
  UptimeGroupResult,
} from '@/features/dashboard/types'
import {
  formatCacheHitRate,
  formatLatency,
  formatThroughput,
  formatUptimePct,
  getSuccessRateLevel,
} from '@/features/performance-metrics/lib/format'
import { toIntlLocale } from '@/i18n/languages'
import {
  formatCompactNumber,
  formatNumber,
  formatTimestampRelative,
  formatTimestampToDate,
} from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { getLobeIcon } from '@/lib/lobe-icon'
import {
  CATEGORY_LABEL_KEYS,
  MODEL_CAPABILITY_CATEGORIES,
  type ModelCapabilityCategory,
} from '@/lib/model-task-capabilities'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { GroupName, HealthPill } from './channel-status-group'
import { TimelineTrack } from './channel-status-history'
import { ChannelStatusOrderEditor } from './channel-status-order-editor'

import '@/styles/overview-publication.css'

const AUTO_REFRESH_SECONDS = 30
const WINDOW_OPTIONS = [1, 6, 24, 168] as const
const ALL_VENDORS_VALUE = '__all__'
type WindowHours = (typeof WINDOW_OPTIONS)[number]
type StatusFilter = 'all' | GroupChannelHealthStatus

const CAPABILITY_ICONS = {
  text: Type,
  image: Image,
  video: Film,
  audio: AudioLines,
  transcription: Mic,
  other: Boxes,
} as const

function formatSeconds(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—'
  return `${(ms / 1000).toFixed(2)}s`
}

function formatPercent(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '—'
  return `${value.toFixed(1)}%`
}

function resolveLatestMediaSample(item: GroupChannelStatusItem): {
  latestLatencyMs: number
  latestSampleAt: number
} {
  let latestNonEmptyPoint: GroupChannelStatusPoint | undefined
  for (let idx = item.series.length - 1; idx >= 0; idx -= 1) {
    if (item.series[idx].request_count > 0) {
      latestNonEmptyPoint = item.series[idx]
      break
    }
  }
  const latestLatencyMs =
    item.last_latency_ms && item.last_latency_ms > 0
      ? item.last_latency_ms
      : (latestNonEmptyPoint?.avg_latency_ms ?? 0)
  const latestSampleAt =
    item.last_sample_at && item.last_sample_at > 0
      ? item.last_sample_at
      : (latestNonEmptyPoint?.ts ?? 0)
  return { latestLatencyMs, latestSampleAt }
}

function modelKindLabelKey(kind?: string): string {
  switch (kind) {
    case 'image':
      return 'Image'
    case 'video':
      return 'Video'
    case 'audio':
      return 'Audio'
    case 'transcription':
      return 'Speech transcription'
    case 'other':
      return 'Other'
    default:
      return 'Token-billed'
  }
}

function formatGroupStatusThroughput(
  avgTps: number,
  insufficient: boolean | undefined,
  insufficientLabel: string
): string {
  if (avgTps > 0) return `${avgTps.toFixed(1)} tok/s`
  if (insufficient) return insufficientLabel
  return '—'
}

function Sparkline({ values, color }: { values: number[]; color: string }) {
  const gradId = useId()
  const width = 68
  const height = 24
  const padX = 2
  const padY = 3
  const pointsSource =
    values.length >= 2 ? values : [values[0] ?? 1, values[0] ?? 1]
  const minVal = Math.min(...pointsSource)
  const maxVal = Math.max(...pointsSource)
  const span = maxVal - minVal || 1
  const pts = pointsSource.map((value, idx) => ({
    x: padX + (idx / (pointsSource.length - 1)) * (width - padX * 2),
    y: padY + (1 - (value - minVal) / span) * (height - padY * 2),
  }))
  let path = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)]
    const p1 = pts[i]
    const p2 = pts[i + 1]
    const p3 = pts[Math.min(pts.length - 1, i + 2)]
    const cp1x = p1.x + (p2.x - p0.x) / 6
    const cp1y = Math.max(1.5, Math.min(height - 1.5, p1.y + (p2.y - p0.y) / 6))
    const cp2x = p2.x - (p3.x - p1.x) / 6
    const cp2y = Math.max(1.5, Math.min(height - 1.5, p2.y - (p3.y - p1.y) / 6))
    path += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`
  }
  const lastPt = pts.at(-1) ?? pts[0]
  const area = `${path} L ${lastPt.x.toFixed(1)} ${height} L ${pts[0].x.toFixed(1)} ${height} Z`
  return (
    <svg
      className='gm-spark-svg'
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden='true'
    >
      <defs>
        <linearGradient id={gradId} x1='0' y1='0' x2='0' y2='1'>
          <stop offset='0%' stopColor={color} stopOpacity='0.22' />
          <stop offset='100%' stopColor={color} stopOpacity='0' />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gradId})`} />
      <path
        d={path}
        fill='none'
        stroke={color}
        strokeWidth='1.8'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function groupUsesCache(item: GroupChannelStatusItem) {
  return (
    !item.media_only &&
    (resolveGroupCapabilities(item).includes('text') ||
      item.metric_focus === 'cache_rate' ||
      item.cache_hit_rate !== undefined)
  )
}

function modelUsesCache(item: GroupChannelStatusModel) {
  return (
    item.model_kind === 'text' ||
    item.metric_focus === 'cache_rate' ||
    (item.metric_focus === undefined && item.cache_hit_rate !== undefined)
  )
}

function successTone(item: GroupChannelStatusItem | GroupChannelStatusModel) {
  if (!item.request_count) return 'unknown'
  const level = getSuccessRateLevel(item.success_rate)
  if (level === 'excellent') return 'healthy'
  if (level === 'critical') return 'error'
  return level
}

function ChannelHealthSummary({
  source,
  mediaOnly,
  groups,
  range,
  locale,
  filter,
  onFilter,
  label,
}: {
  source: TimelineSource
  mediaOnly: boolean
  groups: GroupChannelStatusItem[]
  range: ChannelStatusWindow
  locale?: string
  filter: StatusFilter
  onFilter: (status: StatusFilter) => void
  label: string
}) {
  const { t } = useTranslation()
  const summary = useMemo(
    () => buildScopedSummary(groups, mediaOnly),
    [groups, mediaOnly]
  )
  const counts = [
    ['operational', summary.operational_groups],
    ['degraded', summary.degraded_groups],
    ['outage', summary.outage_groups],
    ['idle', summary.idle_groups],
  ] as const
  const total = summary.total_groups
  const series = useMemo(() => groups.flatMap((item) => item.series), [groups])
  const latency = useMemo(
    () =>
      buildTimelineBars(summary.timingSeries, range)
        .filter((bar) => bar.latency > 0)
        .map((bar) => bar.latency),
    [summary, range]
  )
  let offset = 0
  const segments = counts.map(([status, count]) => {
    const start = offset
    offset += total ? (100 * count) / total : 0
    return `${getGroupStatusBadgeMeta(status).color} ${start}% ${offset}%`
  })
  return (
    <section className='ch-stat-strip' aria-label={t('Group health')}>
      <div
        className='ch-stat-cell ch-stat-health'
        role='group'
        aria-label={t('Filter by status')}
      >
        <button
          type='button'
          className='ch-stat-cell-btn'
          aria-label={`${t('Monitored groups')} · ${total}`}
          aria-pressed={filter === 'all'}
          title={t('All groups')}
          onClick={() => onFilter('all')}
        >
          <span
            className='ch-health-ring'
            style={{
              background: total
                ? `conic-gradient(${segments.join(',')})`
                : 'var(--grid-rule)',
            }}
          >
            <span className='ch-stat-val'>{total}</span>
          </span>
          <span>{t('Monitored groups')}</span>
        </button>
        <div className='ch-health-legend'>
          {counts.map(([status, count]) => {
            const meta = getGroupStatusBadgeMeta(status)
            return (
              <button
                key={status}
                type='button'
                aria-label={t(meta.label)}
                aria-pressed={filter === status}
                onClick={() => onFilter(filter === status ? 'all' : status)}
              >
                <span
                  className='dash-gs-dot'
                  aria-hidden='true'
                  style={{ background: meta.color }}
                />
                <span>{t(meta.label)}</span>
                <strong className='tabular-nums'>{count}</strong>
              </button>
            )
          })}
        </div>
      </div>
      <div className='ch-stat-cell'>
        <div className='ch-stat-label'>
          <span>
            {mediaOnly
              ? t('Generation success rate')
              : t('Overall success rate')}
          </span>
          <span className='ch-stat-window'>{label}</span>
        </div>
        <div className='ch-stat-val-row'>
          <strong className='ch-stat-val'>
            {summary.total_requests
              ? formatUptimePct(summary.success_rate)
              : '—'}
          </strong>
          <span>
            {formatNumber(summary.total_requests, locale)} {t('req')}
          </span>
        </div>
        <TimelineTrack
          source={source}
          series={series}
          range={range}
          groupName={t('All groups')}
          locale={locale}
        />
      </div>
      <div className='ch-stat-cell'>
        <div className='ch-stat-label'>
          <span>
            {mediaOnly ? t('Avg generation time') : t('Avg inference latency')}
          </span>
          <Activity className='size-4' aria-hidden='true' />
        </div>
        <div className='ch-stat-val-row'>
          <strong className='ch-stat-val'>
            {formatLatency(summary.avg_latency_ms)}
          </strong>
          {latency.length > 1 && <Sparkline values={latency} color='#6385e8' />}
        </div>
        <div className='ch-stat-extras'>
          {mediaOnly ? (
            <>
              <span>
                {t('Success')} {formatNumber(summary.total_success, locale)}
              </span>
              <span>
                {t('Failed')}{' '}
                {formatNumber(
                  summary.total_requests - summary.total_success,
                  locale
                )}
              </span>
            </>
          ) : (
            <>
              <span>
                {t('TTFT')} {formatLatency(summary.avg_ttft_ms)}
              </span>
              <span>
                {t('Throughput')} {formatThroughput(summary.avg_tps)}
              </span>
            </>
          )}
        </div>
      </div>
    </section>
  )
}

type GroupMonitorProps = {
  item: GroupChannelStatusItem
  source: TimelineSource
  range: ChannelStatusWindow
  locale?: string
  onSelect: (group: string) => void
}

function StatusColumns({
  label,
  mediaOnly,
}: {
  label: string
  mediaOnly: boolean
}) {
  const { t } = useTranslation()
  return (
    <li role='presentation' className='gm-columns gm-list-head'>
      <span>{t('Group / model')}</span>
      <span>{t('Status')}</span>
      <span>
        {t('Trend')} · {label}
      </span>
      <span className='gm-rate'>{t('Success rate')}</span>
      <span className='gm-duration'>
        {mediaOnly ? t('Avg Duration') : t('TTFT / duration')}
      </span>
      {mediaOnly ? (
        <span className='gm-succeeded'>{t('Succeeded samples')}</span>
      ) : (
        <>
          <span className='gm-speed'>{t('Throughput')}</span>
          <span className='gm-cache'>{t('Cache')}</span>
        </>
      )}
      <span className='gm-requests'>{t('Requests')}</span>
      <span className='gm-probe-info'>{t('Probe')}</span>
    </li>
  )
}

const StatusCells = memo(function StatusCells({
  item,
  source,
  mediaOnly,
  range,
  locale,
}: {
  item: GroupChannelStatusItem | GroupChannelStatusModel
  source: TimelineSource
  mediaOnly: boolean
  range: ChannelStatusWindow
  locale?: string
}) {
  const { t } = useTranslation()
  const isGroup = 'group' in item
  const name = isGroup ? item.group : item.model_name
  const useCache = isGroup ? groupUsesCache(item) : modelUsesCache(item)
  const media = mediaOnly || (isGroup ? item.media_only : !useCache)
  const measured = item.request_count > 0
  const tone = successTone(item)
  const timingLabel = media ? t('Avg duration') : t('First token')
  const duration = formatLatency(media ? item.avg_latency_ms : item.avg_ttft_ms)
  return (
    <>
      <HealthPill status={channelHealth(item)} />
      {measured && !item.series ? (
        <span className='gm-probe-track'>—</span>
      ) : (
        <TimelineTrack
          source={source}
          groupName={name}
          series={item.series ?? []}
          range={range}
          locale={locale}
        />
      )}
      <span
        className='gm-rate gm-model-rate'
        data-tone={tone}
        title={
          measured
            ? `${t('Success rate')} · ${item.success_count}/${item.request_count}`
            : t('No samples')
        }
      >
        {measured ? formatUptimePct(item.success_rate) : '—'}
      </span>
      <span className='gm-duration' title={timingLabel}>
        {duration !== '—' && (
          <span className='gm-inline-label'>
            {media ? t('Duration') : t('TTFT')}
          </span>
        )}
        {duration}
      </span>
      {mediaOnly ? (
        <span
          className='gm-succeeded'
          title={formatNumber(item.success_count, locale)}
        >
          {formatCompactNumber(item.success_count, locale)}
        </span>
      ) : (
        <>
          <span
            className='gm-speed'
            title={
              item.tps_insufficient
                ? t('Insufficient samples')
                : t('Throughput')
            }
          >
            {media ? '—' : formatThroughput(item.avg_tps)}
          </span>
          <span className='gm-cache' title={t('Cache hit rate')}>
            {useCache ? formatCacheHitRate(item.cache_hit_rate) : '—'}
          </span>
        </>
      )}
      <span
        className='gm-requests'
        title={`${t('Valid samples')} · ${formatNumber(item.request_count, locale)}`}
      >
        {formatCompactNumber(item.request_count, locale)}
      </span>
      {isGroup && <GroupProbe item={item} view='list' />}
    </>
  )
})

function GroupMonitorRow({
  item,
  source,
  mediaOnly,
  range,
  locale,
  onSelect,
  expanded,
  onToggle,
}: GroupMonitorProps & {
  mediaOnly: boolean
  expanded: boolean
  onToggle: () => void
}) {
  const { t } = useTranslation()
  const id = useId()
  const details = t('View model details for {{group}}', { group: item.group })
  return (
    <>
      <div className='gm-row-shell'>
        <button
          type='button'
          className='group-monitor-row gm-columns'
          aria-label={t('Model status for {{group}}', { group: item.group })}
          aria-expanded={expanded}
          aria-controls={expanded ? id : undefined}
          aria-describedby={`${id}-metrics`}
          onClick={onToggle}
        >
          <span className='gm-identity'>
            <ChevronRight className='gm-chevron size-4' aria-hidden='true' />
            <GroupName item={item} />
          </span>
          <span id={`${id}-metrics`} className='contents'>
            <StatusCells
              item={item}
              source={source}
              range={range}
              locale={locale}
              mediaOnly={mediaOnly}
            />
          </span>
        </button>
        <Button
          type='button'
          size='icon-sm'
          variant='ghost'
          className='gm-details'
          aria-haspopup='dialog'
          aria-label={details}
          title={t('View details')}
          onClick={() => onSelect(item.group)}
        >
          <PanelRightOpen className='size-4' aria-hidden='true' />
        </Button>
      </div>
      {expanded && (
        <div
          id={id}
          role='group'
          aria-label={t('Model status for {{group}}', { group: item.group })}
          className='gm-inline-models'
        >
          {item.top_models.length ? (
            item.top_models.map((model) => (
              <div className='gm-columns gm-model-row' key={model.model_name}>
                <span className='gm-identity'>
                  <CornerDownRight
                    className='size-3.5 shrink-0'
                    aria-hidden='true'
                  />
                  <span className='gm-model-name' title={model.model_name}>
                    {model.model_name}
                  </span>
                </span>
                <StatusCells
                  item={model}
                  source='model'
                  range={range}
                  locale={locale}
                  mediaOnly={mediaOnly}
                />
              </div>
            ))
          ) : (
            <p className='publication-state'>
              {t('No real user model samples in this time window.')}
            </p>
          )}
        </div>
      )}
    </>
  )
}

function CardMetric({
  label,
  shortLabel,
  children,
  title,
}: {
  label: string
  shortLabel?: string
  children: ReactNode
  title?: string
}) {
  return (
    <span className='gm-card-metric' title={title ?? label}>
      <span className='gm-metric-label' aria-label={label}>
        {shortLabel ?? label}
      </span>
      <span className='gm-metric-value'>{children}</span>
    </span>
  )
}

function GroupProbe({
  item,
  view,
}: {
  item: GroupChannelStatusItem
  view: 'list' | 'card' | 'detail'
}) {
  const { t } = useTranslation()
  const compact = view === 'card'
  const media = item.media_only
  const probe = item.recent_probe
  let probeValue: ReactNode = '—'
  let probeTitle = t('Latest probe')
  if (media) {
    probeValue = compact ? t('Live requests') : t('Real user traffic only')
    probeTitle = t(
      'Non-chat media models skip active probes and show real user metrics only'
    )
  } else if (probe) {
    // Only the compact card reports the median. A named last probe uses its own latency.
    const duration = formatSeconds(
      compact && probe.median_latency_ms && probe.median_latency_ms > 0
        ? probe.median_latency_ms
        : probe.latency_ms
    )
    probeTitle = `${probe.tested_model} · ${duration}`
    const result = probe.success ? t('Success') : t('Failed')
    probeValue =
      view === 'detail' ? (
        probeTitle
      ) : (
        <span className='gm-probe-badge'>
          <span className='gm-probe-badge-dot' data-ok={probe.success} />
          <span className='sr-only'>{result}</span>
          <span className='gm-probe-model'>{probe.tested_model}</span>
          <span>{duration}</span>
        </span>
      )
    if (!compact) {
      probeTitle = `${result} · ${probeTitle} · ${formatTimestampToDate(probe.last_tested_at)}`
    }
  } else if (item.request_count > 0) {
    probeValue = compact ? t('Active traffic') : t('Active user traffic')
    probeTitle = t(
      'Active real user traffic verified this group; idle probing waits until traffic cools down'
    )
  }
  if (compact) {
    return (
      <CardMetric
        label={media ? t('Probe policy') : t('Latest probe')}
        shortLabel={media ? t('Source') : t('Probe')}
        title={probeTitle}
      >
        {probeValue}
      </CardMetric>
    )
  }
  return (
    <span
      className={
        view === 'list' ? 'gm-probe-info' : 'gm-submetric-val tabular-nums'
      }
      title={probeTitle}
    >
      {probeValue}
    </span>
  )
}

const GroupMonitorCard = memo(function GroupMonitorCard({
  item,
  locale,
  range,
  onSelect,
  source,
}: GroupMonitorProps) {
  const { t } = useTranslation()
  const { latestLatencyMs, latestSampleAt } = resolveLatestMediaSample(item)
  const useCacheRate = groupUsesCache(item)
  const media = item.media_only
  return (
    <article
      className='group-monitor-card'
      role='button'
      aria-haspopup='dialog'
      tabIndex={0}
      aria-label={t('View model details for {{group}}', { group: item.group })}
      onClick={() => onSelect(item.group)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onSelect(item.group)
        }
      }}
    >
      <div className='gm-card-head'>
        <GroupName item={item} />
        <HealthPill status={item.status} />
      </div>
      <TimelineTrack
        source={source}
        groupName={item.group}
        series={item.series}
        range={range}
        locale={locale}
      />
      <div className='gm-card-metrics'>
        <div className='gm-metric-line'>
          <CardMetric
            label={t('Success rate')}
            shortLabel={t('Success rate short')}
          >
            {item.request_count ? formatUptimePct(item.success_rate) : '—'}
          </CardMetric>
          <CardMetric
            label={media ? t('Avg duration') : t('First token')}
            shortLabel={media ? t('Avg') : t('TTFT')}
          >
            {formatSeconds(media ? item.avg_latency_ms : item.avg_ttft_ms)}
          </CardMetric>
          {media ? (
            <CardMetric label={t('Latest duration')} shortLabel={t('Latest')}>
              {formatSeconds(latestLatencyMs)}
            </CardMetric>
          ) : (
            <CardMetric
              label={t('Throughput')}
              shortLabel={t('Throughput short')}
              title={
                item.tps_insufficient
                  ? t('Insufficient samples')
                  : t('Throughput')
              }
            >
              {formatThroughput(item.avg_tps)}
            </CardMetric>
          )}
        </div>
        <div className='gm-metric-line'>
          <CardMetric
            label={t('Valid samples')}
            shortLabel={t('Reqs')}
            title={`${t('Valid samples')} · ${formatNumber(item.request_count, locale)}`}
          >
            {formatCompactNumber(item.request_count, locale)}
          </CardMetric>
          {media ? (
            <CardMetric
              label={t('Latest sample')}
              shortLabel={t('Last sample')}
              title={
                latestSampleAt > 0
                  ? formatTimestampToDate(latestSampleAt)
                  : undefined
              }
            >
              {latestSampleAt > 0
                ? formatTimestampRelative(
                    latestSampleAt,
                    'seconds',
                    locale,
                    'narrow'
                  )
                : '—'}
            </CardMetric>
          ) : (
            <CardMetric
              label={useCacheRate ? t('Cache hit rate') : t('Avg duration')}
              shortLabel={useCacheRate ? t('Cache') : t('Avg')}
            >
              {useCacheRate
                ? formatPercent(item.cache_hit_rate)
                : formatSeconds(item.avg_latency_ms)}
            </CardMetric>
          )}
          <GroupProbe item={item} view='card' />
        </div>
      </div>
    </article>
  )
})

function GroupDetailSheet({
  item,
  source,
  open,
  onOpenChange,
  locale,
  range,
}: {
  item: GroupChannelStatusItem | null
  source: TimelineSource
  open: boolean
  onOpenChange: (open: boolean) => void
  locale?: string
  range: ChannelStatusWindow
}) {
  const { t } = useTranslation()
  const [modelSearch, setModelSearch] = useState('')

  useEffect(() => {
    setModelSearch('')
  }, [item?.group])

  const filteredModels = useMemo(() => {
    if (!item) return []
    const queryText = modelSearch.trim().toLowerCase()
    if (!queryText) return item.top_models
    return item.top_models.filter((modelItem) =>
      modelItem.model_name.toLowerCase().includes(queryText)
    )
  }, [item, modelSearch])

  if (!item) return null
  const { latestLatencyMs, latestSampleAt } = resolveLatestMediaSample(item)
  const ratioLabel = item.is_auto
    ? t('Auto')
    : `${Number(item.ratio.toFixed(2))}x`
  const useCacheRate = groupUsesCache(item)

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side='right' className='w-full sm:max-w-xl'>
        <SheetHeader className='border-b pb-4'>
          <div className='flex flex-wrap items-center gap-2 pr-8'>
            <SheetTitle>{item.group}</SheetTitle>
            <span className='dash-gs-ratio'>{ratioLabel}</span>
            <span className='dash-gs-ratio'>
              {t('{{count}} models', { count: item.enabled_models })}
            </span>
            <HealthPill status={item.status} />
          </div>
          <SheetDescription>
            {item.description ||
              t('Real user request telemetry and model-level performance')}
          </SheetDescription>
          {resolveGroupCapabilities(item).length > 0 && (
            <div className='gm-drawer-probe-tags pt-1'>
              {resolveGroupCapabilities(item).map((cap) => {
                const CapIcon = CAPABILITY_ICONS[cap]
                return (
                  <span
                    className='dash-gs-ratio inline-flex items-center gap-1'
                    key={cap}
                  >
                    <CapIcon className='size-3' aria-hidden='true' />
                    <span>{t(CATEGORY_LABEL_KEYS[cap])}</span>
                  </span>
                )
              })}
            </div>
          )}
        </SheetHeader>

        <div className='gm-drawer-body'>
          <TimelineTrack
            source={source}
            groupName={item.group}
            series={item.series}
            range={range}
            locale={locale}
            rightLabel={
              item.request_count > 0
                ? `${formatNumber(item.request_count, locale)} ${t('req')}`
                : t('Awaiting data')
            }
          />

          <div className='gm-drawer-metrics'>
            <div className='gm-drawer-metric-box'>
              <span className='gm-submetric-label'>{t('Success rate')}</span>
              <span className='gm-submetric-val tabular-nums'>
                {item.request_count > 0
                  ? `${item.success_rate.toFixed(2)}%`
                  : '—'}
              </span>
            </div>
            <div className='gm-drawer-metric-box'>
              <span className='gm-submetric-label'>{t('Valid samples')}</span>
              <span className='gm-submetric-val tabular-nums'>
                {formatNumber(item.request_count, locale)}
              </span>
            </div>
            {item.media_only ? (
              <>
                <div className='gm-drawer-metric-box'>
                  <span
                    className='gm-submetric-label'
                    title={t('Total duration of the most recent request')}
                  >
                    {t('Latest duration')}
                  </span>
                  <span className='gm-submetric-val tabular-nums'>
                    {formatSeconds(latestLatencyMs)}
                  </span>
                </div>
                <div className='gm-drawer-metric-box'>
                  <span className='gm-submetric-label'>
                    {t('Avg duration')}
                  </span>
                  <span className='gm-submetric-val tabular-nums'>
                    {formatSeconds(item.avg_latency_ms)}
                  </span>
                </div>
                <div className='gm-drawer-metric-box'>
                  <span className='gm-submetric-label'>
                    {t('Latest sample')}
                  </span>
                  <span
                    className='gm-submetric-val truncate tabular-nums'
                    title={
                      latestSampleAt > 0
                        ? formatTimestampToDate(latestSampleAt)
                        : undefined
                    }
                  >
                    {latestSampleAt > 0
                      ? formatTimestampRelative(
                          latestSampleAt,
                          'seconds',
                          locale
                        )
                      : '—'}
                  </span>
                </div>
              </>
            ) : (
              <>
                <div className='gm-drawer-metric-box'>
                  <span className='gm-submetric-label'>{t('First token')}</span>
                  <span className='gm-submetric-val tabular-nums'>
                    {formatSeconds(item.avg_ttft_ms)}
                  </span>
                </div>
                <div className='gm-drawer-metric-box'>
                  <span className='gm-submetric-label'>
                    {useCacheRate ? t('Cache hit rate') : t('Avg duration')}
                  </span>
                  <span className='gm-submetric-val tabular-nums'>
                    {useCacheRate
                      ? formatPercent(item.cache_hit_rate)
                      : formatSeconds(item.avg_latency_ms)}
                  </span>
                </div>
                <div className='gm-drawer-metric-box'>
                  <span className='gm-submetric-label'>{t('Throughput')}</span>
                  <span className='gm-submetric-val tabular-nums'>
                    {formatGroupStatusThroughput(
                      item.avg_tps,
                      item.tps_insufficient,
                      t('Insufficient samples')
                    )}
                  </span>
                </div>
              </>
            )}
            <div className='gm-drawer-metric-box'>
              <span className='gm-submetric-label'>{t('Latest probe')}</span>
              <GroupProbe item={item} view='detail' />
            </div>
          </div>

          {item.recent_probe?.recent_models &&
            item.recent_probe.recent_models.length > 0 && (
              <div className='space-y-2'>
                <div className='gm-drawer-section-title'>
                  {t('Recently probed models')}
                </div>
                <div className='gm-drawer-probe-tags'>
                  {item.recent_probe.recent_models.map((probedModel) => (
                    <span className='dash-gs-ratio' key={probedModel}>
                      {probedModel}
                    </span>
                  ))}
                </div>
              </div>
            )}

          <div className='space-y-3'>
            <div className='gm-drawer-section-head'>
              <span className='gm-drawer-section-title'>
                {t('Model details')} ({item.top_models.length})
              </span>
              {item.top_models.length > 0 && (
                <input
                  type='search'
                  className='ch-search-input'
                  value={modelSearch}
                  onChange={(event) => setModelSearch(event.target.value)}
                  placeholder={t('Search models...')}
                  aria-label={t('Search models...')}
                />
              )}
            </div>

            {filteredModels.length > 0 ? (
              <div className='gm-drawer-model-list'>
                {filteredModels.map((modelItem) => {
                  const modelTone = successTone(modelItem)
                  const useModelCache = modelUsesCache(modelItem)
                  const showTtft =
                    modelItem.model_kind !== 'image' &&
                    modelItem.model_kind !== 'video' &&
                    modelItem.model_kind !== 'audio' &&
                    modelItem.model_kind !== 'transcription' &&
                    modelItem.avg_ttft_ms > 0
                  return (
                    <div
                      className='gm-drawer-model-row'
                      key={modelItem.model_name}
                    >
                      <div className='gm-drawer-model-top'>
                        <div className='gm-drawer-model-name-wrap'>
                          <span className='gm-model-name'>
                            {modelItem.model_name}
                          </span>
                          <span className='dash-gs-ratio'>
                            {t(modelKindLabelKey(modelItem.model_kind))}
                          </span>
                        </div>
                        <span
                          className='gm-model-rate text-xs font-medium tabular-nums'
                          data-tone={modelTone}
                        >
                          {modelItem.request_count > 0
                            ? formatUptimePct(modelItem.success_rate)
                            : t('Awaiting data')}
                        </span>
                      </div>
                      <div className='gm-drawer-model-stats tabular-nums'>
                        <div className='gm-drawer-stat-cell'>
                          <span className='gm-drawer-stat-label'>
                            {t('Valid samples')}
                          </span>
                          <span className='gm-drawer-stat-val'>
                            {formatNumber(modelItem.request_count, locale)}
                          </span>
                        </div>
                        {useModelCache ? (
                          <>
                            <div className='gm-drawer-stat-cell'>
                              <span className='gm-drawer-stat-label'>
                                {showTtft
                                  ? t('First token')
                                  : t('Avg duration')}
                              </span>
                              <span className='gm-drawer-stat-val'>
                                {formatSeconds(
                                  showTtft
                                    ? modelItem.avg_ttft_ms
                                    : modelItem.avg_latency_ms
                                )}
                              </span>
                            </div>
                            <div className='gm-drawer-stat-cell'>
                              <span className='gm-drawer-stat-label'>
                                {t('Cache hit rate')}
                              </span>
                              <span className='gm-drawer-stat-val'>
                                {formatPercent(modelItem.cache_hit_rate)}
                              </span>
                            </div>
                            <div className='gm-drawer-stat-cell'>
                              <span className='gm-drawer-stat-label'>
                                {t('Throughput')}
                              </span>
                              <span className='gm-drawer-stat-val'>
                                {formatGroupStatusThroughput(
                                  modelItem.avg_tps,
                                  modelItem.tps_insufficient,
                                  t('Insufficient samples')
                                )}
                              </span>
                            </div>
                          </>
                        ) : (
                          <>
                            <div className='gm-drawer-stat-cell'>
                              <span className='gm-drawer-stat-label'>
                                {t('Succeeded samples')}
                              </span>
                              <span className='gm-drawer-stat-val'>
                                {formatNumber(modelItem.success_count, locale)}
                              </span>
                            </div>
                            <div className='gm-drawer-stat-cell'>
                              <span className='gm-drawer-stat-label'>
                                {t('Avg duration')}
                              </span>
                              <span className='gm-drawer-stat-val'>
                                {formatSeconds(modelItem.avg_latency_ms)}
                              </span>
                            </div>
                            <div className='gm-drawer-stat-cell'>
                              <span className='gm-drawer-stat-label'>
                                {t('Probe policy')}
                              </span>
                              <span className='gm-drawer-stat-val'>
                                {t('Real user traffic only')}
                              </span>
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              <p className='publication-state'>
                {t('No real user model samples in this time window.')}
              </p>
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  )
}

function UptimeKumaSectionCard({
  groups,
  selectedGroup,
  locale,
}: {
  groups: UptimeGroupResult[]
  selectedGroup?: string
  locale?: string
}) {
  const { t } = useTranslation()
  return (
    <>
      {groups.map((group) => (
        <section
          key={group.categoryName}
          aria-label={group.categoryName}
          className='monitor-group'
        >
          {!selectedGroup && (
            <h3 className='dash-panel-title'>{group.categoryName}</h3>
          )}
          {!group.monitors.length && (
            <p className='publication-state'>{t('Awaiting data')}</p>
          )}
          {group.monitors.map((monitor) => {
            const health = monitorHealth([monitor])
            const uptime = measuredAvailability(monitor)
            return (
              <div
                className='dash-gs-row'
                key={`${monitor.group}-${monitor.name}`}
              >
                <span className='dash-gs-head'>
                  <span>{monitor.name}</span>
                  {monitor.group && (
                    <span className='dash-gs-ratio'>{monitor.group}</span>
                  )}
                </span>
                <span className='dash-gs-right'>
                  <span className='dash-gs-status' data-tone={health.tone}>
                    <span aria-hidden='true' className='dash-gs-dot' />
                    {t(health.label)}
                  </span>
                  <span className='dash-gs-metrics tabular-nums'>
                    {uptime === undefined
                      ? '—'
                      : Intl.NumberFormat(locale, {
                          style: 'percent',
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        }).format(uptime)}
                    {typeof monitor.latencyMs === 'number' &&
                      ` · ${formatNumber(monitor.latencyMs, locale)} ${t('ms')}`}
                  </span>
                </span>
              </div>
            )
          })}
        </section>
      ))}
    </>
  )
}

export function UptimePanel(props: { group?: string }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const userRole = useAuthStore((state) => state.auth.user?.role)
  const isAdmin = Boolean(userRole && userRole >= ROLE.ADMIN)
  const [viewMode, setViewMode] = useDataTableViewMode()
  const listView = viewMode === DATA_TABLE_VIEW_MODES.TABLE
  const [windowHours, setWindowHours] = useState<WindowHours>(24)
  const [selectedCapabilities, setSelectedCapabilities] = useState<
    ModelCapabilityCategory[]
  >([])
  const [vendorFilter, setVendorFilter] = useState<string>(ALL_VENDORS_VALUE)
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [countdown, setCountdown] = useState(AUTO_REFRESH_SECONDS)
  const [selectedGroupName, setSelectedGroupName] = useState<string | null>(
    null
  )
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set())
  const [isReordering, setIsReordering] = useState(false)
  const [draftOrder, setDraftOrder] = useState<string[]>([])
  const [draftIsManual, setDraftIsManual] = useState(false)

  const { enabled, externalProbesEnabled, query, publication } =
    usePublicMonitoring()
  const realStatus = useGroupChannelStatus(windowHours, true)
  const range = realStatus.query.data
  const mediaOnly =
    selectedCapabilities.length > 0 && !selectedCapabilities.includes('text')
  const filteredRealGroupsByRoute = useMemo(() => {
    const groups = range?.groups ?? []
    return props.group
      ? groups.filter((item) => item.group === props.group)
      : groups
  }, [range, props.group])
  const capabilityFilteredGroups = useMemo(
    () =>
      filterChannelCapabilities(
        filteredRealGroupsByRoute,
        selectedCapabilities
      ),
    [filteredRealGroupsByRoute, selectedCapabilities]
  )
  const scopedRealGroups = useMemo(
    () =>
      vendorFilter === ALL_VENDORS_VALUE
        ? capabilityFilteredGroups
        : capabilityFilteredGroups.filter((item) =>
            item.vendors?.includes(vendorFilter)
          ),
    [capabilityFilteredGroups, vendorFilter]
  )
  const saveOrderMutation = useUpdateGroupChannelStatusOrder()
  const refetchUptime = query.refetch
  const refetchRealStatus = realStatus.query.refetch

  const isFetching =
    (externalProbesEnabled && query.isFetching) || realStatus.query.isFetching

  const handleRefresh = () => {
    setCountdown(AUTO_REFRESH_SECONDS)
    if (externalProbesEnabled) {
      void refetchUptime()
    }
    void refetchRealStatus()
  }

  useEffect(() => {
    if (!enabled || isReordering) return
    const timer = window.setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          if (externalProbesEnabled) {
            void refetchUptime()
          }
          void refetchRealStatus()
          return AUTO_REFRESH_SECONDS
        }
        return prev - 1
      })
    }, 1000)
    return () => window.clearInterval(timer)
  }, [
    enabled,
    externalProbesEnabled,
    isReordering,
    refetchUptime,
    refetchRealStatus,
  ])

  if (!enabled) {
    let message = t('Monitoring is not published.')
    if (publication.loading) message = t('Loading...')
    if (publication.error) message = t('Failed to load')
    return <p className='dash-panel publication-state'>{message}</p>
  }

  const allRealGroups = realStatus.query.data?.groups ?? []
  const savedCustomOrder = realStatus.query.data?.custom_order ?? []
  const hasSavedCustomOrder = savedCustomOrder.length > 0
  const canManageOrder =
    isAdmin && !props.group && (allRealGroups.length > 1 || hasSavedCustomOrder)
  const currentGroupOrder = allRealGroups.map((item) => item.group)

  let isOrderDirty = false
  if (draftIsManual !== hasSavedCustomOrder) {
    if (!draftIsManual) {
      isOrderDirty = true
    } else {
      isOrderDirty = !areStringListsEqual(draftOrder, currentGroupOrder)
    }
  } else if (draftIsManual) {
    isOrderDirty = !areStringListsEqual(draftOrder, currentGroupOrder)
  }

  const handleStartReordering = () => {
    setSelectedGroupName(null)
    setDraftOrder(currentGroupOrder)
    setDraftIsManual(hasSavedCustomOrder)
    setIsReordering(true)
  }

  const handleMoveOrderItem = (fromIndex: number, toIndex: number) => {
    setDraftOrder((prev) => {
      const base = prev.length > 0 ? prev : currentGroupOrder
      return moveOrderItem(base, fromIndex, toIndex)
    })
    setDraftIsManual(true)
  }

  const handleResetOrderDefault = () => {
    const defaultOrdered = sortGroupChannelStatusDefault(allRealGroups).map(
      (item) => item.group
    )
    setDraftOrder(defaultOrdered)
    setDraftIsManual(false)
  }

  const handleCancelReordering = () => {
    setIsReordering(false)
    setDraftOrder([])
    setDraftIsManual(hasSavedCustomOrder)
  }

  const handleSaveOrder = () => {
    const payload = draftIsManual ? draftOrder : []
    saveOrderMutation.mutate(payload, {
      onSuccess: () => {
        setIsReordering(false)
        setCountdown(AUTO_REFRESH_SECONDS)
        toast.success(
          payload.length > 0
            ? t('Channel group order saved')
            : t('Channel group order reset to default')
        )
      },
      onError: (error) => {
        handleServerError(error, t('Failed to save configuration'))
      },
    })
  }
  const uptimeGroups = externalProbesEnabled
    ? (query.data ?? []).filter(
        (group) => !props.group || group.categoryName === props.group
      )
    : []

  const capabilityCounts: Partial<Record<ModelCapabilityCategory, number>> = {}
  for (const item of filteredRealGroupsByRoute) {
    for (const cap of resolveGroupCapabilities(item)) {
      capabilityCounts[cap] = (capabilityCounts[cap] ?? 0) + 1
    }
  }

  const availableCapabilities = MODEL_CAPABILITY_CATEGORIES.filter(
    (cap) => (capabilityCounts[cap] ?? 0) > 0
  )

  const toggleCapability = (cap: ModelCapabilityCategory) => {
    setSelectedCapabilities((prev) =>
      prev.includes(cap)
        ? prev.filter((item) => item !== cap)
        : MODEL_CAPABILITY_CATEGORIES.filter(
            (item) => item === cap || prev.includes(item)
          )
    )
  }

  const orderedVendorCatalog: GroupChannelStatusVendor[] = []
  const seenVendorNames = new Set<string>()
  for (const vendor of realStatus.query.data?.vendors ?? []) {
    if (!vendor.name || seenVendorNames.has(vendor.name)) continue
    seenVendorNames.add(vendor.name)
    orderedVendorCatalog.push(vendor)
  }
  for (const item of filteredRealGroupsByRoute) {
    for (const vendorName of item.vendors ?? []) {
      if (!vendorName || seenVendorNames.has(vendorName)) continue
      seenVendorNames.add(vendorName)
      orderedVendorCatalog.push({ name: vendorName })
    }
  }

  const vendorCounts = new Map<string, number>()
  for (const item of capabilityFilteredGroups) {
    for (const vendorName of item.vendors ?? []) {
      vendorCounts.set(vendorName, (vendorCounts.get(vendorName) ?? 0) + 1)
    }
  }

  const availableVendors = orderedVendorCatalog
    .map((vendor) => ({
      ...vendor,
      count: vendorCounts.get(vendor.name) ?? 0,
    }))
    .filter((vendor) => vendor.count > 0 || vendor.name === vendorFilter)

  // Capability filtering rebuilds mixed groups from coarser model histories.
  const rawGroups = new Set(filteredRealGroupsByRoute)
  const historySource = (
    item: GroupChannelStatusItem | null
  ): TimelineSource => (item && rawGroups.has(item) ? 'group' : 'model')
  const normalizedSearch = searchQuery.trim().toLowerCase()
  const visibleRealGroups = scopedRealGroups.filter((item) => {
    if (statusFilter !== 'all' && item.status !== statusFilter) {
      return false
    }
    if (normalizedSearch) {
      const haystack = [
        item.group,
        item.description,
        ...(item.vendors ?? []),
        ...item.top_models.map((m) => m.model_name),
      ]
        .join(' ')
        .toLowerCase()
      if (!haystack.includes(normalizedSearch)) {
        return false
      }
    }
    return true
  })

  const allExpanded =
    visibleRealGroups.length > 0 &&
    visibleRealGroups.every((item) => expandedGroups.has(item.group))
  const setGroupsExpanded = (
    items: GroupChannelStatusItem[],
    expand: boolean
  ) => {
    setExpandedGroups((current) => {
      const next = new Set(current)
      for (const { group } of items) {
        if (expand) next.add(group)
        else next.delete(group)
      }
      return next
    })
  }

  const hasRealGroups = filteredRealGroupsByRoute.length > 0
  const hasUptimeGroups = externalProbesEnabled && uptimeGroups.length > 0
  const isPending =
    !hasRealGroups &&
    !hasUptimeGroups &&
    ((externalProbesEnabled && query.isPending) || realStatus.query.isPending)
  const isError = externalProbesEnabled
    ? query.isError && realStatus.query.isError
    : realStatus.query.isError
  const hasAnyFilter =
    selectedCapabilities.length > 0 ||
    vendorFilter !== ALL_VENDORS_VALUE ||
    statusFilter !== 'all' ||
    normalizedSearch.length > 0
  const handleResetFilters = () => {
    setSelectedCapabilities([])
    setVendorFilter(ALL_VENDORS_VALUE)
    setStatusFilter('all')
    setSearchQuery('')
  }
  const selectedVendorOption =
    vendorFilter !== ALL_VENDORS_VALUE
      ? (availableVendors.find((vendor) => vendor.name === vendorFilter) ?? {
          name: vendorFilter,
          icon: undefined,
          count: 0,
        })
      : null
  const selectedVendorLogo = selectedVendorOption?.icon
    ? getLobeIcon(selectedVendorOption.icon, 14)
    : null
  let vendorTriggerContent: ReactNode = (
    <span className='truncate'>{t('All manufacturers')}</span>
  )
  if (selectedVendorOption) {
    vendorTriggerContent = (
      <span className='ch-vendor-option'>
        {selectedVendorLogo && (
          <span className='ch-vendor-logo' aria-hidden='true'>
            {selectedVendorLogo}
          </span>
        )}
        <span className='truncate'>{selectedVendorOption.name}</span>
      </span>
    )
  }
  const selectedGroupItem = selectedGroupName
    ? (scopedRealGroups.find((item) => item.group === selectedGroupName) ??
      null)
    : null

  const windowLabel = (hours: WindowHours) => {
    if (hours === 168) return t('7d')
    return `${hours}h`
  }

  const windowPills = (
    <div className='ch-window-pills' role='group' aria-label={t('Time window')}>
      {WINDOW_OPTIONS.map((hours) => (
        <button
          key={hours}
          type='button'
          className={`ch-window-pill ${windowHours === hours ? 'is-active' : ''}`}
          aria-pressed={windowHours === hours}
          onClick={() => setWindowHours(hours)}
        >
          {windowLabel(hours)}
        </button>
      ))}
    </div>
  )

  return (
    <div className='channel-status-board'>
      {hasRealGroups && isReordering && (
        <ChannelStatusOrderEditor
          groups={allRealGroups}
          draftOrder={draftOrder}
          isManual={draftIsManual}
          isDirty={isOrderDirty}
          saving={saveOrderMutation.isPending}
          onMove={handleMoveOrderItem}
          onResetDefault={handleResetOrderDefault}
          onCancel={handleCancelReordering}
          onSave={handleSaveOrder}
        />
      )}
      {hasRealGroups && range && !isReordering && (
        <>
          <div className='ch-top-bar'>
            {!props.group && availableCapabilities.length > 0 ? (
              <div
                className='ch-cap-line'
                role='group'
                aria-label={t('Task capabilities')}
              >
                <span className='ch-cap-label' aria-hidden='true'>
                  {t('Task capabilities')}
                </span>
                <div className='ch-cap-pills'>
                  <button
                    type='button'
                    className='ch-cap-pill'
                    aria-pressed={selectedCapabilities.length === 0}
                    onClick={() => setSelectedCapabilities([])}
                  >
                    <LayoutGrid className='size-3.5' aria-hidden='true' />
                    <span>{t('All')}</span>
                    <span className='ch-cap-count tabular-nums'>
                      {filteredRealGroupsByRoute.length}
                    </span>
                  </button>
                  {availableCapabilities.map((cap) => {
                    const Icon = CAPABILITY_ICONS[cap]
                    const active = selectedCapabilities.includes(cap)
                    return (
                      <button
                        key={cap}
                        type='button'
                        className='ch-cap-pill'
                        aria-pressed={active}
                        onClick={() => toggleCapability(cap)}
                      >
                        <Icon className='size-3.5' aria-hidden='true' />
                        <span>{t(CATEGORY_LABEL_KEYS[cap])}</span>
                        <span className='ch-cap-count tabular-nums'>
                          {capabilityCounts[cap] ?? 0}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            ) : (
              windowPills
            )}
            <div className='ch-top-actions'>
              {!props.group && hasAnyFilter && (
                <button
                  type='button'
                  className='ch-cap-reset'
                  onClick={handleResetFilters}
                >
                  {t('Reset')}
                </button>
              )}
              {props.group && (
                <Link
                  to='/channel-status'
                  search={{}}
                  className='dash-panel-link'
                >
                  {t('Show all groups')}
                </Link>
              )}
              {canManageOrder && (
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  onClick={handleStartReordering}
                >
                  <ArrowUpDown className='mr-1.5 size-3.5' aria-hidden='true' />
                  {t('Reorder groups')}
                </Button>
              )}
              <DataTableViewModeToggle
                tableAsList
                value={viewMode}
                onChange={setViewMode}
              />
              <span className='ch-countdown-chip tabular-nums'>
                <span aria-hidden='true' className='ch-autorefresh-dot' />
                <span>
                  {t('Auto refresh · {{seconds}}s', { seconds: countdown })}
                </span>
              </span>
              <Button
                size='sm'
                variant='outline'
                disabled={isFetching}
                onClick={handleRefresh}
              >
                {t('Refresh')}
              </Button>
            </div>
          </div>

          {!props.group && (
            <ChannelHealthSummary
              source={
                scopedRealGroups.every((item) => rawGroups.has(item))
                  ? 'group'
                  : 'model'
              }
              mediaOnly={mediaOnly}
              groups={scopedRealGroups}
              range={range}
              label={windowLabel(windowHours)}
              locale={locale}
              filter={statusFilter}
              onFilter={setStatusFilter}
            />
          )}

          {!props.group && (
            <div className='ch-toolbar'>
              <div className='ch-toolbar-left'>
                {availableCapabilities.length > 0 && windowPills}
                <input
                  type='search'
                  className='ch-search-input'
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder={t('Search groups, descriptions, or models...')}
                  aria-label={t('Search groups, descriptions, or models...')}
                />
                {orderedVendorCatalog.length > 0 && (
                  <Select
                    value={vendorFilter}
                    onValueChange={(next, event) => {
                      if (event.reason === 'none') {
                        event.cancel()
                        return
                      }
                      setVendorFilter(next ?? ALL_VENDORS_VALUE)
                    }}
                  >
                    <SelectTrigger
                      className='ch-vendor-select'
                      data-active={
                        vendorFilter !== ALL_VENDORS_VALUE ? 'true' : 'false'
                      }
                      aria-label={t('Filter by manufacturer')}
                    >
                      <SelectValue>{vendorTriggerContent}</SelectValue>
                    </SelectTrigger>
                    <SelectContent
                      align='start'
                      alignItemWithTrigger={false}
                      className='ch-vendor-select-content'
                    >
                      <SelectGroup>
                        <SelectItem
                          value={ALL_VENDORS_VALUE}
                          className='ch-vendor-select-item'
                        >
                          <span className='ch-vendor-option'>
                            <span className='truncate'>
                              {t('All manufacturers')}
                            </span>
                          </span>
                          <span className='ch-vendor-count tabular-nums'>
                            {capabilityFilteredGroups.length}
                          </span>
                        </SelectItem>
                        {availableVendors.length > 0 && <SelectSeparator />}
                        {availableVendors.map((vendor) => {
                          const vendorLogo = vendor.icon
                            ? getLobeIcon(vendor.icon, 14)
                            : null
                          return (
                            <SelectItem
                              key={vendor.name}
                              value={vendor.name}
                              className='ch-vendor-select-item'
                            >
                              <span className='ch-vendor-option'>
                                {vendorLogo && (
                                  <span
                                    className='ch-vendor-logo'
                                    aria-hidden='true'
                                  >
                                    {vendorLogo}
                                  </span>
                                )}
                                <span className='truncate'>{vendor.name}</span>
                              </span>
                              <span className='ch-vendor-count tabular-nums'>
                                {vendor.count}
                              </span>
                            </SelectItem>
                          )
                        })}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                )}
              </div>
              {listView && visibleRealGroups.length > 0 && (
                <Button
                  type='button'
                  size='sm'
                  variant='ghost'
                  onClick={() =>
                    setGroupsExpanded(visibleRealGroups, !allExpanded)
                  }
                >
                  {allExpanded ? (
                    <ChevronsDownUp aria-hidden='true' />
                  ) : (
                    <ChevronsUpDown aria-hidden='true' />
                  )}
                  {allExpanded
                    ? t('Collapse all models')
                    : t('Expand all models')}
                </Button>
              )}
            </div>
          )}

          {visibleRealGroups.length > 0 ? (
            <ul
              className={
                listView
                  ? 'channel-groups-list'
                  : 'channel-groups-grid flat-grid is-cells'
              }
              aria-label={t('Group status')}
              data-media-only={mediaOnly || undefined}
            >
              {listView && (
                <StatusColumns
                  label={windowLabel(windowHours)}
                  mediaOnly={mediaOnly}
                />
              )}
              {visibleRealGroups.map((item) => (
                <li key={item.group} className='min-w-0'>
                  {listView ? (
                    <GroupMonitorRow
                      item={item}
                      source={historySource(item)}
                      mediaOnly={mediaOnly}
                      locale={locale}
                      range={range}
                      onSelect={setSelectedGroupName}
                      expanded={expandedGroups.has(item.group)}
                      onToggle={() =>
                        setGroupsExpanded(
                          [item],
                          !expandedGroups.has(item.group)
                        )
                      }
                    />
                  ) : (
                    <GroupMonitorCard
                      item={item}
                      source={historySource(item)}
                      locale={locale}
                      range={range}
                      onSelect={setSelectedGroupName}
                    />
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className='dash-panel publication-state'>
              {t('No matching group status records.')}
            </p>
          )}

          <GroupDetailSheet
            item={selectedGroupItem}
            source={historySource(selectedGroupItem)}
            open={selectedGroupItem !== null}
            onOpenChange={(open) => {
              if (!open) setSelectedGroupName(null)
            }}
            locale={locale}
            range={range}
          />
        </>
      )}

      {(!hasRealGroups || hasUptimeGroups) && (
        <section
          className='dash-panel monitor-details'
          aria-label={hasRealGroups ? t('External probes') : t('Group status')}
        >
          <div className='dash-panel-head'>
            <h2 className='dash-panel-title'>
              {hasRealGroups
                ? t('External probes')
                : props.group || t('Group status')}
            </h2>
            {!hasRealGroups && (
              <div className='flex flex-wrap items-center gap-2'>
                {props.group && (
                  <Link
                    to='/channel-status'
                    search={{}}
                    className='dash-panel-link'
                  >
                    {t('Show all groups')}
                  </Link>
                )}
                <Button
                  size='sm'
                  variant='outline'
                  disabled={isFetching}
                  onClick={handleRefresh}
                >
                  {t('Refresh')}
                </Button>
              </div>
            )}
          </div>
          {isPending && (
            <p role='status' className='publication-state'>
              {t('Loading...')}
            </p>
          )}
          {isError && (
            <p role='alert' className='publication-state'>
              {t('Failed to load')}
            </p>
          )}
          {!isPending && !isError && !hasRealGroups && !hasUptimeGroups && (
            <p className='publication-state'>
              {props.group
                ? t('This group is no longer published.')
                : t('No uptime monitoring configured')}
            </p>
          )}
          {hasUptimeGroups && (
            <UptimeKumaSectionCard
              groups={uptimeGroups}
              selectedGroup={props.group}
              locale={locale}
            />
          )}
        </section>
      )}
    </div>
  )
}
