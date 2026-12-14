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
import { MINT_GREEN } from '@/lib/colors'

export function formatThroughput(tps: number): string {
  if (!Number.isFinite(tps) || tps <= 0) return '—'
  if (tps >= 1_000) return `${(tps / 1_000).toFixed(1)}K t/s`
  return `${tps.toFixed(tps < 10 ? 2 : 1)} t/s`
}

export function formatThroughputDisplay(
  tps: number | undefined,
  options?: {
    insufficient?: boolean
    insufficientLabel?: string
  }
): string {
  if (tps != null && Number.isFinite(tps) && tps > 0) {
    return formatThroughput(tps)
  }
  if (options?.insufficient) {
    return options.insufficientLabel ?? 'Insufficient samples'
  }
  return '—'
}

export function formatLatency(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—'
  if (ms >= 1_000) return `${(ms / 1_000).toFixed(2)}s`
  return `${Math.round(ms)}ms`
}

export function formatUptimePct(pct: number): string {
  if (!Number.isFinite(pct)) return '—'
  return `${pct.toFixed(2)}%`
}

export function formatCacheHitRate(pct: number | null | undefined): string {
  if (pct == null || !Number.isFinite(pct)) return '—'
  const clamped = Math.min(100, Math.max(0, pct))
  const rounded = Math.round(clamped * 10) / 10
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}%`
}

export type SuccessRateLevel =
  | 'excellent'
  | 'good'
  | 'warning'
  | 'critical'
  | 'unknown'

export const SUCCESS_RATE_EXCELLENT_MIN = 95
export const SUCCESS_RATE_GOOD_MIN = 80
export const SUCCESS_RATE_WARNING_MIN = 30

/**
 * Single source of truth for grading a success rate (0-100).
 * - excellent: >= 95% (full green)
 * - good: >= 80% and < 95% (light green)
 * - warning: >= 30% and < 80% (amber)
 * - critical: < 30% (red, unless allowCritical is false)
 * - unknown: non-finite values
 */
export function getSuccessRateLevel(
  rate: number,
  options?: { allowCritical?: boolean }
): SuccessRateLevel {
  if (!Number.isFinite(rate)) return 'unknown'
  if (rate >= SUCCESS_RATE_EXCELLENT_MIN) return 'excellent'
  if (rate >= SUCCESS_RATE_GOOD_MIN) return 'good'
  if (rate >= SUCCESS_RATE_WARNING_MIN) return 'warning'
  return options?.allowCritical === false ? 'warning' : 'critical'
}

export function shouldAllowCriticalSuccessRate(
  overallRate: number | undefined,
  sampleRates?: number[]
): boolean {
  if (overallRate != null && Number.isFinite(overallRate)) {
    return overallRate < SUCCESS_RATE_WARNING_MIN
  }
  if (sampleRates && sampleRates.length > 0) {
    return !sampleRates.some(
      (rate) => Number.isFinite(rate) && rate >= SUCCESS_RATE_WARNING_MIN
    )
  }
  return true
}

const SUCCESS_RATE_TEXT_CLASS: Record<SuccessRateLevel, string> = {
  excellent: 'text-emerald-500',
  good: 'text-emerald-500',
  warning: 'text-amber-600 dark:text-amber-400',
  critical: 'text-red-600 dark:text-red-400',
  unknown: 'text-muted-foreground',
}

const SUCCESS_RATE_DOT_CLASS: Record<SuccessRateLevel, string> = {
  excellent: 'bg-emerald-500',
  good: 'bg-emerald-300',
  warning: 'bg-amber-500',
  critical: 'bg-red-500',
  unknown: 'bg-muted-foreground',
}

// Hex colors for non-CSS contexts (e.g. chart libraries that need raw values).
const SUCCESS_RATE_HEX_COLOR: Record<SuccessRateLevel, string> = {
  excellent: MINT_GREEN,
  good: MINT_GREEN,
  warning: '#f59e0b', // amber-500
  critical: '#ef4444', // red-500
  unknown: '#9ca3af', // gray-400
}

export function getSuccessRateTextClass(
  rate: number,
  options?: { allowCritical?: boolean }
): string {
  return SUCCESS_RATE_TEXT_CLASS[getSuccessRateLevel(rate, options)]
}

export function getSuccessRateDotClass(
  rate: number,
  options?: { allowCritical?: boolean }
): string {
  return SUCCESS_RATE_DOT_CLASS[getSuccessRateLevel(rate, options)]
}

export function getSuccessRateColor(
  rate: number,
  options?: { allowCritical?: boolean }
): string {
  return SUCCESS_RATE_HEX_COLOR[getSuccessRateLevel(rate, options)]
}
