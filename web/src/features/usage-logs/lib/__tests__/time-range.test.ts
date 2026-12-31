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
import { afterEach, expect, it, vi } from 'vitest'

import { buildApiParams, buildBaseParams, getDefaultTimeRange } from '../utils'

afterEach(() => {
  vi.useRealTimers()
})

it.each([
  ['2026-03-07T18:30:15.456Z', '2026-03-07T16:00:00Z'],
  ['2026-03-08T15:59:59.999Z', '2026-03-07T16:00:00Z'],
  ['2026-03-08T16:00:00.000Z', '2026-03-08T16:00:00Z'],
])('starts the default range at Beijing midnight for %s', (iso, midnight) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(iso))
  const start = Date.parse(midnight)
  const end = Date.parse(iso) + 3_600_000
  expect(getDefaultTimeRange()).toEqual({
    start: new Date(start),
    end: new Date(end),
  })
  const config = { page: 1, pageSize: 20, searchParams: {} }
  expect(buildApiParams({ ...config, isAdmin: false })).toMatchObject({
    start_timestamp: start / 1000,
    end_timestamp: Math.floor(end / 1000),
  })
  expect(buildBaseParams({ ...config, useMilliseconds: true })).toMatchObject({
    start_timestamp: start,
    end_timestamp: end,
  })
})

it('keeps absolute filter timestamps in the units expected by each API', () => {
  const startTime = Date.parse('2026-03-07T18:30:15.123Z')
  const endTime = Date.parse('2026-03-08T15:59:59.999Z')
  const config = { page: 1, pageSize: 20, searchParams: { startTime, endTime } }
  const seconds = {
    start_timestamp: Math.floor(startTime / 1000),
    end_timestamp: Math.floor(endTime / 1000),
  }
  expect(buildApiParams({ ...config, isAdmin: false })).toMatchObject(seconds)
  expect(buildBaseParams(config)).toMatchObject(seconds)
  expect(buildBaseParams({ ...config, useMilliseconds: true })).toMatchObject({
    start_timestamp: startTime,
    end_timestamp: endTime,
  })
})
