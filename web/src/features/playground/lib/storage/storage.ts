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
import type { z } from 'zod'

import { historySummaryPair, summarizeHistory } from '@/lib/context-summary'
import { useAuthStore } from '@/stores/auth-store'

import {
  LOCAL_CONTEXT_LIMIT,
  MAX_INDEPENDENT_IMAGES,
  MESSAGE_STATUS,
  STORAGE_KEYS,
} from '../../constants'
import type { PlaygroundConfig, ParameterEnabled, Message } from '../../types'
import {
  finalizeMessage,
  isAssistantMessagePending,
  sanitizeMessagesOnLoad,
} from '../message/message-streaming-utils'
import { completeAssistantTiming } from '../message/message-timing-utils'
import {
  createMessageVersion,
  getMessageContent,
  hasMessageContent,
} from '../message/message-utils'
import {
  MAX_LOADED_MESSAGE_CHARS,
  MAX_LOADED_MESSAGES_CHARS,
  MAX_STORED_MESSAGES,
  MAX_STORED_MESSAGES_BYTES,
  STORAGE_VERSION,
  messagesSchema,
  parameterEnabledSchema,
  pendingImageSessionSchema,
  pendingImageTaskSchema,
  playgroundConfigSchema,
} from './storage-schema'

export type PendingImageTask = z.infer<typeof pendingImageTaskSchema>

export function imageTaskStorageKey(owner: number, session: string) {
  return `playground.imageTask:${owner}:${session}`
}

export function listPendingImageTasks(
  owner: number,
  activeSession: string | null
) {
  const prefix = imageTaskStorageKey(owner, '')
  const items: { key: string; model: string; keyId: number; taskId: string }[] =
    []
  try {
    for (let index = 0; index < sessionStorage.length; index++) {
      const key = sessionStorage.key(index)
      if (!key?.startsWith(prefix)) continue
      const session = key.slice(prefix.length)
      if (session === activeSession) continue
      try {
        const parts = pendingImageSessionSchema.parse(JSON.parse(session))
        if (JSON.stringify(parts) !== session) continue
        for (const task of loadPendingImageTasks(key)) {
          items.push({
            key,
            model: parts[2],
            keyId: parts[1],
            taskId: task.taskId,
          })
        }
      } catch {
        // Skip an unreadable receipt without hiding other tasks in this tab.
      }
    }
  } catch {
    // Some browsers disable storage access entirely.
  }
  return items
}

// A page reload can interrupt polling after the server has already accepted the
// task. Persist only the receipt and display metadata, scoped to this tab.
export function loadPendingImageTasks(key: string | null): PendingImageTask[] {
  if (!key) return []
  try {
    const saved = sessionStorage.getItem(key)
    if (!saved) return []
    const data: unknown = JSON.parse(saved)
    return pendingImageTaskSchema
      .array()
      .max(MAX_INDEPENDENT_IMAGES)
      .parse(Array.isArray(data) ? data : [data])
  } catch {
    return []
  }
}

export function savePendingImageTasks(
  key: string | null,
  tasks: PendingImageTask[]
): void {
  if (!key) return
  try {
    if (tasks.length) {
      sessionStorage.setItem(
        key,
        JSON.stringify(tasks.length === 1 ? tasks[0] : tasks)
      )
    } else {
      sessionStorage.removeItem(key)
    }
  } catch {
    // The in-memory receipt still supports recovery when storage is disabled.
  }
}

type StoredEnvelope<T> = {
  version: number
  data: T
}

const TRUNCATED_CONTENT_SUFFIX = '\n\n[...]'
const MIN_PREFIX_COLLAPSE_LENGTH = 2000
const MIN_REPEATED_SECTION_COUNT = 3
const SECTION_HEADING_LINE_PATTERN = /^#{2,6}\s+\d+\.\s+.+$/gm

function getUserStorageKey(key: string): string | null {
  // Legacy data has no owner; never assign it to the next signed-in account.
  for (const legacyKey of Object.values(STORAGE_KEYS)) {
    localStorage.removeItem(legacyKey)
  }
  const userId = useAuthStore.getState().auth.user?.id
  return userId == null ? null : `${key}:${userId}`
}

function readStoredValue(baseKey: string): unknown | null {
  const key = getUserStorageKey(baseKey)
  if (!key) return null
  const saved = localStorage.getItem(key)
  if (!saved) return null

  return JSON.parse(saved) as unknown
}

function readStoredMessagesValue(): unknown | null {
  const key = getUserStorageKey(STORAGE_KEYS.MESSAGES)
  if (!key) return null
  const saved = localStorage.getItem(key)
  if (!saved) return null

  if (saved.length > MAX_STORED_MESSAGES_BYTES) {
    localStorage.removeItem(key)
    return null
  }

  return JSON.parse(saved) as unknown
}

function unwrapStoredValue(value: unknown): unknown {
  if (!value || typeof value !== 'object') {
    return value
  }

  if ('version' in value && 'data' in value) {
    return (value as StoredEnvelope<unknown>).data
  }

  return value
}

function writeStoredValue<T>(baseKey: string, data: T): void {
  const key = getUserStorageKey(baseKey)
  if (!key) return
  const payload: StoredEnvelope<T> = {
    version: STORAGE_VERSION,
    data,
  }

  localStorage.setItem(key, JSON.stringify(payload))
}

// 浏览器历史的容量上限小于推理窗口。仅在保存副本中合并完整旧轮，
// 不持久化临时附件正文、私有推理或未发出的轮次，也不替用户修改当前编辑内容。
function compactStoredHistory(messages: Message[]): Message[] {
  const size = messages.reduce((sum, row) => sum + getMessageSize(row), 0)
  if (
    messages.length <= MAX_STORED_MESSAGES &&
    size <= MAX_LOADED_MESSAGES_CHARS &&
    !messages.some((m) => getMessageContent(m).length > MAX_LOADED_MESSAGE_CHARS)
  ) {
    return messages
  }
  const system = messages.filter((m) => m.from === 'system')
  const rows = messages.filter((m) => m.from !== 'system')
  let remaining = MAX_LOADED_MESSAGES_CHARS - 2000
  for (const row of system) remaining -= getMessageSize(row)
  let start = rows.length
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]
    remaining -= getMessageSize(row)
    if (
      remaining < 0 ||
      getMessageContent(row).length > MAX_LOADED_MESSAGE_CHARS ||
      rows.length - i + system.length + 2 > MAX_STORED_MESSAGES
    ) {
      break
    }
    if (row.from === 'user') start = i
  }
  if (start === rows.length) {
    // 不把本轮自身伪装为已完成的历史。
    start = Math.max(0, rows.map((m) => m.from).lastIndexOf('user'))
  }
  if (!start) return messages
  const prior = rows.slice(0, start).filter((row, i) => {
    if (row.from === 'user') return rows[i + 1]?.errorCode !== LOCAL_CONTEXT_LIMIT
    return row.status !== MESSAGE_STATUS.ERROR && !isAssistantMessagePending(row)
  })
  const summary = summarizeHistory(
    prior.map((m) => ({ role: m.from, content: getMessageContent(m) }))
  )
  const memory = summary
    ? historySummaryPair(summary).map(({ role, content }) => {
        const version = createMessageVersion(content)
        return {
          key: version.id,
          from: role,
          versions: [version],
          historySummary: true,
        }
      })
    : []
  return [...system, ...memory, ...rows.slice(start)]
}

function getMessageSize(message: Message): number {
  const versionsSize = message.versions.reduce(
    (total, version) => total + version.content.length,
    0
  )
  const reasoningSize = message.reasoning?.content.length ?? 0

  return versionsSize + reasoningSize
}

function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text
  }

  if (maxLength <= TRUNCATED_CONTENT_SUFFIX.length) {
    return text.slice(0, maxLength)
  }

  return `${text.slice(0, maxLength - TRUNCATED_CONTENT_SUFFIX.length)}${TRUNCATED_CONTENT_SUFFIX}`
}

type SectionOccurrence = {
  heading: string
  index: number
}

function getSectionOccurrences(text: string): SectionOccurrence[] {
  const occurrences: SectionOccurrence[] = []
  const matches = text.matchAll(SECTION_HEADING_LINE_PATTERN)
  for (const match of matches) {
    const index = match.index
    if (index === undefined) {
      continue
    }

    occurrences.push({
      heading: match[0],
      index,
    })
  }

  return occurrences
}

function getHeadingCounts(
  occurrences: SectionOccurrence[]
): Map<string, number> {
  const counts = new Map<string, number>()

  for (const occurrence of occurrences) {
    counts.set(occurrence.heading, (counts.get(occurrence.heading) ?? 0) + 1)
  }

  return counts
}

function findLastRepeatedSectionRunStart(text: string): number {
  const occurrences = getSectionOccurrences(text)
  const headingCounts = getHeadingCounts(occurrences)
  const lastRepeatedIndexes: number[] = []
  const seenHeadings = new Set<string>()

  for (let index = occurrences.length - 1; index >= 0; index--) {
    const occurrence = occurrences[index]
    const count = headingCounts.get(occurrence.heading) ?? 0

    if (
      count < MIN_REPEATED_SECTION_COUNT ||
      seenHeadings.has(occurrence.heading)
    ) {
      continue
    }

    seenHeadings.add(occurrence.heading)
    lastRepeatedIndexes.push(occurrence.index)
  }

  if (lastRepeatedIndexes.length === 0) {
    return -1
  }

  return Math.min(...lastRepeatedIndexes)
}

function collapseRepeatedSectionSnapshots(text: string): string {
  if (text.length < MIN_PREFIX_COLLAPSE_LENGTH) {
    return text
  }

  const lastRepeatedRunStart = findLastRepeatedSectionRunStart(text)
  if (lastRepeatedRunStart === -1) {
    return text
  }

  return text.slice(lastRepeatedRunStart)
}

function normalizeStoredMessageForLoad(message: Message): Message {
  let changed = false
  const versions = message.versions.map((version) => {
    const collapsedContent = collapseRepeatedSectionSnapshots(version.content)
    const content = truncateText(collapsedContent, MAX_LOADED_MESSAGE_CHARS)

    if (content === version.content && collapsedContent === version.content) {
      return version
    }

    changed = true
    return {
      ...version,
      content,
    }
  })

  const reasoning = message.reasoning
    ? {
        ...message.reasoning,
        content: truncateText(
          message.reasoning.content,
          MAX_LOADED_MESSAGE_CHARS
        ),
      }
    : undefined

  if (reasoning?.content !== message.reasoning?.content) {
    changed = true
  }

  const normalized = changed ? { ...message, versions, reasoning } : message

  if (!isAssistantMessagePending(normalized)) {
    return normalized
  }

  const hasContent = hasMessageContent(normalized)
  const hasReasoning = normalized.reasoning?.content.trim()

  if (!hasContent && !hasReasoning) {
    return normalized
  }

  const completedAt =
    normalized.completedAt ??
    normalized.reasoning?.completedAt ??
    normalized.startedAt ??
    normalized.createdAt ??
    Date.now()

  return completeAssistantTiming(
    {
      ...finalizeMessage(normalized),
      status: MESSAGE_STATUS.COMPLETE,
      isReasoningStreaming: false,
    },
    completedAt
  )
}

function trimMessagesByContentSize(messages: Message[]): Message[] {
  let totalSize = 0
  const result: Message[] = []

  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    const messageSize = getMessageSize(message)

    if (
      result.length > 0 &&
      totalSize + messageSize > MAX_LOADED_MESSAGES_CHARS
    ) {
      break
    }

    totalSize += messageSize
    result.push(message)
  }

  return result.reverse()
}

/**
 * Load playground config from localStorage
 */
export function loadConfig(): Partial<PlaygroundConfig> {
  try {
    const saved = readStoredValue(STORAGE_KEYS.CONFIG)
    if (!saved) return {}

    return playgroundConfigSchema.parse(unwrapStoredValue(saved))
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Failed to load config:', error)
  }
  return {}
}

/**
 * Save playground config to localStorage
 */
export function saveConfig(config: Partial<PlaygroundConfig>): void {
  try {
    const parsed = playgroundConfigSchema.parse(config)
    writeStoredValue(STORAGE_KEYS.CONFIG, parsed)
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Failed to save config:', error)
  }
}

/**
 * Load parameter enabled state from localStorage
 */
export function loadParameterEnabled(): Partial<ParameterEnabled> {
  try {
    const saved = readStoredValue(STORAGE_KEYS.PARAMETER_ENABLED)
    if (!saved) return {}

    return parameterEnabledSchema.partial().parse(unwrapStoredValue(saved))
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Failed to load parameter enabled:', error)
  }
  return {}
}

/**
 * Save parameter enabled state to localStorage
 */
export function saveParameterEnabled(
  parameterEnabled: Partial<ParameterEnabled>
): void {
  try {
    const parsed = parameterEnabledSchema.partial().parse(parameterEnabled)
    writeStoredValue(STORAGE_KEYS.PARAMETER_ENABLED, parsed)
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Failed to save parameter enabled:', error)
  }
}

/**
 * Load messages from localStorage
 */
export function loadMessages(): Message[] | null {
  try {
    const saved = readStoredMessagesValue()
    if (!saved) return null

    const parsed = messagesSchema.parse(unwrapStoredValue(saved)) as Message[]
    const restored = compactStoredHistory(parsed)
    const normalized = restored.map(normalizeStoredMessageForLoad)
    const normalizedChanged = normalized.some(
      (message, index) => message !== parsed[index]
    )
    const trimmed =
      normalized.length > MAX_STORED_MESSAGES
        ? normalized.slice(-MAX_STORED_MESSAGES)
        : normalized
    const sizeTrimmed = trimMessagesByContentSize(trimmed)
    const sanitized = sanitizeMessagesOnLoad(sizeTrimmed)

    if (
      normalizedChanged ||
      restored !== parsed ||
      sizeTrimmed !== trimmed ||
      sanitized !== sizeTrimmed
    ) {
      saveMessages(sanitized)
    }

    return sanitized
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Failed to load messages:', error)
  }
  return null
}

/**
 * Save messages to localStorage
 */
export function saveMessages(messages: Message[]): void {
  try {
    const trimmed = compactStoredHistory(messages)
    const parsed = messagesSchema.parse(trimmed) as Message[]
    writeStoredValue(STORAGE_KEYS.MESSAGES, parsed)
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Failed to save messages:', error)
  }
}

/**
 * Clear the signed-in user's playground data
 */
export function clearPlaygroundData(): void {
  try {
    for (const baseKey of Object.values(STORAGE_KEYS)) {
      const key = getUserStorageKey(baseKey)
      if (key) localStorage.removeItem(key)
    }
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Failed to clear playground data:', error)
  }
}
