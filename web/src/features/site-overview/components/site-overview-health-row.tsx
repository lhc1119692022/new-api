import { Link } from '@tanstack/react-router'
import {
  ArrowUpRight,
  CheckCircle2,
  Database,
  FileText,
  Radio,
  Server,
} from 'lucide-react'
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
import { Progress } from '@/components/ui/progress'
import { formatLatency } from '@/features/performance-metrics/lib/format'
import { toIntlLocale } from '@/i18n/languages'
import { formatCompactNumber, formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import { formatBytes, formatOneDecimal } from '../lib/format'
import type {
  SiteOverviewChannelIssue,
  SiteOverviewChannelsSummary,
  SiteOverviewRuntimeSnapshot,
} from '../types'

const DB_LOG_TOTAL_WARN = 500_000
const DB_LOG_OLD_WARN = 100_000
const LOG_FILES_BYTES_WARN = 500 * 1024 * 1024
const LOG_FILES_COUNT_WARN = 30

interface SiteOverviewHealthRowProps {
  channels: SiteOverviewChannelsSummary
  runtime?: SiteOverviewRuntimeSnapshot | null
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

function ResourceMeter(props: {
  label: string
  value: number
  threshold: number
  overloaded: boolean
  detail?: string
  locale: string | undefined
}) {
  const clamped = Math.max(
    0,
    Math.min(100, Number.isFinite(props.value) ? props.value : 0)
  )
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
  const isOverloaded = Boolean(
    runtime?.cpu_overloaded ||
    runtime?.memory_overloaded ||
    runtime?.disk_overloaded
  )
  const isHighLoad = Boolean(
    runtime &&
    ((runtime.monitor_sampled &&
      (runtime.cpu_usage >= 75 || runtime.memory_usage >= 75)) ||
      runtime.disk_usage >= 80)
  )

  let systemBadgeVariant: 'success' | 'warning' | 'danger' = 'success'
  let systemBadgeLabel = t('Healthy')
  if (isOverloaded) {
    systemBadgeVariant = 'danger'
    systemBadgeLabel = t('Overloaded')
  } else if (isHighLoad || dbLogNeedsCleanup || fileLogNeedsCleanup) {
    systemBadgeVariant = 'warning'
    systemBadgeLabel = t('Attention needed')
  }

  let diskDetail: string | undefined
  if (runtime && runtime.disk_total_bytes > 0) {
    diskDetail = `${formatBytes(runtime.disk_used_bytes)} / ${formatBytes(runtime.disk_total_bytes)}`
  }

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
              <CardDescription>
                {t(
                  'Host CPU, memory, disk utilization, and log accumulation checks'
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
              {runtime.monitor_sampled ? (
                <>
                  <ResourceMeter
                    label='CPU'
                    value={runtime.cpu_usage}
                    threshold={runtime.cpu_threshold}
                    overloaded={runtime.cpu_overloaded}
                    detail={
                      runtime.cpu_threshold > 0
                        ? t('Threshold {{pct}}%', {
                            pct: runtime.cpu_threshold,
                          })
                        : undefined
                    }
                    locale={locale}
                  />
                  <ResourceMeter
                    label={t('Memory')}
                    value={runtime.memory_usage}
                    threshold={runtime.memory_threshold}
                    overloaded={runtime.memory_overloaded}
                    detail={
                      runtime.memory_threshold > 0
                        ? t('Threshold {{pct}}%', {
                            pct: runtime.memory_threshold,
                          })
                        : undefined
                    }
                    locale={locale}
                  />
                </>
              ) : (
                <div className='text-muted-foreground bg-muted/30 rounded-md border px-3 py-2 text-xs'>
                  {t(
                    'Performance monitor is disabled or awaiting first sample.'
                  )}
                </div>
              )}
              {(runtime.disk_usage > 0 || runtime.disk_total_bytes > 0) && (
                <ResourceMeter
                  label={t('Disk')}
                  value={runtime.disk_usage}
                  threshold={runtime.disk_threshold}
                  overloaded={runtime.disk_overloaded}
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
