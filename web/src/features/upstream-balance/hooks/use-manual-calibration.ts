import { useEffect, useState } from 'react'

import { formatEditableNumber, parseOptionalNumber } from '../lib/format'
import type {
  UpstreamBalanceChannelView,
  UpstreamBalanceSiteView,
} from '../types'

type BalanceTarget = UpstreamBalanceSiteView | UpstreamBalanceChannelView

export function useManualCalibration(
  open: boolean,
  target: BalanceTarget | null,
  manual: boolean
) {
  const principal = target?.config.manual_balance_cny ?? null
  const active =
    principal != null &&
    (target?.effective_provider === 'manual' || !!target?.manual_usage)
  // Ignored sites hide live snapshots but retain the independent ledger.
  const spent = target?.manual_usage?.spent_cny ?? 0
  const current = active
    ? (target.snapshot.balance_cny ??
      Math.max(0, Number((principal - spent).toFixed(6))))
    : null
  const pending = active ? (target.manual_usage?.pending_count ?? 0) : 0
  const [value, setValue] = useState('')
  const [clearPending, setClearPending] = useState(false)
  const [confirming, setConfirming] = useState(false)
  useEffect(() => {
    setValue(formatEditableNumber(current))
    setClearPending(false)
    setConfirming(false)
  }, [open, target, current])

  const next = manual ? parseOptionalNumber(value) : null
  const changed = next !== current || (pending > 0 && clearPending)
  const needsConfirmation = active && changed
  const version = target?.manual_usage?.version
  const fields = {
    // An unchanged live balance is not the principal that the backend stores.
    manual_balance_cny: changed ? next : principal,
    reset_manual_spent: changed && next !== null,
    ...(needsConfirmation && version && { expected_manual_version: version }),
  }
  return {
    value,
    setValue,
    current,
    next,
    pending,
    clearPending,
    setClearPending,
    needsConfirmation,
    confirming,
    setConfirming,
    fields,
  }
}

export type Calibration = ReturnType<typeof useManualCalibration>
