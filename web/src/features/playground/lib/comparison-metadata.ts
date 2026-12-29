import type { TFunction } from 'i18next'

import type { StudioMode } from '@/features/creation/presets'
import type { ModelCapability, PricingModel } from '@/features/pricing/types'
import { REQUEST_PLUGIN_EFFORT_LABELS } from '@/features/task-plugins/lib/request-plugins'
import { formatNumber } from '@/lib/format'
import {
  conflictingProtocols,
  distinctModelVariants,
  supportsImageTask,
  supportsSpeechTask,
  variantEndpoints,
} from '@/lib/model-contract'
import {
  getModelCategories,
  getModelTaskCapabilities,
  getOrdinaryModelTags,
} from '@/lib/model-task-capabilities'
import { getConfiguredVideoConstraints } from '@/lib/video-model-constraints'

import { DEFAULT_CONFIG } from '../constants'
import type { ModelOption } from '../types'
import { getComparisonFormats, type EndpointInfo } from './comparison-formats'
import {
  resolveImageModelProfile,
  usesGeminiNativeImageEndpoint,
  type ImageModelProfile,
} from './image-model-params'
import { mediaVariantModel } from './media-contract'
import { resolveChatControls } from './parameters/playground-parameters'
import { resolveContractChat } from './streaming/protocol'
import {
  resolveVideoEndpointPath,
  resolveVideoModelProfile,
} from './video-model-params'

const MODALITY_LABEL_KEYS: Record<string, string> = {
  text: 'Text',
  image: 'Image',
  video: 'Video',
  audio: 'Audio',
  file: 'File',
}

const CAPABILITY_LABEL_KEYS: Record<ModelCapability, string> = {
  function_calling: 'Function calling',
  streaming: 'Streaming',
  vision: 'Vision',
  json_mode: 'JSON mode',
  structured_output: 'Structured output',
  reasoning: 'Reasoning',
  tools: 'Tools',
  system_prompt: 'System prompt',
  web_search: 'Web search',
  code_interpreter: 'Code interpreter',
  caching: 'Prompt caching',
  embeddings: 'Embeddings',
}

const CONTEXT_BADGE_PATTERN =
  /^(\d+(?:\.\d+)?)\s*([kKmM])(?:\s*(?:上下文|context|ctx|tokens?))?$/u

const IMAGE_NOISE_ENDPOINTS = new Set([
  'openai',
  '/v1/chat/completions',
  'openai-response',
  '/v1/responses',
  'openai-response-compact',
  '/v1/responses/compact',
  'anthropic',
  '/v1/messages',
  'openai-alpha-search',
  '/v1/alpha/search',
  'deepseek-tools-search',
  '/v1/tools/search',
  'deepseek-tools-fetch',
  '/v1/tools/fetch',
  'embeddings',
  '/v1/embeddings',
  'jina-rerank',
  '/v1/rerank',
  'openai-video',
  '/v1/videos',
  '/v1/video/generations',
  'audio-speech',
  '/v1/audio/speech',
  'audio-transcriptions',
  '/v1/audio/transcriptions',
])

const VIDEO_NOISE_ENDPOINTS = new Set([
  ...IMAGE_NOISE_ENDPOINTS,
  'gemini',
  '/v1beta/models/{model}:generatecontent',
  'image-generation',
  '/v1/images/generations',
  'image-edit',
  'image-edits',
  '/v1/images/edits',
])

const AUDIO_NOISE_ENDPOINTS = new Set([
  'openai',
  '/v1/chat/completions',
  'openai-response',
  '/v1/responses',
  'openai-response-compact',
  '/v1/responses/compact',
  'anthropic',
  '/v1/messages',
  'gemini',
  '/v1beta/models/{model}:generatecontent',
  'openai-alpha-search',
  '/v1/alpha/search',
  'deepseek-tools-search',
  '/v1/tools/search',
  'deepseek-tools-fetch',
  '/v1/tools/fetch',
  'embeddings',
  '/v1/embeddings',
  'jina-rerank',
  '/v1/rerank',
  'image-generation',
  '/v1/images/generations',
  'image-edit',
  'image-edits',
  '/v1/images/edits',
  'openai-video',
  '/v1/videos',
  '/v1/video/generations',
])

function normalizedEndpointSet(endpointTypes?: readonly string[]): Set<string> {
  return new Set(
    (endpointTypes ?? [])
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean)
  )
}

function resolveNormalizedEndpointPath(
  type: string,
  endpointMap: Record<string, EndpointInfo>
): string {
  const endpoint = endpointMap[type]
  const declared = typeof endpoint === 'string' ? endpoint : endpoint?.path
  return (declared || type).trim().split(/[?#]/u, 1)[0].toLowerCase()
}

function localizeModalities(
  modalities: readonly string[] | undefined,
  t: TFunction
): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  for (const raw of modalities ?? []) {
    const key = raw.trim().toLowerCase()
    if (!key) continue
    const label = t(MODALITY_LABEL_KEYS[key] ?? raw)
    if (!seen.has(label)) {
      seen.add(label)
      result.push(label)
    }
  }
  return result
}

function localizeCapabilities(
  capabilities: readonly string[] | undefined,
  t: TFunction
): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  for (const raw of capabilities ?? []) {
    const key = raw.trim()
    if (!key) continue
    const label = t(CAPABILITY_LABEL_KEYS[key as ModelCapability] ?? key)
    if (!seen.has(label)) {
      seen.add(label)
      result.push(label)
    }
  }
  return result
}

function addUnique(items: string[], value: string) {
  if (value && !items.includes(value)) {
    items.push(value)
  }
}

export function resolveComparisonContextWindow(
  model: PricingModel,
  locale?: string
): string | undefined {
  if (model.context_length && model.context_length > 0) {
    return formatNumber(model.context_length, locale)
  }
  for (const tag of getOrdinaryModelTags(model.tags)) {
    const match = tag.match(CONTEXT_BADGE_PATTERN)
    if (!match) continue
    const amount = Number.parseFloat(match[1])
    const unit = match[2].toUpperCase()
    if (!Number.isFinite(amount)) continue
    if (unit === 'K' && amount < 8) continue
    if (unit === 'M' && amount < 0.5) continue
    return `${match[1]}${unit}`
  }
  return undefined
}

function isKnownImageProfile(profile: ImageModelProfile): boolean {
  return profile.family !== 'openai'
}

function hasImageEditEndpoint(endpoints: Set<string>): boolean {
  return (
    endpoints.has('image-edits') ||
    endpoints.has('image-edit') ||
    endpoints.has('/v1/images/edits')
  )
}

function resolveImageComparisonFacts(
  model: PricingModel,
  t: TFunction
): Array<string | undefined> {
  const variant = model.model_contract?.variants.find(
    (item) => item.category === 'image'
  )
  const profile = resolveImageModelProfile(
    model.model_name,
    model.enable_groups?.length === 1 ? model.enable_groups[0] : undefined,
    variant,
    model.model_contract?.spec_version
  )
  const knownProfile =
    isKnownImageProfile(profile) ||
    !!variant?.capabilities.image_profile ||
    (!!variant && model.model_contract?.spec_version === 2)
  const tasks = getModelTaskCapabilities(model)
  const endpoints = normalizedEndpointSet(model.supported_endpoint_types)
  const supportsEdit = variant
    ? supportsImageTask(variant, 'edit') && profile.maxReferences > 0
    : tasks.includes('image-to-image') ||
      hasImageEditEndpoint(endpoints) ||
      (knownProfile && profile.maxReferences > 0)
  const supportsGenerate = variant
    ? supportsImageTask(variant, 'generate')
    : tasks.includes('text-to-image') ||
      knownProfile ||
      endpoints.has('image-generation') ||
      endpoints.has('/v1/images/generations')

  let inputs = variant ? [] : localizeModalities(model.input_modalities, t)
  if (inputs.length === 0) {
    inputs = [t('Text')]
    if (supportsEdit) {
      addUnique(inputs, t('Image'))
    }
  }

  let outputs = localizeModalities(model.output_modalities, t)
  if (outputs.length === 0) {
    outputs = [t('Image')]
  }
  let outputText = outputs.join(' · ')
  const visibleTiers = profile.resolutionTiers.filter((tier) => tier !== 'auto')
  if (knownProfile && profile.isGeminiImage && visibleTiers.length > 0) {
    outputText = `${outputText} (${visibleTiers.join(' / ')})`
  } else if (knownProfile && profile.outputFormats.length > 0) {
    const formats = profile.outputFormats
      .map((format) => format.toUpperCase())
      .join(' / ')
    outputText = `${outputText} (${formats})`
  } else if (knownProfile && visibleTiers.length > 0) {
    outputText = `${outputText} (${visibleTiers.join(' / ')})`
  }

  let capabilities = variant ? [] : localizeCapabilities(model.capabilities, t)
  if (capabilities.length === 0) {
    capabilities = []
    if (supportsGenerate) {
      addUnique(capabilities, t('Text to Image'))
    }
    if (supportsEdit) {
      addUnique(capabilities, t('Image to image'))
    }
    if (knownProfile) {
      if (profile.supportsLayerDecomposition) {
        addUnique(capabilities, t('Layer decomposition'))
      }
      if (profile.backgroundOptions.includes('transparent')) {
        addUnique(capabilities, t('Background alpha'))
      }
      if (supportsEdit && profile.geminiImageTaskOptions.includes('upscale')) {
        addUnique(capabilities, t('Direct upscale'))
      }
      if (profile.geminiImageTaskOptions.includes('svg_layering')) {
        addUnique(capabilities, t('Layered SVG'))
      }
      if (profile.supportsStream) {
        addUnique(capabilities, t('Streaming'))
      }
      if (profile.supportsSequentialGeneration) {
        addUnique(capabilities, t('Sequential image generation'))
      }
      if (profile.supportsWebSearch) {
        addUnique(capabilities, t('Web search'))
      }
      if (profile.supportsImageSearch) {
        addUnique(capabilities, t('Image search'))
      }
      if (profile.supportsGifOptions) {
        addUnique(capabilities, 'GIF')
      }
      if (profile.supportsSvgOutput) {
        addUnique(capabilities, 'SVG')
      }
    }
    if (
      model.image_delivery_mode === 'async' &&
      profile.supportsAsync !== false
    ) {
      addUnique(capabilities, t('Async task'))
    }
  }

  return [
    inputs.length ? inputs.join(' · ') : undefined,
    outputText || undefined,
    capabilities.length ? capabilities.join(' · ') : undefined,
  ]
}

function resolveVideoComparisonFacts(
  model: PricingModel,
  t: TFunction
): Array<string | undefined> {
  const profile = resolveVideoModelProfile(model)
  const configuredConstraints = getConfiguredVideoConstraints(model.tags)
  const contracted = !!model.model_contract?.variants.length
  const detailedProfile =
    contracted || profile.family !== 'generic' || Boolean(configuredConstraints)
  const tasks = getModelTaskCapabilities(model)

  let inputs = contracted ? [] : localizeModalities(model.input_modalities, t)
  if (inputs.length === 0) {
    inputs = []
    if (detailedProfile) {
      if (profile.modes.includes('t2v') || profile.modes.length > 0) {
        addUnique(inputs, t('Text'))
      }
      if (
        profile.mediaCaps.firstFrame > 0 ||
        profile.mediaCaps.refImages > 0 ||
        profile.modes.includes('i2v')
      ) {
        addUnique(inputs, t('Image'))
      }
      if (profile.mediaCaps.refVideos > 0) {
        addUnique(inputs, t('Video'))
      }
      if (profile.mediaCaps.refAudios > 0) {
        addUnique(inputs, t('Audio'))
      }
    } else {
      if (tasks.includes('text-to-video') || tasks.length === 0) {
        addUnique(inputs, t('Text'))
      }
      if (tasks.includes('image-to-video')) {
        addUnique(inputs, t('Image'))
      }
    }
  }

  let outputs = contracted ? [] : localizeModalities(model.output_modalities, t)
  if (outputs.length === 0) {
    outputs = [t('Video')]
    if (detailedProfile && profile.supportsAudio) {
      addUnique(outputs, t('Audio'))
    }
  }
  let outputText = outputs.join(' · ')
  if (detailedProfile && profile.resolutions.length > 0) {
    outputText = `${outputText} (${profile.resolutions.join(' / ')})`
  }

  let capabilities = contracted
    ? []
    : localizeCapabilities(model.capabilities, t)
  if (capabilities.length === 0) {
    capabilities = []
    if (detailedProfile) {
      if (profile.modes.includes('t2v')) {
        addUnique(capabilities, t('Text to Video'))
      }
      if (profile.modes.includes('i2v')) {
        addUnique(capabilities, t('Image to Video'))
      }
      if (profile.mediaCaps.firstFrame > 0 && profile.mediaCaps.lastFrame > 0) {
        addUnique(capabilities, t('First/Last Frame to Video'))
      }
      if (profile.modes.includes('ref2v')) {
        addUnique(capabilities, t('Reference Video'))
      }
      if (profile.supportsAudio) {
        addUnique(capabilities, t('Generate Native Audio'))
      }
    } else {
      if (tasks.includes('text-to-video')) {
        addUnique(capabilities, t('Text to Video'))
      }
      if (tasks.includes('image-to-video')) {
        addUnique(capabilities, t('Image to Video'))
      }
    }
  }

  return [
    inputs.length ? inputs.join(' · ') : undefined,
    outputText || undefined,
    capabilities.length ? capabilities.join(' · ') : undefined,
  ]
}

function resolveAudioComparisonFacts(
  model: PricingModel,
  t: TFunction
): Array<string | undefined> {
  const tasks = getModelTaskCapabilities(model)
  const endpoints = normalizedEndpointSet(model.supported_endpoint_types)
  const hasTTS = model.model_contract
    ? model.model_contract.variants.some(supportsSpeechTask)
    : tasks.includes('text-to-speech') ||
      endpoints.has('audio-speech') ||
      endpoints.has('/v1/audio/speech') ||
      endpoints.has('tts')
  const hasSTT =
    tasks.includes('speech-to-text') ||
    endpoints.has('audio-transcriptions') ||
    endpoints.has('audio-transcription') ||
    endpoints.has('/v1/audio/transcriptions')
  const hasAudioGen =
    tasks.includes('audio-generation') ||
    endpoints.has('audio-generation') ||
    endpoints.has('music-generation')

  let inputs = localizeModalities(model.input_modalities, t)
  if (inputs.length === 0) {
    inputs = []
    if (hasTTS || hasAudioGen) addUnique(inputs, t('Text'))
    if (hasSTT) addUnique(inputs, t('Audio'))
  }

  let outputs = localizeModalities(model.output_modalities, t)
  if (outputs.length === 0) {
    outputs = []
    if (hasTTS || hasAudioGen) addUnique(outputs, t('Audio'))
    if (hasSTT) addUnique(outputs, t('Text'))
  }

  let capabilities = localizeCapabilities(model.capabilities, t)
  if (capabilities.length === 0) {
    capabilities = []
    if (hasTTS) addUnique(capabilities, t('Text to speech'))
    if (hasSTT) addUnique(capabilities, t('Speech to text'))
    if (hasAudioGen) addUnique(capabilities, t('Audio generation'))
  }

  return [
    inputs.length ? inputs.join(' · ') : undefined,
    outputs.length ? outputs.join(' · ') : undefined,
    capabilities.length ? capabilities.join(' · ') : undefined,
  ]
}

export function resolveComparisonFacts(
  model: PricingModel,
  mode: StudioMode,
  options: {
    t: TFunction
    locale?: string
    chatControls?: ModelOption['chatControls']
  }
): Array<string | undefined> {
  if (mode === 'chat') {
    const { efforts } = resolveChatControls(
      DEFAULT_CONFIG,
      resolveContractChat(
        'auto',
        model.model_name,
        model.supported_endpoint_types,
        model.model_contract,
        options.chatControls
      ).controls
    )
    return [
      resolveComparisonContextWindow(model, options.locale),
      efforts.map((effort) => REQUEST_PLUGIN_EFFORT_LABELS[effort]).join(' · '),
    ]
  }
  const variants = model.model_contract?.variants.filter(
    (item) => item.category === mode
  )
  if (variants && conflictingProtocols(variants).size) {
    return [
      undefined,
      options.t(MODALITY_LABEL_KEYS[mode]),
      options.t('Partially available'),
    ]
  }
  const describe = {
    image: resolveImageComparisonFacts,
    video: resolveVideoComparisonFacts,
    audio: resolveAudioComparisonFacts,
  }[mode]
  if (!variants?.length) return describe(model, options.t)
  // 每个合法组合独立解析，仅对展示结果去重，不合成跨组合的输入限制。
  const rows = distinctModelVariants(variants).map((variant) =>
    describe(mediaVariantModel(model, variant) ?? model, options.t)
  )
  return rows[0].map((_, index) => {
    const values = new Set(
      rows.flatMap((row) => row[index]?.split(' · ') ?? [])
    )
    return [...values].join(' · ') || undefined
  })
}

export function resolveComparisonFormats(
  model: PricingModel,
  mode: StudioMode,
  endpointMap: Record<string, EndpointInfo>
): string {
  const category = mode === 'chat' ? 'text' : mode
  const variants = model.model_contract?.variants.filter(
    (item) => item.category === category
  )
  if (variants?.length) {
    return getComparisonFormats(variants.flatMap(variantEndpoints), endpointMap)
  }
  if (mode === 'chat') {
    return getComparisonFormats(model.supported_endpoint_types, endpointMap)
  }

  const declared = model.supported_endpoint_types ?? []
  const categories = getModelCategories(model)
  const isAlsoText = categories.includes('text')

  if (mode === 'image') {
    const profile = resolveImageModelProfile(model.model_name)
    const knownProfile = isKnownImageProfile(profile)
    const isGeminiImage = profile.protocol === 'gemini-image'
    const filtered = declared.filter((rawType) => {
      const normalized = rawType.trim().toLowerCase()
      const path = resolveNormalizedEndpointPath(rawType, endpointMap)
      const isGeminiEndpoint =
        normalized === 'gemini' ||
        path === '/v1beta/models/{model}:generatecontent'
      if (isGeminiEndpoint) {
        return isGeminiImage
      }
      if (
        IMAGE_NOISE_ENDPOINTS.has(normalized) ||
        IMAGE_NOISE_ENDPOINTS.has(path)
      ) {
        return false
      }
      return true
    })
    const formattedFiltered = getComparisonFormats(filtered, endpointMap)
    if (formattedFiltered) {
      return formattedFiltered
    }
    if (isGeminiImage && usesGeminiNativeImageEndpoint(profile, declared)) {
      return 'generateContent'
    }
    if (knownProfile) {
      return profile.maxReferences > 0 ? 'Images · Image edits' : 'Images'
    }
    if (isAlsoText) {
      return getComparisonFormats(declared, endpointMap)
    }
    return getComparisonFormats(declared, endpointMap) || 'Images'
  }

  if (mode === 'video') {
    const filtered = declared.filter((rawType) => {
      const normalized = rawType.trim().toLowerCase()
      const path = resolveNormalizedEndpointPath(rawType, endpointMap)
      return (
        !VIDEO_NOISE_ENDPOINTS.has(normalized) &&
        !VIDEO_NOISE_ENDPOINTS.has(path)
      )
    })
    const formattedFiltered = getComparisonFormats(filtered, endpointMap)
    if (formattedFiltered) {
      return formattedFiltered
    }
    return (
      getComparisonFormats([resolveVideoEndpointPath(model)], endpointMap) ||
      'Videos'
    )
  }

  const filtered = declared.filter((rawType) => {
    const normalized = rawType.trim().toLowerCase()
    const path = resolveNormalizedEndpointPath(rawType, endpointMap)
    return (
      !AUDIO_NOISE_ENDPOINTS.has(normalized) && !AUDIO_NOISE_ENDPOINTS.has(path)
    )
  })
  return (
    getComparisonFormats(filtered, endpointMap) ||
    getComparisonFormats(declared, endpointMap)
  )
}
