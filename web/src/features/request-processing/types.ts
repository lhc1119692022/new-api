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

export type SecurityTaskType = 'text' | 'image' | 'video' | 'audio' | 'other'
export type SecurityCategoryAction = 'block' | 'ai_trigger'

export type SecurityCategoryConfig = {
  id: string
  enabled: boolean
  action: SecurityCategoryAction
  task_types: SecurityTaskType[]
  custom_words: string[]
  disabled_builtin_words: string[]
}

export type SecurityPrefilterConfig = {
  enabled: boolean
  skip_system_and_tools: boolean
  normalize_unicode: boolean
  default_reject_message: string
  categories: SecurityCategoryConfig[]
}

export type SecurityLexiconSyncState = {
  version: string
  synced_word_count: number
  synced_at: number
}

export type SecurityGuardConfig = {
  schema_version?: number
  prefilter: SecurityPrefilterConfig
  lexicon_sync: SecurityLexiconSyncState
}

export type SecurityCategoryView = {
  id: string
  code: string
  name: string
  name_en: string
  description: string
  description_en: string
  tone: 'danger' | 'warning' | 'info' | 'purple' | 'orange'
  enabled: boolean
  action: SecurityCategoryAction
  task_types: SecurityTaskType[]
  builtin_count: number
  custom_count: number
  disabled_count: number
  active_count: number
  total_count: number
  block_count: number
}

export type SecurityLexiconSummary = {
  version: string
  total_words: number
  active_words: number
  block_active_words: number
  block_total_words: number
  trigger_active_words: number
  trigger_total_words: number
  custom_words: number
  disabled_words: number
  needs_sync: boolean
}

export type SecurityGuardStats = {
  prefilter_checks: number
  prefilter_blocks: number
  category_blocks: Record<string, number>
  ai_reviews: number
  ai_blocks: number
  builtin_bypass_saved: number
  result_cache_hits: number
  result_cache_entries: number
  ai_api_calls: number
  average_latency_ms: number
  prompt_input_tokens: number
  prompt_cached_tokens: number
  prompt_cache_rate: number
  ai_error_count: number
  recent_block_count: number
  recent_all_count: number
}

export type SecurityGuardState = {
  config: SecurityGuardConfig
  categories: SecurityCategoryView[]
  lexicon: SecurityLexiconSummary
  stats: SecurityGuardStats
}

export type SecurityCategoryWords = {
  id: string
  name: string
  name_en: string
  builtin_words: string[]
  custom_words: string[]
  disabled_builtin_words: string[]
}

export type SecurityGuardRecord = {
  id: number
  timestamp: number
  request_id: string
  user_id: number
  username: string
  model: string
  task_type: SecurityTaskType
  layer?: 'prefilter' | 'ai_review'
  action: 'block' | 'allow' | 'error'
  category: string
  risk_score: number
  reason: string
  latency_ms: number
  cached: boolean
  prompt_cached_tokens: number
  prompt_input_tokens: number
  prompt_excerpt: string
  matched_triggers?: string[]
}

export type SecurityGuardRecordsResponse = {
  items: SecurityGuardRecord[]
  block_count: number
  all_count: number
}

export type RequestPluginInstanceStats = {
  total_runs: number
  rejected_count: number
  fail_open_count: number
  error_count: number
  total_duration_ms: number
  avg_duration_ms: number
}
