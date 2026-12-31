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
import type { ModelContract, ModelProtocol } from '@/lib/model-contract'

import { DEFAULT_NUMERIC_PARAMETERS } from '../../constants'
import {
  CHAT_REASONING_EFFORTS,
  type ChatApiProtocol,
  type ChatControls,
  type ChatCompletionMessage,
  type ChatCompletionRequest,
  type ContentPart,
  type ResolvedChatApiProtocol,
} from '../../types'
import {
  createVisibleTextFilter,
  getChatReasoning,
  isVisibleOutput,
} from '../message/message-reasoning-utils'
import { normalizeErrorCode } from './request-error-utils'
import {
  getChatText,
  isStreamDoneMessage,
  parseStreamErrorDetails,
  parseStreamMessageUpdates,
  type StreamErrorDetails,
  type StreamMessageUpdate,
} from './stream-utils'

const ANTHROPIC_API_VERSION = '2023-06-01'

export interface ChatApiProtocolOption {
  value: ChatApiProtocol
  labelKey: string
  endpointLabel?: string
}

export const CHAT_API_PROTOCOL_OPTIONS: readonly ChatApiProtocolOption[] = [
  {
    value: 'auto',
    labelKey: 'Default (Auto)',
  },
  {
    value: 'openai_chat',
    labelKey: 'OpenAI Chat',
    endpointLabel: '/v1/chat/completions',
  },
  {
    value: 'openai_responses',
    labelKey: 'OpenAI Responses',
    endpointLabel: '/v1/responses',
  },
  {
    value: 'anthropic_messages',
    labelKey: 'Anthropic Messages',
    endpointLabel: '/v1/messages',
  },
  {
    value: 'gemini_v1beta',
    labelKey: 'Google Gemini (v1beta)',
    endpointLabel: '/v1beta/models/{model}',
  },
] as const

export const RESOLVED_PROTOCOL_LABEL_KEYS: Record<
  ResolvedChatApiProtocol,
  string
> = {
  openai_chat: 'OpenAI Chat',
  openai_responses: 'OpenAI Responses',
  anthropic_messages: 'Anthropic Messages',
  gemini_v1beta: 'Google Gemini (v1beta)',
}

const CLAUDE_MODEL_PATTERN = /(^|[/:])claude\b/i
const OPENAI_RESPONSES_MODEL_PATTERN =
  /(^|[/:])(gpt-[56]($|[-._])|o[134]($|[-._])|codex\b)|codex/i
const GEMINI_MODEL_PATTERN = /(^|[/:])gemini\b/i

export function toChatProtocol(
  protocol?: ModelProtocol
): ResolvedChatApiProtocol | undefined {
  switch (protocol) {
    case 'chatCompletions':
      return 'openai_chat'
    case 'responses':
      return 'openai_responses'
    case 'messages':
      return 'anthropic_messages'
    case 'gemini':
      return 'gemini_v1beta'
  }
}

/** 当前协议的推理档位由实际线路决定，不沿用其他协议的默认值。 */
export function resolveContractChat(
  selected: ChatApiProtocol,
  model: string,
  endpoints?: readonly string[],
  contract?: ModelContract,
  controls?: ChatControls
) {
  const variants =
    contract?.variants.filter((item) => item.category === 'text') ?? []
  const protocols = [
    ...new Set(variants.flatMap((item) => toChatProtocol(item.protocol) ?? [])),
  ]
  const protocol: ChatApiProtocol =
    selected !== 'auto' && protocols.length && !protocols.includes(selected)
      ? 'auto'
      : selected
  const preferred = resolveChatApiProtocol(protocol, model, endpoints)
  const resolved =
    protocols.length && !protocols.includes(preferred)
      ? protocols[0]
      : preferred
  const matching = variants.filter(
    (item) => toChatProtocol(item.protocol) === resolved
  )
  if (!contract) return { protocol, resolved, protocols, controls }
  const declared = matching.filter((item) => item.group === matching[0]?.group)
  if (
    !declared.length ||
    matching.some((item) => !item.capabilities.efforts?.length)
  ) {
    return {
      protocol,
      resolved,
      protocols,
      controls: { ...controls, efforts: undefined, default_effort: undefined },
    }
  }
  const efforts = CHAT_REASONING_EFFORTS.filter((effort) =>
    declared.some((item) => item.capabilities.efforts?.includes(effort))
  )
  const firstDefault = declared[0].capabilities.default_effort
  const defaultEffort = efforts.find(
    (effort) =>
      firstDefault === effort &&
      declared.every((item) => item.capabilities.default_effort === effort)
  )
  return {
    protocol,
    resolved,
    protocols,
    controls: { ...controls, efforts, default_effort: defaultEffort },
  }
}

export function resolveChatApiProtocol(
  selected: ChatApiProtocol | undefined,
  model: string,
  supportedEndpointTypes?: readonly string[]
): ResolvedChatApiProtocol {
  if (selected && selected !== 'auto') {
    return selected
  }

  const normalized = model.trim().toLowerCase()
  const endpoints = new Set(
    (supportedEndpointTypes ?? []).map((item) => item.trim().toLowerCase())
  )

  if (CLAUDE_MODEL_PATTERN.test(normalized)) {
    return 'anthropic_messages'
  }
  if (OPENAI_RESPONSES_MODEL_PATTERN.test(normalized)) {
    return 'openai_responses'
  }
  if (GEMINI_MODEL_PATTERN.test(normalized)) {
    return 'gemini_v1beta'
  }

  if (
    endpoints.has('anthropic') &&
    !endpoints.has('openai') &&
    !endpoints.has('openai-response') &&
    !endpoints.has('gemini')
  ) {
    return 'anthropic_messages'
  }
  if (endpoints.has('openai-response') && !endpoints.has('openai')) {
    return 'openai_responses'
  }
  if (
    endpoints.has('gemini') &&
    !endpoints.has('openai') &&
    !endpoints.has('openai-response')
  ) {
    return 'gemini_v1beta'
  }

  return 'openai_chat'
}

export function getProtocolEndpointPath(
  protocol: ResolvedChatApiProtocol,
  model: string,
  stream: boolean
): string {
  switch (protocol) {
    case 'openai_responses':
      return '/v1/responses'
    case 'anthropic_messages':
      return '/v1/messages'
    case 'gemini_v1beta': {
      const encodedModel = encodeURIComponent(model.trim() || '{model}')
      return stream
        ? `/v1beta/models/${encodedModel}:streamGenerateContent?alt=sse`
        : `/v1beta/models/${encodedModel}:generateContent`
    }
    case 'openai_chat':
    default:
      return '/v1/chat/completions'
  }
}

export function getProtocolRequestHeaders(
  protocol: ResolvedChatApiProtocol,
  apiKey: string
): Record<string, string> {
  switch (protocol) {
    case 'anthropic_messages':
      return {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': ANTHROPIC_API_VERSION,
      }
    case 'gemini_v1beta':
      return {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      }
    case 'openai_responses':
    case 'openai_chat':
    default:
      return {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      }
  }
}

export function getProtocolPreviewHeaders(
  protocol: ResolvedChatApiProtocol
): Record<string, string> {
  switch (protocol) {
    case 'anthropic_messages':
      return {
        'Content-Type': 'application/json',
        'x-api-key': '$MAGIROUTER_API_KEY',
        'anthropic-version': ANTHROPIC_API_VERSION,
      }
    case 'gemini_v1beta':
      return {
        'Content-Type': 'application/json',
        'x-goog-api-key': '$MAGIROUTER_API_KEY',
      }
    case 'openai_responses':
    case 'openai_chat':
    default:
      return {
        'Content-Type': 'application/json',
        Authorization: 'Bearer $MAGIROUTER_API_KEY',
      }
  }
}

function extractTextFromContent(content: string | ContentPart[]): string {
  if (typeof content === 'string') {
    return content
  }
  return content
    .filter((part) => part.type === 'text' && part.text)
    .map((part) => part.text ?? '')
    .join('\n')
}

function splitSystemMessages(messages: ChatCompletionMessage[]): {
  systemText: string
  conversation: ChatCompletionMessage[]
} {
  const systemParts: string[] = []
  const conversation: ChatCompletionMessage[] = []
  for (const message of messages) {
    if (message.role === 'system') {
      const text = extractTextFromContent(message.content).trim()
      if (text) systemParts.push(text)
    } else {
      conversation.push(message)
    }
  }
  return { systemText: systemParts.join('\n\n'), conversation }
}

function parseDataUrl(url: string): { mimeType: string; data: string } | null {
  const match = url.match(/^data:([^;]+);base64,(.+)$/i)
  if (!match) return null
  return { mimeType: match[1], data: match[2] }
}

type ReasoningPolicy = Pick<
  ChatCompletionRequest,
  'reasoning_effort' | 'reasoningSummary'
>

function hideReasoning(policy: ReasoningPolicy): boolean {
  return policy.reasoning_effort === 'none' || policy.reasoningSummary === false
}

function requestReasoningSummary(policy: ReasoningPolicy): boolean {
  return (
    !hideReasoning(policy) &&
    (policy.reasoningSummary === true || !!policy.reasoning_effort)
  )
}

function buildOpenAIResponsesBody(
  payload: ChatCompletionRequest
): Record<string, unknown> {
  const { systemText, conversation } = splitSystemMessages(payload.messages)
  const input = conversation.map((message) => {
    if (typeof message.content === 'string') {
      return { role: message.role, content: message.content }
    }
    const parts = message.content
      .map((part) => {
        if (part.type === 'text') {
          return {
            type: message.role === 'assistant' ? 'output_text' : 'input_text',
            text: part.text ?? '',
          }
        }
        if (part.type === 'image_url' && part.image_url?.url) {
          return {
            type: 'input_image',
            image_url: part.image_url.url,
          }
        }
        if (part.type === 'file' && part.file?.file_data) {
          return {
            type: 'input_file',
            ...(part.file.filename ? { filename: part.file.filename } : {}),
            file_data: part.file.file_data,
          }
        }
        return null
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
    return { role: message.role, content: parts }
  })

  const body: Record<string, unknown> = {
    model: payload.model,
    input,
    stream: payload.stream,
  }
  if (systemText) {
    body.instructions = systemText
  }
  if (payload.temperature !== undefined) {
    body.temperature = payload.temperature
  }
  if (payload.top_p !== undefined) {
    body.top_p = payload.top_p
  }
  if (payload.max_tokens !== undefined) {
    body.max_output_tokens = payload.max_tokens
  }
  const summary = requestReasoningSummary(payload)
  if (payload.reasoning_effort || summary) {
    body.reasoning = {
      ...(payload.reasoning_effort && { effort: payload.reasoning_effort }),
      ...(summary && { summary: 'auto' }),
    }
  }
  if (payload.web_search_options) {
    body.tools = [{ type: 'web_search_preview' }]
  }
  return body
}

function buildAnthropicMessagesBody(
  payload: ChatCompletionRequest
): Record<string, unknown> {
  const { systemText, conversation } = splitSystemMessages(payload.messages)
  const messages = conversation.map((message) => {
    if (typeof message.content === 'string') {
      return { role: message.role, content: message.content }
    }
    const blocks = message.content
      .map((part) => {
        if (part.type === 'text') {
          return { type: 'text', text: part.text ?? '' }
        }
        if (part.type === 'image_url' && part.image_url?.url) {
          const parsed = parseDataUrl(part.image_url.url)
          if (parsed) {
            return {
              type: 'image',
              source: {
                type: 'base64',
                media_type: parsed.mimeType,
                data: parsed.data,
              },
            }
          }
          return {
            type: 'image',
            source: {
              type: 'url',
              url: part.image_url.url,
            },
          }
        }
        if (part.type === 'file' && part.file?.file_data) {
          const parsed = parseDataUrl(part.file.file_data)
          if (parsed) {
            return {
              type: 'document',
              source: {
                type: 'base64',
                media_type: parsed.mimeType,
                data: parsed.data,
              },
            }
          }
        }
        return null
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
    return { role: message.role, content: blocks }
  })

  const body: Record<string, unknown> = {
    model: payload.model,
    max_tokens: payload.max_tokens ?? DEFAULT_NUMERIC_PARAMETERS.max_tokens,
    messages,
    stream: payload.stream,
  }
  if (systemText) {
    body.system = systemText
  }
  if (payload.temperature !== undefined) {
    body.temperature = payload.temperature
  }
  if (payload.top_p !== undefined) {
    body.top_p = payload.top_p
  }
  if (payload.reasoning_effort && payload.reasoning_effort !== 'none') {
    body.output_config = { effort: payload.reasoning_effort }
  }
  if (payload.web_search_options) {
    body.tools = [{ type: 'web_search_20250305', name: 'web_search' }]
  }
  return body
}

function buildGeminiV1BetaBody(
  payload: ChatCompletionRequest
): Record<string, unknown> {
  const { systemText, conversation } = splitSystemMessages(payload.messages)
  const contents = conversation.map((message) => {
    const role = message.role === 'assistant' ? 'model' : 'user'
    if (typeof message.content === 'string') {
      return { role, parts: [{ text: message.content }] }
    }
    const parts = message.content
      .map((part) => {
        if (part.type === 'text') {
          return { text: part.text ?? '' }
        }
        if (part.type === 'image_url' && part.image_url?.url) {
          const parsed = parseDataUrl(part.image_url.url)
          if (parsed) {
            return {
              inlineData: {
                mimeType: parsed.mimeType,
                data: parsed.data,
              },
            }
          }
          return {
            fileData: {
              fileUri: part.image_url.url,
            },
          }
        }
        if (part.type === 'file' && part.file?.file_data) {
          const parsed = parseDataUrl(part.file.file_data)
          if (parsed) {
            return {
              inlineData: {
                mimeType: parsed.mimeType,
                data: parsed.data,
              },
            }
          }
        }
        return null
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
    return { role, parts }
  })

  const body: Record<string, unknown> = { contents }
  if (systemText) {
    body.systemInstruction = { parts: [{ text: systemText }] }
  }

  const generationConfig: Record<string, unknown> = {}
  if (payload.temperature !== undefined) {
    generationConfig.temperature = payload.temperature
  }
  if (payload.top_p !== undefined) {
    generationConfig.topP = payload.top_p
  }
  if (payload.max_tokens !== undefined) {
    generationConfig.maxOutputTokens = payload.max_tokens
  }
  if (payload.seed !== undefined) {
    generationConfig.seed = payload.seed
  }
  const summary = requestReasoningSummary(payload)
  if (payload.reasoning_effort === 'none') {
    generationConfig.thinkingConfig = { thinkingBudget: 0 }
  } else if (payload.reasoning_effort || summary) {
    generationConfig.thinkingConfig = {
      ...(summary && { includeThoughts: true }),
      ...(payload.reasoning_effort && {
        thinkingLevel: payload.reasoning_effort.toUpperCase(),
      }),
    }
  }
  if (Object.keys(generationConfig).length > 0) {
    body.generationConfig = generationConfig
  }
  if (payload.web_search_options) {
    body.tools = [{ googleSearch: {} }]
  }
  return body
}

export function buildProtocolRequestBody(
  protocol: ResolvedChatApiProtocol,
  payload: ChatCompletionRequest
): Record<string, unknown> | ChatCompletionRequest {
  switch (protocol) {
    case 'openai_responses':
      return buildOpenAIResponsesBody(payload)
    case 'anthropic_messages':
      return buildAnthropicMessagesBody(payload)
    case 'gemini_v1beta':
      return buildGeminiV1BetaBody(payload)
    case 'openai_chat':
    default: {
      if (payload.reasoningSummary === undefined) return payload
      const { reasoningSummary: _local, ...body } = payload
      return body
    }
  }
}

export function getProtocolStreamEventNames(
  protocol: ResolvedChatApiProtocol
): readonly string[] {
  switch (protocol) {
    case 'openai_responses':
      return [
        'message',
        'response.output_text.delta',
        'response.text.delta',
        'response.refusal.delta',
        'response.refusal.done',
        'response.content_part.added',
        'response.output_item.added',
        'response.output_item.done',
        'response.reasoning_summary_part.added',
        'response.reasoning_summary_text.delta',
        'response.reasoning_summary_text.done',
        'response.reasoning_summary_part.done',
        'response.completed',
        'response.done',
        'response.incomplete',
        'response.failed',
      ]
    case 'anthropic_messages':
      return [
        'message',
        'content_block_start',
        'content_block_delta',
        'message_stop',
      ]
    case 'gemini_v1beta':
    case 'openai_chat':
    default:
      return ['message']
  }
}

export interface ProtocolStreamEventResult {
  updates: StreamMessageUpdate[]
  done?: boolean
  error?: StreamErrorDetails
}

function extractResponsesOutputUpdates(
  responseObject: Record<string, unknown>,
  suppressed?: Set<unknown>
): StreamMessageUpdate[] {
  const updates: StreamMessageUpdate[] = []
  if (!isVisibleOutput(responseObject)) return updates
  const output = responseObject.output
  let hasMessage = false
  if (Array.isArray(output)) {
    for (const [index, item] of output.entries()) {
      if (!item || typeof item !== 'object') continue
      const entry = item as Record<string, unknown>
      if (entry.type === 'message') hasMessage = true
      if (
        !isVisibleOutput(entry) ||
        suppressed?.has(entry.id) ||
        suppressed?.has(`${entry.type}:${entry.output_index ?? index}`)
      ) {
        continue
      }
      // Only reasoning.summary is public. Raw reasoning content, tool state,
      // encrypted data and token counts are not user-facing text.
      const summary = entry.type === 'reasoning'
      if (!summary && entry.type !== 'message') continue
      const parts = summary ? entry.summary : entry.content
      if (!Array.isArray(parts)) continue
      for (const part of parts) {
        if (!part || typeof part !== 'object' || !isVisibleOutput(part)) {
          continue
        }
        if (!summary && part.type === 'refusal') {
          if (typeof part.refusal === 'string' && part.refusal) {
            updates.push({ type: 'content', chunk: part.refusal })
          }
          continue
        }
        const { type, text } = part as { type?: string; text?: unknown }
        if (
          type !== undefined &&
          type !== (summary ? 'summary_text' : 'output_text')
        ) {
          continue
        }
        if (typeof text === 'string' && text) {
          updates.push({ type: summary ? 'reasoning' : 'content', chunk: text })
        }
      }
    }
  }
  if (
    !hasMessage &&
    !suppressed?.has('hidden-message') &&
    typeof responseObject.output_text === 'string' &&
    responseObject.output_text
  ) {
    updates.push({ type: 'content', chunk: responseObject.output_text })
  }
  return updates
}

function parseGeminiCandidatesUpdates(
  parsed: Record<string, unknown>
): StreamMessageUpdate[] {
  const updates: StreamMessageUpdate[] = []
  const candidates = parsed.candidates
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return updates
  }
  const first = candidates[0] as {
    content?: { parts?: Array<{ text?: unknown; thought?: unknown }> }
  }
  const parts = first?.content?.parts
  if (
    !Array.isArray(parts) ||
    !isVisibleOutput(parsed) ||
    !isVisibleOutput(first) ||
    !isVisibleOutput(first?.content)
  ) {
    return updates
  }
  for (const part of parts) {
    if (
      !part ||
      !isVisibleOutput(part) ||
      typeof part.text !== 'string' ||
      !part.text
    ) {
      continue
    }
    updates.push({
      type: part.thought === true ? 'reasoning' : 'content',
      chunk: part.text,
    })
  }
  return updates
}

type ResponsesText = Record<StreamMessageUpdate['type'], string>

// A final snapshot is cumulative, unlike true deltas (which may legitimately repeat).
function missingResponsesText(
  response: unknown,
  received: ResponsesText,
  suppressed?: Set<unknown>
): StreamMessageUpdate[] {
  if (!response || typeof response !== 'object') return []
  const snapshot = { reasoning: '', content: '' }
  for (const update of extractResponsesOutputUpdates(
    response as Record<string, unknown>,
    suppressed
  )) {
    snapshot[update.type] += update.chunk
  }
  const updates: StreamMessageUpdate[] = []
  for (const type of ['reasoning', 'content'] as const) {
    const text = snapshot[type]
    const prefix = received[type]
    if (text.length > prefix.length && text.startsWith(prefix)) {
      updates.push({ type, chunk: text.slice(prefix.length) })
    }
  }
  return updates
}

export function parseProtocolStreamEvent(
  protocol: ResolvedChatApiProtocol,
  eventType: string,
  data: string,
  received: ResponsesText = { reasoning: '', content: '' },
  suppressed = new Set<unknown>(),
  receivedParts = new Map<string, string>()
): ProtocolStreamEventResult {
  if (isStreamDoneMessage(data)) {
    return { updates: [], done: true }
  }

  const parsed = JSON.parse(data) as Record<string, unknown>
  if (parsed?.error) {
    return { updates: [], error: parseStreamErrorDetails(data) }
  }

  if (protocol === 'openai_chat') {
    return { updates: parseStreamMessageUpdates(parsed, received) }
  }

  const resolvedEventType =
    typeof parsed.type === 'string' && parsed.type ? parsed.type : eventType

  if (protocol === 'openai_responses') {
    const item = parsed.item as Record<string, unknown> | undefined
    const part = parsed.part as Record<string, unknown> | undefined
    const index = parsed.output_index ?? 0
    const id = parsed.item_id ?? item?.id
    const kind =
      item?.type ??
      (resolvedEventType.startsWith('response.reasoning_')
        ? 'reasoning'
        : 'message')
    const key = `${kind}:${index}`
    // Later deltas often carry only the parent id or position. Positions may
    // be reused by another kind in a compact terminal response.
    if (!isVisibleOutput(item) || !isVisibleOutput(part)) {
      if (id !== undefined) suppressed.add(id)
      suppressed.add(key)
      if (kind === 'message') suppressed.add('hidden-message')
    }
    const terminal = [
      'response.completed',
      'response.done',
      'response.incomplete',
      'response.failed',
    ].includes(resolvedEventType)
    if (
      !terminal &&
      (!isVisibleOutput(parsed) || suppressed.has(id) || suppressed.has(key))
    ) {
      return { updates: [] }
    }
    const segment = `${index}:${parsed.summary_index ?? 0}`
    switch (resolvedEventType) {
      case 'response.output_text.delta':
      case 'response.text.delta':
        return {
          updates:
            typeof parsed.delta === 'string' && parsed.delta
              ? [{ type: 'content', chunk: parsed.delta }]
              : [],
        }
      case 'response.refusal.delta':
      case 'response.refusal.done': {
        // The done event is cumulative per content part, not per response.
        const slot = `refusal:${index}:${parsed.content_index ?? 0}`
        const prefix = receivedParts.get(slot) ?? ''
        const done = resolvedEventType === 'response.refusal.done'
        const text = done ? parsed.refusal : parsed.delta
        if (typeof text !== 'string' || (done && !text.startsWith(prefix))) {
          return { updates: [] }
        }
        const chunk = done ? text.slice(prefix.length) : text
        if (!chunk) return { updates: [] }
        receivedParts.set(slot, prefix + chunk)
        return { updates: [{ type: 'content', chunk }] }
      }
      case 'response.reasoning_summary_text.delta': {
        const chunk = typeof parsed.delta === 'string' ? parsed.delta : ''
        if (chunk) {
          receivedParts.set(segment, (receivedParts.get(segment) ?? '') + chunk)
        }
        return { updates: chunk ? [{ type: 'reasoning', chunk }] : [] }
      }
      case 'response.reasoning_summary_text.done':
      case 'response.reasoning_summary_part.done':
      case 'response.output_item.done': {
        const values =
          item?.type === 'reasoning' && Array.isArray(item.summary)
            ? item.summary
            : [part ?? { type: 'summary_text', text: parsed.text }]
        const updates: StreamMessageUpdate[] = []
        for (const [i, value] of values.entries()) {
          if (
            !value ||
            !isVisibleOutput(value) ||
            value.type !== 'summary_text' ||
            typeof value.text !== 'string'
          ) {
            continue
          }
          const slot = item ? `${index}:${i}` : segment
          const prefix = receivedParts.get(slot) ?? ''
          if (
            value.text.length <= prefix.length ||
            !value.text.startsWith(prefix)
          ) {
            continue
          }
          receivedParts.set(slot, value.text)
          updates.push({
            type: 'reasoning',
            chunk: value.text.slice(prefix.length),
          })
        }
        return { updates }
      }
      case 'response.completed':
      case 'response.done':
      case 'response.incomplete':
        return {
          updates: isVisibleOutput(parsed)
            ? missingResponsesText(parsed.response, received, suppressed)
            : [],
          done: true,
        }
      case 'response.failed': {
        const failedResponse = parsed.response as
          | { error?: { code?: unknown; message?: string } }
          | undefined
        return {
          updates: [],
          error: {
            errorCode: normalizeErrorCode(failedResponse?.error?.code),
            errorMessage:
              failedResponse?.error?.message ||
              parseStreamErrorDetails().errorMessage,
          },
        }
      }
      default:
        return { updates: [] }
    }
  }

  if (protocol === 'anthropic_messages') {
    if (resolvedEventType === 'message_stop') {
      return { updates: [], done: true }
    }
    if (!isVisibleOutput(parsed.content_block)) {
      suppressed.add(parsed.index ?? 0)
    }
    if (
      !isVisibleOutput(parsed) ||
      !isVisibleOutput(parsed.delta) ||
      suppressed.has(parsed.index ?? 0)
    ) {
      return { updates: [] }
    }
    if (resolvedEventType === 'content_block_delta') {
      const delta = parsed.delta as
        | { type?: string; text?: string; thinking?: string }
        | undefined
      if (
        delta?.type === 'text_delta' &&
        typeof delta.text === 'string' &&
        delta.text
      ) {
        return { updates: [{ type: 'content', chunk: delta.text }] }
      }
      if (
        delta?.type === 'thinking_delta' &&
        typeof delta.thinking === 'string' &&
        delta.thinking
      ) {
        return { updates: [{ type: 'reasoning', chunk: delta.thinking }] }
      }
      return { updates: [] }
    }
    if (resolvedEventType === 'content_block_start') {
      const block = parsed.content_block as
        | { type?: string; text?: string; thinking?: string }
        | undefined
      if (
        block?.type === 'text' &&
        typeof block.text === 'string' &&
        block.text
      ) {
        return { updates: [{ type: 'content', chunk: block.text }] }
      }
      if (
        block?.type === 'thinking' &&
        typeof block.thinking === 'string' &&
        block.thinking
      ) {
        return { updates: [{ type: 'reasoning', chunk: block.thinking }] }
      }
      return { updates: [] }
    }
    return { updates: [] }
  }

  // gemini_v1beta
  return { updates: parseGeminiCandidatesUpdates(parsed) }
}

/** Keep all decoder state scoped to one request, including pending UI flushes. */
export function createProtocolStreamDecoder(
  protocol: ResolvedChatApiProtocol,
  policy: ReasoningPolicy
) {
  const received = { reasoning: '', content: '' }
  const suppressed = new Set<unknown>()
  const receivedParts = new Map<string, string>()
  const hidden = hideReasoning(policy)
  const stripThinking = hidden || protocol === 'openai_responses'
  const filter = createVisibleTextFilter()
  let hasAnswer = false
  return {
    parse(event: string, data: string): ProtocolStreamEventResult {
      const parsed = parseProtocolStreamEvent(
        protocol,
        event,
        data,
        received,
        suppressed,
        receivedParts
      )
      const updates: StreamMessageUpdate[] = []
      for (const { type, chunk } of parsed.updates) {
        if (type === 'reasoning' && hidden) continue
        if (protocol === 'openai_responses' || protocol === 'openai_chat') {
          received[type] += chunk
        }
        // Inline thinking can span frames. Count only public text, even when
        // the UI also receives the original tags for its reasoning panel.
        let output = chunk
        if (type === 'content' && (stripThinking || !hasAnswer)) {
          const visible = filter(chunk)
          if (visible.trim()) hasAnswer = true
          if (stripThinking) output = visible
        }
        if (output) updates.push({ type, chunk: output })
      }
      return { ...parsed, updates }
    },
    finish() {
      const tail = filter('', true)
      if (tail.trim()) hasAnswer = true
      return stripThinking ? tail : undefined
    },
    get hasAnswer() {
      return hasAnswer
    },
  }
}

export interface ExtractedNonStreamResult {
  content: string
  reasoning?: string
}

export function extractProtocolNonStreamResult(
  protocol: ResolvedChatApiProtocol,
  response: unknown,
  policy: ReasoningPolicy = {}
): ExtractedNonStreamResult | null {
  const result = extractProtocolOutput(protocol, response)
  if (!result) return null
  const hidden = hideReasoning(policy)
  if (hidden || protocol === 'openai_responses') {
    const content = createVisibleTextFilter()(result.content, true)
    return hidden ? { content } : { ...result, content }
  }
  return result
}

function extractProtocolOutput(
  protocol: ResolvedChatApiProtocol,
  response: unknown
): ExtractedNonStreamResult | null {
  if (!response || typeof response !== 'object') {
    return null
  }
  const data = response as Record<string, unknown>
  if (!isVisibleOutput(data)) return null

  if (protocol === 'openai_chat') {
    const choices = data.choices as
      | Array<{
          message?: {
            content?: string | null
            refusal?: string | null
            reasoning_content?: string | null
            reasoning?: string | null
          }
        }>
      | undefined
    const choice = choices?.[0]
    if (
      !choice ||
      !isVisibleOutput(choice) ||
      !isVisibleOutput(choice.message)
    ) {
      return null
    }
    return {
      content: getChatText(choice.message),
      reasoning: getChatReasoning(choice.message),
    }
  }

  if (protocol === 'openai_responses') {
    const updates = extractResponsesOutputUpdates(data)
    if (updates.length === 0) return null
    const content = updates
      .filter((item) => item.type === 'content')
      .map((item) => item.chunk)
      .join('')
    const reasoning = updates
      .filter((item) => item.type === 'reasoning')
      .map((item) => item.chunk)
      .join('')
    return {
      content,
      reasoning: reasoning || undefined,
    }
  }

  if (protocol === 'anthropic_messages') {
    const contentBlocks = data.content
    if (!Array.isArray(contentBlocks) || contentBlocks.length === 0) {
      return null
    }
    const textParts: string[] = []
    const reasoningParts: string[] = []
    for (const block of contentBlocks) {
      if (!block || typeof block !== 'object' || !isVisibleOutput(block)) {
        continue
      }
      const entry = block as {
        type?: string
        text?: string
        thinking?: string
      }
      if (
        entry.type === 'text' &&
        typeof entry.text === 'string' &&
        entry.text
      ) {
        textParts.push(entry.text)
      } else if (
        entry.type === 'thinking' &&
        typeof entry.thinking === 'string' &&
        entry.thinking
      ) {
        reasoningParts.push(entry.thinking)
      }
    }
    return {
      content: textParts.join(''),
      reasoning: reasoningParts.length ? reasoningParts.join('') : undefined,
    }
  }

  // gemini_v1beta
  const updates = parseGeminiCandidatesUpdates(data)
  if (updates.length === 0) return null
  const content = updates
    .filter((item) => item.type === 'content')
    .map((item) => item.chunk)
    .join('')
  const reasoning = updates
    .filter((item) => item.type === 'reasoning')
    .map((item) => item.chunk)
    .join('')
  return {
    content,
    reasoning: reasoning || undefined,
  }
}
