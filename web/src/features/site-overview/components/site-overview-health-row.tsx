import { Link } from '@tanstack/react-router'
import {
  ArrowUpRight,
  CheckCircle2,
  Database,
  FileText,
  Radio,
  Server,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { GroupBadge } from '@/components/group-badge'
import { StatusBadge } from '@/components/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Progress } from '@/components/ui/progress'
import { formatLatency } from '@/features/performance-metrics/lib/format'
import { toIntlLocale } from '@/i18n/languages'
import {
  formatBinaryBytes,
  formatCompactNumber,
  formatNumber,
  formatTimeStr,
} from '@/lib/format'
import { cn } from '@/lib/utils'

import { formatBytes, formatOneDecimal } from '../lib/format'
import type {
  SiteOverviewChannelIssue,
  SiteOverviewChannelsSummary,
  SiteOverviewResources,
  SiteOverviewRuntimeSnapshot,
} from '../types'

const DB_LOG_TOTAL_WARN = 500_000
const DB_LOG_OLD_WARN = 100_000
const LOG_FILES_BYTES_WARN = 500 * 1024 * 1024
const LOG_FILES_COUNT_WARN = 30

interface SiteOverviewHealthRowProps {
  channels: SiteOverviewChannelsSummary
  runtime?: SiteOverviewRuntimeSnapshot | null
  resourcesUnavailable: boolean
  isOverloaded: boolean
}

function resolveResourceTone(
  usage: number,
  threshold: number,
  overloaded: boolean
): { textClass: string; indicatorClass: string } {
  if (overloaded || usage >= 90 || (threshold > 0 && usage >= threshold)) {
    return {
      textClass: 'text-destructive',
      indicatorClass: '[&_[data-slot=progress-indicator]]:bg-destructive',
    }
  }
  if (usage >= 75 || (threshold > 0 && usage >= threshold * 0.85)) {
    return {
      textClass: 'text-amber-600 dark:text-amber-400',
      indicatorClass: '[&_[data-slot=progress-indicator]]:bg-amber-500',
    }
  }
  return {
    textClass: 'text-foreground',
    indicatorClass: '[&_[data-slot=progress-indicator]]:bg-emerald-500',
  }
}

function channelIssueBadge(
  issueKind: string,
  t: (key: string) => string
): { variant: 'danger' | 'warning' | 'neutral'; label: string } {
  if (issueKind === 'auto_disabled') {
    return { variant: 'danger', label: t('Auto disabled') }
  }
  if (issueKind === 'soft_demoted') {
    return { variant: 'warning', label: t('Soft demoted') }
  }
  if (issueKind === 'high_error') {
    return { variant: 'warning', label: t('Upstream errors') }
  }
  return { variant: 'neutral', label: t('Manual disabled') }
}

function HostMemoryDetail(props: {
  host: NonNullable<SiteOverviewResources['host']>
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const host = props.host
  const total = host.memory_total_bytes
  const available = host.memory_available_bytes
  const usedLabel = formatBinaryBytes(host.memory_used_bytes, locale)
  const capacity = `${usedLabel} / ${formatBinaryBytes(total, locale)}`
  if (
    available == null ||
    !Number.isFinite(available) ||
    available < 0 ||
    available > total
  ) {
    return capacity
  }

  const linuxUsed = total - available
  const title = t('Compare memory usage')
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        aria-label={`${title} · ${capacity}`}
        className='focus-visible:ring-ring cursor-help rounded-sm underline decoration-dotted underline-offset-4 focus-visible:ring-2'
      >
        {capacity}
      </PopoverTrigger>
      <PopoverContent
        side='top'
        aria-label={title}
        className='max-w-[calc(100vw-2rem)] text-xs tabular-nums'
      >
        <div className='space-y-1'>
          <div className='flex flex-wrap justify-between gap-1 font-medium'>
            <span>Komari</span>
            <span>
              {usedLabel} · {formatOneDecimal(host.memory_usage, locale)}%
            </span>
          </div>
          <p className='text-muted-foreground'>
            {t(
              'Excludes buffers and reclaimable cache. Includes shared memory.'
            )}
          </p>
        </div>
        <div className='space-y-1'>
          <div className='flex flex-wrap justify-between gap-1 font-medium'>
            <span>Linux · free</span>
            <span>
              {formatBinaryBytes(linuxUsed, locale)} ·{' '}
              {formatOneDecimal((linuxUsed / total) * 100, locale)}%
            </span>
          </div>
          <p className='text-muted-foreground'>
            {t('Total memory minus available memory ({{available}}).', {
              available: formatBinaryBytes(available, locale),
            })}
          </p>
        </div>
      </PopoverContent>
    </Popover>
  )
}

function ResourceMeter(props: {
  label: string
  value: number | null
  threshold: number
  overloaded: boolean
  detail?: ReactNode
  locale: string | undefined
}) {
  const { t } = useTranslation()
  if (props.value === null || !Number.isFinite(props.value)) {
    return (
      <div className='text-muted-foreground flex justify-between text-xs'>
        <span>{props.label}</span>
        <span>{t('Unavailable')}</span>
      </div>
    )
  }
  const clamped = Math.max(0, Math.min(100, props.value))
  const tone = resolveResourceTone(clamped, props.threshold, props.overloaded)
  return (
    <div className='space-y-1.5'>
      <div className='flex items-baseline justify-between gap-2 text-xs'>
        <span className='text-muted-foreground font-medium'>{props.label}</span>
        <div className='flex items-baseline gap-2 tabular-nums'>
          {props.detail && (
            <span className='text-muted-foreground text-[11px]'>
              {props.detail}
            </span>
          )}
          <span className={cn('font-semibold', tone.textClass)}>
            {formatOneDecimal(clamped, props.locale)}%
          </span>
        </div>
      </div>
      <Progress
        aria-label={props.label}
        value={clamped}
        className={cn(
          'gap-0 [&_[data-slot=progress-track]]:h-1.5',
          tone.indicatorClass
        )}
      />
    </div>
  )
}

export function SiteOverviewHealthRow(props: SiteOverviewHealthRowProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const runtime = props.runtime

  const unstableList: SiteOverviewChannelIssue[] =
    props.channels.unstable_channels ??
    props.channels.disabled_channels.map((item) => ({
      ...item,
      issue_kind: item.status === 3 ? 'auto_disabled' : 'manual_disabled',
      error_count: 0,
      requests: 0,
      error_rate_pct: 0,
      avg_latency_ms: item.response_time,
      soft_demoted: false,
    }))

  const enabledRatio =
    props.channels.total > 0
      ? (props.channels.enabled / props.channels.total) * 100
      : 0

  const degradedCount = props.channels.degraded ?? 0
  const periodErrorLogs = props.channels.period_error_logs ?? 0

  const dbLogNeedsCleanup = Boolean(
    runtime?.db_log_stats_ready &&
    (runtime.db_log_total_count >= DB_LOG_TOTAL_WARN ||
      runtime.db_log_older_30d_count >= DB_LOG_OLD_WARN)
  )
  const fileLogNeedsCleanup = Boolean(
    runtime?.log_files_enabled &&
    (runtime.log_files_total_bytes >= LOG_FILES_BYTES_WARN ||
      runtime.log_file_count >= LOG_FILES_COUNT_WARN)
  )
  const host = runtime?.host
  const sampled = Boolean(runtime?.monitor_enabled && runtime.monitor_sampled)
  let description = t('Gateway resources and log storage')
  if (host) {
    description = host.node_name
      ? t('Host {{node}}', { node: host.node_name })
      : t('Host CPU, memory, disk utilization, and log accumulation checks')
    if (sampled && host.sampled_at > 0 && !props.resourcesUnavailable) {
      const time = formatTimeStr(new Date(host.sampled_at * 1000))
      description += ` · ${t('Sampled at {{time}}', { time })}`
    }
  }
  const cpu = host ? host.cpu_usage : (runtime?.cpu_usage ?? null)
  let memory = runtime?.memory_usage ?? null
  let memoryDetail: ReactNode
  if (host) {
    memory = host.memory_total_bytes > 0 ? host.memory_usage : null
    if (memory !== null) {
      memoryDetail = <HostMemoryDetail host={host} />
    }
  } else if (runtime && runtime.memory_threshold > 0) {
    memoryDetail = t('Threshold {{pct}}%', { pct: runtime.memory_threshold })
  }
  const diskUsage = host ? host.disk.used_percent : (runtime?.disk_usage ?? 0)
  const diskTotal = host ? host.disk.total : (runtime?.disk_total_bytes ?? 0)
  const diskUsed = host ? host.disk.used : (runtime?.disk_used_bytes ?? 0)
  const isHighLoad =
    !props.resourcesUnavailable &&
    ((sampled && ((cpu ?? 0) >= 75 || (memory ?? 0) >= 75)) || diskUsage >= 80)

  let systemBadgeVariant: 'success' | 'warning' | 'danger' | 'neutral' =
    'success'
  let systemBadgeLabel = t('Healthy')
  if (props.isOverloaded) {
    systemBadgeVariant = 'danger'
    systemBadgeLabel = t('Gateway overloaded')
  } else if (isHighLoad || dbLogNeedsCleanup || fileLogNeedsCleanup) {
    systemBadgeVariant = 'warning'
    systemBadgeLabel = t('Attention needed')
  } else if (
    props.resourcesUnavailable ||
    !sampled ||
    cpu === null ||
    memory === null ||
    !diskTotal
  ) {
    systemBadgeVariant = 'neutral'
    systemBadgeLabel = t('Unavailable')
  }

  const diskDetail =
    diskTotal > 0
      ? `${formatBinaryBytes(diskUsed, locale)} / ${formatBinaryBytes(diskTotal, locale)}`
      : undefined

  return (
    <div
      className={cn(
        'grid grid-cols-1 gap-4',
        runtime ? 'xl:grid-cols-2' : 'xl:grid-cols-1'
      )}
    >
      <Card>
        <CardHeader className='flex flex-row flex-wrap items-start justify-between gap-2 space-y-0 pb-3'>
          <div className='space-y-1'>
            <CardTitle className='flex items-center gap-2 text-base'>
              <Radio className='text-muted-foreground size-4' />
              {t('Upstream Channel Health')}
            </CardTitle>
            <CardDescription>
              {t(
                'Auto-disabled channels, live soft-demotion, and upstream errors affecting users'
              )}
            </CardDescription>
          </div>
          <div className='flex items-center gap-1'>
            <Button
              variant='ghost'
              size='sm'
              className='h-7 gap-1 px-2 text-xs'
              render={
                <Link
                  to='/usage-logs/$section'
                  params={{ section: 'common' }}
                />
              }
            >
              {t('Error logs')}
              <ArrowUpRight className='size-3.5' />
            </Button>
            <Button
              variant='ghost'
              size='sm'
              className='h-7 gap-1 px-2 text-xs'
              render={<Link to='/channels' />}
            >
              {t('Channel management')}
              <ArrowUpRight className='size-3.5' />
            </Button>
          </div>
        </CardHeader>
        <CardContent className='space-y-4'>
          <div className='grid grid-cols-2 gap-2.5 sm:grid-cols-4'>
            <div className='bg-muted/40 rounded-lg border px-3 py-2'>
              <div className='text-muted-foreground text-xs'>
                {t('Enabled')}
              </div>
              <div className='text-success mt-0.5 text-base font-semibold tabular-nums'>
                {formatNumber(props.channels.enabled, locale)}
                <span className='text-muted-foreground text-xs font-normal'>
                  {' '}
                  / {formatNumber(props.channels.total, locale)}
                </span>
              </div>
            </div>
            <div className='bg-muted/40 rounded-lg border px-3 py-2'>
              <div className='text-muted-foreground text-xs'>
                {t('Degraded')}
              </div>
              <div
                className={cn(
                  'mt-0.5 text-base font-semibold tabular-nums',
                  degradedCount > 0
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-muted-foreground'
                )}
              >
                {formatNumber(degradedCount, locale)}
              </div>
            </div>
            <div className='bg-muted/40 rounded-lg border px-3 py-2'>
              <div className='text-muted-foreground text-xs'>
                {t('Auto disabled')}
              </div>
              <div
                className={cn(
                  'mt-0.5 text-base font-semibold tabular-nums',
                  props.channels.auto_disabled > 0
                    ? 'text-destructive'
                    : 'text-muted-foreground'
                )}
              >
                {formatNumber(props.channels.auto_disabled, locale)}
              </div>
            </div>
            <div className='bg-muted/40 rounded-lg border px-3 py-2'>
              <div className='text-muted-foreground text-xs'>
                {t('Upstream errors')}
              </div>
              <div
                className={cn(
                  'mt-0.5 text-base font-semibold tabular-nums',
                  periodErrorLogs > 0
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-muted-foreground'
                )}
              >
                {formatNumber(periodErrorLogs, locale)}
              </div>
            </div>
          </div>

          {unstableList.length > 0 ? (
            <div className='space-y-2'>
              <div className='flex items-center justify-between text-xs'>
                <span className='text-muted-foreground font-medium'>
                  {t('Channels requiring attention')}
                </span>
                <span className='text-muted-foreground tabular-nums'>
                  {t('Availability')}: {formatOneDecimal(enabledRatio, locale)}%
                </span>
              </div>
              <div className='max-h-[188px] space-y-1.5 overflow-y-auto pr-1'>
                {unstableList.map((channel) => {
                  const badge = channelIssueBadge(channel.issue_kind, t)
                  return (
                    <div
                      key={channel.id}
                      className='bg-muted/30 flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs'
                    >
                      <div className='flex min-w-0 items-center gap-2'>
                        <span className='text-muted-foreground font-mono tabular-nums'>
                          #{channel.id}
                        </span>
                        <span className='truncate font-medium'>
                          {channel.name || `#${channel.id}`}
                        </span>
                        {channel.group && (
                          <GroupBadge group={channel.group} size='sm' />
                        )}
                      </div>
                      <div className='flex shrink-0 items-center gap-2'>
                        {channel.error_count > 0 && (
                          <span className='text-amber-600 tabular-nums dark:text-amber-400'>
                            {t('{{count}} err', {
                              count: formatNumber(channel.error_count, locale),
                            })}
                            {channel.error_rate_pct > 0 &&
                              ` (${formatOneDecimal(channel.error_rate_pct, locale)}%)`}
                          </span>
                        )}
                        {channel.avg_latency_ms > 0 && (
                          <span className='text-muted-foreground tabular-nums'>
                            {formatLatency(channel.avg_latency_ms)}
                          </span>
                        )}
                        <StatusBadge
                          copyable={false}
                          variant={badge.variant}
                          label={badge.label}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          ) : (
            <div className='bg-muted/30 text-success flex items-center gap-2 rounded-md border px-3 py-2.5 text-xs'>
              <CheckCircle2 className='size-4 shrink-0' />
              <span>
                {props.channels.total > 0
                  ? t(
                      'All upstream channels are running cleanly with no period errors.'
                    )
                  : t('No channels configured yet.')}
              </span>
            </div>
          )}
        </CardContent>
      </Card>

      {runtime && (
        <Card>
          <CardHeader className='flex flex-row flex-wrap items-start justify-between gap-2 space-y-0 pb-3'>
            <div className='space-y-1'>
              <CardTitle className='flex items-center gap-2 text-base'>
                <Server className='text-muted-foreground size-4' />
                <span>{t('System Status & Log Storage')}</span>
                <StatusBadge
                  copyable={false}
                  variant={systemBadgeVariant}
                  label={systemBadgeLabel}
                />
              </CardTitle>
              <CardDescription className='wrap-anywhere'>
                {description}
              </CardDescription>
            </div>
            <div className='flex items-center gap-1'>
              <Button
                variant='ghost'
                size='sm'
                className='h-7 gap-1 px-2 text-xs'
                render={
                  <Link
                    to='/system-settings/operations/$section'
                    params={{ section: 'logs' }}
                  />
                }
              >
                {t('Log cleanup')}
                <ArrowUpRight className='size-3.5' />
              </Button>
              <Button
                variant='ghost'
                size='sm'
                className='h-7 gap-1 px-2 text-xs'
                render={<Link to='/system-info' />}
              >
                {t('System Info')}
                <ArrowUpRight className='size-3.5' />
              </Button>
            </div>
          </CardHeader>
          <CardContent className='space-y-4'>
            <div className='space-y-3'>
              {sampled && !props.resourcesUnavailable ? (
                <>
                  <ResourceMeter
                    label='CPU'
                    value={cpu}
                    threshold={host ? 0 : runtime.cpu_threshold}
                    overloaded={!host && runtime.cpu_overloaded}
                    detail={
                      !host && runtime.cpu_threshold > 0
                        ? t('Threshold {{pct}}%', {
                            pct: runtime.cpu_threshold,
                          })
                        : undefined
                    }
                    locale={locale}
                  />
                  <ResourceMeter
                    label={t('Memory')}
                    value={memory}
                    threshold={host ? 0 : runtime.memory_threshold}
                    overloaded={!host && runtime.memory_overloaded}
                    detail={memoryDetail}
                    locale={locale}
                  />
                </>
              ) : (
                <div className='text-muted-foreground bg-muted/30 rounded-md border px-3 py-2 text-xs'>
                  {props.resourcesUnavailable ||
                  (host && runtime.monitor_enabled)
                    ? t('Monitoring unavailable')
                    : t(
                        'Performance monitor is disabled or awaiting first sample.'
                      )}
                </div>
              )}
              {!props.resourcesUnavailable &&
                (host || diskUsage > 0 || diskTotal > 0) && (
                  <ResourceMeter
                    label={host ? t('Visible disks') : t('Disk')}
                    value={host && !diskTotal ? null : diskUsage}
                    threshold={host ? 0 : runtime.disk_threshold}
                    overloaded={!host && sampled && runtime.disk_overloaded}
                    detail={diskDetail}
                    locale={locale}
                  />
                )}
            </div>

            <div className='grid grid-cols-1 gap-2.5 border-t pt-3 sm:grid-cols-2'>
              <div className='bg-muted/40 rounded-lg border px-3 py-2.5'>
                <div className='flex items-center justify-between gap-2'>
                  <span className='text-muted-foreground flex items-center gap-1.5 text-xs font-medium'>
                    <Database className='size-3.5' />
                    {t('Database logs')}
                  </span>
                  {dbLogNeedsCleanup && (
                    <StatusBadge
                      copyable={false}
                      variant='warning'
                      label={t('Cleanup suggested')}
                    />
                  )}
                </div>
                {runtime.db_log_stats_ready ? (
                  <>
                    <div className='mt-1 text-base font-semibold tabular-nums'>
                      {formatCompactNumber(runtime.db_log_total_count, locale)}
                      <span className='text-muted-foreground ml-1 text-xs font-normal'>
                        {t('records')}
                      </span>
                    </div>
                    <div className='text-muted-foreground mt-0.5 text-xs tabular-nums'>
                      {t('Older than 30d: {{count}}', {
                        count: formatCompactNumber(
                          runtime.db_log_older_30d_count,
                          locale
                        ),
                      })}
                    </div>
                  </>
                ) : (
                  <div className='text-muted-foreground mt-1 text-xs'>
                    {t('Unavailable')}
                  </div>
                )}
              </div>

              <div className='bg-muted/40 rounded-lg border px-3 py-2.5'>
                <div className='flex items-center justify-between gap-2'>
                  <span className='text-muted-foreground flex items-center gap-1.5 text-xs font-medium'>
                    <FileText className='size-3.5' />
                    {t('Server log files')}
                  </span>
                  {fileLogNeedsCleanup && (
                    <StatusBadge
                      copyable={false}
                      variant='warning'
                      label={t('Cleanup suggested')}
                    />
                  )}
                </div>
                {runtime.log_files_enabled ? (
                  <>
                    <div className='mt-1 text-base font-semibold tabular-nums'>
                      {formatBytes(runtime.log_files_total_bytes)}
                    </div>
                    <div className='text-muted-foreground mt-0.5 text-xs tabular-nums'>
                      {t('{{count}} files on disk', {
                        count: formatNumber(runtime.log_file_count, locale),
                      })}
                    </div>
                  </>
                ) : (
                  <div className='text-muted-foreground mt-1 text-xs'>
                    {t('File logging disabled')}
                  </div>
                )}
              </div>
            </div>

            <div className='flex flex-wrap items-center gap-2 border-t pt-3 text-xs'>
              <Badge variant='outline' className='font-normal tabular-nums'>
                {t('Goroutines')} {formatNumber(runtime.num_goroutine, locale)}
              </Badge>
              <Badge variant='outline' className='font-normal tabular-nums'>
                {t('Heap')} {formatBytes(runtime.alloc_bytes)}
              </Badge>
              {runtime.disk_cache_enabled && (
                <Badge variant='outline' className='font-normal tabular-nums'>
                  {t('Disk cache')} {formatBytes(runtime.disk_cache_size_bytes)}{' '}
                  ({formatNumber(runtime.disk_cache_files, locale)})
                </Badge>
              )}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
