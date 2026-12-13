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
import type { LucideIcon } from 'lucide-react'
import {
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'

import { IconBadge, type IconBadgeTone } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

type StatCardTone = 'accent-1' | 'accent-2' | 'accent-3'
type StatCardSparklineVariant = 'bars' | 'line'
type StatCardDetailTone =
  | 'default'
  | 'muted'
  | 'success'
  | 'warning'
  | 'destructive'

export interface StatCardDetail {
  label: string
  value: string
  tone?: StatCardDetailTone
}

export interface SparklineTooltipRow {
  label: string
  value: string
  color?: string
}

export interface SparklinePointDetail {
  label: string
  headline: string
  rows: SparklineTooltipRow[]
}

interface StatCardProps {
  surface?: 'paper' | 'default'
  title: string
  value: string | number
  valueAddon?: ReactNode
  valueClassName?: string
  description: string
  icon: LucideIcon
  sparkline?: number[]
  sparklineVariant?: StatCardSparklineVariant
  details?: StatCardDetail[]
  tone?: StatCardTone
  loading?: boolean
  error?: boolean
  action?: ReactNode
  iconTone?: IconBadgeTone
  compactMobile?: boolean
}

const TONE_CLASSES: Record<StatCardTone, string> = {
  'accent-1':
    'from-overview-accent-1/80 via-overview-accent-1/45 to-overview-accent-1/5 dark:from-overview-accent-1/70 dark:via-overview-accent-1/30',
  'accent-2':
    'from-overview-accent-2/80 via-overview-accent-2/45 to-overview-accent-2/5 dark:from-overview-accent-2/70 dark:via-overview-accent-2/30',
  'accent-3':
    'from-overview-accent-3/80 via-overview-accent-3/45 to-overview-accent-3/5 dark:from-overview-accent-3/70 dark:via-overview-accent-3/30',
}

const LINE_TONE_CLASSES: Record<StatCardTone, string> = {
  'accent-1': 'text-overview-accent-1',
  'accent-2': 'text-overview-accent-2',
  'accent-3': 'text-overview-accent-3',
}

const ICON_TONE_BY_STAT_TONE: Record<StatCardTone, IconBadgeTone> = {
  'accent-1': 'chart-1',
  'accent-2': 'chart-2',
  'accent-3': 'chart-3',
}

const DETAIL_TONE_CLASSES: Record<StatCardDetailTone, string> = {
  default: 'text-foreground',
  muted: 'text-muted-foreground',
  success: 'text-success',
  warning: 'text-warning',
  destructive: 'text-destructive',
}

interface SparklineBucket {
  position: number
  height: number
}

function normalizeSparkline(values?: number[]): SparklineBucket[] {
  if (!values?.length) return []

  const sanitized = values.map((value) => Math.max(0, Number(value) || 0))
  const max = Math.max(...sanitized)
  if (max <= 0) {
    return sanitized.map((_, position) => ({ position, height: 0 }))
  }

  return sanitized.map((value, position) => ({
    position,
    height: Math.max(8, (value / max) * 100),
  }))
}

interface SparklinePoint {
  x: number
  y: number
}

function formatCoord(value: number): string {
  return Number(value.toFixed(2)).toString()
}

function buildMonotonePath(
  points: SparklinePoint[],
  minY: number,
  maxY: number
): string {
  const count = points.length
  if (count === 0) return ''
  if (count === 1) {
    return `M ${formatCoord(points[0].x)} ${formatCoord(points[0].y)}`
  }
  if (count === 2) {
    return `M ${formatCoord(points[0].x)} ${formatCoord(points[0].y)} L ${formatCoord(points[1].x)} ${formatCoord(points[1].y)}`
  }

  const deltas: number[] = []
  const widths: number[] = []
  for (let index = 0; index < count - 1; index++) {
    const dx = points[index + 1].x - points[index].x
    widths.push(dx)
    deltas.push(dx > 0 ? (points[index + 1].y - points[index].y) / dx : 0)
  }

  const tangents = Array.from({ length: count }, () => 0)
  tangents[0] = deltas[0]
  tangents[count - 1] = deltas[count - 2]
  for (let index = 1; index < count - 1; index++) {
    const prev = deltas[index - 1]
    const next = deltas[index]
    if (prev * next <= 0) {
      tangents[index] = 0
    } else {
      tangents[index] = (prev + next) / 2
    }
  }

  for (let index = 0; index < count - 1; index++) {
    const delta = deltas[index]
    if (delta === 0) {
      tangents[index] = 0
      tangents[index + 1] = 0
      continue
    }
    const alpha = tangents[index] / delta
    const beta = tangents[index + 1] / delta
    const sumSq = alpha * alpha + beta * beta
    if (sumSq > 9) {
      const scale = 3 / Math.sqrt(sumSq)
      tangents[index] = scale * alpha * delta
      tangents[index + 1] = scale * beta * delta
    }
  }

  const clampY = (y: number) => Math.max(minY, Math.min(maxY, y))
  const segments = [`M ${formatCoord(points[0].x)} ${formatCoord(points[0].y)}`]
  for (let index = 0; index < count - 1; index++) {
    const start = points[index]
    const end = points[index + 1]
    const step = widths[index] / 3
    const cp1x = start.x + step
    const cp1y = clampY(start.y + tangents[index] * step)
    const cp2x = end.x - step
    const cp2y = clampY(end.y - tangents[index + 1] * step)
    segments.push(
      `C ${formatCoord(cp1x)} ${formatCoord(cp1y)}, ${formatCoord(cp2x)} ${formatCoord(cp2y)}, ${formatCoord(end.x)} ${formatCoord(end.y)}`
    )
  }
  return segments.join(' ')
}

function buildLineSparkline(values?: number[]) {
  if (!values?.length) return null

  const sanitized = values.map((value) => Math.max(0, Number(value) || 0))
  const width = 160
  const height = 36
  const paddingY = 6
  const minY = paddingY
  const maxY = height - paddingY
  const max = Math.max(...sanitized)
  const min = Math.min(...sanitized)
  const range = max - min

  const points: SparklinePoint[] =
    sanitized.length === 1
      ? (() => {
          const y = max > 0 ? height / 2 : maxY
          return [
            { x: 0, y },
            { x: width, y },
          ]
        })()
      : sanitized.map((value, index) => {
          const x = (index / (sanitized.length - 1)) * width
          let normalized = 0
          if (range > 0) {
            normalized = (value - min) / range
          } else if (max > 0) {
            normalized = 0.5
          }
          const y = maxY - normalized * (maxY - minY)
          return { x, y }
        })

  const lastPoint = points.at(-1)
  if (!lastPoint) return null
  const linePath = buildMonotonePath(points, minY, maxY)
  const coords =
    sanitized.length === 1
      ? [{ xPercent: 100, yPercent: (lastPoint.y / height) * 100 }]
      : points.map((point) => ({
          xPercent: (point.x / width) * 100,
          yPercent: (point.y / height) * 100,
        }))

  return {
    linePath,
    coords,
    endYPercent: (lastPoint.y / height) * 100,
  }
}

export function LineSparkline(props: {
  values?: number[]
  tone: StatCardTone
  className?: string
  points?: SparklinePointDetail[]
  ariaLabel?: string
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const sparkline = buildLineSparkline(props.values)

  if (!sparkline) {
    return <div className={cn('h-8', props.className)} aria-hidden='true' />
  }

  const interactive =
    Boolean(props.points?.length) &&
    props.points?.length === sparkline.coords.length
  const clampedIndex =
    interactive &&
    activeIndex !== null &&
    activeIndex >= 0 &&
    activeIndex < sparkline.coords.length
      ? activeIndex
      : null
  const activeCoord =
    clampedIndex !== null ? sparkline.coords[clampedIndex] : null
  const activeDetail =
    clampedIndex !== null && props.points ? props.points[clampedIndex] : null

  const selectFromPointer = (event: PointerEvent<HTMLDivElement>) => {
    if (!interactive) return
    const rect = event.currentTarget.getBoundingClientRect()
    const trackWidth = Math.max(1, rect.width - 4)
    const ratio = Math.max(
      0,
      Math.min(1, (event.clientX - rect.left) / trackWidth)
    )
    const count = sparkline.coords.length
    const nextIndex = count <= 1 ? 0 : Math.round(ratio * (count - 1))
    setActiveIndex(nextIndex)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!interactive) return
    const last = sparkline.coords.length - 1
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      setActiveIndex((current) =>
        current === null ? 0 : Math.min(last, current + 1)
      )
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      setActiveIndex((current) =>
        current === null ? last : Math.max(0, current - 1)
      )
    } else if (event.key === 'Home') {
      event.preventDefault()
      setActiveIndex(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      setActiveIndex(last)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setActiveIndex(null)
    }
  }

  let tooltipAlignStyle:
    | { left?: string; right?: string; transform?: string }
    | undefined
  if (activeCoord) {
    if (activeCoord.xPercent <= 24) {
      tooltipAlignStyle = { left: '0%' }
    } else if (activeCoord.xPercent >= 76) {
      tooltipAlignStyle = { right: '0%' }
    } else {
      tooltipAlignStyle = {
        left: `${activeCoord.xPercent}%`,
        transform: 'translateX(-50%)',
      }
    }
  }

  return (
    <div
      className={cn(
        'relative h-8 overflow-visible select-none',
        interactive &&
          'cursor-crosshair rounded-md outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink-strong)] focus-visible:ring-offset-2',
        LINE_TONE_CLASSES[props.tone],
        props.className
      )}
      role={interactive ? 'group' : undefined}
      aria-label={interactive ? props.ariaLabel : undefined}
      aria-hidden={interactive ? undefined : true}
      tabIndex={interactive ? 0 : undefined}
      onPointerMove={interactive ? selectFromPointer : undefined}
      onPointerDown={interactive ? selectFromPointer : undefined}
      onPointerLeave={interactive ? () => setActiveIndex(null) : undefined}
      onBlur={interactive ? () => setActiveIndex(null) : undefined}
      onKeyDown={interactive ? handleKeyDown : undefined}
    >
      {interactive && (
        <span className='absolute inset-x-0 -inset-y-2' aria-hidden='true' />
      )}
      <div className='relative h-full w-[calc(100%-4px)]'>
        <svg
          viewBox='0 0 160 36'
          preserveAspectRatio='none'
          className='pointer-events-none block size-full overflow-visible'
        >
          <path
            d={sparkline.linePath}
            fill='none'
            stroke='currentColor'
            strokeLinecap='round'
            strokeLinejoin='round'
            strokeWidth='2'
            vectorEffect='non-scaling-stroke'
          />
        </svg>
        {activeCoord && activeDetail && (
          <>
            <span
              aria-hidden='true'
              data-sparkline-guide='true'
              className='dash-spark-guide pointer-events-none absolute -top-2.5 w-px'
              style={{
                left: `${activeCoord.xPercent}%`,
                height: `calc(${activeCoord.yPercent}% + 10px)`,
              }}
            />
            <span
              aria-hidden='true'
              data-sparkline-active-dot='true'
              className='pointer-events-none absolute z-10 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-current ring-2 ring-[var(--spark-dot-bg,var(--card))]'
              style={{
                left: `${activeCoord.xPercent}%`,
                top: `${activeCoord.yPercent}%`,
              }}
            />
            <div
              role='tooltip'
              data-sparkline-tooltip='true'
              className='dash-spark-tooltip pointer-events-none absolute bottom-[calc(100%+10px)] z-30'
              style={tooltipAlignStyle}
            >
              <div className='dash-spark-tooltip-date'>
                {activeDetail.label}
              </div>
              <div className='dash-spark-tooltip-head tabular-nums'>
                {activeDetail.headline}
              </div>
              {activeDetail.rows.length > 0 && (
                <div className='dash-spark-tooltip-rows'>
                  {activeDetail.rows.map((row) => (
                    <div
                      key={row.label}
                      className='dash-spark-tooltip-row tabular-nums'
                    >
                      <span className='dash-spark-tooltip-row-label'>
                        <span
                          className='dash-spark-tooltip-swatch'
                          aria-hidden='true'
                          style={{
                            backgroundColor: row.color ?? 'currentColor',
                          }}
                        />
                        <span>{row.label}</span>
                      </span>
                      <span className='dash-spark-tooltip-row-val'>
                        {row.value}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
        <span
          data-sparkline-dot='true'
          className={cn(
            'pointer-events-none absolute right-0 size-2 translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-current bg-[var(--spark-dot-bg,var(--card))]',
            activeCoord &&
              clampedIndex === sparkline.coords.length - 1 &&
              'opacity-0'
          )}
          style={{ top: `${sparkline.endYPercent}%` }}
        />
      </div>
    </div>
  )
}

function BarSparkline(props: { values?: number[]; tone: StatCardTone }) {
  const sparkline = normalizeSparkline(props.values)

  return (
    <div className='flex h-8 items-end gap-1' aria-hidden='true'>
      {sparkline.map((bucket) => (
        <span
          key={bucket.position}
          className={cn(
            'flex-1 rounded-t-sm bg-linear-to-t',
            bucket.height <= 0 && 'opacity-20',
            TONE_CLASSES[props.tone]
          )}
          style={{ height: `${bucket.height}%` }}
        />
      ))}
    </div>
  )
}

function StatCardDetails(props: {
  details: StatCardDetail[]
  surface?: StatCardProps['surface']
}) {
  const paper = props.surface === 'paper'
  return (
    <div
      className={cn(
        'grid grid-cols-1',
        paper
          ? 'border-border border-t pt-2'
          : 'gap-1.5 @min-[20rem]/stat:grid-cols-2'
      )}
    >
      {props.details.map((detail) => (
        <div
          key={detail.label}
          className={cn(
            'flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5',
            paper ? 'py-1' : 'mr-card-inset px-2.5 py-1.5'
          )}
        >
          <div className='text-muted-foreground text-[11px] leading-snug font-medium wrap-anywhere'>
            {detail.label}
          </div>
          <div
            className={cn(
              'ms-auto truncate text-xs font-semibold tabular-nums',
              DETAIL_TONE_CLASSES[detail.tone ?? 'default']
            )}
            title={detail.value}
          >
            {detail.value}
          </div>
        </div>
      ))}
    </div>
  )
}

export function StatCard(props: StatCardProps) {
  const Icon = props.icon
  const tone = props.tone ?? 'accent-3'
  const iconTone = props.iconTone ?? ICON_TONE_BY_STAT_TONE[tone]
  const sparklineVariant = props.sparklineVariant ?? 'bars'
  let valueContent: ReactNode
  if (props.loading) {
    valueContent = (
      <div
        className={cn(
          'flex flex-col',
          props.compactMobile ? 'gap-1' : 'gap-1.5'
        )}
      >
        <Skeleton className='h-5 w-16 sm:h-7 sm:w-24' />
        <Skeleton
          className={cn(
            'h-3 w-24 sm:h-3.5 sm:w-32',
            props.compactMobile && 'hidden sm:block'
          )}
        />
      </div>
    )
  } else if (props.error) {
    valueContent = (
      <div className='flex flex-col gap-1'>
        <div className='text-muted-foreground mt-0.5 font-mono text-base font-bold tracking-tight break-all tabular-nums sm:text-2xl'>
          --
        </div>
        <p
          className={cn(
            'text-muted-foreground text-[11px] wrap-anywhere sm:text-xs',
            props.compactMobile && 'hidden sm:block'
          )}
        >
          {props.description}
        </p>
      </div>
    )
  } else {
    valueContent = (
      <div className='flex flex-col gap-1'>
        <div className='flex flex-wrap items-baseline gap-2'>
          <div
            className={cn(
              'text-foreground font-mono text-base font-semibold tracking-tight break-all tabular-nums sm:text-2xl',
              props.valueClassName
            )}
          >
            {props.value}
          </div>
          {props.valueAddon}
        </div>
        <p
          className={cn(
            'text-muted-foreground text-[11px] leading-relaxed wrap-anywhere sm:text-xs',
            props.compactMobile && 'hidden sm:block'
          )}
        >
          {props.description}
        </p>
      </div>
    )
  }

  let visualization: ReactNode
  if (props.details?.length) {
    visualization = (
      <StatCardDetails details={props.details} surface={props.surface} />
    )
  } else if (sparklineVariant === 'line') {
    visualization = <LineSparkline values={props.sparkline} tone={tone} />
  } else {
    visualization = <BarSparkline values={props.sparkline} tone={tone} />
  }

  return (
    <div
      className={cn(
        'group flex min-w-0 flex-col justify-between p-3 sm:min-h-32 sm:gap-3 sm:p-4',
        props.surface === 'paper'
          ? 'mr-card-paper [--spark-dot-bg:var(--card-paper)]'
          : 'mr-card [--spark-dot-bg:var(--card-surface)]',
        props.compactMobile ? 'gap-1' : 'gap-1.5'
      )}
    >
      <div className='flex items-start justify-between gap-1'>
        <div className='text-muted-foreground flex min-w-0 items-center gap-1 text-[11px] font-medium sm:gap-2 sm:text-xs'>
          <IconBadge
            tone={iconTone}
            size='stat'
            className={cn(
              props.compactMobile &&
                'size-4 rounded-sm [&>svg]:size-2.5 sm:size-7 sm:rounded-md sm:[&>svg]:size-3.5'
            )}
          >
            <Icon />
          </IconBadge>
          <span className='line-clamp-1 leading-snug sm:line-clamp-2'>
            {props.title}
          </span>
        </div>
        {props.action && <div className='shrink-0'>{props.action}</div>}
      </div>

      {valueContent}

      <div
        className={cn(
          'hidden sm:block',
          props.details?.length && '@container/stat mt-auto'
        )}
      >
        {visualization}
      </div>
    </div>
  )
}
