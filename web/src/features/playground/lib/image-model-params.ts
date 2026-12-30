import type { ImageDeliveryMode } from '@/features/pricing/types'

import {
  supportsImageTask,
  type ModelCapabilities,
  type ModelContract,
  type ModelVariant,
} from '../../../lib/model-contract.ts'
import { CHAT_REASONING_EFFORTS, type ChatReasoningEffort } from '../types.ts'
import { imageReferenceValues } from './image-routing.ts'

export type { ImageDeliveryMode }

export type ImageModelFamily =
  | 'seedream-5.5'
  | 'seedream-5.0-pro'
  | 'seedream-5.0-lite'
  | 'seedream-5.0-flash'
  | 'seedream-4'
  | 'nano-banana-pro'
  | 'nano-banana-2'
  | 'nano-banana-2.1'
  | 'nano-banana-3'
  | 'gpt-image-2.6'
  | 'gpt-image-2.5'
  | 'gpt-image-2'
  | 'gpt-image-1.5'
  | 'gpt-image-1-mini'
  | 'grok-imagine-image-2.0'
  | 'grok-imagine-image'
  | 'grok-2-image'
  | 'midjourney-v8.2'
  | 'midjourney-niji-8'
  | 'midjourney-v9'
  | 'midjourney-v9-4k'
  | 'midjourney-v9-单张'
  | 'flux-3-image'
  | 'flux-2-pro'
  | 'moss-image-sft-1.0'
  | 'openai-dall-e-3'
  | 'openai'

export type ImageModelProtocol =
  | 'seedream'
  | 'gpt-image'
  | 'gemini-image'
  | 'xai-image'
  | 'midjourney'
  | 'flux'
  | 'moss-image'
  | 'openai-legacy'
export type ImageSizeMode = 'tier' | 'pixels'
export type ImageSizeStrategy =
  | 'lookup_table'
  | 'computed_formula'
  | 'discrete_presets'
  | 'tier_and_ratio'
export type ImageAspectRatio =
  | 'auto'
  | '1:1'
  | '4:3'
  | '3:4'
  | '16:9'
  | '9:16'
  | '3:2'
  | '2:3'
  | '4:5'
  | '5:4'
  | '1:2'
  | '2:1'
  | '9:19.5'
  | '19.5:9'
  | '9:20'
  | '20:9'
  | '21:9'
  | '5:2'
  | '1:4'
  | '4:1'
  | '1:8'
  | '8:1'
export type ImageBackgroundMode = 'auto' | 'transparent' | 'opaque'
export type ImageOutputFormat = 'png' | 'jpeg' | 'webp' | 'gif' | 'svg'
export type ImageResponseFormat = 'url' | 'b64_json'
export type ImageOptimizePromptMode = 'standard' | 'fast'
export type ImageSequentialMode = 'disabled' | 'auto'
export type GeminiResponseModalitiesMode = 'text-and-image' | 'image-only'
export type GeminiThinkingLevel = ChatReasoningEffort
export type GeminiImageTask = 'generate' | 'upscale' | 'svg_layering'
export type ImageQuality =
  | 'auto'
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max'
  | 'standard'
  | 'hd'
export type OpenAIImageQuality = ImageQuality
export type ImageModerationMode = 'auto' | 'low'
export type ImageComplexity = 'low' | 'medium' | 'high'
export type ImageInputFidelity = 'low' | 'high'
export type ImageStyleMode = 'vivid' | 'natural'

export interface ImageSizePreset {
  value: string
  ratioLabel: string
}

export interface ImagePixelRange {
  minPixels: number
  maxPixels: number
  minRatio: number
  maxRatio: number
  maxEdge?: number
  edgeMultiple?: number
  experimentalAbovePixels?: number
}

export interface ImageTierFormulaTarget {
  tier: string
  targetPixels: number
  alignMultiple: number
}

export type ImagePixelLookupTable = Readonly<
  Record<string, Readonly<Partial<Record<ImageAspectRatio, string>>>>
>

export interface ImageSizeSpec {
  strategy: ImageSizeStrategy
  resolutionTiers: readonly string[]
  defaultTier: string
  aspectRatios: readonly ImageAspectRatio[]
  defaultAspectRatio: ImageAspectRatio
  pixelTable?: ImagePixelLookupTable
  formulaTargets?: readonly ImageTierFormulaTarget[]
  pixelRange?: ImagePixelRange
  sizePresets: readonly ImageSizePreset[]
  supportsCustomPixels: boolean
  /** 自动编辑只按网关明确给出的像素范围缩放，不用旧型号的本地上限推断。 */
  editPixelBounds?: boolean
  outputLimits?: ModelCapabilities['image_output_limits']
  /** 档位直接用 size 传递；指定画幅时只接受表中精确匹配的像素。 */
  tierAsSize?: boolean
}

export interface ImageModelProfile {
  /** 公开别名是请求标识，编码器族名只用于选择字段。 */
  publicModel?: string
  family: ImageModelFamily
  protocol: ImageModelProtocol
  isSeedream: boolean
  /** 同一编码器的独立多张及按交付图层计费线路，不按公开型号名推断。 */
  seedreamTransfer?: boolean
  /** 只约束创作表单；协议 n 的合法范围仍由 maxImageCount 决定。 */
  independentImageRequests?: boolean
  isGptImage: boolean
  isGeminiImage: boolean
  isXaiImage: boolean
  maxPromptLength: number
  maxReferences: number
  referenceInput?: ModelCapabilities['reference_input']
  maxReferenceBytes?: number
  publicHttpsReferencesOnly?: boolean
  midjourneySyncGrid?: boolean
  maxStyleReferences?: number
  referenceRoutingMode: 'auto' | 'always-edits' | 'always-generations'
  supportsLayerDecomposition: boolean
  maxLayers: number
  supportsLayerDecompositionOptions: boolean
  supportsLayerTextRecognition?: boolean
  sizeSpec: ImageSizeSpec
  resolutionTiers: readonly string[]
  layerResolutionTiers: readonly string[]
  defaultSizeMode: ImageSizeMode
  defaultSizeTier: string
  defaultAspectRatio: ImageAspectRatio
  defaultPixelSize: string
  defaultLayerSizeTier: string
  sizePresets: readonly ImageSizePreset[]
  pixelRange?: ImagePixelRange
  qualityOptions: readonly ImageQuality[]
  defaultQuality: ImageQuality
  maxImageCount: number
  imageCountPresets: readonly number[]
  outputFormats: readonly ImageOutputFormat[]
  defaultOutputFormat: ImageOutputFormat
  supportsOutputCompression: boolean
  backgroundOptions: readonly ImageBackgroundMode[]
  defaultBackground: ImageBackgroundMode
  moderationOptions: readonly ImageModerationMode[]
  defaultModeration: ImageModerationMode
  complexityOptions: readonly ImageComplexity[]
  defaultComplexity: ImageComplexity
  inputFidelityOptions: readonly ImageInputFidelity[]
  defaultInputFidelity: ImageInputFidelity
  styleOptions: readonly ImageStyleMode[]
  defaultStyle: ImageStyleMode
  optimizePromptModes: readonly ImageOptimizePromptMode[]
  supportsResponseFormat: boolean
  supportsSequentialGeneration: boolean
  supportsStream: boolean
  supportsAsync?: boolean
  maxPartialImages: number
  supportsGifOptions: boolean
  supportsSvgOutput: boolean
  supportsWatermark: boolean
  omitDefaultWatermark?: boolean
  supportsPromptEnhance?: boolean
  supportsSafetyIdentifier: boolean
  supportsWebSearch: boolean
  supportsImageSearch: boolean
  supportsGeminiResponseModalities: boolean
  defaultGeminiResponseModalities: GeminiResponseModalitiesMode
  geminiImageTaskOptions: readonly GeminiImageTask[]
  defaultGeminiImageTask: GeminiImageTask
  upscaleResolutionTiers: readonly string[]
  thinkingLevelOptions: readonly GeminiThinkingLevel[]
  compatibleThinking?: boolean
  useGeminiNative?: boolean
  defaultThinkingLevel: GeminiThinkingLevel
  supportsIncludeThoughts: boolean
}

export interface ImageStudioParams {
  sizeMode: ImageSizeMode
  sizeTier: string
  aspectRatio: ImageAspectRatio
  pixelSize: string
  layerSizeTier: string
  quality: ImageQuality
  imageCount: number
  outputFormat: ImageOutputFormat
  outputCompression: number
  background: ImageBackgroundMode
  moderation: ImageModerationMode
  complexity: ImageComplexity
  inputFidelity: ImageInputFidelity
  style: ImageStyleMode
  nijiStyle?: string
  styleReferenceUrls?: string
  responseFormat: ImageResponseFormat
  optimizePromptMode: ImageOptimizePromptMode
  layerDecomposition: boolean
  layerMaxImages: number
  layerTextRecognition: boolean
  sequentialGeneration: ImageSequentialMode
  sequentialMaxImages: number
  stream: boolean
  asyncTask: boolean
  partialImages: number
  frameCount: number
  frameDurationMs: number
  watermark?: boolean
  promptEnhance: boolean
  safetyIdentifier: string
  webSearch: boolean
  imageSearch: boolean
  geminiResponseModalities: GeminiResponseModalitiesMode
  geminiImageTask: GeminiImageTask
  thinkingLevel: GeminiThinkingLevel
  includeThoughts: boolean
}

export interface ImagePresetSeed {
  imageSize?: string
  aspectRatio?: ImageAspectRatio
  quality?: ImageQuality
  imageCount?: number
  imageFormat?: ImageOutputFormat
}

const SEEDREAM_ASPECT_RATIOS: readonly ImageAspectRatio[] = [
  '1:1',
  '4:3',
  '3:4',
  '16:9',
  '9:16',
  '3:2',
  '2:3',
  '21:9',
]

const SEEDREAM_5_PIXEL_TABLE: ImagePixelLookupTable = {
  '1K': {
    '1:1': '1024x1024',
    '4:3': '1152x864',
    '3:4': '864x1152',
    '16:9': '1424x800',
    '9:16': '800x1424',
    '3:2': '1248x832',
    '2:3': '832x1248',
    '21:9': '1568x672',
  },
  '1.5K': {
    '1:1': '1536x1536',
    '4:3': '1792x1344',
    '3:4': '1344x1792',
    '16:9': '2048x1152',
    '9:16': '1152x2048',
    '3:2': '1872x1248',
    '2:3': '1248x1872',
    '21:9': '2352x1008',
  },
  '2K': {
    '1:1': '2048x2048',
    '4:3': '2368x1776',
    '3:4': '1776x2368',
    '16:9': '2816x1584',
    '9:16': '1584x2816',
    '3:2': '2496x1664',
    '2:3': '1664x2496',
    '21:9': '3136x1344',
  },
}

const NANO_BANANA_PRO_ASPECT_RATIOS: readonly ImageAspectRatio[] = [
  'auto',
  '1:1',
  '2:3',
  '3:2',
  '3:4',
  '4:3',
  '4:5',
  '5:4',
  '9:16',
  '16:9',
  '21:9',
]

const NANO_BANANA_2_ASPECT_RATIOS: readonly ImageAspectRatio[] = [
  ...NANO_BANANA_PRO_ASPECT_RATIOS,
  '1:4',
  '4:1',
  '1:8',
  '8:1',
]

const NANO_BANANA_PIXEL_TABLE: ImagePixelLookupTable = {
  '512px': {
    '1:1': '512x512',
    '2:3': '424x632',
    '3:2': '632x424',
    '3:4': '448x600',
    '4:3': '600x448',
    '4:5': '464x576',
    '5:4': '576x464',
    '9:16': '384x688',
    '16:9': '688x384',
    '21:9': '768x336',
    '1:4': '256x1024',
    '4:1': '1024x256',
    '1:8': '192x1536',
    '8:1': '1536x192',
  },
  '1K': {
    '1:1': '1024x1024',
    '2:3': '848x1264',
    '3:2': '1264x848',
    '3:4': '896x1200',
    '4:3': '1200x896',
    '4:5': '928x1152',
    '5:4': '1152x928',
    '9:16': '768x1376',
    '16:9': '1376x768',
    '21:9': '1584x672',
    '1:4': '512x2048',
    '4:1': '2048x512',
    '1:8': '384x3072',
    '8:1': '3072x384',
  },
  '2K': {
    '1:1': '2048x2048',
    '2:3': '1696x2528',
    '3:2': '2528x1696',
    '3:4': '1792x2400',
    '4:3': '2400x1792',
    '4:5': '1856x2304',
    '5:4': '2304x1856',
    '9:16': '1536x2752',
    '16:9': '2752x1536',
    '21:9': '3168x1344',
    '1:4': '1024x4096',
    '4:1': '4096x1024',
    '1:8': '768x6144',
    '8:1': '6144x768',
  },
  '4K': {
    '1:1': '4096x4096',
    '2:3': '3392x5056',
    '3:2': '5056x3392',
    '3:4': '3584x4800',
    '4:3': '4800x3584',
    '4:5': '3712x4608',
    '5:4': '4608x3712',
    '9:16': '3072x5504',
    '16:9': '5504x3072',
    '21:9': '6336x2688',
    '1:4': '2048x8192',
    '4:1': '8192x2048',
    '1:8': '1536x12288',
    '8:1': '12288x1536',
  },
}

const NANO_BANANA_3_PIXEL_TABLE: ImagePixelLookupTable = {
  '1K': {
    '1:1': '1024x1024',
    '1:4': '512x2048',
    '1:8': '352x2816',
    '2:3': '832x1248',
    '3:2': '1248x832',
    '3:4': '864x1152',
    '4:1': '2048x512',
    '4:3': '1152x864',
    '4:5': '895x1120',
    '5:4': '1120x895',
    '8:1': '2816x352',
    '9:16': '756x1344',
    '16:9': '1344x756',
    '21:9': '1493x640',
  },
  '2K': {
    '1:1': '2048x2048',
    '1:4': '1024x4096',
    '1:8': '704x5632',
    '2:3': '1664x2496',
    '3:2': '2496x1664',
    '3:4': '1752x2336',
    '4:1': '4096x1024',
    '4:3': '2336x1752',
    '4:5': '1817x2272',
    '5:4': '2272x1817',
    '8:1': '5632x704',
    '9:16': '1530x2720',
    '16:9': '2720x1530',
    '21:9': '3061x1312',
  },
  '4K': {
    '1:1': '4096x4096',
    '1:4': '2048x8192',
    '1:8': '1408x11264',
    '2:3': '3328x4992',
    '3:2': '4992x3328',
    '3:4': '3504x4672',
    '4:1': '8192x2048',
    '4:3': '4672x3504',
    '4:5': '3634x4544',
    '5:4': '4544x3634',
    '8:1': '11264x1408',
    '9:16': '3060x5440',
    '16:9': '5440x3060',
    '21:9': '6122x2624',
  },
  '8K': {
    '1:1': '8192x8192',
    '1:4': '4096x16384',
    '1:8': '2816x22528',
    '2:3': '6656x9984',
    '3:2': '9984x6656',
    '3:4': '7008x9344',
    '4:1': '16384x4096',
    '4:3': '9344x7008',
    '4:5': '7268x9088',
    '5:4': '9088x7268',
    '8:1': '22528x2816',
    '9:16': '6120x10880',
    '16:9': '10880x6120',
    '21:9': '12244x5248',
  },
}

const SEEDREAM_4_PIXEL_TABLE: ImagePixelLookupTable = {
  '1K': {
    '1:1': '1024x1024',
    '4:3': '1152x864',
    '3:4': '864x1152',
    '16:9': '1280x720',
    '9:16': '720x1280',
    '3:2': '1248x832',
    '2:3': '832x1248',
    '21:9': '1512x648',
  },
  '2K': {
    '1:1': '2048x2048',
    '4:3': '2304x1728',
    '3:4': '1728x2304',
    '16:9': '2848x1600',
    '9:16': '1600x2848',
    '3:2': '2496x1664',
    '2:3': '1664x2496',
    '21:9': '3136x1344',
  },
  '4K': {
    '1:1': '4096x4096',
    '4:3': '4704x3520',
    '3:4': '3520x4704',
    '16:9': '5504x3040',
    '9:16': '3040x5504',
    '3:2': '4992x3328',
    '2:3': '3328x4992',
    '21:9': '6240x2656',
  },
}

const GPT_IMAGE_2_ASPECT_RATIOS: readonly ImageAspectRatio[] = [
  '1:1',
  '3:2',
  '2:3',
  '4:3',
  '3:4',
  '16:9',
  '9:16',
  '21:9',
]

const XAI_IMAGINE_1_ASPECT_RATIOS: readonly ImageAspectRatio[] = [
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
]

const XAI_IMAGINE_2_ASPECT_RATIOS: readonly ImageAspectRatio[] = [
  ...XAI_IMAGINE_1_ASPECT_RATIOS,
  '21:9',
  '5:2',
]

const XAI_IMAGINE_2_QUALITIES: readonly ImageQuality[] = [
  'auto',
  'low',
  'medium',
]

const GPT_IMAGE_2_PIXEL_TABLE: ImagePixelLookupTable = {
  '1K': {
    '1:1': '1024x1024',
    '3:2': '1536x1024',
    '2:3': '1024x1536',
    '4:3': '1152x864',
    '3:4': '864x1152',
    '16:9': '1536x864',
    '9:16': '864x1536',
    '21:9': '1568x672',
  },
  '2K': {
    '1:1': '2048x2048',
    '3:2': '2304x1536',
    '2:3': '1536x2304',
    '4:3': '2048x1536',
    '3:4': '1536x2048',
    '16:9': '2048x1152',
    '9:16': '1152x2048',
    '21:9': '2688x1152',
  },
  '4K': {
    '1:1': '2880x2880',
    '3:2': '3504x2336',
    '2:3': '2336x3504',
    '4:3': '3264x2448',
    '3:4': '2448x3264',
    '16:9': '3840x2160',
    '9:16': '2160x3840',
    '21:9': '3808x1632',
  },
}

const OPENAI_GPT_IMAGE_PIXEL_TABLE: ImagePixelLookupTable = {
  '1K': {
    '3:2': '1536x1024',
    '1:1': '1024x1024',
    '2:3': '1024x1536',
  },
}

const OPENAI_DALLE3_PIXEL_TABLE: ImagePixelLookupTable = {
  '1K': {
    '1:1': '1024x1024',
    '16:9': '1792x1024',
    '9:16': '1024x1792',
  },
}

const DEFAULT_FORMULA_TARGETS: readonly ImageTierFormulaTarget[] = [
  { tier: '1K', targetPixels: 1024 * 1024, alignMultiple: 64 },
  { tier: '1.5K', targetPixels: 1536 * 1536, alignMultiple: 64 },
  { tier: '2K', targetPixels: 2048 * 2048, alignMultiple: 64 },
]

const SEEDREAM_55_PRESETS: readonly ImageSizePreset[] = [
  { value: '2048x2048', ratioLabel: '1:1' },
  { value: '2816x1584', ratioLabel: '16:9' },
  { value: '1584x2816', ratioLabel: '9:16' },
  { value: '2368x1776', ratioLabel: '4:3' },
  { value: '1776x2368', ratioLabel: '3:4' },
  { value: '3136x1344', ratioLabel: '21:9' },
]

const SEEDREAM_50_PRESETS: readonly ImageSizePreset[] = [
  { value: '2048x2048', ratioLabel: '1:1' },
  { value: '2816x1584', ratioLabel: '16:9' },
  { value: '1584x2816', ratioLabel: '9:16' },
  { value: '2368x1776', ratioLabel: '4:3' },
  { value: '1776x2368', ratioLabel: '3:4' },
  { value: '2496x1664', ratioLabel: '3:2' },
]

const NANO_BANANA_PRESETS: readonly ImageSizePreset[] = [
  { value: '1024x1024', ratioLabel: '1:1' },
  { value: '1376x768', ratioLabel: '16:9' },
  { value: '768x1376', ratioLabel: '9:16' },
  { value: '2048x2048', ratioLabel: '2K 1:1' },
  { value: '2752x1536', ratioLabel: '2K 16:9' },
  { value: '4096x4096', ratioLabel: '4K 1:1' },
]

const NANO_BANANA_3_PRESETS: readonly ImageSizePreset[] = [
  { value: '1024x1024', ratioLabel: '1:1' },
  { value: '1344x756', ratioLabel: '16:9' },
  { value: '756x1344', ratioLabel: '9:16' },
  { value: '2048x2048', ratioLabel: '2K 1:1' },
  { value: '4096x4096', ratioLabel: '4K 1:1' },
  { value: '8192x8192', ratioLabel: '8K 1:1' },
]

const SEEDREAM_40_PRESETS: readonly ImageSizePreset[] = [
  { value: '2048x2048', ratioLabel: '1:1' },
  { value: '2848x1600', ratioLabel: '16:9' },
  { value: '1600x2848', ratioLabel: '9:16' },
  { value: '2304x1728', ratioLabel: '4:3' },
  { value: '1728x2304', ratioLabel: '3:4' },
  { value: '4096x4096', ratioLabel: '4K 1:1' },
]

const OPENAI_PRESETS: readonly ImageSizePreset[] = [
  { value: '1536x1024', ratioLabel: '3:2' },
  { value: '1024x1024', ratioLabel: '1:1' },
  { value: '1024x1536', ratioLabel: '2:3' },
]

const GPT_IMAGE_1_PRESETS: readonly ImageSizePreset[] = [
  { value: 'auto', ratioLabel: '' },
  { value: '1024x1024', ratioLabel: '1:1' },
  { value: '1536x1024', ratioLabel: '3:2' },
  { value: '1024x1536', ratioLabel: '2:3' },
]

const GPT_IMAGE_2_PRESETS: readonly ImageSizePreset[] = [
  { value: '1024x1024', ratioLabel: '1:1' },
  { value: '1536x1024', ratioLabel: '3:2' },
  { value: '1024x1536', ratioLabel: '2:3' },
  { value: '2048x2048', ratioLabel: '2K 1:1' },
  { value: '2048x1152', ratioLabel: '2K 16:9' },
  { value: '3840x2160', ratioLabel: '4K 16:9' },
]

const OPENAI_DALLE3_PRESETS: readonly ImageSizePreset[] = [
  { value: '1024x1024', ratioLabel: '1:1' },
  { value: '1792x1024', ratioLabel: '16:9' },
  { value: '1024x1792', ratioLabel: '9:16' },
]

const SEEDREAM_55_PIXEL_RANGE: ImagePixelRange = {
  minPixels: 1280 * 720,
  maxPixels: 2880 * 2880,
  minRatio: 1 / 16,
  maxRatio: 16,
}

const SEEDREAM_50_PIXEL_RANGE: ImagePixelRange = {
  minPixels: 1280 * 720,
  maxPixels: 4624220,
  minRatio: 1 / 16,
  maxRatio: 16,
}

const SEEDREAM_40_PIXEL_RANGE: ImagePixelRange = {
  minPixels: 1280 * 720,
  maxPixels: 4096 * 4096,
  minRatio: 1 / 16,
  maxRatio: 16,
}

const GPT_IMAGE_2_PIXEL_RANGE: ImagePixelRange = {
  minPixels: 655360,
  maxPixels: 3840 * 2160,
  minRatio: 1 / 3,
  maxRatio: 3,
  maxEdge: 3840,
  edgeMultiple: 16,
}

const GPT_IMAGE_25_PIXEL_RANGE: ImagePixelRange = {
  ...GPT_IMAGE_2_PIXEL_RANGE,
  experimentalAbovePixels: 2560 * 1440,
}

const SEEDREAM_55_SIZE_SPEC: ImageSizeSpec = {
  strategy: 'lookup_table',
  resolutionTiers: ['1K', '1.5K', '2K'],
  defaultTier: '2K',
  aspectRatios: SEEDREAM_ASPECT_RATIOS,
  defaultAspectRatio: '1:1',
  pixelTable: SEEDREAM_5_PIXEL_TABLE,
  pixelRange: SEEDREAM_55_PIXEL_RANGE,
  sizePresets: SEEDREAM_55_PRESETS,
  supportsCustomPixels: true,
}

const SEEDREAM_50_SIZE_SPEC: ImageSizeSpec = {
  strategy: 'lookup_table',
  resolutionTiers: ['1K', '1.5K', '2K'],
  defaultTier: '2K',
  aspectRatios: SEEDREAM_ASPECT_RATIOS,
  defaultAspectRatio: '1:1',
  pixelTable: SEEDREAM_5_PIXEL_TABLE,
  pixelRange: SEEDREAM_50_PIXEL_RANGE,
  sizePresets: SEEDREAM_50_PRESETS,
  supportsCustomPixels: true,
}

const SEEDREAM_50_LITE_SIZE_SPEC: ImageSizeSpec = {
  strategy: 'lookup_table',
  resolutionTiers: ['2K', '3K', '4K'],
  defaultTier: '2K',
  aspectRatios: SEEDREAM_ASPECT_RATIOS,
  defaultAspectRatio: '1:1',
  pixelTable: {
    '2K': SEEDREAM_4_PIXEL_TABLE['2K'],
    '3K': {
      '1:1': '3072x3072',
      '4:3': '3456x2592',
      '3:4': '2592x3456',
      '16:9': '4096x2304',
      '9:16': '2304x4096',
      '3:2': '3744x2496',
      '2:3': '2496x3744',
      '21:9': '4704x2016',
    },
    '4K': SEEDREAM_4_PIXEL_TABLE['4K'],
  },
  pixelRange: {
    minPixels: 3686400,
    maxPixels: 16777216,
    minRatio: 1 / 16,
    maxRatio: 16,
  },
  sizePresets: [],
  supportsCustomPixels: true,
}

const NANO_BANANA_PRO_SIZE_SPEC: ImageSizeSpec = {
  strategy: 'lookup_table',
  resolutionTiers: ['1K', '2K', '4K'],
  defaultTier: '1K',
  aspectRatios: NANO_BANANA_PRO_ASPECT_RATIOS,
  defaultAspectRatio: 'auto',
  pixelTable: NANO_BANANA_PIXEL_TABLE,
  sizePresets: NANO_BANANA_PRESETS,
  supportsCustomPixels: false,
}

const NANO_BANANA_2_SIZE_SPEC: ImageSizeSpec = {
  strategy: 'lookup_table',
  resolutionTiers: ['512px', '1K', '2K', '4K'],
  defaultTier: '1K',
  aspectRatios: NANO_BANANA_2_ASPECT_RATIOS,
  defaultAspectRatio: 'auto',
  pixelTable: NANO_BANANA_PIXEL_TABLE,
  sizePresets: NANO_BANANA_PRESETS,
  supportsCustomPixels: false,
}

// Nano Banana 2.1 drops the 512px tier that Nano Banana 2 offers.
const NANO_BANANA_21_SIZE_SPEC: ImageSizeSpec = {
  ...NANO_BANANA_2_SIZE_SPEC,
  resolutionTiers: ['1K', '2K', '4K'],
  pixelTable: {
    '1K': NANO_BANANA_PIXEL_TABLE['1K'],
    '2K': NANO_BANANA_PIXEL_TABLE['2K'],
    '4K': NANO_BANANA_PIXEL_TABLE['4K'],
  },
}

const NANO_BANANA_3_SIZE_SPEC: ImageSizeSpec = {
  strategy: 'lookup_table',
  resolutionTiers: ['1K', '2K', '4K', '8K'],
  defaultTier: '1K',
  aspectRatios: NANO_BANANA_2_ASPECT_RATIOS,
  defaultAspectRatio: 'auto',
  pixelTable: NANO_BANANA_3_PIXEL_TABLE,
  sizePresets: NANO_BANANA_3_PRESETS,
  supportsCustomPixels: false,
}

const SEEDREAM_40_SIZE_SPEC: ImageSizeSpec = {
  strategy: 'lookup_table',
  resolutionTiers: ['1K', '2K', '4K'],
  defaultTier: '2K',
  aspectRatios: SEEDREAM_ASPECT_RATIOS,
  defaultAspectRatio: '1:1',
  pixelTable: SEEDREAM_4_PIXEL_TABLE,
  pixelRange: SEEDREAM_40_PIXEL_RANGE,
  sizePresets: SEEDREAM_40_PRESETS,
  supportsCustomPixels: true,
}

const GPT_IMAGE_1_SIZE_SPEC: ImageSizeSpec = {
  strategy: 'discrete_presets',
  resolutionTiers: [],
  defaultTier: '',
  aspectRatios: ['1:1', '3:2', '2:3'],
  defaultAspectRatio: '1:1',
  sizePresets: GPT_IMAGE_1_PRESETS,
  supportsCustomPixels: false,
}

const GPT_IMAGE_2_SIZE_SPEC: ImageSizeSpec = {
  strategy: 'lookup_table',
  resolutionTiers: ['auto', '1K', '2K', '4K'],
  defaultTier: 'auto',
  aspectRatios: GPT_IMAGE_2_ASPECT_RATIOS,
  defaultAspectRatio: '1:1',
  pixelTable: GPT_IMAGE_2_PIXEL_TABLE,
  pixelRange: GPT_IMAGE_2_PIXEL_RANGE,
  sizePresets: GPT_IMAGE_2_PRESETS,
  supportsCustomPixels: true,
}

const GPT_IMAGE_25_SIZE_SPEC: ImageSizeSpec = {
  ...GPT_IMAGE_2_SIZE_SPEC,
  pixelRange: GPT_IMAGE_25_PIXEL_RANGE,
}

const OPENAI_GENERIC_SIZE_SPEC: ImageSizeSpec = {
  strategy: 'lookup_table',
  resolutionTiers: ['1K'],
  defaultTier: '1K',
  aspectRatios: ['3:2', '1:1', '2:3'],
  defaultAspectRatio: '3:2',
  pixelTable: OPENAI_GPT_IMAGE_PIXEL_TABLE,
  sizePresets: OPENAI_PRESETS,
  supportsCustomPixels: true,
}

const OPENAI_DALLE3_SIZE_SPEC: ImageSizeSpec = {
  strategy: 'discrete_presets',
  resolutionTiers: [],
  defaultTier: '',
  aspectRatios: ['1:1', '16:9', '9:16'],
  defaultAspectRatio: '1:1',
  pixelTable: OPENAI_DALLE3_PIXEL_TABLE,
  sizePresets: OPENAI_DALLE3_PRESETS,
  supportsCustomPixels: false,
}

const FLUX_3_SIZE_SPEC: ImageSizeSpec = {
  strategy: 'tier_and_ratio',
  resolutionTiers: ['1k', '2k', '4k'],
  defaultTier: '1k',
  aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'],
  defaultAspectRatio: '1:1',
  sizePresets: [],
  supportsCustomPixels: false,
}

const XAI_IMAGINE_1_SIZE_SPEC: ImageSizeSpec = {
  strategy: 'tier_and_ratio',
  resolutionTiers: ['1k', '2k'],
  defaultTier: '1k',
  aspectRatios: XAI_IMAGINE_1_ASPECT_RATIOS,
  defaultAspectRatio: 'auto',
  sizePresets: [],
  supportsCustomPixels: false,
}

const XAI_IMAGINE_2_SIZE_SPEC: ImageSizeSpec = {
  strategy: 'tier_and_ratio',
  resolutionTiers: ['1k', '2k'],
  defaultTier: '1k',
  aspectRatios: XAI_IMAGINE_2_ASPECT_RATIOS,
  defaultAspectRatio: 'auto',
  sizePresets: [],
  supportsCustomPixels: false,
}

const XAI_GROK_2_IMAGE_SIZE_SPEC: ImageSizeSpec = {
  strategy: 'tier_and_ratio',
  resolutionTiers: [],
  defaultTier: '',
  aspectRatios: [],
  defaultAspectRatio: 'auto',
  sizePresets: [],
  supportsCustomPixels: false,
}

export function createFormulaSizeSpec(options?: {
  resolutionTiers?: readonly string[]
  defaultTier?: string
  aspectRatios?: readonly ImageAspectRatio[]
  defaultAspectRatio?: ImageAspectRatio
  formulaTargets?: readonly ImageTierFormulaTarget[]
  pixelRange?: ImagePixelRange
  sizePresets?: readonly ImageSizePreset[]
  supportsCustomPixels?: boolean
}): ImageSizeSpec {
  const targets = options?.formulaTargets ?? DEFAULT_FORMULA_TARGETS
  const tiers = options?.resolutionTiers ?? targets.map((item) => item.tier)
  return {
    strategy: 'computed_formula',
    resolutionTiers: tiers,
    defaultTier: options?.defaultTier ?? tiers[0] ?? '1K',
    aspectRatios: options?.aspectRatios ?? SEEDREAM_ASPECT_RATIOS,
    defaultAspectRatio: options?.defaultAspectRatio ?? '1:1',
    formulaTargets: targets,
    pixelRange: options?.pixelRange,
    sizePresets: options?.sizePresets ?? OPENAI_PRESETS,
    supportsCustomPixels: options?.supportsCustomPixels ?? true,
  }
}

function parseAspectRatioValue(aspectRatio: ImageAspectRatio): number {
  const [wStr, hStr] = aspectRatio.split(':')
  const width = Number(wStr)
  const height = Number(hStr)
  if (!Number.isFinite(width) || !Number.isFinite(height) || height <= 0) {
    return 1
  }
  return width / height
}

function snapToMultiple(value: number, multiple: number): number {
  const step = Math.max(1, Math.round(multiple))
  return Math.max(step, Math.round(value / step) * step)
}

export function computePixelsFromFormula(
  tier: string,
  aspectRatio: ImageAspectRatio,
  targets: readonly ImageTierFormulaTarget[] = DEFAULT_FORMULA_TARGETS,
  pixelRange?: ImagePixelRange
): string {
  const matched =
    targets.find((item) => item.tier === tier) ??
    targets[0] ??
    DEFAULT_FORMULA_TARGETS[0]
  const ratio = parseAspectRatioValue(aspectRatio)
  let targetArea = matched.targetPixels
  if (pixelRange) {
    targetArea = Math.min(
      pixelRange.maxPixels,
      Math.max(pixelRange.minPixels, targetArea)
    )
  }
  const step = matched.alignMultiple
  let width = snapToMultiple(Math.sqrt(targetArea * ratio), step)
  let height = snapToMultiple(width / ratio, step)

  if (pixelRange) {
    let area = width * height
    if (area > pixelRange.maxPixels) {
      const scale = Math.sqrt(pixelRange.maxPixels / area)
      width = Math.max(step, Math.floor((width * scale) / step) * step)
      height = Math.max(step, Math.floor((height * scale) / step) * step)
      area = width * height
    }
    if (area < pixelRange.minPixels) {
      const scale = Math.sqrt(pixelRange.minPixels / area)
      width = Math.max(step, Math.ceil((width * scale) / step) * step)
      height = Math.max(step, Math.ceil((height * scale) / step) * step)
    }
  }

  return `${width}x${height}`
}

export function resolveSizeFromSpec(
  spec: ImageSizeSpec,
  tier: string,
  aspectRatio: ImageAspectRatio
): string {
  if (spec.tierAsSize) {
    if (!spec.resolutionTiers.includes(tier)) return ''
    // A tier without a ratio is the adapter's original-framing request, not a crop preset.
    if (aspectRatio === 'auto') return tier
    if (!spec.aspectRatios.includes(aspectRatio)) return ''
    return spec.pixelTable?.[tier]?.[aspectRatio] ?? ''
  }
  if (spec.strategy === 'tier_and_ratio') {
    const safeTier = spec.resolutionTiers.includes(tier)
      ? tier
      : spec.defaultTier
    const safeRatio = spec.aspectRatios.includes(aspectRatio)
      ? aspectRatio
      : spec.defaultAspectRatio
    if (!safeTier && spec.aspectRatios.length === 0) {
      return ''
    }
    if (!safeRatio || safeRatio === 'auto') {
      return safeTier
    }
    return safeTier ? `${safeTier} · ${safeRatio}` : safeRatio
  }

  const safeTier = spec.resolutionTiers.includes(tier) ? tier : spec.defaultTier
  const safeRatio = spec.aspectRatios.includes(aspectRatio)
    ? aspectRatio
    : spec.defaultAspectRatio

  if (safeTier === 'auto' || safeRatio === 'auto') {
    return 'auto'
  }

  if (spec.strategy === 'lookup_table' && spec.pixelTable) {
    // 缺失组合不能借用另一档或另一画幅的像素，否则预览和计费都会偏离选择。
    return spec.pixelTable[safeTier]?.[safeRatio] ?? ''
  }

  if (spec.strategy === 'discrete_presets') {
    const matchedPreset = spec.sizePresets.find(
      (preset) => preset.ratioLabel === safeRatio
    )
    if (matchedPreset) return matchedPreset.value
    if (spec.sizePresets[0]) return spec.sizePresets[0].value
  }

  if (spec.formulaTargets?.length || spec.strategy === 'computed_formula') {
    return computePixelsFromFormula(
      safeTier,
      safeRatio,
      spec.formulaTargets ?? DEFAULT_FORMULA_TARGETS,
      spec.pixelRange
    )
  }

  return spec.sizePresets[0]?.value ?? '1024x1024'
}

export function resolveTierRatioFromPixelSize(
  rawSize: string,
  spec: ImageSizeSpec
): { sizeTier: string; aspectRatio: ImageAspectRatio } | null {
  const normalized = rawSize.trim().toLowerCase().replaceAll('×', 'x')
  if (!normalized) return null
  // 离散尺寸不一定具有档位，按当前变体过滤后的实际像素预设反查。
  if (spec.strategy === 'discrete_presets') {
    const preset = spec.sizePresets.find(
      (item) => item.value.toLowerCase() === normalized
    )
    if (!preset) return null
    return {
      sizeTier:
        spec.resolutionTiers.find(
          (value) => value.toLowerCase() === normalized
        ) ?? spec.defaultTier,
      aspectRatio:
        spec.aspectRatios.find((ratio) => ratio === preset.ratioLabel) ??
        spec.defaultAspectRatio,
    }
  }
  if (normalized === 'auto' && spec.resolutionTiers.includes('auto')) {
    return { sizeTier: 'auto', aspectRatio: spec.defaultAspectRatio }
  }
  if (spec.pixelTable) {
    for (const tier of spec.resolutionTiers) {
      if (tier === 'auto') continue
      const tierMap = spec.pixelTable[tier]
      if (!tierMap) continue
      for (const ratio of spec.aspectRatios) {
        if (tierMap[ratio]?.toLowerCase() === normalized) {
          return { sizeTier: tier, aspectRatio: ratio }
        }
      }
    }
  }
  for (const tier of spec.resolutionTiers) {
    if (tier === 'auto') continue
    for (const ratio of spec.aspectRatios) {
      if (resolveSizeFromSpec(spec, tier, ratio).toLowerCase() === normalized) {
        return { sizeTier: tier, aspectRatio: ratio }
      }
    }
  }
  return null
}

/** 表格中的尺寸可能为对齐边长而取整；只有自定义像素才直接按宽高比判断。 */
export function matchesImagePixelRatio(
  rawSize: string,
  ratio: string,
  spec: ImageSizeSpec
): boolean {
  if (rawSize === 'auto') return false
  const preset = resolveTierRatioFromPixelSize(rawSize, spec)
  if (preset) return preset.aspectRatio === ratio
  const [width, height] = rawSize.split(/[xX×]/).map(Number)
  const [x, y] = ratio.split(':').map(Number)
  return width * y === height * x
}

export function formatPixelDisplay(rawSize: string): string {
  const match = /^(\d+)\s*[xX×]\s*(\d+)$/.exec(rawSize.trim())
  if (!match) return rawSize.trim()
  return `${match[1]} × ${match[2]}`
}

const GPT_IMAGE_STANDARD_QUALITIES: readonly ImageQuality[] = [
  'auto',
  'low',
  'medium',
  'high',
]

const GPT_IMAGE_EXTENDED_QUALITIES: readonly ImageQuality[] = [
  'auto',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
]

const DEFAULT_EXTENDED_CAPABILITIES = {
  isGeminiImage: false,
  isXaiImage: false,
  supportsWebSearch: false,
  supportsImageSearch: false,
  supportsGeminiResponseModalities: false,
  defaultGeminiResponseModalities: 'image-only' as const,
  geminiImageTaskOptions: [] as readonly GeminiImageTask[],
  defaultGeminiImageTask: 'generate' as const,
  upscaleResolutionTiers: [] as readonly string[],
  thinkingLevelOptions: [] as readonly GeminiThinkingLevel[],
  defaultThinkingLevel: 'minimal' as const,
  supportsIncludeThoughts: false,
}

const MIDJOURNEY_V9: ImageModelProfile = {
  ...DEFAULT_EXTENDED_CAPABILITIES,
  family: 'midjourney-v9',
  protocol: 'midjourney',
  isSeedream: false,
  isGptImage: false,
  maxPromptLength: 4000,
  maxReferences: 5,
  referenceRoutingMode: 'always-generations',
  supportsLayerDecomposition: false,
  maxLayers: 0,
  supportsLayerDecompositionOptions: false,
  sizeSpec: {
    strategy: 'tier_and_ratio',
    resolutionTiers: [],
    defaultTier: '',
    aspectRatios: [
      'auto',
      '1:1',
      '3:2',
      '2:3',
      '4:3',
      '3:4',
      '5:4',
      '4:5',
      '16:9',
      '9:16',
      '21:9',
    ],
    defaultAspectRatio: '1:1',
    sizePresets: [],
    supportsCustomPixels: false,
  },
  resolutionTiers: [],
  layerResolutionTiers: [],
  defaultSizeMode: 'tier',
  defaultSizeTier: '',
  defaultAspectRatio: '1:1',
  defaultPixelSize: '',
  defaultLayerSizeTier: '',
  sizePresets: [],
  qualityOptions: [],
  defaultQuality: 'auto',
  maxImageCount: 1,
  imageCountPresets: [],
  outputFormats: [],
  defaultOutputFormat: 'png',
  supportsOutputCompression: false,
  backgroundOptions: [],
  defaultBackground: 'auto',
  moderationOptions: [],
  defaultModeration: 'auto',
  complexityOptions: [],
  defaultComplexity: 'high',
  inputFidelityOptions: [],
  defaultInputFidelity: 'low',
  styleOptions: [],
  defaultStyle: 'vivid',
  optimizePromptModes: [],
  supportsResponseFormat: true,
  supportsSequentialGeneration: false,
  supportsStream: false,
  maxPartialImages: 0,
  supportsGifOptions: false,
  supportsSvgOutput: false,
  supportsWatermark: false,
  supportsSafetyIdentifier: false,
}

const MIDJOURNEY_V8_DISCOUNT: ImageModelProfile = {
  ...MIDJOURNEY_V9,
  family: 'midjourney-v8.2',
  midjourneySyncGrid: true,
  maxPromptLength: 1024,
  maxReferences: 1,
  supportsAsync: false,
  supportsResponseFormat: false,
  sizeSpec: {
    ...MIDJOURNEY_V9.sizeSpec,
    aspectRatios: ['1:1', '16:9', '9:16'],
  },
}

const PROFILES: Record<ImageModelFamily, ImageModelProfile> = {
  'seedream-5.5': {
    ...DEFAULT_EXTENDED_CAPABILITIES,
    family: 'seedream-5.5',
    protocol: 'seedream',
    isSeedream: true,
    isGptImage: false,
    maxPromptLength: 2000,
    maxReferences: 10,
    referenceRoutingMode: 'auto',
    supportsLayerDecomposition: true,
    maxLayers: 100,
    supportsLayerDecompositionOptions: true,
    supportsLayerTextRecognition: true,
    sizeSpec: SEEDREAM_55_SIZE_SPEC,
    resolutionTiers: SEEDREAM_55_SIZE_SPEC.resolutionTiers,
    layerResolutionTiers: ['auto', '1K', '1.5K', '2K'],
    defaultSizeMode: 'tier',
    defaultSizeTier: SEEDREAM_55_SIZE_SPEC.defaultTier,
    defaultAspectRatio: SEEDREAM_55_SIZE_SPEC.defaultAspectRatio,
    defaultPixelSize: '2048x2048',
    defaultLayerSizeTier: 'auto',
    sizePresets: SEEDREAM_55_SIZE_SPEC.sizePresets,
    pixelRange: SEEDREAM_55_PIXEL_RANGE,
    qualityOptions: [],
    defaultQuality: 'auto',
    maxImageCount: 1,
    imageCountPresets: [],
    outputFormats: ['png', 'jpeg'],
    defaultOutputFormat: 'png',
    supportsOutputCompression: false,
    backgroundOptions: ['auto', 'transparent', 'opaque'],
    defaultBackground: 'auto',
    moderationOptions: [],
    defaultModeration: 'auto',
    complexityOptions: [],
    defaultComplexity: 'high',
    inputFidelityOptions: [],
    defaultInputFidelity: 'low',
    styleOptions: [],
    defaultStyle: 'vivid',
    optimizePromptModes: ['standard'],
    supportsResponseFormat: true,
    supportsSequentialGeneration: false,
    supportsStream: false,
    maxPartialImages: 0,
    supportsGifOptions: false,
    supportsSvgOutput: false,
    supportsWatermark: true,
    supportsSafetyIdentifier: false,
  },
  'seedream-5.0-pro': {
    ...DEFAULT_EXTENDED_CAPABILITIES,
    family: 'seedream-5.0-pro',
    protocol: 'seedream',
    isSeedream: true,
    isGptImage: false,
    maxPromptLength: 2000,
    maxReferences: 10,
    referenceRoutingMode: 'auto',
    supportsLayerDecomposition: true,
    maxLayers: 16,
    supportsLayerDecompositionOptions: false,
    sizeSpec: SEEDREAM_50_SIZE_SPEC,
    resolutionTiers: SEEDREAM_50_SIZE_SPEC.resolutionTiers,
    layerResolutionTiers: ['auto', '1K', '1.5K', '2K'],
    defaultSizeMode: 'tier',
    defaultSizeTier: SEEDREAM_50_SIZE_SPEC.defaultTier,
    defaultAspectRatio: SEEDREAM_50_SIZE_SPEC.defaultAspectRatio,
    defaultPixelSize: '2048x2048',
    defaultLayerSizeTier: 'auto',
    sizePresets: SEEDREAM_50_SIZE_SPEC.sizePresets,
    pixelRange: SEEDREAM_50_PIXEL_RANGE,
    qualityOptions: [],
    defaultQuality: 'auto',
    maxImageCount: 1,
    imageCountPresets: [],
    outputFormats: ['png', 'jpeg'],
    defaultOutputFormat: 'png',
    supportsOutputCompression: false,
    backgroundOptions: ['opaque', 'transparent'],
    defaultBackground: 'opaque',
    moderationOptions: [],
    defaultModeration: 'auto',
    complexityOptions: [],
    defaultComplexity: 'high',
    inputFidelityOptions: [],
    defaultInputFidelity: 'low',
    styleOptions: [],
    defaultStyle: 'vivid',
    optimizePromptModes: ['standard', 'fast'],
    supportsResponseFormat: true,
    supportsSequentialGeneration: false,
    supportsStream: false,
    maxPartialImages: 0,
    supportsGifOptions: false,
    supportsSvgOutput: false,
    supportsWatermark: true,
    supportsSafetyIdentifier: false,
  },
  'seedream-5.0-flash': {
    ...DEFAULT_EXTENDED_CAPABILITIES,
    family: 'seedream-5.0-flash',
    protocol: 'seedream',
    isSeedream: true,
    isGptImage: false,
    maxPromptLength: 2000,
    maxReferences: 10,
    referenceRoutingMode: 'auto',
    supportsLayerDecomposition: true,
    maxLayers: 16,
    supportsLayerDecompositionOptions: false,
    sizeSpec: SEEDREAM_50_SIZE_SPEC,
    resolutionTiers: SEEDREAM_50_SIZE_SPEC.resolutionTiers,
    layerResolutionTiers: ['auto', '1K', '1.5K', '2K'],
    defaultSizeMode: 'tier',
    defaultSizeTier: SEEDREAM_50_SIZE_SPEC.defaultTier,
    defaultAspectRatio: SEEDREAM_50_SIZE_SPEC.defaultAspectRatio,
    defaultPixelSize: '2048x2048',
    defaultLayerSizeTier: 'auto',
    sizePresets: SEEDREAM_50_SIZE_SPEC.sizePresets,
    pixelRange: SEEDREAM_50_PIXEL_RANGE,
    qualityOptions: [],
    defaultQuality: 'auto',
    maxImageCount: 1,
    imageCountPresets: [],
    outputFormats: ['png', 'jpeg'],
    defaultOutputFormat: 'png',
    supportsOutputCompression: false,
    backgroundOptions: ['opaque', 'transparent'],
    defaultBackground: 'opaque',
    moderationOptions: [],
    defaultModeration: 'auto',
    complexityOptions: [],
    defaultComplexity: 'high',
    inputFidelityOptions: [],
    defaultInputFidelity: 'low',
    styleOptions: [],
    defaultStyle: 'vivid',
    optimizePromptModes: ['standard'],
    supportsResponseFormat: true,
    supportsSequentialGeneration: false,
    supportsStream: false,
    maxPartialImages: 0,
    supportsGifOptions: false,
    supportsSvgOutput: false,
    supportsWatermark: true,
    supportsSafetyIdentifier: false,
  },
  'seedream-5.0-lite': {
    ...DEFAULT_EXTENDED_CAPABILITIES,
    family: 'seedream-5.0-lite',
    protocol: 'seedream',
    isSeedream: true,
    isGptImage: false,
    maxPromptLength: 2000,
    maxReferences: 14,
    referenceRoutingMode: 'auto',
    supportsLayerDecomposition: false,
    maxLayers: 0,
    supportsLayerDecompositionOptions: false,
    sizeSpec: SEEDREAM_50_LITE_SIZE_SPEC,
    resolutionTiers: SEEDREAM_50_LITE_SIZE_SPEC.resolutionTiers,
    layerResolutionTiers: [],
    defaultSizeMode: 'tier',
    defaultSizeTier: '2K',
    defaultAspectRatio: '1:1',
    defaultPixelSize: '2048x2048',
    defaultLayerSizeTier: '',
    sizePresets: [],
    pixelRange: SEEDREAM_50_LITE_SIZE_SPEC.pixelRange,
    qualityOptions: [],
    defaultQuality: 'auto',
    maxImageCount: 1,
    imageCountPresets: [],
    outputFormats: ['png', 'jpeg'],
    defaultOutputFormat: 'png',
    supportsOutputCompression: false,
    backgroundOptions: [],
    defaultBackground: 'auto',
    moderationOptions: [],
    defaultModeration: 'auto',
    complexityOptions: [],
    defaultComplexity: 'high',
    inputFidelityOptions: [],
    defaultInputFidelity: 'low',
    styleOptions: [],
    defaultStyle: 'vivid',
    optimizePromptModes: ['standard'],
    supportsResponseFormat: true,
    supportsSequentialGeneration: true,
    supportsStream: false,
    maxPartialImages: 0,
    supportsGifOptions: false,
    supportsSvgOutput: false,
    supportsWatermark: true,
    supportsSafetyIdentifier: false,
  },
  'seedream-4': {
    ...DEFAULT_EXTENDED_CAPABILITIES,
    family: 'seedream-4',
    protocol: 'seedream',
    isSeedream: true,
    isGptImage: false,
    maxPromptLength: 2000,
    maxReferences: 14,
    referenceRoutingMode: 'auto',
    supportsLayerDecomposition: false,
    maxLayers: 0,
    supportsLayerDecompositionOptions: false,
    sizeSpec: SEEDREAM_40_SIZE_SPEC,
    resolutionTiers: SEEDREAM_40_SIZE_SPEC.resolutionTiers,
    layerResolutionTiers: [],
    defaultSizeMode: 'tier',
    defaultSizeTier: SEEDREAM_40_SIZE_SPEC.defaultTier,
    defaultAspectRatio: SEEDREAM_40_SIZE_SPEC.defaultAspectRatio,
    defaultPixelSize: '2048x2048',
    defaultLayerSizeTier: 'auto',
    sizePresets: SEEDREAM_40_SIZE_SPEC.sizePresets,
    pixelRange: SEEDREAM_40_PIXEL_RANGE,
    qualityOptions: [],
    defaultQuality: 'auto',
    maxImageCount: 1,
    imageCountPresets: [],
    outputFormats: [],
    defaultOutputFormat: 'png',
    supportsOutputCompression: false,
    backgroundOptions: [],
    defaultBackground: 'auto',
    moderationOptions: [],
    defaultModeration: 'auto',
    complexityOptions: [],
    defaultComplexity: 'high',
    inputFidelityOptions: [],
    defaultInputFidelity: 'low',
    styleOptions: [],
    defaultStyle: 'vivid',
    optimizePromptModes: ['standard', 'fast'],
    supportsResponseFormat: true,
    supportsSequentialGeneration: true,
    supportsStream: true,
    maxPartialImages: 0,
    supportsGifOptions: false,
    supportsSvgOutput: false,
    supportsWatermark: true,
    supportsSafetyIdentifier: false,
  },
  'nano-banana-pro': {
    ...DEFAULT_EXTENDED_CAPABILITIES,
    family: 'nano-banana-pro',
    protocol: 'gemini-image',
    isSeedream: false,
    isGptImage: false,
    isGeminiImage: true,
    maxPromptLength: 32000,
    maxReferences: 14,
    referenceRoutingMode: 'auto',
    supportsLayerDecomposition: false,
    maxLayers: 0,
    supportsLayerDecompositionOptions: false,
    sizeSpec: NANO_BANANA_PRO_SIZE_SPEC,
    resolutionTiers: NANO_BANANA_PRO_SIZE_SPEC.resolutionTiers,
    layerResolutionTiers: [],
    defaultSizeMode: 'tier',
    defaultSizeTier: NANO_BANANA_PRO_SIZE_SPEC.defaultTier,
    defaultAspectRatio: NANO_BANANA_PRO_SIZE_SPEC.defaultAspectRatio,
    defaultPixelSize: '1024x1024',
    defaultLayerSizeTier: '',
    sizePresets: NANO_BANANA_PRO_SIZE_SPEC.sizePresets,
    qualityOptions: [],
    defaultQuality: 'auto',
    maxImageCount: 1,
    imageCountPresets: [],
    outputFormats: [],
    defaultOutputFormat: 'png',
    supportsOutputCompression: false,
    backgroundOptions: [],
    defaultBackground: 'auto',
    moderationOptions: [],
    defaultModeration: 'auto',
    complexityOptions: [],
    defaultComplexity: 'high',
    inputFidelityOptions: [],
    defaultInputFidelity: 'low',
    styleOptions: [],
    defaultStyle: 'vivid',
    optimizePromptModes: [],
    supportsResponseFormat: false,
    supportsSequentialGeneration: false,
    supportsStream: false,
    maxPartialImages: 0,
    supportsGifOptions: false,
    supportsSvgOutput: false,
    supportsWatermark: false,
    supportsSafetyIdentifier: false,
    supportsWebSearch: true,
    supportsImageSearch: false,
    supportsGeminiResponseModalities: false,
    defaultGeminiResponseModalities: 'image-only',
    thinkingLevelOptions: [],
    defaultThinkingLevel: 'minimal',
    supportsIncludeThoughts: false,
  },
  'nano-banana-2': {
    ...DEFAULT_EXTENDED_CAPABILITIES,
    family: 'nano-banana-2',
    protocol: 'gemini-image',
    isSeedream: false,
    isGptImage: false,
    isGeminiImage: true,
    maxPromptLength: 32000,
    maxReferences: 14,
    referenceRoutingMode: 'auto',
    supportsLayerDecomposition: false,
    maxLayers: 0,
    supportsLayerDecompositionOptions: false,
    sizeSpec: NANO_BANANA_2_SIZE_SPEC,
    resolutionTiers: NANO_BANANA_2_SIZE_SPEC.resolutionTiers,
    layerResolutionTiers: [],
    defaultSizeMode: 'tier',
    defaultSizeTier: NANO_BANANA_2_SIZE_SPEC.defaultTier,
    defaultAspectRatio: NANO_BANANA_2_SIZE_SPEC.defaultAspectRatio,
    defaultPixelSize: '1024x1024',
    defaultLayerSizeTier: '',
    sizePresets: NANO_BANANA_2_SIZE_SPEC.sizePresets,
    qualityOptions: [],
    defaultQuality: 'auto',
    maxImageCount: 1,
    imageCountPresets: [],
    outputFormats: [],
    defaultOutputFormat: 'png',
    supportsOutputCompression: false,
    backgroundOptions: [],
    defaultBackground: 'auto',
    moderationOptions: [],
    defaultModeration: 'auto',
    complexityOptions: [],
    defaultComplexity: 'high',
    inputFidelityOptions: [],
    defaultInputFidelity: 'low',
    styleOptions: [],
    defaultStyle: 'vivid',
    optimizePromptModes: [],
    supportsResponseFormat: false,
    supportsSequentialGeneration: false,
    supportsStream: false,
    maxPartialImages: 0,
    supportsGifOptions: false,
    supportsSvgOutput: false,
    supportsWatermark: false,
    supportsSafetyIdentifier: false,
    supportsWebSearch: true,
    supportsImageSearch: true,
    supportsGeminiResponseModalities: false,
    defaultGeminiResponseModalities: 'image-only',
    thinkingLevelOptions: ['minimal', 'high'],
    defaultThinkingLevel: 'minimal',
    supportsIncludeThoughts: false,
  },
  'nano-banana-2.1': {
    ...DEFAULT_EXTENDED_CAPABILITIES,
    family: 'nano-banana-2.1',
    protocol: 'gemini-image',
    isSeedream: false,
    isGptImage: false,
    isGeminiImage: true,
    maxPromptLength: 32000,
    maxReferences: 14,
    referenceRoutingMode: 'auto',
    supportsLayerDecomposition: false,
    maxLayers: 0,
    supportsLayerDecompositionOptions: false,
    sizeSpec: NANO_BANANA_21_SIZE_SPEC,
    resolutionTiers: NANO_BANANA_21_SIZE_SPEC.resolutionTiers,
    layerResolutionTiers: [],
    defaultSizeMode: 'tier',
    defaultSizeTier: NANO_BANANA_21_SIZE_SPEC.defaultTier,
    defaultAspectRatio: NANO_BANANA_21_SIZE_SPEC.defaultAspectRatio,
    defaultPixelSize: '1024x1024',
    defaultLayerSizeTier: '',
    sizePresets: NANO_BANANA_21_SIZE_SPEC.sizePresets,
    qualityOptions: [],
    defaultQuality: 'auto',
    maxImageCount: 1,
    imageCountPresets: [],
    outputFormats: [],
    defaultOutputFormat: 'png',
    supportsOutputCompression: false,
    backgroundOptions: [],
    defaultBackground: 'auto',
    moderationOptions: [],
    defaultModeration: 'auto',
    complexityOptions: [],
    defaultComplexity: 'high',
    inputFidelityOptions: [],
    defaultInputFidelity: 'low',
    styleOptions: [],
    defaultStyle: 'vivid',
    optimizePromptModes: [],
    supportsResponseFormat: false,
    supportsSequentialGeneration: false,
    supportsStream: false,
    maxPartialImages: 0,
    supportsGifOptions: false,
    supportsSvgOutput: false,
    supportsWatermark: false,
    supportsSafetyIdentifier: false,
    supportsWebSearch: true,
    supportsImageSearch: true,
    supportsGeminiResponseModalities: false,
    defaultGeminiResponseModalities: 'image-only',
    thinkingLevelOptions: ['minimal', 'medium', 'high'],
    defaultThinkingLevel: 'medium',
    supportsIncludeThoughts: false,
  },
  'nano-banana-3': {
    ...DEFAULT_EXTENDED_CAPABILITIES,
    family: 'nano-banana-3',
    protocol: 'gemini-image',
    isSeedream: false,
    isGptImage: false,
    isGeminiImage: true,
    maxPromptLength: 32000,
    maxReferences: 14,
    referenceRoutingMode: 'auto',
    supportsLayerDecomposition: false,
    maxLayers: 0,
    supportsLayerDecompositionOptions: false,
    sizeSpec: NANO_BANANA_3_SIZE_SPEC,
    resolutionTiers: NANO_BANANA_3_SIZE_SPEC.resolutionTiers,
    layerResolutionTiers: [],
    defaultSizeMode: 'tier',
    defaultSizeTier: NANO_BANANA_3_SIZE_SPEC.defaultTier,
    defaultAspectRatio: NANO_BANANA_3_SIZE_SPEC.defaultAspectRatio,
    defaultPixelSize: '1024x1024',
    defaultLayerSizeTier: '',
    sizePresets: NANO_BANANA_3_SIZE_SPEC.sizePresets,
    qualityOptions: [],
    defaultQuality: 'auto',
    maxImageCount: 1,
    imageCountPresets: [],
    outputFormats: ['png', 'jpeg'],
    defaultOutputFormat: 'png',
    supportsOutputCompression: false,
    backgroundOptions: ['auto', 'transparent', 'opaque'],
    defaultBackground: 'auto',
    moderationOptions: [],
    defaultModeration: 'auto',
    complexityOptions: [],
    defaultComplexity: 'high',
    inputFidelityOptions: [],
    defaultInputFidelity: 'low',
    styleOptions: [],
    defaultStyle: 'vivid',
    optimizePromptModes: [],
    supportsResponseFormat: false,
    supportsSequentialGeneration: false,
    supportsStream: false,
    maxPartialImages: 0,
    supportsGifOptions: false,
    supportsSvgOutput: false,
    supportsWatermark: false,
    supportsSafetyIdentifier: false,
    supportsWebSearch: true,
    supportsImageSearch: true,
    supportsGeminiResponseModalities: false,
    defaultGeminiResponseModalities: 'image-only',
    geminiImageTaskOptions: ['generate', 'upscale', 'svg_layering'],
    defaultGeminiImageTask: 'generate',
    upscaleResolutionTiers: ['2K', '4K', '8K'],
    thinkingLevelOptions: ['minimal', 'medium', 'high'],
    defaultThinkingLevel: 'medium',
    supportsIncludeThoughts: false,
  },
  'gpt-image-2.6': {
    ...DEFAULT_EXTENDED_CAPABILITIES,
    family: 'gpt-image-2.6',
    protocol: 'gpt-image',
    isSeedream: false,
    isGptImage: true,
    maxPromptLength: 32000,
    maxReferences: 16,
    referenceRoutingMode: 'always-edits',
    supportsLayerDecomposition: false,
    maxLayers: 0,
    supportsLayerDecompositionOptions: false,
    sizeSpec: GPT_IMAGE_2_SIZE_SPEC,
    resolutionTiers: GPT_IMAGE_2_SIZE_SPEC.resolutionTiers,
    layerResolutionTiers: [],
    defaultSizeMode: 'tier',
    defaultSizeTier: GPT_IMAGE_2_SIZE_SPEC.defaultTier,
    defaultAspectRatio: GPT_IMAGE_2_SIZE_SPEC.defaultAspectRatio,
    defaultPixelSize: '1024x1024',
    defaultLayerSizeTier: '',
    sizePresets: GPT_IMAGE_2_SIZE_SPEC.sizePresets,
    pixelRange: GPT_IMAGE_2_PIXEL_RANGE,
    qualityOptions: GPT_IMAGE_EXTENDED_QUALITIES,
    defaultQuality: 'auto',
    maxImageCount: 10,
    imageCountPresets: [1, 2, 4],
    outputFormats: ['png', 'jpeg', 'webp', 'gif', 'svg'],
    defaultOutputFormat: 'png',
    supportsOutputCompression: true,
    backgroundOptions: ['auto', 'transparent', 'opaque'],
    defaultBackground: 'auto',
    moderationOptions: ['auto', 'low'],
    defaultModeration: 'low',
    complexityOptions: ['low', 'medium', 'high'],
    defaultComplexity: 'high',
    inputFidelityOptions: [],
    defaultInputFidelity: 'low',
    styleOptions: [],
    defaultStyle: 'vivid',
    optimizePromptModes: [],
    supportsResponseFormat: false,
    supportsSequentialGeneration: false,
    supportsStream: true,
    maxPartialImages: 3,
    supportsGifOptions: true,
    supportsSvgOutput: true,
    supportsWatermark: false,
    supportsSafetyIdentifier: false,
  },
  'gpt-image-2.5': {
    ...DEFAULT_EXTENDED_CAPABILITIES,
    family: 'gpt-image-2.5',
    protocol: 'gpt-image',
    isSeedream: false,
    isGptImage: true,
    maxPromptLength: 32000,
    maxReferences: 16,
    referenceRoutingMode: 'always-edits',
    supportsLayerDecomposition: false,
    maxLayers: 0,
    supportsLayerDecompositionOptions: false,
    sizeSpec: GPT_IMAGE_25_SIZE_SPEC,
    resolutionTiers: GPT_IMAGE_25_SIZE_SPEC.resolutionTiers,
    layerResolutionTiers: [],
    defaultSizeMode: 'tier',
    defaultSizeTier: GPT_IMAGE_25_SIZE_SPEC.defaultTier,
    defaultAspectRatio: GPT_IMAGE_25_SIZE_SPEC.defaultAspectRatio,
    defaultPixelSize: '1024x1024',
    defaultLayerSizeTier: '',
    sizePresets: GPT_IMAGE_25_SIZE_SPEC.sizePresets,
    pixelRange: GPT_IMAGE_25_PIXEL_RANGE,
    qualityOptions: GPT_IMAGE_EXTENDED_QUALITIES,
    defaultQuality: 'auto',
    maxImageCount: 10,
    imageCountPresets: [1, 2, 4],
    outputFormats: ['png', 'jpeg', 'webp'],
    defaultOutputFormat: 'png',
    supportsOutputCompression: true,
    backgroundOptions: ['auto', 'transparent', 'opaque'],
    defaultBackground: 'auto',
    moderationOptions: ['auto', 'low'],
    defaultModeration: 'low',
    complexityOptions: [],
    defaultComplexity: 'high',
    inputFidelityOptions: [],
    defaultInputFidelity: 'low',
    styleOptions: [],
    defaultStyle: 'vivid',
    optimizePromptModes: [],
    supportsResponseFormat: false,
    supportsSequentialGeneration: false,
    supportsStream: true,
    maxPartialImages: 3,
    supportsGifOptions: false,
    supportsSvgOutput: false,
    supportsWatermark: false,
    supportsSafetyIdentifier: false,
  },
  'gpt-image-2': {
    ...DEFAULT_EXTENDED_CAPABILITIES,
    family: 'gpt-image-2',
    protocol: 'gpt-image',
    isSeedream: false,
    isGptImage: true,
    maxPromptLength: 32000,
    maxReferences: 16,
    referenceRoutingMode: 'always-edits',
    supportsLayerDecomposition: false,
    maxLayers: 0,
    supportsLayerDecompositionOptions: false,
    sizeSpec: GPT_IMAGE_2_SIZE_SPEC,
    resolutionTiers: GPT_IMAGE_2_SIZE_SPEC.resolutionTiers,
    layerResolutionTiers: [],
    defaultSizeMode: 'tier',
    defaultSizeTier: GPT_IMAGE_2_SIZE_SPEC.defaultTier,
    defaultAspectRatio: GPT_IMAGE_2_SIZE_SPEC.defaultAspectRatio,
    defaultPixelSize: '1024x1024',
    defaultLayerSizeTier: '',
    sizePresets: GPT_IMAGE_2_SIZE_SPEC.sizePresets,
    pixelRange: GPT_IMAGE_2_PIXEL_RANGE,
    qualityOptions: GPT_IMAGE_STANDARD_QUALITIES,
    defaultQuality: 'auto',
    maxImageCount: 10,
    imageCountPresets: [1, 2, 4],
    outputFormats: ['png', 'jpeg', 'webp'],
    defaultOutputFormat: 'png',
    supportsOutputCompression: true,
    backgroundOptions: ['auto', 'transparent', 'opaque'],
    defaultBackground: 'auto',
    moderationOptions: ['auto', 'low'],
    defaultModeration: 'low',
    complexityOptions: [],
    defaultComplexity: 'high',
    inputFidelityOptions: [],
    defaultInputFidelity: 'low',
    styleOptions: [],
    defaultStyle: 'vivid',
    optimizePromptModes: [],
    supportsResponseFormat: false,
    supportsSequentialGeneration: false,
    supportsStream: true,
    maxPartialImages: 3,
    supportsGifOptions: false,
    supportsSvgOutput: false,
    supportsWatermark: false,
    supportsSafetyIdentifier: false,
  },
  'gpt-image-1.5': {
    ...DEFAULT_EXTENDED_CAPABILITIES,
    family: 'gpt-image-1.5',
    protocol: 'gpt-image',
    isSeedream: false,
    isGptImage: true,
    maxPromptLength: 32000,
    maxReferences: 16,
    referenceRoutingMode: 'always-edits',
    supportsLayerDecomposition: false,
    maxLayers: 0,
    supportsLayerDecompositionOptions: false,
    sizeSpec: GPT_IMAGE_1_SIZE_SPEC,
    resolutionTiers: GPT_IMAGE_1_SIZE_SPEC.resolutionTiers,
    layerResolutionTiers: [],
    defaultSizeMode: 'pixels',
    defaultSizeTier: '',
    defaultAspectRatio: GPT_IMAGE_1_SIZE_SPEC.defaultAspectRatio,
    defaultPixelSize: 'auto',
    defaultLayerSizeTier: '',
    sizePresets: GPT_IMAGE_1_SIZE_SPEC.sizePresets,
    qualityOptions: GPT_IMAGE_STANDARD_QUALITIES,
    defaultQuality: 'auto',
    maxImageCount: 10,
    imageCountPresets: [1, 2, 4],
    outputFormats: ['png', 'jpeg', 'webp'],
    defaultOutputFormat: 'png',
    supportsOutputCompression: true,
    backgroundOptions: ['auto', 'transparent', 'opaque'],
    defaultBackground: 'auto',
    moderationOptions: ['auto', 'low'],
    defaultModeration: 'low',
    complexityOptions: [],
    defaultComplexity: 'high',
    inputFidelityOptions: ['low', 'high'],
    defaultInputFidelity: 'low',
    styleOptions: [],
    defaultStyle: 'vivid',
    optimizePromptModes: [],
    supportsResponseFormat: false,
    supportsSequentialGeneration: false,
    supportsStream: true,
    maxPartialImages: 3,
    supportsGifOptions: false,
    supportsSvgOutput: false,
    supportsWatermark: false,
    supportsSafetyIdentifier: false,
  },
  'gpt-image-1-mini': {
    ...DEFAULT_EXTENDED_CAPABILITIES,
    family: 'gpt-image-1-mini',
    protocol: 'gpt-image',
    isSeedream: false,
    isGptImage: true,
    maxPromptLength: 32000,
    maxReferences: 16,
    referenceRoutingMode: 'always-edits',
    supportsLayerDecomposition: false,
    maxLayers: 0,
    supportsLayerDecompositionOptions: false,
    sizeSpec: GPT_IMAGE_1_SIZE_SPEC,
    resolutionTiers: GPT_IMAGE_1_SIZE_SPEC.resolutionTiers,
    layerResolutionTiers: [],
    defaultSizeMode: 'pixels',
    defaultSizeTier: '',
    defaultAspectRatio: GPT_IMAGE_1_SIZE_SPEC.defaultAspectRatio,
    defaultPixelSize: 'auto',
    defaultLayerSizeTier: '',
    sizePresets: GPT_IMAGE_1_SIZE_SPEC.sizePresets,
    qualityOptions: GPT_IMAGE_STANDARD_QUALITIES,
    defaultQuality: 'auto',
    maxImageCount: 10,
    imageCountPresets: [1, 2, 4],
    outputFormats: ['png', 'jpeg', 'webp'],
    defaultOutputFormat: 'png',
    supportsOutputCompression: true,
    backgroundOptions: ['auto', 'transparent', 'opaque'],
    defaultBackground: 'auto',
    moderationOptions: ['auto', 'low'],
    defaultModeration: 'low',
    complexityOptions: [],
    defaultComplexity: 'high',
    inputFidelityOptions: [],
    defaultInputFidelity: 'low',
    styleOptions: [],
    defaultStyle: 'vivid',
    optimizePromptModes: [],
    supportsResponseFormat: false,
    supportsSequentialGeneration: false,
    supportsStream: true,
    maxPartialImages: 3,
    supportsGifOptions: false,
    supportsSvgOutput: false,
    supportsWatermark: false,
    supportsSafetyIdentifier: false,
  },
  'grok-imagine-image-2.0': {
    ...DEFAULT_EXTENDED_CAPABILITIES,
    family: 'grok-imagine-image-2.0',
    protocol: 'xai-image',
    isSeedream: false,
    isGptImage: false,
    isXaiImage: true,
    maxPromptLength: 4000,
    maxReferences: 5,
    referenceRoutingMode: 'always-edits',
    supportsLayerDecomposition: false,
    maxLayers: 0,
    supportsLayerDecompositionOptions: false,
    sizeSpec: XAI_IMAGINE_2_SIZE_SPEC,
    resolutionTiers: XAI_IMAGINE_2_SIZE_SPEC.resolutionTiers,
    layerResolutionTiers: [],
    defaultSizeMode: 'tier',
    defaultSizeTier: XAI_IMAGINE_2_SIZE_SPEC.defaultTier,
    defaultAspectRatio: XAI_IMAGINE_2_SIZE_SPEC.defaultAspectRatio,
    defaultPixelSize: '',
    defaultLayerSizeTier: '',
    sizePresets: XAI_IMAGINE_2_SIZE_SPEC.sizePresets,
    qualityOptions: XAI_IMAGINE_2_QUALITIES,
    defaultQuality: 'auto',
    maxImageCount: 10,
    imageCountPresets: [1, 2, 4, 10],
    outputFormats: [],
    defaultOutputFormat: 'jpeg',
    supportsOutputCompression: false,
    backgroundOptions: [],
    defaultBackground: 'auto',
    moderationOptions: [],
    defaultModeration: 'auto',
    complexityOptions: [],
    defaultComplexity: 'high',
    inputFidelityOptions: [],
    defaultInputFidelity: 'low',
    styleOptions: [],
    defaultStyle: 'vivid',
    optimizePromptModes: [],
    supportsResponseFormat: true,
    supportsSequentialGeneration: false,
    supportsStream: false,
    maxPartialImages: 0,
    supportsGifOptions: false,
    supportsSvgOutput: false,
    supportsWatermark: false,
    supportsSafetyIdentifier: false,
  },
  'grok-imagine-image': {
    ...DEFAULT_EXTENDED_CAPABILITIES,
    family: 'grok-imagine-image',
    protocol: 'xai-image',
    isSeedream: false,
    isGptImage: false,
    isXaiImage: true,
    maxPromptLength: 4000,
    maxReferences: 5,
    referenceRoutingMode: 'always-edits',
    supportsLayerDecomposition: false,
    maxLayers: 0,
    supportsLayerDecompositionOptions: false,
    sizeSpec: XAI_IMAGINE_1_SIZE_SPEC,
    resolutionTiers: XAI_IMAGINE_1_SIZE_SPEC.resolutionTiers,
    layerResolutionTiers: [],
    defaultSizeMode: 'tier',
    defaultSizeTier: XAI_IMAGINE_1_SIZE_SPEC.defaultTier,
    defaultAspectRatio: XAI_IMAGINE_1_SIZE_SPEC.defaultAspectRatio,
    defaultPixelSize: '',
    defaultLayerSizeTier: '',
    sizePresets: XAI_IMAGINE_1_SIZE_SPEC.sizePresets,
    qualityOptions: [],
    defaultQuality: 'auto',
    maxImageCount: 10,
    imageCountPresets: [1, 2, 4, 10],
    outputFormats: [],
    defaultOutputFormat: 'jpeg',
    supportsOutputCompression: false,
    backgroundOptions: [],
    defaultBackground: 'auto',
    moderationOptions: [],
    defaultModeration: 'auto',
    complexityOptions: [],
    defaultComplexity: 'high',
    inputFidelityOptions: [],
    defaultInputFidelity: 'low',
    styleOptions: [],
    defaultStyle: 'vivid',
    optimizePromptModes: [],
    supportsResponseFormat: true,
    supportsSequentialGeneration: false,
    supportsStream: false,
    maxPartialImages: 0,
    supportsGifOptions: false,
    supportsSvgOutput: false,
    supportsWatermark: false,
    supportsSafetyIdentifier: false,
  },
  'grok-2-image': {
    ...DEFAULT_EXTENDED_CAPABILITIES,
    family: 'grok-2-image',
    protocol: 'xai-image',
    isSeedream: false,
    isGptImage: false,
    isXaiImage: true,
    maxPromptLength: 4000,
    maxReferences: 0,
    referenceRoutingMode: 'always-edits',
    supportsLayerDecomposition: false,
    maxLayers: 0,
    supportsLayerDecompositionOptions: false,
    sizeSpec: XAI_GROK_2_IMAGE_SIZE_SPEC,
    resolutionTiers: XAI_GROK_2_IMAGE_SIZE_SPEC.resolutionTiers,
    layerResolutionTiers: [],
    defaultSizeMode: 'tier',
    defaultSizeTier: XAI_GROK_2_IMAGE_SIZE_SPEC.defaultTier,
    defaultAspectRatio: XAI_GROK_2_IMAGE_SIZE_SPEC.defaultAspectRatio,
    defaultPixelSize: '',
    defaultLayerSizeTier: '',
    sizePresets: XAI_GROK_2_IMAGE_SIZE_SPEC.sizePresets,
    qualityOptions: [],
    defaultQuality: 'auto',
    maxImageCount: 10,
    imageCountPresets: [1, 2, 4, 10],
    outputFormats: [],
    defaultOutputFormat: 'jpeg',
    supportsOutputCompression: false,
    backgroundOptions: [],
    defaultBackground: 'auto',
    moderationOptions: [],
    defaultModeration: 'auto',
    complexityOptions: [],
    defaultComplexity: 'high',
    inputFidelityOptions: [],
    defaultInputFidelity: 'low',
    styleOptions: [],
    defaultStyle: 'vivid',
    optimizePromptModes: [],
    supportsResponseFormat: true,
    supportsSequentialGeneration: false,
    supportsStream: false,
    maxPartialImages: 0,
    supportsGifOptions: false,
    supportsSvgOutput: false,
    supportsWatermark: false,
    supportsSafetyIdentifier: false,
  },
  'openai-dall-e-3': {
    ...DEFAULT_EXTENDED_CAPABILITIES,
    family: 'openai-dall-e-3',
    protocol: 'openai-legacy',
    isSeedream: false,
    isGptImage: false,
    maxPromptLength: 4000,
    maxReferences: 0,
    referenceRoutingMode: 'auto',
    supportsLayerDecomposition: false,
    maxLayers: 0,
    supportsLayerDecompositionOptions: false,
    sizeSpec: OPENAI_DALLE3_SIZE_SPEC,
    resolutionTiers: OPENAI_DALLE3_SIZE_SPEC.resolutionTiers,
    layerResolutionTiers: [],
    defaultSizeMode: 'pixels',
    defaultSizeTier: OPENAI_DALLE3_SIZE_SPEC.defaultTier,
    defaultAspectRatio: OPENAI_DALLE3_SIZE_SPEC.defaultAspectRatio,
    defaultPixelSize: '1024x1024',
    defaultLayerSizeTier: '',
    sizePresets: OPENAI_DALLE3_SIZE_SPEC.sizePresets,
    qualityOptions: ['standard', 'hd'],
    defaultQuality: 'standard',
    maxImageCount: 1,
    imageCountPresets: [],
    outputFormats: [],
    defaultOutputFormat: 'png',
    supportsOutputCompression: false,
    backgroundOptions: [],
    defaultBackground: 'auto',
    moderationOptions: [],
    defaultModeration: 'auto',
    complexityOptions: [],
    defaultComplexity: 'high',
    inputFidelityOptions: [],
    defaultInputFidelity: 'low',
    styleOptions: ['vivid', 'natural'],
    defaultStyle: 'vivid',
    optimizePromptModes: [],
    supportsResponseFormat: true,
    supportsSequentialGeneration: false,
    supportsStream: false,
    maxPartialImages: 0,
    supportsGifOptions: false,
    supportsSvgOutput: false,
    supportsWatermark: false,
    supportsSafetyIdentifier: false,
  },
  openai: {
    ...DEFAULT_EXTENDED_CAPABILITIES,
    family: 'openai',
    protocol: 'openai-legacy',
    isSeedream: false,
    isGptImage: false,
    maxPromptLength: 2000,
    maxReferences: 10,
    referenceRoutingMode: 'auto',
    supportsLayerDecomposition: false,
    maxLayers: 0,
    supportsLayerDecompositionOptions: false,
    sizeSpec: OPENAI_GENERIC_SIZE_SPEC,
    resolutionTiers: OPENAI_GENERIC_SIZE_SPEC.resolutionTiers,
    layerResolutionTiers: [],
    defaultSizeMode: 'tier',
    defaultSizeTier: OPENAI_GENERIC_SIZE_SPEC.defaultTier,
    defaultAspectRatio: OPENAI_GENERIC_SIZE_SPEC.defaultAspectRatio,
    defaultPixelSize: '1536x1024',
    defaultLayerSizeTier: '',
    sizePresets: OPENAI_GENERIC_SIZE_SPEC.sizePresets,
    qualityOptions: GPT_IMAGE_STANDARD_QUALITIES,
    defaultQuality: 'high',
    maxImageCount: 4,
    imageCountPresets: [1, 2, 4],
    outputFormats: ['png', 'jpeg', 'webp'],
    defaultOutputFormat: 'png',
    supportsOutputCompression: false,
    backgroundOptions: [],
    defaultBackground: 'auto',
    moderationOptions: [],
    defaultModeration: 'auto',
    complexityOptions: [],
    defaultComplexity: 'high',
    inputFidelityOptions: [],
    defaultInputFidelity: 'low',
    styleOptions: [],
    defaultStyle: 'vivid',
    optimizePromptModes: [],
    supportsResponseFormat: false,
    supportsSequentialGeneration: false,
    supportsStream: false,
    maxPartialImages: 0,
    supportsGifOptions: false,
    supportsSvgOutput: false,
    supportsWatermark: false,
    supportsSafetyIdentifier: false,
  },
  'midjourney-v8.2': {
    ...DEFAULT_EXTENDED_CAPABILITIES,
    family: 'midjourney-v8.2',
    protocol: 'midjourney',
    isSeedream: false,
    isGptImage: false,
    maxPromptLength: 4000,
    maxReferences: 5,
    referenceRoutingMode: 'always-generations',
    supportsLayerDecomposition: false,
    maxLayers: 0,
    supportsLayerDecompositionOptions: false,
    sizeSpec: {
      strategy: 'tier_and_ratio',
      resolutionTiers: [],
      defaultTier: '',
      aspectRatios: [
        'auto',
        '1:1',
        '3:2',
        '2:3',
        '4:3',
        '3:4',
        '5:4',
        '4:5',
        '16:9',
        '9:16',
        '21:9',
      ],
      defaultAspectRatio: '1:1',
      sizePresets: [],
      supportsCustomPixels: false,
    },
    resolutionTiers: [],
    layerResolutionTiers: [],
    defaultSizeMode: 'tier',
    defaultSizeTier: '',
    defaultAspectRatio: '1:1',
    defaultPixelSize: '',
    defaultLayerSizeTier: '',
    sizePresets: [],
    qualityOptions: [],
    defaultQuality: 'auto',
    maxImageCount: 1,
    imageCountPresets: [],
    outputFormats: [],
    defaultOutputFormat: 'png',
    supportsOutputCompression: false,
    backgroundOptions: [],
    defaultBackground: 'auto',
    moderationOptions: [],
    defaultModeration: 'auto',
    complexityOptions: [],
    defaultComplexity: 'high',
    inputFidelityOptions: [],
    defaultInputFidelity: 'low',
    styleOptions: [],
    defaultStyle: 'vivid',
    optimizePromptModes: [],
    supportsResponseFormat: true,
    supportsSequentialGeneration: false,
    supportsStream: false,
    maxPartialImages: 0,
    supportsGifOptions: false,
    supportsSvgOutput: false,
    supportsWatermark: false,
    supportsSafetyIdentifier: false,
  },
  'midjourney-niji-8': {
    ...MIDJOURNEY_V9,
    family: 'midjourney-niji-8',
    maxPromptLength: 1000,
    maxReferences: 14,
    maxStyleReferences: 14,
    supportsAsync: false,
    sizeSpec: {
      ...MIDJOURNEY_V9.sizeSpec,
      aspectRatios: MIDJOURNEY_V9.sizeSpec.aspectRatios.filter(
        (ratio) => ratio !== 'auto'
      ),
    },
  },
  'midjourney-v9': MIDJOURNEY_V9,
  'midjourney-v9-单张': {
    ...MIDJOURNEY_V9,
    family: 'midjourney-v9-单张',
    maxPromptLength: 1000,
    maxReferences: 20,
    supportsAsync: false,
    sizeSpec: {
      ...MIDJOURNEY_V9.sizeSpec,
      aspectRatios: MIDJOURNEY_V9.sizeSpec.aspectRatios.filter(
        (ratio) => ratio !== 'auto'
      ),
    },
  },
  'midjourney-v9-4k': {
    ...DEFAULT_EXTENDED_CAPABILITIES,
    family: 'midjourney-v9-4k',
    protocol: 'midjourney',
    isSeedream: false,
    isGptImage: false,
    maxPromptLength: 4000,
    maxReferences: 5,
    referenceRoutingMode: 'always-generations',
    supportsLayerDecomposition: false,
    maxLayers: 0,
    supportsLayerDecompositionOptions: false,
    sizeSpec: {
      strategy: 'tier_and_ratio',
      resolutionTiers: ['4k'],
      defaultTier: '4k',
      aspectRatios: [
        'auto',
        '1:1',
        '3:2',
        '2:3',
        '4:3',
        '3:4',
        '5:4',
        '4:5',
        '16:9',
        '9:16',
        '21:9',
      ],
      defaultAspectRatio: '1:1',
      sizePresets: [],
      supportsCustomPixels: false,
    },
    resolutionTiers: ['4k'],
    layerResolutionTiers: [],
    defaultSizeMode: 'tier',
    defaultSizeTier: '4k',
    defaultAspectRatio: '1:1',
    defaultPixelSize: '',
    defaultLayerSizeTier: '',
    sizePresets: [],
    qualityOptions: [],
    defaultQuality: 'auto',
    maxImageCount: 1,
    imageCountPresets: [],
    outputFormats: [],
    defaultOutputFormat: 'png',
    supportsOutputCompression: false,
    backgroundOptions: [],
    defaultBackground: 'auto',
    moderationOptions: [],
    defaultModeration: 'auto',
    complexityOptions: [],
    defaultComplexity: 'high',
    inputFidelityOptions: [],
    defaultInputFidelity: 'low',
    styleOptions: [],
    defaultStyle: 'vivid',
    optimizePromptModes: [],
    supportsResponseFormat: true,
    supportsSequentialGeneration: false,
    supportsStream: false,
    maxPartialImages: 0,
    supportsGifOptions: false,
    supportsSvgOutput: false,
    supportsWatermark: false,
    supportsSafetyIdentifier: false,
  },
  'flux-3-image': {
    ...DEFAULT_EXTENDED_CAPABILITIES,
    family: 'flux-3-image',
    protocol: 'flux',
    isSeedream: false,
    isGptImage: false,
    maxPromptLength: 3500,
    maxReferences: 0,
    referenceRoutingMode: 'always-generations',
    supportsLayerDecomposition: false,
    maxLayers: 0,
    supportsLayerDecompositionOptions: false,
    sizeSpec: FLUX_3_SIZE_SPEC,
    resolutionTiers: FLUX_3_SIZE_SPEC.resolutionTiers,
    layerResolutionTiers: [],
    defaultSizeMode: 'tier',
    defaultSizeTier: FLUX_3_SIZE_SPEC.defaultTier,
    defaultAspectRatio: FLUX_3_SIZE_SPEC.defaultAspectRatio,
    defaultPixelSize: '',
    defaultLayerSizeTier: '',
    sizePresets: [],
    qualityOptions: [],
    defaultQuality: 'auto',
    maxImageCount: 1,
    imageCountPresets: [],
    outputFormats: [],
    defaultOutputFormat: 'png',
    supportsOutputCompression: false,
    backgroundOptions: [],
    defaultBackground: 'auto',
    moderationOptions: [],
    defaultModeration: 'auto',
    complexityOptions: [],
    defaultComplexity: 'high',
    inputFidelityOptions: [],
    defaultInputFidelity: 'low',
    styleOptions: [],
    defaultStyle: 'vivid',
    optimizePromptModes: [],
    supportsResponseFormat: false,
    supportsSequentialGeneration: false,
    supportsStream: false,
    maxPartialImages: 0,
    supportsGifOptions: false,
    supportsSvgOutput: false,
    supportsWatermark: false,
    supportsSafetyIdentifier: false,
  },
  'flux-2-pro': {
    ...DEFAULT_EXTENDED_CAPABILITIES,
    family: 'flux-2-pro',
    protocol: 'flux',
    isSeedream: false,
    isGptImage: false,
    maxPromptLength: 3500,
    maxReferences: 6,
    referenceRoutingMode: 'always-generations',
    supportsLayerDecomposition: false,
    maxLayers: 0,
    supportsLayerDecompositionOptions: false,
    sizeSpec: {
      strategy: 'tier_and_ratio',
      resolutionTiers: [],
      defaultTier: '',
      aspectRatios: ['1:1', '4:3', '3:4', '16:9', '9:16'],
      defaultAspectRatio: '1:1',
      sizePresets: [],
      supportsCustomPixels: false,
    },
    resolutionTiers: [],
    layerResolutionTiers: [],
    defaultSizeMode: 'tier',
    defaultSizeTier: '',
    defaultAspectRatio: '1:1',
    defaultPixelSize: '',
    defaultLayerSizeTier: '',
    sizePresets: [],
    qualityOptions: [],
    defaultQuality: 'auto',
    maxImageCount: 1,
    imageCountPresets: [],
    outputFormats: [],
    defaultOutputFormat: 'png',
    supportsOutputCompression: false,
    backgroundOptions: [],
    defaultBackground: 'auto',
    moderationOptions: [],
    defaultModeration: 'auto',
    complexityOptions: [],
    defaultComplexity: 'high',
    inputFidelityOptions: [],
    defaultInputFidelity: 'low',
    styleOptions: [],
    defaultStyle: 'vivid',
    optimizePromptModes: [],
    supportsResponseFormat: true,
    supportsSequentialGeneration: false,
    supportsStream: false,
    maxPartialImages: 0,
    supportsGifOptions: false,
    supportsSvgOutput: false,
    supportsWatermark: false,
    supportsSafetyIdentifier: false,
  },
  'moss-image-sft-1.0': {
    ...DEFAULT_EXTENDED_CAPABILITIES,
    family: 'moss-image-sft-1.0',
    protocol: 'moss-image',
    isSeedream: false,
    isGptImage: false,
    maxPromptLength: 4000,
    maxReferences: 0,
    referenceRoutingMode: 'always-generations',
    supportsLayerDecomposition: false,
    maxLayers: 0,
    supportsLayerDecompositionOptions: false,
    sizeSpec: {
      strategy: 'discrete_presets',
      resolutionTiers: [],
      defaultTier: '',
      aspectRatios: [],
      defaultAspectRatio: '1:1',
      sizePresets: [
        { value: '1024x1024', ratioLabel: '1:1' },
        { value: '1024x768', ratioLabel: '4:3' },
        { value: '768x1024', ratioLabel: '3:4' },
        { value: '1024x576', ratioLabel: '16:9' },
        { value: '576x1024', ratioLabel: '9:16' },
        { value: '1440x1440', ratioLabel: '1:1 HD' },
        { value: '1664x1248', ratioLabel: '4:3 HD' },
        { value: '1248x1664', ratioLabel: '3:4 HD' },
        { value: '1920x1088', ratioLabel: '16:9 HD' },
        { value: '1088x1920', ratioLabel: '9:16 HD' },
      ],
      supportsCustomPixels: false,
    },
    resolutionTiers: [],
    layerResolutionTiers: [],
    defaultSizeMode: 'pixels',
    defaultSizeTier: '',
    defaultAspectRatio: '1:1',
    defaultPixelSize: '1024x1024',
    defaultLayerSizeTier: '',
    sizePresets: [
      { value: '1024x1024', ratioLabel: '1:1' },
      { value: '1024x768', ratioLabel: '4:3' },
      { value: '768x1024', ratioLabel: '3:4' },
      { value: '1024x576', ratioLabel: '16:9' },
      { value: '576x1024', ratioLabel: '9:16' },
      { value: '1440x1440', ratioLabel: '1:1 HD' },
      { value: '1664x1248', ratioLabel: '4:3 HD' },
      { value: '1248x1664', ratioLabel: '3:4 HD' },
      { value: '1920x1088', ratioLabel: '16:9 HD' },
      { value: '1088x1920', ratioLabel: '9:16 HD' },
    ],
    qualityOptions: [],
    defaultQuality: 'auto',
    maxImageCount: 1,
    imageCountPresets: [],
    outputFormats: [],
    defaultOutputFormat: 'png',
    supportsOutputCompression: false,
    backgroundOptions: [],
    defaultBackground: 'auto',
    moderationOptions: [],
    defaultModeration: 'auto',
    complexityOptions: [],
    defaultComplexity: 'high',
    inputFidelityOptions: [],
    defaultInputFidelity: 'low',
    styleOptions: [],
    defaultStyle: 'vivid',
    optimizePromptModes: [],
    supportsResponseFormat: false,
    supportsSequentialGeneration: false,
    supportsStream: false,
    maxPartialImages: 0,
    supportsGifOptions: false,
    supportsSvgOutput: false,
    supportsWatermark: false,
    supportsPromptEnhance: true,
    supportsSafetyIdentifier: false,
  },
}

export const DISCOUNT_IMAGE_GROUP = '「生图」特惠'

export function resolveImageModelProfile(
  modelName?: string,
  group?: string,
  variant?: ModelVariant,
  specVersion?: ModelContract['spec_version']
): ImageModelProfile {
  if (!variant || variant.category !== 'image') {
    return imageProfileForName(modelName, group)
  }
  const caps = variant.capabilities
  // v2 未命名编码器时只使用协议通用字段；只有旧目录仍按公开名和分组推断。
  const encoder =
    caps.image_profile || (specVersion === 2 ? 'openai' : undefined)
  let base: ImageModelProfile
  if (!encoder) base = imageProfileForName(modelName, variant.group)
  else if (encoder === 'midjourney-v8.2-特惠') base = MIDJOURNEY_V8_DISCOUNT
  else if (encoder === 'kolors-4-0') base = kolorsProfile
  else if (encoder === 'seedream-4.5') base = seedream45Profile
  else if (Object.hasOwn(PROFILES, encoder)) {
    base = PROFILES[encoder as ImageModelFamily]
  } else base = PROFILES.openai
  const native = variant.protocol === 'google-images'
  const profile =
    native && !base.isGeminiImage
      ? {
          ...base,
          protocol: 'gemini-image' as const,
          isGeminiImage: true,
          supportsAsync: false,
          supportsStream: false,
          maxImageCount: 1,
          imageCountPresets: [1],
        }
      : base
  const compatibleGemini = !native && profile.isGeminiImage
  const spec = profile.sizeSpec
  const explicitSize =
    (profile.family === 'openai' || (profile.isGeminiImage && !native)) &&
    !!(encoder || caps.resolutions || caps.aspect_ratios)
  // 直接编码档位的协议使用契约原值；像素协议只能提供实际可换算的档位。
  const pixelLookup =
    !native && !explicitSize && spec.strategy === 'lookup_table'
  const tiers =
    caps.resolutions?.flatMap((value) => {
      const tier = spec.resolutionTiers.find(
        (item) => item.toLowerCase() === value.toLowerCase()
      )
      if (pixelLookup && !tier) return []
      return tier ?? value
    }) ?? (encoder || (explicitSize && !native) ? [] : spec.resolutionTiers)
  const ratios =
    caps.aspect_ratios?.filter(
      (ratio): ratio is ImageAspectRatio =>
        ratio === 'auto' || /^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/.test(ratio)
    ) ?? (encoder || (explicitSize && !native) ? [] : spec.aspectRatios)
  const preferredTier = caps.default_resolution ?? spec.defaultTier
  const defaultTier =
    tiers.find((tier) => tier.toLowerCase() === preferredTier.toLowerCase()) ??
    tiers[0] ??
    ''
  const preferredRatio = caps.default_aspect_ratio ?? spec.defaultAspectRatio
  const defaultRatio =
    ratios.find((ratio) => ratio === preferredRatio) ??
    ratios[0] ??
    (encoder ? 'auto' : spec.defaultAspectRatio)
  const discreteSizes =
    spec.strategy === 'discrete_presets' &&
    caps.resolutions?.some((choice) => /^\d+x\d+$/i.test(choice))
  const presets = spec.sizePresets.filter(
    (item) =>
      (!encoder || !!caps.aspect_ratios || discreteSizes) &&
      (!caps.aspect_ratios || caps.aspect_ratios.includes(item.ratioLabel)) &&
      (!discreteSizes ||
        tiers.some((tier) => tier.toLowerCase() === item.value.toLowerCase()))
  )
  const seedreamTransfer =
    pixelLookup &&
    profile.isSeedream &&
    !!encoder &&
    (caps.max_layers !== undefined ||
      caps.reference_image_price !== undefined ||
      (caps.max_outputs ?? 1) > 1)
  let pixelRange = spec.pixelRange
  if (
    pixelRange ||
    caps.min_pixels ||
    caps.max_pixels ||
    caps.pixel_multiple ||
    caps.max_edge ||
    caps.max_aspect_ratio
  ) {
    pixelRange = {
      ...pixelRange,
      minPixels: caps.min_pixels ?? pixelRange?.minPixels ?? 0,
      maxPixels: caps.max_pixels ?? pixelRange?.maxPixels ?? Infinity,
      edgeMultiple: caps.pixel_multiple ?? pixelRange?.edgeMultiple,
      maxEdge: caps.max_edge ?? pixelRange?.maxEdge,
      minRatio: caps.max_aspect_ratio
        ? 1 / caps.max_aspect_ratio
        : (pixelRange?.minRatio ?? 0),
      maxRatio: caps.max_aspect_ratio ?? pixelRange?.maxRatio ?? Infinity,
    }
  }
  const sizeSpec: ImageSizeSpec = {
    ...spec,
    pixelRange,
    tierAsSize:
      seedreamTransfer ||
      (pixelLookup && !!encoder && !ratios.length && tiers.length > 0),
    editPixelBounds: !!caps.max_pixels,
    outputLimits: caps.image_output_limits,
    strategy: explicitSize ? 'tier_and_ratio' : spec.strategy,
    resolutionTiers: tiers,
    aspectRatios: ratios,
    defaultTier,
    defaultAspectRatio: defaultRatio,
    sizePresets: presets,
    supportsCustomPixels:
      !native &&
      spec.supportsCustomPixels &&
      (caps.custom_pixels ??
        (!encoder && !caps.aspect_ratios && !caps.resolutions)),
  }
  const hasImages =
    !caps.modes ||
    caps.modes.some((mode) => mode === 'image' || mode === 'reference')
  const maxReferences = hasImages
    ? Math.min(
        caps.max_images ??
          caps.max_references ??
          (encoder ? 0 : profile.maxReferences),
        caps.max_references ?? Infinity,
        encoder && !profile.midjourneySyncGrid
          ? Infinity
          : profile.maxReferences
      )
    : 0
  const thinkingLevelOptions = CHAT_REASONING_EFFORTS.filter((choice) =>
    caps.efforts?.includes(choice)
  )
  const defaultThinkingLevel =
    thinkingLevelOptions.find((level) => level === caps.default_effort) ??
    thinkingLevelOptions.find(
      (level) => !encoder && level === profile.defaultThinkingLevel
    ) ??
    thinkingLevelOptions[0] ??
    profile.defaultThinkingLevel
  const edits = variant.endpoints.some((endpoint) =>
    ['image-edits', 'image-edit', '/v1/images/edits'].includes(endpoint)
  )
  const generations = variant.endpoints.some((endpoint) =>
    ['image-generation', '/v1/images/generations'].includes(endpoint)
  )
  let referenceRoutingMode = profile.referenceRoutingMode
  if (edits && !generations) referenceRoutingMode = 'always-edits'
  if (generations && !edits) referenceRoutingMode = 'always-generations'
  const upscaleResolutionTiers = profile.upscaleResolutionTiers.filter((tier) =>
    tiers.includes(tier)
  )
  const layerResolutionTiers = profile.layerResolutionTiers.filter(
    (tier) => (!encoder && !caps.resolutions) || tiers.includes(tier)
  )
  // 新契约缺少列表即不提供该字段，不从型号或其他分组补齐。
  function options<T extends string>(
    choices: string[] | undefined,
    legacy: readonly T[],
    supported: readonly T[]
  ): readonly T[] {
    if (!choices) return encoder ? [] : legacy
    // 仅检查前端能表示的字段枚举，不能用旧型号的选项表缩窄网关声明。
    return choices.filter((value): value is T =>
      supported.some((option) => option === value)
    )
  }
  let defaultPixelSize = profile.defaultPixelSize
  if (encoder && spec.strategy === 'discrete_presets') {
    defaultPixelSize =
      presets.find((item) => item.value === preferredTier)?.value ??
      presets.find((item) => item.ratioLabel === defaultRatio)?.value ??
      presets[0]?.value ??
      ''
  } else if (
    (caps.aspect_ratios || caps.resolutions) &&
    !explicitSize &&
    !native &&
    defaultTier !== 'auto'
  ) {
    defaultPixelSize = resolveSizeFromSpec(sizeSpec, defaultTier, defaultRatio)
    if (seedreamTransfer && defaultPixelSize === defaultTier) {
      defaultPixelSize = sizeSpec.pixelTable?.[defaultTier]?.['1:1'] ?? ''
    }
  }
  const qualityOptions = options<ImageQuality>(
    caps.qualities,
    profile.qualityOptions,
    [...GPT_IMAGE_EXTENDED_QUALITIES, 'standard', 'hd']
  )
  const outputFormats = options<ImageOutputFormat>(
    caps.output_formats,
    compatibleGemini && !encoder ? [] : profile.outputFormats,
    ['png', 'jpeg', 'webp', 'gif', 'svg']
  )
  const backgroundOptions = options<ImageBackgroundMode>(
    caps.backgrounds,
    compatibleGemini && !encoder ? [] : profile.backgroundOptions,
    ['auto', 'transparent', 'opaque']
  )
  const complexityOptions = options<ImageComplexity>(
    caps.complexities,
    profile.complexityOptions,
    ['low', 'medium', 'high']
  )
  const maxImageCount =
    caps.max_outputs ?? (encoder ? 1 : profile.maxImageCount)
  const singleTextOnly = maxReferences === 0 && maxImageCount === 1
  const layerContract = caps.max_layers !== undefined
  const supportsLayerDecomposition =
    maxReferences > 0 &&
    profile.supportsLayerDecomposition &&
    layerResolutionTiers.length > 0 &&
    (!layerContract || supportsImageTask(variant, 'layers'))
  const counts =
    encoder && maxImageCount > 1
      ? [1, ...profile.imageCountPresets, maxImageCount]
      : profile.imageCountPresets
  const imageCountPresets =
    profile.isSeedream && maxImageCount > 1
      ? Array.from({ length: maxImageCount }, (_, index) => index + 1)
      : [...new Set(counts)].filter((count) => count <= maxImageCount)
  return {
    ...profile,
    publicModel: modelName,
    seedreamTransfer,
    independentImageRequests:
      'independent_image_requests' in caps &&
      caps.independent_image_requests === true,
    // v2 不让本地编码器替网关选择审核或提示词优化策略。
    moderationOptions: specVersion === 2 ? [] : profile.moderationOptions,
    optimizePromptModes: specVersion === 2 ? [] : profile.optimizePromptModes,
    maxPromptLength: caps.max_prompt_length ?? profile.maxPromptLength,
    maxImageCount,
    imageCountPresets,
    qualityOptions,
    defaultQuality:
      qualityOptions.find(
        (value) => value === (caps.default_quality ?? profile.defaultQuality)
      ) ??
      qualityOptions[0] ??
      profile.defaultQuality,
    complexityOptions,
    defaultComplexity:
      complexityOptions.find(
        (value) =>
          value === (caps.default_complexity ?? profile.defaultComplexity)
      ) ??
      complexityOptions[0] ??
      profile.defaultComplexity,
    outputFormats,
    defaultOutputFormat:
      outputFormats.find(
        (value) =>
          value === (caps.default_output_format ?? profile.defaultOutputFormat)
      ) ??
      outputFormats[0] ??
      profile.defaultOutputFormat,
    backgroundOptions,
    defaultBackground:
      backgroundOptions.find(
        (value) =>
          value === (caps.default_background ?? profile.defaultBackground)
      ) ??
      backgroundOptions[0] ??
      profile.defaultBackground,
    supportsGifOptions:
      profile.supportsGifOptions && outputFormats.includes('gif'),
    supportsSvgOutput:
      profile.supportsSvgOutput && outputFormats.includes('svg'),
    supportsOutputCompression:
      profile.supportsOutputCompression &&
      outputFormats.some((format) => format === 'jpeg' || format === 'webp'),
    sizeSpec,
    pixelRange: pixelRange ?? profile.pixelRange,
    thinkingLevelOptions,
    compatibleThinking: !native && thinkingLevelOptions.length > 0,
    useGeminiNative: native,
    defaultThinkingLevel,
    resolutionTiers: tiers,
    defaultSizeTier: defaultTier,
    defaultAspectRatio: defaultRatio,
    defaultPixelSize,
    upscaleResolutionTiers,
    geminiImageTaskOptions: profile.geminiImageTaskOptions.filter(
      (task) =>
        native &&
        (task !== 'svg_layering' || !singleTextOnly) &&
        (task !== 'upscale' ||
          (maxReferences > 0 && upscaleResolutionTiers.length > 0))
    ),
    supportsWebSearch: !compatibleGemini && profile.supportsWebSearch,
    supportsImageSearch: !compatibleGemini && profile.supportsImageSearch,
    supportsAsync: compatibleGemini ? false : profile.supportsAsync,
    layerResolutionTiers,
    defaultLayerSizeTier: layerResolutionTiers.includes(
      profile.defaultLayerSizeTier
    )
      ? profile.defaultLayerSizeTier
      : defaultTier,
    sizePresets: presets,
    maxReferences,
    referenceInput: caps.reference_input,
    maxReferenceBytes: caps.max_reference_bytes,
    publicHttpsReferencesOnly:
      caps.reference_input !== 'inline-image' &&
      profile.publicHttpsReferencesOnly,
    supportsLayerDecomposition,
    maxLayers: caps.max_layers ?? profile.maxLayers,
    supportsLayerDecompositionOptions:
      supportsLayerDecomposition &&
      (layerContract || profile.supportsLayerDecompositionOptions),
    supportsLayerTextRecognition:
      !layerContract && profile.supportsLayerTextRecognition,
    supportsSequentialGeneration:
      !singleTextOnly &&
      (caps.sequential_generation === undefined
        ? profile.supportsSequentialGeneration
        : supportsImageTask(variant, 'sequence')),
    referenceRoutingMode: caps.reference_route ?? referenceRoutingMode,
    supportsWatermark: caps.watermark ?? profile.supportsWatermark,
    omitDefaultWatermark: caps.omit_default_watermark === true,
  }
}

// Seedream 4.5 和 4.0 共用像素表，但 4.5 的最低面积为 3,686,400 像素。
const seedream45Range = { ...SEEDREAM_40_PIXEL_RANGE, minPixels: 3686400 }
const seedream45Spec: ImageSizeSpec = {
  ...SEEDREAM_40_SIZE_SPEC,
  resolutionTiers: ['2K', '4K'],
  pixelRange: seedream45Range,
}
const seedream45Profile: ImageModelProfile = {
  ...PROFILES['seedream-4'],
  resolutionTiers: seedream45Spec.resolutionTiers,
  sizeSpec: seedream45Spec,
  pixelRange: seedream45Range,
  optimizePromptModes: ['standard'],
}

// Kolors 的兼容接口只有自动构图、单张 2K PNG，不接受通用 OpenAI 像素和质量参数。
const kolorsProfile: ImageModelProfile = {
  ...PROFILES.openai,
  publicHttpsReferencesOnly: true,
  sizeSpec: {
    strategy: 'tier_and_ratio',
    resolutionTiers: ['2K'],
    defaultTier: '2K',
    aspectRatios: [],
    defaultAspectRatio: 'auto',
    sizePresets: [],
    supportsCustomPixels: false,
  },
  resolutionTiers: ['2K'],
  defaultSizeTier: '2K',
  defaultAspectRatio: 'auto',
  defaultPixelSize: '',
  sizePresets: [],
  referenceRoutingMode: 'always-generations',
  qualityOptions: [],
  defaultQuality: 'auto',
  maxImageCount: 1,
  imageCountPresets: [1],
  outputFormats: ['png'],
  supportsAsync: false,
}

function imageProfileForName(
  modelName?: string,
  group?: string
): ImageModelProfile {
  const normalized = (modelName ?? '').trim().toLowerCase()
  if (normalized === 'kolors-4-0' || normalized === 'kolors-4.0') {
    return kolorsProfile
  }
  if (/seedream[-_.\s]*5[._-]?5/.test(normalized)) {
    return PROFILES['seedream-5.5']
  }
  if (/seedream[-_.\s]*5[._-]?0[-_.\s]*flash/.test(normalized)) {
    return PROFILES['seedream-5.0-flash']
  }
  if (
    /seedream[-_.\s]*5[-_.\s]*0(?:[-_.\s]*lite|[-_.\s]*260128)(?:[-_.]|$)/.test(
      normalized
    )
  ) {
    return PROFILES['seedream-5.0-lite']
  }
  if (/seedream[-_.\s]*5([._-]?0([-_.\s]*pro)?)?/.test(normalized)) {
    return PROFILES['seedream-5.0-pro']
  }
  if (/seedream[-_.\s]*4[._-]5(?:[-_.]|$)/.test(normalized)) {
    return seedream45Profile
  }
  if (/seedream/.test(normalized)) {
    return PROFILES['seedream-4']
  }
  if (/nano[-_.\s]*banana[-_.\s]*3(?:$|[-_.\s])/.test(normalized)) {
    return PROFILES['nano-banana-3']
  }
  if (
    /nano[-_.\s]*banana[-_.\s]*2[._-]1/.test(normalized) ||
    /gemini[-_.\s]*3[._-]2[-_.\s]*flash[-_.\s]*image/.test(normalized) ||
    /gemini[-_.\s]*3[._-]1[-_.\s]*flash[-_.\s]*image[-_.\s]*2[._-]1/.test(
      normalized
    )
  ) {
    return PROFILES['nano-banana-2.1']
  }
  if (
    /nano[-_.\s]*banana[-_.\s]*2(?:$|[-_.\s])/.test(normalized) ||
    /gemini[-_.\s]*3[._-]1[-_.\s]*flash[-_.\s]*image/.test(normalized)
  ) {
    return PROFILES['nano-banana-2']
  }
  if (
    /nano[-_.\s]*banana[-_.\s]*pro/.test(normalized) ||
    /gemini[-_.\s]*3[-_.\s]*pro[-_.\s]*image/.test(normalized)
  ) {
    return PROFILES['nano-banana-pro']
  }
  if (/gpt[-_.\s]*image[-_.\s]*2[._-][6-9]/.test(normalized)) {
    return PROFILES['gpt-image-2.6']
  }
  if (/gpt[-_.\s]*image[-_.\s]*2[._-]5/.test(normalized)) {
    return PROFILES['gpt-image-2.5']
  }
  if (/gpt[-_.\s]*image[-_.\s]*2(?:$|[-_.\s])/.test(normalized)) {
    return PROFILES['gpt-image-2']
  }
  if (/gpt[-_.\s]*image[-_.\s]*1[-_.\s]*mini/.test(normalized)) {
    return PROFILES['gpt-image-1-mini']
  }
  if (/gpt[-_.\s]*image|chatgpt[-_.\s]*image/.test(normalized)) {
    return PROFILES['gpt-image-1.5']
  }
  if (
    /grok[-_.\s]*imagine[-_.\s]*image[-_.\s]*2([._-]0)?(?:$|[-_.\s])/.test(
      normalized
    )
  ) {
    return PROFILES['grok-imagine-image-2.0']
  }
  if (/grok[-_.\s]*imagine[-_.\s]*image/.test(normalized)) {
    return PROFILES['grok-imagine-image']
  }
  if (/grok[-_.\s]*2[-_.\s]*image/.test(normalized)) {
    return PROFILES['grok-2-image']
  }
  if (normalized === 'midjourney-v8.2-特惠') {
    return { ...MIDJOURNEY_V8_DISCOUNT, publicModel: modelName }
  }
  // 旧目录以同一 V8.2 ID 加分组区分请求格式。
  if (
    normalized === 'midjourney-v8.2' &&
    group?.trim() === DISCOUNT_IMAGE_GROUP
  ) {
    return MIDJOURNEY_V8_DISCOUNT
  }
  if (normalized === 'midjourney-niji-8') {
    return PROFILES['midjourney-niji-8']
  }
  if (normalized === 'midjourney-v9-单张') {
    return PROFILES['midjourney-v9-单张']
  }
  if (/midjourney[-_.\s]*v?9[-_.\s]*4k/.test(normalized)) {
    return PROFILES['midjourney-v9-4k']
  }
  if (/midjourney[-_.\s]*v?9(?:$|[-_.\s])/.test(normalized)) {
    return PROFILES['midjourney-v9']
  }
  if (/midjourney|mj[-_.\s]*v?8/.test(normalized)) {
    return PROFILES['midjourney-v8.2']
  }
  if (/flux[-_.\s]*3[-_.\s]*image/.test(normalized)) {
    return PROFILES['flux-3-image']
  }
  if (/flux[-_.\s]*2[-_.\s]*pro/.test(normalized)) {
    return PROFILES['flux-2-pro']
  }
  if (/moss[-_.\s]*image/.test(normalized)) {
    return PROFILES['moss-image-sft-1.0']
  }
  if (/dall-e-3/.test(normalized)) {
    return PROFILES['openai-dall-e-3']
  }
  return PROFILES.openai
}

export function usesGeminiNativeImageEndpoint(
  profile: ImageModelProfile,
  supportedEndpointTypes?: readonly string[]
): boolean {
  if (profile.protocol !== 'gemini-image') return false
  if (profile.useGeminiNative !== undefined) return profile.useGeminiNative
  if (!supportedEndpointTypes || supportedEndpointTypes.length === 0) {
    return true
  }
  const normalized = supportedEndpointTypes.map((item) =>
    item.trim().toLowerCase()
  )
  return normalized.some(
    (item) =>
      item === 'gemini' || item === '/v1beta/models/{model}:generatecontent'
  )
}

export function getGeminiImageEndpointPath(modelName: string): string {
  const encoded = encodeURIComponent(modelName.trim())
  return `/v1beta/models/${encoded}:generateContent`
}

export function createDefaultImageParams(
  profile: ImageModelProfile,
  preset?: ImagePresetSeed,
  preferredDeliveryMode?: ImageDeliveryMode | 'auto',
  options?: { useGeminiNative?: boolean }
): ImageStudioParams {
  const presetFormat =
    preset?.imageFormat && profile.outputFormats.includes(preset.imageFormat)
      ? preset.imageFormat
      : profile.defaultOutputFormat
  const presetQuality =
    preset?.quality && profile.qualityOptions.includes(preset.quality)
      ? preset.quality
      : profile.defaultQuality
  const presetSize = preset?.imageSize
  let sizeMode: ImageSizeMode = profile.defaultSizeMode
  let sizeTier = profile.defaultSizeTier
  let aspectRatio: ImageAspectRatio = profile.defaultAspectRatio
  if (
    preset?.aspectRatio &&
    profile.sizeSpec.aspectRatios.includes(preset.aspectRatio)
  ) {
    aspectRatio = preset.aspectRatio
  }
  let pixelSize =
    profile.sizeSpec.strategy === 'discrete_presets' ||
    profile.defaultSizeTier === 'auto'
      ? profile.defaultPixelSize
      : resolveSizeFromSpec(
          profile.sizeSpec,
          profile.defaultSizeTier,
          aspectRatio
        )

  if (presetSize) {
    const matchedTier = profile.resolutionTiers.find(
      (tier) => tier.toLowerCase() === presetSize.trim().toLowerCase()
    )
    if (profile.sizeSpec.strategy === 'tier_and_ratio') {
      if (matchedTier) {
        sizeMode = 'tier'
        sizeTier = matchedTier
      } else if (
        profile.sizeSpec.supportsCustomPixels &&
        validateImagePixelSize(presetSize, profile).valid
      ) {
        sizeMode = 'pixels'
        pixelSize = presetSize
      }
    } else if (profile.sizeSpec.strategy === 'discrete_presets') {
      const matchedPreset = profile.sizePresets.find(
        (item) => item.value.toLowerCase() === presetSize.trim().toLowerCase()
      )
      if (matchedPreset) {
        sizeMode = 'pixels'
        pixelSize = matchedPreset.value
      }
    } else {
      const matchedTierRatio = resolveTierRatioFromPixelSize(
        presetSize,
        profile.sizeSpec
      )
      if (matchedTierRatio) {
        sizeMode = 'tier'
        sizeTier = matchedTierRatio.sizeTier
        aspectRatio = matchedTierRatio.aspectRatio
        const resolved = resolveSizeFromSpec(
          profile.sizeSpec,
          sizeTier,
          aspectRatio
        )
        pixelSize = resolved === 'auto' ? profile.defaultPixelSize : resolved
      } else if (matchedTier) {
        sizeMode = 'tier'
        sizeTier = matchedTier
        const resolved = resolveSizeFromSpec(
          profile.sizeSpec,
          sizeTier,
          aspectRatio
        )
        pixelSize = resolved === 'auto' ? profile.defaultPixelSize : resolved
      } else if (
        presetSize !== 'auto' &&
        profile.sizeSpec.supportsCustomPixels
      ) {
        sizeMode = 'pixels'
        pixelSize = presetSize
      }
    }
  }

  // 自动档不编码比例；显式比例必须落到当前变体能实际发送的像素上。
  if (
    preset?.aspectRatio &&
    preset.aspectRatio !== 'auto' &&
    profile.sizeSpec.aspectRatios.includes(preset.aspectRatio) &&
    (!presetSize || presetSize === 'auto')
  ) {
    const ratio = preset.aspectRatio
    if (profile.sizeSpec.strategy === 'lookup_table' && sizeTier === 'auto') {
      const tier = profile.resolutionTiers.find(
        (value) => profile.sizeSpec.pixelTable?.[value]?.[ratio]
      )
      if (tier) {
        sizeTier = tier
        aspectRatio = ratio
        pixelSize = resolveSizeFromSpec(profile.sizeSpec, tier, ratio)
      }
    } else if (profile.sizeSpec.strategy === 'discrete_presets') {
      const preset = profile.sizePresets.find(
        (item) => item.ratioLabel === ratio
      )
      if (preset) pixelSize = preset.value
    }
  }

  const isGeminiNative =
    options?.useGeminiNative ?? profile.useGeminiNative ?? profile.isGeminiImage
  const canStream =
    profile.supportsStream && presetFormat !== 'gif' && presetFormat !== 'svg'
  const canAsync =
    profile.supportsAsync !== false &&
    !isGeminiNative &&
    presetFormat !== 'gif' &&
    presetFormat !== 'svg'
  let asyncTask = false
  let stream = false

  if (!isGeminiNative) {
    if (preferredDeliveryMode === 'async' && canAsync) {
      asyncTask = true
      stream = false
    } else if (preferredDeliveryMode === 'sync') {
      asyncTask = false
      stream = false
    } else if (preferredDeliveryMode === 'stream') {
      asyncTask = false
      stream = canStream
    }
  }

  return {
    sizeMode,
    sizeTier,
    aspectRatio,
    pixelSize,
    layerSizeTier: profile.defaultLayerSizeTier,
    quality: presetQuality,
    imageCount: clampInteger(
      preset?.imageCount ?? 1,
      1,
      Math.max(1, profile.maxImageCount)
    ),
    outputFormat: presetFormat,
    outputCompression: 100,
    background: profile.defaultBackground,
    moderation: profile.defaultModeration,
    complexity: profile.defaultComplexity,
    inputFidelity: profile.defaultInputFidelity,
    style: profile.defaultStyle,
    responseFormat: 'url',
    optimizePromptMode: 'standard',
    layerDecomposition: false,
    layerMaxImages: profile.supportsLayerDecompositionOptions
      ? Math.min(30, profile.maxLayers)
      : 30,
    layerTextRecognition: false,
    sequentialGeneration: 'disabled',
    sequentialMaxImages: 15,
    stream,
    asyncTask,
    partialImages: 0,
    frameCount: 9,
    frameDurationMs: 200,
    promptEnhance: false,
    safetyIdentifier: '',
    webSearch: false,
    imageSearch: false,
    geminiResponseModalities: profile.defaultGeminiResponseModalities,
    geminiImageTask: profile.defaultGeminiImageTask,
    thinkingLevel: profile.defaultThinkingLevel,
    includeThoughts: false,
  }
}

export type PixelSizeValidation =
  | { valid: true; normalized: string }
  | {
      valid: false
      reason: 'format' | 'pixels' | 'ratio' | 'maxEdge' | 'multiple'
    }

export function validateImagePixelSize(
  rawValue: string,
  profile: ImageModelProfile
): PixelSizeValidation {
  const match = /^(\d+)\s*[xX×]\s*(\d+)$/.exec(rawValue.trim())
  if (!match) {
    return { valid: false, reason: 'format' }
  }
  const width = Number(match[1])
  const height = Number(match[2])
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return { valid: false, reason: 'format' }
  }
  if (profile.pixelRange) {
    if (
      profile.pixelRange.edgeMultiple &&
      (width % profile.pixelRange.edgeMultiple !== 0 ||
        height % profile.pixelRange.edgeMultiple !== 0)
    ) {
      return { valid: false, reason: 'multiple' }
    }
    if (
      profile.pixelRange.maxEdge &&
      (width > profile.pixelRange.maxEdge ||
        height > profile.pixelRange.maxEdge)
    ) {
      return { valid: false, reason: 'maxEdge' }
    }
    const totalPixels = width * height
    if (
      totalPixels < profile.pixelRange.minPixels ||
      totalPixels > profile.pixelRange.maxPixels
    ) {
      return { valid: false, reason: 'pixels' }
    }
    const ratio = width / height
    if (
      ratio < profile.pixelRange.minRatio ||
      ratio > profile.pixelRange.maxRatio
    ) {
      return { valid: false, reason: 'ratio' }
    }
  }
  return { valid: true, normalized: `${width}x${height}` }
}

export const validateSeedreamPixelSize = validateImagePixelSize

/** 只为尚未指定尺寸的普通编辑选择参数，不改源图，也不跨固定计费档位。 */
export function resolveImageEditParams(
  profile: ImageModelProfile,
  params: ImageStudioParams,
  sourceSize: string
): ImageStudioParams {
  const spec = profile.sizeSpec
  if (
    !profile.maxReferences ||
    (params.layerDecomposition && !profile.seedreamTransfer) ||
    params.sequentialGeneration === 'auto' ||
    params.geminiImageTask !== 'generate'
  ) {
    return params
  }
  if (imageBatchTier(spec, params) !== undefined) return params
  const source = normalizePixelSize(sourceSize)
  if (!source) return params
  if (
    !params.layerDecomposition &&
    spec.supportsCustomPixels &&
    validateImagePixelSize(source, profile).valid
  ) {
    return { ...params, sizeMode: 'pixels', pixelSize: source }
  }

  const [width, height] = source.split('x').map(Number)
  const bounds = spec.pixelRange
  if (profile.seedreamTransfer) {
    if (
      bounds &&
      (width / height < bounds.minRatio || width / height > bounds.maxRatio)
    ) {
      return { ...params, sizeMode: 'pixels', pixelSize: source }
    }
    const tiers = params.layerDecomposition
      ? profile.layerResolutionTiers
      : spec.resolutionTiers
    let choice = ''
    let best = Infinity
    let selected = Infinity
    for (const tier of tiers) {
      if (!/^\d+(?:\.\d+)?k$/i.test(tier)) continue
      const pixels = (Number.parseFloat(tier) * 1024) ** 2
      const delta = Math.abs(width * height - pixels)
      if (delta < best || (delta === best && pixels < selected)) {
        choice = tier
        best = delta
        selected = pixels
      }
    }
    if (!choice) return params
    if (params.layerDecomposition) return { ...params, layerSizeTier: choice }
    return {
      ...params,
      sizeMode: 'tier',
      sizeTier: choice,
      aspectRatio: 'auto',
    }
  }
  if (spec.supportsCustomPixels && spec.editPixelBounds && bounds) {
    // 保留越界原值让现有尺寸校验提示用户选择，不把超宽图静默变成普通横图。
    if (width / height < bounds.minRatio || width / height > bounds.maxRatio) {
      return { ...params, sizeMode: 'pixels', pixelSize: source }
    }
    const area = width * height
    const step = bounds.edgeMultiple ?? 1
    const scale = Math.min(
      Math.max(1, Math.sqrt(bounds.minPixels / area)),
      Math.sqrt(bounds.maxPixels / area),
      (bounds.maxEdge ?? Infinity) / Math.max(width, height)
    )
    // 最接近的倍数可能越过面积上限；与网关一样再试相邻的网格点。
    const neighbors = (edge: number) => {
      const units = (edge * scale) / step
      const nearest = Math.round(units)
      return [nearest, nearest > units ? nearest - 1 : nearest + 1]
    }
    for (const w of neighbors(width)) {
      for (const h of neighbors(height)) {
        const pixelSize = `${w * step}x${h * step}`
        if (validateImagePixelSize(pixelSize, profile).valid) {
          return { ...params, sizeMode: 'pixels', pixelSize }
        }
      }
    }
    return { ...params, sizeMode: 'pixels', pixelSize: source }
  }
  const discrete = spec.strategy === 'discrete_presets'
  const ratioOnly =
    profile.useGeminiNative || spec.strategy === 'tier_and_ratio'
  // 自动档不编码比例，需要比较可用像素档；固定档位则只比较本档。
  const tiers =
    !ratioOnly && params.sizeTier === 'auto'
      ? spec.resolutionTiers
      : [params.sizeTier]
  const choices = discrete
    ? spec.sizePresets.map(({ value }) => ({
        sizeTier: params.sizeTier,
        aspectRatio: params.aspectRatio,
        pixelSize: value,
      }))
    : tiers.flatMap((sizeTier) =>
        spec.aspectRatios.map((aspectRatio) => ({
          sizeTier,
          aspectRatio,
          pixelSize: resolveSizeFromSpec(spec, sizeTier, aspectRatio),
        }))
      )
  const autoRatio = !discrete && spec.aspectRatios.includes('auto')
  let best: ImageStudioParams = autoRatio
    ? { ...params, aspectRatio: 'auto' }
    : params
  let bestDistance = Infinity
  let bestAreaDelta = Infinity
  for (const choice of choices) {
    const size = ratioOnly ? choice.aspectRatio : choice.pixelSize
    if (!size || size === 'auto') continue
    if (!ratioOnly && !validateImagePixelSize(size, profile).valid) continue
    if (size === source) return { ...params, ...choice }
    const [w, h] = size.split(/[:x]/).map(Number)
    if (!(w > 0 && h > 0) || (w - h) * (width - height) < 0) continue
    // 横竖方向使用相同的相对误差；有自动画幅时只允许边长对齐造成的误差。
    const error = Math.abs(width * h - height * w)
    if (
      autoRatio &&
      error > Math.max(w, h) * (profile.pixelRange?.edgeMultiple ?? 1)
    ) {
      continue
    }
    const distance = error / Math.max(width * h, height * w)
    // 同比例的档位按原图面积选近值，不依赖网关返回顺序。
    const areaDelta = ratioOnly ? 0 : Math.abs(w * h - width * height)
    if (distance > bestDistance) continue
    if (distance === bestDistance && areaDelta >= bestAreaDelta) continue
    best = { ...params, ...choice }
    bestDistance = distance
    bestAreaDelta = areaDelta
  }
  return best
}

export function isExperimentalPixelSize(
  rawSize: string,
  profile: ImageModelProfile
): boolean {
  const limit = profile.pixelRange?.experimentalAbovePixels
  if (!limit) return false
  const match = /^(\d+)\s*[xX×]\s*(\d+)$/.exec(rawSize.trim())
  if (!match) return false
  const width = Number(match[1])
  const height = Number(match[2])
  return (
    Number.isFinite(width) && Number.isFinite(height) && width * height > limit
  )
}

/** 张数超过精确像素上限时，只能发合法档位。空串表示用户已选的组合不兼容。 */
export function imageBatchTier(spec: ImageSizeSpec, params: ImageStudioParams) {
  const limits = spec.outputLimits
  const count = params.imageCount
  if (!limits || count <= 1 || count <= (limits.pixels ?? 0)) return
  if (params.sizeMode === 'pixels') return ''
  if (params.sizeTier && params.sizeTier !== 'auto') {
    return limits[params.sizeTier] >= count ? params.sizeTier : ''
  }
  if (limits[spec.defaultTier] >= count) return spec.defaultTier
  return spec.resolutionTiers.find((tier) => limits[tier] >= count) ?? ''
}

export function getActiveImageSize(
  profile: ImageModelProfile,
  params: ImageStudioParams
): string {
  const batchTier = imageBatchTier(profile.sizeSpec, params)
  if (batchTier !== undefined) return batchTier
  if (
    params.sizeMode === 'tier' &&
    !profile.resolutionTiers.length &&
    !profile.sizeSpec.aspectRatios.length
  ) {
    return ''
  }
  if (profile.supportsLayerDecomposition && params.layerDecomposition) {
    return params.layerSizeTier || profile.defaultLayerSizeTier
  }
  if (profile.sizeSpec.strategy === 'discrete_presets') {
    return params.pixelSize.trim() || profile.defaultPixelSize
  }
  if (params.sizeMode === 'tier') {
    return resolveSizeFromSpec(
      profile.sizeSpec,
      params.sizeTier || profile.defaultSizeTier,
      params.aspectRatio || profile.defaultAspectRatio
    )
  }
  const checked = validateImagePixelSize(params.pixelSize, profile)
  return checked.valid ? checked.normalized : params.pixelSize.trim()
}

function clampInteger(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, Math.round(value)))
}

function formatImageReferenceField(
  references: readonly string[]
): string | string[] | undefined {
  if (references.length === 0) return undefined
  if (references.length === 1) return references[0]
  return [...references]
}

function inferMimeTypeFromUrl(url: string): string {
  const cleanPath = url.split('?')[0]?.split('#')[0]?.toLowerCase() ?? ''
  if (cleanPath.endsWith('.jpg') || cleanPath.endsWith('.jpeg')) {
    return 'image/jpeg'
  }
  if (cleanPath.endsWith('.webp')) {
    return 'image/webp'
  }
  if (cleanPath.endsWith('.gif')) {
    return 'image/gif'
  }
  return 'image/png'
}

function buildGeminiReferencePart(reference: string): Record<string, unknown> {
  const dataUrlMatch = /^data:([^;,]+);base64,(.+)$/i.exec(reference.trim())
  if (dataUrlMatch) {
    return {
      inlineData: {
        mimeType: dataUrlMatch[1],
        data: dataUrlMatch[2],
      },
    }
  }
  return {
    fileData: {
      mimeType: inferMimeTypeFromUrl(reference),
      fileUri: reference.trim(),
    },
  }
}

/** 编辑不能使用 SVG；只在当前变体中选择可用的替代格式。 */
export function imageEditOutputFormat(
  profile: ImageModelProfile
): ImageOutputFormat | undefined {
  if (profile.defaultOutputFormat !== 'svg') return profile.defaultOutputFormat
  return profile.outputFormats.find((format) => format !== 'svg')
}

function resolveGeminiImageOutputFormat(
  profile: ImageModelProfile,
  params: ImageStudioParams,
  activeTask: GeminiImageTask
): ImageOutputFormat {
  if (activeTask === 'generate' && params.background === 'transparent') {
    return 'png'
  }
  if (profile.outputFormats.includes(params.outputFormat)) {
    return params.outputFormat
  }
  return profile.defaultOutputFormat
}

function buildGeminiImageResponseFormat(format: ImageOutputFormat): {
  image: { mimeType: 'IMAGE_PNG' | 'IMAGE_JPEG' }
} {
  return {
    image: {
      mimeType: format === 'jpeg' ? 'IMAGE_JPEG' : 'IMAGE_PNG',
    },
  }
}

export function parseGeminiResponseFormatMimeType(
  rawResponseFormat: unknown
): ImageOutputFormat | null {
  if (
    !rawResponseFormat ||
    typeof rawResponseFormat !== 'object' ||
    Array.isArray(rawResponseFormat)
  ) {
    return null
  }
  const rawImage = (rawResponseFormat as Record<string, unknown>).image
  if (!rawImage || typeof rawImage !== 'object' || Array.isArray(rawImage)) {
    return null
  }
  const imageRecord = rawImage as Record<string, unknown>
  const rawMime = imageRecord.mimeType ?? imageRecord.mime_type
  if (typeof rawMime !== 'string') {
    return null
  }
  const normalized = rawMime.trim().toLowerCase()
  if (
    normalized === 'image_jpeg' ||
    normalized === 'image/jpeg' ||
    normalized === 'jpeg'
  ) {
    return 'jpeg'
  }
  if (
    normalized === 'image_png' ||
    normalized === 'image/png' ||
    normalized === 'png'
  ) {
    return 'png'
  }
  return null
}

function compatibleImageFields(
  profile: ImageModelProfile,
  params: ImageStudioParams
): Record<string, unknown> {
  const fields: Record<string, unknown> = {
    n: clampInteger(params.imageCount, 1, profile.maxImageCount),
  }
  // 旧目录的 Gemini 原生格式选项不能直接套到兼容端点上。
  if (!profile.isGeminiImage || profile.useGeminiNative === false) {
    if (profile.qualityOptions.length) fields.quality = params.quality
    if (profile.outputFormats.length) fields.output_format = params.outputFormat
    if (profile.backgroundOptions.length) fields.background = params.background
    if (profile.complexityOptions.length) fields.complexity = params.complexity
  }
  if (
    profile.sizeSpec.strategy === 'tier_and_ratio' &&
    params.sizeMode === 'tier'
  ) {
    if (profile.resolutionTiers.length) fields.resolution = params.sizeTier
    if (profile.sizeSpec.aspectRatios.length) {
      fields.aspect_ratio = params.aspectRatio
    }
  } else {
    const size = getActiveImageSize(profile, params)
    fields.size =
      size === 'auto' && profile.isGeminiImage ? profile.defaultPixelSize : size
  }
  return fields
}

interface ImageRequestOptions {
  model: string
  prompt: string
  references: readonly string[]
  profile: ImageModelProfile
  params: ImageStudioParams
  useGeminiNative?: boolean
}

export function buildImageRequestPayload(
  options: ImageRequestOptions
): Record<string, unknown> {
  const { profile, params } = options
  const payload = buildImageBody(options)
  // 已提供控件却没有可编码的尺寸时保留空值供契约拒绝；无尺寸字段的变体仍省略。
  if (
    payload.size === '' &&
    !profile.sizeSpec.tierAsSize &&
    !(
      profile.sizeSpec.strategy === 'lookup_table' &&
      profile.resolutionTiers.length
    )
  ) {
    delete payload.size
  }
  // 所有兼容协议共用思考字段，避免各模型的提前返回分支漏传。
  if (profile.compatibleThinking) {
    payload.thinking_level = profile.thinkingLevelOptions.includes(
      params.thinkingLevel
    )
      ? params.thinkingLevel
      : profile.defaultThinkingLevel
  }
  return payload
}

function buildImageBody(options: ImageRequestOptions): Record<string, unknown> {
  const { model, prompt, references, profile, params, useGeminiNative } =
    options
  const trimmedPrompt = prompt.trim()

  if (profile.protocol === 'gemini-image') {
    const nativeMode = useGeminiNative ?? profile.useGeminiNative ?? true
    if (!nativeMode) {
      const imageField = formatImageReferenceField(references)
      return {
        model,
        prompt: trimmedPrompt,
        ...compatibleImageFields(profile, params),
        ...(imageField !== undefined ? { image: imageField } : {}),
      }
    }

    const activeTask: GeminiImageTask = profile.geminiImageTaskOptions.includes(
      params.geminiImageTask
    )
      ? params.geminiImageTask
      : profile.defaultGeminiImageTask

    const parts: Record<string, unknown>[] = []
    if (activeTask !== 'upscale' && trimmedPrompt) {
      parts.push({ text: trimmedPrompt })
    }
    for (const reference of references) {
      if (reference.trim()) {
        parts.push(buildGeminiReferencePart(reference))
      }
    }

    if (activeTask === 'upscale') {
      const allowedUpscaleTiers =
        profile.upscaleResolutionTiers.length > 0
          ? profile.upscaleResolutionTiers
          : ['2K', '4K', '8K']
      const upscaleTier = allowedUpscaleTiers.includes(params.sizeTier)
        ? params.sizeTier
        : allowedUpscaleTiers[0]
      const upscaleGenerationConfig: Record<string, unknown> = {
        responseModalities: ['IMAGE'],
        imageConfig: {
          task: 'UPSCALE',
          imageSize: upscaleTier,
        },
      }
      if (profile.outputFormats.length > 0) {
        const effectiveFormat = resolveGeminiImageOutputFormat(
          profile,
          params,
          activeTask
        )
        upscaleGenerationConfig.responseFormat =
          buildGeminiImageResponseFormat(effectiveFormat)
      }
      return {
        contents: [
          {
            role: 'user',
            parts,
          },
        ],
        generationConfig: upscaleGenerationConfig,
      }
    }

    const safeTier = profile.resolutionTiers.includes(params.sizeTier)
      ? params.sizeTier
      : profile.defaultSizeTier
    const safeRatio = profile.sizeSpec.aspectRatios.includes(params.aspectRatio)
      ? params.aspectRatio
      : profile.defaultAspectRatio

    const imageConfig: Record<string, unknown> = {
      ...(activeTask === 'svg_layering' && { task: 'SVG_LAYERING' }),
      ...(safeTier && { imageSize: safeTier }),
    }
    if (safeRatio !== 'auto') {
      imageConfig.aspectRatio = safeRatio
    }
    if (
      activeTask === 'generate' &&
      profile.backgroundOptions.length > 0 &&
      params.background !== 'auto'
    ) {
      imageConfig.background =
        params.background === 'transparent' ? 'TRANSPARENT' : 'OPAQUE'
    }

    const effectiveResponseModalities = profile.supportsGeminiResponseModalities
      ? params.geminiResponseModalities
      : profile.defaultGeminiResponseModalities
    const responseModalities =
      activeTask === 'svg_layering' ||
      effectiveResponseModalities !== 'image-only'
        ? ['TEXT', 'IMAGE']
        : ['IMAGE']

    const generationConfig: Record<string, unknown> = {
      responseModalities,
      imageConfig,
    }
    if (activeTask !== 'svg_layering' && profile.outputFormats.length > 0) {
      const effectiveFormat = resolveGeminiImageOutputFormat(
        profile,
        params,
        activeTask
      )
      generationConfig.responseFormat =
        buildGeminiImageResponseFormat(effectiveFormat)
    }

    const thinkingConfig: Record<string, unknown> = {}
    if (profile.thinkingLevelOptions.length > 0) {
      thinkingConfig.thinkingLevel = profile.thinkingLevelOptions.includes(
        params.thinkingLevel
      )
        ? params.thinkingLevel
        : profile.defaultThinkingLevel
    }
    if (profile.supportsIncludeThoughts && params.includeThoughts) {
      thinkingConfig.includeThoughts = true
    }
    if (Object.keys(thinkingConfig).length > 0) {
      generationConfig.thinkingConfig = thinkingConfig
    }

    const payload: Record<string, unknown> = {
      contents: [
        {
          role: 'user',
          parts,
        },
      ],
      generationConfig,
    }

    if (activeTask === 'generate') {
      const webSearchOn = profile.supportsWebSearch && params.webSearch
      const imageSearchOn = profile.supportsImageSearch && params.imageSearch
      if (imageSearchOn) {
        const searchTypes: Record<string, Record<string, never>> = {
          imageSearch: {},
        }
        if (webSearchOn) {
          searchTypes.webSearch = {}
        }
        payload.tools = [{ googleSearch: { searchTypes } }]
      } else if (webSearchOn) {
        payload.tools = [{ googleSearch: {} }]
      }
    }

    return payload
  }

  if (profile.protocol === 'gpt-image') {
    let effectiveFormat: ImageOutputFormat = profile.defaultOutputFormat
    if (params.outputFormat === 'svg' && references.length > 0) {
      effectiveFormat =
        imageEditOutputFormat(profile) ?? profile.defaultOutputFormat
    } else if (profile.outputFormats.includes(params.outputFormat)) {
      effectiveFormat = params.outputFormat
    }
    const isSvg = effectiveFormat === 'svg'
    const isGif = effectiveFormat === 'gif'
    const supportsTransparency =
      effectiveFormat === 'png' || effectiveFormat === 'webp'
    const effectiveBackground: ImageBackgroundMode =
      params.background === 'transparent' && !supportsTransparency
        ? profile.defaultBackground
        : params.background
    const canCompress =
      profile.supportsOutputCompression &&
      (effectiveFormat === 'jpeg' || effectiveFormat === 'webp')
    const canStream = profile.supportsStream && !isGif && !isSvg
    const canAsync = !isGif && !isSvg

    const payload: Record<string, unknown> = {
      model,
      prompt: trimmedPrompt,
    }

    if (references.length > 0) {
      payload.images = references.map((url) => ({ image_url: url }))
    }

    payload.size = getActiveImageSize(profile, params)
    if (profile.qualityOptions.length > 0) {
      payload.quality = profile.qualityOptions.includes(params.quality)
        ? params.quality
        : profile.defaultQuality
    }

    if (profile.complexityOptions.length > 0) {
      payload.complexity = profile.complexityOptions.includes(params.complexity)
        ? params.complexity
        : profile.defaultComplexity
    }

    payload.n = isSvg
      ? 1
      : clampInteger(params.imageCount, 1, profile.maxImageCount)
    if (profile.backgroundOptions.length) {
      payload.background = effectiveBackground
    }
    if (profile.outputFormats.length) payload.output_format = effectiveFormat

    if (canCompress) {
      payload.output_compression = clampInteger(
        params.outputCompression,
        0,
        100
      )
    }

    if (profile.supportsGifOptions && isGif) {
      payload.frame_count = clampInteger(params.frameCount, 2, 16)
      payload.frame_duration_ms =
        Math.round(clampInteger(params.frameDurationMs, 20, 2000) / 10) * 10
    }

    if (references.length > 0 && profile.inputFidelityOptions.length > 0) {
      payload.input_fidelity = profile.inputFidelityOptions.includes(
        params.inputFidelity
      )
        ? params.inputFidelity
        : profile.defaultInputFidelity
    }

    if (profile.moderationOptions.length > 0) {
      payload.moderation = profile.moderationOptions.includes(params.moderation)
        ? params.moderation
        : profile.defaultModeration
    }

    if (canAsync && params.asyncTask) {
      payload.async = true
    } else if (canStream && params.stream) {
      payload.stream = true
      if (profile.maxPartialImages > 0) {
        payload.partial_images = clampInteger(
          params.partialImages,
          0,
          profile.maxPartialImages
        )
      }
    }

    return payload
  }

  if (profile.protocol === 'midjourney') {
    const cleanedRefs = references.map((item) => item.trim()).filter(Boolean)
    const safeRatio = profile.sizeSpec.aspectRatios.includes(params.aspectRatio)
      ? params.aspectRatio
      : profile.defaultAspectRatio
    const payload: Record<string, unknown> = {
      model,
      prompt: trimmedPrompt,
      n: 1,
    }
    if (profile.midjourneySyncGrid) {
      // An explicit prompt ratio must not compete with the form default.
      if (
        profile.sizeSpec.aspectRatios.length &&
        !/(?:^|\s)--(?:ar|aspect)\b/i.test(trimmedPrompt)
      ) {
        payload.size = safeRatio
      }
      if (cleanedRefs.length > 0) payload.image = cleanedRefs[0]
      return payload
    }
    if (safeRatio !== 'auto') {
      payload.aspect_ratio = safeRatio
    }
    if (profile.resolutionTiers.length > 0) {
      payload.resolution = profile.resolutionTiers.includes(params.sizeTier)
        ? params.sizeTier
        : profile.defaultSizeTier
    }
    if (profile.family === 'midjourney-niji-8') {
      if (cleanedRefs.length) payload.input_images = cleanedRefs
      const sref = params.styleReferenceUrls
        ?.trim()
        .split(/\s+/)
        .filter(Boolean)
      if (sref?.length) payload.sref = sref
      if (params.nijiStyle?.trim()) payload.style = params.nijiStyle.trim()
    } else if (cleanedRefs.length > 0) {
      payload.images = cleanedRefs
    }
    if (profile.supportsResponseFormat) {
      payload.response_format = params.responseFormat
    }
    if (profile.supportsAsync !== false && params.asyncTask) {
      payload.async = true
    }
    return payload
  }

  if (profile.protocol === 'flux') {
    const cleanedRefs = references.map((item) => item.trim()).filter(Boolean)
    const safeRatio = profile.sizeSpec.aspectRatios.includes(params.aspectRatio)
      ? params.aspectRatio
      : profile.defaultAspectRatio
    if (profile.family === 'flux-3-image') {
      const safeTier = profile.resolutionTiers.includes(params.sizeTier)
        ? params.sizeTier
        : profile.defaultSizeTier
      return {
        model,
        prompt: trimmedPrompt,
        ...(safeTier && { resolution: safeTier }),
        ...(profile.sizeSpec.aspectRatios.length > 0 && {
          aspect_ratio: safeRatio,
        }),
        n: 1,
        ...(params.asyncTask ? { async: true } : {}),
      }
    }
    const payload: Record<string, unknown> = {
      model,
      prompt: trimmedPrompt,
      ...(profile.sizeSpec.aspectRatios.length > 0 && { size: safeRatio }),
      n: 1,
    }
    if (cleanedRefs.length === 1) {
      payload.image = cleanedRefs[0]
    } else if (cleanedRefs.length > 1) {
      payload.images = cleanedRefs
    }
    if (profile.supportsResponseFormat) {
      payload.response_format = params.responseFormat
    }
    if (params.asyncTask) {
      payload.async = true
    }
    return payload
  }

  if (profile.protocol === 'moss-image') {
    return {
      model,
      prompt: trimmedPrompt,
      size: getActiveImageSize(profile, params),
      n: 1,
      prompt_enhance: params.promptEnhance,
    }
  }

  if (profile.protocol === 'xai-image') {
    const payload: Record<string, unknown> = {
      model,
      prompt: trimmedPrompt,
    }

    const cleanedRefs = references.map((item) => item.trim()).filter(Boolean)
    if (cleanedRefs.length === 1) {
      payload.image = { url: cleanedRefs[0], type: 'image_url' }
    } else if (cleanedRefs.length > 1) {
      payload.images = cleanedRefs.map((url) => ({
        url,
        type: 'image_url',
      }))
    }

    if (profile.resolutionTiers.length > 0) {
      payload.resolution = profile.resolutionTiers.includes(params.sizeTier)
        ? params.sizeTier
        : profile.defaultSizeTier
    }

    if (profile.sizeSpec.aspectRatios.length > 0) {
      const safeRatio = profile.sizeSpec.aspectRatios.includes(
        params.aspectRatio
      )
        ? params.aspectRatio
        : profile.defaultAspectRatio
      if (safeRatio !== 'auto') {
        payload.aspect_ratio = safeRatio
      }
    }

    if (profile.qualityOptions.length > 0) {
      payload.quality = profile.qualityOptions.includes(params.quality)
        ? params.quality
        : profile.defaultQuality
    }

    payload.n = clampInteger(params.imageCount, 1, profile.maxImageCount)
    if (profile.supportsResponseFormat) {
      payload.response_format = params.responseFormat
    }
    if (params.asyncTask) {
      payload.async = true
    }

    return payload
  }

  const imageField = formatImageReferenceField(references)

  if (profile.protocol === 'openai-legacy') {
    if (profile.family === 'openai-dall-e-3') {
      return {
        model,
        prompt: trimmedPrompt,
        size: getActiveImageSize(profile, params),
        ...(profile.qualityOptions.length > 0 && {
          quality: profile.qualityOptions.includes(params.quality)
            ? params.quality
            : profile.defaultQuality,
        }),
        style: profile.styleOptions.includes(params.style)
          ? params.style
          : profile.defaultStyle,
        n: 1,
        response_format: params.responseFormat,
        ...(params.asyncTask ? { async: true } : {}),
      }
    }
    return {
      model,
      prompt: trimmedPrompt,
      ...compatibleImageFields(profile, params),
      ...(imageField !== undefined ? { image: imageField } : {}),
      ...(params.asyncTask ? { async: true } : {}),
    }
  }

  const layerMode =
    profile.supportsLayerDecomposition && params.layerDecomposition
  const payload: Record<string, unknown> = {
    model,
  }

  if (!layerMode || trimmedPrompt) {
    payload.prompt = trimmedPrompt
  }

  if (profile.seedreamTransfer) {
    payload.n = layerMode
      ? 1
      : clampInteger(params.imageCount, 1, profile.maxImageCount)
  }
  if (imageField !== undefined) {
    if (profile.seedreamTransfer && Array.isArray(imageField)) {
      payload.images = imageField
    } else {
      payload.image = imageField
    }
  }

  if (layerMode) {
    payload.layer_decomposition = true
    if (profile.supportsLayerDecompositionOptions) {
      payload.layer_decomposition_options = {
        max_images: clampInteger(params.layerMaxImages, 2, profile.maxLayers),
        ...(profile.supportsLayerTextRecognition && {
          text_recognition: params.layerTextRecognition,
        }),
      }
    }
  }

  payload.size = getActiveImageSize(profile, params)

  if (profile.outputFormats.length > 0) {
    payload.output_format = params.outputFormat
  }

  if (profile.backgroundOptions.length > 0 && !layerMode) {
    payload.background = params.background
  }

  if (profile.optimizePromptModes.length > 1 && !layerMode) {
    payload.optimize_prompt_options = {
      mode: params.optimizePromptMode,
    }
  }

  if (profile.supportsResponseFormat) {
    payload.response_format = params.responseFormat
  }

  if (profile.supportsSequentialGeneration && !layerMode) {
    payload.sequential_image_generation = params.sequentialGeneration
    if (params.sequentialGeneration === 'auto') {
      const maxAllowed = Math.max(1, 15 - references.length)
      payload.sequential_image_generation_options = {
        max_images: clampInteger(params.sequentialMaxImages, 1, maxAllowed),
      }
    }
  }

  if (!layerMode && params.asyncTask) {
    payload.async = true
  } else if (profile.supportsStream && !layerMode && params.stream) {
    payload.stream = true
  }

  if (profile.supportsWebSearch && params.webSearch && !layerMode) {
    payload.tools = [{ type: 'web_search' }]
  }

  // 旧线路默认关闭；混合线路未选时不传，不能把显式 false 当作省略。
  if (
    profile.supportsWatermark &&
    (!profile.omitDefaultWatermark || params.watermark !== undefined)
  ) {
    payload.watermark = params.watermark ?? false
  }

  if (profile.supportsSafetyIdentifier && params.safetyIdentifier.trim()) {
    payload.safety_identifier = params.safetyIdentifier.trim().slice(0, 64)
  }

  return payload
}

export function isImageReference(value: unknown, allowData: boolean): boolean {
  if (typeof value !== 'string') return false
  if (allowData && /^data:image\/[\w.+-]+;base64,[a-z0-9+/]+=*$/i.test(value)) {
    return true
  }
  return /^https:\/\//i.test(value) && URL.canParse(value)
}

export function midjourneyParameterError(
  payload: Record<string, unknown>,
  profile: ImageModelProfile
): string | undefined {
  const prompt = extractPromptFromImagePayload(payload)
  if (prompt && [...prompt].length > profile.maxPromptLength) {
    return `prompt (1–${profile.maxPromptLength})`
  }
  const grid = profile.midjourneySyncGrid
  if (!grid && profile.family !== 'midjourney-niji-8') return
  if (payload.model !== (profile.publicModel ?? profile.family)) return 'model'
  if (typeof payload.prompt !== 'string' || !payload.prompt.trim()) {
    return `prompt (1–${profile.maxPromptLength})`
  }
  if (!grid && /--(?:cref|oref)\b/i.test(payload.prompt)) {
    return 'prompt: --cref / --oref'
  }
  for (const [key, value] of Object.entries(payload)) {
    if (key === 'model' || key === 'prompt') continue
    if (key === 'thinking_level' && profile.compatibleThinking) {
      if (!profile.thinkingLevelOptions.some((level) => level === value)) {
        return key
      }
      continue
    }
    if (key === 'n') {
      if (value !== 1) return 'n = 1'
    } else if (key === 'async' || key === 'stream') {
      if (value !== false) return key
    } else if (key === (grid ? 'size' : 'aspect_ratio')) {
      if (!profile.sizeSpec.aspectRatios.some((ratio) => ratio === value)) {
        return `${key} (${profile.sizeSpec.aspectRatios.join(' / ')})`
      }
    } else if (grid && key === 'image') {
      if (!isImageReference(value, true)) return 'image: HTTPS / data:image'
    } else if (!grid && (key === 'input_images' || key === 'sref')) {
      const max =
        key === 'sref' ? profile.maxStyleReferences : profile.maxReferences
      if (!Array.isArray(value) || value.length > (max ?? 0)) {
        return `${key} ≤ ${max}`
      }
      if (value.some((url) => !isImageReference(url, key !== 'sref'))) {
        return key
      }
    } else if (!grid && key === 'style') {
      if (typeof value !== 'string') return key
    } else if (!grid && key === 'response_format') {
      if (value !== 'url' && value !== 'b64_json') return key
    } else {
      return key
    }
  }
}

function flux3ParameterError(
  payload: Record<string, unknown>,
  profile: ImageModelProfile
): string | undefined {
  if (typeof payload.model !== 'string' || !payload.model.trim()) return 'model'
  if (
    typeof payload.prompt !== 'string' ||
    !payload.prompt.trim() ||
    [...payload.prompt].length > profile.maxPromptLength
  ) {
    return `prompt (1–${profile.maxPromptLength})`
  }
  const ratios = profile.sizeSpec.aspectRatios
  const ratio = payload.aspect_ratio ?? payload.aspectRatio ?? payload.ratio
  for (const [key, value] of Object.entries(payload)) {
    switch (key) {
      case 'model':
      case 'prompt':
        break
      case 'thinking_level':
        if (
          !profile.compatibleThinking ||
          !profile.thinkingLevelOptions.some((level) => level === value)
        ) {
          return key
        }
        break
      case 'resolution':
        if (
          !profile.resolutionTiers.some(
            (tier) => value === tier || value === tier.toUpperCase()
          )
        ) {
          return `resolution (${profile.resolutionTiers.join(' / ')})`
        }
        break
      case 'aspect_ratio':
      case 'aspectRatio':
      case 'ratio':
        if (value !== ratio || !ratios.some((choice) => choice === value)) {
          return `${key} (${ratios.join(' / ')})`
        }
        break
      case 'n':
        if (value !== 1) return 'n = 1'
        break
      case 'async':
        if (typeof value !== 'boolean') return 'async (boolean)'
        break
      case 'response_format':
        if (value !== 'url') return 'response_format'
        break
      case 'stream':
        if (value !== false) return 'stream'
        break
      default:
        return key
    }
  }
}

export type ParsedJsonPayloadResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; errorKey: string; error?: string }

export function parseEditedJsonPayload(
  rawJson: string,
  imageProfile?: ImageModelProfile
): ParsedJsonPayloadResult {
  const trimmed = rawJson.trim()
  if (!trimmed) {
    return { ok: false, errorKey: 'Request body must be a valid JSON object.' }
  }
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        ok: false,
        errorKey: 'Request body must be a valid JSON object.',
      }
    }
    const value = parsed as Record<string, unknown>
    if (imageProfile) {
      const error =
        imageProfile.family === 'flux-3-image'
          ? flux3ParameterError(value, imageProfile)
          : midjourneyParameterError(value, imageProfile)
      if (error !== undefined) {
        return {
          ok: false,
          errorKey: 'Invalid request parameters: {{error}}',
          error,
        }
      }
    }
    return { ok: true, value }
  } catch {
    return { ok: false, errorKey: 'Invalid JSON syntax.' }
  }
}

export function extractReferencesFromPayload(
  payload: Record<string, unknown>
): string[] | undefined {
  if (Array.isArray(payload.contents)) {
    const urls: string[] = []
    for (const content of payload.contents) {
      if (!content || typeof content !== 'object' || Array.isArray(content)) {
        continue
      }
      const parts = (content as Record<string, unknown>).parts
      if (!Array.isArray(parts)) continue
      for (const part of parts) {
        if (!part || typeof part !== 'object' || Array.isArray(part)) continue
        const entry = part as Record<string, unknown>
        const inlineData = (entry.inlineData ?? entry.inline_data) as
          | Record<string, unknown>
          | undefined
        if (
          inlineData &&
          typeof inlineData === 'object' &&
          typeof inlineData.data === 'string' &&
          inlineData.data.trim()
        ) {
          const mimeType =
            typeof (inlineData.mimeType ?? inlineData.mime_type) === 'string' &&
            String(inlineData.mimeType ?? inlineData.mime_type).trim()
              ? String(inlineData.mimeType ?? inlineData.mime_type).trim()
              : 'image/png'
          urls.push(`data:${mimeType};base64,${inlineData.data.trim()}`)
          continue
        }
        const fileData = (entry.fileData ?? entry.file_data) as
          | Record<string, unknown>
          | undefined
        if (fileData && typeof fileData === 'object') {
          const fileUri = fileData.fileUri ?? fileData.file_uri
          if (typeof fileUri === 'string' && fileUri.trim()) {
            urls.push(fileUri.trim())
          }
        }
      }
    }
    return urls
  }
  const refs = imageReferenceValues(payload)
  if (!refs) return undefined
  const urls: string[] = []
  for (const item of refs) {
    let value = item
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const entry = item as Record<string, unknown>
      value = entry.url ?? entry.image_url
    }
    if (typeof value === 'string' && value.trim()) urls.push(value.trim())
  }
  return urls
}

export function extractPromptFromImagePayload(
  payload: Record<string, unknown>
): string | undefined {
  if (typeof payload.prompt === 'string') {
    return payload.prompt
  }
  if (Array.isArray(payload.contents)) {
    const texts: string[] = []
    for (const content of payload.contents) {
      if (!content || typeof content !== 'object' || Array.isArray(content)) {
        continue
      }
      const parts = (content as Record<string, unknown>).parts
      if (!Array.isArray(parts)) continue
      for (const part of parts) {
        if (!part || typeof part !== 'object' || Array.isArray(part)) continue
        const text = (part as Record<string, unknown>).text
        if (typeof text === 'string' && text.trim()) {
          texts.push(text)
        }
      }
    }
    return texts.join('\n')
  }
  return undefined
}

/** Gemini 原生请求可写 512；只映射到当前线路已声明的档位，不替换原始请求。 */
export function resolveGeminiImageTier(
  profile: ImageModelProfile,
  value: unknown
): string | undefined {
  if (typeof value !== 'string') return undefined
  const key = value.trim().toLowerCase()
  const tiers = profile.resolutionTiers
  return (
    tiers.find((tier) => tier.toLowerCase() === key) ??
    (key === '512'
      ? tiers.find((tier) => tier.toLowerCase() === '512px')
      : undefined)
  )
}

export function syncImageParamsFromJson(
  payload: Record<string, unknown>,
  profile: ImageModelProfile,
  current: ImageStudioParams
): ImageStudioParams {
  const compatibleLevel =
    profile.compatibleThinking && typeof payload.thinking_level === 'string'
      ? payload.thinking_level.trim().toLowerCase()
      : undefined
  const thinkingLevel = profile.thinkingLevelOptions.find(
    (choice) => choice === compatibleLevel
  )
  if (profile.family === 'midjourney-niji-8' || profile.midjourneySyncGrid) {
    const ratio = profile.midjourneySyncGrid
      ? payload.size
      : payload.aspect_ratio
    return {
      ...createDefaultImageParams(profile),
      thinkingLevel: thinkingLevel ?? profile.defaultThinkingLevel,
      aspectRatio:
        profile.sizeSpec.aspectRatios.find((choice) => choice === ratio) ??
        profile.defaultAspectRatio,
      nijiStyle: typeof payload.style === 'string' ? payload.style : '',
      styleReferenceUrls: Array.isArray(payload.sref)
        ? payload.sref.join('\n')
        : '',
      responseFormat:
        payload.response_format === 'b64_json' ? 'b64_json' : 'url',
    }
  }
  if (profile.family === 'flux-3-image') {
    const ratio = payload.aspect_ratio ?? payload.aspectRatio ?? payload.ratio
    return {
      ...createDefaultImageParams(profile),
      thinkingLevel: thinkingLevel ?? profile.defaultThinkingLevel,
      sizeTier:
        profile.resolutionTiers.find(
          (tier) =>
            payload.resolution === tier ||
            payload.resolution === tier.toUpperCase()
        ) ?? profile.defaultSizeTier,
      aspectRatio:
        profile.sizeSpec.aspectRatios.find((choice) => choice === ratio) ??
        profile.defaultAspectRatio,
      asyncTask: payload.async === true,
    }
  }
  const next: ImageStudioParams = profile.seedreamTransfer
    ? createDefaultImageParams(profile)
    : { ...current }

  if (profile.protocol === 'gemini-image') {
    if (!profile.supportsGeminiResponseModalities) {
      next.geminiResponseModalities = profile.defaultGeminiResponseModalities
    }
    if (!profile.supportsIncludeThoughts) {
      next.includeThoughts = false
    }
    const rawGenConfig = (payload.generationConfig ??
      payload.generation_config) as Record<string, unknown> | undefined
    if (
      rawGenConfig &&
      typeof rawGenConfig === 'object' &&
      !Array.isArray(rawGenConfig)
    ) {
      const rawModalities =
        rawGenConfig.responseModalities ?? rawGenConfig.response_modalities
      if (
        profile.supportsGeminiResponseModalities &&
        Array.isArray(rawModalities)
      ) {
        const normalized = new Set(
          rawModalities
            .filter((item): item is string => typeof item === 'string')
            .map((item) => item.toUpperCase())
        )
        next.geminiResponseModalities =
          normalized.has('IMAGE') && !normalized.has('TEXT')
            ? 'image-only'
            : 'text-and-image'
      }
      const rawImageConfig = (rawGenConfig.imageConfig ??
        rawGenConfig.image_config) as Record<string, unknown> | undefined
      if (
        rawImageConfig &&
        typeof rawImageConfig === 'object' &&
        !Array.isArray(rawImageConfig)
      ) {
        const rawTask = rawImageConfig.task
        if (
          typeof rawTask === 'string' &&
          profile.geminiImageTaskOptions.length > 0
        ) {
          const normalizedTask = rawTask.trim().toUpperCase()
          if (
            normalizedTask === 'UPSCALE' &&
            profile.geminiImageTaskOptions.includes('upscale')
          ) {
            next.geminiImageTask = 'upscale'
          } else if (
            normalizedTask === 'SVG_LAYERING' &&
            profile.geminiImageTaskOptions.includes('svg_layering')
          ) {
            next.geminiImageTask = 'svg_layering'
          } else {
            next.geminiImageTask = profile.defaultGeminiImageTask
          }
        } else if (!('task' in rawImageConfig)) {
          next.geminiImageTask = profile.defaultGeminiImageTask
        }
        const matchedTier = resolveGeminiImageTier(
          profile,
          rawImageConfig.imageSize ?? rawImageConfig.image_size
        )
        if (matchedTier) {
          next.sizeMode = 'tier'
          next.sizeTier = matchedTier
        }
        if (
          next.geminiImageTask === 'upscale' &&
          profile.upscaleResolutionTiers.length > 0 &&
          !profile.upscaleResolutionTiers.includes(next.sizeTier)
        ) {
          next.sizeTier = profile.upscaleResolutionTiers[0]
        }
        const rawRatio =
          rawImageConfig.aspectRatio ?? rawImageConfig.aspect_ratio
        if (
          typeof rawRatio === 'string' &&
          profile.sizeSpec.aspectRatios.includes(rawRatio as ImageAspectRatio)
        ) {
          next.aspectRatio = rawRatio as ImageAspectRatio
        } else if (
          !('aspectRatio' in rawImageConfig) &&
          !('aspect_ratio' in rawImageConfig)
        ) {
          next.aspectRatio = profile.defaultAspectRatio
        }
        if (profile.backgroundOptions.length > 0) {
          const rawBackground = rawImageConfig.background
          if (typeof rawBackground === 'string') {
            const normalizedBackground = rawBackground.trim().toLowerCase()
            if (
              (normalizedBackground === 'auto' ||
                normalizedBackground === 'transparent' ||
                normalizedBackground === 'opaque') &&
              profile.backgroundOptions.includes(normalizedBackground)
            ) {
              next.background = normalizedBackground
            }
          } else if (!('background' in rawImageConfig)) {
            next.background = profile.defaultBackground
          }
        }
      }
      if (profile.outputFormats.length > 0) {
        const rawResponseFormat =
          rawGenConfig.responseFormat ?? rawGenConfig.response_format
        const parsedFormat =
          parseGeminiResponseFormatMimeType(rawResponseFormat)
        if (parsedFormat && profile.outputFormats.includes(parsedFormat)) {
          next.outputFormat = parsedFormat
        } else if (
          rawResponseFormat === undefined ||
          rawResponseFormat === null
        ) {
          next.outputFormat = profile.defaultOutputFormat
        }
        if (next.background === 'transparent' && next.outputFormat === 'jpeg') {
          next.outputFormat = 'png'
        }
      }
      const rawThinking = (rawGenConfig.thinkingConfig ??
        rawGenConfig.thinking_config) as Record<string, unknown> | undefined
      if (
        rawThinking &&
        typeof rawThinking === 'object' &&
        !Array.isArray(rawThinking)
      ) {
        const rawLevel = rawThinking.thinkingLevel ?? rawThinking.thinking_level
        if (typeof rawLevel === 'string') {
          const normalizedLevel = rawLevel
            .trim()
            .toLowerCase() as GeminiThinkingLevel
          if (profile.thinkingLevelOptions.includes(normalizedLevel)) {
            next.thinkingLevel = normalizedLevel
          }
        }
        const rawInclude =
          rawThinking.includeThoughts ?? rawThinking.include_thoughts
        if (
          profile.supportsIncludeThoughts &&
          typeof rawInclude === 'boolean'
        ) {
          next.includeThoughts = rawInclude
        }
      }
    }
    if (Array.isArray(payload.tools)) {
      let hasWebSearch = false
      let hasImageSearch = false
      for (const tool of payload.tools) {
        if (!tool || typeof tool !== 'object' || Array.isArray(tool)) continue
        const entry = tool as Record<string, unknown>
        const googleSearch = entry.googleSearch ?? entry.google_search
        if (googleSearch !== undefined) {
          if (
            googleSearch &&
            typeof googleSearch === 'object' &&
            !Array.isArray(googleSearch)
          ) {
            const searchTypes = ((googleSearch as Record<string, unknown>)
              .searchTypes ??
              (googleSearch as Record<string, unknown>).search_types) as
              | Record<string, unknown>
              | undefined
            if (
              searchTypes &&
              typeof searchTypes === 'object' &&
              !Array.isArray(searchTypes)
            ) {
              if ('webSearch' in searchTypes || 'web_search' in searchTypes) {
                hasWebSearch = true
              }
              if (
                'imageSearch' in searchTypes ||
                'image_search' in searchTypes
              ) {
                hasImageSearch = true
              }
            } else {
              hasWebSearch = true
            }
          } else {
            hasWebSearch = true
          }
        }
      }
      next.webSearch = profile.supportsWebSearch && hasWebSearch
      next.imageSearch = profile.supportsImageSearch && hasImageSearch
    } else if ('tools' in payload || 'generationConfig' in payload) {
      next.webSearch = false
      next.imageSearch = false
    }
  }

  if (profile.protocol === 'seedream' && profile.supportsWebSearch) {
    if (Array.isArray(payload.tools)) {
      next.webSearch = payload.tools.some(
        (tool) =>
          tool &&
          typeof tool === 'object' &&
          !Array.isArray(tool) &&
          (tool as Record<string, unknown>).type === 'web_search'
      )
    } else {
      next.webSearch = false
    }
  }

  if (
    profile.supportsLayerDecomposition &&
    typeof payload.layer_decomposition === 'boolean'
  ) {
    next.layerDecomposition = payload.layer_decomposition
  }

  if (
    profile.supportsLayerDecompositionOptions &&
    payload.layer_decomposition_options &&
    typeof payload.layer_decomposition_options === 'object' &&
    !Array.isArray(payload.layer_decomposition_options)
  ) {
    const layerOpts = payload.layer_decomposition_options as Record<
      string,
      unknown
    >
    if (typeof layerOpts.max_images === 'number') {
      next.layerMaxImages = clampInteger(
        layerOpts.max_images,
        2,
        profile.maxLayers
      )
    }
    if (
      profile.supportsLayerTextRecognition &&
      typeof layerOpts.text_recognition === 'boolean'
    ) {
      next.layerTextRecognition = layerOpts.text_recognition
    }
  }

  if (thinkingLevel) next.thinkingLevel = thinkingLevel
  if (
    profile.sizeSpec.strategy === 'tier_and_ratio' ||
    profile.protocol === 'xai-image' ||
    profile.protocol === 'midjourney' ||
    profile.protocol === 'flux'
  ) {
    if (
      profile.resolutionTiers.length > 0 &&
      (typeof payload.resolution === 'string' ||
        typeof payload.resolution === 'number')
    ) {
      const normalizedRes = String(payload.resolution).trim().toLowerCase()
      const matchedTier = profile.resolutionTiers.find(
        (tier) => tier.toLowerCase() === normalizedRes
      )
      if (matchedTier) {
        next.sizeMode = 'tier'
        next.sizeTier = matchedTier
      }
    }
    if (
      typeof payload.aspect_ratio === 'string' &&
      profile.sizeSpec.aspectRatios.includes(
        payload.aspect_ratio as ImageAspectRatio
      )
    ) {
      next.aspectRatio = payload.aspect_ratio as ImageAspectRatio
    } else if (
      profile.family === 'flux-2-pro' &&
      typeof payload.size === 'string' &&
      profile.sizeSpec.aspectRatios.includes(payload.size as ImageAspectRatio)
    ) {
      next.aspectRatio = payload.size as ImageAspectRatio
    } else if (
      profile.protocol === 'xai-image' &&
      !('aspect_ratio' in payload)
    ) {
      next.aspectRatio = profile.defaultAspectRatio
    }
  }

  if (
    profile.supportsPromptEnhance &&
    typeof payload.prompt_enhance === 'boolean'
  ) {
    next.promptEnhance = payload.prompt_enhance
  }

  if (typeof payload.size === 'string' && payload.size.trim()) {
    const rawSize = payload.size.trim()
    const tier = profile.resolutionTiers.find(
      (value) => value.toLowerCase() === rawSize.toLowerCase()
    )
    if (profile.supportsLayerDecomposition && next.layerDecomposition) {
      if (tier && profile.layerResolutionTiers.includes(tier)) {
        next.layerSizeTier = tier
      } else if (
        profile.layerResolutionTiers.includes(rawSize) ||
        (profile.sizeSpec.tierAsSize &&
          validateImagePixelSize(rawSize, profile).valid)
      ) {
        next.layerSizeTier = rawSize
      }
    } else if (profile.sizeSpec.strategy === 'discrete_presets') {
      const matchedPreset = profile.sizePresets.find(
        (item) => item.value.toLowerCase() === rawSize.toLowerCase()
      )
      if (matchedPreset) {
        next.sizeMode = 'pixels'
        next.pixelSize = matchedPreset.value
      }
    } else if (tier) {
      next.sizeMode = 'tier'
      next.sizeTier = tier
      if (next.sizeTier !== 'auto') {
        next.pixelSize = resolveSizeFromSpec(
          profile.sizeSpec,
          next.sizeTier,
          next.aspectRatio
        )
      }
    } else {
      const matchedTierRatio = resolveTierRatioFromPixelSize(
        rawSize,
        profile.sizeSpec
      )
      if (matchedTierRatio) {
        next.sizeMode = 'tier'
        next.sizeTier = matchedTierRatio.sizeTier
        next.aspectRatio = matchedTierRatio.aspectRatio
        if (matchedTierRatio.sizeTier !== 'auto') {
          next.pixelSize = resolveSizeFromSpec(
            profile.sizeSpec,
            matchedTierRatio.sizeTier,
            matchedTierRatio.aspectRatio
          )
        }
      } else if (profile.sizeSpec.supportsCustomPixels) {
        next.sizeMode = 'pixels'
        next.pixelSize = rawSize
      }
    }
  }

  if (
    typeof payload.output_format === 'string' &&
    profile.outputFormats.includes(payload.output_format as ImageOutputFormat)
  ) {
    next.outputFormat = payload.output_format as ImageOutputFormat
  }

  if (
    profile.supportsOutputCompression &&
    typeof payload.output_compression === 'number'
  ) {
    next.outputCompression = clampInteger(payload.output_compression, 0, 100)
  }

  if (
    typeof payload.background === 'string' &&
    profile.backgroundOptions.includes(
      payload.background as ImageBackgroundMode
    )
  ) {
    next.background = payload.background as ImageBackgroundMode
  }

  if (
    typeof payload.moderation === 'string' &&
    profile.moderationOptions.includes(
      payload.moderation as ImageModerationMode
    )
  ) {
    next.moderation = payload.moderation as ImageModerationMode
  }

  if (
    typeof payload.complexity === 'string' &&
    profile.complexityOptions.includes(payload.complexity as ImageComplexity)
  ) {
    next.complexity = payload.complexity as ImageComplexity
  }

  if (
    typeof payload.input_fidelity === 'string' &&
    profile.inputFidelityOptions.includes(
      payload.input_fidelity as ImageInputFidelity
    )
  ) {
    next.inputFidelity = payload.input_fidelity as ImageInputFidelity
  }

  if (
    typeof payload.style === 'string' &&
    profile.styleOptions.includes(payload.style as ImageStyleMode)
  ) {
    next.style = payload.style as ImageStyleMode
  }

  if (
    profile.supportsResponseFormat &&
    typeof payload.response_format === 'string' &&
    (payload.response_format === 'url' ||
      payload.response_format === 'b64_json')
  ) {
    next.responseFormat = payload.response_format
  }

  if (
    payload.optimize_prompt_options &&
    typeof payload.optimize_prompt_options === 'object' &&
    !Array.isArray(payload.optimize_prompt_options)
  ) {
    const mode = (payload.optimize_prompt_options as Record<string, unknown>)
      .mode
    if (
      typeof mode === 'string' &&
      profile.optimizePromptModes.includes(mode as ImageOptimizePromptMode)
    ) {
      next.optimizePromptMode = mode as ImageOptimizePromptMode
    }
  }

  if (
    profile.supportsSequentialGeneration &&
    (payload.sequential_image_generation === 'auto' ||
      payload.sequential_image_generation === 'disabled')
  ) {
    next.sequentialGeneration = payload.sequential_image_generation
  }

  if (
    profile.supportsSequentialGeneration &&
    payload.sequential_image_generation_options &&
    typeof payload.sequential_image_generation_options === 'object' &&
    !Array.isArray(payload.sequential_image_generation_options)
  ) {
    const maxImages = (
      payload.sequential_image_generation_options as Record<string, unknown>
    ).max_images
    if (typeof maxImages === 'number') {
      next.sequentialMaxImages = clampInteger(maxImages, 1, 15)
    }
  }

  if (profile.supportsAsync === false) {
    next.asyncTask = false
  } else if (typeof payload.async === 'boolean') {
    next.asyncTask = payload.async
    if (payload.async) {
      next.stream = false
    }
  } else if (typeof payload.stream === 'boolean') {
    next.asyncTask = false
  }

  if (profile.supportsStream && typeof payload.stream === 'boolean') {
    if (!next.asyncTask) {
      next.stream = payload.stream
    }
  }

  if (
    profile.maxPartialImages > 0 &&
    typeof payload.partial_images === 'number'
  ) {
    next.partialImages = clampInteger(
      payload.partial_images,
      0,
      profile.maxPartialImages
    )
  }

  if (profile.supportsGifOptions) {
    if (typeof payload.frame_count === 'number') {
      next.frameCount = clampInteger(payload.frame_count, 2, 16)
    }
    if (typeof payload.frame_duration_ms === 'number') {
      next.frameDurationMs =
        Math.round(clampInteger(payload.frame_duration_ms, 20, 2000) / 10) * 10
    }
  }

  if (profile.supportsWatermark && typeof payload.watermark === 'boolean') {
    next.watermark = payload.watermark
  } else if (profile.omitDefaultWatermark) {
    delete next.watermark
  }

  if (
    profile.supportsSafetyIdentifier &&
    typeof payload.safety_identifier === 'string'
  ) {
    next.safetyIdentifier = payload.safety_identifier.slice(0, 64)
  }

  if (
    typeof payload.quality === 'string' &&
    profile.qualityOptions.includes(payload.quality as ImageQuality)
  ) {
    next.quality = payload.quality as ImageQuality
  }

  if (
    profile.maxImageCount > 1 &&
    typeof payload.n === 'number' &&
    Number.isInteger(payload.n) &&
    payload.n >= 1 &&
    payload.n <= profile.maxImageCount
  ) {
    next.imageCount = payload.n
  }

  return next
}

export interface RequestedImageSizeInfo {
  requestedPixelSize?: string
  requestedLabel: string
}

export interface ImageBatchPixelEvaluation {
  requestedPixelSize?: string
  returnedPixelSizes: string[]
  activeReturnedPixelSize?: string
  hasMismatch: boolean
  activeMismatched: boolean
  mismatchedReturnedPixelSizes: string[]
}

export function normalizePixelSize(raw?: string | null): string | null {
  if (!raw) return null
  const match = /^(\d+)\s*[xX×]\s*(\d+)$/.exec(raw.trim())
  if (!match) return null
  const width = Number(match[1])
  const height = Number(match[2])
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null
  }
  return `${width}x${height}`
}

export function formatPixelSizeFromDimensions(
  width: unknown,
  height: unknown
): string | undefined {
  const numWidth = typeof width === 'number' ? width : Number(width)
  const numHeight = typeof height === 'number' ? height : Number(height)
  if (
    !Number.isFinite(numWidth) ||
    !Number.isFinite(numHeight) ||
    numWidth <= 0 ||
    numHeight <= 0
  ) {
    return undefined
  }
  return `${Math.round(numWidth)}x${Math.round(numHeight)}`
}

export function getReturnedImagePixelSize(
  item?: { size?: string; measuredSize?: string } | null
): string | undefined {
  if (!item) return undefined
  const measured = normalizePixelSize(item.measuredSize)
  if (measured) return measured
  return normalizePixelSize(item.size) ?? undefined
}

export function resolveRequestedImageSize(options: {
  payload: Record<string, unknown>
  profile: ImageModelProfile
  params: ImageStudioParams
  autoLabel: string
}): RequestedImageSizeInfo {
  const { payload, profile, params, autoLabel } = options

  if (typeof payload.size === 'string' && payload.size.trim()) {
    const rawSize = payload.size.trim()
    const normalized = normalizePixelSize(rawSize)
    if (normalized) {
      return { requestedPixelSize: normalized, requestedLabel: normalized }
    }
    return { requestedLabel: rawSize }
  }

  const rawGenConfig = payload.generationConfig ?? payload.generation_config
  const generationConfig =
    rawGenConfig &&
    typeof rawGenConfig === 'object' &&
    !Array.isArray(rawGenConfig)
      ? (rawGenConfig as Record<string, unknown>)
      : null
  const rawImageConfig =
    generationConfig?.imageConfig ?? generationConfig?.image_config
  const imageConfig =
    rawImageConfig &&
    typeof rawImageConfig === 'object' &&
    !Array.isArray(rawImageConfig)
      ? (rawImageConfig as Record<string, unknown>)
      : null
  if (imageConfig) {
    const task =
      typeof imageConfig.task === 'string'
        ? imageConfig.task.trim().toUpperCase()
        : ''
    const rawImageSize = imageConfig.imageSize ?? imageConfig.image_size
    const imageSizeTrimmed =
      typeof rawImageSize === 'string' ? rawImageSize.trim() : ''
    const imageSize =
      resolveGeminiImageTier(profile, imageSizeTrimmed) ?? imageSizeTrimmed
    const rawAspectRatio = imageConfig.aspectRatio ?? imageConfig.aspect_ratio
    const aspectRatio =
      typeof rawAspectRatio === 'string' ? rawAspectRatio.trim() : ''
    if (task === 'UPSCALE') {
      const fallbackTier = profile.upscaleResolutionTiers[0] || '2K'
      return { requestedLabel: imageSize || fallbackTier }
    }
    if (task === 'SVG_LAYERING') {
      const tierLabel = imageSize || profile.defaultSizeTier
      const ratioLabel =
        aspectRatio && aspectRatio !== 'auto' ? aspectRatio : autoLabel
      return {
        requestedLabel: [tierLabel, ratioLabel].filter(Boolean).join(' · '),
      }
    }
    if (imageSize && aspectRatio && aspectRatio !== 'auto') {
      const resolved = resolveSizeFromSpec(
        profile.sizeSpec,
        imageSize,
        aspectRatio as ImageAspectRatio
      )
      const normalized = normalizePixelSize(resolved)
      if (normalized) {
        return { requestedPixelSize: normalized, requestedLabel: normalized }
      }
      return { requestedLabel: `${imageSize} · ${aspectRatio}` }
    }
    if (imageSize) {
      return { requestedLabel: `${imageSize} · ${autoLabel}` }
    }
  }

  if (profile.isXaiImage) {
    const resolutionText =
      typeof payload.resolution === 'string' && payload.resolution.trim()
        ? payload.resolution.trim()
        : params.sizeTier
    let ratioText = ''
    if (
      typeof payload.aspect_ratio === 'string' &&
      payload.aspect_ratio.trim()
    ) {
      ratioText = payload.aspect_ratio.trim()
    } else if (profile.sizeSpec.aspectRatios.length > 0) {
      ratioText = params.aspectRatio === 'auto' ? autoLabel : params.aspectRatio
    }
    return {
      requestedLabel: [resolutionText, ratioText].filter(Boolean).join(' · '),
    }
  }

  const activeSize = getActiveImageSize(profile, params)
  if (activeSize === 'auto' && profile.isGeminiImage) {
    return { requestedLabel: `${params.sizeTier} · ${autoLabel}` }
  }
  const normalized = normalizePixelSize(activeSize)
  if (normalized) {
    return { requestedPixelSize: normalized, requestedLabel: normalized }
  }
  return { requestedLabel: activeSize }
}

export function evaluateImageBatchPixelMismatch(options: {
  items: readonly { size?: string; measuredSize?: string; zIndex?: number }[]
  selectedIndex: number
  requestedPixelSize?: string
  isLayerOutput: boolean
}): ImageBatchPixelEvaluation {
  const normalizedRequested =
    normalizePixelSize(options.requestedPixelSize) ?? undefined
  const activeItem =
    options.items[options.selectedIndex] ?? options.items[0] ?? null
  const activeReturnedPixelSize = getReturnedImagePixelSize(activeItem)

  const relevantItems = options.isLayerOutput
    ? [
        options.items.find((item) => item.zIndex === 0) ?? options.items[0],
      ].filter((item): item is NonNullable<typeof item> => Boolean(item))
    : options.items

  const returnedPixelSizes: string[] = []
  const mismatchedReturnedPixelSizes: string[] = []
  for (const item of relevantItems) {
    const returned = getReturnedImagePixelSize(item)
    if (!returned) continue
    if (!returnedPixelSizes.includes(returned)) {
      returnedPixelSizes.push(returned)
    }
    if (
      normalizedRequested &&
      returned !== normalizedRequested &&
      !mismatchedReturnedPixelSizes.includes(returned)
    ) {
      mismatchedReturnedPixelSizes.push(returned)
    }
  }

  const hasMismatch = mismatchedReturnedPixelSizes.length > 0
  const activeCheckTarget = options.isLayerOutput
    ? relevantItems[0]
    : activeItem
  const activeTargetReturned = getReturnedImagePixelSize(activeCheckTarget)
  const activeMismatched = Boolean(
    normalizedRequested &&
    activeTargetReturned &&
    activeTargetReturned !== normalizedRequested
  )

  return {
    requestedPixelSize: normalizedRequested,
    returnedPixelSizes,
    activeReturnedPixelSize,
    hasMismatch,
    activeMismatched,
    mismatchedReturnedPixelSizes,
  }
}
