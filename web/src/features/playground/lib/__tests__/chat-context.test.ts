import { expect, it } from 'vitest'

import {
  DEFAULT_CONFIG,
  LOCAL_CONTEXT_LIMIT,
  MESSAGE_STATUS,
} from '../../constants'
import type { ChatAttachment, Message, PlaygroundConfig } from '../../types'
import {
  appendUserMessagePair,
  createRegeneratedMessages,
} from '../message/conversation-message-utils'
import { resolveChatControls } from '../parameters/playground-parameters'
import {
  buildChatCompletionPayload,
  prepareChatCompletion,
} from '../streaming/payload-builder'

function message(from: Message['from'], content: string, key: string): Message {
  return { key, from, versions: [{ id: key, content }] }
}

const base = { ...DEFAULT_CONFIG, model: 'alias', fileOutput: 'off' as const }
const history = Array.from({ length: 80 }, (_, index) =>
  message(index % 2 ? 'assistant' : 'user', 'x'.repeat(16_000), `${index}`)
)

it.each([
  { historyTurns: 0, expected: 37 },
  { historyTurns: 1, expected: 1 },
  { historyTurns: 4, expected: 7 },
  { historyTurns: 12, expected: 23 },
] as const)(
  'bounds 80 long history messages after normalization with historyTurns=$historyTurns',
  ({ historyTurns, expected }) => {
    const { config } = resolveChatControls({ ...base, historyTurns })
    const draft = 'next'
    const preview = buildChatCompletionPayload(history, config, draft)
    const posted = buildChatCompletionPayload(
      appendUserMessagePair(history, draft),
      config
    )
    expect(posted.messages).toHaveLength(expected)
    expect(posted).toEqual(preview)
    expect(posted.messages.at(-1)).toEqual({ role: 'user', content: draft })
    if (historyTurns === 0) {
      expect(posted.messages[0].content).toContain('前序对话上下文压缩摘要')
      expect(posted.messages.slice(2, -1)).toHaveLength(34)
    } else {
      expect(
        posted.messages.reduce((total, item) => total + item.content.length, 0)
      ).toBe((expected - 1) * 16_000 + 4)
    }
    expect(history).toHaveLength(80)
  }
)

it('retains only whole turns within the model window after reserving enabled output tokens', () => {
  const messages = [
    message('system', 'Keep this instruction', 'rules'),
    message('user', '文'.repeat(1500), 'old'),
    message('assistant', '回答'.repeat(300), 'old-reply'),
    message('user', 'Recent', 'recent'),
    message('assistant', 'Reply', 'recent-reply'),
  ]
  const config = { ...base, contextLength: 4096, max_tokens: 3000 }
  const send = (options: PlaygroundConfig) =>
    buildChatCompletionPayload(
      messages,
      resolveChatControls(options).config,
      'Q'
    ).messages
  expect(send(config)).toHaveLength(6)
  const limited = send({
    ...config,
    parameterEnabled: { ...base.parameterEnabled, max_tokens: true },
  })
  expect(limited.map((item) => item.content)).toEqual([
    'Keep this instruction',
    expect.stringContaining('前序对话上下文压缩摘要'),
    expect.any(String),
    'Recent',
    'Reply',
    'Q',
  ])
  expect(send({ ...config, contextLength: 2048 })).toEqual(limited)
})

it('does not split a multi-message exchange or drop an intervening system instruction at the budget boundary', () => {
  const exchange = [
    message('user', '文'.repeat(2000), 'old'),
    message('assistant', 'First part', 'first'),
    message('system', 'Always keep', 'rules'),
    message('assistant', 'Second part', 'second'),
  ]
  const limited = buildChatCompletionPayload(
    exchange,
    { ...base, contextLength: 2048 },
    'Now'
  )
  expect(limited.messages).toEqual([
    { role: 'system', content: 'Always keep' },
    { role: 'user', content: expect.stringContaining('First part') },
    { role: 'assistant', content: expect.any(String) },
    { role: 'user', content: 'Now' },
  ])
  expect(limited.messages[1].content).toContain('Second part')
  expect(
    buildChatCompletionPayload(exchange, base, 'Now').messages
  ).toHaveLength(5)
})

it('enforces only a known window and the actual output request at the boundary', () => {
  const config = { ...base, contextLength: 4105 }
  const anthropic = { ...config, protocol: 'anthropic_messages' as const }
  expect(prepareChatCompletion([], anthropic, '文').exceedsWindow).toBe(false)
  expect(prepareChatCompletion([], anthropic, '文字').exceedsWindow).toBe(true)
  expect(prepareChatCompletion([], config, '文字').exceedsWindow).toBe(false)
  const explicit = {
    ...config,
    max_tokens: 4096,
    parameterEnabled: { ...base.parameterEnabled, max_tokens: true },
  }
  expect(prepareChatCompletion([], explicit, '文字').exceedsWindow).toBe(true)
  expect(
    prepareChatCompletion([], base, '文'.repeat(65_000)).exceedsWindow
  ).toBe(false)
})

it('keeps early decisions across 256K compaction without reviving excluded turns or stale edits', () => {
  const old = message('user', `项目代号：雾岛。${'海'.repeat(270_000)}。预算不得超过30元。`, 'start')
  const prior = [old, message('assistant', '已确认：只用湖蓝色。', 'done')]
  const request = (historyTurns: 0 | 1) =>
    buildChatCompletionPayload(prior, { ...base, historyTurns }, '继续')
  const summary = request(0).messages[0]
  expect(summary.role).toBe('user')
  expect(summary.content).toMatch(/雾岛.*30元.*湖蓝色/s)
  expect(summary.content.length).toBeLessThan(1900)
  expect(request(1).messages).toEqual([{ role: 'user', content: '继续' }])
  old.versions[0].content = '改为山城。'
  expect(JSON.stringify(request(0))).not.toContain('雾岛')
  expect(prepareChatCompletion([], base, '文'.repeat(256_001)).exceedsWindow).toBe(true)
})

it('uses 256K as the default, not a ceiling on a larger configured window', () => {
  const draft = '文'.repeat(270_000)
  expect(prepareChatCompletion([], base, draft).exceedsWindow).toBe(true)
  const large = { ...base, contextLength: 400_000 }
  const request = prepareChatCompletion([], large, draft)
  expect(request.exceedsWindow).toBe(false)
  expect(request.payload.messages).toEqual([{ role: 'user', content: draft }])
  const small = { ...base, contextLength: 128_000 }
  expect(
    prepareChatCompletion([], small, '文'.repeat(130_000)).exceedsWindow
  ).toBe(true)
})

it('never replays a blocked turn unless it is explicitly regenerated', () => {
  const messages = [
    message('user', 'not sent', 'input'),
    {
      ...message('assistant', 'local warning', 'warning'),
      status: MESSAGE_STATUS.ERROR,
      errorCode: LOCAL_CONTEXT_LIMIT,
    },
  ]
  expect(buildChatCompletionPayload(messages, base, 'new').messages).toEqual([
    { role: 'user', content: 'new' },
  ])
  const retry = createRegeneratedMessages(messages, 'warning')
  if (!retry) throw new Error('Expected the blocked turn to be editable')
  expect(buildChatCompletionPayload(retry, base).messages).toEqual([
    { role: 'user', content: 'not sent' },
  ])
})

it('keeps system instructions and the current attachment intact even when they alone exhaust the budget', () => {
  const attachment = {
    kind: 'text',
    name: 'large.txt',
    mediaType: 'text/plain',
    textContent: '今'.repeat(12_000),
  } satisfies ChatAttachment
  const messages = [
    message('system', 'Required', 'rules'),
    message('user', 'Old question', 'old'),
    message('assistant', 'Old answer', 'answer'),
    message('user', 'Read this', 'now'),
  ]
  const config = { ...base, contextLength: 4096 }
  const posted = buildChatCompletionPayload(
    messages,
    config,
    undefined,
    [attachment],
    new Map([['now', [attachment]]])
  )
  const preview = buildChatCompletionPayload(
    messages.slice(0, -1),
    config,
    'Read this',
    [attachment]
  )
  expect(posted.messages).toHaveLength(2)
  expect(posted).toEqual(preview)
  const result = prepareChatCompletion(messages, config, undefined, [
    attachment,
  ])
  expect(result.exceedsWindow).toBe(true)
  expect(result.payload).toEqual(preview)
  expect(result.payload).not.toHaveProperty('exceedsWindow')
  expect(posted.messages[0].content).toBe('Required')
  expect(posted.messages[1].content).toEqual([
    { type: 'text', text: 'Read this' },
    { type: 'text', text: expect.stringContaining(attachment.textContent) },
  ])
})
