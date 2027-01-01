import { useCallback } from 'react'

import { useSkillRankingSnapshot } from '@/hooks/use-skill-ranking'
import { getFreshAuthHeaders } from '@/lib/auth-session'
import { useAuthStore } from '@/stores/auth-store'

export function useSkillRanking(open: boolean) {
  const account = useAuthStore((state) => state.auth.user?.id)
  const headers = useCallback(async () => {
    if (!account || useAuthStore.getState().auth.user?.id !== account) return
    const values = await getFreshAuthHeaders()
    if (useAuthStore.getState().auth.user?.id === account) return values
  }, [account])
  return useSkillRankingSnapshot(open, { account, headers })
}
