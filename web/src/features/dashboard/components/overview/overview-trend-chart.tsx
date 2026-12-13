import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Curve, getNiceTickValues } from 'recharts'

import { Button } from '@/components/ui/button'
import type { TrendMetric } from '@/features/dashboard/lib/trend'
import { toIntlLocale } from '@/i18n/languages'
import { formatCompactNumber, formatNumber, formatQuota } from '@/lib/format'
import type { TimeGranularity } from '@/lib/time'
import { cn } from '@/lib/utils'

import '@/styles/overview-report.css'

import type {
  OverviewModelSummary,
  OverviewTrendBucket,
} from './use-overview-report'

export type OverviewMetric = TrendMetric

const metrics = [
  { id: 'quota', label: 'Spend' },
  { id: 'count', label: 'Requests' },
  { id: 'token', label: 'Tokens' },
] as const

export function UsageMetricSwitch(props: {
  metric: OverviewMetric
  onChange: (metric: OverviewMetric) => void
}) {
  const { t } = useTranslation()
  return (
    <div className='dash-metric-pills' role='group' aria-label={t('Usage')}>
      {metrics.map((item) => (
        <Button
          key={item.id}
          variant='ghost'
          className={cn(
            'dash-metric-pill',
            props.metric === item.id && 'is-active'
          )}
          aria-pressed={props.metric === item.id}
          onClick={() => props.onChange(item.id)}
        >
          {t(item.label)}
        </Button>
      ))}
    </div>
  )
}

const height = 220
const top = 12
const baseline = height - 28
const zeroUsage = { count: 0, token: 0, quota: 0 }
const metricColors = {
  quota: 'var(--overview-accent-1)',
  count: 'var(--overview-accent-2)',
  token: 'var(--overview-accent-3)',
}

export function OverviewTrendChart(props: {
  buckets: OverviewTrendBucket[]
  models: OverviewModelSummary[]
  granularity: TimeGranularity | 'month'
  label?: string
  metric: OverviewMetric
  availableStart?: number
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const tipId = useId()
  const chartRef = useRef<SVGSVGElement>(null)
  const [width, setWidth] = useState(640)
  useLayoutEffect(() => {
    const chart = chartRef.current
    if (!chart || typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) {
        setWidth(Math.round(entry.contentRect.width))
      }
    })
    observer.observe(chart)
    return () => observer.disconnect()
  }, [])
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const [hoveredModel, setHoveredModel] = useState<string | null>(null)
  const [pinnedModel, setPinnedModel] = useState<string | null>(null)
  const buckets = props.buckets
  const stampFormat: Record<
    typeof props.granularity,
    Intl.DateTimeFormatOptions
  > = {
    hour: { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' },
    day: { month: 'numeric', day: 'numeric' },
    week: { month: 'numeric', day: 'numeric' },
    month: { year: 'numeric', month: 'short' },
  }
  const dates = new Intl.DateTimeFormat(locale, stampFormat[props.granularity])
  const last = buckets.at(-1)
  const timeAcrossDays =
    props.granularity === 'hour' &&
    last &&
    new Date(buckets[0].startedAt * 1000).toDateString() !==
      new Date(last.startedAt * 1000).toDateString()
  const detailDates = timeAcrossDays
    ? new Intl.DateTimeFormat(locale, {
        ...stampFormat.day,
        ...stampFormat.hour,
      })
    : dates
  const visibleModels = useMemo(
    () => props.models.filter((model) => model[props.metric] > 0),
    [props.metric, props.models]
  )
  const focusedModel = visibleModels.find(
    (model) => model.name === (hoveredModel ?? pinnedModel)
  )
  const stroke = focusedModel?.color ?? metricColors[props.metric]
  const formatMetricValue = (value: number) =>
    props.metric === 'quota' ? formatQuota(value) : formatNumber(value, locale)

  const usage = buckets.map((bucket, index) => {
    const next = buckets[index + 1]
    if (next && next.startedAt <= (props.availableStart ?? 0)) return null
    return focusedModel
      ? (bucket.models.get(focusedModel.name) ?? zeroUsage)
      : bucket
  })
  const peak = Math.max(0, ...usage.map((day) => day?.[props.metric] ?? 0))
  const ticks = getNiceTickValues([0, peak], 5, false)
  const scale = ticks.at(-1) || 1
  const labels = ticks.map((value) =>
    props.metric === 'quota'
      ? formatQuota(value)
      : formatCompactNumber(value, locale)
  )
  const left = Math.max(40, ...labels.map((label) => label.length * 7 + 10))
  const right = width - (props.granularity === 'month' ? 32 : 20)
  const slot = Math.max(1, right - left) / Math.max(1, buckets.length - 1)
  const minSlots = Math.ceil(64 / slot)
  const tickCount = Math.max(
    2,
    Math.min(12, 1 + Math.floor((buckets.length - 1) / minSlots))
  )
  const tickIndices = new Set(
    Array.from({ length: tickCount }, (_, index) =>
      Math.round((index * (buckets.length - 1)) / (tickCount - 1))
    )
  )
  const ordinate = (value: number) =>
    baseline - (value / scale) * (baseline - top)
  const points = usage.map((day, index) => ({
    x: buckets.length === 1 ? (left + right) / 2 : left + slot * index,
    y: day ? ordinate(day[props.metric]) : null,
  }))
  const active = activeIndex === null ? undefined : buckets[activeIndex]
  const totals = activeIndex === null ? undefined : usage[activeIndex]

  const activeSegments = useMemo(() => {
    if (!active || !totals || focusedModel) return []
    const breakdown = props.models
      .flatMap((model) => {
        const value = active.models.get(model.name)?.[props.metric] ?? 0
        if (value <= 0) return []
        return [
          {
            key: `model-${model.name}`,
            name: model.name,
            color: model.color,
            value,
          },
        ]
      })
      .sort((left, right) => right.value - left.value)
    if (breakdown.length <= 5) return breakdown
    return [
      ...breakdown.slice(0, 4),
      {
        key: 'other',
        name: t('Other models'),
        color: 'var(--ink-muted)',
        value: breakdown.slice(4).reduce((sum, model) => sum + model.value, 0),
      },
    ]
  }, [active, focusedModel, props.metric, props.models, t, totals])

  const heading = active ? detailDates.format(active.startedAt * 1000) : ''
  const modelLabel = focusedModel && (focusedModel.name || t('Unknown'))
  const details = totals
    ? [
        [t('Spend'), formatQuota(totals.quota)],
        [t('Requests'), formatNumber(totals.count, locale)],
        [t('Tokens'), formatNumber(totals.token, locale)],
      ]
    : []
  const tipText = [
    heading,
    modelLabel,
    ...details.map(([label, value]) => `${label} ${value}`),
    ...activeSegments.map(
      (segment) =>
        `${segment.name || t('Unknown')} ${formatMetricValue(segment.value)}`
    ),
    totals === null && t('No data for this date'),
  ]
    .filter(Boolean)
    .join(' · ')

  const tooltipOnLeft =
    activeIndex !== null && activeIndex >= buckets.length / 2

  return (
    <div className='dash-chart-stage overview-report-chart'>
      {active && (
        <div
          className={cn(
            'dash-chart-tooltip overview-report-tooltip',
            tooltipOnLeft && 'is-left'
          )}
          aria-hidden='true'
        >
          <div className='dash-chart-tooltip-date truncate'>
            {heading}
            {modelLabel && ` · ${modelLabel}`}
          </div>
          <div className='overview-report-tooltip-totals'>
            {!totals && <span>{t('No data for this date')}</span>}
            {details.map(([label, value]) => (
              <div key={label}>
                <span>{label}</span>
                <span className='tabular-nums'>{value}</span>
              </div>
            ))}
          </div>
          {activeSegments.length > 0 && (
            <div className='overview-report-tooltip-models'>
              {activeSegments.map((segment) => {
                const label = segment.name || t('Unknown')
                return (
                  <div
                    key={segment.key}
                    className='overview-report-tooltip-model'
                  >
                    <span className='overview-report-tooltip-model-left'>
                      <span
                        className='overview-report-swatch'
                        style={{ backgroundColor: segment.color }}
                      />
                      <span className='overview-report-tooltip-model-name'>
                        {label}
                      </span>
                    </span>
                    <span className='overview-report-tooltip-model-val tabular-nums'>
                      {formatMetricValue(segment.value)}
                    </span>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
      <span id={tipId} className='sr-only'>
        {t('Use arrow keys to inspect the chart.')}
      </span>
      <svg
        ref={chartRef}
        className='dash-chart-svg'
        viewBox={`0 0 ${width} ${height}`}
        height={height}
        role='slider'
        tabIndex={0}
        aria-label={props.label ?? t('Usage trend')}
        aria-describedby={tipId}
        aria-valuemin={1}
        aria-valuemax={buckets.length}
        aria-valuenow={(activeIndex ?? 0) + 1}
        aria-valuetext={active ? tipText : undefined}
        onFocus={() => setActiveIndex((index) => index ?? 0)}
        onBlur={() => setActiveIndex(null)}
        onPointerLeave={() => setActiveIndex(null)}
        onKeyDown={(event) => {
          const index = activeIndex ?? 0
          const indices: Record<string, number> = {
            ArrowLeft: index - 1,
            ArrowDown: index - 1,
            ArrowRight: index + 1,
            ArrowUp: index + 1,
            Home: 0,
            End: buckets.length - 1,
          }
          if (event.key === 'Escape') setActiveIndex(null)
          if (!(event.key in indices)) return
          event.preventDefault()
          setActiveIndex(
            Math.max(0, Math.min(buckets.length - 1, indices[event.key]))
          )
        }}
      >
        {ticks.map((tick, index) => {
          const offset = ordinate(tick)
          return (
            <g key={tick}>
              <line
                className='dash-chart-gridline'
                x1={left}
                x2={right}
                y1={offset}
                y2={offset}
                strokeDasharray={index ? '3 4' : undefined}
              />
              {labels.indexOf(labels[index]) === index && (
                <text
                  className='dash-chart-axis-label'
                  textAnchor='end'
                  x={left - 8}
                  y={offset + 4}
                >
                  {labels[index]}
                </text>
              )}
            </g>
          )
        })}
        <Curve
          className='overview-usage-line'
          type='monotoneX'
          points={points}
          fill='none'
          stroke={stroke}
          strokeWidth={2}
          strokeLinecap='round'
          pointerEvents='none'
        />
        {buckets.map((bucket, index) => {
          const point = points[index]
          const selected = activeIndex === index
          const hitStart = Math.max(left, point.x - slot / 2)
          const hitEnd = Math.min(right, point.x + slot / 2)
          return (
            <g key={bucket.startedAt}>
              {selected && (
                <line
                  x1={point.x}
                  x2={point.x}
                  y1={top}
                  y2={baseline}
                  stroke='var(--ring-strong)'
                  strokeDasharray='3 3'
                />
              )}
              {point.y !== null &&
                (selected || (!usage[index - 1] && !usage[index + 1])) && (
                  <circle
                    cx={point.x}
                    cy={point.y}
                    r={4}
                    fill={stroke}
                    stroke='var(--card-paper)'
                    strokeWidth={1.5}
                  />
                )}
              <rect
                className='dash-chart-hit'
                x={hitStart}
                y={top}
                width={Math.max(0, hitEnd - hitStart)}
                height={baseline - top}
                onPointerEnter={() => setActiveIndex(index)}
                onPointerDown={() => setActiveIndex(index)}
              />
              {tickIndices.has(index) && (
                <text
                  className='dash-chart-axis-label'
                  x={point.x}
                  y={height - 8}
                  textAnchor='middle'
                >
                  {dates.format(bucket.startedAt * 1000)}
                </text>
              )}
            </g>
          )
        })}
      </svg>
      {visibleModels.length > 0 && (
        <div
          className='overview-report-legend'
          role='group'
          aria-label={t('Models')}
        >
          {visibleModels.map((model) => {
            const label = model.name || t('Unknown')
            const isPinned = pinnedModel === model.name
            const isDimmed = focusedModel && focusedModel.name !== model.name
            return (
              <Button
                key={model.name}
                type='button'
                variant='ghost'
                aria-pressed={isPinned}
                title={label}
                className={cn(
                  'overview-report-legend-item',
                  isPinned && 'is-active',
                  isDimmed && 'is-dimmed'
                )}
                onPointerEnter={() => setHoveredModel(model.name)}
                onPointerLeave={() => setHoveredModel(null)}
                onFocus={() => setHoveredModel(model.name)}
                onBlur={() => setHoveredModel(null)}
                onClick={() => {
                  setHoveredModel(null)
                  setPinnedModel((current) =>
                    current === model.name ? null : model.name
                  )
                }}
              >
                <span
                  className='overview-report-swatch'
                  aria-hidden='true'
                  style={{ backgroundColor: model.color }}
                />
                <span className='overview-report-legend-name'>{label}</span>
              </Button>
            )
          })}
        </div>
      )}
    </div>
  )
}
