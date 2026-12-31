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
import { ERROR_MESSAGES } from '../../constants'
import type { ChatCompletionChunk } from '../../types'
import {
  getChatReasoning,
  isVisibleOutput,
} from '../message/message-reasoning-utils'
import { normalizeErrorCode } from './request-error-utils'

const STREAM_DONE_MESSAGE = '[DONE]'
const STREAM_CLOSED_READY_STATE = 2

export type StreamUpdateType = 'reasoning' | 'content'

export type StreamMessageUpdate = {
  type: StreamUpdateType
  chunk: string
}

type StreamErrorPayload = {
  error?: {
    code?: unknown
    message?: string
  }
}

export type StreamErrorDetails = {
  errorCode?: string
  errorMessage: string
}

function formatHtmlStreamError(raw: string): string | null {
  const trimmed = raw.trim()
  if (
    !/^<!doctype\s+html\b/i.test(trimmed) &&
    !/^<html\b/i.test(trimmed) &&
    !/<\/html>\s*$/i.test(trimmed)
  ) {
    return null
  }

  const titleMatch = trimmed.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  const title = titleMatch?.[1]?.replaceAll(/\s+/g, ' ').trim()
  const rayMatch = trimmed.match(
    /Cloudflare\s+Ray\s+ID:\s*(?:<[^>]+>)*([a-z0-9]+)/i
  )
  const rayId = rayMatch?.[1]?.trim()

  if (title && rayId) {
    return `${title} (Ray ID: ${rayId})`
  }
  if (title) {
    return title
  }
  return ERROR_MESSAGES.API_REQUEST_ERROR
}

export function parseStreamErrorDetails(data?: string): StreamErrorDetails {
  const fallbackMessage = data || ERROR_MESSAGES.API_REQUEST_ERROR

  if (!data) {
    return { errorMessage: fallbackMessage }
  }

  try {
    const parsed = JSON.parse(data) as StreamErrorPayload

    if (!parsed?.error) {
      return { errorMessage: fallbackMessage }
    }

    return {
      errorCode: normalizeErrorCode(parsed.error.code),
      errorMessage: parsed.error.message || fallbackMessage,
    }
  } catch {
    return {
      errorMessage: formatHtmlStreamError(data) ?? fallbackMessage,
    }
  }
}

/** Refusals are visible assistant text, even when content is null or empty. */
export function getChatText(fields?: {
  content?: unknown
  refusal?: unknown
}): string {
  const content = typeof fields?.content === 'string' ? fields.content : ''
  if (content || typeof fields?.refusal !== 'string') return content
  return fields.refusal
}

export function parseStreamMessageUpdates(
  data: string | Record<string, unknown>,
  received: Record<StreamUpdateType, string> = { reasoning: '', content: '' }
): StreamMessageUpdate[] {
  const chunk = (
    typeof data === 'string' ? JSON.parse(data) : data
  ) as ChatCompletionChunk
  const choice = chunk.choices?.[0]
  if (!choice || !isVisibleOutput(chunk) || !isVisibleOutput(choice)) return []
  const delta = isVisibleOutput(choice.delta) ? choice.delta : undefined
  const full = isVisibleOutput(choice.message) ? choice.message : undefined
  const updates: StreamMessageUpdate[] = []
  // Repeated deltas are real text. Only the terminal message is cumulative.
  function append(type: StreamUpdateType, part?: string, snapshot?: string) {
    const next = typeof part === 'string' ? part : ''
    const prefix = received[type]
    const text =
      typeof snapshot === 'string' && snapshot.startsWith(prefix + next)
        ? snapshot.slice(prefix.length)
        : next
    if (text) updates.push({ type, chunk: text })
  }
  append('reasoning', getChatReasoning(delta), getChatReasoning(full))
  append('content', getChatText(delta), getChatText(full))
  return updates
}

export function isStreamDoneMessage(data: string): boolean {
  return data === STREAM_DONE_MESSAGE
}

export function isStreamClosedReadyState(readyState?: number): boolean {
  return readyState === STREAM_CLOSED_READY_STATE
}

export function getStreamReadyStateError(
  eventReadyState: number | undefined,
  source: unknown
): string | null {
  const status = (source as { status?: number }).status

  if (
    eventReadyState !== undefined &&
    eventReadyState >= STREAM_CLOSED_READY_STATE &&
    status !== undefined &&
    status !== 200
  ) {
    return `HTTP ${status}: ${ERROR_MESSAGES.CONNECTION_CLOSED}`
  }

  return null
}
