import { Link } from '@tanstack/react-router'
import {
  AlertCircle,
  AlertTriangle,
  AudioLines,
  Download,
  KeyRound,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  X,
} from 'lucide-react'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { JsonCodeEditor } from '@/components/json-code-editor'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { Textarea } from '@/components/ui/textarea'
import {
  resolveStudioPresetVariant,
  supportsStudioTask,
  type CreationPreset,
} from '@/features/creation/presets'
import { resolveApiKeyValue } from '@/features/keys/api'
import { resolveBaseUrl } from '@/features/magirouter-home/lib/snippets'
import type { PricingModel } from '@/features/pricing/types'
import { useStatus } from '@/hooks/use-status'
import { toIntlLocale } from '@/i18n/languages'
import { getSelf } from '@/lib/api'
import { copyToClipboard } from '@/lib/copy-to-clipboard'
import { formatLogQuota, formatNumber } from '@/lib/format'
import { generationConcurrency } from '@/lib/generation-concurrency'
import { imageBillingReceipt, type MediaBilling } from '@/lib/media-receipt'
import {
  distinctModelVariants,
  mediaContractHeaders,
  supportsSpeechTask,
  type ModelVariant,
} from '@/lib/model-contract'
import {
  getRetryAfterSeconds,
  sleepAbortable,
} from '@/lib/server-error-message'
import {
  clearSpeechReceipt,
  pendingSpeech,
  requestSpeech,
  SpeechRecoveryError,
  speechScope,
  type SpeechReceipt,
} from '@/lib/speech-recovery'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { MAX_INDEPENDENT_IMAGES } from '../constants'
import {
  isLayerDecompositionOutput,
  type GeneratedImageItem,
  type LayerBoundingBox,
  type LayerTextRecognition,
  type LayerTextStyle,
} from '../lib/image-layers'
import {
  createDefaultImageParams,
  evaluateImageBatchPixelMismatch,
  extractPromptFromImagePayload,
  extractReferencesFromPayload,
  formatPixelDisplay,
  formatPixelSizeFromDimensions,
  getActiveImageSize,
  getGeminiImageEndpointPath,
  getReturnedImagePixelSize,
  imageEditOutputFormat,
  midjourneyParameterError,
  normalizePixelSize,
  parseEditedJsonPayload,
  resolveImageModelProfile,
  resolveRequestedImageSize,
  syncImageParamsFromJson,
  usesGeminiNativeImageEndpoint,
  validateImagePixelSize,
  type GeminiImageTask,
  type ImageBatchPixelEvaluation,
  type ImageModelProfile,
  type ImageStudioParams,
  type RequestedImageSizeInfo,
} from '../lib/image-model-params'
import {
  imageDeliveryShortfall,
  isFixedImageGrid,
  planImageRequests,
  runImageRequests,
  splitImagePrompts,
  type ImageDeliveryShortfall,
} from '../lib/image-requests'
import {
  extractImageReferenceCountFromPayload,
  resolveImageRoute,
  type ImageRouteResolution,
} from '../lib/image-routing'
import {
  mediaContractError,
  mediaVariantModel,
  speechOptions,
} from '../lib/media-contract'
import {
  imageTaskStorageKey,
  loadPendingImageTasks,
  savePendingImageTasks,
  type PendingImageTask,
} from '../lib/storage/storage'
import {
  buildVideoRequestPayload,
  createDefaultVideoParams,
  extractVideoMediaFromPayload,
  formatVideoStageSpec,
  getActiveVideoMedia,
  isVideoPromptOptional,
  orbisVideoParameterError,
  orderVideoTaskModes,
  parseVideoTaskStatusResponse,
  reconcileVideoParams,
  resolveVideoDownloadTarget,
  resolveVideoEndpointPath,
  resolveVideoModelProfile,
  syncVideoParamsFromJson,
  validateVideoParams,
  type VideoAsyncTaskState,
  type VideoMediaItem,
  type VideoMediaRole,
  type VideoModelProfile,
  type VideoStudioParams,
} from '../lib/video-model-params'
import { ImageLayerInspector } from './image-layer-inspector'
import { ImageParameterControls } from './image-parameter-controls'
import {
  ImageReferenceSlots,
  type ImageReferenceItem,
} from './image-reference-slots'
import { SavePresetAction } from './save-preset-action'
import { ImageTaskReceipt } from './saved-image-tasks'
import { VideoParameterControls } from './video-parameter-controls'
import { VideoPollingGuide } from './video-polling-guide'

export type MultimodalMode = 'video' | 'image' | 'audio'

interface MultimodalStudioProps {
  sessionKey: string
  contractVersion?: string
  busy?: boolean
  canSavePresets?: boolean
  mode: MultimodalMode
  currentModel?: PricingModel
  group?: string
  draft: string
  onDraftChange: (value: string) => void
  billing?: ReactNode
  keyGuide: ReactNode
  needsKeySelection?: boolean
  onOpenKeyPicker?: () => void
  priceQuote?: (
    body: Record<string, unknown> | undefined,
    model?: PricingModel,
    imageRequests?: readonly object[]
  ) => ReactNode
  statusNotice?: ReactNode
  preset?: CreationPreset
  billingKeyId: number | null
  concurrency?: number | null
  onRunningChange: (running: boolean) => void
}

interface MediaOption {
  id: string
  vendor: string
}

interface SessionRunPixelMismatch {
  requested: string
  returned: string
}

interface GeneratedImageBatchMeta {
  runId: string
  requestedPixelSize?: string
  requestedSizeLabel: string
  count: number
  durationLabel: string
  isLayerOutput: boolean
  isSvg: boolean
}

interface SessionRunRecord {
  id: string
  mode: MultimodalMode
  model: string
  status: 'done' | 'queued' | 'error'
  summary: string
  timeLabel: string
  billing?: MediaBilling[]
  taskId?: string
  shortfall?: ImageDeliveryShortfall
  pixelMismatch?: SessionRunPixelMismatch
}

const AUDIO_WAVE_HEIGHTS = [
  28, 42, 65, 50, 82, 92, 60, 44, 76, 88, 56, 36, 68, 95, 74, 48, 62, 86, 54,
  38, 72, 90, 66, 44, 78, 84, 52, 34, 60, 74, 46, 30,
]

const VIDEO_POLL_INTERVAL_MS = 3000
const IMAGE_QUERY_RETRY_MS = [1000, 2000]

function imagePollInterval(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.min(value, 15_000)
    : 2000
}

function imageTaskPollPath(taskId: string, suppliedUrl?: unknown): string {
  const path = `/v1/images/tasks/${encodeURIComponent(taskId)}`
  if (typeof suppliedUrl === 'string' && suppliedUrl.trim()) {
    try {
      const url = new URL(suppliedUrl, window.location.origin)
      if (url.origin === window.location.origin && url.pathname === path) {
        return path + url.search
      }
    } catch {
      // The canonical task route also works after a reload.
    }
  }
  return path
}

// The task can finish while polling is paused. Prefer the gateway's task
// timestamps; a legacy receipt without either clock has no known duration.
function imageTaskDurationMs(
  task: PendingImageTask,
  result: Record<string, unknown>
): number | undefined {
  const created = result.created_at
  const finished = result.finished_at
  if (
    typeof created === 'number' &&
    typeof finished === 'number' &&
    Number.isSafeInteger(created) &&
    Number.isSafeInteger(finished) &&
    created > 0 &&
    finished >= created
  ) {
    return (finished - created) * 1000
  }
  if (task.startedAt !== undefined) return Date.now() - task.startedAt
}

function imageProgress(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && /^\d+(\.\d+)?%?$/.test(value.trim())) {
    return Math.round(Number.parseFloat(value))
  }
}

// Retry only the idempotent query. Submitting another generation can charge
// the account again, and a rejected query says nothing about its outcome.
async function fetchImageTaskStatus(
  url: string,
  authorization: string,
  signal: AbortSignal,
  onRetry: () => void
): Promise<Response | undefined> {
  for (let attempt = 0; !signal.aborted; attempt++) {
    const backoff = IMAGE_QUERY_RETRY_MS[attempt]
    let delay = backoff
    let response: Response | undefined
    try {
      response = await fetch(url, {
        signal,
        redirect: 'error',
        credentials: 'omit',
        method: 'GET',
        headers: { Authorization: authorization },
      })
    } catch (error) {
      if (signal.aborted || backoff === undefined) throw error
    }
    if (signal.aborted) return
    if (response) {
      if (
        backoff === undefined ||
        ![408, 429, 500, 502, 503, 504].includes(response.status)
      ) {
        return response
      }
      const retryAfter = getRetryAfterSeconds({
        status: response.status,
        headers: { 'retry-after': response.headers.get('Retry-After') },
      })
      if (retryAfter && retryAfter > 60) return response
      delay = Math.max(backoff, (retryAfter ?? 0) * 1000)
      await response.body?.cancel()
    }
    if (signal.aborted) return
    onRetry()
    await sleepAbortable(delay, signal)
  }
}

function getModeTitleKey(mode: MultimodalMode): string {
  if (mode === 'image') return 'Image generation'
  if (mode === 'video') return 'Video Generation'
  return 'Audio Generation'
}

function getEndpointPath(
  mode: MultimodalMode,
  imageEndpoint?: string,
  videoEndpoint?: string
): string {
  if (mode === 'video') return videoEndpoint ?? '/v1/videos'
  if (mode === 'image') return imageEndpoint ?? '/v1/images/generations'
  return '/v1/audio/speech'
}

function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds))
  const minutes = Math.floor(safe / 60)
  const remainder = safe % 60
  return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
}

function formatElapsedDuration(
  elapsedMs: number,
  mode: MultimodalMode = 'image'
): string {
  const safeMs = Math.max(0, elapsedMs)
  if (mode === 'video') {
    const totalSeconds = Math.floor(safeMs / 1000)
    const minutes = Math.floor(totalSeconds / 60)
    const seconds = totalSeconds % 60
    return `${minutes}m ${String(seconds).padStart(2, '0')}s`
  }
  return `${(safeMs / 1000).toFixed(1)}s`
}

function getStageStatusLabel(
  status: 'idle' | 'running' | 'done' | 'error' | 'paused' | 'stopped',
  t: (key: string) => string
): string {
  if (status === 'paused') return t('Polling paused')
  if (status === 'stopped') return t('Stopped waiting')
  if (status === 'running') return '生成中…'
  if (status === 'done') return '已完成'
  if (status === 'error') return '调用失败'
  return '就绪'
}

function getPromptPlaceholder(
  mode: MultimodalMode,
  promptOptionalMode: 'none' | 'layer' | 'upscale' | 'video' = 'none',
  t?: (key: string) => string
): string {
  if (mode === 'video' && promptOptionalMode === 'video') {
    return '可选：补充画面动作、镜头运动与风格；已添加参考素材时可留空…'
  }
  if (mode === 'video') return '描述画面主体、动作、镜头运动与声音…'
  if (mode === 'image' && promptOptionalMode === 'upscale') {
    return t
      ? t(
          'Direct upsampling uses reference images only; text prompts are omitted.'
        )
      : 'Direct upsampling uses reference images only; text prompts are omitted.'
  }
  if (mode === 'image' && promptOptionalMode === 'layer') {
    return '可选：指定需要拆分的图层元素，留空将自动识别主体、背景与文字…'
  }
  if (mode === 'image') return '描述画面主体、光影、材质与构图…'
  return '输入要合成为拟真语音的文本内容…'
}

function imageTaskFor(
  route: ImageRouteResolution,
  variant?: ModelVariant
): 'generate' | 'edit' {
  return variant && route.intent !== 'text-to-image' ? 'edit' : route.task
}

function getImageIntentLabelKey(
  intent: ImageRouteResolution['intent']
): string {
  if (intent === 'layer-decomposition') return 'Layer decomposition'
  if (intent === 'reference-generation') return 'Reference generation'
  if (intent === 'image-edit') return 'Image edit'
  return 'Text to Image'
}

function parseBoxQuad(
  raw: unknown
): [number, number, number, number] | undefined {
  if (!Array.isArray(raw) || raw.length !== 4) return undefined
  const nums = raw.map((val) => Number(val))
  if (nums.some((val) => !Number.isFinite(val))) return undefined
  return [nums[0], nums[1], nums[2], nums[3]]
}

function parseBoundingBox(raw: unknown): LayerBoundingBox | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  const absolute = parseBoxQuad(record.absolute)
  const normalized = parseBoxQuad(record.normalized)
  if (!absolute && !normalized) return undefined
  return { absolute, normalized }
}

function parseTextRecognition(raw: unknown): LayerTextRecognition | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  const text = typeof record.text === 'string' ? record.text.trim() : ''
  if (!text) return undefined
  const styles: LayerTextStyle[] = []
  if (Array.isArray(record.lines)) {
    for (const line of record.lines) {
      if (!line || typeof line !== 'object') continue
      const runs = (line as Record<string, unknown>).runs
      if (!Array.isArray(runs)) continue
      for (const run of runs) {
        if (!run || typeof run !== 'object') continue
        const rawStyle = (run as Record<string, unknown>).style
        if (!rawStyle || typeof rawStyle !== 'object') continue
        const styleRecord = rawStyle as Record<string, unknown>
        styles.push({
          similarFontFamily:
            typeof styleRecord.similar_font_family === 'string'
              ? styleRecord.similar_font_family
              : undefined,
          foregroundColor:
            typeof styleRecord.foreground_color === 'string'
              ? styleRecord.foreground_color
              : undefined,
          bold: styleRecord.bold === true,
          italic: styleRecord.italic === true,
          underline: styleRecord.underline === true,
          strikethrough: styleRecord.strikethrough === true,
          shadow: styleRecord.shadow === true,
          translucent: styleRecord.translucent === true,
        })
      }
    }
  }
  return { text, styles }
}

function isSvgImageUrl(url: string): boolean {
  const lower = url.trim().toLowerCase()
  if (lower.startsWith('data:image/svg+xml')) return true
  const cleanPath = lower.split('?')[0]?.split('#')[0] ?? ''
  return cleanPath.endsWith('.svg')
}

function getImageDownloadExtension(
  url: string,
  fallbackFormat: string
): string {
  const match = /^data:image\/([a-z0-9+.-]+);/i.exec(url.trim())
  if (match) {
    const subtype = match[1].toLowerCase()
    if (subtype === 'svg+xml') return 'svg'
    if (subtype === 'jpeg') return 'jpg'
    return subtype
  }
  return fallbackFormat || 'png'
}

function extractRecordImageSize(
  record: Record<string, unknown>
): string | undefined {
  if (typeof record.size === 'string' && record.size.trim()) {
    return normalizePixelSize(record.size) ?? record.size.trim()
  }
  return formatPixelSizeFromDimensions(record.width, record.height)
}

function formatImageRunRecord(options: {
  count: number
  durationLabel: string
  requestedSizeLabel: string
  evaluation: ImageBatchPixelEvaluation
  t: (key: string, vars?: Record<string, unknown>) => string
}): { summary: string; pixelMismatch?: SessionRunPixelMismatch } {
  const { count, durationLabel, requestedSizeLabel, evaluation, t } = options
  const countLabel = `生成 ${count} 张图像`

  if (evaluation.hasMismatch && evaluation.requestedPixelSize) {
    const returnedSummary =
      evaluation.returnedPixelSizes.length > 0
        ? evaluation.returnedPixelSizes.join(' / ')
        : evaluation.mismatchedReturnedPixelSizes.join(' / ')
    return {
      summary: [countLabel, durationLabel].filter(Boolean).join(' · '),
      pixelMismatch: {
        requested: evaluation.requestedPixelSize,
        returned: returnedSummary,
      },
    }
  }

  let sizeSegment = requestedSizeLabel
  if (evaluation.returnedPixelSizes.length > 0) {
    const returnedSummary = evaluation.returnedPixelSizes.join(' / ')
    if (
      evaluation.requestedPixelSize &&
      evaluation.returnedPixelSizes.length === 1 &&
      evaluation.returnedPixelSizes[0] === evaluation.requestedPixelSize
    ) {
      sizeSegment = evaluation.requestedPixelSize
    } else if (requestedSizeLabel) {
      sizeSegment = `${t('Requested {{size}}', {
        size: requestedSizeLabel,
      })} · ${t('Returned {{size}}', { size: returnedSummary })}`
    } else {
      sizeSegment = t('Returned {{size}}', { size: returnedSummary })
    }
  } else if (evaluation.requestedPixelSize) {
    sizeSegment = t('Requested {{size}}', {
      size: evaluation.requestedPixelSize,
    })
  }

  return {
    summary: [countLabel, sizeSegment, durationLabel]
      .filter(Boolean)
      .join(' · '),
  }
}

function extractGeneratedImagesFromPayload(
  payload: unknown,
  fallbackFormat: string
): GeneratedImageItem[] {
  if (!payload || typeof payload !== 'object') return []
  const record = payload as Record<string, unknown>
  const topLevelSize = extractRecordImageSize(record)
  const items: unknown[] = Array.isArray(record.data)
    ? record.data
    : [record.data]
  const results: GeneratedImageItem[] = []
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const entry = item as Record<string, unknown>
    const itemFormat =
      typeof entry.output_format === 'string' && entry.output_format
        ? entry.output_format
        : fallbackFormat
    let url = ''
    if (typeof entry.url === 'string' && entry.url) {
      url = entry.url
    } else if (typeof entry.b64_json === 'string' && entry.b64_json) {
      const normalizedFormat = itemFormat.toLowerCase()
      let mimeSubtype = normalizedFormat
      if (normalizedFormat === 'svg') {
        mimeSubtype = 'svg+xml'
      } else if (normalizedFormat === 'jpg') {
        mimeSubtype = 'jpeg'
      }
      url = `data:image/${mimeSubtype};base64,${entry.b64_json}`
    }
    if (!url) continue
    const zIndex =
      typeof entry.z_index === 'number' && Number.isFinite(entry.z_index)
        ? entry.z_index
        : undefined
    const name =
      typeof entry.name === 'string' && entry.name.trim()
        ? entry.name.trim()
        : undefined
    const description =
      typeof entry.description === 'string' && entry.description.trim()
        ? entry.description.trim()
        : undefined
    const background =
      typeof entry.background === 'string' && entry.background.trim()
        ? entry.background.trim()
        : undefined
    let label: string | undefined = name
    if (!label && zIndex !== undefined) {
      label = zIndex === 0 ? 'Base' : `Layer #${zIndex}`
    }
    results.push({
      id: `${label ?? 'img'}-${url.slice(0, 64)}-${results.length + 1}`,
      url,
      label,
      size:
        extractRecordImageSize(entry) ??
        (zIndex === undefined || zIndex === 0 ? topLevelSize : undefined),
      zIndex,
      name,
      description,
      background,
      boundingBox: parseBoundingBox(entry.bounding_box),
      textRecognition: parseTextRecognition(entry.text_recognition),
    })
  }
  if (results.length > 0) return results

  if (Array.isArray(record.candidates)) {
    const finalImages: GeneratedImageItem[] = []
    for (const candidate of record.candidates) {
      if (!candidate || typeof candidate !== 'object') continue
      const content = (candidate as Record<string, unknown>).content as
        | Record<string, unknown>
        | undefined
      const parts = Array.isArray(content?.parts) ? content.parts : []
      for (const part of parts) {
        if (!part || typeof part !== 'object') continue
        const entry = part as Record<string, unknown>
        const inlineData = (entry.inlineData ?? entry.inline_data) as
          | Record<string, unknown>
          | undefined
        if (
          !inlineData ||
          typeof inlineData !== 'object' ||
          typeof inlineData.data !== 'string' ||
          !inlineData.data.trim()
        ) {
          continue
        }
        const rawMime = inlineData.mimeType ?? inlineData.mime_type
        const mimeType =
          typeof rawMime === 'string' && rawMime.trim()
            ? rawMime.trim()
            : `image/${fallbackFormat.toLowerCase() === 'jpg' ? 'jpeg' : fallbackFormat.toLowerCase()}`
        const url = `data:${mimeType};base64,${inlineData.data.trim()}`
        if (entry.thought === true || !mimeType.startsWith('image/')) continue
        finalImages.push({
          id: `gemini-img-${url.slice(0, 64)}-${finalImages.length + 1}`,
          url,
          size: topLevelSize,
        })
      }
    }
    const resolved = finalImages
    const hasSvg = resolved.some((item) => isSvgImageUrl(item.url))
    if (hasSvg && resolved.length > 1) {
      return resolved.map((item) => ({
        ...item,
        label: item.label ?? (isSvgImageUrl(item.url) ? 'SVG' : 'PNG Preview'),
      }))
    }
    return resolved
  }

  return results
}

function parseSseGeneratedImages(
  rawText: string,
  fallbackFormat: string
): GeneratedImageItem[] {
  const completedResults: GeneratedImageItem[] = []
  const otherResults: GeneratedImageItem[] = []
  for (const line of rawText.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('data:')) continue
    const dataStr = trimmed.slice(5).trim()
    if (!dataStr || dataStr === '[DONE]') continue
    try {
      const parsed: unknown = JSON.parse(dataStr)
      const batch = extractGeneratedImagesFromPayload(parsed, fallbackFormat)
      if (batch.length > 0) {
        otherResults.push(...batch)
        continue
      }
      if (parsed && typeof parsed === 'object') {
        const single = extractGeneratedImagesFromPayload(
          { data: [parsed] },
          fallbackFormat
        )
        const eventType = (parsed as Record<string, unknown>).type
        if (
          eventType === 'image_generation.completed' ||
          eventType === 'image_generation.partial_succeeded' ||
          eventType === 'image_edit.completed'
        ) {
          completedResults.push(...single)
        } else if (!eventType) {
          otherResults.push(...single)
        }
      }
    } catch {
      // ignore non-JSON SSE keepalive lines
    }
  }
  if (completedResults.length > 0) return completedResults
  return otherResults
}

function extractSseErrorMessage(rawText: string): string | null {
  for (const line of rawText.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('data:')) continue
    const dataStr = trimmed.slice(5).trim()
    if (!dataStr || dataStr === '[DONE]') continue
    try {
      const parsed: unknown = JSON.parse(dataStr)
      if (!parsed || typeof parsed !== 'object') continue
      const record = parsed as Record<string, unknown>
      const eventType =
        typeof record.type === 'string' ? record.type.toLowerCase() : ''
      if (
        record.error ||
        eventType === 'error' ||
        eventType === 'upstream_error'
      ) {
        const message = extractErrorMessage(record, '')
        if (message) return message
      }
    } catch {
      // ignore non-JSON SSE keepalive lines
    }
  }
  return null
}

function getVideoTaskLabel(task: 't2v' | 'i2v' | 'ref2v' | 'edit'): string {
  if (task === 'i2v') return '首尾帧'
  if (task === 'ref2v') return '参考生成'
  if (task === 'edit') return '视频编辑'
  return '文生视频'
}

function extractErrorMessage(payload: unknown, fallback: string): string {
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>
    if (
      record.error &&
      typeof record.error === 'object' &&
      'message' in record.error &&
      typeof (record.error as Record<string, unknown>).message === 'string'
    ) {
      return (record.error as Record<string, unknown>).message as string
    }
    if (typeof record.message === 'string' && record.message.trim()) {
      return record.message
    }
  }
  return fallback
}

function StageBreathingVisual(props: {
  mode: 'video' | 'image'
  layerDecomposition: boolean
}) {
  if (props.mode === 'video') {
    return (
      <svg
        className='pg-stage-breath-mark'
        viewBox='0 0 64 48'
        fill='none'
        aria-hidden='true'
      >
        <g className='pg-stage-breath-corners'>
          <path d='M8 15 V10 Q8 8 10 8 H15' />
          <path d='M49 8 H54 Q56 8 56 10 V15' />
          <path d='M56 33 V38 Q56 40 54 40 H49' />
          <path d='M15 40 H10 Q8 40 8 38 V33' />
        </g>
        <path
          d='M28 17.5 L40 24 L28 30.5 Z'
          className='pg-stage-breath-subject'
        />
      </svg>
    )
  }

  if (props.layerDecomposition) {
    return (
      <svg
        className='pg-stage-breath-mark'
        viewBox='0 0 64 48'
        fill='none'
        aria-hidden='true'
      >
        <g className='pg-stage-breath-corners'>
          <path d='M8 15 V10 Q8 8 10 8 H15' />
          <path d='M49 8 H54 Q56 8 56 10 V15' />
          <path d='M56 33 V38 Q56 40 54 40 H49' />
          <path d='M15 40 H10 Q8 40 8 38 V33' />
        </g>
        <rect
          x='17'
          y='19'
          width='24'
          height='16'
          rx='3'
          className='pg-stage-breath-horizon'
        />
        <rect
          x='23'
          y='13'
          width='24'
          height='16'
          rx='3'
          className='pg-stage-breath-subject'
        />
      </svg>
    )
  }

  return (
    <svg
      className='pg-stage-breath-mark'
      viewBox='0 0 64 48'
      fill='none'
      aria-hidden='true'
    >
      <g className='pg-stage-breath-corners'>
        <path d='M8 15 V10 Q8 8 10 8 H15' />
        <path d='M49 8 H54 Q56 8 56 10 V15' />
        <path d='M56 33 V38 Q56 40 54 40 H49' />
        <path d='M15 40 H10 Q8 40 8 38 V33' />
      </g>
      <circle cx='23' cy='19' r='4' className='pg-stage-breath-orb' />
      <path
        d='M15 34 L26 23.5 Q27.5 22.2 29 23.5 L35.5 29.8 L40.5 25.4 Q42 24.1 43.4 25.5 L49 34 Z'
        className='pg-stage-breath-horizon'
      />
    </svg>
  )
}

function StageArtwork(props: { mode: 'video' | 'image' }) {
  if (props.mode === 'video') {
    return (
      <svg
        className='create-stage-art'
        viewBox='0 0 560 300'
        preserveAspectRatio='xMidYMid slice'
        aria-hidden='true'
      >
        <circle
          cx='410'
          cy='80'
          r='150'
          fill='none'
          stroke='rgba(255,255,255,0.12)'
          strokeWidth='1'
        />
        <circle
          cx='410'
          cy='80'
          r='96'
          fill='none'
          stroke='rgba(255,255,255,0.1)'
          strokeWidth='1'
        />
        <rect
          x='84'
          y='96'
          width='392'
          height='108'
          rx='12'
          fill='rgba(12,10,9,0.22)'
          stroke='rgba(255,255,255,0.18)'
          strokeWidth='1'
        />
        {[96, 188, 280, 372].map((frameX) => (
          <rect
            key={frameX}
            x={frameX}
            y='116'
            width='82'
            height='68'
            rx='8'
            fill='rgba(255,255,255,0.05)'
            stroke='rgba(255,255,255,0.26)'
            strokeWidth='1'
          />
        ))}
        {Array.from({ length: 16 }, (_, slot) => 96 + slot * 24).map((dotX) => (
          <g key={dotX}>
            <rect
              x={dotX}
              y='103'
              width='10'
              height='6'
              rx='2'
              fill='rgba(255,255,255,0.28)'
            />
            <rect
              x={dotX}
              y='191'
              width='10'
              height='6'
              rx='2'
              fill='rgba(255,255,255,0.28)'
            />
          </g>
        ))}
      </svg>
    )
  }
  return (
    <svg
      className='create-stage-art'
      viewBox='0 0 560 300'
      preserveAspectRatio='xMidYMid slice'
      aria-hidden='true'
    >
      <circle
        cx='420'
        cy='74'
        r='138'
        fill='none'
        stroke='rgba(255,255,255,0.12)'
        strokeWidth='1'
      />
      <rect
        x='138'
        y='64'
        width='284'
        height='172'
        rx='14'
        fill='rgba(12,10,9,0.2)'
        stroke='rgba(255,255,255,0.24)'
        strokeWidth='1'
      />
      <circle cx='216' cy='124' r='20' fill='rgba(255,255,255,0.22)' />
      <path
        d='M162 210 L248 144 L312 190 L356 156 L402 210 Z'
        fill='rgba(255,255,255,0.14)'
      />
    </svg>
  )
}

export function MultimodalStudio(props: MultimodalStudioProps) {
  const { t } = useTranslation()
  const userId = useAuthStore((state) => state.auth.user?.id)
  const [stage, setStage] = useState<HTMLDivElement | null>(null)
  const [footerSlot, setFooterSlot] = useState<HTMLDivElement | null>(null)
  const [videoModeSlot, setVideoModeSlot] = useState<HTMLDivElement | null>(
    null
  )
  const [inputView, setInputView] = useState<'form' | 'json'>('form')
  const [allowMultipleRequests, setAllowMultipleRequests] = useState(false)
  const [promptOptionalMode, setPromptOptionalMode] = useState<
    'none' | 'layer' | 'upscale' | 'video'
  >('none')
  const syncFromJsonRef = useRef<(() => false | void) | null>(null)

  useEffect(() => {
    setInputView('form')
  }, [props.mode])

  useEffect(() => {
    setPromptOptionalMode('none')
    setAllowMultipleRequests(false)
  }, [props.sessionKey, props.mode])

  const handleSelectInputView = (nextView: 'form' | 'json') => {
    if (nextView === inputView) return
    if (inputView === 'json' && nextView === 'form') {
      if (syncFromJsonRef.current?.() === false) return
    }
    setInputView(nextView)
  }

  const handleOpenKeyPicker = () => {
    if (inputView === 'json') {
      if (syncFromJsonRef.current?.() === false) return
      setInputView('form')
      window.setTimeout(() => props.onOpenKeyPicker?.(), 0)
      return
    }
    props.onOpenKeyPicker?.()
  }

  const promptOptional =
    (props.mode === 'image' || props.mode === 'video') &&
    promptOptionalMode !== 'none'
  const [capabilityChoice, setCapabilityChoice] = useState('')
  const variants = useMemo(
    () =>
      distinctModelVariants(
        props.currentModel?.model_contract?.variants.filter(
          (item) =>
            item.category === props.mode &&
            (props.mode !== 'audio' || supportsSpeechTask(item))
        ) ?? []
      ),
    [props.currentModel, props.mode]
  )
  const choiceKey = (item: ModelVariant) =>
    JSON.stringify([props.sessionKey, props.preset?.id, item])
  const chosen = variants.find((item) => choiceKey(item) === capabilityChoice)
  const presetVariant = useMemo(() => {
    if (
      !props.currentModel ||
      !props.preset ||
      props.preset.mode !== props.mode
    ) {
      return undefined
    }
    return resolveStudioPresetVariant(props.currentModel, props.preset)
  }, [props.currentModel, props.preset, props.mode])
  const presetUnavailable =
    !!props.preset &&
    !!props.currentModel?.model_contract &&
    !presetVariant &&
    !chosen
  const variant = chosen ?? presetVariant ?? variants[0]
  const videoVariants = useMemo(() => {
    if (props.mode !== 'video' || variants.length < 2) return []
    return variants.map((item) => ({
      variant: item,
      profile: resolveVideoModelProfile(
        mediaVariantModel(props.currentModel, item)
      ),
    }))
  }, [props.mode, props.currentModel, variants])
  const variantLabel = (item: ModelVariant, index: number) =>
    [
      item.group,
      item.protocol,
      item.summary || `${t('Route')} ${index + 1}`,
      item.capabilities.modes?.join('/'),
      item.capabilities.resolutions?.join('/'),
      item.capabilities.aspect_ratios?.join('/'),
      !item.duration_source &&
        item.capabilities.durations?.length &&
        item.capabilities.durations.length <= 8 &&
        item.capabilities.durations.map((sec) => `${sec}s`).join('/'),
      item.capabilities.max_images !== undefined &&
        `${t('Reference images')} ≤ ${item.capabilities.max_images}`,
      item.capabilities.native_audio !== undefined &&
        `${t('Generate Native Audio')}: ${item.capabilities.native_audio ? t('Available') : t('Not supported')}`,
    ]
      .filter(Boolean)
      .join(' · ')
  const currentModel = useMemo(
    () => mediaVariantModel(props.currentModel, variant),
    [props.currentModel, variant]
  )
  const videoProfile = useMemo(
    () => resolveVideoModelProfile(currentModel),
    [currentModel]
  )
  const hidePrompt =
    props.mode === 'video' &&
    videoProfile.protocol === 'video-tool' &&
    videoProfile.promptOptionalWithMedia
  const specVersion = currentModel?.model_contract?.spec_version
  const imageProfile = useMemo(
    () =>
      resolveImageModelProfile(
        currentModel?.model_name,
        props.group,
        variant,
        specVersion
      ),
    [currentModel?.model_name, props.group, variant, specVersion]
  )
  const imagePrompts = useMemo(
    () =>
      allowMultipleRequests && props.mode === 'image'
        ? splitImagePrompts(props.draft)
        : undefined,
    [allowMultipleRequests, props.mode, props.draft]
  )
  let promptLength = props.draft.length
  if (
    props.mode === 'image' ||
    (props.mode === 'video' && videoProfile.protocol !== 'video-tool')
  ) {
    promptLength = [...props.draft].length
  }
  if (imagePrompts && !promptOptional && !isFixedImageGrid(imageProfile)) {
    promptLength = Math.max(...imagePrompts.map((value) => [...value].length))
  }
  let promptMaxLength: number | undefined
  if (props.mode === 'audio') {
    promptLength = [...props.draft.trim()].length
    promptMaxLength = variant?.capabilities.max_prompt_length
  }
  if (props.mode === 'image') promptMaxLength = imageProfile.maxPromptLength
  if (props.mode === 'video') promptMaxLength = videoProfile.maxPromptLength

  return (
    <div className='pg-workspace-grid' id='pg-workspace-grid'>
      <div className='pg-panel pg-config-panel'>
        <div className='pg-studio-panel-head'>
          <h2 className='pg-studio-panel-title'>
            {t(getModeTitleKey(props.mode))}
          </h2>
          <div
            className='pg-mode-tabs pg-mode-slider'
            role='tablist'
            aria-label={t('Input mode')}
            data-active={inputView}
          >
            <span className='pg-mode-slider-thumb' aria-hidden='true' />
            <button
              type='button'
              role='tab'
              aria-selected={inputView === 'form'}
              onClick={() => handleSelectInputView('form')}
              className={cn('pg-mode-tab', inputView === 'form' && 'is-active')}
            >
              {t('Form')}
            </button>
            <button
              type='button'
              role='tab'
              aria-selected={inputView === 'json'}
              onClick={() => handleSelectInputView('json')}
              className={cn('pg-mode-tab', inputView === 'json' && 'is-active')}
            >
              {t('JSON')}
            </button>
          </div>
        </div>

        <div className='pg-panel-scroll'>
          <div hidden={inputView === 'json'} className='pg-studio-top-fields'>
            {props.billing}
            {variant && variants.length > 1 && (
              <div className='pg-field'>
                <span className='pg-field-label'>{t('Capabilities')}</span>
                <Select
                  value={choiceKey(variant)}
                  disabled={props.busy}
                  onValueChange={(value) => {
                    if (value) setCapabilityChoice(value)
                  }}
                >
                  <SelectTrigger
                    aria-label={t('Capabilities')}
                    className='w-full'
                  >
                    <SelectValue>
                      {variantLabel(variant, variants.indexOf(variant))}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {variants.map((item, index) => (
                      <SelectItem key={choiceKey(item)} value={choiceKey(item)}>
                        {variantLabel(item, index)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {props.mode === 'video' && (
              <div ref={setVideoModeSlot} className='pg-studio-mode-slot' />
            )}
            {!hidePrompt && (
              <label className='pg-field'>
                <span className='pg-field-head'>
                  <span className='pg-field-label'>
                    {t('Prompt')}
                    {promptOptional && (
                      <span className='pg-optional-tag'>{t('Optional')}</span>
                    )}
                  </span>
                  <span className='pg-char-count' aria-hidden='true'>
                    {promptLength}
                    {promptMaxLength != null && ` / ${promptMaxLength}`}
                  </span>
                </span>
                <Textarea
                  className='pg-textarea'
                  rows={4}
                  value={props.draft}
                  onChange={(event) => props.onDraftChange(event.target.value)}
                  placeholder={getPromptPlaceholder(
                    props.mode,
                    promptOptionalMode,
                    t
                  )}
                />
              </label>
            )}
          </div>

          {stage && (
            <MediaSession
              key={`${userId}:${props.sessionKey}`}
              imageTaskKey={
                props.mode === 'image' && userId && props.billingKeyId
                  ? imageTaskStorageKey(userId, props.sessionKey)
                  : null
              }
              canSavePresets={props.canSavePresets}
              mode={props.mode}
              currentModel={currentModel}
              variant={variant}
              presetUnavailable={presetUnavailable}
              videoVariants={videoVariants}
              onSelectVariant={(item) => setCapabilityChoice(choiceKey(item))}
              contractVersion={props.contractVersion}
              imageProfile={imageProfile}
              imagePrompts={imagePrompts}
              allowMultipleRequests={allowMultipleRequests}
              onAllowMultipleRequests={setAllowMultipleRequests}
              videoProfile={videoProfile}
              draft={hidePrompt ? '' : props.draft}
              onDraftChange={props.onDraftChange}
              keyGuide={props.keyGuide}
              needsKeySelection={props.needsKeySelection}
              onOpenKeyPicker={handleOpenKeyPicker}
              priceQuote={props.priceQuote}
              statusNotice={props.statusNotice}
              preset={props.preset}
              billingKeyId={props.billingKeyId}
              concurrency={props.concurrency}
              onRunningChange={props.onRunningChange}
              inputView={inputView}
              onPromptOptionalModeChange={setPromptOptionalMode}
              syncFromJsonRef={syncFromJsonRef}
              stage={stage}
              footerSlot={footerSlot}
              videoModeSlot={videoModeSlot}
            />
          )}
        </div>

        <div ref={setFooterSlot} className='pg-studio-footer-slot' />
      </div>
      <div
        ref={setStage}
        className={cn(
          'pg-panel',
          props.currentModel ? 'pg-stage-panel' : 'pg-preview-panel'
        )}
      />
    </div>
  )
}

function MediaSession(
  props: Omit<MultimodalStudioProps, 'billing' | 'sessionKey'> & {
    imageTaskKey: string | null
    variant?: ModelVariant
    presetUnavailable: boolean
    videoVariants: { variant: ModelVariant; profile: VideoModelProfile }[]
    onSelectVariant: (item: ModelVariant) => void
    imageProfile: ImageModelProfile
    imagePrompts?: string[]
    allowMultipleRequests: boolean
    onAllowMultipleRequests: (allow: boolean) => void
    videoProfile: VideoModelProfile
    inputView: 'form' | 'json'
    onPromptOptionalModeChange: (
      mode: 'none' | 'layer' | 'upscale' | 'video'
    ) => void
    syncFromJsonRef: MutableRefObject<(() => false | void) | null>
    stage: HTMLDivElement
    footerSlot: HTMLDivElement | null
    videoModeSlot: HTMLDivElement | null
  }
) {
  const { t, i18n } = useTranslation()
  const mode = props.mode
  const current = props.currentModel
  const prompt = props.draft
  const setPrompt = props.onDraftChange
  const { status } = useStatus()
  const baseUrl = resolveBaseUrl(status?.server_address)

  const hasModels = !!current
  const activeModel: MediaOption = {
    id: current?.model_name ?? '',
    vendor: current?.vendor_name ?? '',
  }

  const { imageProfile, videoProfile } = props
  const resolvedVideoEndpoint = useMemo(
    () => resolveVideoEndpointPath(current),
    [current]
  )
  const useGeminiNative = useMemo(
    () =>
      mode === 'image' &&
      (props.variant
        ? props.variant.protocol === 'google-images'
        : usesGeminiNativeImageEndpoint(
            imageProfile,
            current?.supported_endpoint_types
          )),
    [current?.supported_endpoint_types, imageProfile, mode, props.variant]
  )
  const imagePreset =
    props.preset?.mode === 'image' ? props.preset.parameters : undefined
  const videoPreset =
    props.preset?.mode === 'video' ? props.preset.parameters : undefined
  const audioPreset =
    props.preset?.mode === 'audio' ? props.preset.parameters : undefined
  const [videoParams, setVideoParams] = useState<VideoStudioParams>(() =>
    createDefaultVideoParams(videoProfile, videoPreset)
  )
  const [videoMedia, setVideoMedia] = useState<VideoMediaItem[]>([])
  const userChangedDeliveryModeRef = useRef(false)
  const [autoImageSize, setAutoImageSize] = useState(
    () =>
      (!imagePreset?.imageSize || imagePreset.imageSize === 'auto') &&
      (!imagePreset?.aspectRatio || imagePreset.aspectRatio === 'auto')
  )
  const [imageFormParams, setImageParams] = useState<ImageStudioParams>(() =>
    createDefaultImageParams(
      imageProfile,
      imagePreset,
      current?.image_delivery_mode,
      { useGeminiNative }
    )
  )
  useEffect(() => {
    setVideoParams((prev) =>
      reconcileVideoParams(prev, videoProfile, videoMedia)
    )
  }, [videoMedia, videoProfile])
  useEffect(() => {
    if (mode !== 'image' || userChangedDeliveryModeRef.current) return
    const nextDefaults = createDefaultImageParams(
      imageProfile,
      imagePreset,
      current?.image_delivery_mode,
      { useGeminiNative }
    )
    setImageParams((prev) =>
      prev.asyncTask === nextDefaults.asyncTask &&
      prev.stream === nextDefaults.stream
        ? prev
        : {
            ...prev,
            asyncTask: nextDefaults.asyncTask,
            stream: nextDefaults.stream,
          }
    )
  }, [
    current?.image_delivery_mode,
    imagePreset,
    imageProfile,
    mode,
    useGeminiNative,
  ])
  useEffect(() => {
    if (!props.variant || mode !== 'image') return
    setImageParams((prev) => ({
      ...prev,
      sizeTier: imageProfile.resolutionTiers.includes(prev.sizeTier)
        ? prev.sizeTier
        : imageProfile.defaultSizeTier,
      aspectRatio: imageProfile.sizeSpec.aspectRatios.includes(prev.aspectRatio)
        ? prev.aspectRatio
        : imageProfile.defaultAspectRatio,
      sizeMode: imageProfile.sizeSpec.supportsCustomPixels
        ? prev.sizeMode
        : imageProfile.defaultSizeMode,
      quality: imageProfile.qualityOptions.includes(prev.quality)
        ? prev.quality
        : imageProfile.defaultQuality,
      outputFormat: imageProfile.outputFormats.includes(prev.outputFormat)
        ? prev.outputFormat
        : imageProfile.defaultOutputFormat,
      background: imageProfile.backgroundOptions.includes(prev.background)
        ? prev.background
        : imageProfile.defaultBackground,
      complexity: imageProfile.complexityOptions.includes(prev.complexity)
        ? prev.complexity
        : imageProfile.defaultComplexity,
      imageCount: Math.min(
        prev.imageCount,
        Math.max(MAX_INDEPENDENT_IMAGES, imageProfile.maxImageCount)
      ),
      layerDecomposition:
        imageProfile.supportsLayerDecomposition && prev.layerDecomposition,
      layerSizeTier: imageProfile.layerResolutionTiers.includes(
        prev.layerSizeTier
      )
        ? prev.layerSizeTier
        : imageProfile.defaultLayerSizeTier,
      layerMaxImages: imageProfile.supportsLayerDecompositionOptions
        ? Math.min(prev.layerMaxImages, imageProfile.maxLayers)
        : prev.layerMaxImages,
      thinkingLevel: imageProfile.thinkingLevelOptions.includes(
        prev.thinkingLevel
      )
        ? prev.thinkingLevel
        : imageProfile.defaultThinkingLevel,
      pixelSize:
        imageProfile.sizeSpec.strategy === 'discrete_presets' &&
        !imageProfile.sizePresets.some(
          (preset) => preset.value === prev.pixelSize
        )
          ? imageProfile.defaultPixelSize
          : prev.pixelSize,
      watermark: imageProfile.supportsWatermark ? prev.watermark : undefined,
    }))
  }, [imageProfile, mode, props.variant])
  const speech = speechOptions(props.variant)
  const [chosenVoice, setVoice] = useState(audioPreset?.voice)
  const [chosenFormat, setAudioFormat] = useState(audioPreset?.audioFormat)
  const [chosenSpeed, setSpeed] = useState(audioPreset?.speed)
  const voice =
    speech.voices.find((item) => item === chosenVoice) ?? speech.defaultVoice
  const audioFormat =
    speech.formats.find((item) => item === chosenFormat) ?? speech.defaultFormat
  const speed =
    chosenSpeed !== undefined &&
    chosenSpeed >= speech.minSpeed &&
    chosenSpeed <= speech.maxSpeed
      ? chosenSpeed
      : speech.defaultSpeed
  const allowVoiceInstructions = speech.allowInstructions
  const [instructions, setInstructions] = useState(
    audioPreset?.instructions ?? ''
  )
  const [references, setReferences] = useState<ImageReferenceItem[]>([])
  const v2Image =
    mode === 'image' &&
    current?.model_contract?.spec_version === 2 &&
    props.variant?.category === 'image'
  // 仅派生本次编辑的有效参数，移除或重排首图时不能把上张图的尺寸带给下一次请求。
  const sourceSize =
    v2Image && autoImageSize ? references[0]?.measuredSize : undefined
  const effectivePrompt = prompt.trim()
  const imagePlan = useMemo(
    () =>
      planImageRequests({
        model: activeModel.id,
        prompt: effectivePrompt,
        allowMultipleRequests: props.allowMultipleRequests,
        prompts: props.imagePrompts,
        profile: imageProfile,
        params: imageFormParams,
        references: references.map((item) => item.url),
        sourceSize,
        useGeminiNative,
      }),
    [
      activeModel.id,
      effectivePrompt,
      props.allowMultipleRequests,
      props.imagePrompts,
      imageProfile,
      imageFormParams,
      references,
      sourceSize,
      useGeminiNative,
    ]
  )
  const imageParams = imagePlan.params
  const formImage = mode === 'image' && props.inputView === 'form'
  const independent = formImage && imagePlan.requests.length > 1
  const [jsonDraft, setJsonDraft] = useState('')
  const [jsonDirty, setJsonDirty] = useState(false)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  const layerDecompositionEnabled =
    mode === 'image' &&
    imageProfile.supportsLayerDecomposition &&
    imageParams.layerDecomposition
  const geminiUpscaleEnabled =
    mode === 'image' &&
    useGeminiNative &&
    imageProfile.geminiImageTaskOptions.includes('upscale') &&
    imageParams.geminiImageTask === 'upscale'
  const activeVideoMedia = useMemo(
    () => getActiveVideoMedia(videoMedia, videoParams.videoTask),
    [videoMedia, videoParams.videoTask]
  )
  const videoPromptOptional =
    mode === 'video' &&
    isVideoPromptOptional(videoProfile, videoParams, activeVideoMedia)
  const { onPromptOptionalModeChange } = props
  useEffect(() => {
    if (geminiUpscaleEnabled) {
      onPromptOptionalModeChange('upscale')
    } else if (layerDecompositionEnabled) {
      onPromptOptionalModeChange('layer')
    } else if (videoPromptOptional) {
      onPromptOptionalModeChange('video')
    } else {
      onPromptOptionalModeChange('none')
    }
  }, [
    geminiUpscaleEnabled,
    layerDecompositionEnabled,
    onPromptOptionalModeChange,
    videoPromptOptional,
  ])

  const [pendingImageTasks, setPendingImageTasks] = useState(() =>
    loadPendingImageTasks(props.imageTaskKey)
  )
  const pendingImageTask = pendingImageTasks[0]
  const owner = useAuthStore((state) => state.auth.user?.id)
  const speechKey =
    mode === 'audio' && owner && props.billingKeyId
      ? speechScope('playground', owner, props.billingKeyId, activeModel.id)
      : null
  const [speechTasks, setSpeechTasks] = useState(() =>
    speechKey ? pendingSpeech(speechKey) : []
  )
  const [recoveringSpeech, setRecoveringSpeech] = useState('')
  const receipts = useRef(pendingImageTasks)
  const batchResults = useRef<GeneratedImageItem[][]>([])
  const [confirmNewTask, setConfirmNewTask] = useState(false)
  const [runStatus, setRunStatus] = useState<
    'idle' | 'running' | 'done' | 'error' | 'paused' | 'stopped'
  >(pendingImageTask || speechTasks.length ? 'paused' : 'idle')
  const [runElapsedMs, setRunElapsedMs] = useState(0)
  const imageRunStartedAt = useRef<number | undefined>(undefined)
  const [partialPreviewImage, setPartialPreviewImage] =
    useState<GeneratedImageItem | null>(null)
  const [partialPreviewCount, setPartialPreviewCount] = useState(0)
  const [imageAsyncStatus, setImageAsyncStatus] = useState<{
    taskId: string
    status: string
    progress?: number
    retrying?: boolean
  } | null>(null)
  const { onRunningChange } = props
  const pendingRun = useRef<AbortController | null>(null)
  useEffect(() => () => pendingRun.current?.abort(), [])
  useEffect(() => {
    onRunningChange(runStatus === 'running')
    if (runStatus === 'running') return () => onRunningChange(false)
  }, [onRunningChange, runStatus])
  useEffect(() => {
    if (runStatus !== 'running') return
    const startedAt = imageRunStartedAt.current ?? Date.now()
    setRunElapsedMs(Date.now() - startedAt)
    const timer = window.setInterval(() => {
      setRunElapsedMs(Date.now() - startedAt)
    }, 100)
    return () => window.clearInterval(timer)
  }, [runStatus])
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [generatedImages, setGeneratedImages] = useState<GeneratedImageItem[]>(
    []
  )
  const [generatedImageBatch, setGeneratedImageBatch] =
    useState<GeneratedImageBatchMeta | null>(null)
  const [selectedImageIndex, setSelectedImageIndex] = useState(0)
  const [generatedVideoUrl, setGeneratedVideoUrl] = useState<string | null>(
    null
  )
  const [videoTaskInfo, setVideoTaskInfo] =
    useState<VideoAsyncTaskState | null>(null)
  const [audioResult, setAudioResult] = useState<{
    url: string
    voice: string
    format: string
    speed: number
  }>()
  const audioUrl = audioResult?.url
  const [isAudioPlaying, setIsAudioPlaying] = useState(false)
  const [audioProgress, setAudioProgress] = useState(0)
  const [audioDurationSec, setAudioDurationSec] = useState(6)
  const [sessionRuns, setSessionRuns] = useState<SessionRunRecord[]>([])
  const audioElementRef = useRef<HTMLAudioElement>(null)
  const runSeqRef = useRef(0)

  useEffect(() => {
    return () => {
      if (audioUrl) {
        URL.revokeObjectURL(audioUrl)
      }
    }
  }, [audioUrl])

  useEffect(() => {
    return () => {
      if (generatedVideoUrl && generatedVideoUrl.startsWith('blob:')) {
        URL.revokeObjectURL(generatedVideoUrl)
      }
    }
  }, [generatedVideoUrl])

  const formImageRoute = imagePlan.requests[0].route

  const payloadObject = useMemo(() => {
    if (props.mode === 'video') {
      return buildVideoRequestPayload({
        model: activeModel.id,
        prompt: effectivePrompt,
        profile: videoProfile,
        params: videoParams,
        media: videoMedia,
      })
    }
    if (props.mode === 'image') {
      return imagePlan.requests[0].payload
    }
    return {
      model: activeModel.id,
      voice,
      input: effectivePrompt,
      response_format: audioFormat,
      speed,
      ...(allowVoiceInstructions && instructions.trim()
        ? { instructions: instructions.trim() }
        : {}),
    }
  }, [
    activeModel.id,
    allowVoiceInstructions,
    audioFormat,
    effectivePrompt,
    imagePlan,
    instructions,
    props.mode,
    speed,
    videoMedia,
    videoParams,
    videoProfile,
    voice,
  ])

  const payloadJson = useMemo(
    () => JSON.stringify(payloadObject, null, 2),
    [payloadObject]
  )

  const activeJsonText =
    props.inputView === 'json' && jsonDirty ? jsonDraft : payloadJson
  const editedImageProfile =
    mode === 'image' && props.inputView === 'json' ? imageProfile : undefined
  const parsedJson = useMemo(() => {
    const result = parseEditedJsonPayload(activeJsonText, editedImageProfile)
    if (
      result.ok &&
      mode === 'audio' &&
      !allowVoiceInstructions &&
      typeof result.value.instructions === 'string' &&
      !result.value.instructions.trim()
    ) {
      delete result.value.instructions
    }
    if (result.ok && mode === 'video' && props.inputView === 'json') {
      const error = orbisVideoParameterError(result.value, videoProfile)
      if (error) {
        return {
          ok: false as const,
          errorKey: 'Invalid request parameters: {{error}}',
          error,
        }
      }
    }
    return result
  }, [
    activeJsonText,
    allowVoiceInstructions,
    editedImageProfile,
    mode,
    props.inputView,
    videoProfile,
  ])

  const effectiveImageRoute = useMemo(() => {
    if (props.mode !== 'image') return formImageRoute
    if (props.inputView === 'json' && jsonDirty && parsedJson.ok) {
      const jsonPrompt = extractPromptFromImagePayload(parsedJson.value) ?? ''
      const jsonRefCount = extractImageReferenceCountFromPayload(
        parsedJson.value
      )
      const jsonLayerMode = parsedJson.value.layer_decomposition === true
      return resolveImageRoute({
        prompt: jsonPrompt,
        referenceCount: jsonRefCount,
        layerDecomposition: jsonLayerMode,
        alwaysUseEditsWithReferences:
          imageProfile.referenceRoutingMode === 'always-edits',
        alwaysUseGenerationsWithReferences:
          imageProfile.referenceRoutingMode === 'always-generations',
      })
    }
    return formImageRoute
  }, [
    formImageRoute,
    imageProfile.referenceRoutingMode,
    jsonDirty,
    parsedJson,
    props.inputView,
    props.mode,
  ])

  const resolvedImageEndpoint = useGeminiNative
    ? getGeminiImageEndpointPath(activeModel.id)
    : effectiveImageRoute.endpoint
  const endpointPath = getEndpointPath(
    props.mode,
    props.mode === 'image' ? resolvedImageEndpoint : undefined,
    props.mode === 'video' ? resolvedVideoEndpoint : undefined
  )

  let activePayloadForSend: Record<string, unknown> | null = payloadObject
  if (props.inputView === 'json') {
    activePayloadForSend = parsedJson.ok ? parsedJson.value : null
    if (mode === 'audio' && activePayloadForSend) {
      activePayloadForSend = {
        voice: speech.defaultVoice,
        response_format: speech.defaultFormat,
        speed: speech.defaultSpeed,
        ...activePayloadForSend,
      }
    }
  }
  const activePayloadJson =
    mode === 'audio' && activePayloadForSend
      ? JSON.stringify(activePayloadForSend, null, 2)
      : activeJsonText

  props.syncFromJsonRef.current = () => {
    // 表单没有蒙版输入，也不能无损表示不受支持的尺寸；保留原稿，不改写编辑区域。
    if (
      v2Image &&
      jsonDirty &&
      parsedJson.ok &&
      ('mask' in parsedJson.value ||
        (imageProfile.sizeSpec.strategy === 'lookup_table' &&
          !useGeminiNative &&
          ('aspect_ratio' in parsedJson.value ||
            'aspectRatio' in parsedJson.value ||
            'ratio' in parsedJson.value ||
            'resolution' in parsedJson.value)) ||
        contractError === 'size' ||
        contractError === 'resolution' ||
        contractError === 'aspect_ratio')
    ) {
      return false
    }
    // 无效的参考图不能回填为远程预览或被表单静默丢弃，保留原稿供用户修正。
    if (
      jsonDirty &&
      contractError &&
      (props.mode === 'audio' ||
        (props.mode === 'image' &&
          (imageProfile.referenceInput ||
            imageProfile.maxReferenceBytes ||
            imageProfile.seedreamTransfer)))
    ) {
      return false
    }
    if (!jsonDirty || !parsedJson.ok) {
      setJsonDirty(false)
      setJsonDraft('')
      return
    }
    const record = parsedJson.value
    if (props.mode === 'image') {
      const extractedPrompt = extractPromptFromImagePayload(record)
      if (extractedPrompt !== undefined) {
        setPrompt(extractedPrompt)
      } else if (record.layer_decomposition === true) {
        setPrompt('')
      }
      const extractedRefs = extractReferencesFromPayload(record)
      if (extractedRefs !== undefined) {
        setReferences(
          extractedRefs.map((url, idx) => ({
            id: `ref-json-${Date.now()}-${idx}`,
            url,
          }))
        )
      } else {
        setReferences([])
      }
      if (
        typeof record.async === 'boolean' ||
        typeof record.stream === 'boolean'
      ) {
        userChangedDeliveryModeRef.current = true
      }
      setAutoImageSize(false)
      props.onAllowMultipleRequests(false)
      setImageParams((prev) =>
        syncImageParamsFromJson(record, imageProfile, {
          ...prev,
          imageCount: 1,
        })
      )
    } else if (props.mode === 'video') {
      if (typeof record.prompt === 'string') setPrompt(record.prompt)
      setVideoParams((prev) =>
        syncVideoParamsFromJson(record, videoProfile, prev)
      )
      setVideoMedia(
        extractVideoMediaFromPayload(
          record,
          videoProfile,
          videoParams.videoTask
        )
      )
    } else {
      if (typeof record.input === 'string') setPrompt(record.input)
      setVoice(speech.voices.find((item) => item === record.voice))
      setAudioFormat(
        speech.formats.find((item) => item === record.response_format)
      )
      setSpeed(typeof record.speed === 'number' ? record.speed : undefined)
      setInstructions(
        typeof record.instructions === 'string' ? record.instructions : ''
      )
    }
    setJsonDirty(false)
    setJsonDraft('')
  }

  const effectiveImageTask = imageTaskFor(effectiveImageRoute, props.variant)

  const layerNeedsSingleReference =
    mode === 'image' &&
    props.inputView === 'form' &&
    layerDecompositionEnabled &&
    references.length !== 1
  const geminiUpscaleNeedsReference =
    mode === 'image' &&
    props.inputView === 'form' &&
    geminiUpscaleEnabled &&
    references.length === 0
  const videoValidation = useMemo(
    () =>
      mode === 'video' && (props.inputView === 'form' || !jsonDirty)
        ? validateVideoParams({
            profile: videoProfile,
            params: videoParams,
            media: activeVideoMedia,
            prompt: effectivePrompt,
          })
        : null,
    [
      effectivePrompt,
      jsonDirty,
      mode,
      props.inputView,
      activeVideoMedia,
      videoParams,
      videoProfile,
    ]
  )
  const videoParamBlocked = Boolean(
    videoValidation &&
    !videoValidation.valid &&
    videoValidation.reason !== '请输入视频提示词。'
  )
  const editPresetNeedsReference =
    mode === 'image' &&
    !!props.variant &&
    imagePreset?.imageTask === 'edit' &&
    effectiveImageRoute.intent === 'text-to-image'
  const insufficientReferences =
    editPresetNeedsReference ||
    layerNeedsSingleReference ||
    geminiUpscaleNeedsReference ||
    videoParamBlocked

  const customPixelValidation =
    mode === 'image' &&
    props.inputView === 'form' &&
    !layerDecompositionEnabled &&
    imageProfile.sizeSpec.supportsCustomPixels &&
    imageParams.sizeMode === 'pixels'
      ? validateImagePixelSize(imageParams.pixelSize, imageProfile)
      : null
  const invalidCustomPixels = Boolean(
    customPixelValidation && !customPixelValidation.valid
  )

  const checkPayload =
    mode === 'audio' ||
    (mode === 'image' &&
      (imageProfile.publicHttpsReferencesOnly ||
        imageProfile.referenceInput ||
        imageProfile.maxReferenceBytes ||
        imageProfile.seedreamTransfer)) ||
    (props.inputView === 'json' && jsonDirty && parsedJson.ok)
  const contractInput = useMemo(
    () => ({
      model: current,
      variant: props.variant,
      image: imageParams,
      imageProfile,
      imageReferences: references.length,
      video: videoParams,
      videoProfile,
      videoMedia: activeVideoMedia,
    }),
    [
      current,
      props.variant,
      imageParams,
      imageProfile,
      references.length,
      videoParams,
      videoProfile,
      activeVideoMedia,
    ]
  )
  const contractError = mediaContractError({
    ...contractInput,
    edited:
      checkPayload && activePayloadForSend ? activePayloadForSend : undefined,
  })
  const supportedSceneModel =
    !!current &&
    !props.presetUnavailable &&
    !contractError &&
    supportsStudioTask(
      current,
      mode,
      mode === 'image' ? effectiveImageTask : videoParams.videoTask
    )
  const selectedKey = props.billingKeyId
  const keyAllowed = !!selectedKey
  const jsonInvalid = props.inputView === 'json' && !parsedJson.ok
  // 逐图先校验整组，不能在最后一段被拒绝前就发出前面的付费请求。
  const imageParamError = useMemo(() => {
    if (!formImage || !effectivePrompt) return
    for (const [index, job] of imagePlan.requests.entries()) {
      // 同词复用完全相同的请求对象，无需多次校验同一份内联图像。
      if (index > 0 && job === imagePlan.requests[0]) continue
      let error = midjourneyParameterError(job.payload, imageProfile)
      if (independent && current) {
        error ??= mediaContractError({ ...contractInput, edited: job.payload })
        if (
          extractImageReferenceCountFromPayload(job.payload) !==
          references.length
        ) {
          error ??= t('Reference images')
        }
        if (
          !supportsStudioTask(
            current,
            'image',
            imageTaskFor(job.route, props.variant)
          )
        ) {
          error ??= job.endpoint
        }
      }
      if (error) return independent ? `#${index + 1} · ${error}` : error
    }
  }, [
    formImage,
    effectivePrompt,
    imagePlan,
    imageProfile,
    independent,
    current,
    contractInput,
    references.length,
    props.variant,
    t,
  ])
  const imagePromptInvalid =
    formImage &&
    (imagePlan.overLimit ||
      imagePlan.invalidPrompts ||
      imagePlan.needsSelection)

  const jsonHasPromptOrLayer = (() => {
    if (props.inputView !== 'json') return true
    if (!parsedJson.ok) return false
    if (mode === 'image') {
      if (parsedJson.value.layer_decomposition === true) return true
      const rawGenConfig = (parsedJson.value.generationConfig ??
        parsedJson.value.generation_config) as
        | Record<string, unknown>
        | undefined
      const rawImageConfig = (rawGenConfig?.imageConfig ??
        rawGenConfig?.image_config) as Record<string, unknown> | undefined
      if (
        typeof rawImageConfig?.task === 'string' &&
        rawImageConfig.task.trim().toUpperCase() === 'UPSCALE'
      ) {
        return extractImageReferenceCountFromPayload(parsedJson.value) > 0
      }
      const extracted = extractPromptFromImagePayload(parsedJson.value)
      return typeof extracted === 'string' && extracted.trim().length > 0
    }
    if (mode === 'audio') {
      return (
        typeof parsedJson.value.input === 'string' &&
        parsedJson.value.input.trim().length > 0
      )
    }
    const extractedJsonMedia = extractVideoMediaFromPayload(
      parsedJson.value,
      videoProfile,
      videoParams.videoTask
    )
    if (isVideoPromptOptional(videoProfile, videoParams, extractedJsonMedia)) {
      return true
    }
    return (
      typeof parsedJson.value.prompt === 'string' &&
      parsedJson.value.prompt.trim().length > 0
    )
  })()

  const promptReady =
    props.inputView === 'json'
      ? jsonHasPromptOrLayer
      : Boolean(effectivePrompt) ||
        layerDecompositionEnabled ||
        geminiUpscaleEnabled ||
        videoPromptOptional

  let blockingReason: string | undefined
  if (jsonInvalid) {
    blockingReason = t(parsedJson.errorKey, { error: parsedJson.error })
  } else if (props.presetUnavailable) {
    blockingReason = t('This model is not available for this preset.')
  } else if (editPresetNeedsReference) {
    blockingReason = t('Add reference materials first ({{count}} required).', {
      count: 1,
    })
  } else if (layerNeedsSingleReference) {
    blockingReason = t(
      'Layer decomposition requires exactly 1 reference image.'
    )
  } else if (formImage && imagePlan.needsSelection) {
    blockingReason = t(
      'Select the image count again to allow separate requests.'
    )
  } else if (imagePromptInvalid) {
    blockingReason = imagePlan.overLimit
      ? t('Use up to {{limit}} independent image prompts.', {
          limit: MAX_INDEPENDENT_IMAGES,
        })
      : t('Use one --- line and a non-empty prompt for each selected image.')
  } else if (imageParamError || contractError) {
    blockingReason = t('Invalid request parameters: {{error}}', {
      error: imageParamError || contractError,
    })
  } else if (!supportedSceneModel) {
    if (mode === 'image' || mode === 'video') {
      blockingReason = t('This model does not have {{endpoint}} configured.', {
        endpoint: endpointPath,
      })
    } else {
      blockingReason = t('This model is not available for this preset.')
    }
  } else if (geminiUpscaleNeedsReference) {
    blockingReason = t(
      'Please add at least one reference image for direct upsampling.'
    )
  } else if (videoParamBlocked && videoValidation?.reason) {
    blockingReason = videoValidation.reason
  } else if (customPixelValidation && !customPixelValidation.valid) {
    if (customPixelValidation.reason === 'format') {
      blockingReason = t(
        'Enter dimensions in WIDTHxHEIGHT format (e.g. 2048x2048).'
      )
    } else if (customPixelValidation.reason === 'multiple') {
      blockingReason = t(
        'Width and height must both be multiples of {{multiple}} px.',
        { multiple: imageProfile.pixelRange?.edgeMultiple ?? 16 }
      )
    } else if (customPixelValidation.reason === 'maxEdge') {
      blockingReason = t('Each edge must not exceed {{maxEdge}} px.', {
        maxEdge: imageProfile.pixelRange?.maxEdge ?? 3840,
      })
    } else if (customPixelValidation.reason === 'ratio') {
      const limit = imageProfile.pixelRange?.maxRatio
      if (limit === 3) {
        blockingReason = t('Aspect ratio must stay between 1:3 and 3:1.')
      } else if (limit === 16) {
        blockingReason = t('Aspect ratio must stay between 1:16 and 16:1.')
      } else {
        blockingReason = `${t('Aspect ratio')}: 1:${limit} – ${limit}:1`
      }
    } else {
      blockingReason = t(
        'Total pixels are outside the supported range for this model.'
      )
    }
  } else if (!keyAllowed) {
    blockingReason = t('Choose a key that allows this model and group.')
  }

  const curlCommand = useMemo(() => {
    const variantLine = props.variant?.variant_id
      ? `  -H "X-Magi-Contract-Variant: ${props.variant.variant_id}" \\\n`
      : ''
    const versionLine = props.contractVersion
      ? `  -H "X-Magi-Contract-Version: ${props.contractVersion}" \\\n${variantLine}`
      : ''
    const authHeaderLine = useGeminiNative
      ? '  -H "x-goog-api-key: $MAGIROUTER_API_KEY"'
      : '  -H "Authorization: Bearer $MAGIROUTER_API_KEY"'
    return `curl ${baseUrl}${endpointPath} \\\n${authHeaderLine} \\\n${versionLine}  -H "Content-Type: application/json" \\\n  -d '${activePayloadJson}'`
  }, [
    activePayloadJson,
    baseUrl,
    endpointPath,
    useGeminiNative,
    props.contractVersion,
    props.variant?.variant_id,
  ])

  const copyWithFeedback = async (key: string, value: string) => {
    const copied = await copyToClipboard(value)
    if (!copied) return
    setCopiedKey(key)
    window.setTimeout(() => {
      setCopiedKey((current) => (current === key ? null : current))
    }, 1800)
  }

  const maxImageReferences = layerDecompositionEnabled
    ? Math.min(1, imageProfile.maxReferences)
    : imageProfile.maxReferences

  const appendReferenceItem = (url: string, name?: string) => {
    const cleaned = url.trim()
    const maxLimit = mode === 'image' ? maxImageReferences : 9
    if (!cleaned) return
    const entryId = `ref-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    setReferences((prev) => {
      if (prev.length >= maxLimit) return prev
      return [...prev, { id: entryId, url: cleaned, name }]
    })
    if (
      mode === 'image' &&
      imageProfile.supportsSvgOutput &&
      imageParams.outputFormat === 'svg'
    ) {
      const outputFormat = imageEditOutputFormat(imageProfile)
      if (outputFormat) {
        setImageParams((prev) =>
          prev.outputFormat === 'svg' ? { ...prev, outputFormat } : prev
        )
      }
    }
  }

  const measureReference = (id: string, width: number, height: number) => {
    const measuredSize = formatPixelSizeFromDimensions(width, height)
    if (!measuredSize) return
    setReferences((prev) => {
      const index = prev.findIndex((entry) => entry.id === id)
      if (index < 0 || prev[index].measuredSize === measuredSize) return prev
      const next = [...prev]
      next[index] = { ...prev[index], measuredSize }
      return next
    })
  }

  const reorderReference = (fromIndex: number, toIndex: number) => {
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= references.length ||
      toIndex >= references.length ||
      fromIndex === toIndex
    ) {
      return
    }
    setReferences((prev) => {
      const next = [...prev]
      const [moved] = next.splice(fromIndex, 1)
      next.splice(toIndex, 0, moved)
      return next
    })
  }

  const removeReference = (index: number) => {
    setReferences((prev) => prev.filter((_, itemIdx) => itemIdx !== index))
  }

  // 模式和画质是选择器入口，不合并不同变体的参数或素材上限。
  const videoModes = orderVideoTaskModes(
    props.videoVariants.flatMap(({ profile }) => profile.modes)
  )
  const qualityModes = [
    ...new Set(
      props.videoVariants.flatMap(({ profile }) =>
        profile.protocol === videoProfile.protocol &&
        profile.modes.includes(videoParams.videoTask)
          ? (profile.qualityModes ?? [])
          : []
      )
    ),
  ]
  const handlePatchVideoParams = (patch: Partial<VideoStudioParams>) => {
    let targetProfile = videoProfile
    if (
      (patch.videoTask && !videoProfile.modes.includes(patch.videoTask)) ||
      (patch.qualityMode &&
        !videoProfile.qualityModes?.includes(patch.qualityMode))
    ) {
      const task = patch.videoTask ?? videoParams.videoTask
      const candidates = props.videoVariants.filter(
        ({ profile }) =>
          profile.modes.includes(task) &&
          (!patch.qualityMode ||
            (profile.protocol === videoProfile.protocol &&
              profile.qualityModes?.includes(patch.qualityMode)))
      )
      const target =
        candidates.find(
          ({ profile }) =>
            profile.protocol === videoProfile.protocol &&
            (!profile.resolutions.length ||
              profile.resolutions.includes(videoParams.resolution)) &&
            (!profile.qualityModes ||
              profile.qualityModes.includes(
                patch.qualityMode ?? videoParams.qualityMode
              ))
        ) ?? candidates[0]
      if (!target) return
      props.onSelectVariant(target.variant)
      targetProfile = target.profile
    }
    setVideoParams((prev) =>
      reconcileVideoParams({ ...prev, ...patch }, targetProfile, videoMedia)
    )
  }

  const handleAddVideoMedia = (
    role: VideoMediaRole,
    url: string,
    name?: string,
    durationSeconds?: number,
    sizeBytes?: number
  ) => {
    const cleaned = url.trim()
    if (!cleaned) return
    const entryId = `vmedia-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    setVideoMedia((prev) => [
      ...prev,
      { id: entryId, role, url: cleaned, name, durationSeconds, sizeBytes },
    ])
  }

  const handleRemoveVideoMedia = (id: string) => {
    setVideoMedia((prev) => prev.filter((item) => item.id !== id))
  }

  const handleMoveVideoMedia = (id: string, direction: -1 | 1) => {
    setVideoMedia((prev) => {
      const visible = getActiveVideoMedia(prev, videoParams.videoTask)
      const visibleIdx = visible.findIndex((item) => item.id === id)
      const swapVisibleIdx = visibleIdx + direction
      if (
        visibleIdx < 0 ||
        swapVisibleIdx < 0 ||
        swapVisibleIdx >= visible.length
      ) {
        return prev
      }
      const swapId = visible[swapVisibleIdx].id
      const index = prev.findIndex((item) => item.id === id)
      const targetIndex = prev.findIndex((item) => item.id === swapId)
      if (index < 0 || targetIndex < 0) return prev
      const next = [...prev]
      const temp = next[index]
      next[index] = next[targetIndex]
      next[targetIndex] = temp
      return next
    })
  }

  const handleReset = () => {
    setPrompt('')
    setVideoParams(createDefaultVideoParams(videoProfile))
    setVideoMedia([])
    userChangedDeliveryModeRef.current = false
    setAutoImageSize(true)
    setImageParams(
      createDefaultImageParams(
        imageProfile,
        undefined,
        current?.image_delivery_mode,
        { useGeminiNative }
      )
    )
    setVoice(undefined)
    setAudioFormat(undefined)
    setSpeed(undefined)
    setInstructions('')
    setReferences([])
    setJsonDirty(false)
    setJsonDraft('')
    setErrorMessage(null)
  }

  const handlePatchImageParams = (patch: Partial<ImageStudioParams>) => {
    if (patch.imageCount !== undefined) {
      props.onAllowMultipleRequests(patch.imageCount > 1)
    }
    if ('stream' in patch || 'asyncTask' in patch) {
      userChangedDeliveryModeRef.current = true
    }
    if (
      'sizeMode' in patch ||
      'layerSizeTier' in patch ||
      'sizeTier' in patch ||
      'aspectRatio' in patch ||
      'pixelSize' in patch
    ) {
      setAutoImageSize(false)
      setImageParams({
        ...imageParams,
        imageCount: imageFormParams.imageCount,
        ...patch,
      })
      return
    }
    setImageParams((prev) => ({ ...prev, ...patch }))
  }

  const appendRunRecord = (
    statusType: SessionRunRecord['status'],
    summary: string,
    options?: {
      id?: string
      taskId?: string
      billing?: (MediaBilling | Promise<MediaBilling>)[]
      shortfall?: ImageDeliveryShortfall
      pixelMismatch?: SessionRunPixelMismatch
    }
  ) => {
    const now = new Date()
    const timeLabel = `${String(now.getHours()).padStart(2, '0')}:${String(
      now.getMinutes()
    ).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`
    const recordId = options?.id ?? `run-${Date.now()}-${++runSeqRef.current}`
    setSessionRuns((prev) => [
      {
        id: recordId,
        mode: props.mode,
        model: activeModel.id,
        status: statusType,
        summary,
        timeLabel,
        taskId: options?.taskId,
        shortfall: options?.shortfall,
        pixelMismatch: options?.pixelMismatch,
      },
      ...prev.slice(0, 5),
    ])
    // Keep delivery independent of optional metadata. A late receipt can only
    // update its own run, not the current preview or a newer generation.
    if (!options?.billing?.length) return
    void Promise.all(options.billing).then((entries) => {
      const billed = new Map<string, MediaBilling>()
      for (const entry of entries) {
        if (entry.group) {
          billed.set(entry.receipt?.id ?? `group:${entry.group}`, entry)
        }
      }
      if (!billed.size) return
      const billing = [...billed.values()]
      const single = entries.length === 1 ? billing[0]?.receipt : undefined
      setSessionRuns((runs) =>
        runs.map((run) =>
          run.id === recordId
            ? {
                ...run,
                model: single?.model ?? run.model,
                taskId: run.taskId ?? single?.id,
                billing,
              }
            : run
        )
      )
    })
  }

  const handleGeneratedImageLoad = (itemId: string, img: HTMLImageElement) => {
    if (
      generatedImageBatch?.isSvg ||
      isSvgImageUrl(img.currentSrc || img.src)
    ) {
      return
    }
    const measured = formatPixelSizeFromDimensions(
      img.naturalWidth,
      img.naturalHeight
    )
    if (!measured) return
    setGeneratedImages((prev) => {
      let changed = false
      const next = prev.map((item) => {
        if (item.id !== itemId || item.measuredSize === measured) {
          return item
        }
        changed = true
        return { ...item, measuredSize: measured }
      })
      return changed ? next : prev
    })
  }

  useEffect(() => {
    if (!generatedImageBatch || generatedImages.length === 0) return
    const evaluation = evaluateImageBatchPixelMismatch({
      items: generatedImages,
      selectedIndex: 0,
      requestedPixelSize: generatedImageBatch.requestedPixelSize,
      isLayerOutput: generatedImageBatch.isLayerOutput,
    })
    const formatted = formatImageRunRecord({
      count: generatedImageBatch.count,
      durationLabel: generatedImageBatch.durationLabel,
      requestedSizeLabel: generatedImageBatch.requestedSizeLabel,
      evaluation,
      t,
    })
    setSessionRuns((prev) => {
      let changed = false
      const next = prev.map((run) => {
        if (run.id !== generatedImageBatch.runId) return run
        const sameSummary = run.summary === formatted.summary
        const sameMismatch =
          run.pixelMismatch?.requested === formatted.pixelMismatch?.requested &&
          run.pixelMismatch?.returned === formatted.pixelMismatch?.returned
        if (sameSummary && sameMismatch) return run
        changed = true
        return {
          ...run,
          summary: formatted.summary,
          pixelMismatch: formatted.pixelMismatch,
        }
      })
      return changed ? next : prev
    })
  }, [generatedImageBatch, generatedImages, t])

  const recordCompletedVideo = (runStartedAt: number) => {
    // 音驱与源片处理不提交时长，调用记录不能展示表单内部的占位秒数。
    const spec = formatVideoStageSpec(videoProfile, videoParams, videoMedia)
    const elapsed = formatElapsedDuration(Date.now() - runStartedAt, 'video')
    appendRunRecord(
      'done',
      ['视频生成完成', spec, elapsed].filter(Boolean).join(' · ')
    )
  }

  const downloadCompletedVideo = async (options: {
    taskId: string
    resultUrl?: string
    targetEndpoint: string
    bearerToken: string
    signal: AbortSignal
  }): Promise<string> => {
    const target = resolveVideoDownloadTarget(
      options.taskId,
      options.resultUrl,
      options.targetEndpoint
    )
    if (!target.requiresAuth) {
      return target.url
    }
    const downloadResponse = await fetch(target.url, {
      signal: options.signal,
      redirect: 'error',
      credentials: 'omit',
      method: 'GET',
      headers: {
        Authorization: options.bearerToken,
      },
    })
    if (!downloadResponse.ok) {
      const errJson = await downloadResponse.json().catch(() => null)
      throw new Error(
        extractErrorMessage(
          errJson,
          `视频已完成，但下载失败（HTTP ${downloadResponse.status}），可点击继续查询重试。`
        )
      )
    }
    const blob = await downloadResponse.blob()
    if (options.signal.aborted) return ''
    return URL.createObjectURL(blob)
  }

  const pollVideoTaskUntilDone = async (options: {
    taskId: string
    targetEndpoint: string
    bearerToken: string
    request: AbortController
    runStartedAt: number
    immediateFirstPoll: boolean
    initialPollCount?: number
  }) => {
    const { taskId, targetEndpoint, bearerToken, request, runStartedAt } =
      options
    const normalizedBase = targetEndpoint.replace(/\/+$/, '') || '/v1/videos'
    const pollUrl = `${normalizedBase}/${encodeURIComponent(taskId)}`
    let pollCount = options.initialPollCount ?? 0

    while (!request.signal.aborted) {
      if (!options.immediateFirstPoll || pollCount > 0) {
        await sleepAbortable(VIDEO_POLL_INTERVAL_MS, request.signal)
        if (request.signal.aborted) return
      }

      let pollResponse: Response
      try {
        pollResponse = await fetch(pollUrl, {
          signal: request.signal,
          redirect: 'error',
          credentials: 'omit',
          method: 'GET',
          headers: {
            Authorization: bearerToken,
          },
        })
      } catch (networkError) {
        if (request.signal.aborted) return
        const reason =
          networkError instanceof Error ? networkError.message : '网络波动'
        setVideoTaskInfo((prev) => ({
          taskId,
          rawStatus: prev?.rawStatus ?? 'running',
          state: prev?.state ?? 'running',
          progress: prev?.progress,
          resultUrl: prev?.resultUrl,
          errorMessage: reason,
          endpointPath: targetEndpoint,
          pollCount,
          lastUpdatedAt: Date.now(),
        }))
        throw new Error(
          `轮询暂时中断（${reason}）。任务 ${taskId} 仍在云端运行，请点击「继续查询」恢复，请勿重复提交。`
        )
      }

      const pollJson = await pollResponse.json().catch(() => null)
      if (request.signal.aborted) return
      if (!pollResponse.ok) {
        const errText = extractErrorMessage(
          pollJson,
          `状态查询失败（HTTP ${pollResponse.status}）`
        )
        setVideoTaskInfo((prev) => ({
          taskId,
          rawStatus: prev?.rawStatus ?? 'running',
          state: prev?.state ?? 'running',
          progress: prev?.progress,
          resultUrl: prev?.resultUrl,
          errorMessage: errText,
          endpointPath: targetEndpoint,
          pollCount,
          lastUpdatedAt: Date.now(),
        }))
        throw new Error(
          `${errText}。任务 ${taskId} 尚未丢失，请点击「继续查询」重试，请勿重复提交。`
        )
      }

      pollCount += 1
      const parsed = parseVideoTaskStatusResponse(pollJson, taskId)
      setVideoTaskInfo({
        taskId,
        rawStatus: parsed.rawStatus,
        state: parsed.state,
        progress: parsed.progress,
        resultUrl: parsed.resultUrl,
        errorMessage: parsed.errorMessage,
        endpointPath: targetEndpoint,
        pollCount,
        lastUpdatedAt: Date.now(),
      })

      if (parsed.state === 'failed') {
        throw new Error(parsed.errorMessage || `视频任务 ${taskId} 执行失败`)
      }

      if (parsed.state === 'completed') {
        const playableUrl = await downloadCompletedVideo({
          taskId,
          resultUrl: parsed.resultUrl,
          targetEndpoint,
          bearerToken,
          signal: request.signal,
        })
        if (request.signal.aborted) return
        setGeneratedVideoUrl(playableUrl)
        setRunStatus('done')
        recordCompletedVideo(runStartedAt)
        return
      }
    }
  }

  const handleResumeVideoTask = async (taskIdToResume: string) => {
    const cleanedTaskId = taskIdToResume.trim()
    if (!cleanedTaskId || pendingRun.current || !selectedKey) return

    const request = new AbortController()
    pendingRun.current = request
    setGeneratedVideoUrl(null)
    setRunStatus('running')
    setErrorMessage(null)
    const runStartedAt = Date.now()
    const targetEndpoint = videoTaskInfo?.endpointPath || endpointPath

    setVideoTaskInfo((prev) => ({
      taskId: cleanedTaskId,
      rawStatus: prev?.taskId === cleanedTaskId ? prev.rawStatus : 'recovering',
      state: prev?.taskId === cleanedTaskId ? prev.state : 'running',
      progress: prev?.taskId === cleanedTaskId ? prev.progress : undefined,
      resultUrl: prev?.taskId === cleanedTaskId ? prev.resultUrl : undefined,
      endpointPath: targetEndpoint,
      pollCount: prev?.taskId === cleanedTaskId ? prev.pollCount : 0,
      lastUpdatedAt: Date.now(),
    }))

    try {
      const apiKeyValue = await resolveApiKeyValue(selectedKey)
      if (request.signal.aborted) return
      const bearerToken = `Bearer ${apiKeyValue}`
      await pollVideoTaskUntilDone({
        taskId: cleanedTaskId,
        targetEndpoint,
        bearerToken,
        request,
        runStartedAt,
        immediateFirstPoll: true,
        initialPollCount:
          videoTaskInfo?.taskId === cleanedTaskId ? videoTaskInfo.pollCount : 0,
      })
    } catch (caughtError) {
      if (request.signal.aborted) return
      const message =
        caughtError instanceof Error
          ? caughtError.message
          : '任务恢复查询失败，请确认任务 ID 与当前密钥是否匹配。'
      setRunStatus('error')
      setErrorMessage(message)
      appendRunRecord('error', message)
    } finally {
      if (pendingRun.current === request) pendingRun.current = null
    }
  }

  // 多个回执可能在同一轮渲染前到达，必须用最新列表同步更新本地记录。
  const saveReceipts = (tasks: PendingImageTask[]) => {
    receipts.current = tasks
    setPendingImageTasks(tasks)
    savePendingImageTasks(props.imageTaskKey, tasks)
  }

  const clearImageTask = (taskId: string) => {
    setImageAsyncStatus(null)
    saveReceipts(receipts.current.filter((task) => task.taskId !== taskId))
  }

  const collectImages = (items: GeneratedImageItem[], index: number) => {
    batchResults.current[index] = items.map((item) => ({
      ...item,
      id: `${index}:${item.id}`,
      label: `#${index + 1}`,
    }))
    return batchResults.current.flat()
  }

  const pauseImagePolling = (error: unknown) => {
    setImageAsyncStatus(null)
    setRunStatus('paused')
    setErrorMessage(
      error instanceof Error ? error.message : t('Polling paused')
    )
  }

  const finishImageRun = (
    items: GeneratedImageItem[],
    requestedSizeInfo: RequestedImageSizeInfo,
    outputFormat: string,
    durationMs: number | undefined,
    receipt?: {
      taskId?: string
      shortfall?: ImageDeliveryShortfall
      billing?: (MediaBilling | Promise<MediaBilling>)[]
    }
  ) => {
    setGeneratedImages(items)
    setSelectedImageIndex(0)
    setPartialPreviewImage(null)
    setPartialPreviewCount(0)
    setRunStatus('done')
    const durationLabel =
      durationMs === undefined ? '' : formatElapsedDuration(durationMs, 'image')
    const batchIsLayerOutput = isLayerDecompositionOutput(items)
    const shortfall = batchIsLayerOutput ? undefined : receipt?.shortfall
    const count = shortfall?.delivered ?? items.length
    const batchEvaluation = evaluateImageBatchPixelMismatch({
      items,
      selectedIndex: 0,
      requestedPixelSize: requestedSizeInfo.requestedPixelSize,
      isLayerOutput: batchIsLayerOutput,
    })
    const runId = `run-${Date.now()}-${++runSeqRef.current}`
    setGeneratedImageBatch({
      runId,
      requestedPixelSize: requestedSizeInfo.requestedPixelSize,
      requestedSizeLabel: requestedSizeInfo.requestedLabel,
      count,
      durationLabel,
      isLayerOutput: batchIsLayerOutput,
      isSvg: outputFormat.toLowerCase() === 'svg',
    })
    const runRecordFields = formatImageRunRecord({
      count,
      durationLabel,
      requestedSizeLabel: requestedSizeInfo.requestedLabel,
      evaluation: batchEvaluation,
      t,
    })
    appendRunRecord('done', runRecordFields.summary, {
      id: runId,
      taskId: receipt?.taskId,
      billing: receipt?.billing,
      shortfall,
      pixelMismatch: runRecordFields.pixelMismatch,
    })
  }

  const pollImageTask = async (
    task: PendingImageTask,
    authorization: string,
    request: AbortController,
    interval = 0,
    suppliedUrl?: unknown,
    onComplete?: (
      items: GeneratedImageItem[],
      billing: Promise<MediaBilling>
    ) => void
  ) => {
    const pollUrl = imageTaskPollPath(task.taskId, suppliedUrl)
    let delay = interval
    while (!request.signal.aborted) {
      if (delay > 0) await sleepAbortable(delay, request.signal)
      if (request.signal.aborted) return
      const pollResponse = await fetchImageTaskStatus(
        pollUrl,
        authorization,
        request.signal,
        () => setImageAsyncStatus((prev) => prev && { ...prev, retrying: true })
      )
      if (!pollResponse || request.signal.aborted) return
      const pollJson = await pollResponse.json().catch(() => null)
      if (request.signal.aborted) return
      if (!pollResponse.ok) {
        throw new Error(
          extractErrorMessage(
            pollJson,
            t('Image task query interrupted (HTTP {{status}}).', {
              status: pollResponse.status,
            })
          )
        )
      }
      const pollRecord =
        pollJson && typeof pollJson === 'object'
          ? (pollJson as Record<string, unknown>)
          : null
      const returnedId = pollRecord?.task_id ?? pollRecord?.id
      if (
        typeof pollRecord?.status !== 'string' ||
        (returnedId !== undefined && returnedId !== task.taskId)
      ) {
        throw new Error(t('Invalid response'))
      }
      const pollStatus = pollRecord.status.trim().toLowerCase()
      if (pollStatus === 'completed' || pollStatus === 'succeeded') {
        const items = extractGeneratedImagesFromPayload(
          pollJson,
          task.outputFormat
        )
        if (items.length === 0) throw new Error(t('No image returned.'))
        const billing = imageBillingReceipt(
          '',
          pollResponse,
          undefined,
          request.signal,
          task.taskId
        )
        if (request.signal.aborted) return
        clearImageTask(task.taskId)
        if (onComplete) {
          onComplete(items, billing)
          return
        }
        finishImageRun(
          task.batchIndex === undefined
            ? items
            : collectImages(items, task.batchIndex),
          task,
          task.outputFormat,
          imageTaskDurationMs(task, pollRecord),
          {
            taskId: task.taskId,
            billing: [billing],
            shortfall:
              task.batchIndex === undefined
                ? imageDeliveryShortfall(
                    pollRecord,
                    items.length,
                    task.requestedImageCount
                  )
                : undefined,
          }
        )
        return
      }
      if (['failed', 'error', 'cancelled', 'canceled'].includes(pollStatus)) {
        clearImageTask(task.taskId)
        const pollErrorObj =
          pollRecord?.error && typeof pollRecord.error === 'object'
            ? (pollRecord.error as Record<string, unknown>)
            : null
        const failMessage =
          (typeof pollErrorObj?.message === 'string' &&
            pollErrorObj.message.trim()) ||
          extractErrorMessage(pollJson, t('Async image task failed.'))
        if (onComplete) throw new Error(failMessage)
        setRunStatus('error')
        setErrorMessage(failMessage)
        appendRunRecord('error', failMessage, { taskId: task.taskId })
        return
      }
      if (
        !['queued', 'submitted', 'in_progress', 'running'].includes(pollStatus)
      ) {
        throw new Error(t('Invalid response'))
      }
      delay = imagePollInterval(pollRecord.poll_interval_ms ?? delay)
      if (!onComplete) {
        setImageAsyncStatus({
          taskId: task.taskId,
          status: pollStatus,
          progress: imageProgress(pollRecord.progress),
        })
      }
    }
  }

  const resumeImageTask = async (task: PendingImageTask) => {
    if (!selectedKey || pendingRun.current) return
    imageRunStartedAt.current = task.startedAt
    const request = new AbortController()
    pendingRun.current = request
    setRunStatus('running')
    setErrorMessage(null)
    setImageAsyncStatus({
      taskId: task.taskId,
      status: 'in_progress',
    })
    try {
      const apiKeyValue = await resolveApiKeyValue(selectedKey)
      const authHeader = `Bearer ${apiKeyValue}`
      if (request.signal.aborted) return
      await pollImageTask(task, authHeader, request)
    } catch (error) {
      if (!request.signal.aborted) pauseImagePolling(error)
    } finally {
      if (pendingRun.current === request) pendingRun.current = null
    }
  }

  const runSpeech = async (
    input: { body: Record<string, unknown> } | { resume: SpeechReceipt }
  ) => {
    if (!selectedKey || !speechKey || pendingRun.current) return
    const request = new AbortController()
    pendingRun.current = request
    setRunStatus('running')
    setErrorMessage(null)
    setRecoveringSpeech('')
    try {
      const key = await resolveApiKeyValue(selectedKey)
      if (request.signal.aborted) return
      const { blob, receipt, billing } = await requestSpeech(
        {
          endpoint: endpointPath,
          headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
            ...mediaContractHeaders(props.contractVersion, props.variant),
          },
          model: activeModel.id,
          scope: speechKey,
          mainSite: true,
          signal: request.signal,
          current: () => useAuthStore.getState().auth.user?.id === owner,
          wait: sleepAbortable,
          onReceipt: () => setSpeechTasks(pendingSpeech(speechKey)),
          onRecover: setRecoveringSpeech,
        },
        input
      )
      if (request.signal.aborted) return
      const body = 'body' in input ? input.body : undefined
      const result = {
        url: URL.createObjectURL(blob),
        voice: receipt?.voice ?? String(body?.voice),
        format: receipt?.format ?? String(body?.response_format),
        speed: receipt?.speed ?? Number(body?.speed),
      }
      setAudioResult(result)
      setAudioProgress(0)
      setIsAudioPlaying(false)
      setRunStatus('done')
      appendRunRecord(
        'done',
        `合成成功 · ${result.voice} · ${result.format.toUpperCase()}`,
        { taskId: receipt?.taskId, billing: billing && [billing] }
      )
      if (receipt) clearSpeechReceipt(speechKey, receipt)
    } catch (error) {
      if (request.signal.aborted) return
      const pending =
        error instanceof SpeechRecoveryError && error.reason === 'pending'
      let message = t('Request failed')
      if (error instanceof SpeechRecoveryError) {
        if (error.reason === 'expired') message = t('Expired')
        if (error.reason === 'failed') message = t('Task failed')
        if (pending) {
          message = t(
            'The previous task may still be running. A new generation may incur another charge.'
          )
        }
        if (error.status) message += ` (HTTP ${error.status})`
      } else if (error instanceof Error) message = error.message
      setRunStatus(pending ? 'paused' : 'error')
      setErrorMessage(message)
      if (!pending) appendRunRecord('error', message)
    } finally {
      if (pendingRun.current === request) {
        pendingRun.current = null
        setSpeechTasks(pendingSpeech(speechKey))
        setRecoveringSpeech('')
      }
    }
  }

  const handleSubmit = async () => {
    if (
      pendingRun.current ||
      !selectedKey ||
      insufficientReferences ||
      invalidCustomPixels ||
      imagePromptInvalid ||
      imageParamError ||
      jsonInvalid ||
      !activePayloadForSend ||
      !supportedSceneModel ||
      !hasModels ||
      !promptReady
    ) {
      return
    }

    if (props.mode === 'audio') {
      await runSpeech({ body: activePayloadForSend })
      return
    }

    const request = new AbortController()
    pendingRun.current = request
    setRunStatus('running')
    setPartialPreviewImage(null)
    setPartialPreviewCount(0)
    setImageAsyncStatus(null)
    if (mode === 'video') setVideoTaskInfo(null)
    setErrorMessage(null)
    const runStartedAt = Date.now()
    if (mode === 'image') {
      imageRunStartedAt.current = runStartedAt
      batchResults.current = []
      setGeneratedImages([])
      setGeneratedImageBatch(null)
      setSelectedImageIndex(0)
    }

    try {
      const apiKeyValue = await resolveApiKeyValue(selectedKey)
      const authHeader = `Bearer ${apiKeyValue}`
      if (request.signal.aborted) return
      const contractHeader = mediaContractHeaders(
        props.contractVersion,
        props.variant
      )
      if (props.mode === 'image') {
        const requestHeaders: Record<string, string> = useGeminiNative
          ? {
              'x-goog-api-key': apiKeyValue,
              'Content-Type': 'application/json',
            }
          : {
              Authorization: authHeader,
              'Content-Type': 'application/json',
            }
        const batchBilling: Promise<MediaBilling>[] = []
        let replacingPending = receipts.current.length > 0
        const sendImage = async (
          job: { endpoint: string; payload: Record<string, unknown> },
          index: number
        ) => {
          const publish = (
            items: GeneratedImageItem[],
            billing: Promise<MediaBilling>
          ) => {
            batchBilling[index] = billing
            setGeneratedImages(collectImages(items, index))
            setPartialPreviewImage(items[0])
          }
          const response = await fetch(job.endpoint, {
            signal: request.signal,
            redirect: 'error',
            credentials: 'omit',
            method: 'POST',
            headers: { ...requestHeaders, ...contractHeader },
            body: JSON.stringify(job.payload),
          })
          const contentType = response.headers.get('content-type') ?? ''
          // 原始 JSON 的 n 只属于这一笔；组图上限、图层数、四宫格均非承诺张数。
          const requestedImageCount =
            !independent &&
            !isFixedImageGrid(imageProfile) &&
            job.payload.layer_decomposition !== true &&
            job.payload.sequential_image_generation !== 'auto' &&
            typeof job.payload.n === 'number' &&
            Number.isSafeInteger(job.payload.n) &&
            job.payload.n > 1
              ? job.payload.n
              : 1
          let imageResponse: unknown
          let items: GeneratedImageItem[] = []
          let sseErrorMessage: string | null = null
          if (response.ok && contentType.includes('text/event-stream')) {
            if (response.body?.getReader) {
              const reader = response.body.getReader()
              const decoder = new TextDecoder()
              let fullText = ''
              let lineBuffer = ''
              while (true) {
                const chunk = await reader.read()
                if (request.signal.aborted) return
                if (chunk.done) break
                const decoded = decoder.decode(chunk.value, { stream: true })
                fullText += decoded
                lineBuffer += decoded
                const lines = lineBuffer.split(/\r?\n/)
                lineBuffer = lines.pop() ?? ''
                for (const line of lines) {
                  const trimmed = line.trim()
                  if (!trimmed.startsWith('data:')) continue
                  const dataStr = trimmed.slice(5).trim()
                  if (!dataStr || dataStr === '[DONE]') continue
                  try {
                    const parsed: unknown = JSON.parse(dataStr)
                    if (parsed && typeof parsed === 'object') {
                      const eventType = (parsed as Record<string, unknown>).type
                      if (
                        eventType === 'image_generation.partial_image' ||
                        eventType === 'image_edit.partial_image'
                      ) {
                        const partialItems = extractGeneratedImagesFromPayload(
                          { data: [parsed] },
                          imageParams.outputFormat
                        )
                        if (partialItems[0]) {
                          setPartialPreviewImage(partialItems[0])
                          setPartialPreviewCount((prev) => prev + 1)
                        }
                      }
                    }
                  } catch {
                    // ignore incomplete or keepalive SSE lines
                  }
                }
              }
              fullText += decoder.decode()
              if (request.signal.aborted) return
              items = parseSseGeneratedImages(
                fullText,
                imageParams.outputFormat
              )
              if (items.length === 0) {
                sseErrorMessage = extractSseErrorMessage(fullText)
              }
            } else {
              const rawText = await response.text()
              if (request.signal.aborted) return
              items = parseSseGeneratedImages(rawText, imageParams.outputFormat)
              if (items.length === 0) {
                sseErrorMessage = extractSseErrorMessage(rawText)
              }
            }
          } else {
            const json = await response.json().catch(() => null)
            if (request.signal.aborted) return
            if (!response.ok) {
              throw new Error(
                extractErrorMessage(
                  json,
                  `${t('Request failed')} (HTTP ${response.status})`
                )
              )
            }
            const record =
              json && typeof json === 'object'
                ? (json as Record<string, unknown>)
                : null
            let rawTaskId = ''
            if (typeof record?.task_id === 'string' && record.task_id.trim()) {
              rawTaskId = record.task_id.trim()
            } else if (typeof record?.id === 'string' && record.id.trim()) {
              rawTaskId = record.id.trim()
            }
            const rawStatus =
              typeof record?.status === 'string'
                ? record.status.trim().toLowerCase()
                : ''
            imageResponse = record
            items = extractGeneratedImagesFromPayload(
              json,
              imageParams.outputFormat
            )
            const isAsyncTaskAccepted =
              Boolean(rawTaskId) &&
              !items.length &&
              (job.payload.async === true ||
                rawStatus === 'queued' ||
                rawStatus === 'in_progress' ||
                rawStatus === 'submitted' ||
                rawStatus === 'running')
            if (isAsyncTaskAccepted) {
              const task: PendingImageTask = {
                batchIndex: independent ? index : undefined,
                taskId: rawTaskId,
                requestedImageCount,
                startedAt: runStartedAt,
                outputFormat:
                  typeof job.payload.output_format === 'string'
                    ? job.payload.output_format
                    : imageParams.outputFormat,
                ...resolveRequestedImageSize({
                  payload: job.payload,
                  profile: imageProfile,
                  params: imageParams,
                  autoLabel: t('Auto'),
                }),
              }
              saveReceipts(
                replacingPending ? [task] : [...receipts.current, task]
              )
              replacingPending = false
              if (!independent) {
                setImageAsyncStatus({
                  taskId: rawTaskId,
                  status: rawStatus || 'queued',
                  progress: imageProgress(record?.progress),
                })
              }
              await pollImageTask(
                task,
                authHeader,
                request,
                imagePollInterval(record?.poll_interval_ms),
                record?.poll_url,
                independent ? publish : undefined
              ).catch((error: unknown) => {
                if (independent) throw error
                if (!request.signal.aborted) pauseImagePolling(error)
              })
              return
            }
          }
          if (!items.length) {
            throw new Error(sseErrorMessage || t('No image returned.'))
          }
          if (replacingPending) {
            saveReceipts([])
            replacingPending = false
          }
          const billing = imageBillingReceipt(
            '',
            response,
            authHeader,
            request.signal
          )
          if (request.signal.aborted) return
          if (independent) {
            publish(items, billing)
            return
          }
          finishImageRun(
            items,
            resolveRequestedImageSize({
              payload: job.payload,
              profile: imageProfile,
              params: imageParams,
              autoLabel: t('Auto'),
            }),
            typeof job.payload.output_format === 'string'
              ? job.payload.output_format
              : imageParams.outputFormat,
            Date.now() - runStartedAt,
            {
              billing: [billing],
              shortfall: imageDeliveryShortfall(
                imageResponse,
                items.length,
                requestedImageCount
              ),
            }
          )
        }
        if (!independent) {
          await sendImage(
            { endpoint: endpointPath, payload: activePayloadForSend },
            0
          )
          return
        }
        // A key group can override the account limit, including with zero.
        // Only older gateways need an account lookup; neither value grants access.
        let concurrency = props.concurrency
        if (concurrency === undefined) {
          const user = useAuthStore.getState().auth.user
          concurrency = generationConcurrency(user?.concurrency_limit)
          if (concurrency === undefined && user?.id === owner) {
            const account = await getSelf()
            if (account.success && account.data?.id === owner) {
              concurrency = generationConcurrency(
                account.data?.concurrency_limit
              )
            }
          }
        }
        if (
          request.signal.aborted ||
          useAuthStore.getState().auth.user?.id !== owner
        ) {
          return
        }
        const failures: string[] = []
        await runImageRequests(
          imagePlan.requests,
          request.signal,
          sendImage,
          (error, index) => {
            const message =
              error instanceof Error ? error.message : t('Request failed')
            failures[index] = `#${index + 1} · ${message}`
          },
          concurrency
        )
        if (request.signal.aborted) return
        const items = batchResults.current.flat()
        if (items.length) {
          finishImageRun(
            items,
            resolveRequestedImageSize({
              payload: activePayloadForSend,
              profile: imageProfile,
              params: imageParams,
              autoLabel: t('Auto'),
            }),
            imageParams.outputFormat,
            Date.now() - runStartedAt,
            { billing: batchBilling.filter(Boolean) }
          )
        }
        if (failures.length) {
          const message = `${t('Failed requests')}: ${failures.filter(Boolean).join(' · ')}`
          setErrorMessage(message)
          if (receipts.current.length) setRunStatus('paused')
          else if (!items.length) {
            setRunStatus('error')
            appendRunRecord('error', message)
          }
        }
        return
      }

      const response = await fetch(endpointPath, {
        signal: request.signal,
        redirect: 'error',
        credentials: 'omit',
        method: 'POST',
        headers: {
          Authorization: authHeader,
          'Content-Type': 'application/json',
          ...contractHeader,
        },
        body: JSON.stringify(activePayloadForSend),
      })
      const json = await response.json().catch(() => null)
      if (request.signal.aborted) return
      if (!response.ok) {
        throw new Error(
          extractErrorMessage(json, `请求失败（HTTP ${response.status}）`)
        )
      }
      const created = parseVideoTaskStatusResponse(json)
      if (created.state === 'failed') {
        throw new Error(created.errorMessage || '视频生成任务失败')
      }
      if (
        created.state === 'completed' ||
        (created.resultUrl &&
          created.state !== 'queued' &&
          created.state !== 'running')
      ) {
        const playableUrl = await downloadCompletedVideo({
          taskId: created.taskId || 'completed',
          resultUrl: created.resultUrl,
          targetEndpoint: endpointPath,
          bearerToken: authHeader,
          signal: request.signal,
        })
        if (request.signal.aborted) return
        setGeneratedVideoUrl(playableUrl)
        setVideoTaskInfo(
          created.taskId
            ? {
                taskId: created.taskId,
                rawStatus: created.rawStatus,
                state: 'completed',
                progress: 100,
                resultUrl: created.resultUrl,
                endpointPath,
                pollCount: 0,
                lastUpdatedAt: Date.now(),
              }
            : null
        )
        setRunStatus('done')
        recordCompletedVideo(runStartedAt)
      } else if (created.taskId) {
        setGeneratedVideoUrl(null)
        setVideoTaskInfo({
          taskId: created.taskId,
          rawStatus: created.rawStatus,
          state: created.state,
          progress: created.progress,
          resultUrl: created.resultUrl,
          endpointPath,
          pollCount: 0,
          lastUpdatedAt: Date.now(),
        })
        appendRunRecord('queued', `异步任务已提交 · ${created.taskId}`)
        await pollVideoTaskUntilDone({
          taskId: created.taskId,
          targetEndpoint: endpointPath,
          bearerToken: authHeader,
          request,
          runStartedAt,
          immediateFirstPoll: false,
        })
      } else {
        setGeneratedVideoUrl(null)
        setVideoTaskInfo({
          taskId: 'submitted',
          rawStatus: created.rawStatus,
          state: 'queued',
          endpointPath,
          pollCount: 0,
          lastUpdatedAt: Date.now(),
        })
        setRunStatus('paused')
        appendRunRecord('queued', '异步任务已提交')
      }
    } catch (caughtError) {
      if (request.signal.aborted) return
      const message =
        caughtError instanceof Error
          ? caughtError.message
          : '调用失败，请检查密钥权限、余额或模型分组配置。'
      setRunStatus('error')
      setErrorMessage(message)
      appendRunRecord('error', message)
    } finally {
      if (pendingRun.current === request) pendingRun.current = null
    }
  }

  const handleCancelRun = () => {
    if (!pendingRun.current) return
    pendingRun.current.abort()
    pendingRun.current = null
    setPartialPreviewImage(null)
    setPartialPreviewCount(0)
    setImageAsyncStatus(null)
    if (speechKey) {
      const items = pendingSpeech(speechKey)
      setSpeechTasks(items)
      setRecoveringSpeech('')
      setRunStatus(items.length ? 'paused' : 'stopped')
      return
    }
    setRunStatus(pendingImageTask || videoTaskInfo ? 'paused' : 'stopped')
  }

  const handleToggleAudioPlay = () => {
    const audioEl = audioElementRef.current
    if (!audioEl || !audioUrl) return
    if (isAudioPlaying) {
      audioEl.pause()
      setIsAudioPlaying(false)
    } else {
      void audioEl.play()
      setIsAudioPlaying(true)
    }
  }

  const stageStatusLabel = getStageStatusLabel(runStatus, t)
  const elapsedDisplay = formatElapsedDuration(runElapsedMs, mode)
  const expectedPartialImages =
    mode === 'image' &&
    imageProfile.supportsStream &&
    imageParams.stream &&
    !imageParams.asyncTask
      ? imageParams.partialImages
      : 0
  let stageRunningDescription = t('Generating image…')
  if (mode === 'video') {
    stageRunningDescription = t('Generating video…')
  } else if (imageAsyncStatus?.retrying) {
    stageRunningDescription = t('Image task query interrupted. Retrying…')
  } else if (layerDecompositionEnabled) {
    stageRunningDescription = t('Decomposing layers…')
  } else if (mode === 'image' && imageAsyncStatus) {
    if (imageAsyncStatus.status === 'queued') {
      stageRunningDescription = t('Image task queued, waiting for generation…')
    } else if (
      typeof imageAsyncStatus.progress === 'number' &&
      imageAsyncStatus.progress > 0
    ) {
      stageRunningDescription = t(
        'Generating image asynchronously ({{progress}}%)…',
        { progress: imageAsyncStatus.progress }
      )
    } else {
      stageRunningDescription = t('Generating image asynchronously…')
    }
  }
  if (partialPreviewCount > 0) {
    stageRunningDescription =
      expectedPartialImages > 0
        ? t('Rendering preview frame {{current}} / {{total}}…', {
            current: partialPreviewCount,
            total: Math.max(partialPreviewCount, expectedPartialImages),
          })
        : t('Received {{count}} streaming preview frame(s)…', {
            count: partialPreviewCount,
          })
  }

  const activeImageSize = getActiveImageSize(imageProfile, imageParams)
  const imageIntentLabel = t(getImageIntentLabelKey(effectiveImageRoute.intent))
  let videoTierBadge = ''
  if (videoProfile.qualityModes?.length) {
    videoTierBadge = videoParams.qualityMode
  } else if (videoProfile.resolutions.length > 0 && !videoProfile.h3Templates) {
    videoTierBadge = videoParams.resolution
  }
  const taskLabel =
    videoParams.videoTask === 'i2v' &&
    (videoProfile.protocol === 'relay-video' || videoModes.length > 0) &&
    !videoProfile.mediaCaps.lastFrame
      ? t('First frame')
      : getVideoTaskLabel(videoParams.videoTask)
  const videoStageBadge = videoTierBadge
    ? `VIDEO · ${taskLabel} · ${videoTierBadge}`
    : `VIDEO · ${taskLabel}`
  const imageStageBadge =
    imageProfile.isSeedream ||
    imageProfile.isGeminiImage ||
    imageProfile.protocol === 'midjourney' ||
    imageProfile.protocol === 'flux' ||
    imageProfile.protocol === 'moss-image' ||
    imageProfile.qualityOptions.length === 0
      ? `IMAGE · ${imageIntentLabel} · ${imageProfile.family}`
      : `IMAGE · ${imageIntentLabel} · ${imageParams.quality}`
  const stageModeBadge = mode === 'video' ? videoStageBadge : imageStageBadge
  let imageStageSpec: string
  if (imageProfile.isGeminiImage) {
    const geminiTask: GeminiImageTask =
      useGeminiNative &&
      imageProfile.geminiImageTaskOptions.includes(imageParams.geminiImageTask)
        ? imageParams.geminiImageTask
        : imageProfile.defaultGeminiImageTask
    let ratioDisplay: string = imageParams.aspectRatio
    if (imageParams.aspectRatio === 'auto') {
      ratioDisplay = t('Auto')
    } else if (
      activeImageSize &&
      imageProfile.sizeSpec.strategy !== 'tier_and_ratio'
    ) {
      ratioDisplay = `${imageParams.aspectRatio} · ${formatPixelDisplay(activeImageSize)}`
    }
    let effectiveFormat = imageParams.outputFormat
    if (geminiTask === 'generate' && imageParams.background === 'transparent') {
      effectiveFormat = 'png'
    } else if (
      imageProfile.outputFormats.length > 0 &&
      !imageProfile.outputFormats.includes(effectiveFormat)
    ) {
      effectiveFormat = imageProfile.defaultOutputFormat
    }
    const formatDisplay =
      useGeminiNative &&
      imageProfile.outputFormats.length > 0 &&
      geminiTask !== 'svg_layering'
        ? effectiveFormat.toUpperCase()
        : null
    imageStageSpec = [
      imageParams.sizeTier,
      geminiTask === 'upscale' ? null : ratioDisplay,
      formatDisplay,
    ]
      .filter(Boolean)
      .join(' · ')
  } else if (imageProfile.isXaiImage) {
    let ratioDisplay: string | null = null
    if (imageProfile.sizeSpec.aspectRatios.length > 0) {
      ratioDisplay =
        imageParams.aspectRatio === 'auto' ? t('Auto') : imageParams.aspectRatio
    }
    imageStageSpec = [
      imageParams.sizeTier || null,
      ratioDisplay,
      imageProfile.maxImageCount > 1 || imagePlan.count > 1
        ? t('{{count}} image(s)', { count: imagePlan.count })
        : null,
      imageParams.responseFormat,
    ]
      .filter(Boolean)
      .join(' · ')
  } else if (
    imageProfile.protocol === 'midjourney' ||
    imageProfile.protocol === 'flux'
  ) {
    const ratioDisplay =
      imageParams.aspectRatio === 'auto' ? t('Auto') : imageParams.aspectRatio
    imageStageSpec = [
      imageProfile.resolutionTiers.length > 0 ? imageParams.sizeTier : null,
      imageProfile.sizeSpec.aspectRatios.length > 0 ? ratioDisplay : null,
      imageProfile.supportsResponseFormat ? imageParams.responseFormat : null,
    ]
      .filter(Boolean)
      .join(' · ')
  } else if (imageProfile.protocol === 'moss-image') {
    imageStageSpec = [
      activeImageSize,
      imageParams.promptEnhance ? t('Prompt enhancement') : null,
    ]
      .filter(Boolean)
      .join(' · ')
  } else if (imageProfile.isSeedream) {
    imageStageSpec = [
      activeImageSize,
      imageProfile.outputFormats.length > 0
        ? imageParams.outputFormat.toUpperCase()
        : null,
      imageParams.responseFormat,
    ]
      .filter(Boolean)
      .join(' · ')
  } else {
    imageStageSpec = [
      activeImageSize,
      imageProfile.maxImageCount > 1 || imagePlan.count > 1
        ? t('{{count}} image(s)', { count: imagePlan.count })
        : null,
      imageProfile.outputFormats.length > 0
        ? imageParams.outputFormat.toUpperCase()
        : null,
    ]
      .filter(Boolean)
      .join(' · ')
  }

  const estSpeechSeconds = Math.max(
    3,
    Math.round([...effectivePrompt].length / 4.2 / speed)
  )
  const displayDurationSec = audioUrl ? audioDurationSec : estSpeechSeconds
  const activeWaveBars = Math.round(audioProgress * AUDIO_WAVE_HEIGHTS.length)
  const activePreviewImage =
    generatedImages[selectedImageIndex] ?? generatedImages[0]
  const activePreviewReturnedSize =
    getReturnedImagePixelSize(activePreviewImage) ?? activePreviewImage?.size
  const isLayerOutput =
    mode === 'image' &&
    generatedImages.length > 0 &&
    isLayerDecompositionOutput(generatedImages)
  const activeImagePixelEval = useMemo(
    () =>
      evaluateImageBatchPixelMismatch({
        items: generatedImages,
        selectedIndex: selectedImageIndex,
        requestedPixelSize: generatedImageBatch?.requestedPixelSize,
        isLayerOutput,
      }),
    [
      generatedImageBatch?.requestedPixelSize,
      generatedImages,
      isLayerOutput,
      selectedImageIndex,
    ]
  )
  const imageShortfall =
    mode === 'image' && runStatus === 'done'
      ? sessionRuns.find((run) => run.id === generatedImageBatch?.runId)
          ?.shortfall
      : undefined
  const imageCountLabel = (shortfall: ImageDeliveryShortfall) => {
    const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
    return `${t('Image count')} ${formatNumber(shortfall.delivered, locale)} / ${formatNumber(shortfall.requested, locale)}`
  }
  const showImagePixelMismatch =
    mode === 'image' &&
    runStatus !== 'running' &&
    generatedImages.length > 0 &&
    activeImagePixelEval.hasMismatch &&
    Boolean(activeImagePixelEval.requestedPixelSize)
  const mismatchReturnedDisplay =
    activeImagePixelEval.activeMismatched && !isLayerOutput
      ? activeImagePixelEval.activeReturnedPixelSize
      : activeImagePixelEval.mismatchedReturnedPixelSizes.join(' / ')
  let stageIdleDescription =
    '调整左侧参数会同步更新规格、预估费用与请求体；提交后将使用所选密钥真实调用网关并写入日志。'
  if (videoTaskInfo) {
    const progressText =
      videoTaskInfo.progress !== undefined
        ? `（进度 ${videoTaskInfo.progress}%）`
        : ''
    stageIdleDescription = `当前状态：${videoTaskInfo.rawStatus}${progressText}。无需重新提交，点击下方按钮可继续查询进度并在完成后自动下载播放。`
  } else if (pendingImageTask && runStatus === 'paused') {
    stageIdleDescription = t(
      'Image task accepted. Resume polling to check the result without submitting again.'
    )
  } else if (mode === 'image' && layerDecompositionEnabled) {
    stageIdleDescription = imageProfile.seedreamTransfer
      ? t(
          'Layers are estimated at the selected limit and billed by the number delivered.'
        )
      : t(
          'Layer decomposition splits 1 reference image into a base canvas plus transparent RGBA layers with coordinates and optional OCR text.'
        )
  }

  const jsonEditorView = (
    <div className='pg-json-panel'>
      <div className='pg-json-toolbar'>
        <code className='pg-json-endpoint'>
          POST {baseUrl}
          {endpointPath}
        </code>
        <div className='pg-json-toolbar-actions'>
          {jsonDirty && (
            <button
              type='button'
              className='el-btn el-btn-xs el-btn-ghost'
              onClick={() => {
                setJsonDirty(false)
                setJsonDraft('')
              }}
            >
              <RotateCcw size={12} aria-hidden='true' />
              <span>{t('Sync from form')}</span>
            </button>
          )}
          <button
            type='button'
            className='el-btn el-btn-xs el-btn-white'
            onClick={() => void copyWithFeedback('json', activeJsonText)}
          >
            {copiedKey === 'json' ? t('Copied') : t('Copy JSON')}
          </button>
          <button
            type='button'
            className='el-btn el-btn-xs el-btn-white'
            onClick={() => void copyWithFeedback('curl', curlCommand)}
          >
            {copiedKey === 'curl' ? t('Copied') : t('Copy cURL')}
          </button>
        </div>
      </div>

      <JsonCodeEditor
        value={activeJsonText}
        onChange={(nextValue) => {
          setJsonDraft(nextValue)
          setJsonDirty(true)
        }}
        ariaLabel={t('Request body JSON')}
        heightClassName='pg-json-code-editor-area'
        className='pg-json-code-editor'
        wrapLines
      />

      {!parsedJson.ok && (
        <p className='pg-field-error' role='alert'>
          {blockingReason}
        </p>
      )}
    </div>
  )

  const canSubmitRequest =
    runStatus !== 'running' &&
    hasModels &&
    promptReady &&
    keyAllowed &&
    !insufficientReferences &&
    !invalidCustomPixels &&
    !imagePromptInvalid &&
    !imageParamError &&
    !jsonInvalid &&
    supportedSceneModel

  const showSelectKeyAction = Boolean(props.needsKeySelection && !keyAllowed)

  const renderPrimaryActionButton = (compactEmpty?: boolean) => {
    if (showSelectKeyAction) {
      return (
        <button
          type='button'
          className={cn(
            'el-btn el-btn-primary pg-generate-btn',
            compactEmpty && 'w-full justify-center'
          )}
          onClick={() => props.onOpenKeyPicker?.()}
        >
          <KeyRound size={14} aria-hidden='true' />
          <span>{t('Select API key')}</span>
        </button>
      )
    }
    if (!hasModels) {
      return (
        <Button type='button' disabled>
          {t('Generate')}
        </Button>
      )
    }
    return (
      <button
        type='button'
        disabled={!canSubmitRequest}
        className='el-btn el-btn-primary pg-generate-btn'
        onClick={() => {
          if (
            pendingImageTask ||
            (videoTaskInfo &&
              !generatedVideoUrl &&
              videoTaskInfo.state !== 'failed')
          ) {
            setConfirmNewTask(true)
            return
          }
          void handleSubmit()
        }}
      >
        {runStatus === 'running' ? (
          <>
            <Loader2 size={14} className='animate-spin' />
            <span>{t('Generating...')}</span>
          </>
        ) : (
          <span>{t('Generate')} →</span>
        )}
      </button>
    )
  }

  if (!hasModels) {
    return (
      <>
        {props.inputView === 'json' ? (
          jsonEditorView
        ) : (
          <div className='pg-empty-multimodal'>
            {props.statusNotice}
            {props.keyGuide}
            {renderPrimaryActionButton(true)}
          </div>
        )}
        {props.inputView === 'json' &&
          props.footerSlot &&
          createPortal(
            <div className='pg-cost-footer'>
              {props.keyGuide}
              {renderPrimaryActionButton(true)}
            </div>,
            props.footerSlot
          )}
        {createPortal(
          <div className='pg-empty-preview'>
            <span>{t('Output Preview')}</span>
          </div>,
          props.stage
        )}
      </>
    )
  }

  const capturePreset = () => {
    const edited =
      props.inputView === 'json' && jsonDirty && parsedJson.ok
        ? parsedJson.value
        : null
    const model =
      typeof edited?.model === 'string' ? edited.model : activeModel.id
    if (mode === 'image') {
      const image = edited
        ? syncImageParamsFromJson(edited, imageProfile, imageParams)
        : imageParams
      const tierAndRatio =
        image.sizeMode === 'tier' &&
        imageProfile.sizeSpec.strategy === 'tier_and_ratio'
      let imageSize = getActiveImageSize(imageProfile, image)
      if (tierAndRatio) {
        imageSize = image.sizeTier
      } else if (typeof edited?.size === 'string') {
        imageSize = normalizePixelSize(edited.size) ?? edited.size.trim()
      }
      const count = activePayloadForSend?.n ?? (edited ? 1 : image.imageCount)
      return {
        mode,
        model,
        prompt: edited ? (extractPromptFromImagePayload(edited) ?? '') : prompt,
        parameters: {
          imageTask: effectiveImageTask,
          ...(imageSize ? { imageSize } : {}),
          ...(tierAndRatio && imageProfile.sizeSpec.aspectRatios.length
            ? { aspectRatio: image.aspectRatio }
            : {}),
          ...(imageProfile.qualityOptions.length > 0 && {
            quality: image.quality,
          }),
          imageCount: typeof count === 'number' ? count : image.imageCount,
          ...(imageProfile.outputFormats.length > 0 && {
            imageFormat: image.outputFormat,
          }),
        },
      }
    }
    if (mode === 'audio') {
      const audio = activePayloadForSend ?? {}
      return {
        mode,
        model,
        prompt: typeof audio.input === 'string' ? audio.input : prompt,
        parameters: {
          voice:
            typeof audio.voice === 'string' ? audio.voice : speech.defaultVoice,
          audioFormat:
            typeof audio.response_format === 'string'
              ? audio.response_format
              : speech.defaultFormat,
          speed:
            typeof audio.speed === 'number' ? audio.speed : speech.defaultSpeed,
          ...(typeof audio.instructions === 'string'
            ? { instructions: audio.instructions }
            : {}),
        },
      }
    }
    const video = edited
      ? syncVideoParamsFromJson(edited, videoProfile, videoParams)
      : videoParams
    return {
      mode,
      model,
      prompt:
        edited && typeof edited.prompt === 'string' ? edited.prompt : prompt,
      parameters: {
        videoTask: video.videoTask,
        ...(videoProfile.resolutions.length > 0
          ? { resolution: video.resolution }
          : {}),
        ...(videoProfile.ratios.length > 0
          ? { aspectRatio: video.aspectRatio }
          : {}),
        ...(videoProfile.qualityModes?.length
          ? { qualityMode: video.qualityMode }
          : {}),
        ...(!videoProfile.requiresAudioWithImage &&
          !videoProfile.hideDurationControl && {
            duration:
              videoProfile.supportsSmartDuration && video.smartDuration
                ? -1
                : video.duration,
          }),
        nativeAudio: video.nativeAudio,
        cameraFixed: video.cameraFixed,
      },
    }
  }

  return (
    <>
      {props.inputView === 'form' ? (
        <div className='pg-form-body'>
          {formImage && imagePlan.canSplit && (
            <span className='pg-field-hint'>
              {t(
                'Select multiple images first. Write shared details, then a separate --- line before each image prompt. All images share the references.'
              )}
            </span>
          )}
          {props.mode === 'image' &&
            (maxImageReferences > 0 || references.length > 0) && (
              <ImageReferenceSlots
                references={references}
                maxReferences={maxImageReferences}
                referenceInput={imageProfile.referenceInput}
                maxReferenceBytes={imageProfile.maxReferenceBytes}
                publicHttpsOnly={imageProfile.publicHttpsReferencesOnly}
                rejectOverflow={
                  props.variant?.capabilities.reference_image_price !==
                  undefined
                }
                layerDecomposition={layerDecompositionEnabled}
                disabled={runStatus === 'running'}
                onAddUrl={appendReferenceItem}
                onMeasure={v2Image ? measureReference : undefined}
                onReorder={reorderReference}
                onRemove={removeReference}
              />
            )}

          <div className='pg-params-stack'>
            {props.mode === 'video' && (
              <VideoParameterControls
                profile={videoProfile}
                params={videoParams}
                media={videoMedia}
                disabled={runStatus === 'running'}
                modeSlot={props.videoModeSlot}
                selectableModes={videoModes.length ? videoModes : undefined}
                selectableQualityModes={
                  qualityModes.length ? qualityModes : undefined
                }
                canSelectLastFrame={props.videoVariants.some(
                  ({ profile }) =>
                    profile.modes.includes('i2v') &&
                    profile.mediaCaps.lastFrame > 0
                )}
                onChangeParams={handlePatchVideoParams}
                onAddMedia={handleAddVideoMedia}
                onRemoveMedia={handleRemoveVideoMedia}
                onMoveMedia={handleMoveVideoMedia}
              />
            )}

            {props.mode === 'image' && (
              <ImageParameterControls
                profile={imageProfile}
                params={imageParams}
                creationCount={imagePlan.canSplit ? imagePlan.count : undefined}
                referenceCount={references.length}
                useGeminiNative={useGeminiNative}
                preferredDeliveryMode={current?.image_delivery_mode}
                disabled={runStatus === 'running'}
                onChange={handlePatchImageParams}
              />
            )}

            {props.mode === 'audio' && (
              <>
                <div className='pg-field'>
                  <span className='pg-field-label'>{t('Voice')}</span>
                  <Select
                    value={voice}
                    onValueChange={(value) => setVoice(value ?? undefined)}
                  >
                    <SelectTrigger
                      aria-label={t('Voice')}
                      className='w-full'
                      title={voice}
                    >
                      <SelectValue>{voice}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {speech.voices.map((name) => (
                        <SelectItem
                          key={name}
                          value={name}
                          className='[overflow-wrap:anywhere]'
                        >
                          {name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className='pg-field'>
                  <span className='pg-field-label'>{t('Output format')}</span>
                  <div className='pg-seg-row'>
                    {speech.formats.map((fmt) => (
                      <Button
                        key={fmt}
                        type='button'
                        variant='ghost'
                        aria-pressed={audioFormat === fmt}
                        onClick={() => setAudioFormat(fmt)}
                        className={cn(
                          'pg-seg-btn',
                          audioFormat === fmt && 'is-active'
                        )}
                      >
                        {fmt.toUpperCase()}
                      </Button>
                    ))}
                  </div>
                </div>

                <div className='pg-field'>
                  <div className='pg-field-head'>
                    <span className='pg-field-label'>{t('Speed')}</span>
                    <span className='pg-slider-val'>{speed.toFixed(2)}x</span>
                  </div>
                  {speech.minSpeed < speech.maxSpeed && (
                    <Slider
                      aria-label={t('Speed')}
                      min={speech.minSpeed}
                      max={speech.maxSpeed}
                      step={0.05}
                      value={[speed]}
                      onValueChange={(value) =>
                        setSpeed(Array.isArray(value) ? value[0] : value)
                      }
                    />
                  )}
                </div>

                {allowVoiceInstructions && (
                  <div className='pg-field'>
                    <span className='pg-field-label'>语气指令（可选）</span>
                    <input
                      type='text'
                      className='pg-input'
                      value={instructions}
                      onChange={(event) => setInstructions(event.target.value)}
                      placeholder='例如：平稳专业、略带温暖播报语气'
                    />
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      ) : (
        jsonEditorView
      )}

      {props.footerSlot &&
        createPortal(
          <div className='pg-cost-footer'>
            <div className='pg-cost-footer-row'>
              <button
                type='button'
                className='el-btn el-btn-xs el-btn-ghost'
                onClick={handleReset}
              >
                {t('Reset')}
              </button>
              <div className='pg-cost-footer-right'>
                {!imagePromptInvalid &&
                  props.priceQuote?.(
                    activePayloadForSend ?? undefined,
                    current,
                    independent
                      ? imagePlan.requests.map((job) => job.payload)
                      : undefined
                  )}
                {renderPrimaryActionButton()}
              </div>
            </div>
            {independent && (
              <p className='pg-field-hint'>
                {t(
                  '{{count}} requests, billed separately. JSON and cURL show the first request only.',
                  { count: imagePlan.requests.length }
                )}
              </p>
            )}
            {props.keyGuide}
            {keyAllowed && blockingReason && (
              <p className='el-body-sm' role='status'>
                {blockingReason}
              </p>
            )}
          </div>,
          props.footerSlot
        )}
      {createPortal(
        <>
          <div className='pg-panel-head'>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                flexWrap: 'wrap',
              }}
            >
              <span
                style={{
                  fontSize: '14px',
                  fontWeight: 500,
                  color: 'var(--ink-strong)',
                }}
              >
                预览输出
              </span>
              <span
                className={cn(
                  'channel-status-pill',
                  (imageShortfall || showImagePixelMismatch) &&
                    runStatus === 'done' &&
                    'is-warn'
                )}
              >
                <span
                  className={cn(
                    'dash-gs-dot',
                    runStatus === 'running' && 'is-running'
                  )}
                />
                <span className='tabular-nums'>
                  {(() => {
                    if (runStatus === 'running') {
                      return `${stageStatusLabel} · ${elapsedDisplay}`
                    }
                    if (imageShortfall) return imageCountLabel(imageShortfall)
                    if (showImagePixelMismatch && runStatus === 'done') {
                      return t('Completed · Size mismatch')
                    }
                    return stageStatusLabel
                  })()}
                </span>
              </span>
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                flexWrap: 'wrap',
              }}
            >
              <span
                className='console-head-meta tabular-nums'
                style={{ fontFamily: 'var(--font-mono)' }}
              >
                POST {endpointPath}
              </span>
              <button
                type='button'
                className='el-btn el-btn-xs el-btn-white'
                onClick={() => void copyWithFeedback('stage-curl', curlCommand)}
              >
                {copiedKey === 'stage-curl' ? '已复制' : '复制 cURL'}
              </button>
              {props.canSavePresets && (
                <SavePresetAction
                  available={
                    supportedSceneModel && !jsonInvalid && !invalidCustomPixels
                  }
                  capture={capturePreset}
                  className='pg-stage-preset-btn'
                />
              )}
            </div>
          </div>

          <ConfirmDialog
            open={confirmNewTask}
            onOpenChange={setConfirmNewTask}
            title={t('Start another generation?')}
            desc={t(
              'The previous task may still be running. A new generation may incur another charge.'
            )}
            confirmText={t('Regenerate')}
            handleConfirm={() => {
              setConfirmNewTask(false)
              void handleSubmit()
            }}
          />
          {mode === 'image' &&
            runStatus !== 'running' &&
            pendingImageTasks.map((task) => (
              <ImageTaskReceipt
                key={task.taskId}
                taskId={task.taskId}
                onRemove={() => {
                  clearImageTask(task.taskId)
                  if (!receipts.current.length) {
                    setErrorMessage(null)
                    setRunStatus(generatedImages.length ? 'done' : 'idle')
                  }
                }}
              >
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  disabled={!selectedKey}
                  onClick={() => void resumeImageTask(task)}
                >
                  <RefreshCw aria-hidden='true' />
                  {t('Resume polling')}
                </Button>
              </ImageTaskReceipt>
            ))}
          {speechKey &&
            runStatus !== 'running' &&
            speechTasks.map((task) => (
              <ImageTaskReceipt
                key={task.taskId}
                taskId={task.taskId}
                onRemove={() => {
                  clearSpeechReceipt(speechKey, task)
                  const items = pendingSpeech(speechKey)
                  setSpeechTasks(items)
                  if (!items.length && runStatus === 'paused') {
                    setErrorMessage(null)
                    setRunStatus(audioUrl ? 'done' : 'idle')
                  }
                }}
              >
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  disabled={!selectedKey}
                  onClick={() => void runSpeech({ resume: task })}
                >
                  <RefreshCw aria-hidden='true' />
                  {t('Resume polling')}
                </Button>
              </ImageTaskReceipt>
            ))}
          {speechKey && runStatus === 'running' && recoveringSpeech && (
            <p
              role='status'
              className='text-muted-foreground text-sm break-all'
            >
              {t('Task {{taskId}} · {{status}}', {
                taskId: recoveringSpeech,
                status: t('Querying...'),
              })}
            </p>
          )}
          {runStatus === 'stopped' && (
            <p role='status' className='text-muted-foreground text-sm'>
              {t(
                'Only local waiting stopped. Check the logs for the server result.'
              )}
            </p>
          )}
          {errorMessage && runStatus === 'paused' && (
            <p
              role='status'
              className='text-muted-foreground text-sm break-words'
            >
              {errorMessage}
            </p>
          )}
          {errorMessage && runStatus !== 'paused' && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
                padding: '10px 14px',
                borderRadius: '12px',
                background: 'rgba(250, 64, 40, 0.08)',
                color: 'var(--ink-strong)',
                fontSize: '12.5px',
              }}
            >
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <AlertCircle
                  size={15}
                  style={{ color: '#FA4028', flexShrink: 0 }}
                />
                <span className='pg-stage-message'>{errorMessage}</span>
              </span>
              {!selectedKey && (
                <Link to='/keys' className='el-btn el-btn-xs el-btn-white'>
                  管理密钥
                </Link>
              )}
            </div>
          )}

          {(() => {
            if (mode === 'audio') {
              return (
                <div className='pg-audio-stage' id='pg-audio-stage'>
                  <div className='pg-audio-head'>
                    <div className='pg-audio-identity'>
                      <span
                        className={cn(
                          'pg-audio-orb',
                          isAudioPlaying && 'is-playing'
                        )}
                      >
                        <AudioLines size={18} />
                      </span>
                      <div>
                        <div className='pg-audio-title [overflow-wrap:anywhere]'>
                          {t('Voice')} · {audioResult?.voice ?? voice}
                        </div>
                        <div className='pg-audio-sub'>
                          {activeModel.id} · 拟真语音合成工作台
                        </div>
                      </div>
                    </div>
                    <div className='pg-audio-pills'>
                      {runStatus === 'running' && (
                        <Button
                          type='button'
                          size='sm'
                          variant='outline'
                          onClick={handleCancelRun}
                        >
                          <X aria-hidden='true' />
                          {t('Cancel')}
                        </Button>
                      )}
                      <span className='el-pill tabular-nums'>
                        {(audioResult?.format ?? audioFormat).toUpperCase()}
                      </span>
                      <span className='el-pill tabular-nums'>
                        {(audioResult?.speed ?? speed).toFixed(2)}x
                      </span>
                      <span className='el-pill tabular-nums'>
                        ~{formatClock(displayDurationSec)}
                      </span>
                    </div>
                  </div>

                  <div className='pg-audio-player'>
                    <div className='pg-audio-wave-row'>
                      <button
                        type='button'
                        className='pg-audio-play-btn'
                        disabled={!audioUrl}
                        aria-label={isAudioPlaying ? '暂停音频' : '播放音频'}
                        title={
                          audioUrl ? '播放或暂停音频' : '请先点击提交生成语音'
                        }
                        onClick={handleToggleAudioPlay}
                      >
                        {isAudioPlaying ? (
                          <Pause size={16} />
                        ) : (
                          <Play size={16} />
                        )}
                      </button>
                      <div className='pg-audio-wave'>
                        {AUDIO_WAVE_HEIGHTS.map((heightPct, barIdx) => (
                          <span
                            key={`wave-bar-${barIdx + 1}-${heightPct}`}
                            className={cn(
                              'pg-audio-bar',
                              barIdx < activeWaveBars && 'is-played'
                            )}
                            style={{ height: `${heightPct}%` }}
                          />
                        ))}
                      </div>
                      <span className='pg-audio-time'>
                        {formatClock(audioProgress * displayDurationSec)} /{' '}
                        {formatClock(displayDurationSec)}
                      </span>
                    </div>

                    {audioUrl && (
                      <audio
                        ref={audioElementRef}
                        src={audioUrl}
                        onLoadedMetadata={(event) => {
                          const secs = event.currentTarget.duration
                          if (Number.isFinite(secs) && secs > 0) {
                            setAudioDurationSec(secs)
                          }
                        }}
                        onTimeUpdate={(event) => {
                          const current = event.currentTarget.currentTime
                          const total = event.currentTarget.duration
                          if (Number.isFinite(total) && total > 0) {
                            setAudioProgress(current / total)
                          }
                        }}
                        onEnded={() => {
                          setIsAudioPlaying(false)
                          setAudioProgress(1)
                        }}
                        className='w-full'
                        controls
                      />
                    )}

                    <div className='pg-audio-transport'>
                      <span className='pg-field-hint'>
                        {audioUrl
                          ? '语音已通过当前密钥实时合成，可直接试听或下载。'
                          : '点击左侧「提交生成 →」将实时调用 /v1/audio/speech 合成可播放音频。'}
                      </span>
                      {audioResult && (
                        <a
                          href={audioResult.url}
                          download={`magirouter-${audioResult.voice}.${audioResult.format}`}
                          className='el-btn el-btn-xs el-btn-white'
                        >
                          <Download size={12} />
                          <span>
                            {t('Download')} {audioResult.format.toUpperCase()}
                          </span>
                        </a>
                      )}
                    </div>
                  </div>

                  <div className='pg-audio-card'>
                    <div className='pg-audio-card-head'>
                      <span>
                        待合成朗读脚本 · {[...effectivePrompt].length} 字符
                      </span>
                      <button
                        type='button'
                        className='el-btn el-btn-xs el-btn-white'
                        onClick={() =>
                          void copyWithFeedback('audio-script', effectivePrompt)
                        }
                      >
                        {copiedKey === 'audio-script' ? '已复制' : '复制文案'}
                      </button>
                    </div>
                    <p className='pg-audio-script'>{effectivePrompt}</p>
                    {allowVoiceInstructions && instructions.trim() && (
                      <div className='pg-audio-cue'>
                        语气指令：{instructions.trim()}
                      </div>
                    )}
                  </div>
                </div>
              )
            }
            if (isLayerOutput && runStatus !== 'running') {
              return (
                <ImageLayerInspector
                  items={generatedImages}
                  selectedIndex={selectedImageIndex}
                  outputFormat={imageParams.outputFormat}
                  onSelectIndex={setSelectedImageIndex}
                />
              )
            }
            const isStageRunning = runStatus === 'running'
            const runningPartialImage =
              mode === 'image' ? partialPreviewImage : null
            return (
              <div
                className={cn(
                  'create-stage-box',
                  isStageRunning && 'is-running',
                  isStageRunning && runningPartialImage && 'has-partial-preview'
                )}
                id='create-stage-box'
              >
                {isStageRunning && (
                  <>
                    {runningPartialImage ? (
                      <>
                        <img
                          src={runningPartialImage.url}
                          alt={runningPartialImage.label || effectivePrompt}
                          className='create-stage-art pg-stage-art-partial bg-black/80 object-contain'
                        />
                        <div
                          className='create-stage-scrim pg-stage-partial-scrim'
                          aria-hidden='true'
                        />
                      </>
                    ) : (
                      <div
                        className='create-stage-scrim pg-stage-breath-veil'
                        aria-hidden='true'
                      />
                    )}

                    <div
                      className='pg-stage-running-hud'
                      data-testid='pg-stage-running-overlay'
                      role='status'
                      aria-live='polite'
                    >
                      <StageBreathingVisual
                        mode={mode}
                        layerDecomposition={layerDecompositionEnabled}
                      />
                      <div
                        className='pg-stage-running-clock tabular-nums'
                        data-testid='pg-stage-elapsed-clock'
                      >
                        {elapsedDisplay}
                      </div>
                      <p className='pg-stage-running-desc'>
                        {stageRunningDescription}
                      </p>
                      {mode === 'image' && imageAsyncStatus && (
                        <p
                          className='pg-stage-running-desc tabular-nums'
                          style={{ opacity: 0.78, fontSize: '12px' }}
                        >
                          {t('Task {{taskId}} · {{status}}', {
                            taskId: imageAsyncStatus.taskId,
                            status: imageAsyncStatus.status,
                          })}
                        </p>
                      )}
                      {mode === 'video' &&
                        videoTaskInfo &&
                        videoTaskInfo.taskId !== 'submitted' && (
                          <p
                            className='pg-stage-running-desc tabular-nums'
                            style={{ opacity: 0.78, fontSize: '12px' }}
                          >
                            任务 {videoTaskInfo.taskId} ·{' '}
                            {videoTaskInfo.rawStatus}
                            {videoTaskInfo.progress !== undefined
                              ? ` (${videoTaskInfo.progress}%)`
                              : ''}
                          </p>
                        )}
                    </div>

                    <button
                      type='button'
                      onClick={handleCancelRun}
                      className='pg-stage-cancel-btn'
                    >
                      <X size={12} aria-hidden='true' />
                      <span>{t('Cancel')}</span>
                    </button>
                  </>
                )}
                {!isStageRunning && mode === 'image' && activePreviewImage && (
                  <>
                    <img
                      src={activePreviewImage.url}
                      alt={
                        activePreviewImage.label ||
                        effectivePrompt ||
                        t('Generated image')
                      }
                      onLoad={(event) =>
                        handleGeneratedImageLoad(
                          activePreviewImage.id,
                          event.currentTarget
                        )
                      }
                      className='create-stage-art bg-black/80 object-contain'
                    />
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '10px',
                        flexWrap: 'wrap',
                      }}
                    >
                      <span className='sr-card-route-tag'>
                        IMAGE · {activeModel.id}
                        {activePreviewImage.label
                          ? ` · ${activePreviewImage.label}`
                          : ''}
                        {activePreviewReturnedSize
                          ? ` · ${activePreviewReturnedSize}`
                          : ''}
                      </span>
                      <a
                        href={activePreviewImage.url}
                        target='_blank'
                        rel='noreferrer'
                        download={`magirouter-image.${getImageDownloadExtension(
                          activePreviewImage.url,
                          imageParams.outputFormat
                        )}`}
                        className='sr-card-route-tag no-underline'
                      >
                        下载原图 ↗
                      </a>
                    </div>
                    {generatedImages.length > 1 ? (
                      <div className='pg-stage-thumb-strip'>
                        {generatedImages.map((item, idx) => (
                          <button
                            key={item.id}
                            type='button'
                            onClick={() => setSelectedImageIndex(idx)}
                            className={cn(
                              'pg-stage-thumb',
                              idx === selectedImageIndex && 'is-active'
                            )}
                          >
                            <img
                              src={item.url}
                              alt=''
                              aria-hidden='true'
                              onLoad={(event) =>
                                handleGeneratedImageLoad(
                                  item.id,
                                  event.currentTarget
                                )
                              }
                            />
                            <span>{item.label || `#${idx + 1}`}</span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div />
                    )}
                  </>
                )}
                {!isStageRunning && mode === 'video' && generatedVideoUrl && (
                  <>
                    <video
                      src={generatedVideoUrl}
                      controls
                      autoPlay
                      loop
                      className='create-stage-art bg-black object-contain'
                    />
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '10px',
                      }}
                    >
                      <span className='sr-card-route-tag'>
                        VIDEO · {activeModel.id}
                      </span>
                      <a
                        href={generatedVideoUrl}
                        target='_blank'
                        rel='noreferrer'
                        download={`${videoTaskInfo?.taskId || activeModel.id}.mp4`}
                        className='sr-card-route-tag no-underline'
                      >
                        下载视频 ↗
                      </a>
                    </div>
                    <div />
                  </>
                )}
                {!isStageRunning &&
                  !(mode === 'image' && generatedImages.length > 0) &&
                  !(mode === 'video' && generatedVideoUrl) && (
                    <>
                      <StageArtwork mode={mode} />
                      <div className='create-stage-scrim' />
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: '10px',
                          flexWrap: 'wrap',
                        }}
                      >
                        <span className='sr-card-route-tag'>
                          {stageModeBadge}
                        </span>
                        <span className='sr-card-route-tag tabular-nums'>
                          {mode === 'video'
                            ? formatVideoStageSpec(
                                videoProfile,
                                videoParams,
                                videoMedia
                              )
                            : imageStageSpec}
                        </span>
                      </div>

                      <div>
                        <h3
                          style={{
                            margin: 0,
                            fontSize: '19px',
                            fontWeight: 500,
                            letterSpacing: '-0.02em',
                          }}
                        >
                          {videoTaskInfo
                            ? `异步任务已提交 · ${videoTaskInfo.taskId}`
                            : `${activeModel.id} · ${props.mode === 'video' ? '视频生成预览' : '图像生成预览'}`}
                        </h3>
                        <p
                          style={{
                            margin: '8px 0 0',
                            fontSize: '13px',
                            color: 'rgba(255,255,255,0.82)',
                            lineHeight: 1.55,
                          }}
                        >
                          {stageIdleDescription}
                        </p>
                        {videoTaskInfo && (
                          <div
                            style={{
                              marginTop: '10px',
                              display: 'flex',
                              flexWrap: 'wrap',
                              gap: '8px',
                            }}
                          >
                            {videoTaskInfo.taskId !== 'submitted' && (
                              <button
                                type='button'
                                disabled={!selectedKey}
                                onClick={() =>
                                  void handleResumeVideoTask(
                                    videoTaskInfo.taskId
                                  )
                                }
                                className='sr-card-route-tag'
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '5px',
                                  cursor: selectedKey
                                    ? 'pointer'
                                    : 'not-allowed',
                                }}
                              >
                                <RefreshCw size={11} aria-hidden='true' />
                                <span>继续查询 / 刷新状态</span>
                              </button>
                            )}
                            <Link
                              to='/usage-logs/$section'
                              params={{ section: 'task' }}
                              search={{
                                filter:
                                  videoTaskInfo.taskId === 'submitted'
                                    ? undefined
                                    : videoTaskInfo.taskId,
                              }}
                              className='sr-card-route-tag no-underline'
                            >
                              前往任务日志查看进度 →
                            </Link>
                          </div>
                        )}
                      </div>
                    </>
                  )}
              </div>
            )
          })()}

          {imageShortfall && (
            <div
              className='pg-stage-size-mismatch'
              role='status'
              aria-label={t('Image count')}
            >
              <span className='pg-stage-size-mismatch-title'>
                <AlertTriangle
                  size={15}
                  className='pg-stage-size-mismatch-icon'
                  aria-hidden='true'
                />
                {t('Requested {{size}}', {
                  size: t('{{count}} image(s)', {
                    count: imageShortfall.requested,
                  }),
                })}
                {' · '}
                {t('Returned {{size}}', {
                  size: t('{{count}} image(s)', {
                    count: imageShortfall.delivered,
                  }),
                })}
              </span>
            </div>
          )}
          {showImagePixelMismatch &&
            activeImagePixelEval.requestedPixelSize &&
            mismatchReturnedDisplay && (
              <div
                className='pg-stage-size-mismatch'
                role='status'
                aria-live='polite'
                data-testid='pg-image-size-mismatch'
              >
                <span className='pg-stage-size-mismatch-title'>
                  <AlertTriangle
                    size={15}
                    className='pg-stage-size-mismatch-icon'
                    aria-hidden='true'
                  />
                  <span>
                    {activeImagePixelEval.activeMismatched
                      ? t('Returned pixel size does not match request')
                      : t(
                          'Some returned images do not match requested pixel size'
                        )}
                  </span>
                </span>
                <div className='pg-stage-size-mismatch-metrics tabular-nums'>
                  <span className='pg-stage-size-mismatch-metric'>
                    <span className='pg-stage-size-mismatch-label'>
                      {t('Requested pixels')}
                    </span>
                    <code className='pg-stage-size-mismatch-value'>
                      {activeImagePixelEval.requestedPixelSize}
                    </code>
                  </span>
                  <span
                    className='pg-stage-size-mismatch-sep'
                    aria-hidden='true'
                  >
                    →
                  </span>
                  <span className='pg-stage-size-mismatch-metric'>
                    <span className='pg-stage-size-mismatch-label'>
                      {t('Returned pixels')}
                    </span>
                    <code className='pg-stage-size-mismatch-value is-returned'>
                      {mismatchReturnedDisplay}
                    </code>
                  </span>
                </div>
              </div>
            )}

          {mode === 'video' && (
            <VideoPollingGuide
              activeTaskId={
                videoTaskInfo?.taskId && videoTaskInfo.taskId !== 'submitted'
                  ? videoTaskInfo.taskId
                  : undefined
              }
              canRecover={Boolean(selectedKey)}
              isRunning={runStatus === 'running'}
              onRecoverTask={(taskIdToRecover) =>
                void handleResumeVideoTask(taskIdToRecover)
              }
            />
          )}

          {sessionRuns.length > 0 && (
            <div
              style={{
                paddingTop: '12px',
                borderTop: 'var(--hairline) solid var(--divider-color)',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '8px',
                }}
              >
                <span className='pg-field-label'>本次会话调用记录</span>
                <Link to='/usage-logs' className='dash-panel-link'>
                  在调用日志查看全部 →
                </Link>
              </div>
              <div
                className='pg-session-run-list'
                data-testid='pg-session-runs'
              >
                {sessionRuns.map((run) => (
                  <div
                    key={run.id}
                    className={cn(
                      'pg-session-run-item',
                      (run.pixelMismatch || run.shortfall) && 'is-mismatch'
                    )}
                    data-testid='pg-session-run-item'
                  >
                    <div className='pg-session-run-row'>
                      <span className='pg-session-run-main'>
                        <span className='truncate'>
                          <strong style={{ fontFamily: 'var(--font-mono)' }}>
                            {run.model}
                          </strong>
                          {run.billing?.map(({ group, receipt }) => (
                            <span key={receipt?.id ?? `group:${group}`}>
                              {' · '}
                              {group}
                              {receipt &&
                                ` · ${t('Billed')} ${formatLogQuota(receipt.quota)}`}
                            </span>
                          ))}
                          {' · '}
                          {run.summary}
                        </span>
                        {run.shortfall && (
                          <span className='pg-session-run-mismatch-badge'>
                            {imageCountLabel(run.shortfall)}
                          </span>
                        )}
                        {run.pixelMismatch && (
                          <span className='pg-session-run-mismatch-badge'>
                            {t('Pixel mismatch')}
                          </span>
                        )}
                      </span>
                      {run.taskId && (
                        <Link
                          to='/usage-logs/$section'
                          params={{ section: 'task' }}
                          search={{ filter: run.taskId }}
                          className='dash-panel-link shrink-0'
                          title={run.taskId}
                        >
                          {t('Task logs')}
                        </Link>
                      )}
                      <span className='pg-char-count shrink-0'>
                        {run.timeLabel}
                      </span>
                    </div>
                    {run.pixelMismatch && (
                      <div
                        className='pg-session-run-mismatch-detail tabular-nums'
                        data-testid='pg-session-run-mismatch'
                      >
                        <span>
                          {t('Requested pixels')}{' '}
                          <code className='pg-session-run-px'>
                            {run.pixelMismatch.requested}
                          </code>
                        </span>
                        <span aria-hidden='true'>·</span>
                        <span>
                          {t('Returned pixels')}{' '}
                          <code className='pg-session-run-px is-returned'>
                            {run.pixelMismatch.returned}
                          </code>
                        </span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </>,
        props.stage
      )}
    </>
  )
}
