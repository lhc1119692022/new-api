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
import { ArrowUpRight, Plus } from 'lucide-react'
import { useId, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { getUserQuotaDates } from '@/features/dashboard/api'
import { toIntlLocale } from '@/i18n/languages'
import { formatQuotedAmount } from '@/lib/currency'
import { formatCompactNumber, formatNumber, formatQuota } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { LineSparkline, type SparklinePointDetail } from '../ui/stat-card'
import { BalanceCard } from './balance-card'
import type { OverviewReport } from './use-overview-report'

export function SummaryCards(props: {
  keyCount?: number
  report: OverviewReport
  controls?: ReactNode
  onCreateKey?: () => void
}) {
  const { t, i18n } = useTranslation()
  const usageHeading = useId()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const user = useAuthStore((state) => state.auth.user)
  const quotaPerUnit = useSystemConfigStore(
    (state) => state.config.currency.quotaPerUnit || 500000
  )
  const report = props.report
  const keyCount =
    props.keyCount == null ? '—' : formatNumber(props.keyCount, locale)
  const recentWindow = useMemo(() => {
    const end = Math.floor(Date.now() / 1000)
    return {
      start_timestamp: end - 86400,
      end_timestamp: end,
      default_time: 'hour',
    }
  }, [])
  const recent = useQuery({
    queryKey: [
      'dashboard',
      'overview',
      'balance-usage',
      user?.id,
      recentWindow,
    ],
    queryFn: async () =>
      requireServerSuccess(await getUserQuotaDates(recentWindow)).data,
    enabled: !!user?.id,
    staleTime: 60_000,
  })
  const recentUsage = recent.data?.reduce(
    (total, item) => total + (Number(item.quota) || 0),
    0
  )
  const summary = useMemo(() => {
    const spent = report.buckets.map((bucket) => bucket.quota)
    const requests = report.buckets.map((bucket) => bucket.count)
    const tokens = report.buckets.map((bucket) => bucket.token)
    const periodSpend = spent.reduce((total, value) => total + value, 0)
    const periodRequests = requests.reduce((total, value) => total + value, 0)
    const periodTokens = tokens.reduce((total, value) => total + value, 0)
    const hasCacheRead = report.buckets.some(
      (bucket) => (bucket.cacheRead ?? 0) > 0
    )
    let dateTimeOptions: Intl.DateTimeFormatOptions = {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }
    if (report.range === 'today') {
      dateTimeOptions = {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }
    } else if (report.range === 'all') {
      dateTimeOptions = { year: 'numeric', month: 'short' }
    }
    const dateTimeFormat = new Intl.DateTimeFormat(locale, dateTimeOptions)
    const formatBucketTime = (timestamp: number) =>
      dateTimeFormat.format(timestamp * 1000)

    const spendPoints: SparklinePointDetail[] = report.buckets.map((bucket) => {
      const rows: SparklinePointDetail['rows'] = [
        {
          label: t('Spend'),
          value: formatQuota(bucket.quota),
          color: 'var(--overview-accent-1)',
        },
        {
          label: t('Requests'),
          value: formatNumber(bucket.count, locale),
          color: 'var(--overview-accent-2)',
        },
      ]
      if (bucket.officialQuota != null) {
        rows.push({
          label: bucket.hasNonText ? t('Standard (text only)') : t('Standard'),
          value: formatQuotedAmount(
            bucket.officialQuota / quotaPerUnit,
            'USD',
            {
              locale,
              digitsLarge: 2,
              digitsSmall: 4,
              abbreviate: true,
            }
          ),
          color: 'var(--ink-subtle)',
        })
      }
      return {
        label: formatBucketTime(bucket.startedAt),
        headline: formatQuota(bucket.quota),
        rows,
      }
    })

    const requestPoints: SparklinePointDetail[] = report.buckets.map(
      (bucket) => ({
        label: formatBucketTime(bucket.startedAt),
        headline: `${formatNumber(bucket.count, locale)} ${t('Requests')}`,
        rows: [
          {
            label: t('Spend'),
            value: formatQuota(bucket.quota),
            color: 'var(--overview-accent-1)',
          },
          {
            label: t('Tokens'),
            value: formatNumber(bucket.token, locale),
            color: 'var(--overview-accent-3)',
          },
        ],
      })
    )

    const tokenPoints: SparklinePointDetail[] = report.buckets.map((bucket) => {
      const rows: SparklinePointDetail['rows'] = [
        {
          label: t('Tokens'),
          value: formatNumber(bucket.token, locale),
          color: 'var(--overview-accent-3)',
        },
        {
          label: t('Requests'),
          value: formatNumber(bucket.count, locale),
          color: 'var(--overview-accent-2)',
        },
      ]
      if (hasCacheRead) {
        rows.push({
          label: t('Cache Read'),
          value: formatCompactNumber(bucket.cacheRead, locale),
          color: 'var(--chart-series-5)',
        })
      }
      return {
        label: formatBucketTime(bucket.startedAt),
        headline: `${formatCompactNumber(bucket.token, locale)} ${t('Tokens')}`,
        rows,
      }
    })

    return {
      periodSpend,
      periodRequests,
      periodTokens,
      spent,
      requests,
      tokens,
      spendPoints,
      requestPoints,
      tokenPoints,
    }
  }, [locale, quotaPerUnit, report.buckets, report.range, t])
  const cards = [
    {
      key: 'tokens',
      label: t(report.tokensLabel),
      value: report.query.isSuccess
        ? formatCompactNumber(summary.periodTokens, locale)
        : '—',
      valueTitle: report.query.isSuccess
        ? formatNumber(summary.periodTokens, locale)
        : undefined,
      series: summary.tokens,
      points: summary.tokenPoints,
      tone: 'accent-3',
    },
    {
      key: 'requests',
      label: t(report.requestsLabel),
      value: report.query.isSuccess
        ? formatCompactNumber(summary.periodRequests, locale)
        : '—',
      valueTitle: report.query.isSuccess
        ? formatNumber(summary.periodRequests, locale)
        : undefined,
      series: summary.requests,
      points: summary.requestPoints,
      tone: 'accent-2',
    },
    {
      key: 'spend',
      label: t(report.spendLabel),
      value: report.query.isSuccess ? formatQuota(summary.periodSpend) : '—',
      valueTitle: undefined as string | undefined,
      series: summary.spent,
      points: summary.spendPoints,
      tone: 'accent-1',
    },
  ] as const
  return (
    <section className='dash-usage' aria-labelledby={usageHeading}>
      <div className='dash-usage-heading'>
        <h2 id={usageHeading}>{t('Usage at a glance')}</h2>
        {props.controls}
      </div>
      <div className='mr-ruled-grid dash-kpi-grid dash-period-metrics'>
        {cards.map((card) => (
          <div key={card.key} className='dash-kpi-card' data-kpi={card.key}>
            <div className='dash-kpi-top'>
              <span className='dash-kpi-label'>{card.label}</span>
            </div>
            <div className='dash-kpi-value-row'>
              <div
                className='dash-kpi-val tabular-nums'
                title={card.valueTitle}
              >
                {card.value}
              </div>
            </div>
            <div className='dash-kpi-foot'>
              {report.query.isSuccess && card.series.length > 0 && (
                <div className='dash-spark-wrap'>
                  <LineSparkline
                    key={report.range}
                    values={card.series}
                    points={card.points}
                    ariaLabel={card.label}
                    tone={card.tone}
                    className='h-full rounded-none'
                  />
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
      <div className='mr-ruled-grid dash-kpi-grid dash-account-metrics'>
        <div className='dash-kpi-card' data-kpi='lifetime'>
          <div className='dash-kpi-top'>
            <span className='dash-kpi-label'>{t('Lifetime spending')}</span>
          </div>
          <div className='dash-kpi-value-row'>
            <div className='dash-kpi-val tabular-nums'>
              {user?.used_quota == null ? '—' : formatQuota(user.used_quota)}
            </div>
          </div>
          <div className='dash-kpi-foot'>
            {user?.request_count != null && (
              <>
                <span>{t('Total requests made')}</span>
                <span className='tabular-nums'>
                  {formatNumber(user.request_count, locale)}
                </span>
              </>
            )}
          </div>
        </div>
        <div className='dash-kpi-card' data-kpi='keys'>
          <div className='dash-kpi-top'>
            <span className='dash-kpi-label'>{t('API Keys')}</span>
            <div className='dash-key-actions'>
              {props.onCreateKey ? (
                <Button
                  size='sm'
                  className='el-btn el-btn-sm el-btn-white'
                  variant='outline'
                  onClick={props.onCreateKey}
                >
                  <Plus data-icon='inline-start' aria-hidden='true' />
                  {t('Create key')}
                </Button>
              ) : (
                <Link
                  to='/keys'
                  search={{ action: 'create' }}
                  className='el-btn el-btn-sm el-btn-white'
                >
                  <Plus className='size-3.5' aria-hidden='true' />
                  {t('Create key')}
                </Link>
              )}
            </div>
          </div>
          <div className='dash-kpi-value-row'>
            <Link
              to='/keys'
              className='dash-key-count-link dash-kpi-val tabular-nums'
              aria-label={`${t('API Keys')} ${keyCount}`}
            >
              {keyCount}
            </Link>
          </div>
          <div className='dash-kpi-foot'>
            <Link
              to='/keys'
              className='dash-panel-link inline-flex items-center gap-1'
            >
              {t('View all')}
              <ArrowUpRight className='size-3.5' aria-hidden='true' />
            </Link>
          </div>
        </div>
        <BalanceCard
          balance={user?.quota}
          usage={recentUsage}
          loading={recent.isPending}
        />
      </div>
    </section>
  )
}
