import { expect, it } from 'vitest'

import { supportsStudioTask } from '@/features/creation/presets'
import { withGroupPricing } from '@/features/pricing/lib/group-pricing'
import type { PricingModel } from '@/features/pricing/types'
import type { ModelVariant } from '@/lib/model-contract'
import { getModelCategories } from '@/lib/model-task-capabilities'

import {
  buildImageRequestPayload,
  createDefaultImageParams,
  extractReferencesFromPayload,
  getActiveImageSize,
  parseEditedJsonPayload,
  resolveImageEditParams,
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

it.each(['gpt-image-2.6', 'seedream-5.0-pro'])(
  'does not add local policy defaults to v2 %s requests',
  (encoder) => {
    const profile = resolveImageModelProfile(
      'alias',
      'default',
      {
        ...compatible,
        capabilities: { image_profile: encoder, max_images: 0, max_outputs: 1 },
      },
      2
    )
    const body = buildImageRequestPayload({
      model: 'alias',
      prompt: 'lamp',
      references: [],
      profile,
      params: createDefaultImageParams(profile),
    })
    expect(body).not.toHaveProperty('moderation')
    expect(body).not.toHaveProperty('optimize_prompt_options')
  }
)

it('checks all inline image fields against one encoded byte and count budget', () => {
  const png = 'data:image/png;base64,AAAA'
  const jpeg = 'data:image/jpeg;base64,AQID'
  const webp = 'data:image/webp;base64,BAUG'
  const caps = {
    image_profile: 'midjourney-v9',
    reference_input: 'inline-image' as const,
    max_reference_bytes: 8388608,
    max_images: 4,
    max_outputs: 1,
  }
  const form = imageForm('unrelated-alias', {
    ...compatible,
    capabilities: caps,
  })
  const test = (edited: Record<string, unknown>) =>
    mediaContractError({ ...form, edited })
  const mixed = { image: png, images: [jpeg, webp, png] }
  expect(test(mixed)).toBeUndefined()
  expect(test({ image: [png, jpeg], images: [webp, png, png] })).toBe(
    'max_images'
  )
  const full = png + 'A'.repeat(caps.max_reference_bytes - 4 * png.length)
  expect(test({ images: [png, png, png, full] })).toBeUndefined()
  expect(test({ image: jpeg, images: [png, png, full] })).toBe(
    'max_reference_bytes'
  )
  for (const invalid of [
    { image: 'https://example.test/a.png' },
    { image: 'data:image/gif;base64,AAAA' },
    { images: [png, 'data:image/png;base64,'] },
    { images: [png, 'data:image/png;base64,abc!'] },
    { images: [{ image_url: png }] },
    { images: [png, null] },
    { input_images: [png] },
    { image_url: png },
    { reference_images: [png] },
    { images: [png], image: 'https://example.test/a.png' },
  ]) {
    expect(test(invalid)).toBe('reference_input')
  }
  const ordinary = imageForm('unrelated-alias', {
    ...compatible,
    capabilities: { image_profile: 'midjourney-v9', max_images: 4 },
  })
  expect(
    mediaContractError({
      ...ordinary,
      edited: { images: ['https://example.test/a.png'] },
    })
  ).toBeUndefined()
})

it('keeps both reference fields in order when switching a mixed JSON request to Form', () => {
  const first = 'data:image/png;base64,AAAA'
  const second = 'data:image/webp;base64,Zm9v'
  expect(
    extractReferencesFromPayload({ image: first, images: [second] })
  ).toEqual([first, second])
})

it.each(['seedream-4', 'seedream-5.0-lite', 'seedream-5.5'])(
  'blocks layers and sequences in a single-output text-only %s contract',
  (image_profile) => {
    const form = imageForm('alias', {
      ...compatible,
      capabilities: {
        image_profile,
        resolutions: ['2K'],
        aspect_ratios: ['1:1'],
        max_images: 0,
        max_outputs: 1,
      },
    })
    expect(form.imageProfile.supportsSequentialGeneration).toBe(false)
    expect(form.imageProfile.supportsLayerDecomposition).toBe(false)
    expect(form.imageProfile.supportsLayerDecompositionOptions).toBe(false)
    const request = buildImageRequestPayload({
      model: 'alias',
      prompt: 'Lamp',
      references: [],
      profile: form.imageProfile,
      params: {
        ...form.image,
        sequentialGeneration: 'auto',
        layerDecomposition: true,
      },
    })
    expect(request).not.toHaveProperty('sequential_image_generation')
    expect(request).not.toHaveProperty('layer_decomposition')
    expect(mediaContractError({ ...form, edited: request })).toBeUndefined()
    for (const patch of [
      { sequential_image_generation: 'auto' },
      { sequential_image_generation_options: { max_images: 5 } },
      { layer_decomposition: true },
      { layer_decomposition_options: { max_images: 5 } },
      { mask: 'https://example.test/mask.png' },
    ]) {
      expect(
        mediaContractError({ ...form, edited: { ...request, ...patch } })
      ).toBeDefined()
    }
  }
)

it.each([0, 1])(
  'honors max_images=%i for native SVG layering on a single-output image variant',
  (max_images) => {
    const form = imageForm('alias', {
      ...image,
      capabilities: {
        image_profile: 'nano-banana-3',
        max_images,
        max_outputs: 1,
      },
    })
    const edited = {
      generationConfig: { imageConfig: { task: 'SVG_LAYERING' } },
    }
    expect(
      form.imageProfile.geminiImageTaskOptions.includes('svg_layering')
    ).toBe(max_images > 0)
    expect(mediaContractError({ ...form, edited })).toBe(
      max_images ? undefined : 'layer_decomposition'
    )
  }
)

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

const layeredImage: ModelVariant = {
  ...compatible,
  capabilities: {
    image_profile: 'seedream-5.5',
    resolutions: ['1K', '1.5K', '2K'],
    default_resolution: '2K',
    aspect_ratios: ['1:1', '16:9'],
    custom_pixels: true,
    min_pixels: 921600,
    max_pixels: 4624220,
    max_images: 14,
    max_outputs: 16,
    max_layers: 30,
    mask: false,
    sequential_generation: false,
    reference_route: 'always-generations',
    output_formats: ['png'],
    watermark: false,
    modes: ['text', 'image'],
  },
}

it.each(['seedream-5.5', 'seedream-5.0-pro'])(
  'submits one batch, not a sequence, then one promptless layer request for %s on an unrelated alias',
  (image_profile) => {
    const variant = {
      ...layeredImage,
      capabilities: { ...layeredImage.capabilities, image_profile },
    }
    const profile = resolveImageModelProfile('alias', 'images', variant, 2)
    const form = { ...imageForm('alias', variant), imageProfile: profile }
    const params = createDefaultImageParams(profile, {
      imageSize: '1K',
      aspectRatio: '16:9',
      imageCount: 16,
    })
    const references = [
      'https://example.test/a.png',
      'data:image/png;base64,QQ==',
    ]
    const batch = buildImageRequestPayload({
      model: 'alias',
      prompt: 'Blend',
      references,
      profile,
      params,
    })
    expect(batch).toEqual({
      model: 'alias',
      prompt: 'Blend',
      n: 16,
      images: references,
      size: '1424x800',
      output_format: 'png',
      response_format: 'url',
    })
    expect(mediaContractError({ ...form, edited: batch })).toBeUndefined()
    const layer = buildImageRequestPayload({
      model: 'alias',
      prompt: '',
      references: references.slice(0, 1),
      profile,
      params: {
        ...params,
        layerDecomposition: true,
        layerTextRecognition: true,
      },
    })
    expect(layer).toEqual({
      model: 'alias',
      image: references[0],
      n: 1,
      size: '2K',
      layer_decomposition: true,
      layer_decomposition_options: { max_images: 30 },
      output_format: 'png',
      response_format: 'url',
    })
    expect(mediaContractError({ ...form, edited: layer })).toBeUndefined()
    expect(syncImageParamsFromJson(layer, profile, params)).toMatchObject({
      layerDecomposition: true,
      layerMaxImages: 30,
      imageCount: 1,
    })
  }
)

it('rejects unpriced, unsupported or conflicting Seedream parameters without reducing the requested quantity', () => {
  const form = imageForm('alias', layeredImage)
  const image = 'https://example.test/ref.png'
  const layer = {
    image,
    layer_decomposition: true,
    layer_decomposition_options: { max_images: 2 },
  }
  for (const edited of [
    { n: 17 },
    { n: 1.5 },
    { image, mask: image },
    { sequential_image_generation: 'auto' },
    { sequential_image_generation_options: { max_images: 2 } },
    { stream: true },
    { provider_options: { layer: true, layer_max_count: 2 } },
    { aspect_ratio: '16:9' },
    { resolution: '1K' },
    { size: '16:9' },
    { size: '2880x2880' },
    { size: '960x959' },
    { size: '1024×1024' },
    { size: '1024X1024' },
    { image: 'https://localhost/test.png' },
    { image: 'https://example.test:8443/test.png' },
    { image, images: [image] },
    { images: [{ url: image }] },
    { images: Array(15).fill(image) },
    { layer_decomposition_options: { max_images: 2 } },
    { ...layer, image: undefined },
    { ...layer, image: undefined, images: [image, image] },
    { ...layer, n: 2 },
    { ...layer, layer_decomposition_options: { max_images: 1 } },
    { ...layer, layer_decomposition_options: { max_images: 31 } },
    { ...layer, layer_decomposition_options: { max_images: 2.5 } },
    {
      ...layer,
      layer_decomposition_options: { max_images: 2, text_recognition: true },
    },
  ]) {
    expect(
      mediaContractError({ ...form, edited }),
      JSON.stringify(edited)
    ).toBeDefined()
  }
  for (const edited of [
    layer,
    { image, layer_decomposition: true },
    { n: 16, images: Array(14).fill(image) },
    { size: '960x960' },
    { size: '1.5K' },
  ]) {
    expect(mediaContractError({ ...form, edited })).toBeUndefined()
  }
})

it('maps automatic transfer edits to the nearest available tier only when original pixels cannot be used', () => {
  const profile = resolveImageModelProfile('alias', 'images', layeredImage, 2)
  const defaults = createDefaultImageParams(profile)
  for (const [source, expected] of [
    ['640x480', '1K'],
    ['1200x800', '1200x800'],
    ['2880x2160', '2K'],
  ]) {
    const edit = resolveImageEditParams(profile, defaults, source)
    expect(getActiveImageSize(profile, edit)).toBe(expected)
  }
  const layer = resolveImageEditParams(
    profile,
    { ...defaults, layerDecomposition: true },
    '1920x1080'
  )
  expect(getActiveImageSize(profile, layer)).toBe('1.5K')
})

it('does not turn a regular Seedream edit into a transfer when adding pixel bounds', () => {
  const profile = resolveImageModelProfile(
    'seedream-5-5',
    'direct',
    {
      ...compatible,
      endpoints: ['image-generation', 'image-edits'],
      capabilities: {
        image_profile: 'seedream-5.5',
        reference_route: 'auto',
        resolutions: ['1K', '2K'],
        aspect_ratios: ['1:1', '3:2'],
        max_images: 10,
        max_outputs: 1,
        min_pixels: 921600,
        max_pixels: 8294400,
        custom_pixels: true,
      },
    },
    2
  )
  expect(profile.seedreamTransfer).toBe(false)
  const params = resolveImageEditParams(
    profile,
    createDefaultImageParams(profile),
    '1200x800'
  )
  const body = buildImageRequestPayload({
    model: 'seedream-5-5',
    prompt: 'paint',
    profile,
    params,
    references: ['https://example.test/1.png', 'https://example.test/2.png'],
  })
  expect(body).toMatchObject({ size: '1200x800', image: expect.any(Array) })
  expect(body).not.toHaveProperty('images')
  expect(body).not.toHaveProperty('n')
})

it('keeps legacy Seedream features when the contract does not change the layer or sequence capability', () => {
  const variant = {
    ...compatible,
    capabilities: {
      ...compatible.capabilities,
      image_profile: 'seedream-5.5',
      max_images: 10,
      max_outputs: 1,
    },
  }
  expect(
    resolveImageModelProfile('alias', 'images', variant, 2)
      .supportsLayerDecomposition
  ).toBe(true)
  const legacy = {
    ...variant,
    capabilities: { ...variant.capabilities, image_profile: 'seedream-4' },
  }
  expect(
    resolveImageModelProfile('alias', 'images', legacy, 2)
      .supportsSequentialGeneration
  ).toBe(true)
  const disabled = {
    ...legacy,
    capabilities: { ...legacy.capabilities, sequential_generation: false },
  }
  expect(
    resolveImageModelProfile('alias', 'images', disabled, 2)
      .supportsSequentialGeneration
  ).toBe(false)
})

it('rejects an unencodable ratio instead of submitting a default Seedream size', () => {
  const form = imageForm('alias', {
    ...layeredImage,
    capabilities: {
      ...layeredImage.capabilities,
      aspect_ratios: ['1:1', '8:1'],
    },
  })
  const params = { ...form.image, aspectRatio: '8:1' as const }
  expect(mediaContractError({ ...form, image: params })).toBe('size')
  const edited = buildImageRequestPayload({
    model: 'alias',
    profile: form.imageProfile,
    prompt: 'Panorama',
    references: [],
    params,
  })
  expect(mediaContractError({ ...form, edited })).toBe('size')
})

it('sends the selected Seedream size tier without fabricating a ratio when no ratios are offered', () => {
  const form = imageForm('alias', {
    ...layeredImage,
    capabilities: { ...layeredImage.capabilities, aspect_ratios: [] },
  })
  expect(getActiveImageSize(form.imageProfile, form.image)).toBe('2K')
  const invalid = { ...form.image, sizeTier: '8K' }
  expect(mediaContractError({ ...form, image: invalid })).toBeDefined()
  expect(getActiveImageSize(form.imageProfile, invalid)).not.toBe('2K')
})

it.each(['midjourney-v8.2-特惠', 'alias', 'midjourney-v8.2'])(
  'uses the public ID %s but encodes a contracted discount grid, independent of billing group',
  (name) => {
    const form = imageForm(name, {
      ...compatible,
      group: '「生图」专线',
      capabilities: {
        image_profile: 'midjourney-v8.2-特惠',
        max_images: 1,
        max_prompt_length: 1024,
        max_outputs: 1,
        modes: ['text', 'image'],
        aspect_ratios: ['1:1', '9:16', '16:9'],
        default_aspect_ratio: '16:9',
        reference_route: 'always-generations',
      },
    })
    expect(form.imageProfile).toMatchObject({
      protocol: 'midjourney',
      midjourneySyncGrid: true,
      maxReferences: 1,
      maxPromptLength: 1024,
      resolutionTiers: [],
      maxImageCount: 1,
    })
    const image = 'https://example.test/sky.png'
    const prompt = '🌅'.repeat(1024)
    const payload = buildImageRequestPayload({
      model: name,
      prompt,
      references: [image],
      profile: form.imageProfile,
      params: form.image,
    })
    expect(payload).toEqual({ model: name, prompt, n: 1, image, size: '16:9' })
    expect(
      parseEditedJsonPayload(JSON.stringify(payload), form.imageProfile).ok
    ).toBe(true)
    expect(mediaContractError({ ...form, edited: payload })).toBeUndefined()
    for (const overrides of [
      { model: 'wrong' },
      { prompt: `${prompt}x` },
      { size: '4:3' },
      { n: 2 },
    ]) {
      expect(
        parseEditedJsonPayload(
          JSON.stringify({ ...payload, ...overrides }),
          form.imageProfile
        ).ok
      ).toBe(false)
    }
  }
)

it('takes the encoder, option lists, defaults and bounds from the image profile instead of a misleading ID', () => {
  const name = 'midjourney-v8.2'
  const form = imageForm(name, {
    ...compatible,
    group: '「生图」特惠',
    capabilities: {
      image_profile: 'gpt-image-2.6',
      max_prompt_length: 20,
      max_outputs: 2,
      max_images: 0,
      resolutions: ['1K', '2K'],
      default_resolution: '2K',
      aspect_ratios: ['1:1', '4:3'],
      default_aspect_ratio: '4:3',
      qualities: ['low', 'medium'],
      default_quality: 'medium',
      output_formats: ['png', 'webp'],
      default_output_format: 'webp',
      backgrounds: ['auto', 'opaque'],
      default_background: 'opaque',
      complexities: ['high', 'low'],
      default_complexity: 'low',
      reference_route: 'always-edits',
    },
  })
  expect(form.imageProfile).toMatchObject({
    family: 'gpt-image-2.6',
    maxPromptLength: 20,
    maxReferences: 0,
    qualityOptions: ['low', 'medium'],
    outputFormats: ['png', 'webp'],
    backgroundOptions: ['auto', 'opaque'],
    complexityOptions: ['high', 'low'],
    imageCountPresets: [1, 2],
    supportsGifOptions: false,
    supportsSvgOutput: false,
    referenceRoutingMode: 'always-edits',
  })
  const payload = buildImageRequestPayload({
    model: name,
    prompt: 'lamp',
    references: [],
    profile: form.imageProfile,
    params: form.image,
  })
  expect(payload).toMatchObject({
    model: name,
    size: '2048x1536',
    quality: 'medium',
    output_format: 'webp',
    complexity: 'low',
    background: 'opaque',
    n: 1,
  })
  expect(mediaContractError({ ...form, edited: payload })).toBeUndefined()
  for (const patch of [
    { quality: 'high' },
    { output_format: 'jpeg' },
    { complexity: 'medium' },
    { background: 'transparent' },
    { n: 3 },
    { n: -1 },
    { n: 1.5 },
    { prompt: '🌅'.repeat(21) },
  ]) {
    expect(
      mediaContractError({ ...form, edited: { ...payload, ...patch } })
    ).toBeTruthy()
  }
})

it.each([
  ['seedream-5-5-官转', 'seedream-5.5'],
  ['seedream-5.0-pro-官转', 'seedream-5.0-pro'],
  ['gpt-image-2.5-flare-受限', 'gpt-image-2.5'],
  ['gpt-image-2.6-flare-受限', 'gpt-image-2.6'],
  ['gpt-image-2.6-sunburst-受限', 'gpt-image-2.6'],
])(
  'does not repopulate missing parameters from the restricted ID %s',
  (name, image_profile) => {
    const form = imageForm(name, {
      ...compatible,
      capabilities: {
        image_profile,
        max_images: 0,
        modes: ['text'],
        max_outputs: 1,
        resolutions: ['2K'],
        aspect_ratios: ['1:1'],
      },
    })
    expect(form.imageProfile).toMatchObject({
      family: image_profile,
      maxReferences: 0,
      maxImageCount: 1,
      outputFormats: [],
      qualityOptions: [],
      backgroundOptions: [],
      complexityOptions: [],
      supportsLayerDecomposition: false,
      supportsGifOptions: false,
      supportsSvgOutput: false,
    })
    const request = buildImageRequestPayload({
      model: name,
      prompt: 'lamp',
      references: [],
      profile: form.imageProfile,
      params: form.image,
    })
    expect(request.model).toBe(name)
    for (const key of [
      'quality',
      'output_format',
      'complexity',
      'background',
    ]) {
      expect(request).not.toHaveProperty(key)
      expect(
        mediaContractError({ ...form, edited: { ...request, [key]: 'auto' } })
      ).toBe(key)
    }
    expect(mediaContractError({ ...form, edited: request })).toBeUndefined()
  }
)

it.each(['gpt-image-2.6', 'nano-banana-3', 'openai-dall-e-3'])(
  'omits absent image size fields rather than synthesizing a local default for %s',
  (image_profile) => {
    const name = 'alias'
    const route = image_profile === 'nano-banana-3' ? image : compatible
    const form = imageForm(name, {
      ...route,
      capabilities: { image_profile, modes: ['text'] },
    })
    const request = buildImageRequestPayload({
      model: name,
      prompt: 'lamp',
      references: [],
      profile: form.imageProfile,
      params: form.image,
    })
    expect(form.imageProfile.sizeSpec.aspectRatios).toEqual([])
    expect(form.imageProfile.sizeSpec.resolutionTiers).toEqual([])
    expect(request).not.toHaveProperty('size')
    expect(request).not.toHaveProperty('generationConfig.imageConfig.imageSize')
    expect(request).not.toHaveProperty('quality')
    expect(mediaContractError({ ...form, edited: request })).toBeUndefined()
    expect(
      mediaContractError({
        ...form,
        edited: { ...request, aspect_ratio: '1:1' },
      })
    ).toBe('aspect_ratio')
  }
)

it.each([
  { image_profile: 'moss-image-sft-1.0', dimensions: {} },
  { image_profile: 'openai', dimensions: { aspect_ratios: [] } },
])(
  'allows a sizeless $image_profile form without allowing undeclared JSON dimensions',
  ({ image_profile, dimensions }) => {
    const form = imageForm('alias', {
      ...compatible,
      capabilities: { image_profile, modes: ['text'], ...dimensions },
    })
    const payload = buildImageRequestPayload({
      model: 'alias',
      prompt: 'Lamp',
      references: [],
      profile: form.imageProfile,
      params: form.image,
    })
    expect(payload).not.toHaveProperty('size')
    expect(payload).not.toHaveProperty('aspect_ratio')
    expect(mediaContractError({ ...form, edited: payload })).toBeUndefined()
    expect(mediaContractError(form)).toBeUndefined()
    expect(mediaContractError({ ...form, edited: { size: '1024x1024' } })).toBe(
      'size'
    )
    expect(
      mediaContractError({ ...form, edited: { aspect_ratio: 'auto' } })
    ).toBe('aspect_ratio')
  }
)

it.each([
  {
    image_profile: 'nano-banana-3',
    route: image,
    edited: { generationConfig: { imageConfig: {} } },
  },
  { image_profile: 'grok-imagine-image', route: compatible, edited: {} },
])(
  'restores the declared $image_profile ratio when a JSON edit omits it',
  ({ image_profile, route, edited }) => {
    const form = imageForm('alias', {
      ...route,
      capabilities: {
        image_profile,
        aspect_ratios: ['1:1', '4:3'],
        default_aspect_ratio: '4:3',
      },
    })
    const params = syncImageParamsFromJson(
      edited,
      form.imageProfile,
      form.image
    )
    expect(params.aspectRatio).toBe('4:3')
    expect(mediaContractError({ ...form, image: params })).toBeUndefined()
  }
)

it.each(['openai', 'nano-banana-3'])(
  'sends declared compatible count, quality, background and complexity for %s',
  (image_profile) => {
    const form = imageForm('alias', {
      ...compatible,
      capabilities: {
        image_profile,
        modes: ['text'],
        max_outputs: 3,
        qualities: ['high', 'medium'],
        default_quality: 'medium',
        backgrounds: ['auto', 'opaque'],
        default_background: 'opaque',
        complexities: ['high', 'low'],
        default_complexity: 'low',
      },
    })
    const params = createDefaultImageParams(form.imageProfile, {
      imageCount: 3,
    })
    const payload = buildImageRequestPayload({
      model: 'alias',
      prompt: 'Lamp',
      references: [],
      profile: form.imageProfile,
      params,
    })
    expect(payload).toEqual({
      model: 'alias',
      prompt: 'Lamp',
      n: 3,
      quality: 'medium',
      background: 'opaque',
      complexity: 'low',
    })
    expect(mediaContractError({ ...form, edited: payload })).toBeUndefined()
  }
)

it('keeps reference examples within the declared alternative to SVG', () => {
  const form = imageForm('alias', {
    ...compatible,
    endpoints: ['image-edits'],
    capabilities: {
      image_profile: 'gpt-image-2.6',
      modes: ['image'],
      max_images: 1,
      output_formats: ['svg', 'webp'],
      default_output_format: 'svg',
    },
  })
  const payload = buildImageRequestPayload({
    model: 'alias',
    prompt: 'Lamp',
    references: ['https://example.test/lamp.png'],
    profile: form.imageProfile,
    params: form.image,
  })
  expect(payload.output_format).toBe('webp')
  expect(mediaContractError({ ...form, edited: payload })).toBeUndefined()
})

it('blocks SVG with references when the contract offers no raster alternative', () => {
  const form = imageForm('alias', {
    ...compatible,
    endpoints: ['image-edits'],
    capabilities: {
      image_profile: 'gpt-image-2.6',
      modes: ['image'],
      max_images: 1,
      output_formats: ['svg'],
    },
  })
  const edited = {
    output_format: 'svg',
    images: [{ image_url: 'https://example.test/lamp.png' }],
  }
  expect(mediaContractError({ ...form, imageReferences: 1 })).toBe(
    'output_format'
  )
  expect(mediaContractError({ ...form, edited })).toBe('output_format')
})

it('accepts newly published encoder options even when the legacy model had fewer choices', () => {
  const form = imageForm('alias', {
    ...compatible,
    capabilities: {
      image_profile: 'grok-imagine-image-2.0',
      modes: ['text'],
      qualities: ['high', 'medium'],
      default_quality: 'high',
      default_aspect_ratio: '4:3',
    },
  })
  expect(form.imageProfile.qualityOptions).toEqual(['high', 'medium'])
  expect(
    buildImageRequestPayload({
      model: 'alias',
      prompt: 'A lamp',
      references: [],
      profile: form.imageProfile,
      params: form.image,
    })
  ).toMatchObject({ quality: 'high', n: 1 })
})

it('takes a listed discrete pixel default and native response format from the contract', () => {
  const form = imageForm('alias', {
    ...compatible,
    capabilities: {
      image_profile: 'moss-image-sft-1.0',
      modes: ['text'],
      resolutions: ['1024x1024', '1440x1440'],
      default_resolution: '1440x1440',
    },
  })
  expect(getActiveImageSize(form.imageProfile, form.image)).toBe('1440x1440')
  const native = imageForm('alias', {
    ...image,
    capabilities: {
      image_profile: 'nano-banana-3',
      modes: ['text'],
      output_formats: ['png'],
    },
  })
  const edited = {
    generationConfig: { responseFormat: { image: { mimeType: 'IMAGE_JPEG' } } },
  }
  expect(mediaContractError({ ...native, edited })).toBe('output_format')
})

it.each([
  ['wan-3.0-受限', 'flat-media-capped', undefined, 'min_15_output'],
  ['opaque-capped', 'flat-media-capped', undefined, 'output_duration'],
  ['wan-3.0', 'flat-media-smart', 15, undefined],
  ['opaque-long', 'flat-media-smart', 30, undefined],
] as const)(
  'uses the declared upload and billing limits for %s',
  (name, video_profile, limit, cap) => {
    const variant = {
      ...large,
      video_profile,
      capabilities: {
        ...large.capabilities,
        max_reference_video_seconds: limit,
        reference_video_billing_cap: cap,
      },
    }
    const profile = resolveVideoModelProfile({
      ...model,
      model_name: name,
      model_contract: { version: 'v2', spec_version: 2, variants: [variant] },
    })
    expect(profile.maxRefVideoTotalSec).toBe(limit)
    expect(profile.refCapMode).toBe(cap)
    const params = {
      ...createDefaultVideoParams(profile),
      referenceVideoDurations: [20],
    }
    const media = extractVideoMediaFromPayload(
      { reference_videos: ['https://cdn.example.com/clip.mp4'] },
      profile,
      'ref2v'
    )
    expect(
      validateVideoParams({ profile, params, media, prompt: 'Pan' }).valid
    ).toBe(limit !== 15)
  }
)

it('honours Wan defaults, explicit false flags and a restricted public ID for the actual request', () => {
  const name = 'wan-3.0-受限'
  const form = videoForm(name, {
    ...small,
    video_profile: 'multishot',
    capabilities: {
      ...small.capabilities,
      native_audio: true,
      default_audio: false,
      aspect_ratios: ['16:9', '9:16'],
      default_aspect_ratio: '9:16',
      resolutions: ['720p', '1080p'],
      default_resolution: '1080p',
      max_prompt_length: 32,
      durations: [5, 8],
      default_duration: 8,
    },
  })
  expect(form.videoProfile).toMatchObject({
    protocol: 'wan3',
    supportsSmartDuration: false,
    maxPromptLength: 32,
  })
  const payload = buildVideoRequestPayload({
    model: name,
    prompt: 'lamp',
    params: form.video,
    profile: form.videoProfile,
    media: [],
  })
  expect(payload).toMatchObject({
    model: name,
    ratio: '9:16',
    duration: 8,
    resolution: '1080P',
    audio: false,
  })
  expect(mediaContractError({ ...form, edited: payload })).toBeUndefined()
  expect(
    mediaContractError({ ...form, edited: { ...payload, duration: -1 } })
  ).toBe('smart_duration')
  expect(
    mediaContractError({
      ...form,
      edited: { ...payload, prompt: '🌅'.repeat(33) },
    })
  ).toBeTruthy()
})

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

it.each(['openai', 'gpt-image-2.6'])(
  'enforces the v2 %s pixel bounds for custom sizes and matching lookup presets',
  (image_profile) => {
    const form = imageForm('edit-alias', {
      ...compatible,
      capabilities: {
        image_profile,
        custom_pixels: true,
        resolutions: ['1K', '2K'],
        aspect_ratios: ['1:1', '16:9'],
        min_pixels: 700000,
        max_pixels: 3200000,
        pixel_multiple: 8,
        max_edge: 1920,
        max_aspect_ratio: 2,
      },
    })
    for (const size of ['1920x1080', '1080x1920']) {
      expect(mediaContractError({ ...form, edited: { size } })).toBeUndefined()
    }
    for (const size of [
      '1921x1080',
      '1920x1081',
      '1928x1080',
      '1920x880',
      '880x1920',
      '512x512',
      '1920x1920',
      '2048x1152',
    ]) {
      expect(mediaContractError({ ...form, edited: { size } }), size).toBe(
        'size'
      )
    }
  }
)

it('keeps exact singles and tier batches under one image ID without enabling their cross product', () => {
  const form = imageForm('mixed', {
    ...compatible,
    capabilities: {
      image_profile: 'gpt-image-2.6',
      max_images: 2,
      max_outputs: 2,
      custom_pixels: true,
      max_pixels: 8294400,
      resolutions: ['auto', '1K', '2K', '4K'],
      default_resolution: 'auto',
      aspect_ratios: ['1:1', '16:9'],
      image_output_limits: { pixels: 1, auto: 1, '1K': 2, '2K': 2, '4K': 1 },
    },
  })
  const params = { ...form.image, imageCount: 2 }
  expect(getActiveImageSize(form.imageProfile, params)).toBe('1K')
  expect(mediaContractError({ ...form, image: params })).toBeUndefined()
  expect(
    getActiveImageSize(form.imageProfile, { ...params, sizeTier: '2K' })
  ).toBe('2K')
  for (const [size, n] of [
    ['1280x720', 1],
    ['2K', 2],
    ['4K', 1],
  ]) {
    expect(mediaContractError({ ...form, edited: { size, n } })).toBeUndefined()
  }
  for (const size of ['1280x720', '4K', 'auto']) {
    expect(mediaContractError({ ...form, edited: { size, n: 2 } })).toBeTruthy()
  }
})

it('sends the exact tier, never auto or fabricated pixels, on a tier-only image route', () => {
  const form = imageForm('tier-only', {
    ...compatible,
    capabilities: {
      image_profile: 'gpt-image-2.6',
      custom_pixels: false,
      max_images: 2,
      resolutions: ['1K', '2K'],
      default_resolution: '2K',
    },
  })
  const params = resolveImageEditParams(
    form.imageProfile,
    form.image,
    '1200x800'
  )
  const payload = buildImageRequestPayload({
    model: 'tier-only',
    profile: form.imageProfile,
    params,
    prompt: 'Edit',
    references: ['https://example.test/1.jpg'],
  })
  expect(payload.size).toBe('2K')
  expect(payload).not.toHaveProperty('aspect_ratio')
  expect(mediaContractError({ ...form, edited: payload })).toBeUndefined()
  expect(mediaContractError({ ...form, edited: { size: '1200x800' } })).toBe(
    'size'
  )
})

it('prevents an extreme automatic edit from being replaced by the nearest unrelated preset', () => {
  const form = imageForm('edit-alias', {
    ...compatible,
    capabilities: {
      image_profile: 'gpt-image-2.6',
      max_images: 2,
      custom_pixels: true,
      max_pixels: 8294400,
      max_aspect_ratio: 3,
      resolutions: ['auto', '1K', '2K'],
      aspect_ratios: ['1:1', '16:9'],
    },
  })
  const image = resolveImageEditParams(
    form.imageProfile,
    form.image,
    '3000x350'
  )
  expect(mediaContractError({ ...form, image, imageReferences: 1 })).toBe(
    'size'
  )
  expect(
    mediaContractError({
      ...form,
      image: form.image,
      edited: { size: '1536x864' },
    })
  ).toBeUndefined()
})

it('uses auto instead of the default square when a v2 edit has no close ratio', () => {
  const profile = resolveImageModelProfile(
    'edit-alias',
    'images',
    {
      ...compatible,
      capabilities: {
        image_profile: 'openai',
        max_images: 2,
        resolutions: ['1K', '2K'],
        aspect_ratios: ['auto', '1:1', '16:9'],
        default_aspect_ratio: '1:1',
      },
    },
    2
  )
  const params = createDefaultImageParams(profile)
  const automatic = resolveImageEditParams(profile, params, '1024x1730')
  const payload = buildImageRequestPayload({
    model: 'edit-alias',
    prompt: 'Edit',
    profile,
    params: automatic,
    references: ['data:image/png;base64,QQ=='],
  })
  expect(payload).toMatchObject({ resolution: '1K', aspect_ratio: 'auto' })
  expect(payload).not.toHaveProperty('size')
})

it('does not silently upgrade an automatic v2 edit to a higher tier for a marginal ratio improvement', () => {
  const profile = resolveImageModelProfile(
    'edit-alias',
    'images',
    {
      ...compatible,
      capabilities: {
        image_profile: 'gpt-image-2.6',
        max_images: 2,
        resolutions: ['auto', '4K', '1K', '2K'],
        aspect_ratios: ['1:1', '16:9'],
        custom_pixels: false,
      },
    },
    2
  )
  const params = createDefaultImageParams(profile)
  const automatic = resolveImageEditParams(profile, params, '1519x854')
  expect(getActiveImageSize(profile, automatic)).toBe('1536x864')
})

it('never previews a different v2 pixel size when a tier lacks the selected ratio', () => {
  const variant = {
    ...compatible,
    capabilities: {
      image_profile: 'gpt-image-2.6',
      resolutions: ['1K', '2K'],
      aspect_ratios: ['1:1', '8:1'],
    },
  }
  const profile = resolveImageModelProfile('edit-alias', 'images', variant, 2)
  const params = createDefaultImageParams(profile, { aspectRatio: '8:1' })
  expect(getActiveImageSize(profile, params)).toBe('')
  expect(
    mediaContractError({
      ...imageForm('edit-alias', variant),
      imageProfile: profile,
      image: params,
    })
  ).toBe('size')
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

it('never fills an undeclared text effort from old controls or another route', () => {
  const text: ModelVariant = {
    group: 'first',
    category: 'text',
    protocol: 'responses',
    endpoints: ['openai-response'],
    capabilities: {},
  }
  const controls = {
    efforts: ['high' as const],
    default_effort: 'high' as const,
    web_search: true,
  }
  for (const variants of [
    [text],
    [text, { ...text, capabilities: { efforts: ['low'] } }],
    [text, { ...text, group: 'other', capabilities: { efforts: ['low'] } }],
    [{ ...text, group: 'other', capabilities: { efforts: ['low'] } }, text],
  ]) {
    const chat = resolveContractChat(
      'auto',
      'alias',
      [],
      { version: 'v1', variants },
      controls
    )
    expect(chat.controls?.efforts ?? []).toEqual([])
    expect(chat.controls?.default_effort).toBeUndefined()
    expect(chat.controls?.web_search).toBe(true)
  }
  expect(
    resolveContractChat('auto', 'alias', [], undefined, controls).controls
  ).toEqual(controls)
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
