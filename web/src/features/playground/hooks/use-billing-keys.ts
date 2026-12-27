import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import { getApiKeys } from '@/features/keys/api'
import { API_KEY_STATUS } from '@/features/keys/constants'
import { requireServerSuccess } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

export type BillingKeySummary = {
  id: number
  name: string
  group: string
  status: number
  expires: number
  hasQuota: boolean
  autoGroups?: string[] | null
  tokenAutoGroups?: string[] | null
  routePolicy?: string
  groupInvalidReason?: string | null
  createdTime?: number
  accessedTime?: number
  modelLimitsEnabled?: boolean
  modelLimits?: string[]
}

export function isEligibleBillingKey(key: BillingKeySummary, now = Date.now()) {
  return (
    Number.isSafeInteger(key.id) &&
    key.id > 0 &&
    key.status === API_KEY_STATUS.ENABLED &&
    key.hasQuota &&
    (key.expires === -1 || key.expires > now / 1000)
  )
}

async function getBillingKeySummaries(signal: AbortSignal) {
  const keys: BillingKeySummary[] = []
  for (let page = 1; ; page++) {
    const { data } = requireServerSuccess(
      await getApiKeys({ p: page, size: 100 }, signal)
    )
    if (!data || !Array.isArray(data.items)) {
      throw new Error('Failed to load API keys')
    }
    for (const key of data.items) {
      const modelLimits =
        typeof key.model_limits === 'string'
          ? key.model_limits
              .split(',')
              .map((entry) => entry.trim())
              .filter(Boolean)
          : []
      keys.push({
        id: key.id,
        name: key.name,
        group: key.group ?? '',
        status: key.status,
        expires: key.expired_time,
        hasQuota: key.unlimited_quota || key.remain_quota > 0,
        autoGroups: Array.isArray(key.auto_groups)
          ? key.auto_groups.filter(
              (group): group is string =>
                typeof group === 'string' && Boolean(group.trim())
            )
          : key.auto_groups,
        tokenAutoGroups: key.token_auto_groups,
        routePolicy:
          typeof key.route_policy === 'string' ? key.route_policy : undefined,
        groupInvalidReason: key.group_invalid_reason ?? null,
        createdTime: Number.isFinite(key.created_time) ? key.created_time : 0,
        accessedTime: Number.isFinite(key.accessed_time)
          ? key.accessed_time
          : 0,
        modelLimitsEnabled: Boolean(key.model_limits_enabled),
        modelLimits,
      })
    }
    if (!data.items.length || !data.total || keys.length >= data.total) break
  }
  return keys
}

export function useBillingKeys() {
  const user = useAuthStore((state) => state.auth.user?.id)
  const [, updateClock] = useState(0)
  const query = useQuery({
    queryKey: ['playground-billing-keys', user],
    enabled: !!user,
    queryFn: ({ signal }) => getBillingKeySummaries(signal),
    staleTime: 0,
    refetchOnMount: 'always',
    retry: false,
  })
  const confirmed = !!user && query.isSuccess && query.isFetchedAfterMount
  const eligible = (confirmed ? query.data : []).filter((key) =>
    isEligibleBillingKey(key)
  )
  const nextExpiry = Math.min(
    ...eligible
      .filter((key) => key.expires > 0)
      .map((key) => key.expires * 1000)
  )
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return
    const timer = window.setTimeout(
      () => updateClock((tick) => tick + 1),
      Math.max(0, Math.min(nextExpiry - Date.now(), 2147483647))
    )
    return () => window.clearTimeout(timer)
  }, [nextExpiry])
  return {
    eligible,
    loading: !!user && !query.isError && !confirmed,
    error: query.isError,
    retry: query.refetch,
  }
}
