import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  buildTimelineBars,
  type ChannelStatusWindow,
  historyCapacity,
} from '@/features/dashboard/lib/channel-status-buckets'
import type { GroupChannelStatusPoint } from '@/features/dashboard/types'
import { formatLatency } from '@/features/performance-metrics/lib/format'

export const TimelineTrack = memo(function TimelineTrack({
  series,
  range,
  groupName,
  locale,
  rightLabel,
  denseSource,
}: {
  series: GroupChannelStatusPoint[]
  range: ChannelStatusWindow
  groupName: string
  locale?: string
  rightLabel?: string
  denseSource?: 'group' | 'model'
}) {
  const { t } = useTranslation()
  const trackRef = useRef<HTMLSpanElement>(null)
  const [capacity, setCapacity] = useState(0)
  useLayoutEffect(() => {
    const track = trackRef.current
    if (!track || !denseSource) return
    const measure = (width: number) => {
      if (width > 0) setCapacity(historyCapacity(width))
    }
    measure(track.clientWidth)
    if (typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(([entry]) =>
      measure(entry.contentRect.width)
    )
    observer.observe(track)
    return () => observer.disconnect()
  }, [denseSource])

  const bars = useMemo(
    () =>
      buildTimelineBars(
        series,
        range,
        denseSource && capacity ? { capacity, source: denseSource } : undefined
      ),
    [series, range, denseSource, capacity]
  )
  const clock = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
    [locale]
  )
  const track = (
    <span
      ref={trackRef}
      className='gm-probe-track'
      data-dense={denseSource && capacity > 0 ? true : undefined}
      role='img'
      aria-label={t('Recent request buckets for {{group}}', {
        group: groupName,
      })}
    >
      {bars.map(({ ts, level, requests, successes, rate, latency }, index) => {
        const detail =
          rate === null
            ? t('No traffic in bucket')
            : `${rate.toFixed(1)}% (${successes}/${requests}) · ${formatLatency(latency)}`
        const title = `${clock.format(ts * 1000)} · ${detail}`
        if (!denseSource || !capacity) {
          return (
            <span
              key={ts}
              className='gm-probe-bar'
              data-level={level}
              title={title}
            />
          )
        }
        // A wide period may contain several strokes but has only one reading
        // and one hover target. Rounding boundaries keeps the total exact.
        const strokes =
          Math.round(((index + 1) * capacity) / bars.length) -
          Math.round((index * capacity) / bars.length)
        return (
          <span
            key={ts}
            className='gm-probe-period'
            title={title}
            style={{ gridColumn: `span ${strokes}` }}
          >
            {Array.from({ length: strokes }, (_, i) => (
              <span
                key={i}
                className='gm-probe-bar'
                data-level={level}
                aria-hidden='true'
              />
            ))}
          </span>
        )
      })}
    </span>
  )
  if (!rightLabel) return track
  return (
    <div className='gm-probe-block'>
      <div className='gm-probe-head'>
        <span>{t('Recent request buckets')}</span>
        <span className='tabular-nums'>{rightLabel}</span>
      </div>
      {track}
    </div>
  )
})
