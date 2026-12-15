import { api } from '@/lib/api'
import {
  createServerError,
  requireServerSuccess,
} from '@/lib/server-error-message'

import type {
  SiteOverviewRange,
  SiteOverviewResources,
  SiteOverviewResponse,
} from './types'

interface ApiEnvelope<T> {
  success: boolean
  message: string
  data: T
}

export async function getSiteOverview(params: {
  range: SiteOverviewRange
  exclude_admins?: boolean
}): Promise<SiteOverviewResponse> {
  const res = await api.get<ApiEnvelope<SiteOverviewResponse>>(
    '/api/data/site-overview',
    { params }
  )
  return requireServerSuccess(res.data).data
}

export async function getSiteOverviewResources(): Promise<SiteOverviewResources> {
  const res = await api.get<ApiEnvelope<SiteOverviewResources>>(
    '/api/data/site-overview',
    { params: { section: 'resources' }, timeout: 10_000 }
  )
  const resources = requireServerSuccess(res.data).data
  if (!resources?.host?.disk) throw createServerError(res.data)
  return resources
}
