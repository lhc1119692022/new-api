import {
  compactHistory,
  COMPRESSION_RATIO,
  DEFAULT_CONTEXT_TOKENS,
} from '@/lib/context-summary'
import { getOrdinaryModelTags } from '@/lib/model-task-capabilities'

import { DEFAULT_NUMERIC_PARAMETERS } from '../../constants'
import type { ChatCompletionMessage, PlaygroundConfig } from '../../types'

const CONTEXT_BADGE_PATTERN =
  /^(\d+(?:\.\d+)?)\s*([kKmM])(?:\s*(?:上下文|context|ctx|tokens?))?$/u
const encoder = new TextEncoder()

/** 与模型比较页共用目录标签规则，避免把 2K、4K 图像分辨率当成上下文。 */
export function contextWindowTag(tags?: string) {
  for (const tag of getOrdinaryModelTags(tags)) {
    const match = tag.match(CONTEXT_BADGE_PATTERN)
    if (!match) continue
    const amount = Number.parseFloat(match[1])
    const unit = match[2].toUpperCase()
    if (!Number.isFinite(amount)) continue
    if (unit === 'K' && amount < 8) continue
    if (unit === 'M' && amount < 0.5) continue
    return {
      label: `${match[1]}${unit}`,
      tokens: Math.floor(amount * (unit === 'M' ? 1_000_000 : 1_000)),
    }
  }
}

// 本地估算而非计费用量：按 UTF-8 字节折算文本，媒体不把 base64 当作自然语言。
function estimateMessageTokens(message: ChatCompletionMessage): number {
  const textTokens = (text: string) =>
    Math.ceil(encoder.encode(text).length / 3)
  const overhead = 8
  if (typeof message.content === 'string') {
    return overhead + textTokens(message.content)
  }
  let tokens = overhead
  for (const part of message.content) {
    if (part.type === 'text') tokens += textTokens(part.text ?? '')
    if (part.type === 'image_url') tokens += 1024
    if (part.type === 'file') tokens += 4096
  }
  return tokens
}

/** 只压缩外发副本，最近轮次和系统指令保持原文，显式的历史轮数优先于摘要。 */
export function trimChatHistory(
  messages: ChatCompletionMessage[],
  config: PlaygroundConfig,
  maxTokens?: number
) {
  const published = config.contextLength
  const known =
    published !== undefined && Number.isSafeInteger(published) && published > 0
  const window = known ? published : DEFAULT_CONTEXT_TOKENS
  const requestedOutput =
    maxTokens ??
    (config.protocol === 'anthropic_messages'
      ? DEFAULT_NUMERIC_PARAMETERS.max_tokens
      : undefined)
  const output =
    requestedOutput ??
    Math.min(DEFAULT_NUMERIC_PARAMETERS.max_tokens, Math.ceil(window / 4))
  const system = messages.filter((message) => message.role === 'system')
  const conversation = messages.filter((message) => message.role !== 'system')
  const reserved = system.reduce((sum, m) => sum + estimateMessageTokens(m), 0)
  const available = window - reserved
  const fit = compactHistory(conversation, {
    budget: available - (requestedOutput ?? 0),
    threshold: Math.min(
      available - output,
      Math.floor(window * COMPRESSION_RATIO) - reserved
    ),
    maxTurns: config.historyTurns,
    cost: estimateMessageTokens,
  })
  if (!fit) {
    // 预览保留完整本轮，实际发送在取用密钥前停止。
    const last = conversation.map((m) => m.role).lastIndexOf('user')
    return {
      messages: [...system, ...conversation.slice(Math.max(0, last))],
      exceedsWindow: true,
    }
  }
  return {
    messages:
      !fit.compressed && fit.messages.length === conversation.length
        ? messages
        : [...system, ...fit.messages],
    exceedsWindow: false,
  }
}
