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
import { describe, expect, test } from 'vitest'

import { ERROR_MESSAGES } from '../constants'
import { parseStreamErrorDetails } from '../lib/streaming/stream-utils'
import type { ChatCompletionRequest } from '../types'
import { createStreamRequestController } from './use-stream-request'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve
  })
  return { promise, resolve }
}

class FakeStreamSource {
  readyState = 0
  closed = false
  streamed = false
  private listeners = new Map<
    string,
    Array<(event: Event & { data?: string; readyState?: number }) => void>
  >()

  addEventListener(
    type: string,
    listener: (event: Event & { data?: string; readyState?: number }) => void
  ) {
    const listeners = this.listeners.get(type) ?? []
    listeners.push(listener)
    this.listeners.set(type, listeners)
  }

  close() {
    this.closed = true
  }

  stream() {
    this.streamed = true
  }

  emit(type: string, data?: string) {
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ data, readyState: this.readyState } as Event & {
        data?: string
        readyState?: number
      })
    }
  }
}

const payload: ChatCompletionRequest = {
  model: 'test-model',
  messages: [{ role: 'user', content: 'hello' }],
  stream: true,
}

const noopCallbacks = {
  onUpdate: () => undefined,
  onComplete: () => undefined,
  onError: () => undefined,
}

describe('latest-wins stream request coordination', () => {
  test('only creates a stream for the latest header request', async () => {
    const firstHeaders = deferred<Record<string, string>>()
    const secondHeaders = deferred<Record<string, string>>()
    let headerRequest = 0
    const sources: FakeStreamSource[] = []
    const controller = createStreamRequestController({
      getHeaders: () => {
        headerRequest += 1
        return headerRequest === 1
          ? firstHeaders.promise
          : secondHeaders.promise
      },
      createSource: () => {
        const source = new FakeStreamSource()
        sources.push(source)
        return source
      },
      setStreaming: () => undefined,
    })

    const first = controller.send(payload, noopCallbacks)
    const second = controller.send(payload, noopCallbacks)
    firstHeaders.resolve({ Authorization: 'Bearer stale' })
    await first
    expect(sources.length).toBe(0)

    secondHeaders.resolve({ Authorization: 'Bearer current' })
    await second
    expect(sources.length).toBe(1)
    expect(sources[0]?.streamed).toBe(true)
  })

  test('stop cancels a request that is still waiting for headers', async () => {
    const headers = deferred<Record<string, string>>()
    let sourceCount = 0
    const controller = createStreamRequestController({
      getHeaders: () => headers.promise,
      createSource: () => {
        sourceCount += 1
        return new FakeStreamSource()
      },
      setStreaming: () => undefined,
    })

    const request = controller.send(payload, noopCallbacks)
    controller.stop()
    headers.resolve({ Authorization: 'Bearer ignored' })
    await request

    expect(sourceCount).toBe(0)
  })

  test('dispose cancels a pending header request without a state update', async () => {
    const headers = deferred<Record<string, string>>()
    const streamingStates: boolean[] = []
    let sourceCount = 0
    const controller = createStreamRequestController({
      getHeaders: () => headers.promise,
      createSource: () => {
        sourceCount += 1
        return new FakeStreamSource()
      },
      setStreaming: (streaming) => streamingStates.push(streaming),
    })

    const request = controller.send(payload, noopCallbacks)
    controller.dispose()
    headers.resolve({ Authorization: 'Bearer ignored' })
    await request

    expect(sourceCount).toBe(0)
    expect(streamingStates).toEqual([false])
  })

  test('closes the previous source and ignores all of its later events', async () => {
    const nextHeaders = deferred<Record<string, string>>()
    let headerRequest = 0
    const sources: FakeStreamSource[] = []
    const updates: string[] = []
    const controller = createStreamRequestController({
      getHeaders: () => {
        headerRequest += 1
        if (headerRequest === 1) {
          return Promise.resolve({ Authorization: 'Bearer first' })
        }
        return nextHeaders.promise
      },
      createSource: () => {
        const source = new FakeStreamSource()
        sources.push(source)
        return source
      },
      setStreaming: () => undefined,
    })
    const callbacks = {
      onUpdate: (_type: 'reasoning' | 'content', chunk: string) =>
        updates.push(chunk),
      onComplete: () => undefined,
      onError: () => undefined,
    }

    await controller.send(payload, callbacks)
    const second = controller.send(payload, callbacks)
    expect(sources[0]?.closed).toBe(true)
    sources[0]?.emit(
      'message',
      JSON.stringify({ choices: [{ delta: { content: 'stale' } }] })
    )

    nextHeaders.resolve({ Authorization: 'Bearer second' })
    await second
    sources[1]?.emit(
      'message',
      JSON.stringify({ choices: [{ delta: { content: 'current' } }] })
    )

    expect(updates).toEqual(['current'])
  })
})

describe('parseStreamErrorDetails', () => {
  test('summarizes raw HTML proxy error pages instead of dumping markup', () => {
    const html =
      '<!DOCTYPE html><html><head><title>us.magirouter.com | 502: Bad gateway</title></head><body><p>Cloudflare Ray ID: <strong>a6077f2fceeb1289</strong></p></body></html>'

    expect(parseStreamErrorDetails(html)).toEqual({
      errorMessage:
        'us.magirouter.com | 502: Bad gateway (Ray ID: a6077f2fceeb1289)',
    })
  })

  test('preserves JSON error code and message', () => {
    expect(
      parseStreamErrorDetails(
        JSON.stringify({
          error: { code: 'invalid_request', message: 'Bad parameter' },
        })
      )
    ).toEqual({
      errorCode: 'invalid_request',
      errorMessage: 'Bad parameter',
    })
  })
})

describe('multi-protocol SSE stream handling', () => {
  test.each([
    { name: 'HTTP 200 closes without data', frames: [] },
    { name: 'only a terminator arrives', frames: ['[DONE]'] },
    {
      name: 'only reasoning is returned',
      frames: [
        JSON.stringify({ choices: [{ delta: { reasoning: 'Summary' } }] }),
        '[DONE]',
      ],
    },
    {
      name: 'inline reasoning spans several frames with no public answer',
      frames: [
        ...['<thi', 'nk>Summary</think>'].map((content) =>
          JSON.stringify({ choices: [{ delta: { content } }] })
        ),
        '[DONE]',
      ],
    },
    {
      name: 'role, whitespace and usage arrive without an answer',
      frames: [
        JSON.stringify({ choices: [{ delta: { role: 'assistant' } }] }),
        JSON.stringify({ choices: [{ delta: { content: '  \n' } }] }),
        JSON.stringify({ choices: [], usage: { prompt_tokens: 6692 } }),
        '[DONE]',
      ],
    },
  ])(
    'reports one interruption instead of success when $name',
    async ({ frames }) => {
      const source = new FakeStreamSource()
      const results: string[] = []
      const controller = createStreamRequestController({
        getHeaders: async () => ({}),
        createSource: () => source,
        setStreaming: () => undefined,
      })
      await controller.send(payload, {
        ...noopCallbacks,
        onError: (error) => results.push(error),
        onComplete: () => results.push('complete'),
      })
      for (const frame of frames) source.emit('message', frame)
      source.readyState = 2
      source.emit('readystatechange')
      expect(results).toEqual([ERROR_MESSAGES.INTERRUPTED])
      expect(source.closed).toBe(true)
    }
  )

  test.each([
    {
      protocol: 'openai_chat',
      frames: [
        ['message', { choices: [{ delta: { refusal: 'Not ' } }] }],
        ['message', { choices: [{ message: { refusal: 'Not available' } }] }],
      ],
    },
    {
      protocol: 'openai_responses',
      frames: [
        ['response.refusal.delta', { delta: 'Not ' }],
        ['response.refusal.done', { refusal: 'Not available' }],
      ],
    },
    {
      protocol: 'openai_responses',
      frames: [
        [
          'response.completed',
          {
            response: {
              output: [
                {
                  type: 'message',
                  content: [{ type: 'refusal', refusal: 'Not available' }],
                },
              ],
            },
          },
        ],
      ],
    },
  ] as const)(
    'shows a visible $protocol refusal once without reporting interruption',
    async ({ protocol, frames }) => {
      const source = new FakeStreamSource()
      const events: string[] = []
      const controller = createStreamRequestController({
        getHeaders: async () => ({}),
        createSource: () => source,
        setStreaming: () => undefined,
      })
      await controller.send(
        payload,
        {
          onUpdate: (_type, chunk) => events.push(chunk),
          onError: (error) => events.push(error),
          onComplete: () => events.push('[complete]'),
        },
        1,
        protocol
      )
      for (const [name, frame] of frames) {
        source.emit(name, JSON.stringify(frame))
      }
      source.emit('message', '[DONE]')
      expect(events.join('')).toBe('Not available[complete]')
    }
  )

  test('keeps the gateway SSE error when followed by a Chat Completions terminator', async () => {
    const source = new FakeStreamSource()
    const results: string[] = []
    const controller = createStreamRequestController({
      getHeaders: async () => ({}),
      createSource: () => source,
      setStreaming: () => undefined,
    })
    await controller.send(payload, {
      ...noopCallbacks,
      onError: (error, code) => results.push(`${code}: ${error}`),
      onComplete: () => results.push('complete'),
    })
    source.emit(
      'message',
      JSON.stringify({
        error: { code: 'upstream_error', message: 'Interrupted' },
      })
    )
    source.emit('message', '[DONE]')
    expect(results).toEqual(['upstream_error: Interrupted'])
    expect(source.closed).toBe(true)
  })

  test.each([
    { deltas: [], expected: ['哈哈好'] },
    { deltas: ['哈', '哈'], expected: ['哈', '哈', '好'] },
    { deltas: ['哈', '哈', '好'], expected: ['哈', '哈', '好'] },
  ])(
    'recovers only the missing public summary from a completed Responses stream with $deltas',
    async ({ deltas, expected }) => {
      const source = new FakeStreamSource()
      const events: string[] = []
      const summaries: string[] = []
      const controller = createStreamRequestController({
        getHeaders: async () => ({}),
        createSource: () => source,
        setStreaming: () => undefined,
      })
      await controller.send(
        payload,
        {
          onUpdate: (type, chunk) => {
            if (type === 'reasoning') summaries.push(chunk)
            else events.push(chunk)
          },
          onComplete: () => events.push('done'),
          onError: (error) => events.push(error),
        },
        1,
        'openai_responses'
      )
      for (const delta of deltas) {
        source.emit(
          'response.reasoning_summary_text.delta',
          JSON.stringify({ delta })
        )
      }
      source.emit('response.output_text.delta', JSON.stringify({ delta: 'OK' }))
      const response = {
        output: [
          {
            type: 'reasoning',
            summary: [{ type: 'summary_text', text: '哈哈好' }],
          },
          { type: 'message', content: [{ type: 'output_text', text: 'OK' }] },
        ],
      }
      source.emit('response.completed', JSON.stringify({ response }))
      source.emit('message', '[DONE]')
      expect(events).toEqual(['OK', 'done'])
      expect(summaries).toEqual(expected)
    }
  )

  test('keeps hidden reasoning out of the stream even when inline tags span multiple chunks', async () => {
    const source = new FakeStreamSource()
    const updates: Array<[string, string]> = []
    const controller = createStreamRequestController({
      getHeaders: async () => ({}),
      createSource: () => source,
      setStreaming: () => undefined,
    })
    await controller.send(
      { ...payload, reasoning_effort: 'none' },
      {
        ...noopCallbacks,
        onUpdate: (type, chunk) => updates.push([type, chunk]),
      },
      1,
      'openai_responses'
    )
    source.emit(
      'response.reasoning_summary_text.delta',
      JSON.stringify({ delta: 'hidden' })
    )
    for (const delta of ['<thi', 'nk>private</thi', 'nk>OK']) {
      source.emit('response.output_text.delta', JSON.stringify({ delta }))
    }
    source.emit(
      'response.completed',
      JSON.stringify({
        response: {
          output_text: '<think>private</think>OK',
          output: [{ type: 'reasoning', summary: [{ text: 'hidden' }] }],
        },
      })
    )
    expect(updates).toEqual([['content', 'OK']])
    expect(source.closed).toBe(true)
  })

  test('streams named Anthropic Messages events and completes on message_stop', async () => {
    const source = new FakeStreamSource()
    const updates: Array<[string, string]> = []
    let completed = 0
    const controller = createStreamRequestController({
      getHeaders: () => Promise.resolve({ 'x-api-key': 'sk-test' }),
      createSource: () => source,
      setStreaming: () => undefined,
    })

    await controller.send(
      payload,
      {
        onUpdate: (type, chunk) => updates.push([type, chunk]),
        onComplete: () => {
          completed += 1
        },
        onError: () => undefined,
      },
      1,
      'anthropic_messages'
    )

    source.emit(
      'content_block_delta',
      JSON.stringify({
        type: 'content_block_delta',
        delta: { type: 'thinking_delta', thinking: 'reason' },
      })
    )
    source.emit(
      'content_block_delta',
      JSON.stringify({
        type: 'content_block_delta',
        delta: { type: 'text_delta', text: 'OK' },
      })
    )
    source.emit('message_stop', JSON.stringify({ type: 'message_stop' }))

    expect(updates).toEqual([
      ['reasoning', 'reason'],
      ['content', 'OK'],
    ])
    expect(completed).toBe(1)
    expect(source.closed).toBe(true)
  })

  test('completes Gemini v1beta streams cleanly when the HTTP 200 SSE connection closes', async () => {
    const source = new FakeStreamSource()
    const updates: Array<[string, string]> = []
    let completed = 0
    const controller = createStreamRequestController({
      getHeaders: () => Promise.resolve({ 'x-goog-api-key': 'sk-test' }),
      createSource: () => source,
      setStreaming: () => undefined,
    })

    await controller.send(
      payload,
      {
        onUpdate: (type, chunk) => updates.push([type, chunk]),
        onComplete: () => {
          completed += 1
        },
        onError: () => undefined,
      },
      1,
      'gemini_v1beta'
    )

    source.emit(
      'message',
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'OK' }] } }],
      })
    )
    source.readyState = 2
    source.emit('readystatechange')

    expect(updates).toEqual([['content', 'OK']])
    expect(completed).toBe(1)
  })
})
