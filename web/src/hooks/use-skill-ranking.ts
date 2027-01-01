import { useEffect, useState } from 'react'

import type { SkillStats } from '@/lib/skill-catalog'

const empty: SkillStats = { mine: {}, hot: {} }

type Session = {
  account: number | undefined
  headers: () => Promise<Record<string, string> | undefined>
}

// Capture one snapshot per opening; selecting an item must not move its siblings.
export function useSkillRankingSnapshot(open: boolean, session: Session) {
  const { account, headers } = session
  const [snapshot, setSnapshot] = useState<{
    account?: number
    stats: SkillStats
  }>()
  useEffect(() => {
    if (!open) return
    const abort = new AbortController()
    const load = async () => {
      const auth = await headers()
      if (abort.signal.aborted || (account && !auth)) return
      const response = await fetch('/api/agent/skill-picks', {
        headers: auth,
        signal: abort.signal,
        credentials: 'omit',
        redirect: 'error',
      })
      if (!response.ok) return
      const stats = (await response.json()) as SkillStats
      if (!abort.signal.aborted && stats?.mine && stats?.hot) {
        setSnapshot({ account, stats })
      }
    }
    // A ranking outage must not prevent use of the public catalog.
    void load().catch(() => undefined)
    return () => abort.abort()
  }, [open, account, headers])

  function record(skillId: string) {
    if (!account || !skillId || !globalThis.crypto?.randomUUID) return
    const eventId = crypto.randomUUID()
    void headers()
      .then((auth) => {
        if (!auth) return
        return fetch('/api/agent/skill-picks', {
          method: 'POST',
          headers: { ...auth, 'Content-Type': 'application/json' },
          credentials: 'omit',
          redirect: 'error',
          keepalive: true,
          body: JSON.stringify({ skillId, eventId }),
        })
      })
      .catch(() => undefined)
  }
  return {
    stats: snapshot && snapshot.account === account ? snapshot.stats : empty,
    record,
  }
}
