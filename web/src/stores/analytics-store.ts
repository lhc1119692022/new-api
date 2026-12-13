import { useRouter } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { create } from 'zustand'

import { buildDefaultDashboardFilters } from '@/features/dashboard/lib/filters'
import type {
  DashboardChartPreferences,
  DashboardFilters,
} from '@/features/dashboard/types'
import { useAuthStore } from '@/stores/auth-store'

type AnalyticsView = {
  filters: DashboardFilters
  allTime: boolean
  sensitiveVisible: boolean
}

type AnalyticsSession = {
  userId: number | undefined
  view: AnalyticsView
}

export const useAnalyticsStore = create<{ session?: AnalyticsSession }>(
  () => ({})
)

export function useAnalyticsView(preferences: DashboardChartPreferences) {
  const router = useRouter()
  const userId = useAuthStore((state) => state.auth.user?.id)
  const [initial] = useState<AnalyticsView>(() => ({
    filters: buildDefaultDashboardFilters(preferences),
    allTime: false,
    sensitiveVisible: true,
  }))
  const view = useAnalyticsStore((state) =>
    state.session && state.session.userId === userId
      ? state.session.view
      : initial
  )

  useEffect(
    () =>
      router.subscribe('onBeforeNavigate', ({ toLocation }) => {
        if (
          toLocation.pathname !== '/model-analytics' &&
          toLocation.pathname !== '/dashboard/flow'
        ) {
          useAnalyticsStore.setState({ session: undefined })
        }
      }),
    [router]
  )

  const update = (changes: Partial<AnalyticsView>) => {
    useAnalyticsStore.setState({
      session: { userId, view: { ...view, ...changes } },
    })
  }
  return {
    ...view,
    setFilters: (filters: DashboardFilters, allTime = false) =>
      update({ filters, allTime }),
    toggleSensitive: () => update({ sensitiveVisible: !view.sensitiveVisible }),
  }
}
