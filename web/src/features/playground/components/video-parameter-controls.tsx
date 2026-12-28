import {
  ArrowDown,
  ArrowUp,
  Image as ImageIcon,
  Loader2,
  Lock,
  Plus,
  Upload,
  X,
} from 'lucide-react'
import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'

import { cn } from '@/lib/utils'

import {
  acceptForAvailableVideoRoles,
  readReferenceDuration,
  resolveVideoMediaRoleForFile,
  uploadVideoReferenceMedia,
  VideoMediaUploadError,
  type VideoRoleSlotOption,
} from '../lib/video-media-upload'
import {
  getActiveVideoMedia,
  getEffectiveVideoDurations,
  getEffectiveVideoMediaCaps,
  getEffectiveVideoRatios,
  getEffectiveVideoResolutions,
  isPublicHttpsMediaUrl,
  referenceDurationError,
  resolveSoraPixelSize,
  validOmniEditSourceMetadata,
  type VideoAspectRatioOption,
  type VideoMediaItem,
  type VideoMediaRole,
  type VideoModelProfile,
  type VideoQualityMode,
  type VideoStudioParams,
  type VideoTaskMode,
} from '../lib/video-model-params'

interface VideoParameterControlsProps {
  profile: VideoModelProfile
  params: VideoStudioParams
  media: VideoMediaItem[]
  disabled?: boolean
  modeSlot?: HTMLDivElement | null
  selectableModes?: VideoTaskMode[]
  selectableQualityModes?: VideoQualityMode[]
  canSelectLastFrame?: boolean
  onChangeParams: (patch: Partial<VideoStudioParams>) => void
  onAddMedia: (
    role: VideoMediaRole,
    url: string,
    name?: string,
    durationSeconds?: number,
    sizeBytes?: number
  ) => void
  onRemoveMedia: (id: string) => void
  onMoveMedia: (id: string, direction: -1 | 1) => void
}

const MODE_LABELS: Record<VideoTaskMode, string> = {
  t2v: '文生视频',
  i2v: '首尾帧',
  ref2v: '参考生成',
}

const ROLE_LABELS: Record<VideoMediaRole, string> = {
  first_frame: '首帧',
  last_frame: '尾帧',
  reference_image: '参考图',
  reference_video: '参考视频',
  reference_audio: '参考音频',
}

const QUALITY_MODE_LABELS: Record<VideoQualityMode, string> = {
  std: '标准 (std)',
  pro: '高品质 (pro)',
  '4k': '超清 (4K)',
}

function formatRatioLabel(ratio: VideoAspectRatioOption): string {
  return ratio === 'adaptive' ? '自适应' : ratio
}

function extractShortLabel(url: string, name?: string): string {
  if (name?.trim()) return name.trim()
  if (url.startsWith('data:image/')) {
    const mimeMatch = /^data:image\/([a-z0-9+.-]+);/i.exec(url)
    const ext = mimeMatch?.[1]?.toLowerCase() ?? 'image'
    return `image.${ext}`
  }
  const cleaned = url.split('?')[0] || url
  const parts = cleaned.split('/').filter(Boolean)
  return parts.at(-1) || cleaned
}

function readImageFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.addEventListener(
      'load',
      () => {
        if (typeof reader.result === 'string') {
          resolve(
            reader.result.replace(
              /^data:image\/([A-Za-z0-9+.-]+);base64,/i,
              (_match, ext: string) => `data:image/${ext.toLowerCase()};base64,`
            )
          )
          return
        }
        reject(new Error('Unsupported file result'))
      },
      { once: true }
    )
    reader.addEventListener(
      'error',
      () => reject(reader.error ?? new Error('Read failed')),
      { once: true }
    )
    reader.readAsDataURL(file)
  })
}

function isImageRole(role: VideoMediaRole): boolean {
  return (
    role === 'first_frame' ||
    role === 'last_frame' ||
    role === 'reference_image'
  )
}

export function VideoParameterControls(props: VideoParameterControlsProps) {
  const { profile, params, media, disabled } = props
  const { t } = useTranslation()
  const modes = props.selectableModes ?? profile.modes
  const qualityModes = props.selectableQualityModes ?? profile.qualityModes
  const modeLabel = (mode: VideoTaskMode) =>
    mode === 'i2v' &&
    (profile.protocol === 'relay-video' || props.selectableModes) &&
    !profile.mediaCaps.lastFrame &&
    (params.videoTask === 'i2v' || !props.canSelectLastFrame)
      ? t('First frame')
      : MODE_LABELS[mode]
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [showMediaInput, setShowMediaInput] = useState(false)
  const [mediaUrlInput, setMediaUrlInput] = useState('')
  const [selectedRole, setSelectedRole] =
    useState<VideoMediaRole>('first_frame')
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [isUploading, setIsUploading] = useState(false)
  const [isDragOver, setIsDragOver] = useState(false)

  const activeMedia = getActiveVideoMedia(media, params.videoTask)
  const effectiveResolutions = getEffectiveVideoResolutions(
    profile,
    params,
    media
  )
  const effectiveRatios = getEffectiveVideoRatios(profile, params)
  const effectiveDurations = getEffectiveVideoDurations(profile, params, media)

  const countByRole = (role: VideoMediaRole) =>
    activeMedia.filter((item) => item.role === role).length

  const firstFrameCount = countByRole('first_frame')
  const lastFrameCount = countByRole('last_frame')
  const refImageCount = countByRole('reference_image')
  const refVideoCount = countByRole('reference_video')
  const refAudioCount = countByRole('reference_audio')
  const caps = getEffectiveVideoMediaCaps(profile, params, refVideoCount > 0)

  const availableRoles: Array<{
    role: VideoMediaRole
    label: string
    count: number
    max: number
  }> =
    params.videoTask === 'i2v'
      ? [
          {
            role: 'first_frame',
            label: '首帧图',
            count: firstFrameCount,
            max: profile.mediaCaps.firstFrame,
          },
          ...(profile.mediaCaps.lastFrame > 0 || lastFrameCount > 0
            ? [
                {
                  role: 'last_frame' as const,
                  label: '尾帧图',
                  count: lastFrameCount,
                  max: profile.mediaCaps.lastFrame,
                },
              ]
            : []),
        ]
      : [
          {
            role: 'reference_image',
            label: '参考图',
            count: refImageCount,
            max: caps.refImages,
          },
          {
            role: 'reference_video',
            label: '参考视频',
            count: refVideoCount,
            max: caps.refVideos,
          },
          {
            role: 'reference_audio',
            label: '参考音频',
            count: refAudioCount,
            max: caps.refAudios,
          },
        ]

  const totalAllowedInMode = Math.min(
    profile.maxTotalMedia ?? Infinity,
    availableRoles.reduce((sum, item) => sum + item.max, 0)
  )
  const canAddAnyMedia =
    activeMedia.length < totalAllowedInMode &&
    availableRoles.some(
      (item) =>
        item.max > 0 &&
        item.count < item.max &&
        !(item.role === 'last_frame' && firstFrameCount === 0)
    )
  const roleSlots: VideoRoleSlotOption[] = availableRoles.map((item) => ({
    role: item.role,
    count: item.count,
    max: item.max,
    blocked: item.role === 'last_frame' && firstFrameCount === 0,
  }))
  const fileAccept = acceptForAvailableVideoRoles(
    roleSlots,
    profile.imageUploadFormat === 'data-url'
      ? 'image/jpeg,image/png'
      : 'image/*'
  )
  const canUploadLocalMedia = canAddAnyMedia && fileAccept.length > 0

  useEffect(() => {
    if (params.videoTask === 'i2v') {
      if (firstFrameCount === 0) {
        setSelectedRole('first_frame')
      } else if (profile.mediaCaps.lastFrame > 0 && lastFrameCount === 0) {
        setSelectedRole('last_frame')
      } else {
        setSelectedRole('first_frame')
      }
      return
    }
    if (params.videoTask === 'ref2v') {
      const refRoleCaps: Array<{
        role: VideoMediaRole
        count: number
        max: number
      }> = [
        {
          role: 'reference_image',
          count: refImageCount,
          max: caps.refImages,
        },
        {
          role: 'reference_video',
          count: refVideoCount,
          max: caps.refVideos,
        },
        {
          role: 'reference_audio',
          count: refAudioCount,
          max: caps.refAudios,
        },
      ]
      setSelectedRole((current) => {
        const currentValid = refRoleCaps.find(
          (item) =>
            item.role === current && item.max > 0 && item.count < item.max
        )
        if (currentValid) return current
        const fallback = refRoleCaps.find(
          (item) => item.max > 0 && item.count < item.max
        )
        return fallback ? fallback.role : current
      })
    }
  }, [
    firstFrameCount,
    lastFrameCount,
    params.videoTask,
    profile.mediaCaps.lastFrame,
    caps.refImages,
    caps.refVideos,
    caps.refAudios,
    refImageCount,
    refVideoCount,
    refAudioCount,
  ])

  const resolveTargetRole = (
    imagesOnly = false
  ): VideoMediaRole | undefined => {
    const candidates = imagesOnly
      ? availableRoles.filter((item) => isImageRole(item.role))
      : availableRoles
    const roleInfo = candidates.find((item) => item.role === selectedRole)
    if (
      roleInfo &&
      roleInfo.max > 0 &&
      roleInfo.count < roleInfo.max &&
      !(roleInfo.role === 'last_frame' && firstFrameCount === 0)
    ) {
      return roleInfo.role
    }
    return candidates.find(
      (item) =>
        item.max > 0 &&
        item.count < item.max &&
        !(item.role === 'last_frame' && firstFrameCount === 0)
    )?.role
  }

  const handleCommitMedia = () => {
    const cleaned = mediaUrlInput.trim()
    if (!cleaned || !canAddAnyMedia) return
    if (profile.orbisModelId && !isPublicHttpsMediaUrl(cleaned)) {
      setUploadError(t('Use public HTTPS URLs for all reference media.'))
      return
    }
    const targetRole = resolveTargetRole(false)
    if (!targetRole) return
    if (targetRole === 'last_frame' && firstFrameCount === 0) {
      props.onAddMedia('first_frame', cleaned)
    } else {
      props.onAddMedia(targetRole, cleaned)
    }
    setUploadError(null)
    setMediaUrlInput('')
    setShowMediaInput(false)
  }

  const handleLocalFiles = async (fileList: FileList | readonly File[]) => {
    const files = [...fileList]
    if (files.length === 0 || disabled || isUploading) return

    const workingSlots: VideoRoleSlotOption[] = roleSlots.map((slot) => ({
      ...slot,
    }))
    const workingMedia = [...activeMedia]
    let workingFirstFrameCount = firstFrameCount
    setUploadError(null)
    setIsUploading(true)

    try {
      for (const file of files) {
        if (
          workingSlots.reduce((sum, slot) => sum + slot.count, 0) >=
          totalAllowedInMode
        ) {
          setUploadError(`${t('Total media items')}: ≤ ${totalAllowedInMode}`)
          break
        }
        for (const slot of workingSlots) {
          slot.blocked =
            slot.role === 'last_frame' && workingFirstFrameCount === 0
        }
        const targetRole = resolveVideoMediaRoleForFile(
          file,
          selectedRole,
          workingSlots
        )
        if (!targetRole) {
          setUploadError('当前模式没有可接收该类型文件的剩余素材槽位。')
          continue
        }
        const imageRole = isImageRole(targetRole)
        if (
          imageRole &&
          profile.imageUploadFormat === 'data-url' &&
          file.type !== 'image/jpeg' &&
          file.type !== 'image/png'
        ) {
          setUploadError('该模型仅支持 JPEG 或 PNG 格式图片。')
          continue
        }

        let durationSeconds: number | undefined
        if (
          profile.family === 'gemini-omni-edit' &&
          targetRole === 'reference_video'
        ) {
          if (
            /\.mp4$/i.test(file.name) &&
            (!file.type || file.type === 'video/mp4') &&
            validOmniEditSourceMetadata(undefined, file.size)
          ) {
            durationSeconds = await readReferenceDuration(file, targetRole)
          }
          if (
            durationSeconds === undefined ||
            !validOmniEditSourceMetadata(durationSeconds, file.size)
          ) {
            setUploadError(
              t(
                'Use one public HTTPS MP4 (3–15 s, up to 100 MiB). Omit duration and seconds.'
              )
            )
            continue
          }
        } else if (
          profile.orbisModelId &&
          !imageRole &&
          profile.maxRefAudioTotalSec
        ) {
          durationSeconds = await readReferenceDuration(file, targetRole)
          if (
            !durationSeconds ||
            !Number.isFinite(durationSeconds) ||
            durationSeconds < 0
          ) {
            setUploadError(
              t('Invalid request parameters: {{error}}', {
                error: `${targetRole}: duration`,
              })
            )
            continue
          }
          const error = referenceDurationError(profile, [
            ...workingMedia,
            { role: targetRole, id: file.name, url: '', durationSeconds },
          ])
          if (error) {
            setUploadError(
              t('Invalid request parameters: {{error}}', { error })
            )
            continue
          }
        }
        let resolvedUrl: string
        if (imageRole && profile.imageUploadFormat === 'data-url') {
          resolvedUrl = await readImageFileAsDataUrl(file)
        } else {
          try {
            const uploaded = await uploadVideoReferenceMedia(file)
            resolvedUrl = uploaded.url
          } catch (error) {
            if (
              imageRole &&
              profile.imageUploadFormat === 'any' &&
              error instanceof VideoMediaUploadError &&
              error.code === 'MEDIA_RELAY_NOT_CONFIGURED'
            ) {
              resolvedUrl = await readImageFileAsDataUrl(file)
            } else {
              setUploadError(
                error instanceof Error
                  ? error.message
                  : '上传本地素材失败，请重试。'
              )
              continue
            }
          }
        }

        if (profile.orbisModelId && !isPublicHttpsMediaUrl(resolvedUrl)) {
          setUploadError(t('Use public HTTPS URLs for all reference media.'))
          continue
        }
        workingMedia.push({
          role: targetRole,
          id: file.name,
          url: resolvedUrl,
          durationSeconds,
          sizeBytes: file.size,
        })
        props.onAddMedia(
          targetRole,
          resolvedUrl,
          file.name,
          durationSeconds,
          file.size
        )
        const matchedSlot = workingSlots.find(
          (slot) => slot.role === targetRole
        )
        if (matchedSlot) {
          matchedSlot.count += 1
        }
        if (targetRole === 'first_frame') {
          workingFirstFrameCount += 1
        }
      }
    } catch {
      setUploadError('读取或上传本地素材失败，请重试。')
    } finally {
      setIsUploading(false)
    }
  }

  const handleLocalFileSelect = async (
    event: ChangeEvent<HTMLInputElement>
  ) => {
    const files = event.target.files ? [...event.target.files] : []
    event.target.value = ''
    if (files.length === 0) return
    await handleLocalFiles(files)
  }

  const handleDropFiles = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setIsDragOver(false)
    if (disabled || isUploading || !canUploadLocalMedia) return
    if (event.dataTransfer?.files?.length) {
      void handleLocalFiles(event.dataTransfer.files)
    }
  }

  let urlPlaceholder = '粘贴图片链接后回车'
  if (profile.imageUploadFormat === 'data-url') {
    urlPlaceholder = '请点击上传本地 JPEG/PNG，或粘贴 data:image/... base64'
  } else if (selectedRole === 'reference_audio') {
    urlPlaceholder = '粘贴音频链接后回车'
  } else if (selectedRole === 'reference_video') {
    urlPlaceholder = '粘贴视频链接后回车'
  }

  const showMediaZone =
    params.videoTask !== 't2v' &&
    (totalAllowedInMode > 0 || activeMedia.length > 0)
  const isAudioDrivenDuration = profile.family === 'wan-2.2-s2v'
  const isDurationLocked =
    !isAudioDrivenDuration &&
    effectiveDurations.minDuration === effectiveDurations.maxDuration &&
    !profile.supportsSmartDuration
  const discreteDurations =
    effectiveDurations.allowedDurations &&
    effectiveDurations.allowedDurations.length > 1
      ? effectiveDurations.allowedDurations
      : undefined
  const hasDurationSlider =
    !isAudioDrivenDuration &&
    !isDurationLocked &&
    !discreteDurations &&
    effectiveDurations.minDuration < effectiveDurations.maxDuration
  const hasAnyToggle =
    profile.supportsAudio ||
    profile.supportsCameraFixed ||
    profile.supportsWatermark ||
    profile.supportsPromptExtend

  let durationDisplay = `${params.duration}s`
  if (isAudioDrivenDuration) {
    durationDisplay = '跟随音频'
  } else if (params.smartDuration && profile.supportsSmartDuration) {
    durationDisplay = '智能时长 (-1)'
  }

  let mediaZoneTitle = '参考素材'
  if (params.videoTask === 'i2v') {
    mediaZoneTitle = profile.mediaCaps.lastFrame > 0 ? '首尾帧素材' : '首帧素材'
  }

  const modeField = (
    <div className='pg-field'>
      <span className='pg-field-label'>生成方式</span>
      {modes.length === 1 ? (
        <div className='pg-video-locked-pill'>
          <Lock size={12} aria-hidden='true' />
          <span>{modeLabel(modes[0])}（固定）</span>
        </div>
      ) : (
        <div className='pg-seg-row' role='group' aria-label='生成方式'>
          {modes.map((modeKey) => (
            <button
              key={modeKey}
              type='button'
              disabled={disabled}
              aria-pressed={params.videoTask === modeKey}
              onClick={() => props.onChangeParams({ videoTask: modeKey })}
              className={cn(
                'pg-seg-btn',
                params.videoTask === modeKey && 'is-active'
              )}
            >
              {modeLabel(modeKey)}
            </button>
          ))}
        </div>
      )}
      {showMediaZone && (
        <div
          className={cn(
            'pg-upload-zone',
            isDragOver && 'ring-primary/50 ring-1'
          )}
          onDragOver={(event) => {
            if (disabled || isUploading || !canUploadLocalMedia) return
            event.preventDefault()
            if (!isDragOver) setIsDragOver(true)
          }}
          onDragLeave={() => {
            if (isDragOver) setIsDragOver(false)
          }}
          onDrop={handleDropFiles}
        >
          <div className='pg-upload-top'>
            <span className='pg-upload-lead'>
              <ImageIcon size={14} />
              <span className='pg-upload-name'>{mediaZoneTitle}</span>
            </span>
            <span className='pg-upload-actions'>
              <span className='pg-char-count'>
                {activeMedia.length} / {totalAllowedInMode}
              </span>
              {canUploadLocalMedia && (
                <>
                  <input
                    ref={fileInputRef}
                    type='file'
                    accept={fileAccept}
                    multiple
                    hidden
                    disabled={disabled || isUploading || !canUploadLocalMedia}
                    onChange={(event) => void handleLocalFileSelect(event)}
                  />
                  <button
                    type='button'
                    className='pg-icon-btn'
                    disabled={disabled || isUploading || !canUploadLocalMedia}
                    aria-label='上传本地素材'
                    title='上传本地素材（直传云端中转）'
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {isUploading ? (
                      <Loader2 size={13} className='animate-spin' />
                    ) : (
                      <Upload size={13} />
                    )}
                  </button>
                </>
              )}
              <button
                type='button'
                className='pg-icon-btn'
                disabled={disabled || !canAddAnyMedia}
                aria-label='添加参考素材'
                title='添加参考素材链接'
                onClick={() => setShowMediaInput((prev) => !prev)}
              >
                <Plus size={13} />
              </button>
            </span>
          </div>

          <div className='pg-video-media-caps'>
            {availableRoles
              .filter((roleItem) => roleItem.max > 0 || roleItem.count > 0)
              .map((roleItem) => (
                <span key={roleItem.role} className='pg-video-cap-pill'>
                  {roleItem.label} {roleItem.count}/{roleItem.max}
                </span>
              ))}
          </div>

          {profile.orbisModelId && (
            <p className='pg-field-hint'>
              {t('Use public HTTPS URLs for all reference media.')}
              {profile.maxRefAudioTotalSec &&
                ` ${t('Total reference audio duration')} ≤ ${profile.maxRefAudioTotalSec} s · ${t('Total reference video duration')} ≤ ${profile.maxRefVideoTotalSec} s`}
            </p>
          )}
          {profile.mediaNote && (
            <p className='pg-field-hint' style={{ margin: 0 }}>
              {profile.mediaNote}
            </p>
          )}
          {uploadError && (
            <p
              className='pg-field-hint text-destructive'
              role='alert'
              style={{ margin: 0 }}
            >
              {uploadError}
            </p>
          )}

          {showMediaInput && (
            <div
              style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}
            >
              {availableRoles.filter((item) => item.max > 0).length > 1 && (
                <div className='pg-seg-row'>
                  {availableRoles
                    .filter((item) => item.max > 0)
                    .map((roleItem) => {
                      const roleBlocked =
                        roleItem.count >= roleItem.max ||
                        (roleItem.role === 'last_frame' &&
                          firstFrameCount === 0)
                      return (
                        <button
                          key={roleItem.role}
                          type='button'
                          disabled={disabled || roleBlocked}
                          onClick={() => setSelectedRole(roleItem.role)}
                          className={cn(
                            'pg-seg-btn',
                            selectedRole === roleItem.role && 'is-active'
                          )}
                        >
                          {roleItem.label}
                        </button>
                      )
                    })}
                </div>
              )}
              <div style={{ display: 'flex', gap: '6px' }}>
                <input
                  type='url'
                  className='pg-input'
                  style={{ height: '30px', fontSize: '11.5px' }}
                  placeholder={urlPlaceholder}
                  value={mediaUrlInput}
                  disabled={disabled}
                  onChange={(event) => setMediaUrlInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      handleCommitMedia()
                    }
                  }}
                />
                <button
                  type='button'
                  className='el-btn el-btn-xs el-btn-primary'
                  disabled={disabled || !mediaUrlInput.trim()}
                  onClick={handleCommitMedia}
                >
                  添加
                </button>
              </div>
            </div>
          )}

          {activeMedia.length > 0 && (
            <div className='pg-asset-chips'>
              {activeMedia.map((entry, entryIdx) => (
                <span key={entry.id} className='pg-asset-chip'>
                  <span className='pg-asset-idx'>
                    {ROLE_LABELS[entry.role]}
                  </span>
                  <span className='pg-asset-name' title={entry.url}>
                    {extractShortLabel(entry.url, entry.name)}
                  </span>
                  <button
                    type='button'
                    className='pg-asset-move'
                    disabled={disabled || entryIdx === 0}
                    aria-label='上移'
                    onClick={() => props.onMoveMedia(entry.id, -1)}
                  >
                    <ArrowUp size={10} />
                  </button>
                  <button
                    type='button'
                    className='pg-asset-move'
                    disabled={disabled || entryIdx === activeMedia.length - 1}
                    aria-label='下移'
                    onClick={() => props.onMoveMedia(entry.id, 1)}
                  >
                    <ArrowDown size={10} />
                  </button>
                  <button
                    type='button'
                    className='pg-asset-chip-x'
                    disabled={disabled}
                    aria-label='删除'
                    onClick={() => props.onRemoveMedia(entry.id)}
                  >
                    <X size={10} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )

  return (
    <>
      {props.modeSlot ? createPortal(modeField, props.modeSlot) : modeField}

      {profile.h3Templates && (
        <div className='pg-field'>
          <span className='pg-field-label'>{t('Template')}</span>
          <div className='pg-seg-row' role='group' aria-label={t('Template')}>
            {(['standard', 'wushu', 'atmosphere', 'dialogue'] as const).map(
              (template) => (
                <button
                  key={template}
                  type='button'
                  disabled={
                    disabled ||
                    (template !== 'standard' &&
                      (!profile.ratios.includes('16:9') ||
                        profile.minDuration > 15))
                  }
                  className={cn(
                    'pg-seg-btn',
                    (params.h3Template ?? 'standard') === template &&
                      'is-active'
                  )}
                  onClick={() => props.onChangeParams({ h3Template: template })}
                >
                  {template}
                </button>
              )
            )}
          </div>
          {params.duration > 15 && (
            <p className='pg-field-hint'>
              {t(
                'For 20 or 30 seconds, separate two prompt sections with ------- on its own line.'
              )}
            </p>
          )}
        </div>
      )}
      {profile.supportsReasoningEffort && (
        <div className='pg-field'>
          <span className='pg-field-label'>{t('Reasoning effort')}</span>
          <div
            className='pg-seg-row'
            role='group'
            aria-label={t('Reasoning effort')}
          >
            {(profile.reasoningEfforts ?? (['low', 'high'] as const)).map(
              (effort) => (
                <button
                  key={effort}
                  type='button'
                  disabled={disabled}
                  className={cn(
                    'pg-seg-btn',
                    (params.reasoningEffort ?? 'low') === effort && 'is-active'
                  )}
                  onClick={() =>
                    props.onChangeParams({ reasoningEffort: effort })
                  }
                >
                  {effort === 'low' ? t('Low') : t('High')}
                </button>
              )
            )}
          </div>
        </div>
      )}
      {qualityModes && qualityModes.length > 0 && (
        <div className='pg-field'>
          <span className='pg-field-label'>画质档位</span>
          {qualityModes.length === 1 ? (
            <div className='pg-video-locked-pill'>
              <Lock size={12} aria-hidden='true' />
              <span>{QUALITY_MODE_LABELS[qualityModes[0]]}（固定）</span>
            </div>
          ) : (
            <div className='pg-seg-row' role='group' aria-label='画质档位'>
              {qualityModes.map((modeOption) => (
                <button
                  key={modeOption}
                  type='button'
                  disabled={disabled}
                  aria-pressed={params.qualityMode === modeOption}
                  onClick={() =>
                    props.onChangeParams({ qualityMode: modeOption })
                  }
                  className={cn(
                    'pg-seg-btn',
                    params.qualityMode === modeOption && 'is-active'
                  )}
                >
                  {QUALITY_MODE_LABELS[modeOption]}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {profile.toolEngines && profile.toolEngines.length > 0 && (
        <div className='pg-field'>
          <span className='pg-field-label'>处理引擎</span>
          <div className='pg-seg-row' role='group' aria-label='处理引擎'>
            {profile.toolEngines.map((engineOption) => (
              <button
                key={engineOption}
                type='button'
                disabled={disabled}
                onClick={() =>
                  props.onChangeParams({ toolEngine: engineOption })
                }
                className={cn(
                  'pg-seg-btn',
                  params.toolEngine === engineOption && 'is-active'
                )}
              >
                {engineOption}
              </button>
            ))}
          </div>
        </div>
      )}

      {profile.upscaleModes && profile.upscaleModes.length > 0 && (
        <div className='pg-field'>
          <span className='pg-field-label'>超分模式</span>
          <div className='pg-seg-row' role='group' aria-label='超分模式'>
            {profile.upscaleModes.map((modeOption) => (
              <button
                key={modeOption}
                type='button'
                disabled={disabled}
                onClick={() =>
                  props.onChangeParams({ upscaleMode: modeOption })
                }
                className={cn(
                  'pg-seg-btn',
                  params.upscaleMode === modeOption && 'is-active'
                )}
              >
                {modeOption}
              </button>
            ))}
          </div>
        </div>
      )}

      {profile.upscaleFpsOptions && profile.upscaleFpsOptions.length > 0 && (
        <div className='pg-field'>
          <span className='pg-field-label'>目标帧率</span>
          <div className='pg-seg-row' role='group' aria-label='目标帧率'>
            {profile.upscaleFpsOptions.map((fpsOption) => {
              const fpsLocked =
                profile.family === 'video-upscale' &&
                fpsOption !== 0 &&
                (params.upscaleMode === 'paz' ||
                  (params.upscaleMode === 'standard' &&
                    params.resolution.toLowerCase() === '4k'))
              return (
                <button
                  key={fpsOption}
                  type='button'
                  disabled={disabled || fpsLocked}
                  onClick={() =>
                    props.onChangeParams({ upscaleFps: fpsOption })
                  }
                  className={cn(
                    'pg-seg-btn',
                    params.upscaleFps === fpsOption && 'is-active'
                  )}
                >
                  {fpsOption === 0 ? '原帧率' : `${fpsOption}fps`}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {effectiveResolutions.length > 0 && !profile.h3Templates && (
        <div className='pg-field'>
          <div className='pg-field-head'>
            <span className='pg-field-label'>分辨率</span>
            {profile.protocol === 'sora' && (
              <span className='pg-slider-val tabular-nums'>
                {resolveSoraPixelSize(params.resolution, params.aspectRatio)}
              </span>
            )}
          </div>
          {effectiveResolutions.length === 1 ? (
            <div className='pg-video-locked-pill'>
              <Lock size={12} aria-hidden='true' />
              <span>{effectiveResolutions[0]}（固定输出）</span>
            </div>
          ) : (
            <div className='pg-seg-row' role='group' aria-label='分辨率'>
              {effectiveResolutions.map((item) => (
                <button
                  key={item}
                  type='button'
                  disabled={disabled}
                  onClick={() => props.onChangeParams({ resolution: item })}
                  className={cn(
                    'pg-seg-btn',
                    params.resolution === item && 'is-active'
                  )}
                >
                  {item}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {effectiveRatios.length > 0 && (
        <div className='pg-field'>
          <span className='pg-field-label'>画幅比例</span>
          {effectiveRatios.length === 1 ? (
            <div className='pg-video-locked-pill'>
              <Lock size={12} aria-hidden='true' />
              <span>{formatRatioLabel(effectiveRatios[0])}（固定）</span>
            </div>
          ) : (
            <div className='pg-seg-row' role='group' aria-label='画幅比例'>
              {effectiveRatios.map((ratio) => (
                <button
                  key={ratio}
                  type='button'
                  disabled={disabled}
                  title={ratio}
                  onClick={() => props.onChangeParams({ aspectRatio: ratio })}
                  className={cn(
                    'pg-seg-btn',
                    params.aspectRatio === ratio && 'is-active'
                  )}
                >
                  {formatRatioLabel(ratio)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className='pg-field'>
        {!profile.hideDurationControl && hasDurationSlider ? (
          <span className='pg-field-label'>时长</span>
        ) : (
          <div className='pg-field-head'>
            <span className='pg-field-label'>时长</span>
            <span className='pg-slider-val tabular-nums'>
              {profile.hideDurationControl ? '跟随源视频' : durationDisplay}
            </span>
          </div>
        )}
        {profile.hideDurationControl && (
          <div className='pg-video-locked-pill'>
            <Lock size={12} aria-hidden='true' />
            <span>跟随输入视频时长</span>
          </div>
        )}
        {profile.family === 'relayvsr-upscale' && (
          <p className='pg-field-hint'>
            {t(
              'Source duration is required. Billing rounds up to at least 3 seconds.'
            )}
          </p>
        )}
        {profile.family === 'minimax-h3-upscale' && (
          <p className='pg-field-hint'>
            {t('1080p requires a source shorter than 12 seconds.')}
          </p>
        )}
        {!profile.hideDurationControl && isAudioDrivenDuration && (
          <div className='pg-video-locked-pill'>
            <Lock size={12} aria-hidden='true' />
            <span>跟随输入音频时长（最长 20 秒）</span>
          </div>
        )}
        {!profile.hideDurationControl &&
          !isAudioDrivenDuration &&
          isDurationLocked && (
            <div className='pg-video-locked-pill'>
              <Lock size={12} aria-hidden='true' />
              <span>固定 {effectiveDurations.minDuration} 秒</span>
            </div>
          )}
        {!profile.hideDurationControl &&
          !isAudioDrivenDuration &&
          !isDurationLocked && (
            <>
              {discreteDurations && (
                <div className='pg-seg-row' role='group' aria-label='视频时长'>
                  {discreteDurations.map((sec) => (
                    <button
                      key={sec}
                      type='button'
                      disabled={
                        disabled ||
                        (profile.supportsSmartDuration && params.smartDuration)
                      }
                      onClick={() => props.onChangeParams({ duration: sec })}
                      className={cn(
                        'pg-seg-btn',
                        params.duration === sec && 'is-active'
                      )}
                    >
                      {sec}s
                    </button>
                  ))}
                </div>
              )}
              {hasDurationSlider && (
                <div className='pg-video-duration-row'>
                  <input
                    type='range'
                    aria-label='视频时长'
                    min={effectiveDurations.minDuration}
                    max={effectiveDurations.maxDuration}
                    step={1}
                    disabled={
                      disabled ||
                      (profile.supportsSmartDuration && params.smartDuration)
                    }
                    value={params.duration}
                    onChange={(event) =>
                      props.onChangeParams({
                        duration: Number(event.target.value),
                      })
                    }
                    className='pg-video-duration-slider accent-black dark:accent-white'
                  />
                  <span className='pg-slider-val tabular-nums'>
                    {durationDisplay}
                  </span>
                </div>
              )}
              {profile.supportsSmartDuration && (
                <label className='pg-toggle-item cursor-pointer'>
                  <span>智能时长（由模型自动决定）</span>
                  <input
                    type='checkbox'
                    disabled={disabled}
                    checked={params.smartDuration}
                    onChange={(event) =>
                      props.onChangeParams({
                        smartDuration: event.target.checked,
                      })
                    }
                    className='size-4 accent-black dark:accent-white'
                  />
                </label>
              )}
            </>
          )}
      </div>

      {hasAnyToggle && (
        <div className='pg-toggle-grid'>
          {profile.supportsAudio && (
            <label className='pg-toggle-item cursor-pointer'>
              <span>生成原生音频</span>
              <input
                type='checkbox'
                disabled={disabled || profile.audioRequired}
                checked={params.nativeAudio}
                onChange={(event) =>
                  props.onChangeParams({ nativeAudio: event.target.checked })
                }
                className='size-4 accent-black dark:accent-white'
              />
            </label>
          )}
          {profile.supportsCameraFixed && (
            <label className='pg-toggle-item cursor-pointer'>
              <span>固定镜头</span>
              <input
                type='checkbox'
                disabled={disabled}
                checked={params.cameraFixed}
                onChange={(event) =>
                  props.onChangeParams({ cameraFixed: event.target.checked })
                }
                className='size-4 accent-black dark:accent-white'
              />
            </label>
          )}
          {profile.supportsWatermark && (
            <label className='pg-toggle-item cursor-pointer'>
              <span>输出水印</span>
              <input
                type='checkbox'
                disabled={disabled}
                checked={params.watermark}
                onChange={(event) =>
                  props.onChangeParams({ watermark: event.target.checked })
                }
                className='size-4 accent-black dark:accent-white'
              />
            </label>
          )}
          {profile.supportsPromptExtend && (
            <label className='pg-toggle-item cursor-pointer'>
              <span>智能改写提示词</span>
              <input
                type='checkbox'
                disabled={disabled}
                checked={params.promptExtend}
                onChange={(event) =>
                  props.onChangeParams({ promptExtend: event.target.checked })
                }
                className='size-4 accent-black dark:accent-white'
              />
            </label>
          )}
        </div>
      )}

      {profile.supportsShotType && (
        <div className='pg-field'>
          <span className='pg-field-label'>镜头类型</span>
          <div className='pg-seg-row' role='group' aria-label='镜头类型'>
            {(
              [
                ['single', '单镜头'],
                ['multi', '多镜头'],
              ] as const
            ).map(([shotKey, label]) => (
              <button
                key={shotKey}
                type='button'
                disabled={disabled}
                onClick={() => props.onChangeParams({ shotType: shotKey })}
                className={cn(
                  'pg-seg-btn',
                  params.shotType === shotKey && 'is-active'
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {profile.supportsNegativePrompt && (
        <div className='pg-field'>
          <span className='pg-field-label'>反向提示词（可选）</span>
          <input
            type='text'
            className='pg-input'
            disabled={disabled}
            placeholder='不希望在画面中出现的元素，例如模糊、畸变…'
            value={params.negativePrompt}
            onChange={(event) =>
              props.onChangeParams({ negativePrompt: event.target.value })
            }
          />
        </div>
      )}

      {profile.supportsSeed && (
        <div className='pg-field'>
          <span className='pg-field-label'>随机种子（可选）</span>
          <input
            type='text'
            inputMode='numeric'
            className='pg-input'
            disabled={disabled}
            placeholder={
              profile.seedMin === 0
                ? '留空随机，或输入非负整数（如 42）'
                : '留空随机，或输入整数（如 42）'
            }
            value={params.seed}
            onChange={(event) =>
              props.onChangeParams({ seed: event.target.value })
            }
          />
        </div>
      )}
    </>
  )
}
