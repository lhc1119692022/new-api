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
import type { ApiResponse } from '@/features/task-plugins/types'
import { api, type ApiRequestConfig } from '@/lib/api'
import { createServerError } from '@/lib/server-error-message'

import type {
  RequestPluginInstanceStats,
  SecurityCategoryWords,
  SecurityGuardConfig,
  SecurityGuardRecordsResponse,
  SecurityGuardState,
  SecurityGuardTestResult,
} from './types'

const mutationConfig: ApiRequestConfig = {
  skipBusinessError: true,
  skipErrorHandler: true,
}

function requireData<T>(response: ApiResponse<T>): T {
  if (!response.success) {
    throw createServerError(response)
  }
  return response.data
}

export const SECURITY_GUARD_STATE_KEY = ['request-plugin-security-state']
export const SECURITY_GUARD_RECORDS_KEY = ['request-plugin-security-records']
export const REQUEST_PLUGIN_STATS_KEY = ['request-plugin-stats']

export async function getSecurityGuardState() {
  const response = await api.get<ApiResponse<SecurityGuardState>>(
    '/api/request_plugin/security'
  )
  return requireData(response.data)
}

export async function updateSecurityGuardConfig(
  config: SecurityGuardConfig,
  options?: { autoSyncLexicon?: boolean }
) {
  const response = await api.put<ApiResponse<SecurityGuardState>>(
    '/api/request_plugin/security',
    {
      ...config,
      auto_sync_lexicon: options?.autoSyncLexicon ?? false,
    },
    mutationConfig
  )
  return requireData(response.data)
}

export async function getSecurityCategoryWords(categoryId: string) {
  const response = await api.get<ApiResponse<SecurityCategoryWords>>(
    `/api/request_plugin/security/categories/${encodeURIComponent(categoryId)}/words`
  )
  return requireData(response.data)
}

export async function syncSecurityGuardLexicon() {
  const response = await api.post<ApiResponse<SecurityGuardState>>(
    '/api/request_plugin/security/sync_lexicon',
    {},
    mutationConfig
  )
  return requireData(response.data)
}

export async function clearSecurityGuardCache() {
  const response = await api.post<ApiResponse<{ cleared: number }>>(
    '/api/request_plugin/security/clear_cache',
    {},
    mutationConfig
  )
  return requireData(response.data)
}

export async function listSecurityGuardRecords(params: {
  mode: 'blocked' | 'all'
  taskType: string
}) {
  const response = await api.get<ApiResponse<SecurityGuardRecordsResponse>>(
    '/api/request_plugin/security/records',
    {
      params: {
        mode: params.mode,
        task_type: params.taskType,
      },
    }
  )
  return requireData(response.data)
}

export async function clearSecurityGuardRecords() {
  const response = await api.post<ApiResponse<{ cleared: boolean }>>(
    '/api/request_plugin/security/clear_records',
    {},
    mutationConfig
  )
  return requireData(response.data)
}

export async function testSecurityGuardAI(config: SecurityGuardConfig) {
  const response = await api.post<ApiResponse<SecurityGuardTestResult>>(
    '/api/request_plugin/security/test_ai',
    config,
    mutationConfig
  )
  return requireData(response.data)
}

export async function getRequestPluginStats() {
  const response = await api.get<
    ApiResponse<{ stats: Record<string, RequestPluginInstanceStats> }>
  >('/api/request_plugin/stats')
  return requireData(response.data).stats ?? {}
}
