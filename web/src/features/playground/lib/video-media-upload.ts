import { t } from 'i18next'

import { api } from '@/lib/api'
import {
  confirmMediaUpload,
  getServerErrorStatus,
  type MediaHttpStatus,
} from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import type { VideoMediaRole } from './video-model-params'

interface MediaPresignResponse {
  success?: boolean
  message?: string
  code?: string
  max_file_size_bytes?: number
  data?: {
    reused?: boolean
    object_id?: number
    upload_url?: string
    upload_method?: string
    upload_headers?: Record<string, string>
    public_url?: string
  }
}

interface MediaCompleteResponse {
  success?: boolean
  message?: string
  data?: {
    public_url?: string
  }
}

function notifyMediaQuotaChanged() {
  if (typeof window === 'undefined' || !window.BroadcastChannel) return
  try {
    const channel = new window.BroadcastChannel('cnote-media-quota-v1')
    channel.postMessage('changed')
    channel.close()
  } catch {
    // Other pages also check usage when they regain focus.
  }
}

export interface VideoRoleSlotOption {
  role: VideoMediaRole
  count: number
  max: number
  blocked?: boolean
}

export interface UploadedVideoReferenceMedia {
  url: string
  fileName: string
  reused: boolean
}

export class VideoMediaUploadError extends Error {
  readonly code?: string

  constructor(
    message: string,
    code?: string,
    readonly limit?: MediaHttpStatus
  ) {
    super(message)
    this.name = 'VideoMediaUploadError'
    this.code = code
  }
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|avif)$/i
const VIDEO_EXT_RE = /\.(mp4|mov|webm|m4v|avi|mkv)$/i
const AUDIO_EXT_RE = /\.(mp3|wav|m4a|aac|ogg|flac|opus)$/i

export function acceptForVideoMediaRole(role: VideoMediaRole): string {
  if (role === 'reference_video') return 'video/*'
  if (role === 'reference_audio') return 'audio/*'
  return 'image/*'
}

export function acceptForAvailableVideoRoles(
  slots: readonly VideoRoleSlotOption[],
  imageAccept = 'image/*'
): string {
  const accepts = new Set<string>()
  for (const slot of slots) {
    if (slot.max <= 0 || slot.count >= slot.max || slot.blocked) continue
    if (slot.role === 'reference_video') {
      accepts.add('video/*')
    } else if (slot.role === 'reference_audio') {
      accepts.add('audio/*')
    } else {
      accepts.add(imageAccept)
    }
  }
  return [...accepts].join(',')
}

export function matchesVideoMediaRole(
  file: Pick<File, 'type' | 'name'>,
  role: VideoMediaRole
): boolean {
  const mime = (file.type || '').trim().toLowerCase()
  const name = (file.name || '').trim()
  if (role === 'reference_video') {
    return mime.startsWith('video/') || (!mime && VIDEO_EXT_RE.test(name))
  }
  if (role === 'reference_audio') {
    return mime.startsWith('audio/') || (!mime && AUDIO_EXT_RE.test(name))
  }
  return mime.startsWith('image/') || (!mime && IMAGE_EXT_RE.test(name))
}

export function resolveVideoMediaRoleForFile(
  file: Pick<File, 'type' | 'name'>,
  selectedRole: VideoMediaRole,
  slots: readonly VideoRoleSlotOption[]
): VideoMediaRole | null {
  const available = slots.filter(
    (slot) => slot.max > 0 && slot.count < slot.max && !slot.blocked
  )
  const preferred = available.find((slot) => slot.role === selectedRole)
  if (preferred && matchesVideoMediaRole(file, preferred.role)) {
    return preferred.role
  }
  const matched = available.find((slot) =>
    matchesVideoMediaRole(file, slot.role)
  )
  return matched ? matched.role : null
}

/** Read local metadata before taking an upload slot. Never download pasted URLs. */
export async function readReferenceDuration(
  file: File,
  role: VideoMediaRole
): Promise<number | undefined> {
  const element = document.createElement(
    role === 'reference_audio' ? 'audio' : 'video'
  )
  const url = URL.createObjectURL(file)
  try {
    return await new Promise<number | undefined>((resolve) => {
      element.addEventListener(
        'loadedmetadata',
        () => resolve(element.duration),
        { once: true }
      )
      element.addEventListener('error', () => resolve(undefined), {
        once: true,
      })
      element.preload = 'metadata'
      element.src = url
    })
  } finally {
    element.removeAttribute('src')
    URL.revokeObjectURL(url)
  }
}

async function computeFileSha256Hex(file: File): Promise<string> {
  if (
    typeof globalThis.crypto === 'undefined' ||
    !globalThis.crypto.subtle ||
    typeof file.arrayBuffer !== 'function'
  ) {
    return ''
  }
  try {
    const buffer = await file.arrayBuffer()
    const digest = await globalThis.crypto.subtle.digest('SHA-256', buffer)
    return [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
  } catch {
    return ''
  }
}

function toVideoMediaUploadError(
  error: unknown,
  fallback: string
): VideoMediaUploadError {
  if (error instanceof VideoMediaUploadError) {
    return error
  }
  const info = getServerErrorStatus(error, 'media')
  if (info.kind === 'storage') {
    return new VideoMediaUploadError(
      t('Media storage limit exceeded'),
      info.code,
      info
    )
  }
  if (info.kind === 'traffic') {
    return new VideoMediaUploadError(
      t('Daily media download limit exceeded'),
      info.code,
      info
    )
  }
  if (info.kind === 'rate') {
    return new VideoMediaUploadError(
      t('Too many attempts. Please wait a moment and try again.'),
      'MEDIA_RATE_LIMITED',
      info
    )
  }
  if (error && typeof error === 'object' && 'response' in error) {
    const resp = (error as { response?: { data?: MediaPresignResponse } })
      .response?.data
    if (resp?.code === 'MEDIA_RELAY_NOT_CONFIGURED') {
      return new VideoMediaUploadError(
        '主站尚未启用云端媒体中转，请联系管理员检查对象存储配置，或改用粘贴公网链接。',
        resp.code
      )
    }
    if (resp?.code === 'MEDIA_FILE_TOO_LARGE') {
      const maxMB = resp.max_file_size_bytes
        ? Math.round(resp.max_file_size_bytes / (1024 * 1024))
        : 0
      return new VideoMediaUploadError(
        maxMB > 0
          ? `单个文件超过主站允许的大小上限（${maxMB} MB）。`
          : '单个文件超过主站允许的大小上限。',
        resp.code
      )
    }
    if (typeof resp?.message === 'string' && resp.message.trim()) {
      return new VideoMediaUploadError(resp.message.trim(), resp.code)
    }
  }
  if (error instanceof Error && error.message.trim()) {
    return new VideoMediaUploadError(error.message.trim())
  }
  return new VideoMediaUploadError(fallback)
}

const inFlight = new Map<string, Promise<UploadedVideoReferenceMedia>>()

export async function uploadVideoReferenceMedia(
  file: File,
  signal?: AbortSignal
): Promise<UploadedVideoReferenceMedia> {
  const owner = useAuthStore.getState().auth.user?.id
  const sha256 = await computeFileSha256Hex(file)
  const contentType = file.type?.trim() || 'application/octet-stream'
  signal?.throwIfAborted()
  const checkOwner = () => {
    if (owner !== useAuthStore.getState().auth.user?.id) {
      throw new DOMException('Upload owner changed', 'AbortError')
    }
  }
  checkOwner()
  // The normal file picker has no signal. Cancellable callers keep their own lifetime.
  if (!owner || !sha256 || signal) {
    return uploadFile(file, sha256, contentType, checkOwner, signal)
  }
  const key = JSON.stringify([
    location.origin,
    owner,
    sha256,
    file.size,
    contentType,
  ])
  let task = inFlight.get(key)
  if (!task) {
    task = uploadFile(file, sha256, contentType, checkOwner).finally(() =>
      inFlight.delete(key)
    )
    inFlight.set(key, task)
  }
  const result = await task
  checkOwner()
  return { ...result, fileName: file.name }
}

async function uploadFile(
  file: File,
  sha256: string,
  contentType: string,
  checkOwner: () => void,
  signal?: AbortSignal
): Promise<UploadedVideoReferenceMedia> {
  let presignBody: MediaPresignResponse
  try {
    const response = await api.post<MediaPresignResponse>(
      '/api/user/media/presign',
      {
        file_name: file.name || 'media.bin',
        content_type: contentType,
        size_bytes: file.size,
        sha256,
      },
      { signal }
    )
    checkOwner()
    presignBody = response.data
  } catch (error) {
    throw toVideoMediaUploadError(error, '申请云端中转上传签名失败，请重试。')
  }

  if (presignBody?.success === false || !presignBody?.data) {
    throw new VideoMediaUploadError(
      presignBody?.message?.trim() || '申请云端中转上传签名失败。',
      presignBody?.code
    )
  }

  const data = presignBody.data
  if (data.reused && data.public_url) {
    return {
      url: data.public_url,
      fileName: file.name,
      reused: true,
    }
  }

  const uploadUrl = data.upload_url?.trim()
  const objectId = Number(data.object_id || 0)
  if (!uploadUrl || !objectId) {
    throw new VideoMediaUploadError('云端中转接口未返回有效的上传地址。')
  }

  try {
    const putHeaders: Record<string, string> = {
      ...data.upload_headers,
    }
    if (!putHeaders['Content-Type'] && !putHeaders['content-type']) {
      putHeaders['Content-Type'] = contentType
    }
    const putResponse = await fetch(uploadUrl, {
      method: (data.upload_method || 'PUT').toUpperCase(),
      headers: putHeaders,
      body: file,
      signal,
    })
    if (!putResponse.ok) {
      throw new VideoMediaUploadError(
        `直传对象存储失败（HTTP ${putResponse.status}），请检查存储桶 CORS 配置。`
      )
    }
  } catch (error) {
    checkOwner()
    void api
      .post('/api/user/media/abort', { object_id: objectId })
      .then(notifyMediaQuotaChanged)
      .catch(() => {})
    throw toVideoMediaUploadError(
      error,
      '直传对象存储失败，请检查网络连接或存储桶 CORS 配置。'
    )
  }

  try {
    const completeResponse = await confirmMediaUpload(() => {
      checkOwner()
      return api.post<MediaCompleteResponse>(
        '/api/user/media/complete',
        { object_id: objectId },
        { signal }
      )
    }, signal)
    checkOwner()
    if (completeResponse.data?.success === false) {
      throw new VideoMediaUploadError(
        completeResponse.data.message || '确认云端中转素材就绪失败，请重试。'
      )
    }
    notifyMediaQuotaChanged()
    const finalUrl =
      completeResponse.data?.data?.public_url?.trim() ||
      data.public_url?.trim() ||
      ''
    if (!finalUrl) {
      throw new VideoMediaUploadError('云端中转上传完成但未返回公网访问地址。')
    }
    return {
      url: finalUrl,
      fileName: file.name,
      reused: false,
    }
  } catch (error) {
    throw toVideoMediaUploadError(error, '确认云端中转素材就绪失败，请重试。')
  }
}
