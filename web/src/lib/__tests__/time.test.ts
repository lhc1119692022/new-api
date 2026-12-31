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
import { describe, expect, it } from 'vitest'

import {
  formatDateStr,
  formatDateTimeStr,
  formatTimestampForInput,
  formatTimestampToDate,
  formatTimeStr,
  parseTimestampFromInput,
} from '../format'
import {
  computeTimeRange,
  formatChartTime,
  formatDate,
  formatDateTimeObject,
  getEndOfDay,
  getNormalizedDateRange,
  getRollingDateRange,
  getStartOfDay,
  toStartOfDay,
} from '../time'

describe('Beijing request times', () => {
  it.each([
    ['2026-03-07T18:30:15Z', '2026-03-08 02:30:15'],
    ['2026-10-31T17:30:15Z', '2026-11-01 01:30:15'],
    ['2026-12-31T15:59:59Z', '2026-12-31 23:59:59'],
    ['2026-12-31T16:00:00Z', '2027-01-01 00:00:00'],
  ])('round-trips %s without host clock normalization', (iso, text) => {
    const date = new Date(iso)
    const timestamp = date.getTime() / 1000
    const [day, time] = text.split(' ')
    const input = text.replace(' ', 'T')
    expect(formatTimestampToDate(timestamp)).toBe(text)
    expect(formatTimestampToDate(date.getTime(), 'milliseconds')).toBe(text)
    expect(formatDateTimeStr(date)).toBe(text)
    expect(formatDateTimeObject(date)).toBe(text)
    expect(formatDateStr(date)).toBe(day)
    expect(formatDate(timestamp)).toBe(day)
    expect(formatTimeStr(date)).toBe(time)
    expect(formatTimestampForInput(timestamp)).toBe(input.slice(0, 16))
    expect(parseTimestampFromInput(input)).toBe(timestamp)
    expect(parseTimestampFromInput(input.slice(0, 16))).toBe(
      timestamp - date.getUTCSeconds()
    )
  })

  it('preserves empty inputs and rejects rolled over dates', () => {
    expect(formatTimestampForInput(-1)).toBe('')
    expect(parseTimestampFromInput('')).toBe(-1)
    expect(parseTimestampFromInput('2026-02-29T12:30')).toBeNaN()
    expect(parseTimestampFromInput('not a date')).toBeNaN()
    expect(formatTimestampToDate(0)).toBe('-')
    expect(formatTimestampToDate(-1)).toBe('-')
  })

  it.each(['2026-03-08', '2026-11-01'])(
    'normalizes %s in Beijing only',
    (day) => {
      const instant = new Date(`${day}T18:30:15.456+08:00`)
      const start = new Date(`${day}T00:00:00+08:00`)
      const end = new Date(`${day}T23:59:59.999+08:00`)
      const startSec = start.getTime() / 1000
      expect(getStartOfDay(instant)).toEqual(start)
      expect(toStartOfDay(instant.getTime() / 1000)).toBe(startSec)
      expect(getEndOfDay(instant)).toEqual(end)
      expect(getNormalizedDateRange(1, instant)).toEqual({
        start: new Date(start.getTime() - 86_400_000),
        end,
      })
      expect(computeTimeRange(1, undefined, instant, true)).toEqual({
        start_timestamp: startSec - 86_400,
        end_timestamp: startSec + 86_399,
      })
      expect(computeTimeRange(1, instant, end)).toEqual({
        start_timestamp: Math.floor(instant.getTime() / 1000),
        end_timestamp: startSec + 86_399,
      })
      expect(getRollingDateRange(1, instant)).toEqual({
        start: new Date(instant.getTime() - 86_400_000),
        end: instant,
      })
    }
  )

  it('formats the missing local hour on the request chart', () => {
    const timestamp = Date.parse('2026-03-07T18:30:00Z') / 1000
    expect(formatChartTime(timestamp, 'hour')).toBe('03-08 02:00')
    expect(formatChartTime(timestamp, 'week')).toBe('03-08 - 03-14')
  })
})
