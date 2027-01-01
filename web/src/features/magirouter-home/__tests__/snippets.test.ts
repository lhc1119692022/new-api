import { expect, it } from 'vitest'

import { buildSnippet, modelProtocols, resolveProtocol } from '../lib/snippets'

it('chooses the Responses request body regardless of the order of the two supported APIs', () => {
  const options = modelProtocols(undefined, [
    'openai',
    'openai-response',
  ]).reverse()
  const automatic = resolveProtocol(options)
  expect(automatic?.value).toBe('responses')
  const base = 'https://relay.example/gateway/v1/'
  const curl = buildSnippet('curl', base, 'fixture', automatic?.value)
  expect(curl).toContain('https://relay.example/gateway/v1/responses')
  expect(curl).toContain('"input": "Hello"')
  expect(curl).not.toContain('"messages"')
  for (const language of ['node', 'python'] as const) {
    expect(buildSnippet(language, base, 'fixture')).toContain(
      'client.responses.create('
    )
    const explicit = resolveProtocol(options, 'chat')
    expect(buildSnippet(language, base, 'fixture', explicit?.value)).toContain(
      'client.chat.completions.create('
    )
  }
})

it('never substitutes Responses when only Chat or no supported endpoint is available', () => {
  const chat = resolveProtocol(
    modelProtocols(undefined, ['openai']),
    'responses'
  )
  expect(chat?.value).toBe('chat')
  expect(
    buildSnippet(
      'curl',
      'https://relay.example/v1/responses',
      'fixture',
      chat?.value
    )
  ).toContain('https://relay.example/v1/chat/completions')
  expect(
    resolveProtocol(modelProtocols(undefined, ['image-generation']))
  ).toBeUndefined()
})
