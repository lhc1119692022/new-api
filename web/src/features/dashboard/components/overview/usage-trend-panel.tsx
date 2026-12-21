/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ArrowUpRight } from 'lucide-react'
import { useInView } from 'motion/react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { getProbeTotals } from '@/features/dashboard/api'
import { usePricingData } from '@/features/pricing/hooks/use-pricing-data'
import { useIsAdmin } from '@/hooks/use-admin'
import { toIntlLocale } from '@/i18n/languages'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import {
  ModelSpendingPanel,
  VendorBreakdownPanel,
} from './overview-distributions'
import {
  OverviewTrendChart,
  UsageMetricSwitch,
  type OverviewMetric,
} from './overview-trend-chart'
import { TokenUsageTrendPanel } from './token-usage-trend-panel'
import { UsageActivityPanel } from './usage-activity-panel'
import {
  overviewPeriods,
  useOverviewDailyReport,
  type OverviewDailyReport,
  type OverviewRange,
  type OverviewReport,
} from './use-overview-report'

const periodIds: OverviewRange[] = ['today', '7d', '30d', 'all']

export function UsageTrendPanel(props: {
  report: OverviewReport
  showDistributions?: boolean
}) {
  const report = props.report
  const monthly = useOverviewDailyReport(30)
  const showDistributions = props.showDistributions !== false
  const isAdmin = useIsAdmin()
  const userId = useAuthStore((state) => state.auth.user?.id)
  const probes = useQuery({
    queryKey: [
      'dashboard',
      'overview',
      'probes',
      userId,
      report.start,
      report.end,
    ],
    enabled: isAdmin && showDistributions && report.query.isSuccess,
    queryFn: async ({ signal }) =>
      requireServerSuccess(
        await getProbeTotals(report.start, report.end, signal)
      ).data,
    staleTime: 60_000,
  })
  const catalog = usePricingData(
    showDistributions && (report.rows.length > 0 || monthly.rows.length > 0)
  )
  const activity = useRef<HTMLDivElement>(null)
  const loadActivity = useInView(activity, {
    once: true,
    margin: '0px 0px 240px 0px',
    initial: typeof IntersectionObserver === 'undefined',
  })

  return (
    <div className='overview-reports'>
      <div className='overview-trends overview-model-token-row overview-report-distributions'>
        {showDistributions && !report.query.isError && (
          <ModelSpendingPanel
            rows={report.rows}
            probes={isAdmin && report.query.isSuccess ? probes.data : undefined}
            catalog={catalog}
            isPending={report.query.isPending}
          />
        )}
        <TokenUsageTrendPanel report={report} />
      </div>
      <div className='overview-trends overview-monthly-row overview-report-distributions'>
        <MonthlyUsageTrend report={monthly} />
        {showDistributions && !monthly.query.isError && (
          <VendorBreakdownPanel
            rows={monthly.rows}
            catalog={catalog}
            isPending={monthly.query.isPending}
          />
        )}
      </div>
      <div ref={activity} className='overview-activity-slot'>
        {loadActivity && <AnnualUsageActivity />}
      </div>
    </div>
  )
}

function AnnualUsageActivity() {
  const report = useOverviewDailyReport(365)
  return <UsageActivityPanel report={report} />
}

function MonthlyUsageTrend(props: { report: OverviewDailyReport }) {
  const { t } = useTranslation()
  const [metric, setMetric] = useState<OverviewMetric>('quota')
  const report = props.report
  return (
    <section
      className='dash-panel overview-report-trend'
      aria-label={t('Usage trend')}
    >
      <div className='dash-panel-head'>
        <div className='overview-monthly-heading'>
          <h2 className='dash-panel-title'>{t('Usage trend')}</h2>
          <span className='console-head-meta'>
            {t('Last 30 days')} · {t('Daily buckets')}
          </span>
        </div>
        <UsageMetricSwitch metric={metric} onChange={setMetric} />
      </div>
      {report.query.isPending && (
        <LoadingState size='sm' className='overview-report-state' />
      )}
      {report.query.isError && (
        <div role='alert'>
          <ErrorState
            title={t('Failed to load')}
            className='overview-report-state'
            onRetry={() => void report.query.refetch()}
          />
        </div>
      )}
      {report.query.isSuccess &&
        (report.rows.length ? (
          <OverviewTrendChart
            buckets={report.buckets}
            models={report.models}
            granularity='day'
            availableStart={report.availableStart}
            metric={metric}
          />
        ) : (
          <p className='overview-report-state'>{t('No data available')}</p>
        ))}
    </section>
  )
}

export function ReportingPeriod({ report }: { report: OverviewReport }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' })
  const periodText = `${dates.format(report.start * 1000)} – ${dates.format(report.end * 1000)}`

  return (
    <div className='overview-report-period'>
      <div
        className='console-subtabs'
        role='group'
        aria-label={t('Reporting period')}
      >
        {periodIds.map((id) => (
          <Button
            key={id}
            variant='ghost'
            aria-pressed={report.range === id}
            className={cn(
              'console-subtab-btn',
              report.range === id && 'is-active'
            )}
            onClick={() => report.setRange(id)}
          >
            {t(overviewPeriods[id].label)}
          </Button>
        ))}
      </div>
      <span className='console-head-meta tabular-nums' title={periodText}>
        {t(report.meta)}
        {report.range === 'all' && ` · ${periodText}`}
      </span>
      <Link to='/model-analytics' className='dash-panel-link'>
        {t('View detailed analytics')}
        <ArrowUpRight className='size-3.5' aria-hidden='true' />
      </Link>
    </div>
  )
}
