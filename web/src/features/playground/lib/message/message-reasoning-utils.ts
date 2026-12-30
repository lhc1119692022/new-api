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
export function isVisibleOutput(value: unknown): boolean {
  if (!value || typeof value !== 'object') return true
  const item = value as Record<string, unknown>
  return (
    item.hidden !== true &&
    item.visibility !== 'hidden' &&
    item.visibility !== 'private' &&
    item.display !== 'omitted' &&
    item.display !== 'hidden' &&
    (item.role === undefined ||
      item.role === 'assistant' ||
      item.role === 'model')
  )
}

export function getChatReasoning(fields?: {
  reasoning_summary?: unknown
  reasoning_content?: unknown
  reasoning?: unknown
}): string | undefined {
  if (!isVisibleOutput(fields)) return undefined
  const value =
    fields?.reasoning_summary ?? fields?.reasoning_content ?? fields?.reasoning
  return typeof value === 'string' ? value : undefined
}

/**
 * Keep inline thinking out of visible and persisted text on summary-only or
 * hidden routes. Hold only a potential tag prefix between arbitrary SSE cuts.
 */
export function createVisibleTextFilter() {
  let hidden = false
  let pending = ''
  return (chunk: string, done = false): string => {
    let input = pending + chunk
    let visible = ''
    pending = ''
    while (input) {
      const marker = hidden ? '</think>' : '<think>'
      const index = input.indexOf(marker)
      if (index >= 0) {
        if (!hidden) visible += input.slice(0, index)
        hidden = !hidden
        input = input.slice(index + marker.length)
        continue
      }
      if (!done) {
        for (let i = marker.length - 1; i > 0; i--) {
          if (input.endsWith(marker.slice(0, i))) {
            pending = input.slice(-i)
            input = input.slice(0, -i)
            break
          }
        }
      }
      if (!hidden) visible += input
      break
    }
    return visible
  }
}

interface ParsedThinkTags {
  visibleContent: string
  reasoning: string
  hasUnclosedTag: boolean
}

/**
 * Parse content to separate thinking from visible text.
 * Handles both complete and incomplete <think> tags.
 */
export function parseThinkTags(content: string): ParsedThinkTags {
  if (!content.includes('<think>')) {
    return { visibleContent: content, reasoning: '', hasUnclosedTag: false }
  }

  const visibleParts: string[] = []
  const reasoningParts: string[] = []
  let currentPos = 0
  let hasUnclosedTag = false

  while (true) {
    const openPos = content.indexOf('<think>', currentPos)

    if (openPos === -1) {
      if (currentPos < content.length) {
        visibleParts.push(content.slice(currentPos))
      }
      break
    }

    if (openPos > currentPos) {
      visibleParts.push(content.slice(currentPos, openPos))
    }

    const closePos = content.indexOf('</think>', openPos + 7)

    if (closePos === -1) {
      reasoningParts.push(content.slice(openPos + 7))
      hasUnclosedTag = true
      break
    }

    reasoningParts.push(content.slice(openPos + 7, closePos))
    currentPos = closePos + 8
  }

  return {
    visibleContent: visibleParts.join('').trim(),
    reasoning: reasoningParts.join('\n\n').trim(),
    hasUnclosedTag,
  }
}
