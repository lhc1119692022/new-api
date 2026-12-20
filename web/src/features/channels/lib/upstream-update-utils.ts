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
export function normalizeModelList(models: unknown[] = []): string[] {
  return [
    ...new Set(
      (models || []).map((model) => String(model || '').trim()).filter(Boolean)
    ),
  ]
}

export function parseUpstreamUpdateMeta(settings: unknown): {
  enabled: boolean
  pendingAddModels: string[]
  pendingRemoveModels: string[]
} {
  let parsed: Record<string, unknown> | null = null
  if (settings && typeof settings === 'object' && !Array.isArray(settings)) {
    parsed = settings as Record<string, unknown>
  } else if (typeof settings === 'string') {
    try {
      parsed = JSON.parse(settings)
    } catch {
      parsed = null
    }
  }

  if (!parsed || typeof parsed !== 'object') {
    return { enabled: false, pendingAddModels: [], pendingRemoveModels: [] }
  }

  return {
    enabled: parsed.upstream_model_update_check_enabled === true,
    pendingAddModels: normalizeModelList(
      (parsed.upstream_model_update_last_detected_models as unknown[]) || []
    ),
    pendingRemoveModels: normalizeModelList(
      (parsed.upstream_model_update_last_removed_models as unknown[]) || []
    ),
  }
}

export type UpstreamRatioUpdateStatus =
  | 'ok'
  | 'updated'
  | 'unsupported'
  | 'unmatched'
  | 'unreachable'

export function parseUpstreamRatioUpdateMeta(settings: unknown): {
  enabled: boolean
  lastCheckTime: number
  lastStatus: UpstreamRatioUpdateStatus | ''
  lastUpdatedAt: number
  previousRatio: number | null
  isWarning: boolean
} {
  let parsed: Record<string, unknown> | null = null
  if (settings && typeof settings === 'object' && !Array.isArray(settings)) {
    parsed = settings as Record<string, unknown>
  } else if (typeof settings === 'string') {
    try {
      parsed = JSON.parse(settings)
    } catch {
      parsed = null
    }
  }

  if (!parsed || typeof parsed !== 'object') {
    return {
      enabled: false,
      lastCheckTime: 0,
      lastStatus: '',
      lastUpdatedAt: 0,
      previousRatio: null,
      isWarning: false,
    }
  }

  const enabled = parsed.upstream_ratio_update_check_enabled === true
  const rawStatus =
    typeof parsed.upstream_ratio_update_last_status === 'string'
      ? parsed.upstream_ratio_update_last_status
      : ''
  let lastStatus: UpstreamRatioUpdateStatus | '' = ''
  if (
    rawStatus === 'ok' ||
    rawStatus === 'updated' ||
    rawStatus === 'unsupported' ||
    rawStatus === 'unmatched' ||
    rawStatus === 'unreachable'
  ) {
    lastStatus = rawStatus
  }
  const previousRatio =
    typeof parsed.upstream_ratio_update_previous_ratio === 'number' &&
    Number.isFinite(parsed.upstream_ratio_update_previous_ratio)
      ? parsed.upstream_ratio_update_previous_ratio
      : null
  const isWarning =
    enabled &&
    (lastStatus === 'unsupported' ||
      lastStatus === 'unmatched' ||
      lastStatus === 'unreachable')

  return {
    enabled,
    lastCheckTime:
      typeof parsed.upstream_ratio_update_last_check_time === 'number'
        ? parsed.upstream_ratio_update_last_check_time
        : 0,
    lastStatus,
    lastUpdatedAt:
      typeof parsed.upstream_ratio_update_last_updated_at === 'number'
        ? parsed.upstream_ratio_update_last_updated_at
        : 0,
    previousRatio,
    isWarning,
  }
}
