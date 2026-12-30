// The server resolves user overrides, groups and defaults. Never infer the
// effective value from max_concurrency: a zero override means inheritance.
export interface GenerationConcurrencySummary {
  enabled: boolean
  effective_limit: number
}

/** null is explicitly unbounded; undefined means only the gateway knows. */
export function generationConcurrency(
  summary: unknown
): number | null | undefined {
  if (!summary || typeof summary !== 'object' || !('enabled' in summary)) return
  if (summary.enabled === false) return null
  if (summary.enabled !== true || !('effective_limit' in summary)) return
  const limit = summary.effective_limit
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 0) {
    return
  }
  return limit === 0 ? null : limit
}
