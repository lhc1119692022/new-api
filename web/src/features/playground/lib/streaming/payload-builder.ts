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
import { LOCAL_CONTEXT_LIMIT, MESSAGE_STATUS } from '../../constants'
import type {
  ChatAttachment,
  ChatCompletionRequest,
  ChatCompletionMessage,
  Message,
  PlaygroundConfig,
} from '../../types'
import { buildFileOutputSystemInstruction } from '../message/message-file-utils'
import {
  buildMessageContent,
  formatMessageForAPI,
  isValidMessage,
} from '../message/message-utils'
import {
  isValidPlaygroundParameterValue,
  PLAYGROUND_PARAMETER_CONTROLS,
} from '../parameters/playground-parameters'
import { trimChatHistory } from './chat-context'

/** Previews retain the complete current turn, even when it cannot be sent. */
export function buildChatCompletionPayload(
  ...args: Parameters<typeof prepareChatCompletion>
): ChatCompletionRequest {
  return prepareChatCompletion(...args).payload
}

/** Keep local budget decisions out of every provider's wire payload. */
export function prepareChatCompletion(
  messages: Message[],
  config: PlaygroundConfig,
  draft?: string,
  attachments?: (string | ChatAttachment)[],
  sessionAttachmentsByKey?: ReadonlyMap<string, ChatAttachment[]>
) {
  // A locally blocked pair is editable, not previous model context. Editing
  // or regenerating it replaces the error with a fresh pending assistant.
  const blocked = (msg?: Message) =>
    msg?.from === 'assistant' &&
    msg.status === MESSAGE_STATUS.ERROR &&
    msg.errorCode === LOCAL_CONTEXT_LIMIT
  let processedMessages: ChatCompletionMessage[] = messages
    .filter((message, index) => {
      // A persisted aggregate has no per-turn provenance after reload.
      // An explicit history limit must never reintroduce an out-of-scope turn.
      if (config.historyTurns && message.historySummary) return false
      if (!isValidMessage(message) || blocked(message)) return false
      return message.from !== 'user' || !blocked(messages[index + 1])
    })
    .map((message) =>
      formatMessageForAPI(message, sessionAttachmentsByKey?.get(message.key))
    )
  if (draft?.trim() || (draft !== undefined && attachments?.length)) {
    processedMessages.push({
      role: 'user',
      content: attachments?.length
        ? buildMessageContent(draft ?? '', attachments)
        : (draft ?? ''),
    })
  }
  const current = processedMessages.at(-1)
  if (
    draft === undefined &&
    attachments?.length &&
    current?.role === 'user' &&
    typeof current.content === 'string'
  ) {
    current.content = buildMessageContent(current.content, attachments)
  }

  const fileOutputInstruction = buildFileOutputSystemInstruction(
    config.fileOutput ?? 'auto'
  )
  if (fileOutputInstruction && processedMessages.length > 0) {
    const systemIndex = processedMessages.findIndex(
      (message) => message.role === 'system'
    )
    if (systemIndex >= 0) {
      const existing = processedMessages[systemIndex]
      if (typeof existing.content === 'string') {
        processedMessages[systemIndex] = {
          ...existing,
          content: `${existing.content}\n\n${fileOutputInstruction}`,
        }
      } else {
        processedMessages[systemIndex] = {
          ...existing,
          content: [
            ...existing.content,
            { type: 'text', text: fileOutputInstruction },
          ],
        }
      }
    } else {
      processedMessages = [
        { role: 'system', content: fileOutputInstruction },
        ...processedMessages,
      ]
    }
  }

  const overrides = getChatParameterOverrides(config)
  const history = trimChatHistory(
    processedMessages,
    config,
    overrides.max_tokens
  )
  const payload: ChatCompletionRequest = {
    model: config.model,
    group: config.group,
    messages: history.messages,
    stream: config.stream,
    ...overrides,
    ...(config.reasoningSummary !== undefined && {
      reasoningSummary: config.reasoningSummary,
    }),
    ...(config.web_search
      ? { web_search_options: { search_context_size: 'medium' as const } }
      : {}),
  }
  return { payload, exceedsWindow: history.exceedsWindow }
}

export function getChatParameterOverrides(config: PlaygroundConfig) {
  const overrides: Pick<
    ChatCompletionRequest,
    keyof PlaygroundConfig['parameterEnabled'] | 'reasoning_effort'
  > = {}
  if (config.reasoning_effort) {
    overrides.reasoning_effort = config.reasoning_effort
  }
  for (const control of PLAYGROUND_PARAMETER_CONTROLS) {
    const value = config[control.key]
    if (
      config.parameterEnabled[control.key] &&
      isValidPlaygroundParameterValue(control, value)
    ) {
      overrides[control.key] = value
    }
  }

  return overrides
}
