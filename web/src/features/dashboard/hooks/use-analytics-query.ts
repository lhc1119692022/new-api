import { useQuery } from '@tanstack/react-query'

import { useStatus } from '@/hooks/use-status'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import type { buildQueryParams } from '../lib/filters'

type AnalyticsParams = ReturnType<typeof buildQueryParams>

export function useAnalyticsQuery<Row>(
  view: 'model-analytics' | 'flow',
  params: AnalyticsParams,
  load: (window: AnalyticsParams) => Promise<Row[]>
) {
  const user = useAuthStore((state) => state.auth.user)
  const { status, loading } = useStatus()
  const isAdmin = (user?.role ?? ROLE.GUEST) >= ROLE.ADMIN
  const maxDays = isAdmin ? undefined : status?.log_max_range_days

  return useQuery({
    queryKey: ['dashboard', view, user?.id, user?.role, params, maxDays],
    enabled: isAdmin || !loading,
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      const span = params.end_timestamp - params.start_timestamp
      if (
        !maxDays ||
        maxDays < 1 ||
        !params.start_timestamp ||
        span <= maxDays * 86400 ||
        span > 31 * 86400
      ) {
        return load(params)
      }
      const rows: Row[] = []
      let end = params.end_timestamp
      while (end >= params.start_timestamp) {
        signal.throwIfAborted()
        const start = Math.max(
          params.start_timestamp,
          end - maxDays * 86400 + 1
        )
        const batch = await load({
          ...params,
          start_timestamp: start,
          end_timestamp: end,
        })
        for (const row of batch) rows.push(row)
        end = start - 1
      }
      return rows
    },
  })
}
