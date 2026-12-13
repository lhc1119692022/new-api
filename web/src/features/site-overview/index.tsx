import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Gauge,
  RefreshCw,
  Users,
  Wallet,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { StatCard } from '@/features/dashboard/components/ui/stat-card'
import {
  formatLatency,
  formatUptimePct,
  getSuccessRateTextClass,
} from '@/features/performance-metrics/lib/format'
import { toIntlLocale } from '@/i18n/languages'
import { formatCompactNumber, formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import { getSiteOverview } from './api'
import { SiteOverviewCharts } from './components/site-overview-charts'
import { SiteOverviewHealthRow } from './components/site-overview-health-row'
import { SiteOverviewTables } from './components/site-overview-tables'
import {
  formatOverviewMoney,
  formatOverviewMoneyDelta,
  formatRateDeltaPercent,
  formatSignedCompactNumber,
  formatSignedInt,
  formatSignedIntDelta,
} from './lib/format'
import type { SiteOverviewRange } from './types'

const RANGE_OPTIONS: { value: SiteOverviewRange; labelKey: string }[] = [
  { value: '24h', labelKey: '24h' },
  { value: '7d', labelKey: '7d' },
  { value: '30d', labelKey: '30d' },
  { value: '90d', labelKey: '90d' },
]

const INLINE_DELTA_VALUE_CLASS =
  'font-mono text-base font-semibold tracking-tight tabular-nums sm:text-2xl'

function inlineDeltaTextClass(
  delta: number | null | undefined,
  invert = false
): string {
  if (delta == null || !Number.isFinite(delta) || delta === 0) {
    return 'text-muted-foreground'
  }
  const favorable = invert ? delta < 0 : delta > 0
  if (favorable) {
    return 'text-emerald-600 dark:text-emerald-400'
  }
  return 'text-amber-600 dark:text-amber-400'
}

export function SiteOverview() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  const [range, setRange] = useState<SiteOverviewRange>('24h')
  const [excludeAdminsOverride, setExcludeAdminsOverride] = useState<
    boolean | null
  >(null)

  const overviewQuery = useQuery({
    queryKey: ['site-overview', range, excludeAdminsOverride],
    queryFn: () =>
      getSiteOverview({
        range,
        ...(excludeAdminsOverride !== null
          ? { exclude_admins: excludeAdminsOverride }
          : {}),
      }),
  })

  const report = overviewQuery.data
  const meta = report?.meta
  const usage = report?.usage
  const finance = report?.finance
  const perf = report?.performance
  const users = report?.users
  const channels = report?.channels
  const runtime = report?.runtime
  const symbol = meta?.currency.symbol || '$'

  const effectiveExcludeAdmins =
    excludeAdminsOverride ?? meta?.exclude_admin_users ?? true

  const requestsSparkline = useMemo(
    () => (report?.trend ?? []).map((item) => item.requests),
    [report?.trend]
  )
  const revenueSparkline = useMemo(
    () => (report?.trend ?? []).map((item) => item.cash_revenue),
    [report?.trend]
  )
  const latencySparkline = useMemo(
    () => (report?.trend ?? []).map((item) => item.avg_latency_ms),
    [report?.trend]
  )
  const activeUsersSparkline = useMemo(
    () => (report?.trend ?? []).map((item) => item.active_users),
    [report?.trend]
  )

  const revenueDelta = finance
    ? finance.cash_revenue - finance.prev_cash_revenue
    : null
  const reqDelta = usage ? usage.total_requests - usage.prev_requests : null
  const rateDelta = perf?.has_data ? (perf.success_rate_delta ?? null) : null
  const activeDelta = users
    ? users.active_users - users.prev_active_users
    : null

  const revenueDeltaText = formatOverviewMoneyDelta(
    revenueDelta,
    symbol,
    locale
  )
  const reqDeltaText = formatSignedCompactNumber(reqDelta, locale)
  const rateDeltaText = formatRateDeltaPercent(rateDelta, locale)
  const activeDeltaText = formatSignedIntDelta(activeDelta, locale)

  const adminBadgeText = meta?.exclude_admin_users
    ? t('Admins excluded ({{count}})', { count: meta.excluded_admin_count })
    : t('All users included')

  const isSystemOverloaded = Boolean(
    runtime?.cpu_overloaded ||
    runtime?.memory_overloaded ||
    runtime?.disk_overloaded
  )

  const revenueDescription = finance
    ? t('{{orders}} paid orders · Net {{net}}', {
        orders: formatNumber(finance.total_paid_orders, locale),
        net: formatOverviewMoney(finance.net_cash_inflow, symbol, locale),
      })
    : t('Completed wallet top-ups and direct subscriptions')

  const usageDescription = usage
    ? t('Billed {{billed}} · {{tokens}} tokens', {
        billed: formatOverviewMoney(usage.billed_local, symbol, locale),
        tokens: formatCompactNumber(usage.total_tokens, locale),
      })
    : t('Site-wide gateway requests')

  const perfDescription = perf?.has_data
    ? t('Avg {{latency}} · {{failed}} failed', {
        latency: formatLatency(perf.avg_latency_ms),
        failed: formatNumber(perf.failed_requests, locale),
      })
    : t('No samples in this period')

  const usersDescription = users
    ? t('Total {{total}} ({{net}}) · DAU {{dau}} / MAU {{mau}}', {
        total: formatNumber(users.total_users, locale),
        net: formatSignedInt(users.net_user_change, locale),
        dau: formatNumber(users.dau, locale),
        mau: formatNumber(users.mau, locale),
      })
    : t('Users with API usage in period')

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        <div className='flex flex-wrap items-center gap-2'>
          <span>{t('Site Overview')}</span>
          {meta && (
            <Badge
              variant={meta.exclude_admin_users ? 'secondary' : 'outline'}
              className='font-normal'
            >
              {adminBadgeText}
            </Badge>
          )}
        </div>
      </SectionPageLayout.Title>

      <SectionPageLayout.Actions>
        <div className='flex flex-wrap items-center gap-2'>
          <div className='bg-muted/60 inline-flex h-8 items-center gap-2 rounded-md border px-2.5'>
            <Switch
              id='site-overview-exclude-admins'
              checked={effectiveExcludeAdmins}
              onCheckedChange={(checked) => setExcludeAdminsOverride(checked)}
            />
            <Label
              htmlFor='site-overview-exclude-admins'
              className='cursor-pointer text-xs font-normal whitespace-nowrap'
            >
              {t('Exclude admins')}
            </Label>
          </div>
          <div
            role='group'
            aria-label={t('Time range')}
            className='console-subtabs max-w-full flex-wrap'
          >
            {RANGE_OPTIONS.map((option) => {
              const isActive = range === option.value
              return (
                <Button
                  key={option.value}
                  type='button'
                  size='sm'
                  aria-pressed={isActive}
                  variant='ghost'
                  className={cn('console-subtab-btn', isActive && 'is-active')}
                  onClick={() => setRange(option.value)}
                >
                  {t(option.labelKey)}
                </Button>
              )
            })}
          </div>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() => void overviewQuery.refetch()}
            disabled={overviewQuery.isFetching}
          >
            <RefreshCw
              className={`mr-1.5 h-3.5 w-3.5 ${overviewQuery.isFetching ? 'animate-spin' : ''}`}
            />
            {t('Refresh')}
          </Button>
        </div>
      </SectionPageLayout.Actions>

      <SectionPageLayout.Content>
        {overviewQuery.isError ? (
          <ErrorState
            title={t('Failed to load site overview')}
            onRetry={() => void overviewQuery.refetch()}
          />
        ) : (
          <div className='space-y-5'>
            {isSystemOverloaded && (
              <Alert variant='destructive'>
                <AlertTriangle />
                <AlertTitle className='flex flex-wrap items-center justify-between gap-2'>
                  <span>{t('System resource overload detected')}</span>
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    render={
                      <Link
                        to='/system-settings/operations/$section'
                        params={{ section: 'performance' }}
                      />
                    }
                  >
                    {t('Inspect performance')}
                  </Button>
                </AlertTitle>
                <AlertDescription>
                  {t(
                    'CPU, memory, or disk utilization has exceeded configured overload thresholds. Check system load and log storage.'
                  )}
                </AlertDescription>
              </Alert>
            )}

            {channels && channels.auto_disabled > 0 && (
              <Alert className='border-amber-500/40 bg-amber-500/5'>
                <AlertTriangle className='text-amber-600 dark:text-amber-400' />
                <AlertTitle className='flex flex-wrap items-center justify-between gap-2'>
                  <span>
                    {t('{{count}} channel(s) auto-disabled', {
                      count: channels.auto_disabled,
                    })}
                  </span>
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    className='border-amber-500/40 hover:bg-amber-500/10'
                    render={<Link to='/channels' />}
                  >
                    {t('Inspect channels')}
                  </Button>
                </AlertTitle>
                <AlertDescription>
                  {t(
                    '{{enabled}} of {{total}} channels are currently active. Review auto-disabled channels to keep routing healthy.',
                    {
                      enabled: formatNumber(channels.enabled, locale),
                      total: formatNumber(channels.total, locale),
                    }
                  )}
                </AlertDescription>
              </Alert>
            )}

            <div className='grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4'>
              <StatCard
                title={t('Cash Revenue')}
                value={
                  finance
                    ? formatOverviewMoney(finance.cash_revenue, symbol, locale)
                    : '—'
                }
                valueAddon={
                  revenueDeltaText && (
                    <span
                      className={cn(
                        INLINE_DELTA_VALUE_CLASS,
                        inlineDeltaTextClass(revenueDelta)
                      )}
                    >
                      {revenueDeltaText}
                    </span>
                  )
                }
                description={revenueDescription}
                icon={Wallet}
                tone='accent-1'
                sparkline={revenueSparkline}
                sparklineVariant='bars'
                loading={overviewQuery.isLoading}
                action={
                  <Button
                    variant='ghost'
                    size='sm'
                    className='h-6 gap-0.5 px-1.5 text-xs'
                    render={<Link to='/profit-analytics' />}
                  >
                    {t('Profit Analysis')}
                    <ArrowUpRight className='size-3' />
                  </Button>
                }
              />
              <StatCard
                title={t('Requests & Consumption')}
                value={
                  usage
                    ? formatCompactNumber(usage.total_requests, locale)
                    : '—'
                }
                valueAddon={
                  reqDeltaText && (
                    <span
                      className={cn(
                        INLINE_DELTA_VALUE_CLASS,
                        inlineDeltaTextClass(reqDelta)
                      )}
                    >
                      {reqDeltaText}
                    </span>
                  )
                }
                description={usageDescription}
                icon={Activity}
                tone='accent-3'
                sparkline={requestsSparkline}
                sparklineVariant='bars'
                loading={overviewQuery.isLoading}
              />
              <StatCard
                title={t('Gateway Availability')}
                value={
                  perf?.has_data ? formatUptimePct(perf.success_rate) : '—'
                }
                valueClassName={
                  perf?.has_data
                    ? getSuccessRateTextClass(perf.success_rate)
                    : undefined
                }
                valueAddon={
                  rateDeltaText && (
                    <span
                      className={cn(
                        INLINE_DELTA_VALUE_CLASS,
                        inlineDeltaTextClass(rateDelta)
                      )}
                    >
                      {rateDeltaText}
                    </span>
                  )
                }
                description={perfDescription}
                icon={Gauge}
                tone='accent-2'
                sparkline={latencySparkline}
                sparklineVariant='line'
                loading={overviewQuery.isLoading}
              />
              <StatCard
                title={t('Active Users')}
                value={users ? formatNumber(users.active_users, locale) : '—'}
                valueAddon={
                  activeDeltaText && (
                    <span
                      className={cn(
                        INLINE_DELTA_VALUE_CLASS,
                        inlineDeltaTextClass(activeDelta)
                      )}
                    >
                      {activeDeltaText}
                    </span>
                  )
                }
                description={usersDescription}
                icon={Users}
                tone='accent-3'
                sparkline={activeUsersSparkline}
                sparklineVariant='line'
                loading={overviewQuery.isLoading}
                action={
                  <Button
                    variant='ghost'
                    size='sm'
                    className='h-6 gap-0.5 px-1.5 text-xs'
                    render={<Link to='/users' />}
                  >
                    {t('Manage users')}
                    <ArrowUpRight className='size-3' />
                  </Button>
                }
              />
            </div>

            {report && (
              <>
                <SiteOverviewHealthRow
                  channels={report.channels}
                  runtime={report.runtime}
                />
                <SiteOverviewCharts
                  trend={report.trend}
                  users={report.users}
                  bucketUnit={report.meta.bucket_unit}
                  currencySymbol={symbol}
                />
                <SiteOverviewTables
                  topModels={report.top_models}
                  perfAlerts={report.perf_alerts}
                  groups={report.groups}
                  topUsers={report.top_users}
                  currencySymbol={symbol}
                  excludeAdminUsers={report.meta.exclude_admin_users}
                />
              </>
            )}
          </div>
        )}
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
