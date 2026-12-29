import type { StudioMode } from '@/features/creation/presets'
import { getModelPlaygroundModes } from '@/features/pricing/lib/filters'
import type { PricingModel } from '@/features/pricing/types'
import { conflictingProtocols, supportsSpeechTask } from '@/lib/model-contract'
import {
  getConfiguredModelCategories,
  getConfiguredTaskCapabilities,
  getModelCategories,
} from '@/lib/model-task-capabilities'

import type { BillingKeySummary } from '../hooks/use-billing-keys'

const RECENT_KEYS_STORAGE_PREFIX = 'playground.recentBillingKeys:'
const MAX_RECENT_KEYS = 20

function recentKeysStorageKey(owner: number): string {
  return `${RECENT_KEYS_STORAGE_PREFIX}${owner}`
}

export function readRecentBillingKeyUsage(
  owner?: number
): Record<number, number> {
  if (
    !owner ||
    !Number.isSafeInteger(owner) ||
    owner <= 0 ||
    typeof window === 'undefined'
  ) {
    return {}
  }
  try {
    const raw = window.localStorage.getItem(recentKeysStorageKey(owner))
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {}
    }
    const result: Record<number, number> = {}
    for (const [idStr, ts] of Object.entries(parsed)) {
      const id = Number(idStr)
      if (
        Number.isSafeInteger(id) &&
        id > 0 &&
        typeof ts === 'number' &&
        Number.isFinite(ts) &&
        ts > 0
      ) {
        result[id] = ts
      }
    }
    return result
  } catch {
    return {}
  }
}

export function recordRecentBillingKeyUsage(
  owner: number,
  keyId: number,
  nowSec?: number
): void {
  if (
    !Number.isSafeInteger(owner) ||
    owner <= 0 ||
    !Number.isSafeInteger(keyId) ||
    keyId <= 0 ||
    typeof window === 'undefined'
  ) {
    return
  }
  try {
    const timestamp = nowSec ?? Math.floor(Date.now() / 1000)
    if (!Number.isFinite(timestamp) || timestamp <= 0) return
    const next = readRecentBillingKeyUsage(owner)
    next[keyId] = timestamp
    const entries = Object.entries(next)
      .map(([id, ts]): [number, number] => [Number(id), ts])
      .sort((a, b) => b[1] - a[1] || b[0] - a[0])
      .slice(0, MAX_RECENT_KEYS)
    window.localStorage.setItem(
      recentKeysStorageKey(owner),
      JSON.stringify(Object.fromEntries(entries))
    )
  } catch {
    // Ignore storage quota or privacy-mode errors; server timestamps still guide selection.
  }
}

export interface DefaultBillingKeyParams {
  eligible: readonly BillingKeySummary[]
  userGroup: string
  activeMode: StudioMode
  requestedModel?: string
  requestedGroup?: string
  catalogModels: readonly PricingModel[]
  autoGroups?: readonly string[]
  recentUsage?: Record<number, number>
}

function getKeyActivityTimestamp(
  key: BillingKeySummary,
  recentUsage: Record<number, number>
): number {
  return Math.max(
    recentUsage[key.id] ?? 0,
    key.accessedTime ?? 0,
    key.createdTime ?? 0
  )
}

export function resolveEffectiveGroups(
  key: BillingKeySummary,
  userGroup: string,
  globalAutoGroups: readonly string[]
): string[] {
  const effectiveGroup = key.group || userGroup
  if (!effectiveGroup) return []
  if (effectiveGroup === 'auto') {
    if (!key.routePolicy && key.tokenAutoGroups !== undefined) {
      const candidates = key.tokenAutoGroups ?? globalAutoGroups
      return candidates.length ? ['auto', ...candidates] : []
    }
    if (key.autoGroups?.length) return ['auto', ...key.autoGroups]
    if (globalAutoGroups.length) return ['auto', ...globalAutoGroups]
    return ['auto']
  }
  return [effectiveGroup]
}

// 只有已确认的密钥作用域才可报价。未返回路由信息、智能策略和未知线路不能借用全站最低价。
export function resolveQuoteGroup(
  group: string,
  model: PricingModel | undefined,
  key: BillingKeySummary | undefined,
  globalAutoGroups: readonly string[],
  availableGroups: readonly { value: string }[]
): string {
  if (group !== 'auto') return group
  if (!model || !key || key.routePolicy || key.groupInvalidReason) return 'auto'
  // 服务端报价候选已应用权限和数量上限：null 才继承，空列表不能回退。
  // 仅旧接口的原始配置 auto_groups 有空列表与 null 等价的语义。
  const legacy = key.tokenAutoGroups === undefined
  if (legacy && key.autoGroups !== null && !Array.isArray(key.autoGroups)) {
    return 'auto'
  }
  const candidates = legacy
    ? resolveEffectiveGroups(key, group, globalAutoGroups)
    : (key.tokenAutoGroups ?? globalAutoGroups)
  if (!Array.isArray(candidates)) return 'auto'
  const enabled = model.enable_groups ?? []
  const contractGroups = new Set(
    model.model_contract?.variants.map((item) => item.group)
  )
  // 只有每组都提供相同的可寻址媒体组合，Auto 才能按密钥优先级给出确定报价。
  if (model.model_contract && contractGroups.size !== 1) {
    const variants = model.model_contract.variants
    if (
      !variants.length ||
      variants.some(
        (item) =>
          !item.variant_id ||
          item.category === 'text' ||
          item.protocol !== variants[0].protocol
      ) ||
      conflictingProtocols(variants).size
    ) {
      return 'auto'
    }
  }
  return (
    candidates.find(
      (name) =>
        name &&
        name !== 'auto' &&
        name !== 'all' &&
        (!legacy || availableGroups.some((option) => option.value === name)) &&
        (!model.model_contract || contractGroups.has(name)) &&
        (enabled.includes('all') || enabled.includes(name))
    ) ?? 'auto'
  )
}

function groupMatchesModel(
  key: BillingKeySummary,
  model: PricingModel,
  userGroup: string,
  globalAutoGroups: readonly string[]
): boolean {
  const enabled = model.enable_groups ?? []
  if (!enabled.length) return false
  const groups = resolveEffectiveGroups(key, userGroup, globalAutoGroups)
  if (!groups.length) return false
  if (enabled.includes('all')) return true
  const effectiveGroup = key.group || userGroup
  if (
    effectiveGroup === 'auto' &&
    key.routePolicy &&
    !globalAutoGroups.length
  ) {
    return true
  }
  return groups.some((group) => enabled.includes(group))
}

function policySupportsModel(
  key: BillingKeySummary,
  model: PricingModel
): boolean {
  if (!key.routePolicy) return true
  return getModelCategories(model).includes('text')
}

function modelLimitAllows(
  key: BillingKeySummary,
  modelName: string,
  strict: boolean
): boolean {
  if (!key.modelLimitsEnabled || !strict) return true
  return Boolean(key.modelLimits?.includes(modelName))
}

function keySupportsModel(
  key: BillingKeySummary,
  model: PricingModel,
  userGroup: string,
  globalAutoGroups: readonly string[],
  strictLimit: boolean,
  mode: StudioMode
): boolean {
  if (model.model_contract) {
    const groups = resolveEffectiveGroups(key, userGroup, globalAutoGroups)
    const category = mode === 'chat' ? 'text' : mode
    if (
      !model.model_contract.variants.some(
        (item) =>
          item.category === category &&
          (category !== 'audio' || supportsSpeechTask(item)) &&
          (model.enable_groups?.includes('all') ||
            model.enable_groups?.includes(item.group)) &&
          (groups.includes(item.group) ||
            (groups.length === 1 && groups[0] === 'auto'))
      )
    ) {
      return false
    }
  }
  return (
    groupMatchesModel(key, model, userGroup, globalAutoGroups) &&
    policySupportsModel(key, model) &&
    modelLimitAllows(key, model.model_name, strictLimit)
  )
}

function modelMatchesMode(model: PricingModel, mode: StudioMode): boolean {
  if (mode === 'chat') {
    return getModelCategories(model).includes('text')
  }
  const hasMetadata = Boolean(
    model.model_contract?.variants.length ||
    model.supported_endpoint_types?.length ||
    model.input_modalities?.length ||
    model.output_modalities?.length ||
    getConfiguredModelCategories(model.tags) !== undefined ||
    getConfiguredTaskCapabilities(model.tags) !== undefined
  )
  if (!hasMetadata) return false
  return getModelPlaygroundModes(model).includes(mode)
}

export function pickDefaultBillingKey(
  params: DefaultBillingKeyParams
): BillingKeySummary | undefined {
  if (!params.eligible.length) return undefined

  const recentUsage = params.recentUsage ?? {}
  const globalAutoGroups = params.autoGroups ?? []
  const candidates = params.eligible.filter(
    (key) =>
      (key.group || params.userGroup) !== 'auto' ||
      key.routePolicy ||
      resolveEffectiveGroups(key, params.userGroup, globalAutoGroups).length > 0
  )
  const validKeys = candidates.filter((key) => !key.groupInvalidReason)
  const pool = validKeys.length > 0 ? validKeys : candidates

  // 预设指定了模型和分组时，先在对应组内选密钥，再按最近使用时间排序。
  const groupRank = (key: BillingKeySummary) => {
    if (!params.requestedGroup) return 0
    if ((key.group || params.userGroup) === params.requestedGroup) return 0
    return resolveEffectiveGroups(
      key,
      params.userGroup,
      globalAutoGroups
    ).includes(params.requestedGroup)
      ? 1
      : 2
  }
  const sorted = [...pool].sort((a, b) => {
    const groupDiff = groupRank(a) - groupRank(b)
    if (groupDiff) return groupDiff
    const activityDiff =
      getKeyActivityTimestamp(b, recentUsage) -
      getKeyActivityTimestamp(a, recentUsage)
    if (activityDiff !== 0) return activityDiff
    const createdDiff = (b.createdTime ?? 0) - (a.createdTime ?? 0)
    if (createdDiff !== 0) return createdDiff
    return b.id - a.id
  })

  const requestedModel = params.requestedModel
    ? params.catalogModels.find(
        (model) => model.model_name === params.requestedModel
      )
    : undefined

  if (requestedModel) {
    const exactMatch = sorted.find((key) =>
      keySupportsModel(
        key,
        requestedModel,
        params.userGroup,
        globalAutoGroups,
        true,
        params.activeMode
      )
    )
    if (exactMatch) return exactMatch

    const relaxedMatch = sorted.find((key) =>
      keySupportsModel(
        key,
        requestedModel,
        params.userGroup,
        globalAutoGroups,
        false,
        params.activeMode
      )
    )
    if (relaxedMatch) return relaxedMatch
  } else if (params.requestedGroup) {
    const groupMatch = sorted.find((key) =>
      resolveEffectiveGroups(key, params.userGroup, globalAutoGroups).includes(
        params.requestedGroup ?? ''
      )
    )
    if (groupMatch) return groupMatch
  }

  const modeModels = params.catalogModels.filter((model) =>
    modelMatchesMode(model, params.activeMode)
  )
  if (modeModels.length > 0) {
    const strictModeMatch = sorted.find((key) =>
      modeModels.some((model) =>
        keySupportsModel(
          key,
          model,
          params.userGroup,
          globalAutoGroups,
          true,
          params.activeMode
        )
      )
    )
    if (strictModeMatch) return strictModeMatch

    const relaxedModeMatch = sorted.find((key) =>
      modeModels.some((model) =>
        keySupportsModel(
          key,
          model,
          params.userGroup,
          globalAutoGroups,
          false,
          params.activeMode
        )
      )
    )
    if (relaxedModeMatch) return relaxedModeMatch
  }

  return sorted[0]
}
