import dayjs from 'dayjs'
import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import type { OverviewDailyReport } from './use-overview-report'

import '@/styles/overview-usage-charts.css'

export function UsageActivityPanel(props: { report: OverviewDailyReport }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const report = props.report
  const requests = report.buckets.reduce((sum, day) => sum + day.count, 0)
  const activeDays = report.buckets.filter((day) => day.count > 0).length

  return (
    <section
      className='dash-panel overview-usage-activity'
      aria-label={t('Usage heatmap')}
    >
      <div className='dash-panel-head'>
        <h2 className='dash-panel-title'>{t('Usage heatmap')}</h2>
        <span className='console-head-meta'>{t('Last 365 days')}</span>
        {report.query.isSuccess && (
          <>
            <div className='overview-activity-summary tabular-nums'>
              <span>
                {t('{{value}} requests', {
                  value: formatNumber(requests, locale),
                })}
              </span>
              <span>
                {t('{{value}} active days', {
                  value: formatNumber(activeDays, locale),
                })}
              </span>
            </div>
            <div className='overview-activity-scale' aria-hidden='true'>
              <span>{t('Less activity')}</span>
              {[0, 1, 2, 3, 4].map((level) => (
                <span
                  key={level}
                  className='overview-activity-swatch'
                  data-level={level}
                />
              ))}
              <span>{t('More activity')}</span>
            </div>
          </>
        )}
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
      {report.query.isSuccess && (
        <UsageCalendar start={report.start} buckets={report.buckets} />
      )}
    </section>
  )
}

const UsageCalendar = memo(function UsageCalendar(
  props: Pick<OverviewDailyReport, 'start' | 'buckets'>
) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [activeDay, setActiveDay] = useState(props.buckets.length - 1)
  const [visibleDay, setVisibleDay] = useState<number | null>(null)
  const cells = useRef<(HTMLSpanElement | null)[]>([])
  const scroll = useRef<HTMLDivElement>(null)
  const calendar = useMemo(() => {
    const dates = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' })
    const months = new Intl.DateTimeFormat(locale, { month: 'short' })
    const weekdays = new Intl.DateTimeFormat(locale, { weekday: 'short' })
    const first = dayjs.unix(props.start)
    const offset = first.day()
    const weeks = Math.ceil((offset + props.buckets.length) / 7)
    const maxRequests = Math.max(1, ...props.buckets.map((day) => day.count))
    const days = props.buckets.map((day, index) => ({
      index,
      week: Math.floor((offset + index) / 7),
      weekday: (offset + index) % 7,
      date: dates.format(day.startedAt * 1000),
      month: months.format(day.startedAt * 1000),
      monthStart: index === 0 || dayjs.unix(day.startedAt).date() === 1,
      level: Math.ceil((day.count / maxRequests) * 4),
      requests: t('{{value}} requests', {
        value: formatNumber(day.count, locale),
      }),
      tokens: `${formatNumber(day.token, locale)} ${t('Tokens')}`,
    }))
    const labels = days.filter((day) => day.monthStart)
    if (labels[1]?.week < 3) labels.shift()
    const rows = Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      label: weekdays.format(first.day(weekday).valueOf()),
      days: days.filter((day) => day.weekday === weekday),
    }))
    return { weeks, labels, rows }
  }, [locale, props.buckets, props.start, t])

  useLayoutEffect(() => {
    const element = scroll.current
    if (!element) return
    let end = element.scrollWidth - element.clientWidth
    element.scrollLeft = end
    if (typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(() => {
      const followingLatest = element.scrollLeft >= end - 1
      end = element.scrollWidth - element.clientWidth
      if (followingLatest) element.scrollLeft = end
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [props.start])

  return (
    <div ref={scroll} className='overview-activity-scroll'>
      <div
        className='overview-activity-calendar'
        style={{
          gridTemplateColumns: `34px repeat(${calendar.weeks}, minmax(8px, 1fr))`,
        }}
        role='grid'
        aria-label={t('Daily request activity')}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            setVisibleDay(null)
            return
          }
          const last = props.buckets.length - 1
          const targets: Record<string, number> = {
            ArrowRight: activeDay + 7,
            ArrowLeft: activeDay - 7,
            ArrowDown: activeDay + 1,
            ArrowUp: activeDay - 1,
            Home: 0,
            End: last,
          }
          if (!(event.key in targets)) return
          event.preventDefault()
          cells.current[
            Math.max(0, Math.min(last, targets[event.key]))
          ]?.focus()
        }}
      >
        {calendar.labels.map((day) => (
          <span
            key={day.index}
            className='overview-activity-month'
            style={{
              gridColumn: `${Math.min(day.week, calendar.weeks - 3) + 2} / span 3`,
              gridRow: 1,
              textAlign: day.week > calendar.weeks - 3 ? 'end' : 'start',
            }}
            aria-hidden='true'
          >
            {day.month}
          </span>
        ))}
        {calendar.rows.map((row) => (
          <div key={row.weekday} role='row' className='overview-activity-row'>
            {row.weekday % 2 === 1 && (
              <span
                className='overview-activity-weekday'
                style={{ gridColumn: 1, gridRow: row.weekday + 2 }}
                aria-hidden='true'
              >
                {row.label}
              </span>
            )}
            {row.days.map((day) => (
              <span
                key={day.index}
                ref={(element) => {
                  cells.current[day.index] = element
                }}
                role='gridcell'
                className='overview-activity-day'
                data-day-index={day.index}
                data-level={day.level}
                style={{ gridColumn: day.week + 2, gridRow: row.weekday + 2 }}
                tabIndex={activeDay === day.index ? 0 : -1}
                aria-label={`${day.date} · ${day.requests} · ${day.tokens}`}
                onFocus={() => {
                  setActiveDay(day.index)
                  setVisibleDay(day.index)
                }}
                onBlur={() => setVisibleDay(null)}
                onPointerEnter={() => setVisibleDay(day.index)}
                onPointerLeave={() => setVisibleDay(null)}
              >
                {visibleDay === day.index && (
                  <Tooltip open disableHoverablePopup>
                    <TooltipTrigger
                      render={
                        <span
                          aria-hidden='true'
                          className='pointer-events-none absolute inset-0'
                        />
                      }
                    />
                    <TooltipContent
                      className='overview-activity-tooltip'
                      role='tooltip'
                    >
                      <strong>{day.date}</strong>
                      <span>{day.requests}</span>
                      <span>{day.tokens}</span>
                    </TooltipContent>
                  </Tooltip>
                )}
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
})
