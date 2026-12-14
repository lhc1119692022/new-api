import type { TFunction } from 'i18next'

export function priceLabels(mode: string | undefined, t: TFunction) {
  if (mode === 'exchange_rate') {
    return {
      upstreamLabel: t('Upstream exchange rate'),
      platformLabel: t('Selling exchange rate'),
      spreadLabel: t('Spread'),
      quickEmptyHint: t(
        'Cost equals spending multiplied by the upstream rate divided by the selling rate.'
      ),
    }
  }
  if (mode === 'ratio') {
    return {
      upstreamLabel: t('Upstream ratio'),
      platformLabel: t('My ratio'),
      spreadLabel: t('Ratio spread'),
      quickEmptyHint: t(
        'My ratio auto-fills from the channel group; enter upstream ratio to compute cost ratio & margin.'
      ),
    }
  }
  return {
    upstreamLabel: t('Upstream unit price'),
    platformLabel: t('My unit price'),
    spreadLabel: t('Per-call markup'),
    quickEmptyHint: t(
      'Use the same currency for upstream and platform unit prices (supports cent/milli markups like 0.005).'
    ),
  }
}

export interface QuickCostMetrics {
  costRatio: number
  costRatioPercent: number
  grossMarginPercent: number
  spread: number
}

export function roundDecimal(value: number, precision = 6): number {
  if (!Number.isFinite(value)) return 0
  const factor = 10 ** precision
  const rounded = Math.round(value * factor) / factor
  return Object.is(rounded, -0) ? 0 : rounded
}

export function formatEditableDecimal(
  value: number | null | undefined,
  precision = 6
): string {
  if (value == null || !Number.isFinite(value)) return ''
  const rounded = roundDecimal(value, precision)
  if (rounded === 0) return '0'
  return rounded.toFixed(precision).replace(/\.?0+$/, '')
}

export function formatSignedDecimal(value: number, precision = 6): string {
  const rounded = roundDecimal(value, precision)
  const absText = formatEditableDecimal(Math.abs(rounded), precision)
  if (rounded > 0) return `+${absText}`
  if (rounded < 0) return `-${absText}`
  return '0'
}

export function computeQuickCostMetrics(
  upstreamText: string,
  platformText: string
): QuickCostMetrics | null {
  const upstreamTrimmed = upstreamText.trim()
  const platformTrimmed = platformText.trim()
  if (!upstreamTrimmed || !platformTrimmed) return null

  const upstream = Number(upstreamTrimmed)
  const platform = Number(platformTrimmed)
  if (
    !Number.isFinite(upstream) ||
    !Number.isFinite(platform) ||
    upstream < 0 ||
    platform <= 0
  ) {
    return null
  }

  const costRatio = roundDecimal(upstream / platform, 6)
  const costRatioPercent = roundDecimal(costRatio * 100, 2)
  const grossMarginPercent = roundDecimal(
    ((platform - upstream) / platform) * 100,
    2
  )
  const spread = roundDecimal(platform - upstream, 6)

  return {
    costRatio,
    costRatioPercent,
    grossMarginPercent,
    spread,
  }
}
