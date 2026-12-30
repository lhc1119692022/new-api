import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'

import { getUserGroups, getUserModels } from '@/features/playground/api'
import {
  createDefaultImageParams,
  getActiveImageSize,
  matchesImagePixelRatio,
  resolveImageModelProfile,
  validateImagePixelSize,
} from '@/features/playground/lib/image-model-params'
import {
  mediaVariantModel,
  speechContractError,
} from '@/features/playground/lib/media-contract'
import {
  createDefaultVideoParams,
  resolveVideoModelProfile,
} from '@/features/playground/lib/video-model-params'
import {
  CHAT_REASONING_EFFORTS,
  type ModelOption,
} from '@/features/playground/types'
import { usePricingData } from '@/features/pricing/hooks'
import type { PricingModel } from '@/features/pricing/types'
import { api } from '@/lib/api'
import {
  supportsImageTask,
  supportsSpeechTask,
  withGroupContract,
  type ModelVariant,
} from '@/lib/model-contract'
import {
  getConfiguredTaskCapabilities,
  getModelCategories,
  getModelTaskCapabilities,
  type ModelTaskCapability,
} from '@/lib/model-task-capabilities'
import {
  getServerErrorSources,
  getServerErrorStatus,
  requireServerSuccess,
} from '@/lib/server-error-message'
import { getConfiguredVideoConstraints } from '@/lib/video-model-constraints'
import { useAuthStore } from '@/stores/auth-store'

const chat = z.strictObject({
  reasoning_effort: z.enum(CHAT_REASONING_EFFORTS).optional(),
  temperature: z.number().min(0).max(2).optional(),
  top_p: z.number().min(0).max(1).optional(),
  max_tokens: z.number().int().min(1).max(200000).optional(),
  frequency_penalty: z.number().min(-2).max(2).optional(),
  presence_penalty: z.number().min(-2).max(2).optional(),
  seed: z.number().int().min(0).max(2147483647).optional(),
})
const image = z.strictObject({
  imageTask: z.enum(['generate', 'edit']).optional(),
  imageSize: z
    .string()
    .regex(/^(?:[1-9]\d{0,4}x[1-9]\d{0,4}|auto|512px|(?:1|1\.5|2|3|4|8)[kK])$/)
    .optional(),
  aspectRatio: z
    .enum([
      'auto',
      '1:1',
      '16:9',
      '9:16',
      '4:3',
      '3:4',
      '3:2',
      '2:3',
      '2:1',
      '1:2',
      '19.5:9',
      '9:19.5',
      '20:9',
      '9:20',
      '21:9',
      '5:2',
      '4:5',
      '5:4',
      '1:4',
      '4:1',
      '1:8',
      '8:1',
    ])
    .optional(),
  quality: z
    .enum(['auto', 'low', 'medium', 'high', 'xhigh', 'max', 'standard', 'hd'])
    .optional(),
  imageCount: z.number().int().min(1).max(10).optional(),
  imageFormat: z.enum(['png', 'jpeg', 'webp', 'gif', 'svg']).optional(),
})
const video = z.strictObject({
  videoTask: z.enum(['t2v', 'i2v', 'ref2v']).optional(),
  resolution: z
    .enum([
      '360p',
      '480p',
      '512p',
      '540p',
      '720p',
      '768p',
      '1080p',
      '2k',
      '4k',
      '480P',
      '512P',
      '720P',
      '768P',
      '1080P',
      '2K',
      '4K',
    ])
    .optional(),
  aspectRatio: z
    .enum([
      '16:9',
      '9:16',
      '1:1',
      '4:3',
      '3:4',
      '3:2',
      '2:3',
      '21:9',
      '9:21',
      '5:2',
      'adaptive',
    ])
    .optional(),
  duration: z
    .number()
    .int()
    .refine((value) => value === -1 || (value >= 1 && value <= 300))
    .optional(),
  nativeAudio: z.boolean().optional(),
  cameraFixed: z.boolean().optional(),
  qualityMode: z.enum(['std', 'pro', '4k']).optional(),
})
const audio = z.strictObject({
  voice: z
    .string()
    .min(1)
    .max(256)
    .refine((value) => value.trim() === value && !/[\r\n]/.test(value))
    .optional(),
  audioFormat: z
    .string()
    .regex(/^[a-z0-9]{1,40}$/)
    .optional(),
  speed: z.number().positive().optional(),
  instructions: z.string().max(2000).optional(),
})

export const presetCoverUrl = z.string().refine((value) => {
  if (
    !value ||
    /[\\\s#\p{Cc}]/u.test(value) ||
    new TextEncoder().encode(value).length > 2048
  ) {
    return false
  }
  if (value.startsWith('/')) {
    return !value.startsWith('//')
  }
  const authority = /^https:\/\/([^/?#]+)/.exec(value)?.[1]
  if (!authority || authority.includes('@')) {
    return false
  }
  try {
    return Boolean(new URL(value).hostname)
  } catch {
    return false
  }
})

export const creationPresetTags = z
  .array(
    z
      .string()
      .min(1)
      .refine((tag) => tag === tag.trim() && [...tag].length <= 32)
  )
  .max(12)
  .refine((tags) => new Set(tags).size === tags.length)

const common = {
  id: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/),
  title: z.string().trim().min(1).max(120),
  model: z.string().trim().min(1).max(256),
  prompt: z
    .string()
    .min(1)
    .max(8000)
    .refine((value) => !!value.trim()),
  category: z.string().max(80).optional(),
  tags: creationPresetTags.optional(),
  description: z.string().max(500).optional(),
  featured: z.boolean().optional(),
  published: z.boolean().optional(),
  cover_url: presetCoverUrl.optional(),
}
const preset = z.discriminatedUnion('mode', [
  z.strictObject({
    ...common,
    mode: z.literal('chat'),
    parameters: chat.optional(),
  }),
  z.strictObject({
    ...common,
    mode: z.literal('image'),
    parameters: image.optional(),
  }),
  z.strictObject({
    ...common,
    mode: z.literal('video'),
    parameters: video.optional(),
  }),
  z.strictObject({
    ...common,
    mode: z.literal('audio'),
    parameters: audio.optional(),
  }),
])
export const creationPresetList = z
  .array(preset)
  .max(100)
  .refine(
    (items) => new Set(items.map((item) => item.id)).size === items.length
  )
export type CreationPreset = z.infer<typeof preset>
export type StudioMode = CreationPreset['mode']
export type CreationCatalogItem = CreationPreset & {
  builtin?: boolean
  recommendedModels?: readonly string[]
  workspaceToolPath?: string
  workspaceToolLabel?: string
  workspaceAgentId?: string
  workspaceSkillId?: string
}
export const creationPresetOption = 'console_setting.creation_presets'
export const mediaLabels = {
  chat: 'Text Chat',
  image: 'Image',
  video: 'Video',
  audio: 'Audio',
} as const

export async function createCreationPreset(
  item: CreationPreset
): Promise<CreationPreset> {
  const response = await api.post(
    '/api/option/creation-presets',
    preset.parse(item)
  )
  return preset.parse(requireServerSuccess(response.data).data)
}

export function getCreationPresetsErrorMessage(error: unknown) {
  switch (getServerErrorStatus(error)) {
    case 404:
      return 'Creation presets are unavailable on this site.'
    case 401:
      return 'Sign in to view creation presets.'
    case 403:
      return 'Your account cannot view creation presets.'
  }
  if (
    getServerErrorSources(error).some((source) =>
      ['ERR_NETWORK', 'ETIMEDOUT', 'ECONNABORTED'].includes(String(source.code))
    )
  ) {
    return 'Could not reach the server to load creation presets. Check your connection and retry.'
  }
  return 'Could not load creation presets.'
}

export function useCreationPresets() {
  return useQuery({
    queryKey: ['creation-presets'],
    meta: { errorToast: false, redirectOnInternalServerError: false },
    queryFn: async () => {
      const response = await api.get('/api/user/self/creation-presets')
      return creationPresetList
        .parse(requireServerSuccess(response.data).data)
        .filter((item) => item.published !== false)
    },
    retry: false,
  })
}

export function useCreationModels(enabled: boolean) {
  const user = useAuthStore((state) => state.auth.user?.id)
  const accountGroup = useAuthStore((state) => state.auth.user?.group)
  const models = useQuery({
    queryKey: ['creation-user-models', user],
    queryFn: () => getUserModels('', undefined, true),
    enabled,
  })
  const groups = useQuery({
    queryKey: ['playground-groups', user],
    queryFn: getUserGroups,
    enabled,
  })
  const catalog = usePricingData(enabled)
  const availableGroups = (groups.data ?? []).map((group) => group.value)
  return {
    allowed: models.data ?? [],
    catalog: catalog.models,
    groups: [...new Set([accountGroup, 'default', ...availableGroups])].filter(
      (group): group is string => !!group && availableGroups.includes(group)
    ),
    autoGroups: catalog.autoGroups,
    loading: models.isLoading || groups.isLoading || catalog.isLoading,
    error: models.error || groups.error || catalog.error,
  }
}

export function getPresetGroups(
  item: CreationPreset,
  access: ReturnType<typeof useCreationModels>
) {
  if (!presetAvailable(item, access)) return []
  const model = access.catalog.find((entry) => entry.model_name === item.model)
  if (!model) return []
  const allowed = access.allowed.find((option) => option.value === item.model)
  const scoped = allowed?.modelContract
    ? { ...model, model_contract: allowed.modelContract }
    : model
  const enabled = model.enable_groups ?? []
  return access.groups.filter((group) => {
    if (
      !scoped.model_contract &&
      (enabled.includes('all') || enabled.includes(group))
    ) {
      return true
    }
    const candidates = group === 'auto' ? access.autoGroups : [group]
    return candidates.some(
      (name) =>
        (enabled.includes('all') || enabled.includes(name)) &&
        supportsPreset(withGroupContract(scoped, name), item)
    )
  })
}

export function supportsStudioTask(
  model: PricingModel,
  mode: StudioMode,
  task?: string
): boolean {
  if (model.model_contract) {
    const category = mode === 'chat' ? 'text' : mode
    return model.model_contract.variants.some((variant) => {
      if (variant.category !== category) return false
      if (mode === 'audio') return supportsSpeechTask(variant)
      const { modes } = variant.capabilities
      if (mode === 'video') {
        if (task === 'edit') return false
        if (!modes?.length || !task) return true
        if (task === 'i2v') {
          return modes.includes('image') || modes.includes('frames')
        }
        return modes.includes(task === 'ref2v' ? 'reference' : 'text')
      }
      if (mode !== 'image' || !task) return true
      return supportsImageTask(variant, task === 'edit' ? 'edit' : 'generate')
    })
  }
  if (mode === 'chat' && !getModelCategories(model).includes('text')) {
    return false
  }
  const endpoints = new Set(
    (model.supported_endpoint_types ?? []).map((value) =>
      value.trim().toLowerCase()
    )
  )
  const capabilities = getModelTaskCapabilities(model)
  let capability: ModelTaskCapability
  let compatible: string[]
  switch (mode) {
    case 'chat':
      capability = 'text-generation'
      compatible = ['openai', '/v1/chat/completions']
      break
    case 'image':
      capability = task === 'edit' ? 'image-to-image' : 'text-to-image'
      compatible =
        task === 'edit'
          ? [
              'image-edit',
              'image-edits',
              '/v1/images/edits',
              'gemini',
              '/v1beta/models/{model}:generatecontent',
            ]
          : [
              'image-generation',
              '/v1/images/generations',
              'gemini',
              '/v1beta/models/{model}:generatecontent',
            ]
      break
    case 'video':
      if (task === 'edit') return false
      capability =
        task === 'i2v' || task === 'ref2v' ? 'image-to-video' : 'text-to-video'
      compatible = ['openai-video', '/v1/videos', '/v1/video/generations']
      if (!compatible.some((value) => endpoints.has(value))) {
        return false
      }
      {
        const configuredModes = getConfiguredVideoConstraints(model.tags)?.modes
        if (
          configuredModes?.length &&
          (task === 't2v' || task === 'i2v' || task === 'ref2v')
        ) {
          return configuredModes.includes(task)
        }
        if (capabilities.includes(capability)) {
          return true
        }
        if (task === 'i2v' || task === 'ref2v') {
          const declaredTasks = getConfiguredTaskCapabilities(model.tags)
          if (declaredTasks && !declaredTasks.includes('image-to-video')) {
            return false
          }
          const inputs = model.input_modalities ?? []
          if (inputs.length === 0) {
            return capabilities.includes('text-to-video')
          }
          if (task === 'ref2v') {
            return (
              inputs.includes('image') ||
              inputs.includes('video') ||
              inputs.includes('audio')
            )
          }
          return inputs.includes('image')
        }
        return false
      }
    case 'audio':
      capability = 'text-to-speech'
      compatible = ['audio-speech', 'speech', 'tts', '/v1/audio/speech']
      break
  }
  return (
    capabilities.includes(capability) &&
    compatible.some((value) => endpoints.has(value))
  )
}

export function presetAvailable(
  item: CreationPreset,
  models: { allowed: ModelOption[]; catalog: PricingModel[] }
): boolean {
  const allowed = models.allowed.find((option) => option.value === item.model)
  const model = models.catalog.find(
    (option) => option.model_name === item.model
  )
  if (!allowed || !model?.enable_groups?.length) return false
  if (
    model.model_contract &&
    (!model.model_contract.variants.length || !allowed.modelContract)
  ) {
    return false
  }
  const scoped = allowed.modelContract
    ? { ...model, model_contract: allowed.modelContract }
    : model
  return supportsPreset(scoped, item)
}

function supportsPreset(model: PricingModel, item: CreationPreset): boolean {
  if (
    model.model_contract &&
    (item.mode === 'image' || item.mode === 'video' || item.mode === 'audio')
  ) {
    return !!resolveStudioPresetVariant(model, item)
  }
  return supportsStudioTask(model, item.mode, resolveItemTask(item))
}

/** 用表单实际采用的默认值和协议规格反查同一个变体，拒绝会丢失显式参数的候选。 */
export function resolveStudioPresetVariant(
  model: PricingModel,
  item: CreationPreset
): ModelVariant | undefined {
  return model.model_contract?.variants.find((variant) => {
    if (variant.category !== item.mode) return false
    if (item.mode === 'audio') {
      const seed = item.parameters
      return (
        supportsSpeechTask(variant) &&
        !speechContractError(variant, {
          input: item.prompt,
          voice: seed?.voice,
          response_format: seed?.audioFormat,
          speed: seed?.speed,
          instructions: seed?.instructions,
        })
      )
    }
    const limit = variant.capabilities.max_prompt_length
    if (limit !== undefined && [...item.prompt].length > limit) return false
    const scoped = mediaVariantModel(model, variant)
    if (
      !scoped ||
      !supportsStudioTask(scoped, item.mode, resolveItemTask(item))
    ) {
      return false
    }
    if (item.mode === 'video') {
      const seed = item.parameters
      const profile = resolveVideoModelProfile(scoped)
      const values = createDefaultVideoParams(profile, seed)
      return (
        profile.modes.includes(values.videoTask) &&
        (!seed?.videoTask || seed.videoTask === values.videoTask) &&
        (!seed?.resolution ||
          (profile.resolutions.length > 0 &&
            values.resolution.toLowerCase() ===
              seed.resolution.toLowerCase())) &&
        (!seed?.qualityMode ||
          (profile.qualityModes?.includes(seed.qualityMode) &&
            values.qualityMode === seed.qualityMode)) &&
        (!seed?.aspectRatio ||
          (profile.ratios.includes(seed.aspectRatio) &&
            seed.aspectRatio === values.aspectRatio)) &&
        (seed?.duration === undefined ||
          seed.duration === (values.smartDuration ? -1 : values.duration)) &&
        (seed?.nativeAudio === undefined ||
          seed.nativeAudio === values.nativeAudio) &&
        (seed?.cameraFixed === undefined ||
          seed.cameraFixed === values.cameraFixed)
      )
    }
    if (item.mode !== 'image') return true
    const seed = item.parameters
    const specVersion = model.model_contract?.spec_version
    const profile = resolveImageModelProfile(
      model.model_name,
      variant.group,
      variant,
      specVersion
    )
    const hasImageSpec =
      specVersion === 2 || !!variant.capabilities.image_profile
    const values = createDefaultImageParams(profile, seed)
    if (seed?.imageTask === 'edit' && !profile.maxReferences) return false
    if (
      seed?.imageTask === 'generate' &&
      variant.capabilities.modes &&
      !variant.capabilities.modes.includes('text')
    ) {
      return false
    }
    const fixedRatio =
      seed?.aspectRatio === 'auto' ? undefined : seed?.aspectRatio
    if (
      fixedRatio &&
      variant.protocol === 'openai-images' &&
      profile.sizeSpec.strategy === 'lookup_table' &&
      ((values.sizeMode === 'tier' &&
        !profile.sizeSpec.pixelTable?.[values.sizeTier]?.[fixedRatio]) ||
        !matchesImagePixelRatio(
          getActiveImageSize(profile, values),
          fixedRatio,
          profile.sizeSpec
        ))
    ) {
      return false
    }
    if (fixedRatio && profile.sizeSpec.strategy === 'discrete_presets') {
      const preset = profile.sizePresets.find(
        (item) => item.value === values.pixelSize
      )
      if (preset?.ratioLabel !== fixedRatio) return false
    }
    if (seed?.imageSize && !(fixedRatio && seed.imageSize === 'auto')) {
      const size = seed.imageSize.toLowerCase()
      const exact = getActiveImageSize(profile, values).toLowerCase() === size
      const tier =
        values.sizeMode === 'tier' && values.sizeTier.toLowerCase() === size
      if (!exact && !tier) return false
      if (
        values.sizeMode === 'pixels' &&
        profile.sizeSpec.supportsCustomPixels &&
        !validateImagePixelSize(values.pixelSize, profile).valid
      ) {
        return false
      }
    }
    return (
      (!seed?.aspectRatio ||
        (profile.sizeSpec.aspectRatios.includes(seed.aspectRatio) &&
          seed.aspectRatio === values.aspectRatio)) &&
      (!seed?.quality ||
        (seed.quality === values.quality &&
          (!hasImageSpec || profile.qualityOptions.includes(seed.quality)))) &&
      (!seed?.imageFormat ||
        (seed.imageFormat === values.outputFormat &&
          (!hasImageSpec ||
            profile.outputFormats.includes(seed.imageFormat)))) &&
      (!seed?.imageCount || seed.imageCount === values.imageCount)
    )
  })
}

function resolveItemTask(item: CreationPreset): string | undefined {
  if (item.mode === 'image') return item.parameters?.imageTask
  if (item.mode === 'video') return item.parameters?.videoTask
  return undefined
}

export function stripCatalogItemToPreset(
  item: CreationCatalogItem,
  modelOverride?: string
): CreationPreset {
  const {
    builtin: _builtin,
    recommendedModels: _recommended,
    workspaceToolPath: _toolPath,
    workspaceToolLabel: _toolLabel,
    workspaceAgentId: _agentId,
    workspaceSkillId: _skillId,
    ...base
  } = item
  return {
    ...base,
    model: modelOverride ?? base.model,
  } as CreationPreset
}

export interface CreationItemTarget {
  model?: string
  group?: string
  available: boolean
  supportedModels: string[]
  supportedCount: number
}

export function resolveCreationItemTarget(
  item: CreationCatalogItem,
  access: ReturnType<typeof useCreationModels>
): CreationItemTarget {
  const basePreset = stripCatalogItemToPreset(item)
  if (!item.builtin) {
    const groups = getPresetGroups(basePreset, access)
    return groups[0]
      ? {
          model: basePreset.model,
          group: groups[0],
          available: true,
          supportedModels: [basePreset.model],
          supportedCount: 1,
        }
      : { available: false, supportedModels: [], supportedCount: 0 }
  }
  const preferred = [item.model, ...(item.recommendedModels ?? [])]
  if (access.loading) {
    const fallbackModels = [...new Set(preferred)]
    return {
      available: false,
      supportedModels: fallbackModels,
      supportedCount: fallbackModels.length,
    }
  }
  const seen = new Set<string>()
  const candidates: string[] = []
  for (const name of preferred) {
    const matched = access.allowed.find(
      (opt) => opt.value.toLowerCase() === name.toLowerCase()
    )?.value
    if (matched && !seen.has(matched)) {
      seen.add(matched)
      candidates.push(matched)
    }
  }
  for (const opt of access.allowed) {
    if (!seen.has(opt.value)) {
      seen.add(opt.value)
      candidates.push(opt.value)
    }
  }
  const supportedModels: string[] = []
  let primaryModel: string | undefined
  let primaryGroup: string | undefined
  for (const candidateModel of candidates) {
    const pricing = access.catalog.find(
      (row) => row.model_name === candidateModel
    )
    if (!pricing?.enable_groups?.length) continue
    const candidatePreset = stripCatalogItemToPreset(item, candidateModel)
    const groups = getPresetGroups(candidatePreset, access)
    if (!groups[0]) continue
    supportedModels.push(candidateModel)
    if (!primaryModel) {
      primaryModel = candidateModel
      primaryGroup = groups[0]
    }
  }
  if (primaryModel && primaryGroup) {
    return {
      model: primaryModel,
      group: primaryGroup,
      available: true,
      supportedModels,
      supportedCount: supportedModels.length,
    }
  }
  return { available: false, supportedModels: [], supportedCount: 0 }
}
