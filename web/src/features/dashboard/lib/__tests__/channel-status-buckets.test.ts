import { describe, expect, it } from 'vitest'

import { buildTimelineBars, historyCapacity } from '../channel-status-buckets'

const start = 1_764_000_000
const point = {
  ts: start,
  request_count: 10,
  success_count: 10,
  success_rate: 100,
  avg_latency_ms: 400,
  avg_ttft_ms: 200,
  avg_tps: 40,
}

describe('channel status history', () => {
  it('fits a dense track without splitting hourly or pre-aggregated model samples', () => {
    const range = {
      window_hours: 24,
      window_start: start,
      window_end: start + 24 * 3600 - 1,
      bucket_seconds: 900,
      model_bucket_seconds: 3600,
    }
    const capacity = historyCapacity(249)
    expect(capacity).toBe(50)
    expect(historyCapacity(281)).toBe(56)
    const samples = [
      point,
      { ...point, ts: start + 900, request_count: 30, success_count: 0 },
      { ...point, ts: start + 23 * 3600 },
    ]
    const bars = buildTimelineBars(samples, range, {
      capacity,
      source: 'group',
    })
    expect(bars).toHaveLength(48)
    expect(bars[0]).toMatchObject({ requests: 40, rate: 25 })
    expect(bars[1].rate).toBeNull()
    expect(bars.at(-2)?.requests).toBe(10)
    expect(bars.reduce((sum, bar) => sum + bar.requests, 0)).toBe(50)
    expect(
      buildTimelineBars([point], range, { capacity, source: 'model' })
    ).toHaveLength(24)
    expect(
      buildTimelineBars(
        [point],
        { ...range, bucket_seconds: 3600 },
        { capacity, source: 'group' }
      )
    ).toHaveLength(24)
  })

  it('only includes minute buckets through the current partial hour', () => {
    const range = {
      window_hours: 1,
      window_start: start,
      window_end: start + 5 * 60,
      bucket_seconds: 60,
      model_bucket_seconds: 60,
    }
    const bars = buildTimelineBars(
      [point, { ...point, ts: range.window_end }],
      range
    )
    expect(bars).toHaveLength(6)
    expect(bars.at(-1)?.rate).toBe(100)
    expect(bars[2].rate).toBeNull()
    expect(buildTimelineBars([], { ...range, window_end: start })).toHaveLength(
      1
    )
  })

  it('weights all samples in aligned seven-hour slots and keeps gaps', () => {
    const bars = buildTimelineBars(
      [
        point,
        { ...point, ts: start + 3600, request_count: 90, success_count: 0 },
        { ...point, ts: start + 167 * 3600 },
      ],
      {
        window_hours: 168,
        window_start: start,
        window_end: start + 167 * 3600 + 300,
        bucket_seconds: 3600,
        model_bucket_seconds: 7 * 3600,
      }
    )
    expect(bars).toHaveLength(24)
    expect(bars[0]).toMatchObject({ requests: 100, rate: 10 })
    expect(bars[1].level).toBe('unknown')
    expect(bars.at(-1)?.rate).toBe(100)
  })
})
