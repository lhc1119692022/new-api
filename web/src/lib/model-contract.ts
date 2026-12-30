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
  image_profile?: string
  max_prompt_length?: number
  max_outputs?: number
  image_output_limits?: Record<string, number>
  mask?: boolean
  sequential_generation?: boolean
  independent_image_requests?: boolean
  max_layers?: number
  min_pixels?: number
  max_pixels?: number
  pixel_multiple?: number
  max_edge?: number
  max_aspect_ratio?: number
  reference_image_price?: number
  free_reference_images?: number
  qualities?: string[]
  output_formats?: string[]
  backgrounds?: string[]
  complexities?: string[]
  default_resolution?: string
  default_aspect_ratio?: string
  default_duration?: number
  default_audio?: boolean
  default_quality?: string
  default_output_format?: string
  default_background?: string
  default_complexity?: string
  reference_route?: 'always-generations' | 'always-edits' | 'auto'
  reference_input?: 'inline-image'
  max_reference_bytes?: number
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
  max_reference_video_seconds?: number
  reference_video_billing_cap?: 'min_15_output' | 'output_duration'
  max_audios?: number
  max_references?: number
  max_video_audio_references?: number
  native_audio?: boolean
  voices?: string[]
  default_voice?: string
  min_speed?: number
  max_speed?: number
  default_speed?: number
  voice_instructions?: boolean
  audio_required?: boolean
  camera_fixed?: boolean
  watermark?: boolean
  omit_default_watermark?: boolean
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
  spec_version?: 2
  group_scoped?: boolean
  version: string
  variants: ModelVariant[]
}

/** 媒体提交沿用被选中密钥的版本，不能换成公开价格页的版本。 */
export function mediaContractHeaders(version?: string, variant?: ModelVariant) {
  if (!version) return undefined
  return {
    'X-Magi-Contract-Version': version,
    ...(variant?.variant_id && {
      'X-Magi-Contract-Variant': variant.variant_id,
    }),
  }
}

export function supportsSpeechTask(variant: ModelVariant): boolean {
  return (
    variant.category === 'audio' &&
    variant.protocol === 'audio-speech' &&
    !variant.native_only &&
    (!variant.endpoints.length ||
      variant.endpoints.some((endpoint) =>
        ['audio-speech', 'speech', 'tts', '/v1/audio/speech'].includes(endpoint)
      ))
  )
}

export function isImageEditEndpoint(endpoint: string): boolean {
  return ['image-edit', 'image-edits', '/v1/images/edits'].includes(endpoint)
}

/** 兼容接口可能通过 generations 接收参考图，端点名称不能覆盖变体的输入限制。 */
export function supportsImageTask(
  variant: ModelVariant,
  task: 'generate' | 'edit' | 'layers' | 'sequence' | 'mask'
): boolean {
  if (variant.category !== 'image') return false
  const caps = variant.capabilities
  const native =
    variant.protocol === 'google-images' || !variant.endpoints.length
  const generations = variant.endpoints.some((endpoint) =>
    ['image-generation', '/v1/images/generations'].includes(endpoint)
  )
  if (task === 'sequence') {
    return generations && caps.sequential_generation === true
  }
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
  if (task === 'layers') {
    return (
      generations && (caps.max_layers ?? 0) >= 2 && (caps.min_images ?? 0) <= 1
    )
  }
  if (task === 'mask' && caps.mask !== true) return false
  const edits = variant.endpoints.some(isImageEditEndpoint)
  if (caps.reference_route === 'always-edits') return edits
  if (caps.reference_route === 'always-generations') return generations
  return (
    native ||
    edits ||
    (generations && (caps.max_images !== undefined || !!caps.modes))
  )
}

export function variantEndpoints(variant: ModelVariant): string[] {
  if (variant.category !== 'image' || supportsImageTask(variant, 'edit')) {
    return variant.endpoints
  }
  return variant.endpoints.filter((endpoint) => !isImageEditEndpoint(endpoint))
}

/** 比较完整可执行组合，不把分组、内部标识、说明或列表顺序当成能力差异。 */
export function variantSpecKey(variant: ModelVariant): string {
  const caps = variant.capabilities
  return JSON.stringify([
    variant.category,
    variant.protocol,
    [...new Set(variant.endpoints)].sort(),
    !!variant.native_only,
    variant.duration_source,
    !!variant.ratio_locked,
    Object.keys(caps)
      .sort()
      .map((key) => {
        const value = caps[key as keyof ModelCapabilities]
        return [key, Array.isArray(value) ? [...value].sort() : value]
      }),
  ])
}

/** 按密钥候选顺序保留首个可执行变体，实际报价和提交仍使用原组和原标识。 */
export function distinctModelVariants(
  variants: readonly ModelVariant[]
): ModelVariant[] {
  const seen = new Set<string>()
  return variants.filter((item) => {
    const key = variantSpecKey(item)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** 同一协议内按组比较组合集合；同一组可同时提供图生、文生等相互独立的约束。 */
export function conflictingProtocols(
  variants: readonly ModelVariant[]
): Set<ModelProtocol> {
  const byProtocol = new Map<ModelProtocol, Map<string, Set<string>>>()
  for (const item of variants) {
    const groups =
      byProtocol.get(item.protocol) ?? new Map<string, Set<string>>()
    const specs = groups.get(item.group) ?? new Set<string>()
    specs.add(variantSpecKey(item))
    groups.set(item.group, specs)
    byProtocol.set(item.protocol, groups)
  }
  const conflicts = new Set<ModelProtocol>()
  const images = variants.filter((item) => item.category === 'image')
  if (images.some((item) => item.protocol !== images[0].protocol)) {
    const products = new Set(
      images.map((row) => {
        const caps = { ...row.capabilities }
        delete caps.reference_route
        delete caps.efforts
        delete caps.default_effort
        if (caps.image_profile?.startsWith('nano-banana-')) {
          delete caps.output_formats
          delete caps.default_output_format
          delete caps.backgrounds
          delete caps.default_background
        }
        // 原生与兼容接口只是同一产品的编码，参考图上限等公共能力必须相同。
        return variantSpecKey({
          ...row,
          capabilities: caps,
          protocol: 'openai-images',
          endpoints: [],
        })
      })
    )
    if (products.size > 1) {
      images.forEach((item) => conflicts.add(item.protocol))
    }
  }
  for (const [protocol, groups] of byProtocol) {
    const [first, ...others] = groups.values()
    if (
      others.some(
        (specs) =>
          specs.size !== first.size || [...specs].some((key) => !first.has(key))
      )
    ) {
      conflicts.add(protocol)
    }
  }
  return conflicts
}

/** 缺少契约时沿用旧目录；已有契约但分组不匹配时不能借用另一组。 */
export function scopeModelContract(
  contract: ModelContract | undefined,
  group?: string
): ModelContract | undefined {
  if (!contract) return undefined
  const restrictGroup = group && group !== 'all' && group !== 'auto'
  // 只有网关明确标记的公开价目允许组间规格不同。Auto 执行必须取密钥目录。
  const candidates =
    contract.spec_version === 2 && contract.group_scoped && restrictGroup
      ? contract.variants.filter((item) => item.group === group)
      : contract.variants
  const conflicts =
    contract.spec_version === 2 ? conflictingProtocols(candidates) : undefined
  const variants = candidates.filter((variant) => {
    if (restrictGroup && variant.group !== group) return false
    if (!conflicts) return true
    if (conflicts.has(variant.protocol)) return false
    if (variant.category !== 'video' || variant.native_only) return true
    const caps = variant.capabilities
    return (
      Object.keys(caps).length > 0 &&
      caps.modes?.length !== 0 &&
      caps.durations?.length !== 0 &&
      caps.resolutions?.length !== 0
    )
  })
  if (variants.length === contract.variants.length) return contract
  return { ...contract, variants }
}

/** 限定目录元数据，不改计费配置。端点只供展示，参数必须在同一个变体上匹配。 */
export function withGroupContract<
  T extends {
    model_contract?: ModelContract
    enable_groups?: string[]
    supported_endpoint_types?: string[]
    input_modalities?: string[]
  },
>(model: T, group?: string): T {
  // 目录初始化不能丢掉尚未选中的分组；执行时仍须使用已定组的契约。
  if (model.model_contract?.group_scoped && (!group || group === 'all')) {
    return model
  }
  const contract = scopeModelContract(model.model_contract, group)
  // 专用接口没有通用创作变体；保留目录端点供定价与文档使用，不授予创作权限。
  if (!contract || !model.model_contract?.variants.length) return model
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
    ...(!contract.variants.length &&
      model.enable_groups && { enable_groups: [] }),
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
