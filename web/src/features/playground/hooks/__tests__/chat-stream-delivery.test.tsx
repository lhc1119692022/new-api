import {
  act,
  cleanup,
  render,
  renderHook,
  screen,
} from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'

import { useAuthStore } from '@/stores/auth-store'

import { PlaygroundMessageContent } from '../../components/message/playground-message-content'
import { DEFAULT_CONFIG, ERROR_MESSAGES, MESSAGE_STATUS } from '../../constants'
import {
  buildChatCompletionPayload,
  clearPlaygroundData,
  createLoadingAssistantMessage,
  createUserMessage,
  getMessageContent,
  loadMessages,
  saveMessages,
} from '../../lib'
import { useChatHandler } from '../use-chat-handler'

const sources: EventTarget[] = []
vi.mock('@/features/keys/api', () => ({
  resolveApiKeyValue: async () => 'fixture',
}))
vi.mock('sse.js', () => ({
  SSE: class extends EventTarget {
    stream() {
      sources.push(this)
    }
    close() {
      this.dispatchEvent(
        Object.assign(new Event('readystatechange'), { readyState: 2 })
      )
    }
  },
}))

afterEach(() => {
  cleanup()
  clearPlaygroundData()
  useAuthStore.getState().auth.reset()
  sources.length = 0
})

async function startChat() {
  useAuthStore.getState().auth.setUser({ id: 71, username: 'fixture', role: 1 })
  const { result } = renderHook(() => {
    const [messages, setMessages] = useState(() => [
      createUserMessage('Summarize'),
      createLoadingAssistantMessage(),
    ])
    const chat = useChatHandler({
      config: { ...DEFAULT_CONFIG, model: 'stream-test' },
      billingKeyId: 1,
      onMessageUpdate: setMessages,
    })
    return { ...chat, messages, setMessages }
  })
  await act(async () => result.current.sendChat(result.current.messages))
  expect(sources).toHaveLength(1)
  const sendFrame = (data: string) =>
    sources[0].dispatchEvent(new MessageEvent('message', { data }))
  return { result, sendFrame }
}

it('shows an interruption and restores the error instead of a blank success after an empty stream', async () => {
  const { result, sendFrame } = await startChat()
  act(() => {
    sendFrame(JSON.stringify({ choices: [], usage: { prompt_tokens: 6692 } }))
    sendFrame('[DONE]')
  })
  expect(result.current.isGenerating).toBe(false)
  const message = result.current.messages[1]
  render(
    <PlaygroundMessageContent
      actions={null}
      alignment='left'
      message={message}
      versionContent={getMessageContent(message)}
    />
  )
  expect(screen.getByRole('alert')).toHaveTextContent(
    ERROR_MESSAGES.INTERRUPTED
  )
  saveMessages(result.current.messages)
  const restored = loadMessages() ?? []
  expect(restored[1]).toMatchObject({ status: MESSAGE_STATUS.ERROR })
  const next = buildChatCompletionPayload(restored, DEFAULT_CONFIG, 'Next')
  expect(next.messages.some((m) => m.role === 'assistant')).toBe(false)
  expect(sources).toHaveLength(1)
})

it('keeps partial text when a gateway error arrives before the terminator', async () => {
  const { result, sendFrame } = await startChat()
  act(() => {
    sendFrame(JSON.stringify({ choices: [{ delta: { content: 'Partial' } }] }))
    sendFrame(JSON.stringify({ error: { message: 'Delivery failed' } }))
    sendFrame('[DONE]')
  })
  const message = result.current.messages[1]
  expect(message.status).toBe(MESSAGE_STATUS.ERROR)
  expect(getMessageContent(message)).toContain('Partial')
  expect(getMessageContent(message)).toContain('Delivery failed')
})

it('restores a numeric gateway failure and the following successful turn', async () => {
  const { result, sendFrame } = await startChat()
  act(() => {
    sendFrame(JSON.stringify({ choices: [{ delta: { content: 'Partial' } }] }))
    sendFrame(JSON.stringify({ error: { code: 504, message: 'Timeout' } }))
    sendFrame('[DONE]')
  })
  saveMessages(result.current.messages)
  expect(loadMessages()?.[1]).toMatchObject({
    errorCode: '504',
    status: MESSAGE_STATUS.ERROR,
  })
  const next = [
    ...result.current.messages,
    createUserMessage('Next'),
    createLoadingAssistantMessage(),
  ]
  await act(async () => {
    result.current.setMessages(next)
    result.current.sendChat(next)
  })
  expect(sources).toHaveLength(2)
  act(() => {
    sources[1].dispatchEvent(
      new MessageEvent('message', {
        data: JSON.stringify({ choices: [{ delta: { content: 'OK' } }] }),
      })
    )
    sources[1].dispatchEvent(new MessageEvent('message', { data: '[DONE]' }))
  })
  saveMessages(result.current.messages)
  const restored = loadMessages() ?? []
  expect(restored).toHaveLength(4)
  expect(getMessageContent(restored[1])).toContain('Partial')
  expect(getMessageContent(restored[3])).toBe('OK')
  const payload = buildChatCompletionPayload(restored, DEFAULT_CONFIG, 'Again')
  expect(payload.messages.filter((m) => m.role === 'assistant')).toEqual([
    { role: 'assistant', content: 'OK' },
  ])
})

it('completes a real answer received in the same batch as the terminator', async () => {
  const { result, sendFrame } = await startChat()
  act(() => {
    sendFrame(JSON.stringify({ choices: [{ delta: { content: 'Answer' } }] }))
    sendFrame('[DONE]')
  })
  expect(result.current.messages[1].status).toBe(MESSAGE_STATUS.COMPLETE)
  expect(getMessageContent(result.current.messages[1])).toBe('Answer')
})

it('does not report a failed request when the user stops before the first token', async () => {
  const { result, sendFrame } = await startChat()
  act(() => {
    result.current.stopGeneration()
    sendFrame('[DONE]')
  })
  expect(result.current.isGenerating).toBe(false)
  expect(result.current.messages[1].status).not.toBe(MESSAGE_STATUS.ERROR)
  expect(sources).toHaveLength(1)
})
