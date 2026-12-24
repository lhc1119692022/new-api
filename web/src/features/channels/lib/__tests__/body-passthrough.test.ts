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
import { expect, test } from 'vitest'

import { CHANNEL_TYPE_ADVANCED_CUSTOM } from '../advanced-custom'
import { CHANNEL_FORM_DEFAULT_VALUES, channelFormSchema } from '../channel-form'

const channel = {
  ...CHANNEL_FORM_DEFAULT_VALUES,
  name: 'Test channel',
  models: 'model-a',
  base_url: 'https://example.test',
  pass_through_body_enabled: true,
}

test.each([
  { model_mapping: '{"model-a":"model-b"}' },
  { param_override: '{"temperature":0}' },
  { param_override: '{"operations":[{"mode":"delete","path":"fast"}]}' },
  { system_prompt: 'Use this prompt' },
])(
  'raw body passthrough rejects %j but normal forwarding allows it',
  (rules) => {
    const values = { ...channel, ...rules }
    const result = channelFormSchema.safeParse(values)
    expect(result.error?.issues).toMatchObject([
      {
        path: ['pass_through_body_enabled'],
        message: expect.stringMatching(/passthrough/i),
      },
    ])
    expect(
      channelFormSchema.safeParse({
        ...values,
        pass_through_body_enabled: false,
      }).success
    ).toBe(true)
  }
)

test('empty rules and header overrides do not change the body', () => {
  expect(
    channelFormSchema.safeParse({
      ...channel,
      model_mapping: ' { } ',
      param_override: '{"operations":[]}',
      system_prompt: '',
      system_prompt_override: true,
      header_override: '{"*":true}',
      status_code_mapping: '{"500":"502"}',
    }).success
  ).toBe(true)
})

test('only effective model rewrites in the body block raw forwarding', () => {
  const values = { ...channel, model_mapping: '{"model-a":"model-b"}' }
  expect(channelFormSchema.safeParse({ ...values, type: 24 }).success).toBe(
    true
  )
  expect(
    channelFormSchema.safeParse({
      ...values,
      model_mapping: '{"model-a":"model-a","unused":""}',
    }).success
  ).toBe(true)
  expect(
    channelFormSchema.safeParse({
      ...values,
      type: CHANNEL_TYPE_ADVANCED_CUSTOM,
      advanced_custom: JSON.stringify({
        advanced_routes: [
          advancedRoute('/v1beta/models/{model}:generateContent', true),
          advancedRoute('/v1/chat/completions', false),
        ],
      }),
      pass_through_body_enabled: false,
    }).success
  ).toBe(true)
})

test('a nonempty override pipeline conflicts even when only its header operations are present', () => {
  const result = channelFormSchema.safeParse({
    ...channel,
    param_override:
      '{"operations":[{"mode":"pass_headers","value":["User-Agent"]}]}',
  })
  expect(result.error?.issues).toMatchObject([
    { path: ['pass_through_body_enabled'] },
  ])
})

test('malformed JSON keeps its own field error rather than throwing a passthrough conflict', () => {
  const result = channelFormSchema.safeParse({ ...channel, model_mapping: '{' })
  expect(result.error?.issues).toMatchObject([{ path: ['model_mapping'] }])
})

function advancedRoute(path: string, raw: boolean, converter = 'none') {
  return {
    incoming_path: path,
    upstream_path: path,
    converter,
    pass_through_body_enabled: raw,
  }
}

test.each(['/v1/audio/transcriptions', '/custom/upload', '/v1/realtime'])(
  'route passthrough skips %s and conflicts only on routes that process JSON bodies',
  (path) => {
    const values = {
      ...channel,
      type: CHANNEL_TYPE_ADVANCED_CUSTOM,
      model_mapping: '{"model-a":"model-b"}',
      pass_through_body_enabled: false,
    }
    const upload = advancedRoute(path, true)
    const validate = (raw: boolean) =>
      channelFormSchema.safeParse({
        ...values,
        advanced_custom: JSON.stringify({
          advanced_routes: [upload, advancedRoute('/v1/messages', raw)],
        }),
      })
    expect(validate(false).success).toBe(true)
    expect(validate(true).error?.issues).toMatchObject([
      { path: ['advanced_custom'] },
    ])
    expect(
      channelFormSchema.safeParse({
        ...values,
        pass_through_body_enabled: true,
        advanced_custom: JSON.stringify({ advanced_routes: [upload] }),
      }).success
    ).toBe(true)
  }
)

test('a required protocol converter conflicts with channel-level raw forwarding', () => {
  const values = {
    ...channel,
    type: CHANNEL_TYPE_ADVANCED_CUSTOM,
    advanced_custom: JSON.stringify({
      advanced_routes: [
        advancedRoute(
          '/v1/chat/completions',
          false,
          'openai_chat_completions_to_anthropic_messages'
        ),
      ],
    }),
  }
  expect(channelFormSchema.safeParse(values).error?.issues).toMatchObject([
    { path: ['pass_through_body_enabled'] },
  ])
  expect(
    channelFormSchema.safeParse({ ...values, pass_through_body_enabled: false })
      .success
  ).toBe(true)
})
