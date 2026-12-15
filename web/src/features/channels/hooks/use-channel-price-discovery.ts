import { useEffect, useState } from 'react'

import { isHttpUrl } from '@/lib/content-format'
import { requireServerSuccess } from '@/lib/server-error-message'

import {
  fetchChannelUpstreamRatios,
  type FetchChannelUpstreamRatiosResponse,
} from '../api'

type Source = Omit<Parameters<typeof fetchChannelUpstreamRatios>[0], 'models'>
type Discovery = {
  source: Source
  models: Set<string>
  status: 'success' | 'error'
  data?: FetchChannelUpstreamRatiosResponse['data']
}

export function useChannelPriceDiscovery(
  enabled: boolean,
  source: Source,
  models: string[]
) {
  const [discovery, setDiscovery] = useState<Discovery>()
  const active =
    enabled &&
    models.length > 0 &&
    Boolean(
      source.base_url &&
      /^https?:\/\/[^/\s]+/i.test(source.base_url) &&
      isHttpUrl(source.base_url)
    )
  // Switching a model to manual pricing must not refresh unrelated quotes.
  const current =
    active &&
    discovery?.source === source &&
    models.every((model) => discovery.models.has(model))
      ? discovery
      : undefined

  useEffect(() => {
    if (!active || current) return
    let cancelled = false
    const timer = window.setTimeout(async () => {
      const lookup = { source, models: new Set(models) }
      try {
        const response = requireServerSuccess(
          await fetchChannelUpstreamRatios({ ...source, models })
        )
        if (!cancelled) {
          setDiscovery({ ...lookup, status: 'success', data: response.data })
        }
      } catch {
        if (!cancelled) setDiscovery({ ...lookup, status: 'error' })
      }
    }, 500)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [active, current, source, models])

  return {
    status: current?.status ?? (active ? 'loading' : 'idle'),
    data: current?.data,
  } as const
}
