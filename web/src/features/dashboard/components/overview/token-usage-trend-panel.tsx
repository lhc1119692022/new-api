import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts'

import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/chart'
import { toIntlLocale } from '@/i18n/languages'
import { formatCompactNumber, formatNumber } from '@/lib/format'

import type { OverviewReport } from './use-overview-report'

import '@/styles/overview-usage-charts.css'

const tokenSeries = [
  { id: 'token', label: 'Total tokens', color: 'var(--chart-series-1)' },
  {
    id: 'cacheRead',
    label: 'Cache read tokens',
    color: 'var(--chart-series-2)',
  },
  {
    id: 'cacheCreation',
    label: 'Cache creation tokens',
    color: 'var(--chart-series-3)',
  },
] as const

export function TokenUsageTrendPanel(props: { report: OverviewReport }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const report = props.report
  const series = useMemo(
    () =>
      tokenSeries.filter((item) => {
        if (item.id === 'token') return true
        const field =
          item.id === 'cacheRead'
            ? 'cache_read_tokens'
            : 'cache_creation_tokens'
        return report.rows.some(
          (row) => typeof row[field] === 'number' && Number.isFinite(row[field])
        )
      }),
    [report.rows]
  )
  const config = Object.fromEntries(
    series.map((item) => [
      item.id,
      {
        label: t(item.label),
        color: item.color,
      },
    ])
  )
  const totals = useMemo(
    () => ({
      token: report.buckets.reduce((sum, day) => sum + day.token, 0),
      cacheRead: report.buckets.reduce((sum, day) => sum + day.cacheRead, 0),
      cacheCreation: report.buckets.reduce(
        (sum, day) => sum + day.cacheCreation,
        0
      ),
    }),
    [report.buckets]
  )
  let dateOptions: Intl.DateTimeFormatOptions = {
    month: 'short',
    day: 'numeric',
  }
  if (report.range === 'today') {
    dateOptions = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
  } else if (report.range === 'all') {
    dateOptions = { month: 'short', year: 'numeric' }
  }
  const dates = new Intl.DateTimeFormat(locale, dateOptions)

  return (
    <section
      className='dash-panel overview-token-trend'
      aria-label={t('Token usage trend')}
    >
      <div className='dash-panel-head'>
        <h2 className='dash-panel-title'>{t('Token usage trend')}</h2>
        <span className='console-head-meta'>{t(report.meta)}</span>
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
      {report.query.isSuccess && report.rows.length === 0 && (
        <p className='overview-report-state'>{t('No data available')}</p>
      )}
      {report.query.isSuccess && report.rows.length > 0 && (
        <>
          <dl className='overview-token-summary' aria-label={t('Tokens')}>
            {series.map((item) => (
              <div key={item.id}>
                <dt>
                  <span
                    className='overview-token-swatch'
                    style={{ backgroundColor: item.color }}
                    aria-hidden='true'
                  />
                  {t(item.label)}
                </dt>
                <dd
                  className='tabular-nums'
                  title={formatNumber(totals[item.id], locale)}
                >
                  {formatCompactNumber(totals[item.id], locale)}
                </dd>
              </div>
            ))}
          </dl>
          <ChartContainer config={config} className='overview-token-chart'>
            <LineChart
              accessibilityLayer
              aria-label={t('Token usage trend')}
              data={report.buckets}
              margin={{ top: 10, right: 12, bottom: 4, left: 0 }}
            >
              <CartesianGrid vertical={false} stroke='var(--divider-color)' />
              <XAxis
                dataKey='startedAt'
                axisLine={false}
                tickLine={false}
                minTickGap={34}
                tickMargin={10}
                tickFormatter={(value: number) => dates.format(value * 1000)}
              />
              <YAxis
                width={48}
                axisLine={false}
                tickLine={false}
                tickMargin={8}
                tickFormatter={(value: number) =>
                  formatCompactNumber(value, locale)
                }
              />
              <ChartTooltip
                content={
                  <ChartTooltipContent
                    labelFormatter={(_, payload) =>
                      dates.format(
                        Number(payload?.[0]?.payload?.startedAt) * 1000
                      )
                    }
                    formatter={(value, name) => (
                      <div className='overview-token-tooltip-row'>
                        <span>{config[String(name)]?.label ?? name}</span>
                        <strong>{formatNumber(Number(value), locale)}</strong>
                      </div>
                    )}
                  />
                }
              />
              {series.map((item) => (
                <Line
                  key={item.id}
                  dataKey={item.id}
                  name={item.id}
                  type='monotoneX'
                  stroke={item.color}
                  strokeWidth={item.id === 'token' ? 2 : 1.5}
                  dot={report.buckets.length === 1 ? { r: 3 } : false}
                  activeDot={{ r: 3, strokeWidth: 2 }}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ChartContainer>
        </>
      )}
    </section>
  )
}
