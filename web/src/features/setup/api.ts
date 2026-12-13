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
import type { QueryClient } from '@tanstack/react-query'

import { api } from '@/lib/api'
import { getServerErrorStatus } from '@/lib/server-error-message'
import { statusQueryOptions } from '@/lib/status-query'

import type { SetupFormValues, SetupResponse } from './types'

const setupCheckedAt = 'setup.confirmedAt'
const setupTtlMs = 60_000

function clearSetupConfirmation() {
  try {
    sessionStorage.removeItem(setupCheckedAt)
  } catch {
    // Setup verification still works without browser storage.
  }
}

/** The public status fetched at startup already contains the server's setup flag. */
export async function isSetupComplete(
  client: QueryClient
): Promise<boolean | undefined> {
  const status = await client.fetchQuery(statusQueryOptions).catch((error) => {
    clearSetupConfirmation()
    // Do not send another request to a throttled service.
    if (getServerErrorStatus(error) === 429) throw error
    return null
  })
  if (status?.setup === true) return true
  if (status?.setup === false) {
    clearSetupConfirmation()
    // The wizard can change this value. Recheck before navigating away from it.
    await client.invalidateQueries({
      queryKey: statusQueryOptions.queryKey,
      refetchType: 'none',
    })
    return false
  }

  // Compatibility for servers without a setup flag. Never trust the persisted
  // branding snapshot or turn an error into a positive setup confirmation.
  const legacy = status != null && !Object.hasOwn(status, 'setup')
  if (legacy) {
    try {
      const checked = Number(sessionStorage.getItem(setupCheckedAt))
      const age = Date.now() - checked
      if (checked > 0 && age >= 0 && age < setupTtlMs) return true
    } catch {
      // A fresh check is required when session storage is unavailable.
    }
  }
  const response = await getSetupStatus()
  if (
    response?.success !== true ||
    typeof response.data?.status !== 'boolean'
  ) {
    return undefined
  }
  if (legacy && response.data.status) {
    try {
      sessionStorage.setItem(setupCheckedAt, String(Date.now()))
    } catch {
      // The next navigation will verify setup again.
    }
  }
  return response.data.status
}

export async function getSetupStatus(): Promise<SetupResponse> {
  clearSetupConfirmation()
  const res = await api.get('/api/setup', {
    // The setup route and wizard always check the current server directly.
    params: {
      t: Date.now(),
    },
  })
  return res.data
}

export async function submitSetup(
  payload: Record<string, unknown>
): Promise<SetupResponse> {
  const res = await api.post('/api/setup', payload)
  return res.data
}

export function buildSetupPayload(
  values: SetupFormValues,
  rootInitialized: boolean
) {
  const { usageMode, ...rest } = values

  const basePayload = {
    SelfUseModeEnabled: usageMode === 'self',
    DemoSiteEnabled: usageMode === 'demo',
  }

  if (rootInitialized) {
    return basePayload
  }

  return {
    ...rest,
    ...basePayload,
  }
}
