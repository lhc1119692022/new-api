import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'

import type { StudioMode } from '@/features/creation/presets'
import type { PricingModel } from '@/features/pricing/types'
import { useAuthStore } from '@/stores/auth-store'

import {
  pickDefaultBillingKey,
  readRecentBillingKeyUsage,
  recordRecentBillingKeyUsage,
} from '../lib/default-billing-key'
import {
  playgroundCreatedKeySchema,
  type PlaygroundCreatedKey,
} from '../lib/workspace-search'
import { isEligibleBillingKey, useBillingKeys } from './use-billing-keys'

export interface PlaygroundKeyAutoSelectOptions {
  enabled: boolean
  ready: boolean
  userGroup: string
  activeMode: StudioMode
  requestedModel?: string
  requestedGroup?: string
  catalogModels: readonly PricingModel[]
  autoGroups?: readonly string[]
}

export interface UsePlaygroundKeySelectionOptions {
  autoSelect?: PlaygroundKeyAutoSelectOptions
}

export function usePlaygroundKeySelection(
  options?: UsePlaygroundKeySelectionOptions
) {
  const queryClient = useQueryClient()
  const router = useRouter()
  const owner = useAuthStore((state) => state.auth.user?.id)
  const keys = useBillingKeys()
  const [selection, setSelection] = useState<
    (PlaygroundCreatedKey & { auto?: boolean }) | null
  >(null)
  const pending = useRef<PlaygroundCreatedKey | undefined>(undefined)
  const manualChoiceOwner = useRef<number | undefined>(undefined)
  const selectionVersion = useRef(0)

  const autoSelect = options?.autoSelect
  const autoEnabled = autoSelect?.enabled ?? true
  const autoReady = autoSelect?.ready ?? true
  const autoUserGroup = autoSelect?.userGroup ?? ''
  const autoActiveMode = autoSelect?.activeMode ?? 'chat'
  const autoRequestedModel = autoSelect?.requestedModel
  const autoRequestedGroup = autoSelect?.requestedGroup
  const autoCatalogModels = autoSelect?.catalogModels
  const autoGroups = autoSelect?.autoGroups
  const routeHandoff = router.state.location.state.playgroundCreatedKey

  useEffect(() => {
    const handoff = router.state.location.state.playgroundCreatedKey
    if (handoff === undefined) return
    pending.current = playgroundCreatedKeySchema.safeParse(handoff).data
    void router.navigate({
      to: '/playground',
      search: true,
      hash: true,
      replace: true,
      resetScroll: false,
      state: (current) => {
        const remaining = { ...current }
        delete remaining.playgroundCreatedKey
        return remaining
      },
    })
  }, [router])

  useEffect(() => {
    const created = pending.current
    if (!created) return
    if (created.owner !== owner || keys.error) {
      pending.current = undefined
      return
    }
    if (keys.loading) return
    pending.current = undefined
    if (keys.eligible.some((key) => key.id === created.id)) {
      manualChoiceOwner.current = created.owner
      recordRecentBillingKeyUsage(created.owner, created.id)
      setSelection({ ...created, auto: false })
    }
  }, [owner, keys.eligible, keys.error, keys.loading])

  useEffect(() => {
    if (!owner || !autoEnabled || !autoReady) return
    if (keys.loading || keys.error || !keys.eligible.length) return
    if (pending.current || routeHandoff !== undefined) return
    if (selection && selection.owner === owner) return
    if (manualChoiceOwner.current === owner) return

    const picked = pickDefaultBillingKey({
      eligible: keys.eligible,
      userGroup: autoUserGroup,
      activeMode: autoActiveMode,
      requestedModel: autoRequestedModel,
      requestedGroup: autoRequestedGroup,
      catalogModels: autoCatalogModels ?? [],
      autoGroups,
      recentUsage: readRecentBillingKeyUsage(owner),
    })
    if (picked) {
      setSelection({ owner, id: picked.id, auto: true })
    }
  }, [
    owner,
    autoEnabled,
    autoReady,
    keys.loading,
    keys.error,
    keys.eligible,
    routeHandoff,
    selection,
    autoUserGroup,
    autoActiveMode,
    autoRequestedModel,
    autoRequestedGroup,
    autoCatalogModels,
    autoGroups,
  ])

  const select = (id: number | null) => {
    selectionVersion.current += 1
    pending.current = undefined
    manualChoiceOwner.current = owner
    if (id && owner && keys.eligible.some((key) => key.id === id)) {
      recordRecentBillingKeyUsage(owner, id)
      setSelection({ owner, id, auto: false })
      return
    }
    setSelection(null)
  }

  const selectCreated = async (id?: number): Promise<number | null> => {
    const expectedOwner = useAuthStore.getState().auth.user?.id
    const created = playgroundCreatedKeySchema.safeParse({
      id,
      owner: expectedOwner,
    })
    const version = ++selectionVersion.current
    pending.current = undefined
    void queryClient.invalidateQueries({ queryKey: ['tokens'] })
    const result = await keys.retry()
    if (selectionVersion.current !== version) return null
    if (!created.success || result.isError || !result.data) return null
    if (useAuthStore.getState().auth.user?.id !== created.data.owner) {
      return null
    }
    const matched = result.data.some(
      (key) => key.id === created.data.id && isEligibleBillingKey(key)
    )
    if (!matched) return null
    manualChoiceOwner.current = created.data.owner
    recordRecentBillingKeyUsage(created.data.owner, created.data.id)
    setSelection({ ...created.data, auto: false })
    return created.data.id
  }

  return {
    keys,
    id: selection && selection.owner === owner ? selection.id : null,
    isAutoSelected: Boolean(
      selection && selection.owner === owner && selection.auto
    ),
    select,
    selectCreated,
  }
}
