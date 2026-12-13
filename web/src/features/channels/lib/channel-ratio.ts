export function formatChannelRatio(
  ratio: number | null | undefined,
  locale?: string
): string | undefined {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio < 0) {
    return undefined
  }
  const value = new Intl.NumberFormat(locale, {
    maximumSignificantDigits: 17,
    useGrouping: false,
  }).format(ratio)
  return `${value}x`
}
