/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useMemo, useSyncExternalStore } from 'react'

import { compileBillingExpression } from '../lib/billing-expression/parser'
import { TIME_FUNCTIONS } from '../lib/billing-expression/types'
import type { PricingModel } from '../types'

const listeners = new Set<() => void>()
let timestamp = Date.now()
let timer: ReturnType<typeof setTimeout> | undefined

function refreshBillingTime(): void {
  timestamp = Date.now()
  listeners.forEach((listener) => listener())
  if (timer) clearTimeout(timer)
  if (listeners.size > 0 && document.visibilityState !== 'hidden') {
    timer = setTimeout(refreshBillingTime, 60000 - (Date.now() % 60000))
  }
}

function subscribeBillingTime(listener: () => void): () => void {
  listeners.add(listener)
  if (listeners.size === 1) {
    document.addEventListener('visibilitychange', refreshBillingTime)
    refreshBillingTime()
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      if (timer) clearTimeout(timer)
      timer = undefined
      document.removeEventListener('visibilitychange', refreshBillingTime)
    }
  }
}

function getBillingTime(): number {
  return timestamp
}
function subscribeWithoutTime(): () => void {
  return () => {}
}
function getNoTime(): undefined {
  return undefined
}

function usesTime(expression: string | null | undefined): boolean {
  if (!expression) return false
  const compiled = compileBillingExpression(expression)
  return (
    compiled.status === 'ready' &&
    TIME_FUNCTIONS.some((name) => compiled.functions.has(name))
  )
}

// Compile rules separately. Concatenating expressions is invalid, and a
// currently inactive group may become the cheapest at a period boundary.
function hasTimePricing(model: PricingModel): boolean {
  return (
    usesTime(model.billing_expr) ||
    Object.values(model.group_billing_exprs ?? {}).some(usesTime) ||
    Boolean(
      model.billing_plugin_variants?.some((variant) =>
        usesTime(variant.billing_expr)
      )
    )
  )
}

/** One minute clock for active time-dependent previews; never used by settlement logs. */
export function useBillingTime(
  expression: string | PricingModel | PricingModel[] | null | undefined,
  enabled = true
): number | undefined {
  const needsTime = useMemo(() => {
    if (!enabled || !expression) return false
    if (typeof expression === 'string') return usesTime(expression)
    if (Array.isArray(expression)) return expression.some(hasTimePricing)
    return hasTimePricing(expression)
  }, [expression, enabled])
  return useSyncExternalStore(
    needsTime ? subscribeBillingTime : subscribeWithoutTime,
    needsTime ? getBillingTime : getNoTime,
    getNoTime
  )
}
