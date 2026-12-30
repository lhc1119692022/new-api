import {
  getServerErrorStatus,
  type MediaHttpStatus,
} from './server-error-message'

/** Source is a caller label (site or anonymized client), never an API key or upload URL. */
export interface UploadRequestRecord {
  source: string
  endpoint: string
  startedAt: number
  endedAt: number
  status: number
  error?: unknown
}

interface UploadTraffic {
  requests: number
  peakRequests: number
  peakConcurrent: number
  http429: number
  reasons: Record<NonNullable<MediaHttpStatus['kind']>, number>
}

export interface UploadRateLimitAnalysis extends UploadTraffic {
  windowMs: number
  groups: (UploadTraffic & { source: string; endpoint: string })[]
}

// Both the rolling window and active intervals are half open. A completion at
// the exact start of the next request is not a second concurrent transfer.
function traffic(rows: UploadRequestRecord[], windowMs: number): UploadTraffic {
  const starts = rows.map((r) => r.startedAt).sort((a, b) => a - b)
  const ends = rows.map((r) => r.endedAt).sort((a, b) => a - b)
  const result: UploadTraffic = {
    requests: rows.length,
    peakRequests: 0,
    peakConcurrent: 0,
    http429: 0,
    reasons: { rate: 0, storage: 0, traffic: 0 },
  }
  let first = 0
  let completed = 0
  for (const [i, time] of starts.entries()) {
    while (first < i && time - starts[first] >= windowMs) first++
    while (completed < ends.length && ends[completed] <= time) completed++
    result.peakRequests = Math.max(result.peakRequests, i + 1 - first)
    result.peakConcurrent = Math.max(result.peakConcurrent, i + 1 - completed)
  }
  for (const row of rows) {
    if (row.status !== 429) continue
    const detail = getServerErrorStatus(
      { status: row.status, error: row.error },
      'media'
    )
    result.http429++
    result.reasons[detail.kind ?? 'rate']++
  }
  return result
}

/** Analyze a bounded trace, not cumulative tenant activity. Values are milliseconds. */
export function analyzeUploadRateLimit(
  records: UploadRequestRecord[],
  windowMs: number
): UploadRateLimitAnalysis {
  if (!Number.isFinite(windowMs) || windowMs <= 0) {
    throw new RangeError('Invalid observation window')
  }
  const groups = new Map<string, UploadRequestRecord[]>()
  for (const row of records) {
    if (
      !Number.isFinite(row.startedAt) ||
      !Number.isFinite(row.endedAt) ||
      row.endedAt < row.startedAt
    ) {
      throw new RangeError('Invalid request interval')
    }
    const key = JSON.stringify([row.source, row.endpoint])
    const bucket = groups.get(key) ?? []
    bucket.push(row)
    groups.set(key, bucket)
  }
  return {
    ...traffic(records, windowMs),
    windowMs,
    groups: Array.from(groups.values(), (rows) => ({
      source: rows[0].source,
      endpoint: rows[0].endpoint,
      ...traffic(rows, windowMs),
    })),
  }
}
