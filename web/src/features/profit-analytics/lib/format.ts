import type { ProfitBucketUnit } from '../types'

export function formatMoney(
  value: number,
  symbol: string,
  locale: string | undefined,
  signed = false
): string {
  const safeValue = Number.isFinite(value) ? value : 0
  const absVal = Math.abs(safeValue)
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: absVal < 0.01 ? 6 : 2,
  }).format(absVal)
  if (safeValue < 0) return `-${symbol}${formatted}`
  if (signed && safeValue > 0) return `+${symbol}${formatted}`
  return `${symbol}${formatted}`
}

export function formatMargin(billed: number, pct: number, locale?: string) {
  return billed > 0 && Number.isFinite(pct)
    ? `${formatPercent(pct, locale)}%`
    : '—'
}

export function formatOneDecimal(
  value: number,
  locale: string | undefined
): string {
  const safeValue = Number.isFinite(value) ? value : 0
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(
    safeValue
  )
}

export function formatPercent(
  value: number,
  locale: string | undefined
): string {
  const safeValue = Number.isFinite(value) ? value : 0
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(
    safeValue
  )
}

export function formatDeltaPercent(
  delta: number | null | undefined,
  locale: string | undefined
): string | null {
  if (delta == null || !Number.isFinite(delta)) return null
  const formatted = formatOneDecimal(Math.abs(delta), locale)
  if (delta > 0) return `+${formatted}%`
  if (delta < 0) return `-${formatted}%`
  return '0%'
}

export function formatDateTime(
  unixSeconds: number | undefined,
  locale: string | undefined
): string {
  if (!unixSeconds) return '-'
  return new Intl.DateTimeFormat(locale, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(unixSeconds * 1000))
}

export function formatTrendAxisLabel(
  rawDate: string,
  bucketUnit: ProfitBucketUnit,
  rangeKey?: string
): string {
  if (bucketUnit === 'hour') {
    const spaceIdx = rawDate.indexOf(' ')
    if (spaceIdx >= 0) {
      const hourPart = rawDate.slice(spaceIdx + 1)
      if (rangeKey === 'today') return hourPart
      return `${rawDate.slice(5, spaceIdx)} ${hourPart}`
    }
    return rawDate
  }
  return rawDate.length >= 10 ? rawDate.slice(5) : rawDate
}

export function marginToneClass(value: number): string {
  if (value > 0) return 'text-emerald-600 dark:text-emerald-400'
  if (value < 0) return 'text-destructive'
  return 'text-muted-foreground'
}

export function deltaBadgeClass(
  delta: number | null | undefined,
  invert = false
): string {
  if (delta == null || !Number.isFinite(delta) || delta === 0) {
    return 'bg-muted text-muted-foreground'
  }
  const favorable = invert ? delta < 0 : delta > 0
  if (favorable) {
    return 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
  }
  return 'bg-amber-500/12 text-amber-600 dark:text-amber-400'
}
