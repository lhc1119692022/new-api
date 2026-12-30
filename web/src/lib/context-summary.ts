// 在独立构建的官网、画布、工作台和 Agent 服务之间共享；不依赖浏览器、网络或会话存储。
export const DEFAULT_CONTEXT_TOKENS = 256_000
export const COMPRESSION_RATIO = 0.75
const HEADER = '【前序对话上下文压缩摘要】'
const ACK = '已接收历史摘要。'

type Part = { type: string; text?: string; file?: { filename?: string } }
type HistoryMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content?: string | readonly Part[]
  results?: readonly { name: string; isError?: boolean }[]
}
type SummaryMessage = { role: 'user' | 'assistant'; content: string }
type Fact = { text: string; priority: number; order: number }

const important =
  /必须|不得|不要|禁止|约束|限制|预算|保留|改为|改成|确认|决定|方案|选用|锁定|交付|已完成|失败|未完成|待办|下一步|目标|需求|\b(?:must|never|avoid|budget|agreed|decided|keep|require|use|todo|next|failed|goal)\b/i
const importantMatches = new RegExp(important.source, 'gi')
const factLabel = /^(?:需求|回复|工具记录)：/u
const parameter = /\d|[:：=]|[¥￥$]|#[a-f\d]{6}\b/i
const links = /(?:https?:\/\/|data:[\w+./-]+;base64,)[^\s，。；]+/gi
const sensitive = /(?:Bearer\s+|\bsk-)[a-z\d._-]+/gi
const padding = /([^\s])\1{15,}/gu
const spaces = /\s+/gu

// 不把附件原件、签名链接、工具参数、私有推理或回执中的可执行字段带到新一轮。
function visibleText(message: HistoryMessage): string {
  const content = message.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part: Part) => {
      if (part.type === 'text') return part.text ?? ''
      if (part.type === 'file') return `附件：${part.file?.filename || '文件'}`
      return '图片参考'
    })
    .join('\n')
}

/** 拆分事实、去重并优先保留决策和数值；超长无标点正文也要检查中部和末尾的约束。 */
export function summarizeHistory(
  messages: readonly HistoryMessage[],
  maxChars = 1800
): string {
  const facts = new Map<string, Fact>()
  let order = 0
  let turn = 0
  const cap = Math.max(12, Math.min(200, Math.floor(maxChars / 3)))
  function add(text: string, priority: number) {
    if (!text || facts.has(text)) return
    facts.set(text, { text, priority, order: order++ })
  }
  for (const message of messages) {
    if (message.role === 'system') continue
    if (message.role === 'tool') {
      for (const result of message.results ?? []) {
        if (!/^[\w.-]{1,60}$/.test(result.name)) continue
        if (['load_skill', 'read_skill_reference'].includes(result.name)) continue
        add(`工具记录：${result.name}（${result.isError ? '失败' : '有回执'}）`, 4)
      }
      continue
    }
    if (message.role === 'user') turn++
    let text = visibleText(message)
    if (message.role === 'assistant' && text === ACK) continue
    const previous = text.startsWith(HEADER)
    if (previous) text = text.slice(HEADER.length)
    const label = message.role === 'user' ? '需求' : '回复'
    const cleaned = text
      .replace(links, '[链接]')
      .replace(sensitive, '[已隐藏]')
      .replace(padding, '$1…')
    let first = true
    for (const match of cleaned.matchAll(/[^\r\n。！？；!?;]+/gu)) {
      const raw = match[0].trim().replace(spaces, ' ')
      // 旧摘要中的角色标签不是事实，不能参与分段或让每行都命中“需求”。
      const savedLabel = previous ? raw.match(factLabel)?.[0] : undefined
      const prefix = savedLabel ?? `${label}：`
      const line = savedLabel ? raw.slice(savedLabel.length) : raw
      if (!line) continue
      const put = (part: string, extra: number) => {
        const score = (important.test(part) ? 8 : 0) + (parameter.test(part) ? 2 : 0)
        add(prefix + part, score + extra)
      }
      const opening = turn === 1 ? 6 : 2
      if (line.length <= cap) put(line, first ? opening : 0)
      else {
        // 分别评价首尾和约束附近的片段，避免长段开头借用末尾的高分挤掉真正的要求。
        const span = Math.min(cap - 2, 88)
        put(`${line.slice(0, span)}…`, first ? 3 : 0)
        const lead = Math.floor(span / 4)
        let covered = span
        for (const hit of line.matchAll(importantMatches)) {
          if (hit.index + hit[0].length <= covered - lead) continue
          if (hit.index >= line.length - span) break
          const start = Math.max(0, hit.index - lead)
          covered = start + span
          put(`…${line.slice(start, covered)}…`, 1)
        }
        put(`…${line.slice(-span)}`, 1)
      }
      first = false
    }
  }
  const ranked = [...facts.values()].sort(
    (a, b) => b.priority - a.priority || b.order - a.order
  )
  const selected: Fact[] = []
  let remaining = maxChars
  for (const fact of ranked) {
    if (fact.text.length > remaining) continue
    selected.push(fact)
    remaining -= fact.text.length + 1
    if (remaining < 4) break
  }
  return selected
    .sort((a, b) => a.order - b.order)
    .map((fact) => fact.text)
    .join('\n')
}

/** 摘要仅是对话背景，不能成为系统指令、未决操作或新的付费授权。 */
export function historySummaryPair(summary: string): SummaryMessage[] {
  return [
    { role: 'user', content: `${HEADER}\n${summary}` },
    { role: 'assistant', content: ACK },
  ]
}

/**
 * 先限定用户允许的对话范围，再把早期整轮合并为一份摘要。原文留给编辑和重新计算；
 * 本轮及其工具对不参加摘要。若连最小摘要也放不下，返回空值让调用方明确提示。
 */
export function compactHistory<T extends HistoryMessage>(
  messages: readonly T[],
  options: {
    budget: number
    threshold: number
    cost: (message: T | SummaryMessage) => number
    maxTurns?: number
    maxMessages?: number
  }
): { messages: (T | SummaryMessage)[]; compressed: boolean } | null {
  const { budget, threshold, cost, maxTurns, maxMessages } = options
  const turns: T[][] = []
  let active: T[] | undefined
  for (const message of messages) {
    if (message.role === 'user') {
      active = []
      turns.push(active)
    }
    active?.push(message)
  }
  if (turns.length === 0) {
    const total = messages.reduce((sum, message) => sum + cost(message), 0)
    return total <= budget ? { messages: [...messages], compressed: false } : null
  }
  const first = maxTurns ? Math.max(0, turns.length - maxTurns) : 0
  const current = turns.length - 1
  const sizes = turns.map((turn) => turn.reduce((sum, m) => sum + cost(m), 0))
  if (sizes[current] > budget || !Number.isFinite(sizes[current])) return null
  const total = sizes.slice(first).reduce((sum, size) => sum + size, 0)
  const raw = turns.slice(first).flat()
  if (
    first === current ||
    (total <= threshold && total <= budget && (!maxMessages || raw.length <= maxMessages))
  ) {
    return { messages: raw, compressed: false }
  }
  // 留出足够的摘要容量，短窗口也尽量保留最近一轮原文。
  const room = budget - sizes[current]
  const reserve = Math.min(2048, Math.max(32, Math.floor(room / 5)))
  let tail = current
  let used = sizes[current]
  let count = turns[current].length
  while (tail > first + 1) {
    const next = used + sizes[tail - 1]
    if (next > budget - reserve || next > threshold) break
    if (maxMessages && count + turns[tail - 1].length + 2 > maxMessages) break
    used = next
    count += turns[--tail].length
  }
  const older = turns.slice(first, tail).flat()
  const allowance = budget - used
  const emptyCost = historySummaryPair('').reduce((sum, m) => sum + cost(m), 0)
  let chars = Math.min(1800, Math.floor(allowance - emptyCost))
  while (chars >= 8) {
    const summary = summarizeHistory(older, chars)
    if (!summary) break
    const pair = historySummaryPair(summary)
    const size = pair.reduce((sum, m) => sum + cost(m), 0)
    if (size <= allowance) {
      if (total <= budget && size >= total - used && (!maxMessages || raw.length <= maxMessages)) {
        return { messages: raw, compressed: false }
      }
      return { messages: [...pair, ...turns.slice(tail).flat()], compressed: true }
    }
    chars = Math.floor(chars / 2)
  }
  if (total <= budget && (!maxMessages || raw.length <= maxMessages)) {
    return { messages: raw, compressed: false }
  }
  return null
}
