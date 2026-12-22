import type { FlowQuotaDataItem } from '@/features/dashboard/types'
import type { PricingData } from '@/features/pricing/types'
import { resolveModelProvider } from '@/lib/model-provider'

import type { UpstreamBalanceSiteView } from '../types'
import type { UpstreamFlowWeightMode } from './upstream-flow'

export const UNASSIGNED_VENDOR_KEY = '__unassigned__'

const CHANNEL_STATUS_ENABLED = 1

export interface UpstreamFlowVendorInfo {
  name: string
  icon?: string
}

export interface UpstreamFlowVendorCatalog {
  modelVendorMap: ReadonlyMap<string, string>
  vendorIconMap: ReadonlyMap<string, string>
  vendorOrder: readonly string[]
  groupOrder: readonly string[]
}

export interface UpstreamFlowFilters {
  vendors: string[]
  models: string[]
  channelIds: number[]
  groups: string[]
}

export const EMPTY_UPSTREAM_FLOW_FILTERS: UpstreamFlowFilters = {
  vendors: [],
  models: [],
  channelIds: [],
  groups: [],
}

export type UpstreamFlowFacetTone =
  | 'healthy'
  | 'low'
  | 'error'
  | 'disabled'
  | 'neutral'

export interface UpstreamFlowFacetOption {
  value: string
  label: string
  secondary?: string
  iconKey?: string
  statusTone?: UpstreamFlowFacetTone
  enabledChannelCount: number
  channelCount: number
  modelCount?: number
  usageValue: number
}

export interface UpstreamFlowFilterFacets {
  vendors: UpstreamFlowFacetOption[]
  models: UpstreamFlowFacetOption[]
}

const VENDOR_ALIAS_CANDIDATES: Readonly<Record<string, readonly string[]>> = {
  Gemini: ['Google', 'Gemini'],
  Qwen: ['Alibaba', 'Qwen', '阿里云', '通义千问'],
  Zhipu: ['智谱', 'Zhipu', 'Zhipu AI', 'GLM'],
  Doubao: ['字节跳动', 'ByteDance', 'Doubao', '火山引擎'],
  Kling: ['快手', 'Kling', 'Kuaishou'],
  Jimeng: ['即梦', 'Jimeng'],
  Baidu: ['百度', 'Baidu'],
  Tencent: ['腾讯', 'Tencent'],
  iFlytek: ['讯飞', 'iFlytek'],
  Yi: ['零一万物', 'Yi', '01.AI'],
  '360 AI': ['360', '360 AI'],
  Microsoft: ['Microsoft', '微软', 'Azure'],
}

function finiteNumber(value: unknown): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

export function isChannelEnabled(status: number): boolean {
  return status === CHANNEL_STATUS_ENABLED
}

export function parseChannelGroups(group: string | undefined): string[] {
  if (!group) return ['default']
  const seen = new Set<string>()
  const result: string[] = []
  for (const part of group.split(',')) {
    const trimmed = part.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    result.push(trimmed)
  }
  return result.length > 0 ? result : ['default']
}

export function parseChannelModels(models: string | undefined): string[] {
  if (!models) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const part of models.split(',')) {
    const trimmed = part.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    result.push(trimmed)
  }
  return result
}

function usageMetricValue(
  mode: Exclude<UpstreamFlowWeightMode, 'topology' | 'balance'>,
  row: FlowQuotaDataItem
): number {
  if (mode === 'requests') return finiteNumber(row.count)
  if (mode === 'tokens') return finiteNumber(row.token_used)
  return finiteNumber(row.quota)
}

function compareText(left: string, right: string): number {
  const insensitive = left.localeCompare(right, 'en', {
    sensitivity: 'base',
    numeric: true,
  })
  if (insensitive !== 0) return insensitive
  return left.localeCompare(right, 'en', { numeric: true })
}

function buildOrderRank(
  order: readonly string[] | undefined
): Map<string, number> {
  const exact = new Map<string, number>()
  const lower = new Map<string, number>()
  if (!order) return exact
  for (const [index, entry] of order.entries()) {
    const trimmed = entry.trim()
    if (!trimmed) continue
    if (!exact.has(trimmed)) exact.set(trimmed, index)
    const normalized = trimmed.toLowerCase()
    if (!lower.has(normalized)) lower.set(normalized, index)
  }
  const merged = new Map<string, number>(lower)
  for (const [key, value] of exact.entries()) {
    merged.set(key, value)
  }
  return merged
}

function resolveRank(ranks: Map<string, number>, value: string): number {
  const exact = ranks.get(value)
  if (exact !== undefined) return exact
  const lower = ranks.get(value.toLowerCase())
  if (lower !== undefined) return lower
  return Number.POSITIVE_INFINITY
}

export function buildUpstreamFlowVendorCatalog(
  pricingData: PricingData | undefined | null,
  filterOrder?: { vendors?: readonly string[]; groups?: readonly string[] }
): UpstreamFlowVendorCatalog {
  const modelVendorMap = new Map<string, string>()
  const vendorIconMap = new Map<string, string>()
  const vendorOrder = filterOrder?.vendors ? [...filterOrder.vendors] : []
  const groupOrder = filterOrder?.groups ? [...filterOrder.groups] : []

  if (
    !Array.isArray(pricingData?.data) ||
    !Array.isArray(pricingData?.vendors)
  ) {
    return {
      modelVendorMap,
      vendorIconMap,
      vendorOrder,
      groupOrder,
    }
  }

  const vendorById = new Map<number, { name: string; icon: string }>()
  for (const vendor of pricingData.vendors) {
    if (!vendor || typeof vendor.name !== 'string') continue
    const name = vendor.name.trim()
    if (!name) continue
    const icon = typeof vendor.icon === 'string' ? vendor.icon.trim() : ''
    vendorById.set(vendor.id, { name, icon })
    if (!vendorIconMap.has(name) || (icon && !vendorIconMap.get(name))) {
      vendorIconMap.set(name, icon)
    }
  }

  for (const model of pricingData.data) {
    if (!model || typeof model.model_name !== 'string') continue
    const modelName = model.model_name.trim()
    if (!modelName) continue
    const byId = model.vendor_id ? vendorById.get(model.vendor_id) : undefined
    const rawName = byId?.name ?? model.vendor_name?.trim() ?? ''
    if (!rawName) continue
    if (!modelVendorMap.has(modelName)) {
      modelVendorMap.set(modelName, rawName)
    }
    if (!vendorIconMap.has(rawName)) {
      vendorIconMap.set(rawName, byId?.icon ?? model.vendor_icon?.trim() ?? '')
    }
  }

  return {
    modelVendorMap,
    vendorIconMap,
    vendorOrder,
    groupOrder,
  }
}

function findCanonicalCatalogVendor(
  candidateNames: readonly string[],
  catalog: UpstreamFlowVendorCatalog | undefined
): string | null {
  if (!catalog) return null
  const lowerToCanonical = new Map<string, string>()
  for (const name of catalog.vendorIconMap.keys()) {
    const key = name.toLowerCase()
    if (!lowerToCanonical.has(key)) {
      lowerToCanonical.set(key, name)
    }
  }
  for (const name of catalog.vendorOrder) {
    const trimmed = name.trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (!lowerToCanonical.has(key)) {
      lowerToCanonical.set(key, trimmed)
    }
  }
  for (const candidate of candidateNames) {
    const matched = lowerToCanonical.get(candidate.toLowerCase())
    if (matched) return matched
  }
  return null
}

export function resolveFlowModelVendor(
  modelName: string,
  catalog?: UpstreamFlowVendorCatalog
): UpstreamFlowVendorInfo | null {
  const trimmed = modelName.trim()
  if (!trimmed) return null

  const catalogVendor = catalog?.modelVendorMap.get(trimmed)
  if (catalogVendor) {
    const catalogIcon = catalog?.vendorIconMap.get(catalogVendor)
    return {
      name: catalogVendor,
      icon: catalogIcon || resolveModelProvider(trimmed)?.icon || undefined,
    }
  }

  const provider = resolveModelProvider(trimmed)
  if (!provider) return null

  const candidates = VENDOR_ALIAS_CANDIDATES[provider.name] ?? [provider.name]
  const canonical = findCanonicalCatalogVendor(candidates, catalog)
  if (canonical) {
    const catalogIcon = catalog?.vendorIconMap.get(canonical)
    return {
      name: canonical,
      icon: catalogIcon || provider.icon || undefined,
    }
  }

  return {
    name: provider.name,
    icon: provider.icon || undefined,
  }
}

export function resolveFlowModelVendorKey(
  modelName: string,
  catalog?: UpstreamFlowVendorCatalog
): string {
  return (
    resolveFlowModelVendor(modelName, catalog)?.name ?? UNASSIGNED_VENDOR_KEY
  )
}

export function hasActiveUpstreamFlowFilters(
  filters?: Partial<UpstreamFlowFilters>
): boolean {
  if (!filters) return false
  return Boolean(
    filters.vendors?.length ||
    filters.models?.length ||
    filters.channelIds?.length ||
    filters.groups?.length
  )
}

export function countActiveUpstreamFlowFilters(
  filters?: Partial<UpstreamFlowFilters>
): number {
  if (!filters) return 0
  return (
    (filters.vendors?.length ?? 0) +
    (filters.models?.length ?? 0) +
    (filters.channelIds?.length ?? 0) +
    (filters.groups?.length ?? 0)
  )
}

export function pruneIncompatibleModelFilters(
  nextVendors: readonly string[],
  selectedModels: readonly string[],
  catalog?: UpstreamFlowVendorCatalog
): string[] {
  if (nextVendors.length === 0) return [...selectedModels]
  const allowedVendors = new Set(nextVendors)
  return selectedModels.filter((modelName) =>
    allowedVendors.has(resolveFlowModelVendorKey(modelName, catalog))
  )
}

function channelCountsToTone(
  enabledChannelCount: number,
  channelCount: number
): UpstreamFlowFacetTone {
  if (channelCount === 0) return 'neutral'
  if (enabledChannelCount === 0) return 'error'
  if (enabledChannelCount < channelCount) return 'low'
  return 'healthy'
}

interface FacetAccumulator {
  label: string
  secondary?: string
  iconKey?: string
  statusTone?: UpstreamFlowFacetTone
  channelIds: Set<number>
  enabledChannelIds: Set<number>
  modelSet?: Set<string>
  usageValue: number
}

function ensureAccumulator(
  store: Map<string, FacetAccumulator>,
  key: string,
  create: () => FacetAccumulator
): FacetAccumulator {
  let existing = store.get(key)
  if (!existing) {
    existing = create()
    store.set(key, existing)
  }
  return existing
}

function recordChannel(
  acc: FacetAccumulator,
  channelId: number,
  enabled: boolean,
  usageValue: number,
  modelName?: string
): void {
  acc.channelIds.add(channelId)
  if (enabled) {
    acc.enabledChannelIds.add(channelId)
  }
  if (modelName !== undefined && acc.modelSet) {
    acc.modelSet.add(modelName)
  }
  acc.usageValue += usageValue
}

function buildCanonicalVendorIconLookup(
  catalog: UpstreamFlowVendorCatalog | undefined
): Map<string, string> {
  const icons = new Map<string, string>()
  if (!catalog) return icons
  for (const [name, icon] of catalog.vendorIconMap.entries()) {
    if (icon) icons.set(name, icon)
  }
  return icons
}

export interface BuildUpstreamFlowFilterFacetsParams {
  sites: readonly UpstreamBalanceSiteView[]
  mode: UpstreamFlowWeightMode
  flowRows?: readonly FlowQuotaDataItem[]
  enabledOnly?: boolean
  filters: UpstreamFlowFilters
  catalog?: UpstreamFlowVendorCatalog
  unassignedVendorLabel: string
}

export function buildUpstreamFlowFilterFacets(
  params: BuildUpstreamFlowFilterFacetsParams
): UpstreamFlowFilterFacets {
  const isStaticMode = params.mode === 'topology' || params.mode === 'balance'
  const enabledOnly = params.enabledOnly ?? false
  const vendorSet = new Set(params.filters.vendors)
  const channelIdSet = new Set(params.filters.channelIds)
  const groupSet = new Set(params.filters.groups)
  const hasVendorFilter = vendorSet.size > 0
  const hasChannelFilter = channelIdSet.size > 0
  const hasGroupFilter = groupSet.size > 0

  const vendorCache = new Map<string, UpstreamFlowVendorInfo | null>()
  const resolveVendor = (modelName: string): UpstreamFlowVendorInfo | null => {
    if (vendorCache.has(modelName)) {
      return vendorCache.get(modelName) ?? null
    }
    const resolved = resolveFlowModelVendor(modelName, params.catalog)
    vendorCache.set(modelName, resolved)
    return resolved
  }

  const vendorAcc = new Map<string, FacetAccumulator>()
  const modelAcc = new Map<string, FacetAccumulator>()

  const channelById = new Map<
    number,
    {
      enabled: boolean
      groups: string[]
      models: string[]
    }
  >()

  for (const site of params.sites) {
    for (const channel of site.channels) {
      channelById.set(channel.channel_id, {
        enabled: isChannelEnabled(channel.channel_status),
        groups: parseChannelGroups(channel.group),
        models: parseChannelModels(channel.models),
      })
    }
  }

  const matchesVendor = (vendorKey: string): boolean =>
    !hasVendorFilter || vendorSet.has(vendorKey)

  const addVendorEntry = (
    vendorKey: string,
    vendorInfo: UpstreamFlowVendorInfo | null,
    channelId: number,
    enabled: boolean,
    usage: number,
    modelName: string
  ) => {
    const acc = ensureAccumulator(vendorAcc, vendorKey, () => ({
      label: vendorInfo?.name ?? params.unassignedVendorLabel,
      iconKey: vendorInfo?.icon,
      channelIds: new Set<number>(),
      enabledChannelIds: new Set<number>(),
      modelSet: new Set<string>(),
      usageValue: 0,
    }))
    if (!acc.iconKey && vendorInfo?.icon) {
      acc.iconKey = vendorInfo.icon
    }
    recordChannel(acc, channelId, enabled, usage, modelName)
  }

  const addModelEntry = (
    modelName: string,
    vendorInfo: UpstreamFlowVendorInfo | null,
    channelId: number,
    enabled: boolean,
    usage: number
  ) => {
    const acc = ensureAccumulator(modelAcc, modelName, () => ({
      label: modelName,
      secondary: vendorInfo?.name ?? params.unassignedVendorLabel,
      iconKey: vendorInfo?.icon,
      channelIds: new Set<number>(),
      enabledChannelIds: new Set<number>(),
      usageValue: 0,
    }))
    if (!acc.iconKey && vendorInfo?.icon) {
      acc.iconKey = vendorInfo.icon
    }
    recordChannel(acc, channelId, enabled, usage)
  }

  if (isStaticMode) {
    for (const site of params.sites) {
      for (const channel of site.channels) {
        const entry = channelById.get(channel.channel_id)
        if (!entry) continue
        if (enabledOnly && !entry.enabled) continue
        if (hasChannelFilter && !channelIdSet.has(channel.channel_id)) continue
        if (
          hasGroupFilter &&
          !entry.groups.some((group) => groupSet.has(group))
        ) {
          continue
        }

        for (const modelName of entry.models) {
          const info = resolveVendor(modelName)
          const vendorKey = info?.name ?? UNASSIGNED_VENDOR_KEY
          addVendorEntry(
            vendorKey,
            info,
            channel.channel_id,
            entry.enabled,
            0,
            modelName
          )
          if (matchesVendor(vendorKey)) {
            addModelEntry(modelName, info, channel.channel_id, entry.enabled, 0)
          }
        }
      }
    }
  } else {
    const usageMode = params.mode as Exclude<
      UpstreamFlowWeightMode,
      'topology' | 'balance'
    >
    for (const row of params.flowRows ?? []) {
      const value = usageMetricValue(usageMode, row)
      if (value <= 0) continue
      const channelId = finiteNumber(row.channel_id)
      const entry = channelById.get(channelId)
      if (!entry) continue
      if (hasChannelFilter && !channelIdSet.has(channelId)) continue
      const groupName = row.use_group?.trim() || 'default'
      if (hasGroupFilter && !groupSet.has(groupName)) continue

      const modelName = row.model_name?.trim() || 'unknown'
      const vendorInfo = resolveVendor(modelName)
      const vendorKey = vendorInfo?.name ?? UNASSIGNED_VENDOR_KEY

      addVendorEntry(
        vendorKey,
        vendorInfo,
        channelId,
        entry.enabled,
        value,
        modelName
      )
      if (matchesVendor(vendorKey)) {
        addModelEntry(modelName, vendorInfo, channelId, entry.enabled, value)
      }
    }
  }

  const catalogIcons = buildCanonicalVendorIconLookup(params.catalog)

  for (const selectedVendor of params.filters.vendors) {
    ensureAccumulator(vendorAcc, selectedVendor, () => ({
      label:
        selectedVendor === UNASSIGNED_VENDOR_KEY
          ? params.unassignedVendorLabel
          : selectedVendor,
      iconKey: catalogIcons.get(selectedVendor),
      channelIds: new Set<number>(),
      enabledChannelIds: new Set<number>(),
      modelSet: new Set<string>(),
      usageValue: 0,
    }))
  }

  for (const selectedModel of params.filters.models) {
    const vendorInfo = resolveVendor(selectedModel)
    ensureAccumulator(modelAcc, selectedModel, () => ({
      label: selectedModel,
      secondary: vendorInfo?.name ?? params.unassignedVendorLabel,
      iconKey: vendorInfo?.icon,
      channelIds: new Set<number>(),
      enabledChannelIds: new Set<number>(),
      usageValue: 0,
    }))
  }

  const vendorRanks = buildOrderRank(params.catalog?.vendorOrder)

  const toOption = (
    value: string,
    acc: FacetAccumulator
  ): UpstreamFlowFacetOption => {
    const channelCount = acc.channelIds.size
    const enabledChannelCount = acc.enabledChannelIds.size
    return {
      value,
      label: acc.label,
      secondary: acc.secondary,
      iconKey: acc.iconKey,
      statusTone: channelCountsToTone(enabledChannelCount, channelCount),
      enabledChannelCount,
      channelCount,
      modelCount: acc.modelSet?.size,
      usageValue: acc.usageValue,
    }
  }

  const vendors = [...vendorAcc.entries()]
    .map(([value, acc]) => toOption(value, acc))
    .sort((left, right) => {
      if (
        left.value === UNASSIGNED_VENDOR_KEY &&
        right.value !== UNASSIGNED_VENDOR_KEY
      ) {
        return 1
      }
      if (
        right.value === UNASSIGNED_VENDOR_KEY &&
        left.value !== UNASSIGNED_VENDOR_KEY
      ) {
        return -1
      }
      const rankLeft = resolveRank(vendorRanks, left.value)
      const rankRight = resolveRank(vendorRanks, right.value)
      if (rankLeft !== rankRight) return rankLeft - rankRight
      if (!isStaticMode && left.usageValue !== right.usageValue) {
        return right.usageValue - left.usageValue
      }
      return compareText(left.label, right.label)
    })

  const models = [...modelAcc.entries()]
    .map(([value, acc]) => toOption(value, acc))
    .sort((left, right) => {
      if (!isStaticMode && left.usageValue !== right.usageValue) {
        return right.usageValue - left.usageValue
      }
      return compareText(left.label, right.label)
    })

  return { vendors, models }
}
