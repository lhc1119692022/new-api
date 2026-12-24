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
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { formatUsageCount } from '@/features/dashboard/components/overview/use-overview-report'
import { StatCard } from '@/features/dashboard/components/ui/stat-card'
import {
  formatLatency,
  formatUptimePct,
  getSuccessRateTextClass,
} from '@/features/performance-metrics/lib/format'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { ROLE } from '@/lib/roles'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { getSiteOverview, getSiteOverviewResources } from './api'
import { SiteOverviewCharts } from './components/site-overview-charts'
import { SiteOverviewHealthRow } from './components/site-overview-health-row'
import { SiteOverviewTables } from './components/site-overview-tables'
import { formatOverviewMoney, formatSignedNumber } from './lib/format'
import type { SiteOverviewRange } from './types'

const RANGE_OPTIONS: { value: SiteOverviewRange; labelKey: string }[] = [
  { value: '24h', labelKey: '24h' },
  { value: '7d', labelKey: '7d' },
  { value: '30d', labelKey: '30d' },
  { value: '90d', labelKey: '90d' },
]

function OverviewChange(props: {
  delta: number
  value: string
  detail: string
}) {
  const label = `${props.value} · ${props.detail}`
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        aria-label={label}
        className={cn(
          'focus-visible:ring-ring max-w-full cursor-help font-mono text-base font-semibold tracking-tight wrap-anywhere tabular-nums focus-visible:ring-2 sm:text-2xl',
          props.delta > 0 && 'text-emerald-500',
          props.delta < 0 && 'text-amber-600 dark:text-amber-400',
          props.delta === 0 && 'text-muted-foreground'
        )}
      >
        {props.value}
      </PopoverTrigger>
      <PopoverContent
        side='top'
        aria-label={label}
        className='w-auto max-w-xs tabular-nums'
      >
        {props.detail}
      </PopoverContent>
    </Popover>
  )
}

export function SiteOverview() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  const [range, setRange] = useState<SiteOverviewRange>('24h')
  const [excludeAdminsOverride, setExcludeAdminsOverride] = useState<
    boolean | null
  >(null)

  const user = useAuthStore((state) => state.auth.user)
  const isAdmin = (user?.role ?? ROLE.GUEST) >= ROLE.ADMIN
  const overviewQuery = useQuery({
    queryKey: [
      'site-overview',
      user?.id,
      user?.role,
      range,
      excludeAdminsOverride,
    ],
    enabled: isAdmin,
    queryFn: () =>
      getSiteOverview({
        range,
        ...(excludeAdminsOverride !== null
          ? { exclude_admins: excludeAdminsOverride }
          : {}),
      }),
  })

  const report = isAdmin ? overviewQuery.data : undefined
  const meta = report?.meta
  const usage = report?.usage
  const finance = report?.finance
  const perf = report?.performance
  const users = report?.users
  const channels = report?.channels
  const snapshot = report?.runtime
  const resourcesQuery = useQuery({
    queryKey: ['site-overview', 'resources', snapshot?.host?.node_name],
    queryFn: getSiteOverviewResources,
    enabled: Boolean(snapshot?.host),
    initialData: snapshot?.host ? snapshot : undefined,
    initialDataUpdatedAt: overviewQuery.dataUpdatedAt,
    staleTime: 5000,
    refetchInterval: 5000,
    refetchOnWindowFocus: true,
    retry: false,
    meta: { errorToast: false, redirectOnInternalServerError: false },
  })
  const resourcesUnavailable = Boolean(
    snapshot?.host &&
    (resourcesQuery.isPaused ||
      (resourcesQuery.isError &&
        resourcesQuery.errorUpdatedAt > overviewQuery.dataUpdatedAt))
  )
  const live = resourcesQuery.data
  // A slow poll may finish after a manual refresh that already has a newer sample.
  const useLiveResources =
    snapshot?.host &&
    live?.host &&
    resourcesQuery.dataUpdatedAt > overviewQuery.dataUpdatedAt &&
    (!live.monitor_sampled || live.host.sampled_at >= snapshot.host.sampled_at)
  const runtime = useLiveResources ? { ...snapshot, ...live } : snapshot
  const symbol = meta?.currency.symbol || '$'

  const effectiveExcludeAdmins =
    excludeAdminsOverride ?? meta?.exclude_admin_users ?? true

  const tokensSparkline = useMemo(
    () => (report?.trend ?? []).map((item) => item.tokens),
    [report?.trend]
  )
  const revenueSparkline = useMemo(
    () => (report?.trend ?? []).map((item) => item.cash_revenue),
    [report?.trend]
  )
  const successRateSparkline = useMemo(
    () =>
      (report?.trend ?? [])
        .filter((item) => item.perf_requests > 0)
        .map((item) => item.success_rate),
    [report?.trend]
  )
  const totalUsersSparkline = useMemo(
    () => (report?.trend ?? []).map((item) => item.cumulative_users),
    [report?.trend]
  )

  const revenueDelta = finance
    ? finance.cash_revenue - finance.prev_cash_revenue
    : 0
  const tokenDelta = usage ? usage.total_tokens - usage.prev_tokens : 0
  const rateDelta =
    perf?.has_data && perf.prev_success_rate != null
      ? perf.success_rate - perf.prev_success_rate
      : 0
  const rateDeltaText = formatSignedNumber(rateDelta, locale)

  const adminBadgeText = meta?.exclude_admin_users
    ? t('Admins excluded ({{count}})', { count: meta.excluded_admin_count })
    : t('All users included')

  const isSystemOverloaded = Boolean(
    !resourcesUnavailable &&
    runtime?.monitor_enabled &&
    runtime.monitor_sampled &&
    (runtime.cpu_overloaded ||
      runtime.memory_overloaded ||
      runtime.disk_overloaded)
  )

  const revenueDescription = finance
    ? t('{{orders}} paid orders · Net {{net}}', {
        orders: formatNumber(finance.total_paid_orders, locale),
        net: formatOverviewMoney(finance.net_cash_inflow, symbol, locale),
      })
    : t('Completed wallet top-ups and direct subscriptions')

  const usageDescription = usage
    ? t('Billed {{billed}} · {{requests}} requests', {
        billed: formatOverviewMoney(usage.billed_local, symbol, locale),
        requests: formatNumber(usage.total_requests, locale),
      })
    : ''

  const perfDescription = perf?.has_data
    ? t('Avg {{latency}} · {{failed}} failed', {
        latency: formatLatency(perf.avg_latency_ms),
        failed: formatNumber(perf.failed_requests, locale),
      })
    : t('No samples in this period')

  const usersDescription = users
    ? t('{{active}} active · Net change {{net}}', {
        active: formatNumber(users.active_users, locale),
        net: formatSignedNumber(users.net_user_change, locale),
      })
    : ''

  return (
    <SectionPageLayout stackActionsOnMobile>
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
                  <span>{t('Gateway overloaded')}</span>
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
                    'Gateway CPU, memory or cache disk usage exceeded its protection threshold.'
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

            <div className='flat-grid grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 xl:max-[86rem]:[&_.font-mono]:text-xl'>
              <StatCard
                title={t('Cash Revenue')}
                value={
                  finance
                    ? formatOverviewMoney(finance.cash_revenue, symbol, locale)
                    : '—'
                }
                valueAddon={
                  finance &&
                  Number.isFinite(revenueDelta) &&
                  Math.abs(revenueDelta) >= 0.005 && (
                    <OverviewChange
                      delta={revenueDelta}
                      value={formatOverviewMoney(
                        revenueDelta,
                        symbol,
                        locale,
                        true
                      )}
                      detail={t('Prev {{amount}}', {
                        amount: formatOverviewMoney(
                          finance.prev_cash_revenue,
                          symbol,
                          locale
                        ),
                      })}
                    />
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
                title={t('Total Tokens')}
                value={usage ? formatUsageCount(usage.total_tokens) : '—'}
                valueAddon={
                  usage &&
                  Number.isFinite(tokenDelta) &&
                  tokenDelta !== 0 && (
                    <OverviewChange
                      delta={tokenDelta}
                      value={`${tokenDelta > 0 ? '+' : ''}${formatUsageCount(tokenDelta)}`}
                      detail={t('Prev {{amount}}', {
                        amount: formatNumber(usage.prev_tokens, locale),
                      })}
                    />
                  )
                }
                description={usageDescription}
                icon={Activity}
                tone='accent-3'
                sparkline={tokensSparkline}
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
                  perf?.has_data &&
                  perf.prev_success_rate != null &&
                  Number.isFinite(rateDelta) &&
                  Math.abs(rateDelta) >= 0.005 && (
                    <OverviewChange
                      delta={rateDelta}
                      value={`${rateDeltaText}%`}
                      detail={`${t('Prev {{amount}}', {
                        amount: formatUptimePct(perf.prev_success_rate),
                      })} · ${t('{{delta}} percentage points', { delta: rateDeltaText })}`}
                    />
                  )
                }
                description={perfDescription}
                icon={Gauge}
                tone='accent-2'
                sparkline={perf?.has_data ? successRateSparkline : undefined}
                sparklineVariant='line'
                loading={overviewQuery.isLoading}
              />
              <StatCard
                title={t('Total users')}
                value={users ? formatNumber(users.total_users, locale) : '—'}
                valueAddon={
                  users && (
                    <OverviewChange
                      delta={users.new_users}
                      value={`+${formatNumber(users.new_users, locale)}`}
                      detail={t('New in period')}
                    />
                  )
                }
                description={usersDescription}
                icon={Users}
                tone='accent-3'
                sparkline={totalUsersSparkline}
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
                  runtime={runtime}
                  resourcesUnavailable={resourcesUnavailable}
                  isOverloaded={isSystemOverloaded}
                />
                <SiteOverviewCharts
                  trend={report.trend}
                  users={report.users}
                  usage={report.usage}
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
