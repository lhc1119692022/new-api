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
import type { AdvancedCustomConfig } from '../types'
import {
  CHANNEL_TYPE_ADVANCED_CUSTOM,
  parseAdvancedCustomConfig,
} from './advanced-custom'

type BodyPassthroughInputs = {
  type: number
  pass_through_body_enabled?: boolean
  model_mapping?: string
  param_override?: string
  system_prompt?: string
  advanced_custom?: string
}

type BodyPassthroughState = {
  blocker?: string
  conflict?: {
    field: 'advanced_custom' | 'pass_through_body_enabled'
    message: string
  }
}

// Match AdvancedCustomRoute.UsesJSONBody. Unknown custom paths may carry
// opaque uploads, so a channel-wide mapping is not a body rewrite there.
const jsonBodyPaths = new Set([
  '/v1/chat/completions',
  '/v1/responses',
  '/v1/responses/compact',
  '/v1/alpha/search',
  '/v1/tools/search',
  '/v1/tools/fetch',
  '/v1/messages',
  '/v1/rerank',
  '/v1/images/generations',
  '/v1/embeddings',
  '/v1/completions',
  '/v1/audio/speech',
  '/v1/moderations',
])

function usesJsonBody(path: string): boolean {
  return (
    jsonBodyPaths.has(path) ||
    (path.startsWith('/v1beta/models/') &&
      (path.includes(':generateContent') ||
        path.includes(':streamGenerateContent')))
  )
}

function parseRules(source: string | undefined): Record<string, unknown> {
  if (!source?.trim()) return {}
  try {
    const parsed = JSON.parse(source)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed
    }
  } catch {
    // The field's JSON validator owns syntax errors while a rule is edited.
  }
  return {}
}

function hasParamOverride(source: string | undefined): boolean {
  const rules = parseRules(source)
  const keys = Object.keys(rules)
  if (keys.length === 1 && Array.isArray(rules.operations)) {
    return rules.operations.length > 0
  }
  return keys.length > 0
}

function rewriteConflict(
  values: BodyPassthroughInputs,
  modelInBody: boolean
): string | undefined {
  if (
    modelInBody &&
    Object.entries(parseRules(values.model_mapping)).some(
      ([from, to]) => typeof to === 'string' && to !== '' && from !== to
    )
  ) {
    return 'Raw body passthrough conflicts with model mapping. Disable passthrough or remove the mapping.'
  }
  if (values.system_prompt) {
    return 'Raw body passthrough conflicts with the system prompt. Disable passthrough or clear the prompt.'
  }
  if (hasParamOverride(values.param_override)) {
    return 'Raw body passthrough conflicts with request body overrides. Disable passthrough or remove the overrides.'
  }
}

/** A blocker prevents enabling raw forwarding; only an active conflict prevents saving. */
export function getBodyPassthroughState(
  values: BodyPassthroughInputs,
  config?: AdvancedCustomConfig | null
): BodyPassthroughState {
  if (config === undefined && values.type === CHANNEL_TYPE_ADVANCED_CUSTOM) {
    config = parseAdvancedCustomConfig(values.advanced_custom)
  }
  const routes = config?.advanced_routes
  const jsonRoutes = routes?.filter((route) =>
    usesJsonBody(route.incoming_path?.trim() ?? '')
  )
  const conversion = routes?.some(
    (route) => route.converter && route.converter !== 'none'
  )
  if (!conversion && jsonRoutes?.length === 0) return {}
  // Native Gemini sends its model in the URL, not in the request body.
  const modelInBody = jsonRoutes
    ? jsonRoutes.some((route) => !route.incoming_path?.includes('{model}'))
    : values.type !== 24
  const blocker = conversion
    ? 'Raw body passthrough conflicts with protocol conversion. Disable channel passthrough or use native routes.'
    : rewriteConflict(values, modelInBody)
  if (values.pass_through_body_enabled && blocker) {
    return {
      blocker,
      conflict: { field: 'pass_through_body_enabled', message: blocker },
    }
  }

  const rawRoutes = jsonRoutes?.filter(
    (route) => route.pass_through_body_enabled
  )
  if (rawRoutes?.length) {
    const message = rewriteConflict(
      values,
      rawRoutes.some((route) => !route.incoming_path?.includes('{model}'))
    )
    if (message) {
      return { blocker, conflict: { field: 'advanced_custom', message } }
    }
  }
  return { blocker }
}
