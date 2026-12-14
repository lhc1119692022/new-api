import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import type {
  ProfitAnalyticsReport,
  ProfitAnalyticsSetting,
  ProfitDeletedUserCleanupRequest,
  ProfitDeletedUserCleanupResult,
  ProfitDeletedUserRecordsPreview,
  ProfitRangeKey,
} from './types'

interface ApiEnvelope<T> {
  success: boolean
  message: string
  data: T
}

export async function getProfitAnalytics(params: {
  range?: ProfitRangeKey
  days?: number
  start_timestamp?: number
  end_timestamp?: number
  order_limit?: number
  user_search?: string
  exclude_admins?: boolean
}) {
  const res = await api.get<ApiEnvelope<ProfitAnalyticsReport>>(
    '/api/data/profit',
    { params }
  )
  return requireServerSuccess(res.data).data
}

export async function getProfitAnalyticsSettings() {
  const res = await api.get<ApiEnvelope<ProfitAnalyticsSetting>>(
    '/api/option/profit_analytics'
  )
  return requireServerSuccess(res.data).data
}

export async function updateProfitAnalyticsSettings(
  payload: ProfitAnalyticsSetting
) {
  const res = await api.put<ApiEnvelope<ProfitAnalyticsSetting>>(
    '/api/option/profit_analytics',
    {
      operating_only: true,
      exclude_admin_users: payload.exclude_admin_users,
      payment_fee_rate: payload.payment_fee_rate,
      payment_fee_rates: payload.payment_fee_rates,
      extra_fixed_costs: payload.extra_fixed_costs,
    }
  )
  return requireServerSuccess(res.data).data
}

export async function getProfitDeletedUserRecords() {
  const res = await api.get<ApiEnvelope<ProfitDeletedUserRecordsPreview>>(
    '/api/data/profit/deleted-user-records'
  )
  return requireServerSuccess(res.data).data
}

export async function cleanupProfitDeletedUserRecords(
  payload: ProfitDeletedUserCleanupRequest
) {
  const res = await api.post<ApiEnvelope<ProfitDeletedUserCleanupResult>>(
    '/api/data/profit/deleted-user-records/cleanup',
    payload
  )
  return requireServerSuccess(res.data).data
}
