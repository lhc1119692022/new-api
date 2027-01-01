import type { LogOtherData } from '../types'

export function formatEndpointShort(requestPath?: string): string | null {
  if (!requestPath) return null
  const normalized = requestPath.trim()
  if (!normalized) return null
  const lower = normalized.toLowerCase()
  if (lower.includes('/responses')) return 'Responses'
  if (lower.includes('/messages')) return 'Messages'
  if (lower.includes('/v1beta') || lower.includes('/gemini')) return 'Gemini'
  if (lower.includes('/chat/completions')) return 'Chat'
  if (lower.includes('/embeddings')) return 'Embeddings'
  if (lower.includes('/images')) return 'Images'
  if (lower.includes('/audio')) return 'Audio'
  if (lower.includes('/rerank')) return 'Rerank'
  if (lower.includes('/completions')) return 'Completions'
  const segments = normalized.split('/')
  let segment: string | undefined
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    if (segments[index]) {
      segment = segments[index]
      break
    }
  }
  return segment ? segment.slice(0, 16) : null
}

export function formatConversionProtocolShort(
  protocol?: string
): string | null {
  if (!protocol) return null
  const normalized = protocol.trim()
  if (!normalized) return null
  const lower = normalized.toLowerCase()
  if (lower.includes('responses')) return 'Responses'
  if (lower.includes('claude') || lower.includes('messages')) return 'Messages'
  if (lower.includes('gemini')) return 'Gemini'
  if (lower.includes('openai')) return 'Chat'
  return normalized.slice(0, 16)
}

// 不把未知路径的末段或转换记录中的任意文本带入统计；Gemini 还支持嵌入和计数接口。
const textFormats =
  /^(openai( compatible| responses)?|claude( messages)?|(google )?gemini|messages|responses|chat)$/i

function textFormat(value: unknown): string | null {
  if (typeof value !== 'string' || !textFormats.test(value.trim())) return null
  return formatConversionProtocolShort(value)
}

export function getTextProtocol(other: LogOtherData): string | null {
  const path =
    typeof other.request_path === 'string'
      ? other.request_path.trim().split(/[?#]/, 1)[0]
      : ''
  const chain = Array.isArray(other.request_conversion)
    ? other.request_conversion
    : []
  let entry: string | null
  if (!path) {
    entry = textFormat(chain[0])
  } else if (/^\/v1\/responses\/compact\/?$/i.test(path)) {
    return 'Responses Compact'
  } else if (
    /^\/v1(beta)?\/models\/[^/]+:(stream)?generateContent\/?$/i.test(path)
  ) {
    entry = 'Gemini'
  } else if (
    /^\/(v1\/)?(responses|messages|(chat\/)?completions)\/?$/i.test(path) ||
    path === '/pg/chat/completions'
  ) {
    entry = formatEndpointShort(path)
  } else {
    return null
  }
  if (!entry) return null
  const final = chain.length > 1 ? textFormat(chain.at(-1)) : null
  return final && final !== entry ? `${entry} → ${final}` : entry
}
