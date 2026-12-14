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
