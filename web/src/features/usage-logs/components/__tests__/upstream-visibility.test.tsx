import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'

import type { UsageLog } from '../../data/schema'
import { taskActionMapper } from '../../lib/mappers'
import { buildApiParams } from '../../lib/utils'
import { DetailsDialog } from '../dialogs/details-dialog'

afterEach(() => {
  cleanup()
})

function makeLog(): UsageLog {
  return {
    id: 1,
    user_id: 7,
    created_at: 1788840000,
    type: 5,
    content: 'status_code=502, Upstream service is temporarily unavailable',
    username: 'alice',
    token_name: 'demo-key',
    model_name: 'gpt-5',
    quota: 0,
    prompt_tokens: 0,
    completion_tokens: 0,
    use_time: 1,
    is_stream: false,
    channel: 12,
    channel_name: 'upstream-relay',
    token_id: 3,
    group: 'default',
    ip: '',
    other: JSON.stringify({ status_code: 502 }),
    request_id: 'local-req-123',
    upstream_request_id: 'upstream-req-secret-999',
  }
}

function renderDialog(isAdmin: boolean, overrides: Partial<UsageLog> = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <DetailsDialog
        open
        onOpenChange={() => undefined}
        log={{ ...makeLog(), ...overrides }}
        isAdmin={isAdmin}
        isRoot={false}
      />
    </QueryClientProvider>
  )
}

test('image task actions are labeled for old and new task rows', () => {
  expect(taskActionMapper.getLabel('image_generation')).toBe('Image generation')
  expect(taskActionMapper.getLabel('image_edit')).toBe('Image edit')
})

test('DetailsDialog hides upstream_request_id and channel for non-admin users', () => {
  renderDialog(false)

  expect(screen.getByText('local-req-123')).toBeTruthy()
  expect(screen.queryByText('upstream-req-secret-999')).toBeNull()
  expect(screen.queryByText('upstream-relay')).toBeNull()
})

test('DetailsDialog shows upstream_request_id and channel for admin users', () => {
  renderDialog(true)

  expect(screen.getByText('local-req-123')).toBeTruthy()
  expect(screen.getByText('upstream-req-secret-999')).toBeTruthy()
})

test('only admins see Responses cache diagnostics, and never the raw key or affinity hint', () => {
  const log = {
    type: 2,
    content: '',
    prompt_tokens: 100,
    other: JSON.stringify({
      request_path: '/v1/responses',
      input_tokens_total: 120,
      cache_tokens: 90,
      admin_info: {
        prompt_cache: {
          source: 'generated',
          enabled: true,
          changed_fields: [
            'input',
            'prompt_cache_key',
            'input',
            'raw-prompt',
            'messages.0',
            { tools: 'raw-tools' },
          ],
          header: 'X-Session-Id',
          fingerprint: 'a1b2c3d4e5f6',
          key: 'raw-cache-key',
        },
        channel_affinity: { channel_id: 12, key_hint: 'raw-session-hint' },
      },
    }),
  }
  const user = renderDialog(false, log)
  expect(screen.getByText('Input Tokens')).toBeInTheDocument()
  expect(screen.queryByText('Prompt cache key')).toBeNull()
  expect(screen.queryByText('Auto-filled')).toBeNull()
  expect(screen.queryByText('Key auto-fill')).toBeNull()
  expect(screen.queryByText('Changed fields')).toBeNull()
  expect(screen.queryByText(/prompt_cache_key/)).toBeNull()
  expect(screen.queryByText('X-Session-Id')).toBeNull()
  expect(screen.queryByText('a1b2c3d4e5f6')).toBeNull()
  expect(screen.queryByText('Channel affinity hit')).toBeNull()
  expect(screen.queryByText('Cache Hit Rate')).toBeNull()
  user.unmount()

  renderDialog(true, log)
  expect(screen.getByText('Prompt cache key')).toBeInTheDocument()
  expect(screen.getByText('Auto-filled')).toBeInTheDocument()
  expect(
    screen.getByText('Key auto-fill').nextElementSibling
  ).toHaveTextContent('Enabled')
  expect(
    screen.getByText('Changed fields').nextElementSibling?.textContent
  ).toBe('input, prompt_cache_key')
  expect(screen.queryByText(/raw-prompt|messages\.0|raw-tools/)).toBeNull()
  expect(screen.getByText('Session header')).toBeInTheDocument()
  expect(screen.getByText('X-Session-Id')).toBeInTheDocument()
  expect(screen.getByText('Key fingerprint')).toBeInTheDocument()
  expect(screen.getByText('a1b2c3d4e5f6')).toBeInTheDocument()
  expect(screen.getByText('Channel affinity hit')).toBeInTheDocument()
  expect(screen.getByText('Yes')).toBeInTheDocument()
  expect(screen.getByText('Cache Hit Rate')).toBeInTheDocument()
  expect(screen.getByText('75%')).toBeInTheDocument()
  expect(screen.queryByText(/raw-cache-key|raw-session-hint/)).toBeNull()
})

test.each(['Session_id', 'Thread_id'])(
  'displays the safe Codex header name %s',
  (header) => {
    renderDialog(true, {
      other: JSON.stringify({
        admin_info: { prompt_cache: { source: 'generated', header } },
      }),
    })
    expect(screen.getByText(header)).toBeInTheDocument()
  }
)

test.each([
  ['client', 'Provided by client'],
  ['missing', 'Not provided'],
  ['override', 'Upstream override'],
])('Responses source %s omits the rate without tokens', (source, label) => {
  renderDialog(true, {
    other: JSON.stringify({
      admin_info: {
        prompt_cache: { source },
        channel_affinity: { rule_name: 'session' },
      },
    }),
  })
  expect(screen.getByText(label)).toBeInTheDocument()
  expect(screen.queryByText('Key auto-fill')).toBeNull()
  expect(screen.getByText('No')).toBeInTheDocument()
  expect(screen.queryByText('Session header')).toBeNull()
  expect(screen.queryByText('Key fingerprint')).toBeNull()
  expect(screen.queryByText('Cache Hit Rate')).toBeNull()
})

test.each([
  'ABCDEF012345',
  '123456789ab',
  '123456789abcd',
  'raw-session-value',
])(
  'invalid fingerprint %s and unknown headers are hidden while a zero hit rate remains visible',
  (fingerprint) => {
    renderDialog(true, {
      prompt_tokens: 50,
      other: JSON.stringify({
        cache_tokens: 0,
        admin_info: {
          cache_read_reported: true,
          prompt_cache: { source: 'client', header: 'raw-header', fingerprint },
        },
      }),
    })
    expect(screen.getByText('0%')).toBeInTheDocument()
    expect(screen.queryByText('Session header')).toBeNull()
    expect(screen.queryByText('raw-header')).toBeNull()
    expect(screen.queryByText('Key fingerprint')).toBeNull()
    expect(screen.queryByText(fingerprint)).toBeNull()
  }
)

test.each([undefined, { source: 'unknown-source' }])(
  'legacy or unknown Responses metadata %j adds no diagnostics to a log with tokens',
  (promptCache) => {
    renderDialog(true, {
      prompt_tokens: 50,
      other: JSON.stringify({
        request_path: '/v1/responses',
        admin_info: {
          prompt_cache: promptCache,
          channel_affinity: { channel_id: 12 },
        },
      }),
    })
    expect(screen.getByText('/v1/responses')).toBeInTheDocument()
    expect(screen.queryByText('Prompt cache key')).toBeNull()
    expect(screen.queryByText('unknown-source')).toBeNull()
    expect(screen.queryByText('Channel affinity hit')).toBeNull()
    expect(screen.queryByText('Cache Hit Rate')).toBeNull()
  }
)

test.each([
  [1, '<1%'],
  [15999, '>99%'],
])(
  'a disabled auto-fill setting keeps the final key source and the actual rate for %i reads',
  (cached, rate) => {
    renderDialog(true, {
      type: 2,
      prompt_tokens: 16000,
      other: JSON.stringify({
        cache_tokens: cached,
        admin_info: {
          prompt_cache: {
            source: 'client',
            enabled: false,
            changed_fields: 'raw-prompt',
          },
        },
      }),
    })
    expect(screen.getByText('Provided by client')).toBeVisible()
    expect(
      screen.getByText('Cache Hit Rate').nextElementSibling
    ).toHaveTextContent(rate)
    expect(
      screen.getByText('Key auto-fill').nextElementSibling
    ).toHaveTextContent('Disabled')
    expect(screen.queryByText(/Changed fields|raw-prompt/)).toBeNull()
  }
)

test('only admins see mixed usage and the estimated direction, not a measured cache rate', () => {
  const log = {
    type: 2,
    prompt_tokens: 16000,
    other: JSON.stringify({
      cache_tokens: 1,
      admin_info: {
        prompt_cache: { source: 'missing', enabled: false },
        usage_billing_path: 'mixed',
        usage_estimate_inputs: false,
        usage_estimate_outputs: true,
      },
    }),
  }
  const user = renderDialog(false, log)
  expect(screen.queryByText(/Mixed billing|Estimated tokens/)).toBeNull()
  user.unmount()
  renderDialog(true, log)
  expect(screen.getByText('Mixed billing')).toBeVisible()
  expect(
    screen.getByText('Estimated tokens').nextElementSibling?.textContent
  ).toBe('Output Tokens')
  expect(screen.queryByText('Cache Hit Rate')).toBeNull()
})

test('a missing upstream cache reading never appears as a measured zero in diagnostics', () => {
  renderDialog(true, {
    type: 2,
    prompt_tokens: 16000,
    other: JSON.stringify({
      cache_tokens: 0,
      admin_info: {
        prompt_cache: { source: 'client' },
        cache_read_reported: false,
      },
    }),
  })
  expect(screen.getByText('Prompt cache key')).toBeVisible()
  expect(screen.getByText('Not reported')).toBeVisible()
  expect(screen.queryByText('Cache Hit Rate')).toBeNull()
})

test('image details distinguish original, submitted and measured pixels, keeping the retry trace private', () => {
  const log = {
    type: 2,
    model_name: 'gpt-image-2',
    other: JSON.stringify({
      image_requested_size: '1024x1024',
      image_upstream_size: '1536x1536',
      image_actual_sizes: ['1254x1254'],
      image_unknown_size_count: 1,
      image_size_mismatch: true,
      admin_info: {
        request_policy: [
          {
            attempt: 1,
            channel_id: 23,
            elapsed_ms: 1200,
            status: 429,
            poll: 2,
            progress: '40%',
            upstream_task_id: 'vendor-task-77',
            error_type: 'capacity',
            error_detail: 'busy worker',
            decision: {
              action: 'poll_retry',
              source: 'upstream',
              reason: 'query_unavailable',
            },
          },
          {
            attempt: 1,
            channel_id: 23,
            elapsed_ms: 3000,
            status: 200,
            poll: 3,
            decision: {
              action: 'image_task',
              source: 'upstream',
              reason: 'query_recovered',
            },
          },
        ],
      },
    }),
  }
  const user = renderDialog(false, log)
  expect(screen.getByText('1024x1024')).toBeInTheDocument()
  expect(screen.getByText('1254x1254')).toBeInTheDocument()
  expect(screen.getByText('Pixel mismatch')).toBeInTheDocument()
  expect(screen.getByText('Unmeasured images')).toBeInTheDocument()
  expect(screen.queryByText('1536x1536')).toBeNull()
  expect(screen.queryByText(/vendor-task-77|busy worker/)).toBeNull()
  user.unmount()
  renderDialog(true, log)
  expect(screen.getByText('1536x1536')).toBeInTheDocument()
  expect(screen.getByText(/vendor-task-77/)).toBeInTheDocument()
  expect(screen.getByText(/busy worker/)).toBeInTheDocument()
  expect(screen.getByText(/Polling 2 · 40%/)).toBeInTheDocument()
  expect(screen.getByText(/Image task query recovered/)).toBeInTheDocument()
})

test('an unavailable image URL is not reported as a size match or a mismatch', () => {
  renderDialog(false, {
    other: JSON.stringify({ image_unknown_size_count: 1 }),
  })
  expect(screen.getByText('Unmeasured images')).toBeInTheDocument()
  expect(screen.queryByText('Pixel mismatch')).toBeNull()
  expect(screen.queryByText('Returned pixels')).toBeNull()
})

test('a budget rejection identifies the skipped channel only for admins', () => {
  const log = {
    channel: 0,
    other: JSON.stringify({
      admin_info: {
        request_policy: [
          {
            attempt: 0,
            channel_id: 224,
            elapsed_ms: 2,
            decision: {
              action: 'skip',
              reason: 'upstream_budget_exhausted',
              source: 'routing',
            },
          },
        ],
      },
    }),
  }
  const user = renderDialog(false, log)
  expect(screen.queryByText(/routing paused|#224/)).toBeNull()
  user.unmount()
  renderDialog(true, log)
  expect(
    screen.getByText(/Budget exhausted · routing paused · #224/)
  ).toBeInTheDocument()
})

test('a probe cost entry distinguishes a download timeout from an invalid image', () => {
  for (const [reason, label] of [
    [
      'channel_test_unconfirmed',
      'Image delivery could not be verified. Check usage logs before retrying.',
    ],
    [
      'image_delivery_invalid',
      'The returned image is missing, inaccessible or invalid.',
    ],
  ] as const) {
    const dialog = renderDialog(true, {
      type: 2,
      content: 'Model test',
      other: JSON.stringify({
        admin_info: {
          request_policy: [
            {
              attempt: 0,
              elapsed_ms: 10,
              decision: { action: 'stop', reason, source: 'system' },
            },
          ],
        },
      }),
    })
    expect(screen.getByText(label)).toBeInTheDocument()
    dialog.unmount()
  }
})

test('an async failure keeps its image task ID even without an upstream job', () => {
  renderDialog(false, {
    other: JSON.stringify({ is_task: true, task_id: 'img_gateway_1' }),
  })
  expect(screen.getByText('img_gateway_1')).toBeInTheDocument()
  expect(screen.queryByText('Upstream Task ID')).toBeNull()
})

test('a failed image lookup links to the original submission without exposing its channel', () => {
  renderDialog(false, {
    channel: 0,
    content: 'Image task query failed',
    other: JSON.stringify({
      error_code: 'image_task_query_failed',
      task_id: 'img_query_1',
      task_status: 'completed',
      submit_request_id: 'submit-123',
      admin_info: { task_channel_id: 999 },
    }),
  })
  expect(screen.getByText('submit-123')).toBeInTheDocument()
  expect(screen.getByText('img_query_1')).toBeInTheDocument()
  expect(screen.queryByText('#999')).toBeNull()
})

test('DetailsDialog hides upstream model and disclaimer for non-admin users', () => {
  renderDialog(false, {
    other: JSON.stringify({
      status_code: 200,
      is_model_mapped: true,
      upstream_model_name: 'internal-mapped-model',
      response_model: {
        requested_model: 'gpt-5',
        upstream_model: 'internal-mapped-model',
        returned_model: 'unexpected-returned-model',
      },
    }),
  })

  expect(screen.getByText('Request Model')).toBeTruthy()
  expect(screen.getAllByText('Response Model').length).toBeGreaterThan(0)
  expect(screen.getByText('unexpected-returned-model')).toBeTruthy()
  expect(
    screen.getByText('Response model: unexpected-returned-model')
  ).toBeTruthy()
  expect(screen.queryByText('Upstream Model')).toBeNull()
  expect(screen.queryByText('internal-mapped-model')).toBeNull()
  expect(screen.queryByText('Actual Model')).toBeNull()
  expect(
    screen.queryByText(/this warning alone does not prove model substitution/)
  ).toBeNull()
})

test('DetailsDialog shows upstream model and disclaimer for admin users', () => {
  renderDialog(true, {
    other: JSON.stringify({
      status_code: 200,
      is_model_mapped: true,
      upstream_model_name: 'internal-mapped-model',
      response_model: {
        requested_model: 'gpt-5',
        upstream_model: 'internal-mapped-model',
        returned_model: 'unexpected-returned-model',
      },
    }),
  })

  expect(screen.getByText('Request Model')).toBeTruthy()
  expect(screen.getByText('Upstream Model')).toBeTruthy()
  expect(screen.getByText('internal-mapped-model')).toBeTruthy()
  expect(screen.getByText('unexpected-returned-model')).toBeTruthy()
  expect(
    screen.getByText(/this warning alone does not prove model substitution/)
  ).toBeTruthy()
})

test('DetailsDialog hides fallback Model Mapping section for non-admin users', () => {
  renderDialog(false, {
    other: JSON.stringify({
      status_code: 200,
      is_model_mapped: true,
      upstream_model_name: 'internal-mapped-model',
    }),
  })

  expect(screen.queryByText('Model Mapping')).toBeNull()
  expect(screen.queryByText('Actual Model')).toBeNull()
  expect(screen.queryByText('internal-mapped-model')).toBeNull()
})

test('DetailsDialog shows fallback Model Mapping section for admin users', () => {
  renderDialog(true, {
    other: JSON.stringify({
      status_code: 200,
      is_model_mapped: true,
      upstream_model_name: 'internal-mapped-model',
    }),
  })

  expect(screen.getByText('Model Mapping')).toBeTruthy()
  expect(screen.getByText('Actual Model')).toBeTruthy()
  expect(screen.getByText('internal-mapped-model')).toBeTruthy()
})

test('DetailsDialog shows the original upstream error and request to admin users only', () => {
  const overrides = {
    other: JSON.stringify({
      status_code: 400,
      admin_info: {
        upstream_error: 'check the prompt, reference images and parameters',
        upstream_request: '{"size":"4096x4096","image":<image/png, 640x480>}',
      },
    }),
  }
  const { unmount } = renderDialog(true, overrides)
  expect(
    screen.getByText('check the prompt, reference images and parameters')
  ).toBeTruthy()
  expect(
    screen.getByText('{"size":"4096x4096","image":<image/png, 640x480>}')
  ).toBeTruthy()
  unmount()

  renderDialog(false, overrides)
  expect(screen.queryByText('Original upstream error')).toBeNull()
  expect(screen.queryByText('Request sent to the upstream')).toBeNull()
})

test('buildApiParams strips upstream_request_id and channel for non-admin users', () => {
  const searchParams = {
    requestId: 'local-req-123',
    upstreamRequestId: 'upstream-req-secret-999',
    channel: '12',
    username: 'alice',
  }

  const userParams = buildApiParams({
    page: 1,
    pageSize: 20,
    searchParams,
    isAdmin: false,
  })
  expect(userParams.request_id).toBe('local-req-123')
  expect(userParams.upstream_request_id).toBeUndefined()
  expect(userParams.channel).toBeUndefined()
  expect(userParams.username).toBeUndefined()

  const adminParams = buildApiParams({
    page: 1,
    pageSize: 20,
    searchParams,
    isAdmin: true,
  })
  expect(adminParams.request_id).toBe('local-req-123')
  expect(adminParams.upstream_request_id).toBe('upstream-req-secret-999')
  expect(adminParams.channel).toBe(12)
  expect(adminParams.username).toBe('alice')
})
