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
import { formatNumber } from '@/lib/format'

import {
  addReportedTokens,
  formatUsageCount,
  type OverviewReport,
} from './use-overview-report'

import '@/styles/overview-usage-charts.css'

const tokenSeries = [
  { id: 'token', label: 'Total tokens', color: 'var(--chart-series-1)' },
  { id: 'input', label: 'Input', color: 'var(--chart-series-5)' },
  { id: 'output', label: 'Output', color: 'var(--chart-series-4)' },
  {
    id: 'cacheCreation',
    label: 'Cache Creation',
    color: 'var(--chart-series-3)',
  },
  { id: 'cacheRead', label: 'Cache Read', color: 'var(--chart-series-2)' },
  { id: 'hitRate', label: 'Cache hit rate', color: 'var(--ink-strong)' },
] as const

function hitRate(read: number | null, input: number | null) {
  if (read == null || input == null) return null
  return input > 0 ? Math.min(100, (100 * read) / input) : 0
}

export function TokenUsageTrendPanel(props: { report: OverviewReport }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const report = props.report
  const percent = new Intl.NumberFormat(locale, {
    style: 'percent',
    maximumFractionDigits: 1,
  })
  function formatValue(name: string, value: number | null, compact = false) {
    if (value == null) return '—'
    if (name === 'hitRate') return percent.format(value / 100)
    return compact ? formatUsageCount(value) : formatNumber(value, locale)
  }
  const points = useMemo(
    () =>
      report.buckets.map((bucket) => ({
        ...bucket,
        hitRate: hitRate(bucket.cacheRead, bucket.input),
      })),
    [report.buckets]
  )
  const config = Object.fromEntries(
    tokenSeries.map((item) => [
      item.id,
      {
        label: t(item.label),
        color: item.color,
      },
    ])
  )
  const totals = useMemo(() => {
    const sum = (key: 'input' | 'output' | 'cacheCreation' | 'cacheRead') =>
      points.reduce<number | null>(
        (total, point) => addReportedTokens(total, point[key]),
        0
      )
    const input = sum('input')
    const cacheRead = sum('cacheRead')
    return {
      token: points.reduce((total, point) => total + point.token, 0),
      input,
      output: sum('output'),
      cacheCreation: sum('cacheCreation'),
      cacheRead,
      hitRate: hitRate(cacheRead, input),
    }
  }, [points])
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
            {tokenSeries.map((item) => (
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
                  title={formatValue(item.id, totals[item.id])}
                >
                  {formatValue(item.id, totals[item.id], true)}
                </dd>
              </div>
            ))}
          </dl>
          <ChartContainer config={config} className='overview-token-chart'>
            <LineChart
              accessibilityLayer
              aria-label={t('Token usage trend')}
              data={points}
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
                tickFormatter={(value: number) => formatUsageCount(value)}
              />
              <YAxis yAxisId='rate' domain={[0, 100]} hide />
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
                        <strong>
                          {formatValue(String(name), Number(value))}
                        </strong>
                      </div>
                    )}
                  />
                }
              />
              {tokenSeries.map((item) => (
                <Line
                  key={item.id}
                  dataKey={item.id}
                  yAxisId={item.id === 'hitRate' ? 'rate' : 0}
                  strokeDasharray={item.id === 'hitRate' ? '4 4' : undefined}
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
