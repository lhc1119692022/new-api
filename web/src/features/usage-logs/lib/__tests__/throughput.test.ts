import { describe, expect, test } from 'vitest'

import { getLogTokensPerSecond } from '../format'

function roundedTps(
  log: Parameters<typeof getLogTokensPerSecond>[0],
  other: Parameters<typeof getLogTokensPerSecond>[1]
): number | null {
  const value = getLogTokensPerSecond(log, other)
  return value == null ? null : Math.round(value)
}

describe('getLogTokensPerSecond', () => {
  test('falls back to total duration for buffered sub-200ms burst logs with post-stream DB delay', () => {
    expect(
      roundedTps(
        { is_stream: true, use_time: 14, completion_tokens: 227 },
        {
          request_path: '/v1/messages',
          frt: 14130,
          decode_ms: 1,
          duration_ms: 14350,
        }
      )
    ).toBe(16)
  })

  test('recovers hidden thinking duration on non-responses logs when duration_ms - frt exceeds trailing text decode_ms', () => {
    expect(
      roundedTps(
        { is_stream: true, use_time: 14, completion_tokens: 284 },
        {
          request_path: '/v1/messages',
          frt: 10400,
          decode_ms: 500,
          duration_ms: 13500,
        }
      )
    ).toBe(92)
  })

  test('recovers multi-second hidden thinking even when trailing text burst decode_ms was under 200ms', () => {
    expect(
      roundedTps(
        { is_stream: true, use_time: 14, completion_tokens: 347 },
        {
          request_path: '/v1/messages',
          frt: 10910,
          decode_ms: 7,
          duration_ms: 13920,
        }
      )
    ).toBe(115)
  })

  test('keeps decode_ms on /v1/responses pure text streams to exclude prefill after response.created', () => {
    expect(
      roundedTps(
        { is_stream: true, use_time: 13, completion_tokens: 500 },
        {
          request_path: '/v1/responses',
          frt: 300,
          decode_ms: 5000,
          duration_ms: 13300,
        }
      )
    ).toBe(100)
  })

  test('recovers implausible /v1/responses decode_ms via duration_ms - frt', () => {
    expect(
      roundedTps(
        { is_stream: true, use_time: 10, completion_tokens: 700 },
        {
          request_path: '/v1/responses',
          frt: 300,
          decode_ms: 250,
          duration_ms: 10300,
        }
      )
    ).toBe(70)
  })

  test('avoids integer use_time truncation spikes on legacy logs without duration_ms', () => {
    expect(
      roundedTps(
        { is_stream: true, use_time: 2, completion_tokens: 125 },
        { frt: 1590 }
      )
    ).toBe(63)

    expect(
      roundedTps(
        { is_stream: true, use_time: 20, completion_tokens: 2000 },
        { frt: 410 }
      )
    ).toBe(102)
  })

  test('preserves legitimate fast streaming throughput and non-stream throughput', () => {
    expect(
      roundedTps(
        { is_stream: true, use_time: 5, completion_tokens: 1000 },
        { frt: 800, decode_ms: 4000, duration_ms: 4800 }
      )
    ).toBe(250)

    expect(
      roundedTps(
        { is_stream: false, use_time: 5, completion_tokens: 500 },
        null
      )
    ).toBe(100)
  })
})
