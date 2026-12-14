import { VChart } from '@visactor/react-vchart'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { useTheme } from '@/context/theme-provider'
import { toIntlLocale } from '@/i18n/languages'
import { CHART_COLORS } from '@/lib/colors'
import { formatNumber } from '@/lib/format'

import { formatMoney, formatTrendAxisLabel } from '../lib/format'
import type { ProfitBucketUnit, ProfitDailyTrendPoint } from '../types'

let themeManagerPromise: Promise<
  (typeof import('@visactor/vchart'))['ThemeManager']
> | null = null

export type ProfitChartBasis = 'flow' | 'billed'

interface ProfitTrendChartProps {
  data: ProfitDailyTrendPoint[]
  symbol: string
  basis: ProfitChartBasis
  pending: boolean
  bucketUnit?: ProfitBucketUnit
  rangeKey?: string
}

export function ProfitTrendChart(props: ProfitTrendChartProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { resolvedTheme } = useTheme()
  const [themeReady, setThemeReady] = useState(false)

  useEffect(() => {
    let cancelled = false
    const applyTheme = async () => {
      if (!themeManagerPromise) {
        themeManagerPromise = import('@visactor/vchart').then(
          (mod) => mod.ThemeManager
        )
      }
      const ThemeManager = await themeManagerPromise
      if (cancelled) return
      ThemeManager.setCurrentTheme(resolvedTheme === 'dark' ? 'dark' : 'light')
      setThemeReady(true)
    }
    void applyTheme()
    return () => {
      cancelled = true
    }
  }, [resolvedTheme])

  const hasActivity = useMemo(
    () =>
      props.data.some(
        (point) =>
          point.cash_revenue > 0 ||
          point.billed_local > 0 ||
          point.upstream_cost > 0 ||
          point.requests > 0
      ),
    [props.data]
  )

  const spec = useMemo(() => {
    const bucketUnit = props.bucketUnit ?? 'day'
    const [cashColor, costColor, profitColor, , billedColor] = CHART_COLORS
    const billed = props.basis === 'billed'
    const spendingLabel = props.pending
      ? t('Priced spending')
      : t('Site consumption')
    const firstBarLabel = billed ? spendingLabel : t('Cash receipts')
    const secondBarLabel = billed
      ? t('Estimated upstream cost')
      : t('Site consumption')
    const lineLabel = billed ? t('Gross profit') : t('Payment fees')
    const colors = billed
      ? [billedColor, costColor, profitColor]
      : [cashColor, billedColor, costColor]
    const barValues = []
    const lineValues = []
    for (const point of props.data) {
      const date = formatTrendAxisLabel(point.date, bucketUnit, props.rangeKey)
      const bucket = { date, fullDate: point.date }
      const missing =
        billed &&
        !!point.pending_requests &&
        point.pending_requests >= point.requests
      const spending = Math.max(
        0,
        point.billed_local - (point.pending_billed ?? 0)
      )
      const first = billed ? spending : point.cash_revenue
      const second = billed ? point.upstream_cost : point.billed_local
      const line = billed ? point.billed_gross_profit : point.payment_fee
      barValues.push(
        { ...bucket, series: firstBarLabel, value: missing ? null : first },
        { ...bucket, series: secondBarLabel, value: missing ? null : second }
      )
      lineValues.push({
        ...bucket,
        series: lineLabel,
        value: missing ? null : line,
      })
    }
    const tooltip = {
      title: {
        value: (datum?: Record<string, unknown>) =>
          String(datum?.fullDate ?? datum?.date ?? ''),
      },
      content: [
        {
          key: (datum?: Record<string, unknown>) => String(datum?.series ?? ''),
          value: (datum?: Record<string, unknown>) =>
            datum?.value == null
              ? t('Price pending')
              : formatMoney(Number(datum.value), props.symbol, locale),
        },
      ],
    }

    return {
      type: 'common',
      background: 'transparent',
      padding: { top: 16, right: 16, bottom: 8, left: 8 },
      data: [
        { id: 'bars', values: barValues },
        { id: 'line', values: lineValues },
      ],
      series: [
        {
          type: 'bar',
          dataIndex: 0,
          xField: ['date', 'series'],
          yField: 'value',
          seriesField: 'series',
          barMaxWidth: 16,
          bar: {
            style: {
              cornerRadius: [4, 4, 0, 0],
            },
          },
        },
        {
          type: 'line',
          dataIndex: 1,
          xField: 'date',
          yField: 'value',
          seriesField: 'series',
          line: {
            style: {
              lineWidth: 2.2,
            },
          },
          point: {
            style: {
              size: 4,
            },
          },
        },
      ],
      color: colors,
      axes: [
        {
          orient: 'bottom',
          type: 'band',
          label: {
            autoHide: true,
          },
        },
        {
          orient: 'left',
          type: 'linear',
          label: {
            formatMethod: (val: string | number) =>
              `${Number(val) < 0 ? '-' : ''}${props.symbol}${formatNumber(Math.abs(Number(val)), locale)}`,
          },
        },
      ],
      legends: {
        visible: true,
        orient: 'top',
        position: 'start',
      },
      tooltip: { mark: tooltip, dimension: tooltip },
    }
  }, [
    locale,
    props.basis,
    props.bucketUnit,
    props.data,
    props.pending,
    props.rangeKey,
    props.symbol,
    t,
  ])

  if (!hasActivity) {
    return (
      <EmptyState
        className='min-h-36'
        title={t('No revenue or consumption data in this period')}
      />
    )
  }

  if (!themeReady) {
    return <div className='bg-muted/40 h-56 w-full animate-pulse rounded-md' />
  }

  return (
    <div className='h-56 w-full'>
      <VChart
        key={`${resolvedTheme}-${props.basis}-${props.bucketUnit ?? 'day'}`}
        spec={spec as never}
        style={{ height: '100%', width: '100%' }}
      />
    </div>
  )
}
