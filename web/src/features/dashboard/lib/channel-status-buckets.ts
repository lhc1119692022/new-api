import type {
  GroupChannelStatusPoint,
  GroupChannelStatusResponse,
} from '@/features/dashboard/types'
import {
  getSuccessRateLevel,
  shouldAllowCriticalSuccessRate,
} from '@/features/performance-metrics/lib/format'

export type TimelineSource = 'group' | 'model'

export type ChannelStatusWindow = Pick<
  GroupChannelStatusResponse,
  | 'window_start'
  | 'window_end'
  | 'window_hours'
  | 'bucket_seconds'
  | 'model_bucket_seconds'
>

// The track paints 3px strokes with about 2px of space between them.
export function historyCapacity(width: number) {
  return Math.max(1, Math.round(width / (3 + 2)))
}

// Only aggregate whole source buckets. Model-filtered series may already
// have been grouped by the server, unlike the raw group history.
export function buildTimelineBars(
  series: GroupChannelStatusPoint[],
  range: ChannelStatusWindow,
  layout?: { capacity: number; source: TimelineSource }
) {
  const source = range.bucket_seconds || 3600
  // The current hour is partial. Include its current bucket, not future slots.
  const span = Math.min(
    range.window_hours * 3600,
    Math.max(1, range.window_end - range.window_start + 1)
  )
  const grain =
    layout?.source === 'group' ? source : range.model_bucket_seconds || source
  const step = grain * Math.ceil(span / grain / (layout?.capacity ?? 24))
  const slots = Array.from({ length: Math.ceil(span / step) }, (_, index) => ({
    ts: range.window_start + index * step,
    requests: 0,
    successes: 0,
    totalLatency: 0,
  }))
  let requests = 0
  let successes = 0
  for (const point of series) {
    const index = Math.floor((point.ts - range.window_start) / step)
    const slot = slots[index]
    if (!slot || point.ts > range.window_end || point.request_count <= 0) {
      continue
    }
    slot.requests += point.request_count
    slot.successes += point.success_count
    slot.totalLatency += point.avg_latency_ms * point.request_count
    requests += point.request_count
    successes += point.success_count
  }
  const allowCritical = shouldAllowCriticalSuccessRate(
    requests ? (successes / requests) * 100 : undefined
  )
  return slots.map((slot) => {
    const rate = slot.requests ? (slot.successes / slot.requests) * 100 : null
    return {
      ...slot,
      latency: slot.requests ? slot.totalLatency / slot.requests : 0,
      rate,
      level:
        rate === null
          ? 'unknown'
          : getSuccessRateLevel(rate, { allowCritical }),
    }
  })
}
