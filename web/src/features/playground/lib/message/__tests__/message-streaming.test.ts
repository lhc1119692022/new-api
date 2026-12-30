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

import { useAuthStore } from '@/stores/auth-store'

import {
  clearPlaygroundData,
  loadMessages,
  saveMessages,
} from '../../storage/storage'
import { parseProtocolStreamEvent } from '../../streaming/protocol'
import { parseStreamMessageUpdates } from '../../streaming/stream-utils'
import {
  applyChatCompletionResponse,
  applyStreamingChunk,
  completeAssistantMessage,
} from '../message-streaming-utils'
import { createLoadingAssistantMessage } from '../message-utils'

const reasoningCases = [
  {
    name: 'preserves reasoning_content',
    fields: { reasoning_content: 'Thought' },
    expected: 'Thought',
  },
  {
    name: 'accepts reasoning when reasoning_content is absent',
    fields: { reasoning: 'Thought' },
    expected: 'Thought',
  },
  {
    name: 'accepts reasoning when reasoning_content is null',
    fields: { reasoning_content: null, reasoning: 'Thought' },
    expected: 'Thought',
  },
  {
    name: 'prefers reasoning_content without appending reasoning',
    fields: { reasoning_content: 'Thought', reasoning: 'Other thought' },
    expected: 'Thought',
  },
  {
    name: 'preserves an explicitly empty reasoning_content',
    fields: { reasoning_content: '', reasoning: 'Other thought' },
    expected: undefined,
  },
  {
    name: 'keeps content-only responses free of reasoning',
    fields: {},
    expected: undefined,
  },
  {
    name: 'ignores null reasoning fields',
    fields: { reasoning_content: null, reasoning: null },
    expected: undefined,
  },
  {
    name: 'preserves think-tag extraction without reasoning fields',
    fields: { content: '<think>Thought</think>Answer' },
    expected: 'Thought',
  },
]

describe('chat completion reasoning', () => {
  test('repeated content and reasoning deltas survive saving and reopening', () => {
    useAuthStore
      .getState()
      .auth.setUser({ id: 37, username: 'chat-fixture', role: 1 })
    try {
      let message = createLoadingAssistantMessage(0)
      for (const type of [
        'reasoning',
        'reasoning',
        'content',
        'content',
      ] as const) {
        message = applyStreamingChunk(message, type, '哈')
      }
      saveMessages([completeAssistantMessage(message)])
      const restored = loadMessages()?.[0]
      expect(restored?.reasoning?.content).toBe('哈哈')
      expect(restored?.versions[0].content).toBe('哈哈')
    } finally {
      clearPlaygroundData()
      useAuthStore.getState().auth.reset()
    }
  })

  test('preserves repeated deltas and ignores the final cumulative response snapshot', () => {
    let message = createLoadingAssistantMessage(0)
    for (const delta of ['哈', '哈', '哈哈好']) {
      const { updates } = parseProtocolStreamEvent(
        'openai_responses',
        'response.output_text.delta',
        JSON.stringify({ delta })
      )
      for (const update of updates) {
        message = applyStreamingChunk(message, update.type, update.chunk)
      }
    }
    const completed = parseProtocolStreamEvent(
      'openai_responses',
      'response.completed',
      JSON.stringify({ response: { output_text: '哈哈哈哈好' } }),
      { content: message.versions[0].content, reasoning: '' }
    )
    expect(completed).toEqual({ updates: [], done: true })
    expect(completeAssistantMessage(message).versions[0].content).toBe(
      '哈哈哈哈好'
    )
  })

  test.each(reasoningCases)('streaming: $name', ({ fields, expected }) => {
    const updates = parseStreamMessageUpdates(
      JSON.stringify({
        choices: [{ delta: { content: 'Answer', ...fields } }],
      })
    )
    let message = createLoadingAssistantMessage(0)

    for (const update of updates) {
      message = applyStreamingChunk(message, update.type, update.chunk)
    }
    const completed = completeAssistantMessage(message)

    expect(completed.reasoning?.content).toBe(expected)
    expect(completed.versions[0].content).toBe('Answer')
    expect(completed.status).toBe('complete')
    expect(completed.isReasoningStreaming).toBe(false)
  })

  test.each(reasoningCases)('non-streaming: $name', ({ fields, expected }) => {
    const completed = applyChatCompletionResponse(
      createLoadingAssistantMessage(0),
      {
        id: 'chatcmpl-test',
        object: 'chat.completion',
        created: 0,
        model: 'test-model',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: 'Answer', ...fields },
            finish_reason: 'stop',
          },
        ],
      }
    )

    expect(completed).not.toBeNull()
    expect(completed?.reasoning?.content).toBe(expected)
    expect(completed?.versions[0].content).toBe('Answer')
    expect(completed?.status).toBe('complete')
    expect(completed?.isReasoningStreaming).toBe(false)
  })

  test('emits reasoning before content when both occur in one delta', () => {
    const updates = parseStreamMessageUpdates(
      JSON.stringify({
        choices: [{ delta: { reasoning: 'Thought', content: 'Answer' } }],
      })
    )

    expect(updates).toEqual([
      { type: 'reasoning', chunk: 'Thought' },
      { type: 'content', chunk: 'Answer' },
    ])
  })
})
