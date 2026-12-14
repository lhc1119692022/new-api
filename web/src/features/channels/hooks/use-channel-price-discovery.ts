import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { isHttpUrl } from '@/lib/content-format'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'

import {
  fetchChannelUpstreamRatios,
  type FetchChannelUpstreamRatiosResponse,
  type UpstreamGroupRatioOption,
} from '../api'
import { CHANNEL_TYPE_TASK_PLUGIN } from '../constants'

type PriceRequest = Parameters<typeof fetchChannelUpstreamRatios>[0]
type Discovery = {
  request: PriceRequest
  status: 'loading' | 'success' | 'error'
  data?: FetchChannelUpstreamRatiosResponse['data']
}

export function useChannelPriceDiscovery(
  enabled: boolean,
  request: PriceRequest,
  applyGroups: (groups: UpstreamGroupRatioOption[]) => void
) {
  const { t } = useTranslation()
  const [discovery, setDiscovery] = useState<Discovery>()
  const [groups, setGroups] = useState<UpstreamGroupRatioOption[]>([])
  const active = useRef<symbol | null>(null)
  // Built-in providers can use their server-side default URL. A plugin can
  // instead be bound to a non-HTTP address with no public pricing service.
  const canRefresh =
    enabled &&
    (request.base_url
      ? /^https?:\/\/[^/\s]+/i.test(request.base_url) &&
        isHttpUrl(request.base_url)
      : request.type !== CHANNEL_TYPE_TASK_PLUGIN)

  // Changing a group invalidates its quote, but the selector remains usable
  // while that quote is refreshed. Only a source change drops the options.
  useEffect(() => {
    setGroups([])
  }, [
    enabled,
    request.channel_id,
    request.type,
    request.base_url,
    request.proxy,
  ])

  const fetch = useCallback(
    async (manual: boolean) => {
      if (!canRefresh) return
      const attempt = Symbol()
      active.current = attempt
      setDiscovery((previous) => ({
        request,
        status: 'loading',
        data: previous?.request === request ? previous.data : undefined,
      }))
      try {
        const response = requireServerSuccess(
          await fetchChannelUpstreamRatios(request)
        )
        if (active.current !== attempt) return
        setDiscovery({ request, status: 'success', data: response.data })
        const options = response.data?.groups ?? []
        setGroups(options)
        applyGroups(options)
      } catch (error) {
        if (active.current !== attempt) return
        setDiscovery({ request, status: 'error' })
        if (manual) {
          handleServerError(
            error,
            request.include_model_prices
              ? t('Price lookup failed')
              : t('Failed to fetch upstream group ratios')
          )
        }
      }
    },
    [canRefresh, request, applyGroups, t]
  )

  useEffect(() => {
    active.current = null
    setDiscovery(undefined)
    // Only preview configured, public pricing sources. Never send a channel key.
    const shouldFetch =
      canRefresh &&
      request.include_model_prices &&
      request.models?.length &&
      request.base_url
    const timer = shouldFetch
      ? window.setTimeout(() => {
          if (active.current === null) void fetch(false)
        }, 500)
      : undefined
    return () => {
      active.current = null
      window.clearTimeout(timer)
    }
  }, [canRefresh, request, fetch])

  const current =
    enabled && discovery?.request === request ? discovery : undefined
  return {
    canRefresh,
    groups,
    status: current?.status ?? 'idle',
    data: current?.data,
    refresh: () => void fetch(true),
  }
}
