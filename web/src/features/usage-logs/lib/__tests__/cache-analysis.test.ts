import { expect, it } from 'vitest'

import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import { usageLogSchema, type UsageLog } from '../../data/schema'
import { createCacheAnalysis } from '../cache-analysis'
import { formatCacheRate, getLogTokenSummary } from '../format'

function consume(
  other: Record<string, unknown> = {},
  overrides: Partial<UsageLog> = {}
): UsageLog {
  return usageLogSchema.parse({
    id: 1,
    type: 2,
    user_id: 101,
    created_at: 1760000000,
    username: 'private-user',
    token_name: 'private-key',
    content: 'private-content',
    model_name: 'model-a',
    channel: 42,
    prompt_tokens: 16000,
    completion_tokens: 10,
    other: JSON.stringify({
      request_path: '/v1/responses',
      cache_tokens: 0,
      ...other,
    }),
    ...overrides,
  })
}

it('includes 16k inputs and zero hits, compares unrounded hit rates strictly below 20% and weights by tokens', () => {
  const analysis = createCacheAnalysis()
  analysis.onLog(consume({}, { prompt_tokens: 15999 }))
  analysis.onLog(consume())
  analysis.onLog(consume({ cache_tokens: 3199 }))
  analysis.onLog(consume({ cache_tokens: 3200 }))
  analysis.onLog(consume({ cache_tokens: 32000, input_tokens_total: 48000 }))
  expect(analysis.result()).toEqual({
    scanned: 5,
    eligible: 4,
    legacyZeros: 1,
    rows: [
      {
        channel: 42,
        protocol: 'Responses',
        model: 'model-a',
        requests: 4,
        zero: 1,
        low: 2,
        input: 96000,
        positiveReadInput: 80000,
        cached: 38399,
      },
    ],
  })
})

it('does not turn a positive read into a zero or full hit, or infer a denominator from the read itself', () => {
  const log = consume()
  for (const [cached, expected] of [
    [0, '0%'],
    [1, '<1%'],
    [159, '<1%'],
    [160, '1%'],
    [15999, '>99%'],
    [16000, '100%'],
    [16001, '—'],
  ] as const) {
    const summary = getLogTokenSummary(log, { cache_tokens: cached })
    expect(formatCacheRate(summary.cacheRate, 'en', 'whole')).toBe(expected)
  }
  expect(
    getLogTokenSummary(consume({}, { prompt_tokens: 0 }), { cache_tokens: 1 })
      .cacheRate
  ).toBeNull()
  expect(
    getLogTokenSummary(log, { cache_tokens: 0, cache_read_reported: false })
      .cacheRate
  ).toBeNull()
})

it('keeps the measured read but hides a rate with an estimated input in the user projection', () => {
  const projected = { cache_tokens: 8000, cache_rate_available: false }
  const summary = getLogTokenSummary(consume(), projected)
  expect(summary.hasCacheReading).toBe(true)
  expect(summary.cacheReadTokens).toBe(8000)
  expect(summary.cacheRate).toBeNull()
  expect(getLogTokenSummary(consume(), { cache_tokens: 8000 }).cacheRate).toBe(
    50
  )
})

it.each([
  ['zhCN', '66.67%'],
  ['zhTW', '66.67%'],
  ['en', '66.67%'],
  ['ja', '66.67%'],
  ['fr', '66,67%'],
  ['ru', '66,67%'],
  ['vi', '66,67%'],
  ['bad_locale', `${formatNumber(66.67)}%`],
])(
  'formats the weighted cache rate in %s without rounding the raw fraction first',
  (language, expected) => {
    expect(formatCacheRate(200 / 3, toIntlLocale(language))).toBe(expected)
  }
)

it('excludes estimates even if a legacy upstream path is present, and retains measured zero reads only in the full denominator', () => {
  const analysis = createCacheAnalysis()
  for (const flags of [
    { usage_estimate_inputs: true },
    { usage_estimate_outputs: true },
    { usage_billing_path: 'mixed' },
    { usage_billing_path: 'local' },
    { usage_estimate_inputs: false, usage_estimate_outputs: false },
  ]) {
    analysis.onLog(
      consume({
        admin_info: {
          usage_billing_path: 'upstream',
          cache_read_reported: true,
          ...flags,
        },
      })
    )
  }
  analysis.onLog(consume({ cache_tokens: 1 }, { prompt_tokens: 24000 }))
  analysis.onLog(consume({ cache_tokens: 30000 }, { prompt_tokens: 32000 }))
  expect(analysis.result()).toMatchObject({
    scanned: 7,
    eligible: 3,
    rows: [
      {
        requests: 3,
        zero: 1,
        input: 72000,
        positiveReadInput: 56000,
        cached: 30001,
      },
    ],
  })
})

it('keeps actual channel, model, entry and converted protocol separate without retaining private log data', () => {
  const analysis = createCacheAnalysis()
  const converted = {
    request_path: '/v1/messages',
    request_conversion: [
      'Claude Messages',
      'OpenAI Compatible',
      'OpenAI Responses',
    ],
    admin_info: {
      use_channel: [55, 42],
      prompt_cache: { fingerprint: 'private-fp' },
    },
  }
  analysis.onLog(
    consume({ ...converted, request_conversion: ['Claude Messages'] })
  )
  analysis.onLog(consume(converted, { channel: 55 }))
  analysis.onLog(consume(converted, { model_name: 'model-b' }))
  analysis.onLog(
    consume({
      request_path: '/v1/chat/completions',
      request_conversion: ['OpenAI Compatible', 'OpenAI Responses'],
    })
  )
  analysis.onLog(consume(converted))
  analysis.onLog(consume({ ...converted, request_path: undefined }))
  const { rows } = analysis.result()
  expect(rows).toHaveLength(5)
  expect(rows[0]).toMatchObject({
    channel: 42,
    model: 'model-a',
    protocol: 'Messages → Responses',
    low: 2,
  })
  expect(rows).toContainEqual(
    expect.objectContaining({
      channel: 55,
      model: 'model-a',
      protocol: 'Messages → Responses',
    })
  )
  expect(rows).toContainEqual(
    expect.objectContaining({
      channel: 42,
      model: 'model-b',
      protocol: 'Messages → Responses',
    })
  )
  expect(rows).toContainEqual(expect.objectContaining({ protocol: 'Messages' }))
  expect(rows).toContainEqual(
    expect.objectContaining({ protocol: 'Chat → Responses' })
  )
  expect(JSON.stringify(rows)).not.toContain('private-')
})

it('uses additive Anthropic cache reads and split writes, but never adds writes to normalized Gemini totals', () => {
  const analysis = createCacheAnalysis()
  analysis.onLog(
    consume(
      {
        request_path: '/v1/messages',
        usage_semantic: 'anthropic',
        cache_tokens: 3200,
        cache_creation_tokens: 18000,
        cache_creation_tokens_5m: 5000,
        cache_creation_tokens_1h: 6000,
      },
      { prompt_tokens: 1800 }
    )
  )
  analysis.onLog(
    consume(
      {
        request_path: '/v1beta/models/m:streamGenerateContent?alt=sse',
        cache_tokens: 3100,
        cache_write_tokens: 4000,
        input_tokens_total: 16000,
        stream_status: {
          status: 'ok',
          end_reason: 'done',
          response_status: 'completed',
        },
      },
      { prompt_tokens: 24000, is_stream: true }
    )
  )
  expect(analysis.result().rows).toMatchObject([
    { protocol: 'Gemini', requests: 1, low: 1, input: 16000, cached: 3100 },
    { protocol: 'Messages', requests: 1, low: 0, input: 16000, cached: 3200 },
  ])
})

it('excludes unreported cache reads and counts ambiguous legacy zeros separately', () => {
  const analysis = createCacheAnalysis()
  analysis.onLog(consume({ admin_info: { cache_read_reported: false } }))
  analysis.onLog(consume({ admin_info: { cache_read_reported: true } }))
  analysis.onLog(consume())
  analysis.onLog(consume({ cache_tokens: 100 }))
  expect(analysis.result()).toMatchObject({
    scanned: 4,
    eligible: 3,
    legacyZeros: 1,
    rows: [{ requests: 3, zero: 2, low: 3 }],
  })
})

it('keeps explicit Responses compaction separate from generation', () => {
  const analysis = createCacheAnalysis()
  analysis.onLog(consume())
  analysis.onLog(
    consume({
      request_path: '/v1/responses/compact',
      request_conversion: ['openai_responses_compaction', 'OpenAI Responses'],
    })
  )
  expect(analysis.result().rows.map((row) => row.protocol)).toEqual([
    'Responses',
    'Responses Compact',
  ])
})

it('does not label the legacy completions endpoint as a conversion when a single OpenAI format was logged', () => {
  const analysis = createCacheAnalysis()
  analysis.onLog(
    consume({
      request_path: '/v1/completions',
      request_conversion: ['OpenAI Compatible'],
    })
  )
  expect(analysis.result().rows).toMatchObject([{ protocol: 'Completions' }])
})

it('excludes missing or invalid usage, interruptions, errors, non-text and unknown traffic from every denominator', () => {
  const analysis = createCacheAnalysis()
  const skipped = [
    consume({}, { type: 5 }),
    consume({}, { type: 6 }),
    consume({}, { other: '{broken private-data' }),
    consume({}, { other: 'null' }),
    consume({}, { channel: 0 }),
    consume({}, { model_name: ' ' }),
    consume({}, { prompt_tokens: 0 }),
    consume({ input_tokens_total: -1 }),
    consume({ cache_tokens: undefined }),
    consume({ cache_tokens: null }),
    consume({ cache_tokens: '0' }),
    consume({ cache_tokens: -1 }),
    consume({ cache_tokens: 16001 }),
    consume({ cache_tokens: 0.5 }),
    consume(
      { claude: true, cache_creation_tokens: -1 },
      { prompt_tokens: 18000 }
    ),
    consume({ request_path: '/v1/images/responses' }),
    consume({
      request_path: '/v1/embeddings',
      request_conversion: ['OpenAI Compatible'],
    }),
    consume({ request_path: '/v1/messages/count_tokens' }),
    consume({ request_path: '/v1/responses/input_tokens' }),
    consume({
      request_path: '/v1/images/generations',
      request_conversion: ['OpenAI Compatible'],
    }),
    consume({ request_path: '/v1beta/models/m:embedContent' }),
    consume({ request_path: '/private-unrecognized' }),
    consume({ request_path: undefined, request_conversion: [{}] }),
    consume({ ws: true }),
    consume({ audio: true }),
    consume({ image: true }),
    consume({ admin_info: { image_output_tokens: 10 } }),
    consume({ reference_image_count: 1 }),
    consume({ is_task: true }),
    consume({ violation_fee: true }),
    consume({ admin_info: { local_count_tokens: true } }),
    consume({ admin_info: { usage_billing_path: 'local' } }),
    consume({
      admin_info: { usage_billing_path: 'billing-usage-openai-estimated' },
    }),
    consume({ client_disconnected: true }),
    consume({ stream_status: { status: 'error', end_reason: 'client_gone' } }),
    consume({ stream_status: { status: 'ok', response_status: 'incomplete' } }),
    consume({ stream_status: { status: 'ok', end_reason: 'timeout' } }),
  ]
  skipped.forEach(analysis.onLog)
  expect(analysis.result()).toEqual({
    scanned: skipped.length,
    eligible: 0,
    rows: [],
  })
})
