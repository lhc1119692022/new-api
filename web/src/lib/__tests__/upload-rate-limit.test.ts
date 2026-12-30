import { describe, expect, it } from 'vitest'

import {
  getRetryAfterSeconds,
  getServerErrorStatus,
} from '../server-error-message'
import {
  analyzeUploadRateLimit,
  type UploadRequestRecord,
} from '../upload-rate-limit'

describe('upload admission diagnostics', () => {
  it('attributes overlapping confirmations to the client and distinguishes hard limits', () => {
    const trace: UploadRequestRecord[] = [
      {
        source: 'canvas',
        endpoint: 'complete',
        startedAt: 999,
        endedAt: 1200,
        status: 429,
      },
      {
        source: 'canvas',
        endpoint: 'complete',
        startedAt: 0,
        endedAt: 1000,
        status: 200,
      },
      {
        source: 'canvas',
        endpoint: 'complete',
        startedAt: 1000,
        endedAt: 1200,
        status: 429,
        error: { code: 'MEDIA_STORAGE_EXCEEDED' },
      },
      {
        source: 'studio',
        endpoint: 'complete',
        startedAt: 1000,
        endedAt: 1100,
        status: 429,
        error: { error: { type: 'media_daily_traffic_exceeded' } },
      },
      {
        source: 'studio',
        endpoint: 'presign',
        startedAt: 0,
        endedAt: 15,
        status: 200,
      },
    ]
    const result = analyzeUploadRateLimit(trace, 1000)
    expect(result).toMatchObject({
      peakRequests: 3,
      peakConcurrent: 3,
      http429: 3,
      reasons: { rate: 1, storage: 1, traffic: 1 },
    })
    expect(result.groups).toHaveLength(3)
    expect(result.groups[0]).toMatchObject({
      source: 'canvas',
      endpoint: 'complete',
      peakRequests: 2,
      peakConcurrent: 2,
      http429: 2,
    })
    expect(analyzeUploadRateLimit([], 1000).peakConcurrent).toBe(0)
    expect(() => analyzeUploadRateLimit(trace, 0)).toThrow(RangeError)
  })

  it('replays the observed 20 admissions and two refused confirmations without conflating concurrent requests and traffic', () => {
    const events = [
      ['account', 3, 63, 63, 116, 165, 167, 1096, 1096, 59],
      ['pricing', 3, 18, 19, 116, 117],
      ['key', 302, 367, 453, 622],
      ['presign', 1165, 1165],
      ['complete', 1174, 1174],
    ] as const
    const records = events.flatMap(([endpoint, ...times]) =>
      times.map((t) => ({
        source: 'same-origin',
        endpoint,
        startedAt: t * 1000,
        endedAt: t * 1000 + 1,
        status: endpoint === 'complete' ? 429 : 200,
      }))
    )
    const summary = analyzeUploadRateLimit(records, 1200000)
    expect(summary).toMatchObject({
      requests: 22,
      peakRequests: 22,
      http429: 2,
    })
    expect(summary.groups.find((g) => g.endpoint === 'complete')).toMatchObject(
      { requests: 2, http429: 2 }
    )
  })

  it('keeps status-only callers compatible and respects a server delay beyond the retry budget', () => {
    const response = new Response(null, {
      status: 429,
      headers: {
        'Retry-After': '12',
        'X-RateLimit-Scope': 'media-complete',
        'X-RateLimit-Limit': '16',
        'X-RateLimit-Window': '1',
      },
    })
    expect(getServerErrorStatus({ cause: response })).toBe(429)
    expect(getServerErrorStatus(response, 'media')).toMatchObject({
      status: 429,
      scope: 'media-complete',
      limit: 16,
      windowSeconds: 1,
      retryAfterSeconds: 12,
      kind: 'rate',
    })
    expect(getRetryAfterSeconds(response, 0)).toBe(12)
    expect(getRetryAfterSeconds(response, 2)).toBeUndefined()
    expect(
      getRetryAfterSeconds({ status: 429, headers: { 'Retry-After': '61' } }, 0)
    ).toBeUndefined()
    expect(getRetryAfterSeconds({ status: 429 }, 1)).toBe(2)
    expect(getRetryAfterSeconds({ status: 403 }, 0)).toBeUndefined()
  })
})
