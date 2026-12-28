export const MODEL_PROTOCOLS = [
  'chatCompletions',
  'responses',
  'gemini',
  'messages',
  'openai-images',
  'google-images',
  'video-api',
  'audio-speech',
] as const

export type ModelProtocol = (typeof MODEL_PROTOCOLS)[number]
export type ModelCategory = 'text' | 'image' | 'video' | 'audio'
export type ModelCapabilities = {
  efforts?: string[]
  default_effort?: string
  aspect_ratios?: string[]
  resolutions?: string[]
  custom_pixels?: boolean
  durations?: number[]
  modes?: string[]
  min_images?: number
  min_audios?: number
  max_images?: number
  max_videos?: number
  max_audios?: number
  max_references?: number
  max_video_audio_references?: number
  native_audio?: boolean
  audio_required?: boolean
  camera_fixed?: boolean
  watermark?: boolean
  prompt_extend?: boolean
  smart_duration?: boolean
}

export type ModelVariant = {
  variant_id?: string
  group: string
  protocol: ModelProtocol
  category: ModelCategory
  endpoints: string[]
  video_profile?: string
  native_only?: boolean
  duration_source?: 'audio'
  ratio_locked?: boolean
  summary?: string
  capabilities: ModelCapabilities
}

export type ModelContract = {
  version: string
  variants: ModelVariant[]
}

export function isImageEditEndpoint(endpoint: string): boolean {
  return ['image-edit', 'image-edits', '/v1/images/edits'].includes(endpoint)
}

/** 兼容接口可能通过 generations 接收参考图，端点名称不能覆盖变体的输入限制。 */
export function supportsImageTask(
  variant: ModelVariant,
  task: 'generate' | 'edit'
): boolean {
  if (variant.category !== 'image') return false
  const caps = variant.capabilities
  const native =
    variant.protocol === 'google-images' || !variant.endpoints.length
  const generations = variant.endpoints.some((endpoint) =>
    ['image-generation', '/v1/images/generations'].includes(endpoint)
  )
  if (task === 'generate') {
    return (
      (native || generations) &&
      !caps.min_images &&
      (!caps.modes || caps.modes.includes('text'))
    )
  }
  if (caps.max_images === 0 || caps.max_references === 0) return false
  if (
    caps.modes &&
    !caps.modes.some((mode) => mode === 'image' || mode === 'reference')
  ) {
    return false
  }
  return (
    native ||
    variant.endpoints.some(isImageEditEndpoint) ||
    (generations && (caps.max_images !== undefined || !!caps.modes))
  )
}

export function variantEndpoints(variant: ModelVariant): string[] {
  if (variant.category !== 'image' || supportsImageTask(variant, 'edit')) {
    return variant.endpoints
  }
  return variant.endpoints.filter((endpoint) => !isImageEditEndpoint(endpoint))
}

/** 缺少契约时沿用旧目录；已有契约但分组不匹配时不能借用另一组。 */
export function scopeModelContract(
  contract: ModelContract | undefined,
  group?: string
): ModelContract | undefined {
  if (!contract || !group || group === 'all' || group === 'auto') {
    return contract
  }
  const variants = contract.variants.filter(
    (variant) => variant.group === group
  )
  if (variants.length === contract.variants.length) return contract
  return { version: contract.version, variants }
}

/** 限定目录元数据，不改计费配置。端点只供展示，参数必须在同一个变体上匹配。 */
export function withGroupContract<
  T extends {
    model_contract?: ModelContract
    supported_endpoint_types?: string[]
    input_modalities?: string[]
  },
>(model: T, group?: string): T {
  const contract = scopeModelContract(model.model_contract, group)
  if (!contract) return model
  const endpoints = [...new Set(contract.variants.flatMap(variantEndpoints))]
  const textOnlyImage =
    contract.variants.length > 0 &&
    contract.variants.every(
      (variant) =>
        variant.category === 'image' && !supportsImageTask(variant, 'edit')
    )
  return {
    ...model,
    model_contract: contract,
    ...(textOnlyImage &&
      model.input_modalities && {
        input_modalities: model.input_modalities.filter(
          (value) => value !== 'image'
        ),
      }),
    supported_endpoint_types:
      contract.variants.some((item) => item.endpoints.length) ||
      !contract.variants.length
        ? endpoints
        : model.supported_endpoint_types,
  }
}
