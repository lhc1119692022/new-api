import type { TFunction } from 'i18next'

import { mediaVariantModel } from '@/features/playground/lib/media-contract'
import {
  buildVideoRequestPayload,
  createDefaultVideoParams,
  getEffectiveVideoDurations,
  getEffectiveVideoMediaCaps,
  getEffectiveVideoRatios,
  getEffectiveVideoResolutions,
  getUrlOnlyRelayModelId,
  resolveVideoModelProfile,
  type VideoMediaItem,
  type VideoModelProfile,
  type VideoTaskMode,
} from '@/features/playground/lib/video-model-params'
import {
  encodeVideoConstraintDeclaration,
  getConfiguredVideoConstraints,
  isVideoConstraintDeclaration,
} from '@/lib/video-model-constraints'

import type { PricingModel } from '../types'

export function isVideoEndpoint(type: string) {
  return ['openai-video', '/v1/videos', '/v1/video/generations'].includes(
    type.trim().toLowerCase()
  )
}

function durationLabel(
  profile: VideoModelProfile,
  videoTask: VideoTaskMode = profile.defaultMode,
  media: VideoMediaItem[] = []
) {
  const { minDuration, maxDuration, allowedDurations } =
    getEffectiveVideoDurations(profile, { videoTask }, media)
  if (!allowedDurations?.length) {
    return minDuration === maxDuration
      ? String(minDuration)
      : `${minDuration}–${maxDuration}`
  }
  // A range such as 2–30 would imply that 16 or 25 seconds is valid.
  const ranges: string[] = []
  for (let i = 0; i < allowedDurations.length; i++) {
    const first = allowedDurations[i]
    while (allowedDurations[i + 1] === allowedDurations[i] + 1) i++
    const last = allowedDurations[i]
    ranges.push(first === last ? String(first) : `${first}–${last}`)
  }
  return ranges.join(' / ')
}

// Older catalog imports used i2v for both a frame and a reference image.
// Correct the public projection, without editing the stored model or its ID.
export function withVideoCatalogLimits(
  model: PricingModel,
  t: TFunction
): PricingModel {
  if (!model.supported_endpoint_types?.some(isVideoEndpoint)) return model
  const profile = resolveVideoModelProfile(model)
  if (!['relay-video', 'video-tool', 'magi2'].includes(profile.protocol)) {
    return model
  }
  const caps = profile.mediaCaps
  const frames = profile.modes.includes('i2v') && caps.firstFrame > 0
  const refs = profile.modes.includes('ref2v')
  const video = refs && caps.refVideos > 0
  const configured = getConfiguredVideoConstraints(model.tags)
  const tags = new Set<string>()
  for (const raw of model.tags?.split(/[,，]/) ?? []) {
    const tag = raw.trim()
    if (!tag) continue
    if (isVideoConstraintDeclaration(tag)) {
      const declaration = encodeVideoConstraintDeclaration({
        ...configured,
        modes: profile.modes,
        minDuration: profile.minDuration,
        maxDuration: profile.maxDuration,
        maxRefImages: refs ? caps.refImages : 0,
        maxRefVideos: video ? caps.refVideos : 0,
        maxRefAudios: refs ? caps.refAudios : 0,
      })
      if (declaration) tags.add(declaration)
      continue
    }
    if (tag === '首尾帧' && (!frames || !caps.lastFrame)) {
      tags.add(frames ? t('First frame') : t('No first or last frame'))
      continue
    }
    if (!video && /^视频参考(免费|按秒计费|提档计费)$/.test(tag)) {
      tags.add(t('No reference video input'))
      continue
    }
    if (!refs && tag === '多模态参考') continue
    if (!frames && tag === '图生视频' && !caps.refImages) continue
    tags.add(tag)
  }
  let description = model.description
  // Existing catalog rows describe the obsolete output-file settlement.
  // Retain provider limits and custom descriptions, not its old charge policy.
  if (
    description?.includes('MP4 时长') &&
    ['erase-subtitles', 'video-upscale', 'video-edit', 'video-extend'].includes(
      profile.family
    )
  ) {
    description = description.replace(
      /；(?:提交按|按引擎与分辨率)[^；。]*按(?:实际续段|成片)? ?MP4 时长[^。]*。$|；提交按[^；。]*探测成片 MP4 时长按秒多退少补。$/,
      '。'
    )
  }
  if (description) {
    if (!profile.supportsSmartDuration) {
      description = description.replace('，支持智能时长', '')
    }
    if (!video) {
      description = description.replaceAll(
        /视频参考免费(?:（参考视频不另收费）)?/g,
        t('No reference video input')
      )
    }
    if (!caps.lastFrame) {
      description = description.replace('、首尾帧及多模态参考', '及多模态参考')
    }
    if (profile.h3Templates) description = description.replace('768p，', '')
    if (profile.firstFrameOnly) {
      description = description.replace(
        '首帧不可与参考图混用',
        t('Only one first frame is accepted.')
      )
    }
    if (profile.family === 'minimax-h3-motion') {
      description = description.replace('首帧图', t('Reference images'))
    }
    if (profile.family === 'gemini-omni' || profile.h3Templates) {
      description = description.replace(
        /\d+[–~-]\d+s(?: 与 \d+[–~-]\d+s 分档)?/,
        `${durationLabel(profile)}s`
      )
    }
  }
  return { ...model, tags: [...tags].join(','), description }
}

export interface VideoGuide {
  payload: Record<string, unknown>
  rows: [string, string, string][]
  notes: string[]
}

// 内联协议的示例使用可解码的 16:9 PNG，而非会被拒绝的外链或截断的 Base64。
const inlineExampleImages = [
  'iVBORw0KGgoAAAANSUhEUgAAAIAAAABICAAAAAAb7qLOAAAAPklEQVR4nO3OsQAAAAACsFDzpwijZyNYehYBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBgXdgfpSAxNfQNYEAAAAASUVORK5CYII=',
  'iVBORw0KGgoAAAANSUhEUgAAAIAAAABICAAAAAAb7qLOAAAAPklEQVR4nO3OsQAAAAACsPwpQg2jZyNYehYBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBgXdgECaBS6msiP0AAAAASUVORK5CYII=',
  'iVBORw0KGgoAAAANSUhEUgAAAIAAAABICAAAAAAb7qLOAAAAPklEQVR4nO3OsQAAAAACsPypQgujZyNYehYBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBgXdg2OABlmsmbKUAAAAASUVORK5CYII=',
  'iVBORw0KGgoAAAANSUhEUgAAAIAAAABICAAAAAAb7qLOAAAAPklEQVR4nO3OsQAAAAACsPw5AwmjZyNYehYBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBgXdgesQR4UjMDrEAAAAASUVORK5CYII=',
]

/** Use the same defaults, wire fields and media limits as the creation form. */
export function buildVideoGuide(
  model: PricingModel | string,
  t: TFunction
): VideoGuide {
  const id = typeof model === 'string' ? model : model.model_name
  // 示例必须使用一个完整组合，不能对多组报价的同款型号回退到本地模板。
  if (typeof model !== 'string' && model.model_contract?.variants.length) {
    const variant = model.model_contract.variants.find(
      (item) => item.category === 'video'
    )
    model = mediaVariantModel(model, variant) ?? model
  }
  const profile = resolveVideoModelProfile(model)
  const { family, protocol, mediaCaps: caps } = profile
  const tool = protocol === 'video-tool'
  const motion = family === 'minimax-h3-motion'
  const extension = family === 'video-extend'
  const omniEdit = family === 'gemini-omni-edit'
  const processing = tool && !extension && family !== 'video-edit' && !omniEdit
  const params = createDefaultVideoParams(profile, { videoTask: 't2v' })
  const media: VideoMediaItem[] = []
  function add(role: VideoMediaItem['role'], filename: string) {
    const inline =
      profile.imageUploadFormat === 'data-url' &&
      role !== 'reference_video' &&
      role !== 'reference_audio'
    const url = inline
      ? `data:image/png;base64,${inlineExampleImages[media.length]}`
      : `https://example.com/${filename}`
    media.push({ id: role, role, url })
  }
  if (params.videoTask === 'i2v') {
    add('first_frame', 'start.jpg')
    if (profile.requiresLastFrame) add('last_frame', 'end.jpg')
  }
  if (params.videoTask === 'ref2v') {
    if (motion || (!profile.requiresSourceVideo && caps.refImages)) {
      add('reference_image', 'subject.jpg')
      for (let index = 1; index < (profile.minRefImages ?? 1); index++) {
        add('reference_image', `subject-${index + 1}.jpg`)
      }
    }
    if (profile.requiresSourceVideo || (!media.length && caps.refVideos)) {
      add('reference_video', 'source.mp4')
    }
    if (
      profile.requiresAudioWithImage ||
      profile.minRefAudios ||
      (!media.length && caps.refAudios)
    ) {
      add('reference_audio', 'sound.mp3')
      for (let index = 1; index < (profile.minRefAudios ?? 1); index++) {
        add('reference_audio', `sound-${index + 1}.mp3`)
      }
    }
  }
  let prompt = processing
    ? ''
    : t('A slow tracking shot over a misty mountain lake at sunrise.')
  const klingMulti = id === 'kling-4.5-多图' || id === 'kling-4.5-样片-多图'
  if (klingMulti) {
    prompt = t('Track the subject from @Image1 along the lakeshore at sunrise.')
  }
  if (profile.h3Templates && params.duration > 15) {
    prompt = `${prompt}\n-------\n${t('The camera rises above the lake.')}`
  }
  const payload = buildVideoRequestPayload({
    model: id,
    prompt,
    profile,
    params,
    media,
  })
  const rows: VideoGuide['rows'] = []
  const notes: string[] = []
  const unavailable = t('Not supported')
  const required = t('Required')
  const optional = t('Optional')
  const limit = (count: number) => (count > 0 ? `≤ ${count}` : unavailable)
  const range = `${durationLabel(profile, params.videoTask, media)} s`
  const defaults = (value: string | number) => `${t('Default')}: ${value}`
  const urls = 'URL[]'
  rows.push(['model', id, required])
  if (
    protocol === 'generic' &&
    !(
      typeof model !== 'string' &&
      (model.model_contract?.variants.length ||
        getConfiguredVideoConstraints(model.tags))
    )
  ) {
    // Generic fallbacks have no verified resolution or duration contract.
    return {
      payload: { model: id, prompt },
      rows,
      notes: [t('This model has no published parameter limits.')],
    }
  }
  if (profile.requiresAudioWithImage) {
    rows.push(['image_url', 'URL', required], ['audio_url', 'URL', required])
    notes.push(
      t(
        'The input audio determines the video duration. Omit duration and seconds.'
      )
    )
  }
  if (!processing) {
    const requirement = profile.promptOptionalWithMedia
      ? t('Required without media')
      : required
    rows.push([
      'prompt',
      profile.maxPromptLength ? `≤ ${profile.maxPromptLength}` : 'string',
      requirement,
    ])
  } else if (motion) {
    rows.push([
      'prompt',
      unavailable,
      t('Provide one subject image and one motion video.'),
    ])
  }
  if (omniEdit) {
    rows.push(
      ['reference_videos', '1 HTTPS MP4', required],
      ['reference_images', limit(caps.refImages), optional]
    )
    notes.push(
      t(
        'Use one public HTTPS MP4 (3–15 s, up to 100 MiB). Omit duration and seconds.'
      )
    )
  } else if (tool && !motion) {
    const allowTask =
      extension || family === 'video-edit' || family === 'video-upscale'
    rows.push([
      allowTask ? 'video_url / source_task_id' : 'video_url',
      allowTask ? t('Exactly one') : required,
      t('Use a publicly accessible source video URL.'),
    ])
    if (allowTask || family === 'erase-subtitles') {
      rows.push([
        'input_video_seconds',
        profile.toolEngines ? '1–60 s' : '1–3600 s',
        t('Optional hint only. The gateway checks the source before charging.'),
      ])
      notes.push(
        t(
          'The source MP4 must have readable duration metadata. Billing uses the input duration, not the returned file.'
        ),
        t(
          'The gateway verifies total upload size for all input media before submission. Use direct HTTPS links with readable file sizes.'
        )
      )
      if (extension) {
        notes.push(
          t(
            'Extension time is added to the total duration of all input videos.'
          )
        )
      }
      if (family === 'video-upscale') {
        notes.push(
          t('Upscaling is billed for at least 5 seconds.'),
          t('The target resolution must be higher than the source resolution.')
        )
      }
    }
    if (family === 'video-edit') {
      rows.push(['max_price_cents', 'integer > 0', optional])
    }
    if (extension) {
      rows.push(
        ['seed', 'integer string', optional],
        ['cloud_fetch', 'true / false', optional]
      )
    }
    if (family === 'erase-subtitles') rows.push(['regions', '≤ 20', optional])
    if (family === 'relayvsr-upscale') {
      rows.push([
        'duration_seconds',
        range,
        t(
          'Source duration is required. Billing rounds up to at least 3 seconds.'
        ),
      ])
    }
    if (family === 'minimax-h3-upscale') {
      rows.push([
        'reference_video_durations',
        'number[]',
        t('1080p requires a source shorter than 12 seconds.'),
      ])
    }
  }
  // Native modes can change both duration and resolution. Derive each
  // combination from the same functions that gate the studio controls.
  const nativeModes = ['vidu', 'xai', 'gemini-omni', 'hailuo-v1'].includes(
    protocol
  )
  if (nativeModes) {
    const labels = {
      t2v: t('Text to Video'),
      i2v: t('Image to Video'),
      ref2v: t('Reference generation'),
    }
    const fields = [
      'duration' in payload ? 'duration' : 'seconds',
      'resolution',
    ]
    notes.push(
      `${profile.modes.map((mode) => `${mode}: ${labels[mode]}`).join(' · ')} (${fields.join(' / ')})`
    )
    for (const videoTask of profile.modes) {
      const modes: [string, VideoMediaItem[]][] = [[videoTask, []]]
      if (
        videoTask === 'i2v' &&
        caps.lastFrame &&
        (protocol === 'gemini-omni' || family === 'hailuo-02')
      ) {
        modes.push([
          'i2v + last_frame',
          [
            {
              id: 'last',
              role: 'last_frame',
              url: 'https://example.com/end.jpg',
            },
          ],
        ])
      }
      for (const [label, inputs] of modes) {
        const limits = getEffectiveVideoDurations(
          profile,
          { videoTask },
          inputs
        )
        const durations = limits.allowedDurations ?? [limits.minDuration]
        const resolutions = durations.map((duration) =>
          getEffectiveVideoResolutions(
            profile,
            { ...params, videoTask, duration },
            inputs
          ).join(' / ')
        )
        if (new Set(resolutions).size > 1) {
          durations.forEach((duration, index) =>
            rows.push([label, `${duration} s`, resolutions[index]])
          )
        } else {
          rows.push([
            label,
            `${durationLabel(profile, videoTask, inputs)} s`,
            resolutions[0] || '—',
          ])
        }
      }
    }
    if (protocol === 'vidu') {
      if (profile.modes.includes('i2v')) {
        rows.push([
          'images',
          profile.requiresLastFrame
            ? '2 URL'
            : `1–${caps.firstFrame + caps.lastFrame} URL`,
          'i2v',
        ])
      }
      if (profile.modes.includes('ref2v')) {
        rows.push(['images', `1–${caps.refImages} URL`, 'ref2v'])
      }
    }
  } else if ('duration' in payload || 'seconds' in payload) {
    rows.push([
      'duration' in payload ? 'duration' : 'seconds',
      profile.supportsSmartDuration ? `${range} / -1` : range,
      `${defaults(params.duration)} s · integer`,
    ])
  }
  if ('resolution' in payload && !profile.h3Templates && !nativeModes) {
    rows.push([
      'resolution',
      profile.resolutions.join(' / '),
      defaults(params.resolution),
    ])
  }
  const ratios = getEffectiveVideoRatios(profile, params)
  if (
    ratios.length &&
    ('aspect_ratio' in payload ||
      'ratio' in payload ||
      protocol === 'relay-video')
  ) {
    rows.push([
      'ratio' in payload ? 'ratio' : 'aspect_ratio',
      ratios.join(' / '),
      defaults(params.aspectRatio),
    ])
  }
  if ('size' in payload) rows.push(['size', String(payload.size), t('Example')])
  if ('generate_audio' in payload) {
    rows.push([
      'generate_audio',
      profile.audioRequired ? 'true' : 'true / false',
      defaults(String(params.nativeAudio)),
    ])
  }
  if (
    profile.supportsReasoningEffort ||
    (family === 'gemini-omni' && protocol === 'relay-video')
  ) {
    rows.push([
      'reasoning_effort',
      profile.supportsReasoningEffort
        ? (profile.reasoningEfforts?.join(' / ') ?? 'low / high')
        : unavailable,
      profile.supportsReasoningEffort ? optional : '—',
    ])
  }
  if (profile.supportsOmniReferenceTaskType && caps.refVideos > 0) {
    rows.push([
      'omni_reference_task_type',
      'auto / reference / edit / extend',
      optional,
    ])
    notes.push(t('For video editing or extension, include a reference video.'))
  }
  if (profile.supportsReturnLastFrame) {
    rows.push(['return_last_frame', 'true / false', optional])
  }
  if (protocol === 'relay-video') {
    if (profile.supportsPromptExtend) {
      rows.push(['prompt_enhance', 'true / false', optional])
    }
    if (profile.supportsWatermark) {
      rows.push(['watermark', 'true / false', optional])
    }
    if (profile.supportsSeed) rows.push(['seed', 'integer', optional])
  }
  if (profile.toolEngines) {
    for (const engine of profile.toolEngines) {
      const choices = getEffectiveVideoResolutions(
        profile,
        { ...params, toolEngine: engine },
        media
      )
      rows.push(['engine', engine, `resolution: ${choices.join(' / ')}`])
    }
  }
  if (profile.upscaleModes) {
    rows.push(['mode', profile.upscaleModes.join(' / '), 'paz: 2k / 4k'])
  }
  if (profile.upscaleFpsOptions) {
    rows.push([
      'fps',
      profile.upscaleFpsOptions.join(' / '),
      'paz, standard 4k: fps = 0',
    ])
  }
  if (motion) {
    rows.push(
      ['reference_images', '1 URL', required],
      ['reference_videos', '1 URL', required]
    )
    notes.push('9:16 · 2–12 s: 720 × 1280 · 13–15 s: 480 × 852')
  } else if (!tool && ['relay-video', 'xai', 'magi2'].includes(protocol)) {
    const frames = profile.modes.includes('i2v')
    const refs = profile.modes.includes('ref2v')
    const first = protocol === 'relay-video' ? 'first_frame_url' : 'image'
    const last = protocol === 'xai' ? 'last_frame' : 'last_frame_url'
    const imageFormat = protocol === 'xai' ? '{ url }' : 'URL'
    rows.push([
      first,
      limit(frames ? caps.firstFrame : 0),
      frames ? imageFormat : '—',
    ])
    rows.push([
      last,
      limit(frames && protocol !== 'magi2' ? caps.lastFrame : 0),
      frames && caps.lastFrame && protocol !== 'magi2'
        ? `${imageFormat} · ${t('Requires a first frame')}`
        : '—',
    ])
    const format = protocol === 'xai' ? '{ url }[]' : urls
    const img = refs ? caps.refImages : 0
    const vid = refs ? caps.refVideos : 0
    const aud = refs ? caps.refAudios : 0
    const referenceImageFormat = img ? format : '—'
    rows.push(
      [
        'reference_images',
        klingMulti ? `1–${img}` : limit(img),
        klingMulti ? `${required} · HTTPS URL[]` : referenceImageFormat,
      ],
      ['reference_videos', limit(vid), vid ? urls : '—'],
      ['reference_audios', limit(aud), aud ? format : '—']
    )
    const urlOnly = getUrlOnlyRelayModelId(profile)
    if (profile.orbisModelId || (urlOnly && (frames || refs))) {
      notes.push(t('Use public HTTPS URLs for all reference media.'))
      if ((frames || img) && profile.maxImageSizeMB) {
        notes.push(`${t('Image')}: ≤ ${profile.maxImageSizeMB} MB`)
      }
      if (vid && profile.maxVideoSizeMB) {
        notes.push(`${t('Video')}: ≤ ${profile.maxVideoSizeMB} MB`)
      }
      if (profile.audioRequired) notes.push(t('Per second'))
      if (aud && profile.maxRefAudioTotalSec) {
        notes.push(
          `${t('Total reference audio duration')}: ≤ ${profile.maxRefAudioTotalSec} s`
        )
      }
    }
    if (vid && protocol === 'relay-video') {
      if (!urlOnly) {
        rows.push([
          'reference_video_durations',
          'number[]',
          t('One positive duration in seconds per video, in the same order.'),
        ])
      }
      if (profile.referenceVideoBilling) {
        const charge =
          profile.referenceVideoBilling === 'free' ? t('Free') : t('Per second')
        notes.push(`reference_videos: ${charge}`)
      } else if (
        (family === 'seedance-2.6' || family === 'seedance-2.6-flash') &&
        profile.maxRefVideoTotalSec === 30
      ) {
        notes.push(
          profile.resolutions.includes('480p')
            ? t(
                'At 480p and 720p, public HTTPS MP4 references are billed by duration at the output rate. 1080p uses the with-reference tier.'
              )
            : t(
                'For 720p, use public HTTPS MP4 references with readable durations. Higher resolutions use the with-reference tier.'
              )
        )
      }
      if (profile.maxRefVideoTotalSec) {
        notes.push(
          `${t('Total reference video duration')}: ≤ ${profile.maxRefVideoTotalSec} s`
        )
      }
      if (profile.refCapMode) {
        notes.push(
          `${t('Billable input duration')}: ≤ ${profile.refCapMode === 'min_15_output' ? 'min(15 s, duration)' : 'duration'}`
        )
      }
    }
    if (profile.firstFrameOnly) {
      notes.push(t('Only one first frame is accepted.'))
    }
    if (klingMulti) {
      notes.push(
        t(
          'Refer to images in upload order using @Image1 through @Image9. The gateway sets mode=m2v even for one or two images.'
        ),
        t('Do not mix frame inputs with reference media.')
      )
    }
    if (profile.exclusiveFrames && frames && refs) {
      notes.push(t('Do not mix frame inputs with reference media.'))
    }
    if (profile.disallowFirstFrameWithRefs && img) {
      notes.push(t('Do not combine a first frame with reference images.'))
    }
    if (profile.audioNeedsVisual && aud) {
      notes.push(t('Audio requires an image or video.'))
    }
    if (profile.requiresPublicVideoAudioUrls && (vid || aud)) {
      notes.push(t('Use public HTTP(S) URLs for video and audio.'))
    }
    if (profile.maxTotalImages) {
      notes.push(`${t('Images including frames')}: ≤ ${profile.maxTotalImages}`)
    }
    if (profile.maxVideoAudioReferences !== undefined) {
      notes.push(
        `reference_videos + reference_audios ≤ ${profile.maxVideoAudioReferences}`
      )
    }
    if (profile.maxTotalMedia) {
      notes.push(`${t('Total media items')}: ≤ ${profile.maxTotalMedia}`)
    }
    if (profile.requiresMediaForHighRes?.length) {
      notes.push(
        `${profile.requiresMediaForHighRes.join(' / ')}: ${t('At least one reference is required.')}`
      )
    }
    if (profile.withVideo && vid) {
      const limits = getEffectiveVideoMediaCaps(profile, params, true)
      notes.push(
        `${t('With reference video')}: reference_images ≤ ${limits.refImages}, reference_videos ≤ ${limits.refVideos}, reference_audios ≤ ${limits.refAudios}`
      )
    }
    if (
      family === 'gemini-omni' ||
      (family === 'minimax-h3' && !profile.h3Templates)
    ) {
      notes.push(t('Images beyond the first five cost extra.'))
    }
    if (profile.h3Templates) {
      rows.push([
        'mode',
        'standard / wushu / atmosphere / dialogue',
        defaults('standard'),
      ])
      const short = getEffectiveVideoMediaCaps(profile, { duration: 15 }, false)
      const long = getEffectiveVideoMediaCaps(profile, { duration: 20 }, false)
      const action = getEffectiveVideoMediaCaps(
        profile,
        { duration: 15, h3Template: 'wushu' },
        false
      )
      const dialogue = getEffectiveVideoMediaCaps(
        profile,
        { duration: 15, h3Template: 'dialogue' },
        false
      )
      if (profile.maxDuration > 15) {
        notes.push(
          t(
            'For 20 or 30 seconds, separate two prompt sections with ------- on its own line.'
          )
        )
      }
      if (refs) {
        notes.push(
          `standard: 2–15 s ≤ ${short.refImages} ${t('Images')}; 20 / 30 s ≤ ${long.refImages} ${t('Images')}`,
          `wushu / atmosphere: 2–15 s · 16:9 · ≤ ${action.refImages} ${t('Images')}`,
          `dialogue: 2–15 s · 16:9 · reference_images ≤ ${dialogue.refImages}, reference_audios ≤ ${dialogue.refAudios}, reference_videos = ${dialogue.refVideos}`
        )
      }
    }
  } else if (extension) {
    notes.push(t('The source video uses one video slot. Additional limits:'))
    for (const engine of profile.toolEngines ?? []) {
      const limits = getEffectiveVideoMediaCaps(
        profile,
        { ...params, toolEngine: engine },
        true
      )
      notes.push(
        `${engine}: reference_images ≤ ${limits.refImages}, reference_videos ≤ ${Math.max(0, limits.refVideos - 1)}, reference_audios ≤ ${limits.refAudios}`
      )
    }
  }
  return { payload, rows, notes }
}

export function videoSnippets(
  payload: Record<string, unknown>,
  url: string,
  compact = false,
  geminiNative = false
) {
  const auth = geminiNative ? 'x-goog-api-key' : 'Authorization'
  const prefix = geminiNative ? '' : 'Bearer '
  const json = JSON.stringify(payload, null, compact ? 0 : 2)
  const body = json.replaceAll("'", "'\\''")
  const python = JSON.stringify(payload, null, 2)
    .replaceAll(': true', ': True')
    .replaceAll(': false', ': False')
  return {
    json,
    curl: `curl '${url}' \\\n  -H "${auth}: ${prefix}$MAGIROUTER_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '${body}'`,
    python: `import os, requests\n\nres = requests.post(\n    "${url}",\n    headers={"${auth}": "${prefix}" + os.environ["MAGIROUTER_API_KEY"]},\n    json=${python},\n)\nprint(res.json())`,
    node: `const res = await fetch('${url}', {\n  method: 'POST',\n  headers: { '${auth}': \`${prefix}\${process.env.MAGIROUTER_API_KEY}\`, 'Content-Type': 'application/json' },\n  body: JSON.stringify(${json}),\n})\nconsole.log(await res.json())`,
  }
}
