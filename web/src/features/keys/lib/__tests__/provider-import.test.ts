import { describe, expect, it } from 'vitest'

import {
  buildCCSwitchURL,
  buildMagpieURL,
  magpieProtocols,
} from '../provider-import'

const provider = {
  name: '测试 & Demo + #1',
  serverAddress: 'https://gateway.example/proxy',
  apiKey: 'sk-test-only+&dummy=1#',
}

describe('CC Switch provider import', () => {
  it.each([
    ['claude', 'https://gateway.example/proxy'],
    ['codex', 'https://gateway.example/proxy/v1'],
    ['gemini', 'https://gateway.example/proxy'],
  ] as const)(
    'opens %s without requesting activation by default',
    (app, endpoint) => {
      const link = new URL(buildCCSwitchURL({ ...provider, app, models: {} }))

      expect(link.protocol).toBe('ccswitch:')
      expect(link.host).toBe('v1')
      expect(link.pathname).toBe('/import')
      expect(link.hash).toBe('')
      expect(Object.fromEntries(link.searchParams)).toEqual({
        resource: 'provider',
        app,
        name: provider.name,
        endpoint,
        apiKey: provider.apiKey,
        homepage: provider.serverAddress,
      })
    }
  )

  it('keeps the key dialog’s activation and filled model choices', () => {
    const link = new URL(
      buildCCSwitchURL({
        ...provider,
        app: 'claude',
        enabled: true,
        models: {
          model: 'primary/abc?extra=1&more',
          haikuModel: 'fast',
          sonnetModel: '',
          opusModel: 'large',
        },
      })
    )

    expect(link.searchParams.get('enabled')).toBe('true')
    expect(link.searchParams.get('model')).toBe('primary/abc?extra=1&more')
    expect(link.searchParams.get('haikuModel')).toBe('fast')
    expect(link.searchParams.get('opusModel')).toBe('large')
    expect(link.searchParams.has('sonnetModel')).toBe(false)
    expect(link.searchParams.has('more')).toBe(false)
  })

  it('does not let model fields change the destination or request activation', () => {
    const link = new URL(
      buildCCSwitchURL({
        ...provider,
        app: 'claude',
        models: { enabled: 'true', endpoint: 'https://other.example' },
      })
    )

    expect(link.searchParams.getAll('endpoint')).toEqual([
      provider.serverAddress,
    ])
    expect(link.searchParams.has('enabled')).toBe(false)
  })
})

it('keeps distinct Chat-only and native model routes when importing a Responses model', () => {
  const models = new Map([
    ['openai', 'chat-only'],
    ['openai-response', 'responses-only'],
    ['gemini', 'native'],
  ])
  const link = new URL(
    buildMagpieURL(
      { ...provider, serverAddress: `${provider.serverAddress}/v1beta/` },
      magpieProtocols(models)
    )
  )
  expect(link.searchParams.get('chat')).toBe('https://gateway.example/proxy/v1')
  expect(link.searchParams.get('responses')).toBe(
    'https://gateway.example/proxy/v1'
  )
  expect(link.searchParams.get('gemini')).toBe(
    'https://gateway.example/proxy/v1beta'
  )
  expect(link.searchParams.has('anthropic')).toBe(false)
})

it('hands Magpie its four protocol bases in a single native import', () => {
  const link = new URL(buildMagpieURL(provider))

  expect(link.protocol).toBe('magpie:')
  expect(link.host).toBe('import')
  expect(link.hash).toBe('')
  expect(Object.fromEntries(link.searchParams)).toEqual({
    name: provider.name,
    chat: 'https://gateway.example/proxy/v1',
    responses: 'https://gateway.example/proxy/v1',
    anthropic: 'https://gateway.example/proxy',
    gemini: 'https://gateway.example/proxy/v1beta',
    key: provider.apiKey,
  })
})
