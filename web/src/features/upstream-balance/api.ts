import { getChannels } from '@/features/channels/api'
import { parseChannelSettings } from '@/features/channels/lib/channel-utils'
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import type {
  UpstreamBalanceOverview,
  UpstreamBalanceRefreshResponse,
  UpstreamBalanceSetting,
} from './types'

interface ApiEnvelope<T> {
  success: boolean
  message: string
  data: T
}

export async function getUpstreamBalanceOverview(): Promise<UpstreamBalanceOverview> {
  const res = await api.get<ApiEnvelope<UpstreamBalanceOverview>>(
    '/api/upstream_balance'
  )
  return requireServerSuccess(res.data).data
}

export async function getUpstreamChannelRatios(
  channelIds: readonly number[],
  signal: AbortSignal
): Promise<Record<number, number>> {
  const remaining = new Set(channelIds)
  const ratios: Record<number, number> = {}
  const pageSize = 100
  for (let page = 1; remaining.size > 0 && !signal.aborted; page += 1) {
    const { data } = requireServerSuccess(
      await getChannels({ p: page, page_size: pageSize, sort_by: 'id' })
    )
    if (!data?.items?.length) break
    for (const channel of data.items) {
      if (!remaining.delete(channel.id)) continue
      const ratio = parseChannelSettings(channel.setting)?.upstream_group_ratio
      if (typeof ratio === 'number' && Number.isFinite(ratio) && ratio >= 0) {
        ratios[channel.id] = ratio
      }
    }
    if (page * (data.page_size || pageSize) >= data.total) break
  }
  return ratios
}

export async function refreshUpstreamBalances(params?: {
  site_key?: string
  channel_id?: number
  send_alerts?: boolean
}): Promise<UpstreamBalanceRefreshResponse> {
  const res = await api.post<ApiEnvelope<UpstreamBalanceRefreshResponse>>(
    '/api/upstream_balance/refresh',
    params ?? {}
  )
  return requireServerSuccess(res.data).data
}

export async function updateUpstreamBalanceSettings(
  payload: UpstreamBalanceSetting
): Promise<UpstreamBalanceOverview> {
  const res = await api.put<ApiEnvelope<UpstreamBalanceOverview>>(
    '/api/option/upstream_balance',
    payload
  )
  return requireServerSuccess(res.data).data
}

export async function testUpstreamBalanceAlertEmail(params?: {
  notify_emails?: string
}): Promise<void> {
  const res = await api.post<ApiEnvelope<null>>(
    '/api/option/upstream_balance/test_email',
    params ?? {}
  )
  requireServerSuccess(res.data)
}
