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
import type { ModelCapabilityCategory } from '@/lib/model-task-capabilities'
import type { TimeGranularity } from '@/lib/time'

// ============================================================================
// Quota & Usage Data Types
// ============================================================================

export interface QuotaDataItem {
  id?: number
  user_id?: number
  username?: string
  model_name?: string
  created_at: number
  input_tokens?: number
  output_tokens?: number
  cache_read_tokens?: number
  cache_creation_tokens?: number
  token_used?: number
  count?: number
  quota?: number
  /** Only inference rows participate in standard pricing; absent on older servers. */
  text_inference?: boolean
  /** The same hourly model aggregate can include both media and text. */
  has_non_text?: boolean
  official_quota?: number
}

export interface FlowQuotaDataItem {
  user_id?: number
  username?: string
  node_name?: string
  use_group?: string
  token_id?: number
  token_name?: string
  channel_id?: number
  channel_name?: string
  model_name?: string
  token_used?: number
  count?: number
  quota?: number
}

export type FlowMetric = 'quota' | 'tokens' | 'requests'

export type FlowOverflowMode = 'aggregate' | 'hide'

export type FlowRole = 'user' | 'admin' | 'root'

export type FlowNodeKind =
  | 'user'
  | 'node'
  | 'token'
  | 'group'
  | 'model'
  | 'channel'

export interface FlowNodeFilter {
  kind: FlowNodeKind
  id: string
}

export interface FlowLinkSelection {
  source: string
  target: string
}

export interface FlowBuildOptions {
  role?: FlowRole
  selectedUsers?: string[]
  selectedNodes?: FlowNodeFilter[]
  activeNode?: FlowNodeFilter
  activeLink?: FlowLinkSelection
  colorPalette?: readonly string[]
  visibleStages?: FlowNodeKind[]
  topNodeLimit?: number
  overflowMode?: FlowOverflowMode
  // When true, sensitive node labels (users, tokens, nodes, groups, channels)
  // are partially masked in the rendered graph while keeping node identity so
  // the Sankey shape stays intact.
  maskSensitive?: boolean
  // Resolves the label for a token whose record no longer exists (deleted).
  // Lets the caller inject a localized string such as "Deleted (123)".
  deletedTokenLabel?: (tokenId: number) => string
  otherNodeLabel?: (kind: FlowNodeKind) => string
}

export interface DashboardFlowNode {
  id: string
  label: string
  kind: FlowNodeKind
  value: number
  requests: number
  quota: number
  tokens: number
  color: string
  colorKey: string
  highlighted?: boolean
  dimmed?: boolean
}

export interface DashboardFlowLink {
  source: string
  target: string
  value: number
  requests: number
  quota: number
  tokens: number
  sourceLabel: string
  targetLabel: string
  color: string
  linkColor: string
  linkAlpha: number
  hoverColor: string
  colorKey: string
  share: number
  highlighted?: boolean
  dimmed?: boolean
}

export interface DashboardFlowGraph {
  nodes: DashboardFlowNode[]
  links: DashboardFlowLink[]
}

export interface FlowUserFilterOption {
  value: string
  label: string
  valueLabel: string
  valueRaw: number
  color: string
}

export interface FlowNodeFilterOption {
  kind: FlowNodeKind
  value: string
  label: string
  valueLabel: string
  valueRaw: number
  color: string
}

export interface FlowFilterOptions {
  users: FlowUserFilterOption[]
  nodes: FlowNodeFilterOption[]
}

export interface FlowSummary {
  quota: number
  tokens: number
  requests: number
}

export interface ProcessedFlowData {
  summary: FlowSummary
  flow: DashboardFlowGraph
  filterOptions: FlowFilterOptions
}

// ============================================================================
// Uptime Monitoring Types
// ============================================================================

export interface UptimeMonitor {
  name: string
  uptime: number
  uptimeKnown?: boolean
  latencyMs?: number
  status: number
  group?: string
}

export interface UptimeGroupResult {
  categoryName: string
  monitors: UptimeMonitor[]
}

// ============================================================================
// Dashboard Filter Types
// ============================================================================

export interface DashboardFilters {
  start_timestamp?: Date
  end_timestamp?: Date
  time_granularity?: TimeGranularity
  username?: string
}

export type ConsumptionDistributionChartType = 'bar' | 'area'

export type ModelAnalyticsChartTab = 'trend' | 'proportion' | 'top'

export interface DashboardChartPreferences {
  consumptionDistributionChart: ConsumptionDistributionChartType
  modelAnalyticsChart: ModelAnalyticsChartTab
  defaultTimeRangeDays: number
  defaultTimeGranularity: TimeGranularity
}

// User analytics selections are held by the dashboard parent so they survive
// switching between dashboard sub-sections, matching the model/flow filters.
export interface UserChartsFilters {
  timeGranularity: TimeGranularity
  selectedRange: number
  topUserLimit: number
}

// ============================================================================
// API Info Types
// ============================================================================

export interface ApiInfoItem {
  id?: number
  url: string
  route: string
  description: string
  color: string
}

export interface PingStatus {
  latency: number | null
  testing: boolean
  error: boolean
}

export type PingStatusMap = Record<string, PingStatus>

// ============================================================================
// Chart Types
// ============================================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type VChartSpec = Record<string, any>

export interface ProcessedChartData {
  spec_pie: VChartSpec
  spec_line: VChartSpec
  spec_area: VChartSpec
  spec_model_line: VChartSpec
  spec_rank_bar: VChartSpec
  totalQuotaDisplay: string
  totalCountDisplay: string
}

export interface ProcessedUserChartData {
  spec_user_rank: VChartSpec
  spec_user_trend: VChartSpec
}

// ============================================================================
// Announcement Types
// ============================================================================

export interface AnnouncementItem {
  id?: number
  title?: string
  category?: string
  kindLabel?: string
  content: string
  images?: string[]
  publishDate?: string
  type?: 'default' | 'ongoing' | 'success' | 'warning' | 'error'
  extra?: string
}

// ============================================================================
// FAQ Types
// ============================================================================

export interface FAQItem {
  id?: number
  question: string
  answer: string
}

// ============================================================================
// Real-Request Group Channel Status Types
// ============================================================================

export type GroupChannelHealthStatus =
  | 'operational'
  | 'degraded'
  | 'outage'
  | 'idle'

export interface GroupChannelStatusPoint {
  ts: number
  request_count: number
  success_count: number
  success_rate: number
  avg_latency_ms: number
  avg_ttft_ms: number
  avg_tps: number
}

export interface GroupChannelStatusModel {
  model_name: string
  status?: GroupChannelHealthStatus
  series?: GroupChannelStatusPoint[]
  model_kind?: ModelCapabilityCategory
  capabilities?: ModelCapabilityCategory[]
  /** Per-request output kinds for models with more than one catalog capability. */
  task_metrics?: GroupChannelStatusModel[]
  metric_focus?: 'cache_rate' | 'duration'
  request_count: number
  success_count: number
  success_rate: number
  avg_latency_ms: number
  last_latency_ms?: number
  last_sample_at?: number
  avg_ttft_ms: number
  avg_tps: number
  tps_insufficient?: boolean
  cache_hit_rate?: number
}

export interface GroupChannelProbeSummary {
  last_tested_at: number
  tested_model: string
  success: boolean
  latency_ms: number
  median_latency_ms?: number
  recent_samples: number
  recent_success_rate: number
  recent_models?: string[]
}

export interface GroupChannelStatusVendor {
  name: string
  icon?: string
}

export interface GroupChannelStatusItem {
  group: string
  description: string
  ratio: number
  is_auto?: boolean
  status: GroupChannelHealthStatus
  capabilities?: ModelCapabilityCategory[]
  vendors?: string[]
  media_only?: boolean
  metric_focus?: 'cache_rate' | 'duration'
  enabled_models: number
  has_active_channels: boolean
  request_count: number
  success_count: number
  success_rate: number
  avg_latency_ms: number
  last_latency_ms?: number
  last_sample_at?: number
  avg_ttft_ms: number
  avg_tps: number
  tps_insufficient?: boolean
  cache_hit_rate?: number
  series: GroupChannelStatusPoint[]
  top_models: GroupChannelStatusModel[]
  recent_probe?: GroupChannelProbeSummary
}

export interface GroupChannelStatusSummary {
  total_groups: number
  operational_groups: number
  degraded_groups: number
  outage_groups: number
  idle_groups: number
  total_requests: number
  success_rate: number
  avg_latency_ms: number
  avg_ttft_ms: number
  avg_tps: number
  tps_insufficient?: boolean
}

export interface GroupChannelStatusResponse {
  window_hours: number
  window_start: number
  window_end: number
  bucket_seconds: number
  model_bucket_seconds?: number
  summary: GroupChannelStatusSummary
  groups: GroupChannelStatusItem[]
  vendors?: GroupChannelStatusVendor[]
  custom_order?: string[]
}
