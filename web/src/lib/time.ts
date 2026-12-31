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
/**
 * Time utility functions for consistent time handling across the application
 */
import dayjs from '@/lib/dayjs'

export const BUSINESS_TIME_ZONE = 'Asia/Shanghai'

// Day.js .tz() can normalize a Beijing wall time through the host's DST
// gap. Use only the zone's offset and do calendar math in UTC fields. The
// shifted clock is for display and calendar math, never an API timestamp.
function businessClock(instant: Date | number) {
  const utc = dayjs.utc(instant)
  return utc.add(utc.tz(BUSINESS_TIME_ZONE).utcOffset(), 'minute')
}

function fromBusinessClock(clock: dayjs.Dayjs): Date {
  const wallTime = clock.format('YYYY-MM-DDTHH:mm:ss.SSS')
  const offset = dayjs.tz(wallTime, BUSINESS_TIME_ZONE).utcOffset()
  return clock.subtract(offset, 'minute').toDate()
}

/** Format an instant (Date or Unix milliseconds) on the Beijing clock. */
export function formatBusinessTime(
  instant: Date | number,
  pattern: string
): string {
  return businessClock(instant).format(pattern)
}

/** Interpret datetime-local fields in Beijing, rejecting calendar overflow. */
export function parseBusinessDateTime(value: string): Date | undefined {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/.test(value)) {
    return undefined
  }
  const clock = dayjs.utc(`${value}Z`)
  // Compare only the precision supplied by the datetime-local input.
  if (!clock.isValid() || !clock.toISOString().startsWith(value)) {
    return undefined
  }
  return fromBusinessClock(clock)
}

/** Complete calendar period containing the supplied instant in Beijing. */
export function getBusinessPeriodRange(
  period: 'week' | 'month',
  fromDate: Date = new Date()
): { start: Date; end: Date } {
  const clock = businessClock(fromDate)
  return {
    start: fromBusinessClock(clock.startOf(period)),
    end: fromBusinessClock(clock.endOf(period)),
  }
}

/**
 * Time granularity type
 */
export type TimeGranularity = 'hour' | 'day' | 'week'

/**
 * Convert Date object to Unix timestamp (seconds)
 */
export function dateToUnixTimestamp(date: Date): number {
  return Math.floor(date.getTime() / 1000)
}

/**
 * Get start of day for a Unix timestamp (seconds)
 * Sets time to 00:00:00
 */
export function toStartOfDay(tsSec: number): number {
  return dateToUnixTimestamp(getStartOfDay(new Date(tsSec * 1000)))
}

/**
 * Get start of day for a Date object
 * Returns new Date with time set to 00:00:00
 */
export function getStartOfDay(date: Date = new Date()): Date {
  return fromBusinessClock(businessClock(date).startOf('day'))
}

/**
 * Get end of day for a Date object
 * Returns new Date with time set to 23:59:59.999
 */
export function getEndOfDay(date: Date = new Date()): Date {
  return fromBusinessClock(businessClock(date).endOf('day'))
}

/**
 * Calculate date range with start and end of day normalization
 * @param days Number of days to go back
 * @param fromDate Starting point (defaults to now)
 * @returns Object with normalized start (00:00:00) and end (23:59:59) dates
 */
export function getNormalizedDateRange(
  days: number,
  fromDate: Date = new Date()
): { start: Date; end: Date } {
  const end = businessClock(fromDate)
  return {
    start: fromBusinessClock(end.subtract(days, 'day').startOf('day')),
    end: fromBusinessClock(end.endOf('day')),
  }
}

/**
 * Calculate a rolling date range ending at the current moment.
 * Example: 1 day means the last 24 hours, not yesterday 00:00 to today 23:59.
 */
export function getRollingDateRange(
  days: number,
  fromDate: Date = new Date()
): { start: Date; end: Date } {
  const end = dayjs.utc(fromDate)
  return { start: end.subtract(days, 'day').toDate(), end: end.toDate() }
}

/**
 * Compute time range as Unix timestamps (seconds)
 * @param days Default number of days if no dates provided
 * @param startDate Optional start date
 * @param endDate Optional end date
 * @param useStartOfDay Whether to normalize to start/end of day
 * @returns Object with start_timestamp and end_timestamp in seconds
 */
export function computeTimeRange(
  days: number,
  startDate?: Date,
  endDate?: Date,
  useStartOfDay = false
): { start_timestamp: number; end_timestamp: number } {
  if (useStartOfDay) {
    const end = endDate ?? new Date()
    const start = startDate
      ? getStartOfDay(startDate)
      : getNormalizedDateRange(days, end).start
    return {
      start_timestamp: dateToUnixTimestamp(start),
      end_timestamp: dateToUnixTimestamp(getEndOfDay(end)),
    }
  }

  // Normal mode without day normalization
  // Add 1 hour buffer to end time (matches legacy frontend behavior)
  // This ensures the current hour's data is fully included
  const end = endDate ? dateToUnixTimestamp(endDate) : dayjs().unix() + 3600
  const start = startDate
    ? dateToUnixTimestamp(startDate)
    : end - days * 24 * 3600

  return { start_timestamp: start, end_timestamp: end }
}

/**
 * Format Unix timestamp (seconds) to YYYY-MM-DD
 */
export function formatDate(tsSec: number): string {
  return formatBusinessTime(tsSec * 1000, 'YYYY-MM-DD')
}

/**
 * Format Date object to YYYY-MM-DD HH:mm:ss
 */
export function formatDateTimeObject(date: Date): string {
  return formatBusinessTime(date, 'YYYY-MM-DD HH:mm:ss')
}

/**
 * Format timestamp for chart display based on time granularity
 * @param timestamp Unix timestamp in seconds
 * @param granularity Time granularity: 'hour', 'day', or 'week'
 * @returns Formatted string suitable for chart axis
 */
export function formatChartTime(
  timestamp: number,
  granularity: TimeGranularity = 'day',
  clock: 'business' | 'local' = 'business'
): string {
  const d =
    clock === 'local' ? dayjs.unix(timestamp) : businessClock(timestamp * 1000)
  let result = d.format('MM-DD')

  if (granularity === 'hour') {
    result += ` ${d.format('HH')}:00`
  } else if (granularity === 'week') {
    const weekEnd = d.add(6, 'day')
    result += ` - ${weekEnd.format('MM-DD')}`
  }

  return result
}

/**
 * Add time duration to a date
 * @param months Number of months to add
 * @param days Number of days to add
 * @param hours Number of hours to add
 * @param baseDate Base date to add time to (defaults to now)
 * @returns New date with added time, or undefined if all parameters are 0
 */
export function addTimeToDate(
  months: number,
  days: number,
  hours: number,
  baseDate: Date = new Date()
): Date | undefined {
  if (months === 0 && days === 0 && hours === 0) {
    return undefined
  }

  const result = new Date(baseDate)
  result.setMonth(result.getMonth() + months)
  result.setDate(result.getDate() + days)
  result.setHours(result.getHours() + hours)

  return result
}
