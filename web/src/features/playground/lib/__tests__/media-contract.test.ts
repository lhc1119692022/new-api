import { expect, it } from 'vitest'

import { supportsStudioTask } from '@/features/creation/presets'
import { withGroupPricing } from '@/features/pricing/lib/group-pricing'
import type { PricingModel } from '@/features/pricing/types'
import type { ModelVariant } from '@/lib/model-contract'
import { getModelCategories } from '@/lib/model-task-capabilities'

import {
  buildImageRequestPayload,
  createDefaultImageParams,
  getActiveImageSize,
  resolveImageModelProfile,
  resolveRequestedImageSize,
  syncImageParamsFromJson,
} from '../image-model-params'
import { resolveImageRoute } from '../image-routing'
import { mediaContractError, mediaVariantModel } from '../media-contract'
import { resolveContractChat } from '../streaming/protocol'
import {
  buildVideoRequestPayload,
  createDefaultVideoParams,
  extractVideoMediaFromPayload,
  getEffectiveVideoRatios,
  getEffectiveVideoResolutions,
  orbisVideoParameterError,
  resolveVideoModelProfile,
  syncVideoParamsFromJson,
  validateVideoParams,
} from '../video-model-params'

const small: ModelVariant = {
  group: 'small',
  category: 'video',
  protocol: 'video-api',
  endpoints: ['openai-video'],
  video_profile: 'flat-media',
  capabilities: {
    modes: ['text'],
    durations: [8, 4],
    resolutions: ['720p'],
    aspect_ratios: ['16:9'],
    max_images: 0,
    max_videos: 0,
    max_audios: 0,
    native_audio: false,
    camera_fixed: false,
    smart_duration: false,
    prompt_extend: false,
  },
}
const large: ModelVariant = {
  ...small,
  capabilities: {
    modes: ['reference'],
    durations: [5],
    resolutions: ['1080p'],
    aspect_ratios: ['1:1'],
    max_images: 2,
    max_videos: 1,
    max_audios: 1,
    max_references: 2,
    native_audio: true,
  },
}
const image: ModelVariant = {
  group: 'images',
  category: 'image',
  protocol: 'google-images',
  endpoints: ['gemini'],
  capabilities: { aspect_ratios: ['9:16'], resolutions: ['2K'], max_images: 0 },
}
const model: PricingModel = {
  id: 1,
  model_name: 'alias',
  enable_groups: ['small', 'images'],
  quota_type: 0,
  model_ratio: 1,
  completion_ratio: 1,
  model_contract: { version: 'v1', variants: [small, large, image] },
}

it('uses only the selected group for categories, endpoints and image defaults without mutating the shared catalog', () => {
  const scoped = withGroupPricing(model, 'images')
  expect(getModelCategories(scoped)).toEqual(['image'])
  expect(scoped.supported_endpoint_types).toEqual(['gemini'])
  expect(supportsStudioTask(scoped, 'video')).toBe(false)
  expect(supportsStudioTask(scoped, 'image', 'edit')).toBe(false)
  expect(getModelCategories(withGroupPricing(model, 'missing'))).toEqual([])
  const profile = resolveImageModelProfile('alias', 'images', image)
  expect(profile.maxReferences).toBe(0)
  expect(profile.isGeminiImage).toBe(true)
  expect(createDefaultImageParams(profile)).toMatchObject({
    sizeTier: '2K',
    aspectRatio: '9:16',
  })
  expect(getModelCategories(model)).toEqual(['image', 'video'])
})

it('uses only declared image thinking levels on native and compatible routes', () => {
  const compatible: ModelVariant = {
    ...image,
    protocol: 'openai-images',
    endpoints: ['image-generation'],
  }
  expect(
    resolveImageModelProfile('gemini-nano-banana-3', 'images', compatible)
      .thinkingLevelOptions
  ).toEqual([])
  for (const route of [image, compatible]) {
    const variant = {
      ...route,
      capabilities: {
        ...route.capabilities,
        efforts: ['minimal', 'high'],
        default_effort: 'high',
      },
    }
    const profile = resolveImageModelProfile('alias', 'images', variant)
    expect(profile.thinkingLevelOptions).toEqual(['minimal', 'high'])
    const params = createDefaultImageParams(profile)
    const payload = buildImageRequestPayload({
      model: 'alias',
      profile,
      params,
      prompt: 'A vase',
      references: [],
      useGeminiNative: route === image,
    })
    if (route === image) {
      expect(payload).toMatchObject({
        generationConfig: { thinkingConfig: { thinkingLevel: 'high' } },
      })
    } else {
      expect(payload.thinking_level).toBe('high')
    }
    const videoProfile = resolveVideoModelProfile(model)
    expect(
      mediaContractError({
        variant,
        imageProfile: profile,
        image: params,
        imageReferences: 0,
        videoProfile,
        video: createDefaultVideoParams(videoProfile),
        videoMedia: [],
        edited: { thinking_level: 'medium' },
      })
    ).toBe('efforts')
  }
})

it.each([
  'gpt-image-2.6-flare',
  'seedream-5.5',
  'flux-3-image',
  'nano-banana-3',
])(
  'round-trips all declared thinking levels on the compatible %s form',
  (name) => {
    const efforts = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
    const form = imageForm(name, {
      ...compatible,
      capabilities: { efforts, default_effort: 'xhigh' },
    })
    expect(form.imageProfile.thinkingLevelOptions).toEqual(efforts)
    expect(form.image.thinkingLevel).toBe('xhigh')
    for (const thinking_level of efforts) {
      const params = syncImageParamsFromJson(
        { thinking_level },
        form.imageProfile,
        form.image
      )
      const payload = buildImageRequestPayload({
        model: name,
        prompt: 'Lamp',
        profile: form.imageProfile,
        params,
        references: [],
        useGeminiNative: false,
      })
      expect(payload.thinking_level).toBe(thinking_level)
      expect(mediaContractError({ ...form, edited: payload })).toBeUndefined()
    }
  }
)

it.each([undefined, 'auto', '2K'])(
  'encodes an explicit landscape preset as pixels when the requested tier is %s',
  (imageSize) => {
    const name = 'gpt-image-2.6-flare'
    const form = imageForm(name, {
      ...compatible,
      capabilities: {
        resolutions: ['auto', '1K', '2K'],
        aspect_ratios: ['1:1', '4:3'],
      },
    })
    const profile = form.imageProfile
    const params = createDefaultImageParams(profile, {
      imageSize,
      aspectRatio: '4:3',
    })
    const payload = buildImageRequestPayload({
      model: name,
      prompt: 'Lamp',
      references: [],
      profile,
      params,
    })
    expect(params.aspectRatio).toBe('4:3')
    expect(payload.size).toBe(imageSize === '2K' ? '2048x1536' : '1152x864')
    expect(mediaContractError({ ...form, image: params })).toBeUndefined()
    expect(mediaContractError({ ...form, edited: payload })).toBeUndefined()
    expect(getActiveImageSize(profile, form.image)).toBe('auto')
  }
)

it('keeps the 1K tier on Seedream 4.0 but not 4.5 or its upstream alias', () => {
  expect(resolveImageModelProfile('seedream-4.0').resolutionTiers).toContain(
    '1K'
  )
  for (const name of ['seedream-4.5', 'doubao-seedream-4-5-251128']) {
    const profile = resolveImageModelProfile(name)
    expect(profile.sizeSpec.resolutionTiers).toEqual(['2K', '4K'])
    expect(profile.pixelRange?.minPixels).toBe(3686400)
  }
})

it('removes unsupported Gemini-only controls on compatible and text-only image routes', () => {
  const native = imageForm('nano-banana-3', image).imageProfile
  const profile = imageForm('nano-banana-3', compatible).imageProfile
  expect(native.geminiImageTaskOptions).not.toContain('upscale')
  expect(native.supportsWebSearch).toBe(true)
  expect(profile.geminiImageTaskOptions).toEqual([])
  expect(profile.supportsWebSearch).toBe(false)
  expect(profile.supportsImageSearch).toBe(false)
  expect(profile.backgroundOptions).toEqual([])
})

it('defaults the image encoder to the selected protocol even without thinking levels', () => {
  const name = 'nano-banana-3'
  const form = imageForm(name, {
    ...compatible,
    capabilities: { resolutions: ['2K'], aspect_ratios: ['16:9'] },
  })
  const payload = buildImageRequestPayload({
    model: name,
    prompt: 'Photo',
    references: [],
    profile: form.imageProfile,
    params: form.image,
  })
  expect(payload).toMatchObject({
    model: name,
    resolution: '2K',
    aspect_ratio: '16:9',
  })
  expect(payload).not.toHaveProperty('contents')
  expect(payload).not.toHaveProperty('thinking_level')
})

it('sends only supported Kolors defaults and respects the group reference limit', () => {
  for (const max_images of [0, 10]) {
    const name = 'kolors-4-0'
    const form = imageForm(name, {
      ...compatible,
      capabilities: { max_images },
    })
    const profile = form.imageProfile
    const references = max_images ? ['https://example.test/photo.png'] : []
    const params = createDefaultImageParams(profile, { imageCount: 4 }, 'async')
    const payload = buildImageRequestPayload({
      model: name,
      prompt: 'Lamp',
      profile,
      params,
      references,
    })
    expect(payload).toEqual({
      model: name,
      prompt: 'Lamp',
      n: 1,
      resolution: '2K',
      output_format: 'png',
      ...(max_images ? { image: references[0] } : {}),
    })
    expect(profile.maxReferences).toBe(max_images)
    expect(mediaContractError({ ...form, edited: payload })).toBeUndefined()
  }
})

it('checks raw Kolors references without restricting ordinary inline image routes', () => {
  const route = { ...compatible, capabilities: { max_images: 10 } }
  const form = imageForm('kolors-4-0', route)
  const image = 'https://cdn.example/ref.png?thumb=1'
  const inline = 'data:image/png;base64,AAAA'
  for (const edited of [{ image }, { image: [image] }, { images: [image] }]) {
    expect(mediaContractError({ ...form, edited })).toBeUndefined()
  }
  for (const edited of [
    { image: inline },
    { image: 'http://cdn.example/ref.png' },
    { images: [image, 'https://127.0.0.1/ref.png'] },
    { image: ['https://cdn.local/ref.png'] },
    { images: [{ image_url: image }] },
    { image, images: [image] },
    { input_images: [inline] },
    { reference_images: [inline] },
  ]) {
    expect(mediaContractError({ ...form, edited })).toBeDefined()
  }
  expect(
    mediaContractError({
      ...imageForm('seedream-5.5', route),
      edited: { image: inline },
    })
  ).toBeUndefined()
})

it('does not silently replace a declared image ratio with a default pixel preset on a new alias', () => {
  const profile = resolveImageModelProfile('alias', 'images', {
    ...image,
    protocol: 'openai-images',
    endpoints: ['image-generation'],
  })
  const payload = buildImageRequestPayload({
    model: 'alias',
    profile,
    params: createDefaultImageParams(profile),
    prompt: 'A vase',
    references: [],
  })
  expect(payload).toMatchObject({ resolution: '2K', aspect_ratio: '9:16' })
  expect(payload).not.toHaveProperty('size')
})

const compatible: ModelVariant = {
  ...image,
  protocol: 'openai-images',
  endpoints: ['image-generation'],
  capabilities: {
    aspect_ratios: ['1:1', '16:9', '9:16'],
    resolutions: ['512px', '1K', '1.5K', '2K', '3K', '4K', '8K'],
    efforts: ['minimal', 'high'],
    max_images: 2,
  },
}

function imageForm(name: string, variant: ModelVariant) {
  const imageProfile = resolveImageModelProfile(name, variant.group, variant)
  const videoProfile = resolveVideoModelProfile()
  return {
    variant,
    model: { ...model, model_name: name },
    imageProfile,
    image: createDefaultImageParams(imageProfile),
    imageReferences: 0,
    videoProfile,
    video: createDefaultVideoParams(videoProfile),
    videoMedia: [],
  }
}

it.each(['gpt-image-1', 'gpt-image-1-mini', 'gpt-image-1.5', 'dall-e-3'])(
  'allows prompt-only JSON edits for %s but not unlisted pixel sizes',
  (name) => {
    const ratios =
      name === 'dall-e-3' ? ['1:1', '16:9', '9:16'] : ['1:1', '3:2', '2:3']
    const form = imageForm(name, {
      ...compatible,
      capabilities: { aspect_ratios: ratios },
    })
    for (const preset of form.imageProfile.sizePresets) {
      const params = createDefaultImageParams(form.imageProfile, {
        imageSize: preset.value,
      })
      const payload = buildImageRequestPayload({
        model: name,
        prompt: 'Lake',
        references: [],
        profile: form.imageProfile,
        params,
      })
      expect(payload.size).toBe(preset.value)
      expect(
        mediaContractError({
          ...form,
          edited: { ...payload, prompt: 'Mountain' },
        })
      ).toBeUndefined()
    }
    expect(mediaContractError({ ...form, edited: { size: '1024x1088' } })).toBe(
      'size'
    )
  }
)

it('routes inline references to the only declared endpoint even with edit keywords', () => {
  for (const endpoints of [
    ['image-generation'],
    ['/v1/images/generations'],
    ['image-edits'],
  ]) {
    const profile = resolveImageModelProfile('gpt-image-2.5-flare', 'images', {
      ...compatible,
      endpoints,
    })
    const route = resolveImageRoute({
      referenceCount: 1,
      prompt: 'remove background',
      alwaysUseGenerationsWithReferences:
        profile.referenceRoutingMode === 'always-generations',
      alwaysUseEditsWithReferences:
        profile.referenceRoutingMode === 'always-edits',
    })
    expect(route.endpoint).toBe(
      endpoints.includes('image-edits')
        ? '/v1/images/edits'
        : '/v1/images/generations'
    )
  }
})

it('keeps bounded, explicitly supported custom pixels alongside tiers and honors an administrator denial', () => {
  for (const custom_pixels of [true, false]) {
    const form = imageForm('gpt-image-2.5-flare', {
      ...compatible,
      capabilities: {
        aspect_ratios: ['1:1'],
        resolutions: ['auto', '1K', '2K', '4K'],
        custom_pixels,
      },
    })
    const profile = form.imageProfile
    const values = createDefaultImageParams(profile, { imageSize: '1440x1440' })
    expect(getActiveImageSize(profile, values)).toBe(
      custom_pixels ? '1440x1440' : 'auto'
    )
    expect(mediaContractError({ ...form, edited: { size: '1440x1440' } })).toBe(
      custom_pixels ? undefined : 'size'
    )
    for (const size of ['1441x1440', '4096x1024', '16x16']) {
      expect(mediaContractError({ ...form, edited: { size } })).toBe('size')
    }
  }
})

it('restores all declared compatible image tiers, ratio and thinking level after JSON edits', () => {
  const form = imageForm('alias', compatible)
  const profile = form.imageProfile
  for (const resolution of compatible.capabilities.resolutions ?? []) {
    const edited = { resolution, aspect_ratio: '9:16', thinking_level: 'high' }
    expect(mediaContractError({ ...form, edited })).toBeUndefined()
    const params = syncImageParamsFromJson(edited, profile, form.image)
    const roundtrip = buildImageRequestPayload({
      model: 'alias',
      prompt: 'Lamp',
      references: [],
      profile,
      params,
    })
    expect(roundtrip).toMatchObject(edited)
    expect(roundtrip).not.toHaveProperty('size')
  }
  expect(mediaContractError({ ...form, edited: { resolution: '6K' } })).toBe(
    'resolution'
  )
})

it('imports the native 512 image size as the declared 512px tier only on authorized native routes', () => {
  const name = 'gemini-nano-banana-2'
  const form = imageForm(name, {
    ...image,
    capabilities: compatible.capabilities,
  })
  const profile = form.imageProfile
  const params = createDefaultImageParams(profile, { imageSize: '2K' })
  for (const edited of [
    { generationConfig: { imageConfig: { imageSize: '512' } } },
    { generation_config: { image_config: { image_size: '512' } } },
  ]) {
    expect(mediaContractError({ ...form, edited })).toBeUndefined()
    const restored = syncImageParamsFromJson(edited, profile, params)
    expect(restored.sizeTier).toBe('512px')
    expect(
      buildImageRequestPayload({
        model: name,
        profile,
        params: restored,
        prompt: 'A vase',
        references: [],
        useGeminiNative: true,
      })
    ).toMatchObject({
      generationConfig: { imageConfig: { imageSize: '512px' } },
    })
    expect(
      resolveRequestedImageSize({
        payload: edited,
        profile,
        params,
        autoLabel: 'auto',
      }).requestedLabel
    ).toBe('512px · auto')
    expect(mediaContractError({ ...imageForm(name, image), edited })).toBe(
      'resolution'
    )
  }
  expect(
    mediaContractError({
      ...imageForm(name, compatible),
      edited: { resolution: '512' },
    })
  ).toBe('resolution')
})

it('uses the seven declared tiers on native, compatible and pixel routes without sending a different tier', () => {
  const variants = [
    compatible,
    { ...image, capabilities: compatible.capabilities },
  ]
  for (const variant of variants) {
    const native = variant.protocol === 'google-images'
    const name = 'gemini-nano-banana-3'
    const profile = resolveImageModelProfile(name, variant.group, variant)
    expect(profile.resolutionTiers).toEqual(compatible.capabilities.resolutions)
    for (const tier of profile.resolutionTiers) {
      const params = createDefaultImageParams(profile, {
        imageSize: tier,
        aspectRatio: '9:16',
      })
      const payload = buildImageRequestPayload({
        model: name,
        prompt: 'A scene',
        references: [],
        profile,
        params,
        useGeminiNative: native,
      })
      if (native) {
        expect(payload).toMatchObject({
          generationConfig: {
            imageConfig: { imageSize: tier, aspectRatio: '9:16' },
          },
        })
      } else {
        expect(payload).toMatchObject({
          resolution: tier,
          aspect_ratio: '9:16',
        })
      }
    }
  }
  const profile = resolveImageModelProfile('seedream-5.5', 'images', {
    ...compatible,
    capabilities: { resolutions: ['1.5K'], aspect_ratios: ['4:3'] },
  })
  expect(profile.resolutionTiers).toEqual(['1.5K'])
  const payload = buildImageRequestPayload({
    model: 'seedream-5.5',
    prompt: 'A vase',
    references: [],
    profile,
    params: createDefaultImageParams(profile),
  })
  expect(payload.size).toBe('1792x1344')
})

it('rejects conflicting Seedream JSON sizes and accepts rounded lookup-table ratios', () => {
  const form = imageForm('seedream-5.5', {
    ...compatible,
    capabilities: { custom_pixels: true, aspect_ratios: ['16:9', '4:3'] },
  })
  expect(
    mediaContractError({
      ...form,
      edited: { size: '2304x2304', aspect_ratio: '4:3' },
    })
  ).toBe('aspect_ratio')
  expect(
    mediaContractError({
      ...form,
      edited: { size: '1424x800', aspect_ratio: '16:9' },
    })
  ).toBeUndefined()
})

it('never offers an unencodable pixel tier that would send a different size or revive a denied preset', () => {
  const form = imageForm('seedream-5.5', {
    ...compatible,
    capabilities: { resolutions: ['8K', '1.5K'], aspect_ratios: ['4:3'] },
  })
  expect(form.imageProfile.resolutionTiers).toEqual(['1.5K'])
  expect(mediaContractError({ ...form, edited: { size: '8K' } })).toBe('size')
  const discrete = imageForm('gpt-image-1', {
    ...compatible,
    capabilities: { resolutions: ['1024x1024'] },
  })
  expect(discrete.imageProfile.sizePresets.map(({ value }) => value)).toEqual([
    '1024x1024',
  ])
  expect(
    mediaContractError({ ...discrete, edited: { size: '1536x1024' } })
  ).toBe('size')
  expect(
    mediaContractError({ ...discrete, edited: { size: '1024x1024' } })
  ).toBeUndefined()
})

it('rejects a mixed combination, including in the JSON editor, when no individual route accepts it', () => {
  const videoProfile = resolveVideoModelProfile(mediaVariantModel(model, small))
  expect(videoProfile).toMatchObject({
    modes: ['t2v'],
    allowedDurations: [4, 8],
    resolutions: ['720p'],
    supportsAudio: false,
    supportsCameraFixed: false,
    protocol: 'relay-video',
  })
  const imageProfile = resolveImageModelProfile('alias')
  const form = {
    model,
    variant: small,
    imageProfile,
    image: createDefaultImageParams(imageProfile),
    imageReferences: 0,
    videoProfile,
    video: createDefaultVideoParams(videoProfile),
    videoMedia: [],
  }
  expect(mediaContractError(form)).toBeUndefined()
  expect(
    mediaContractError({
      ...form,
      edited: { model: 'alias', duration: 5, resolution: '720p' },
    })
  ).toBe('duration')
  expect(
    mediaContractError({
      ...form,
      edited: { model: 'alias', duration: 4, generate_audio: true },
    })
  ).toBe('native_audio')
  expect(mediaContractError({ ...form, edited: { duration: -1 } })).toBe(
    'smart_duration'
  )
  expect(mediaContractError({ ...form, edited: { prompt_extend: true } })).toBe(
    'prompt_extend'
  )
  const variant = large
  const refs = resolveVideoModelProfile(mediaVariantModel(model, variant))
  expect(refs).toMatchObject({
    modes: ['ref2v'],
    resolutions: ['1080p'],
    mediaCaps: { refVideos: 1, refAudios: 1 },
  })
  const twoImages = {
    reference_images: ['a', 'b'],
    duration: 5,
    resolution: '1080p',
  }
  expect(
    mediaContractError({
      ...form,
      variant,
      videoProfile: refs,
      edited: twoImages,
    })
  ).toBeUndefined()
  expect(
    mediaContractError({
      ...form,
      variant,
      videoProfile: refs,
      edited: { ...twoImages, reference_videos: ['c'] },
    })
  ).toBe('max_references')
})

function videoForm(name: string, variant: ModelVariant) {
  const form = imageForm(name, compatible)
  const videoProfile = resolveVideoModelProfile(
    mediaVariantModel(form.model, variant)
  )
  return {
    ...form,
    variant,
    videoProfile,
    video: createDefaultVideoParams(videoProfile),
  }
}

it('counts video and audio slots together without including reference images', () => {
  const form = videoForm('happywan-按条', {
    ...small,
    capabilities: {
      modes: ['reference'],
      max_images: 50,
      max_videos: 10,
      max_audios: 10,
      max_references: 50,
      max_video_audio_references: 10,
    },
  })
  const urls = (count: number, ext: string) =>
    Array.from({ length: count }, (_, i) => `https://cdn.example/${i}.${ext}`)
  for (const audios of [4, 5]) {
    const edited = {
      prompt: 'Pan',
      reference_images: urls(2, 'png'),
      reference_videos: urls(6, 'mp4'),
      reference_audios: urls(audios, 'mp3'),
    }
    const videoMedia = extractVideoMediaFromPayload(edited, form.videoProfile)
    const error = audios === 5 ? 'max_video_audio_references' : undefined
    expect(mediaContractError({ ...form, edited })).toBe(error)
    expect(mediaContractError({ ...form, videoMedia })).toBe(error)
  }
})

it('does not add a ratio to locked video requests, including aliases and edited JSON', () => {
  const variant: ModelVariant = {
    ...small,
    video_profile: 'subject-reference',
    ratio_locked: true,
    capabilities: {
      modes: ['text'],
      resolutions: ['768p'],
      durations: [6],
    },
  }
  const form = videoForm('MiniMax-H3', variant)
  expect(getEffectiveVideoRatios(form.videoProfile, form.video)).toEqual([])
  expect(mediaContractError(form)).toBeUndefined()
  const payload = buildVideoRequestPayload({
    profile: form.videoProfile,
    model: 'MiniMax-H3',
    params: form.video,
    prompt: 'pan',
    media: [],
  })
  expect(payload).not.toHaveProperty('metadata.ratio')
  expect(
    mediaContractError({
      ...form,
      edited: { prompt: 'pan', aspect_ratio: '16:9' },
    })
  ).toBe('aspect_ratio')
})

it.each(['kling-4.5-样片-16s-按条', 'seedance-2-6-flash-速享'])(
  'omits only a locked flat-media frame ratio on %s',
  (name) => {
    for (const locked of [true, false]) {
      const form = videoForm(name, {
        ...small,
        ratio_locked: locked,
        capabilities: {
          modes: ['image'],
          max_images: 1,
          durations: [name.startsWith('kling') ? 16 : 8],
          native_audio: false,
          aspect_ratios: locked ? undefined : ['16:9'],
        },
      })
      const media = [{ ...portrait, role: 'first_frame' as const }]
      const edited = buildVideoRequestPayload({
        model: name,
        profile: form.videoProfile,
        params: form.video,
        prompt: 'Pan',
        media,
      })
      expect(edited.first_frame_url).toBe(portrait.url)
      expect(edited.aspect_ratio).toBe(locked ? undefined : '16:9')
      expect(mediaContractError({ ...form, edited })).toBeUndefined()
      expect(
        mediaContractError({
          ...form,
          edited: { ...edited, aspect_ratio: '16:9' },
        })
      ).toBe(locked ? 'aspect_ratio' : undefined)
    }
  }
)

it.each(['gemini-omni-1.2-flash', 'video-alias'])(
  'preserves Omni form roles but requires 3–4 unambiguous inline references on %s',
  (name) => {
    const variant = {
      ...small,
      video_profile: 'inline-frame-audio',
      capabilities: {
        modes: ['text', 'image', 'reference'],
        durations: [8, 11],
        max_images: 4,
        native_audio: false,
      },
    }
    const form = videoForm(name, variant)
    const profile = form.videoProfile
    const params = createDefaultVideoParams(profile, {
      videoTask: 'ref2v',
      duration: 11,
    })
    for (const count of [1, 2, 3, 4]) {
      const media = Array.from({ length: count }, (_, index) => ({
        id: String(index),
        role: 'reference_image' as const,
        url: `data:image/png;base64,iVBORw0KGgo${index}`,
      }))
      const payload = buildVideoRequestPayload({
        model: name,
        profile,
        params,
        prompt: 'Pan',
        media,
      })
      expect(payload.images).toEqual(media.map((item) => item.url))
      // 回填保留用户的槽位选择，但原生协议只会将一、两张图解释成帧。
      const error = count < 3 ? 'min_images' : undefined
      expect(
        mediaContractError({ ...form, video: params, videoMedia: media })
      ).toBe(error)
      expect(
        mediaContractError({ ...form, video: params, edited: payload })
      ).toBe(error)
      expect(
        validateVideoParams({ profile, params, media, prompt: 'Pan' }).valid
      ).toBe(count >= 3)
      expect(syncVideoParamsFromJson(payload, profile, params).videoTask).toBe(
        'ref2v'
      )
    }
    const frames = videoForm(name, {
      ...variant,
      capabilities: {
        ...variant.capabilities,
        modes: ['frames'],
        durations: [8],
      },
    })
    const edited = { images: ['start', 'end'], seconds: 8 }
    expect(
      extractVideoMediaFromPayload(edited, profile).map(({ role }) => role)
    ).toEqual(['reference_image', 'reference_image'])
    expect(
      extractVideoMediaFromPayload(edited, frames.videoProfile).map(
        ({ role }) => role
      )
    ).toEqual(['first_frame', 'last_frame'])
    expect(mediaContractError({ ...frames, edited })).toBeUndefined()
    expect(
      mediaContractError({
        ...frames,
        edited: { ...edited, images: ['start'] },
      })
    ).toBeDefined()
  }
)

it('keeps two ordinary Holo references valid at eleven seconds', () => {
  const form = videoForm('gemini-omni-1.2', {
    ...large,
    video_profile: 'flat-media',
    capabilities: { modes: ['reference'], durations: [11], max_images: 7 },
  })
  const media = [
    portrait,
    { ...portrait, id: 'other', url: 'https://cdn.example/other.png' },
  ]
  const edited = buildVideoRequestPayload({
    profile: form.videoProfile,
    model: form.model.model_name,
    params: form.video,
    prompt: 'Pan',
    media,
  })
  expect(edited.reference_images).toEqual(media.map((item) => item.url))
  expect(mediaContractError({ ...form, edited })).toBeUndefined()
})

it('checks raw Omni Edit fields before extracting or deduplicating media', () => {
  const model = 'gemini-omni-1.2-edit'
  const form = videoForm(model, {
    ...large,
    video_profile: 'flat-media',
    capabilities: { modes: ['reference'], max_videos: 1, max_images: 5 },
  })
  const source = 'https://cdn.example/source.mp4?version=2'
  const image = 'https://cdn.example/ref.png'
  const base = { model, prompt: 'Pan' }
  for (const fields of [
    { input_video: source, mode: 'edit', image },
    { reference_videos: [source], images: [{ image_url: image }] },
    { input_video: source, size: '1080x1920', video_resolution: '1080p' },
  ]) {
    const edited = { ...base, ...fields }
    expect(orbisVideoParameterError(edited, form.videoProfile)).toBeUndefined()
    expect(mediaContractError({ ...form, edited })).toBeUndefined()
  }
  for (const fields of [
    { reference_videos: [source, source] },
    { reference_videos: source },
    { input_video: [source] },
    { input_video: { url: source } },
    { input_video: source, reference_videos: [source] },
    { video_url: source },
    { input_video: source, mode: 't2v' },
    { input_video: source, model: 'gemini-omni-1.2' },
    { input_video: source, duration: 5 },
    { input_video: source, seconds: 5 },
    { input_video: source, reference_images: Array(6).fill(image) },
    { input_video: source, first_frame_url: image },
    { input_video: source, images: [image], image },
    { input_video: source, size: '1080x1920', resolution: '720p' },
  ]) {
    const edited = { ...base, ...fields }
    expect(
      orbisVideoParameterError(edited, form.videoProfile),
      JSON.stringify(fields)
    ).toBeDefined()
    expect(mediaContractError({ ...form, edited })).toBeDefined()
  }
})

const speech: ModelVariant = {
  ...large,
  duration_source: 'audio',
  video_profile: 'multishot',
  capabilities: {
    modes: ['reference'],
    resolutions: ['480p', '720p'],
    min_images: 1,
    max_images: 1,
    max_videos: 0,
    min_audios: 1,
    max_audios: 1,
    native_audio: false,
  },
}
const portrait = {
  id: 'image',
  role: 'reference_image' as const,
  url: 'https://example.test/face.jpg',
}
const voice = {
  id: 'audio',
  role: 'reference_audio' as const,
  url: 'https://example.test/voice.mp3',
}

it.each(['wan2.2-s2v', 'wan2.2-t2v-plus', 'alias'])(
  'preserves the speech pair on %s and rejects either missing input in the form and JSON',
  (name) => {
    const form = videoForm(name, speech)
    const profile = form.videoProfile
    const params = form.video
    const media = [portrait, voice]
    const input = { profile, params, media, prompt: '' }
    expect(validateVideoParams(input).valid).toBe(true)
    const payload = buildVideoRequestPayload({ ...input, model: name })
    expect(payload).toMatchObject({
      image_url: portrait.url,
      audio_url: voice.url,
    })
    expect(payload).not.toHaveProperty('duration')
    expect(payload).not.toHaveProperty('ratio')
    expect(payload).not.toHaveProperty('audio')
    expect(extractVideoMediaFromPayload(payload, profile)).toMatchObject([
      { role: portrait.role, url: portrait.url },
      { role: voice.role, url: voice.url },
    ])
    expect(mediaContractError({ ...form, videoMedia: media })).toBeUndefined()
    expect(mediaContractError({ ...form, edited: payload })).toBeUndefined()
    for (const [only, key, error] of [
      [portrait, 'audio_url', 'min_audios'],
      [voice, 'image_url', 'min_images'],
    ] as const) {
      expect(validateVideoParams({ ...input, media: [only] }).valid).toBe(false)
      expect(mediaContractError({ ...form, videoMedia: [only] })).toBe(error)
      expect(
        mediaContractError({ ...form, edited: { ...payload, [key]: '' } })
      ).toBe(error)
    }
  }
)

it('counts minimum reference slots independently without treating frames or generated audio as inputs', () => {
  const form = videoForm('alias', {
    ...large,
    capabilities: {
      ...large.capabilities,
      min_images: 2,
      min_audios: 1,
      max_references: 3,
    },
  })
  const pair = { reference_images: ['a', 'b'], reference_audios: ['sound'] }
  const mixed = videoForm('alias', {
    ...large,
    capabilities: { modes: ['text', 'reference'], min_audios: 1 },
  })
  expect(
    validateVideoParams({
      profile: mixed.videoProfile,
      params: { ...mixed.video, videoTask: 't2v' },
      prompt: 'Pan',
      media: [voice],
    }).valid
  ).toBe(false)
  expect(mediaContractError({ ...form, edited: pair })).toBeUndefined()
  expect(
    mediaContractError({
      ...form,
      edited: { ...pair, reference_images: ['a'], first_frame_url: 'b' },
    })
  ).toBe('min_images')
  expect(
    mediaContractError({
      ...form,
      edited: { reference_images: ['a', 'b'], generate_audio: true },
    })
  ).toBe('min_audios')
})

it.each(['happywan-特惠', 'happywan-prime-特惠', 'alias'])(
  'defaults %s to mandatory generated audio and rejects explicit false without requiring driving audio',
  (name) => {
    const form = videoForm(name, {
      ...small,
      video_profile: 'flat-media-duration',
      capabilities: {
        modes: ['text'],
        native_audio: true,
        audio_required: true,
      },
    })
    const profile = form.videoProfile
    const params = form.video
    const input = { profile, params, media: [], prompt: 'Pan' }
    expect(profile.audioRequired).toBe(true)
    expect(params.nativeAudio).toBe(true)
    expect(mediaContractError(form)).toBeUndefined()
    expect(
      buildVideoRequestPayload({ ...input, model: name }).generate_audio
    ).toBe(true)
    const muted = { ...params, nativeAudio: false }
    expect(validateVideoParams({ ...input, params: muted }).valid).toBe(false)
    expect(mediaContractError({ ...form, video: muted })).toBe('audio_required')
    expect(
      syncVideoParamsFromJson({ prompt: 'Pan' }, profile, muted).nativeAudio
    ).toBe(true)
    expect(
      mediaContractError({ ...form, edited: { prompt: 'Pan' } })
    ).toBeUndefined()
    expect(
      mediaContractError({ ...form, edited: { generate_audio: true } })
    ).toBeUndefined()
    for (const edited of [
      { generate_audio: false },
      { enable_audio: false },
      { metadata: { sound: 'off' } },
    ]) {
      expect(mediaContractError({ ...form, edited })).toBe('audio_required')
    }
  }
)

it('checks legacy paired input and mandatory audio flags when the catalog has no variant', () => {
  const legacy = (name: string) => {
    const videoProfile = resolveVideoModelProfile(name)
    return {
      ...imageForm(name, compatible),
      variant: undefined,
      videoProfile,
      video: createDefaultVideoParams(videoProfile),
    }
  }
  expect(
    mediaContractError({
      ...legacy('wan2.2-s2v'),
      edited: { image_url: portrait.url },
    })
  ).toBe('min_audios')
  expect(
    mediaContractError({
      ...legacy('happywan-特惠'),
      edited: { generate_audio: false },
    })
  ).toBe('audio_required')
})

it('rejects an explicitly muted native form when a variant requires output audio', () => {
  const form = videoForm('alias', {
    ...small,
    video_profile: 'structured-media',
    capabilities: { modes: ['text'], audio_required: true },
  })
  expect(
    validateVideoParams({
      profile: form.videoProfile,
      params: { ...form.video, nativeAudio: false },
      prompt: 'Pan',
      media: [],
    }).valid
  ).toBe(false)
})

it('keeps optional audio mutable on a different route for the same alias', () => {
  const form = videoForm('alias', {
    ...small,
    capabilities: {
      modes: ['text'],
      native_audio: true,
      audio_required: false,
    },
  })
  expect(
    mediaContractError({ ...form, edited: { generate_audio: false } })
  ).toBeUndefined()
})

it.each([
  ['wan2.2-t2v-plus', 'multishot', '4:3', '480p', '1080p'],
  ['wan2.5-t2v-preview', 'multishot', '3:4', '480p', '720p'],
  ['wanx2.1-t2v-turbo', 'multishot', '4:3', '480p', '720p'],
  ['MiniMax-H3', 'subject-reference', 'adaptive', '768p', '768p'],
  ['MiniMax-H3-Max', 'subject-reference', 'adaptive', '768p', '768p'],
])(
  'scopes %s ratios to the selected tier and mode',
  (name, shape, ratio, low, high) => {
    const restricted = videoForm(name, {
      ...small,
      video_profile: shape,
      capabilities: {
        modes: ['text'],
        resolutions: [low],
        aspect_ratios: ['16:9'],
      },
    })
    const allowed = videoForm(name, {
      ...large,
      video_profile: shape,
      capabilities: {
        modes: [ratio === 'adaptive' ? 'image' : 'text'],
        resolutions: [high],
        aspect_ratios: ['16:9', ratio],
      },
    })
    expect(
      getEffectiveVideoRatios(restricted.videoProfile, restricted.video)
    ).not.toContain(ratio)
    expect(
      mediaContractError({ ...restricted, edited: { ratio, resolution: low } })
    ).toBe('aspect_ratio')
    expect(
      getEffectiveVideoRatios(allowed.videoProfile, allowed.video)
    ).toContain(ratio)
    const media =
      ratio === 'adaptive'
        ? [{ ...portrait, role: 'first_frame' as const }]
        : []
    const edited = buildVideoRequestPayload({
      model: name,
      profile: allowed.videoProfile,
      params: {
        ...allowed.video,
        aspectRatio: ratio as typeof allowed.video.aspectRatio,
      },
      prompt: 'Pan',
      media,
    })
    expect(mediaContractError({ ...allowed, edited })).toBeUndefined()
  }
)

it('honors high-resolution text on an eligible route without borrowing it for a reference-only tier', () => {
  const variant = {
    ...small,
    capabilities: { modes: ['text'], resolutions: ['2k', '4k'] },
  }
  const text = videoForm('MiniMax-H3', variant)
  expect(getEffectiveVideoResolutions(text.videoProfile, text.video)).toEqual([
    '2k',
    '4k',
  ])
  const restricted = videoForm('MiniMax-H3', small)
  expect(
    mediaContractError({ ...restricted, edited: { resolution: '4k' } })
  ).toBe('resolution')
  const reference = videoForm('MiniMax-H3', {
    ...variant,
    capabilities: {
      ...variant.capabilities,
      modes: ['reference'],
      max_images: 1,
    },
  })
  expect(
    mediaContractError({ ...reference, edited: { resolution: '4k' } })
  ).toBe('reference')
  expect(
    mediaContractError({
      ...reference,
      edited: { resolution: '4k', reference_images: [portrait.url] },
    })
  ).toBeUndefined()
})

it('checks selected raw video slots, not inactive modes or already clipped payloads', () => {
  const variant = {
    ...large,
    video_profile: 'action-images',
    capabilities: { modes: ['reference'], max_images: 1 },
  }
  const profile = resolveVideoModelProfile(mediaVariantModel(model, variant))
  const params = createDefaultVideoParams(profile)
  const frame = {
    role: 'first_frame' as const,
    id: 'frame',
    url: 'https://example.test/frame.png',
  }
  const ref = { ...frame, role: 'reference_image' as const, id: 'ref' }
  const form = { profile, params, prompt: 'Pan', media: [frame, ref] }
  expect(validateVideoParams(form).valid).toBe(true)
  expect(
    validateVideoParams({
      ...form,
      media: [...form.media, { ...ref, id: 'extra' }],
    }).valid
  ).toBe(false)
})

it('does not silently submit text in a mixed-mode variant when a JSON edit only adds the prompt', () => {
  const variant = {
    ...large,
    video_profile: 'subject-reference',
    capabilities: { modes: ['image', 'text'] },
  }
  const videoProfile = resolveVideoModelProfile(
    mediaVariantModel(model, variant)
  )
  const form = {
    ...imageForm('alias', compatible),
    variant,
    videoProfile,
    video: createDefaultVideoParams(videoProfile, { videoTask: 'i2v' }),
  }
  expect(mediaContractError({ ...form, edited: { prompt: 'Pan' } })).toBe(
    'first_frame'
  )
  expect(
    mediaContractError({ ...form, edited: { task: 't2v', prompt: 'Pan' } })
  ).toBeUndefined()
})

it('uses quality mode for routes that declare std and pro instead of pixel resolutions', () => {
  const variant = {
    ...small,
    video_profile: 'quality-mode',
    capabilities: { resolutions: ['pro'] },
  }
  const videoProfile = resolveVideoModelProfile(
    mediaVariantModel(model, variant)
  )
  const video = createDefaultVideoParams(videoProfile)
  const imageProfile = resolveImageModelProfile()
  expect(video.qualityMode).toBe('pro')
  expect(videoProfile.resolutions).toEqual([])
  expect(
    mediaContractError({
      model,
      variant,
      video,
      videoProfile,
      videoMedia: [],
      imageProfile,
      image: createDefaultImageParams(imageProfile),
      imageReferences: 0,
    })
  ).toBeUndefined()
})

it.each([
  ['kling-4.0', 'quality-mode', 'kling4'],
  ['wan2.6-i2v', 'multishot', 'wan'],
  ['MiniMax-H3', 'subject-reference', 'hailuo-h3'],
  ['gemini-omni-1.2-flash', 'inline-frame-audio', 'gemini-omni'],
])(
  'preserves the specific request encoder for %s under its shared protocol family',
  (name, shape, protocol) => {
    const scoped = mediaVariantModel(
      { ...model, model_name: name },
      { ...small, video_profile: shape }
    )
    const profile = resolveVideoModelProfile(scoped)
    expect(profile.protocol).toBe(protocol)
    expect(createDefaultVideoParams(profile).resolution.toLowerCase()).toBe(
      '720p'
    )
  }
)

it('chooses the public request shape before a shared model name', () => {
  const alias = { ...model, model_name: 'wan-3.0' }
  const flat = resolveVideoModelProfile(mediaVariantModel(alias, small))
  const structured = resolveVideoModelProfile(
    mediaVariantModel(alias, { ...small, video_profile: 'structured-media' })
  )
  expect(flat.protocol).toBe('relay-video')
  expect(structured.protocol).toBe('doubao')
})

it('uses protocol-specific reasoning values and preserves legacy controls without declarations', () => {
  const contract = {
    version: 'v2',
    variants: [
      {
        group: 'a',
        category: 'text',
        protocol: 'messages',
        endpoints: ['anthropic'],
        capabilities: { efforts: ['medium'] },
      },
      {
        group: 'a',
        category: 'text',
        protocol: 'responses',
        endpoints: ['openai-response'],
        capabilities: { efforts: ['max'], default_effort: 'max' },
      },
    ] satisfies ModelVariant[],
  }
  const result = resolveContractChat('openai_chat', 'alias', [], contract)
  expect(result.resolved).toBe('anthropic_messages')
  expect(result.controls?.efforts).toEqual(['medium'])
  const otherGroup = {
    ...contract.variants[0],
    group: 'b',
    capabilities: { efforts: ['high'] },
  }
  expect(
    resolveContractChat('auto', 'alias', [], {
      ...contract,
      variants: [...contract.variants, otherGroup],
    }).controls?.efforts
  ).toEqual(['medium'])
  expect(
    resolveContractChat('openai_responses', 'alias', [], contract).controls
  ).toMatchObject({ efforts: ['max'], default_effort: 'max' })
  expect(
    resolveContractChat('auto', 'alias', [], undefined, { efforts: ['low'] })
      .controls?.efforts
  ).toEqual(['low'])
})
