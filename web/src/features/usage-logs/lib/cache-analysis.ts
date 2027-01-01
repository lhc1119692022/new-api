import { LOG_TYPE_ENUM } from '../constants'
import type { UsageLog } from '../data/schema'
import type { LogOtherData } from '../types'
import { getLogTokenSummary, isViolationFeeLog } from './format'
import { getTextProtocol } from './protocol'

export const MIN_CACHE_INPUT = 16_000
export const LOW_CACHE_PERCENT = 20

export interface CacheAnalysisRow {
  channel: number
  model: string
  protocol: string
  requests: number
  zero: number
  low: number
  input: number
  positiveReadInput: number
  cached: number
}

export interface CacheAnalysisResult {
  scanned: number
  eligible: number
  legacyZeros?: number
  rows: CacheAnalysisRow[]
}

function hasMeasuredTextUsage(other: LogOtherData): boolean {
  const admin = other.admin_info
  const stream = other.stream_status
  if (
    other.client_disconnected ||
    (stream && stream.status !== 'ok') ||
    (stream?.response_status && stream.response_status !== 'completed') ||
    (stream?.end_reason &&
      !['done', 'eof', 'handler_stop'].includes(stream.end_reason)) ||
    stream?.end_error ||
    stream?.error_count
  ) {
    return false
  }

  return !(
    isViolationFeeLog(other) ||
    other.is_task ||
    other.task_id ||
    other.task_status ||
    other.ws ||
    other.audio ||
    other.audio_input ||
    other.audio_output ||
    other.audio_input_token_count ||
    other.image ||
    other.image_task_id ||
    other.image_count ||
    other.reference_image_count ||
    other.image_output ||
    other.image_generation_call ||
    other.image_cache_tokens ||
    admin?.image_output_tokens
  )
}

/** 只累加各组的计数和 Token 数，不保留日志、请求 ID 或用户信息。 */
export function createCacheAnalysis() {
  const groups = new Map<string, CacheAnalysisRow>()
  let scanned = 0
  let eligible = 0
  let legacyZeros = 0

  function onLog(log: UsageLog): void {
    scanned++
    if (
      log.type !== LOG_TYPE_ENUM.CONSUME ||
      !Number.isSafeInteger(log.channel) ||
      log.channel <= 0 ||
      typeof log.model_name !== 'string' ||
      !log.model_name.trim() ||
      !log.other
    ) {
      return
    }

    // 老记录可能损坏；不要让 JSON 解析错误把原文片段写入控制台。
    let other: LogOtherData | null
    try {
      other = JSON.parse(log.other) as LogOtherData | null
    } catch {
      return
    }
    if (!other || !hasMeasuredTextUsage(other)) {
      return
    }
    const protocol = getTextProtocol(other)
    if (!protocol) return

    const {
      totalInputTokens: input,
      cacheReadTokens: cached,
      cacheRate,
    } = getLogTokenSummary(log, other)
    if (cacheRate === null || input < MIN_CACHE_INPUT) return

    const model = log.model_name.trim()
    const key = JSON.stringify([log.channel, protocol, model])
    let row = groups.get(key)
    if (!row) {
      row = {
        channel: log.channel,
        model,
        protocol,
        requests: 0,
        zero: 0,
        low: 0,
        input: 0,
        positiveReadInput: 0,
        cached: 0,
      }
      groups.set(key, row)
    }
    eligible++
    row.requests++
    row.input += input
    row.cached += cached
    if (cached === 0) {
      row.zero++
      if (other.admin_info?.cache_read_reported === undefined) legacyZeros++
    } else {
      // 排除零读取时，分子不变，只累加有读取请求的原始输入量。
      row.positiveReadInput += input
    }
    // 日志列的 cachePct 已取整，不适合判定阈值附近的样本。
    if (cached * 100 < input * LOW_CACHE_PERCENT) row.low++
  }

  function result(): CacheAnalysisResult {
    return {
      scanned,
      eligible,
      ...(legacyZeros ? { legacyZeros } : {}),
      rows: [...groups.values()].sort(
        (a, b) => b.low - a.low || b.requests - a.requests
      ),
    }
  }

  return { onLog, result }
}
