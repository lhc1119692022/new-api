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
import type { ModelContract } from '@/lib/model-contract'

// Message types
export type MessageRole = 'user' | 'assistant' | 'system'

export const CHAT_REASONING_EFFORTS = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
] as const
export type ChatReasoningEffort = (typeof CHAT_REASONING_EFFORTS)[number]
export const CHAT_HISTORY_TURNS = [0, 1, 4, 12] as const

export const CHAT_API_PROTOCOLS = [
  'auto',
  'openai_chat',
  'openai_responses',
  'anthropic_messages',
  'gemini_v1beta',
] as const
export type ChatApiProtocol = (typeof CHAT_API_PROTOCOLS)[number]
export type ResolvedChatApiProtocol = Exclude<ChatApiProtocol, 'auto'>

export const CHAT_FILE_OUTPUT_FORMATS = [
  'off',
  'auto',
  'md',
  'json',
  'csv',
  'html',
  'txt',
  'code',
] as const
export type ChatFileOutputFormat = (typeof CHAT_FILE_OUTPUT_FORMATS)[number]

export type ChatAttachmentKind = 'image' | 'pdf' | 'text'

export interface MessageAttachment {
  name: string
  mediaType: string
  kind: ChatAttachmentKind
  size?: number
}

export interface ChatAttachment extends MessageAttachment {
  url?: string
  textContent?: string
}

export type MessageStatus = 'loading' | 'streaming' | 'complete' | 'error'

export type PlaygroundMessageLayoutMode = 'alternating' | 'left'

export interface MessageVersion {
  id: string
  content: string
}

export interface Message {
  key: string
  from: MessageRole
  versions: MessageVersion[]
  attachments?: MessageAttachment[]
  createdAt?: number
  startedAt?: number
  completedAt?: number
  durationMs?: number
  sources?: { href: string; title: string }[]
  reasoning?: {
    content: string
    duration: number
    startedAt?: number
    completedAt?: number
    durationMs?: number
  }
  isReasoningStreaming?: boolean
  isReasoningComplete?: boolean
  isContentComplete?: boolean
  status?: MessageStatus
  errorCode?: string | null
  /** A local storage summary can span more turns than a later explicit limit. */
  historySummary?: boolean
}

// API payload types
export interface ChatCompletionMessage {
  role: MessageRole
  content: string | ContentPart[]
}

export interface ContentPart {
  type: 'text' | 'image_url' | 'file'
  text?: string
  image_url?: {
    url: string
  }
  file?: {
    filename?: string
    file_data?: string
  }
}

export interface ChatCompletionRequest {
  model: string
  reasoning_effort?: ChatReasoningEffort
  /** Local visibility/request policy, never a Chat Completions wire field. */
  reasoningSummary?: boolean
  web_search_options?: {
    search_context_size?: 'low' | 'medium' | 'high'
  }
  group?: string
  messages: ChatCompletionMessage[]
  stream: boolean
  temperature?: number
  top_p?: number
  max_tokens?: number
  frequency_penalty?: number
  presence_penalty?: number
  seed?: number
}

export interface ChatCompletionChunk {
  id: string
  object: string
  created: number
  model: string
  choices: Array<{
    index: number
    delta?: {
      role?: MessageRole
      content?: string | null
      refusal?: string | null
      reasoning_summary?: string | null
      reasoning_content?: string | null
      reasoning?: string | null
    }
    message?: ChatCompletionChunk['choices'][number]['delta']
    finish_reason: string | null
  }>
}

export interface ChatCompletionResponse {
  id: string
  object: string
  created: number
  model: string
  choices: Array<{
    index: number
    message: {
      role: MessageRole
      content: string
      reasoning_content?: string | null
      reasoning?: string | null
    }
    finish_reason: string
  }>
  usage?: {
    prompt_tokens: number
    completion_tokens: number
    total_tokens: number
  }
}

// Configuration types
export interface PlaygroundConfig {
  model: string
  protocol: ChatApiProtocol
  reasoning_effort: ChatReasoningEffort | ''
  reasoningSummary?: boolean
  web_search: boolean
  fileOutput: ChatFileOutputFormat
  historyTurns: (typeof CHAT_HISTORY_TURNS)[number]
  /** Runtime catalog limit; not a saved override or a wire parameter. */
  contextLength?: number
  parameterEnabled: ParameterEnabled
  group: string
  temperature: number | null
  top_p: number | null
  max_tokens: number | null
  frequency_penalty: number | null
  presence_penalty: number | null
  seed: number | null
  stream: boolean
}

export interface ParameterEnabled {
  temperature: boolean
  top_p: boolean
  max_tokens: boolean
  frequency_penalty: boolean
  presence_penalty: boolean
  seed: boolean
}

// Model and group options
export interface ModelOption {
  label: string
  value: string
  chatControls?: ChatControls
  modelContract?: ModelContract
  modelLimitNames?: string[]
}

export interface ChatControls {
  image_input?: boolean
  web_search?: boolean
  fields?: (keyof ParameterEnabled)[]
  efforts?: ChatReasoningEffort[]
  default_effort?: ChatReasoningEffort
  sampling?: 'always' | 'none_only'
}

export interface GroupOption {
  label: string
  value: string
  ratio: number | string
  desc?: string
}
