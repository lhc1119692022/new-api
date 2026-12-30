import { expect, it } from 'vitest'

import {
  buildImageRequestPayload,
  createDefaultImageParams,
  getActiveImageSize,
  resolveImageModelProfile,
} from '@/features/playground/lib/image-model-params'
import type { PricingModel } from '@/features/pricing/types'

import {
  creationPresetList,
  presetAvailable,
  presetCoverUrl,
  resolveStudioPresetVariant,
  supportsStudioTask,
} from '../presets'

const base = {
  id: 'draft',
  title: 'My title',
  mode: 'image',
  model: 'my-model',
  prompt: 'A filled prompt.',
}
it('accepts typed controls, rejects duplicate IDs, unknown fields and cross-mode parameters', () => {
  expect(
    creationPresetList.parse([{ ...base, parameters: { imageCount: 2 } }])
  ).toHaveLength(1)
  for (const aspectRatio of ['5:2', '9:21']) {
    expect(
      creationPresetList.parse([
        { ...base, mode: 'video', parameters: { aspectRatio } },
      ])
    ).toHaveLength(1)
  }
  expect(presetCoverUrl.safeParse('/creation-covers/tryon.jpg').success).toBe(
    true
  )
  for (const invalidCover of [
    '//evil.test/x.jpg',
    'http://insecure.test/x.jpg',
    'https://user@host.test/x.jpg',
    '/creation-covers/bad\\path.jpg',
  ]) {
    expect(presetCoverUrl.safeParse(invalidCover).success).toBe(false)
  }
  for (const invalid of [
    [base, base],
    [{ ...base, prompt: '' }],
    [{ ...base, endpoint: 'https://example.invalid' }],
    [{ ...base, parameters: { voice: 'marin' } }],
    [{ ...base, parameters: { imageCount: 1.5 } }],
    [{ ...base, parameters: { imageCount: 0 } }],
    [{ ...base, parameters: { imageCount: 11 } }],
    [{ ...base, parameters: { imageSize: '0x1234' } }],
  ]) {
    expect(creationPresetList.safeParse(invalid).success).toBe(false)
  }
})

it.each([
  { model: 'seedream-5.5', size: '2816x1584', count: 1 },
  {
    model: 'grok-imagine-image-2.0',
    size: '2k',
    count: 10,
    aspectRatio: '16:9',
  },
])(
  'reopens a saved $model preset with the requested dimensions and count',
  ({ model, size, count, aspectRatio }) => {
    const [preset] = creationPresetList.parse([
      {
        ...base,
        model,
        parameters: { imageSize: size, imageCount: count, aspectRatio },
      },
    ])
    if (preset.mode !== 'image') throw new Error('Expected image preset')
    const profile = resolveImageModelProfile(model)
    const values = createDefaultImageParams(profile, preset.parameters)
    expect(getActiveImageSize(profile, values)).toBe(
      aspectRatio ? `${size} · ${aspectRatio}` : size
    )
    expect(values.imageCount).toBe(count)
  }
)

it('selects unnamed v2 image presets only from the declared options', () => {
  const name = 'seedream-5.5'
  const variant = {
    group: 'default',
    category: 'image' as const,
    protocol: 'openai-images' as const,
    endpoints: ['image-generation'],
    capabilities: { modes: ['text'] },
  }
  const model: PricingModel = {
    id: 1,
    model_name: name,
    quota_type: 1,
    model_ratio: 1,
    completion_ratio: 1,
    enable_groups: ['default'],
    model_contract: { spec_version: 2, version: 'v2', variants: [variant] },
  }
  for (const parameters of [
    { imageFormat: 'png' },
    { quality: 'high' },
    { imageSize: '2K' },
    { aspectRatio: '1:1' },
  ]) {
    const [preset] = creationPresetList.parse([
      { ...base, model: name, parameters },
    ])
    expect(resolveStudioPresetVariant(model, preset)).toBeUndefined()
  }
  const [plain] = creationPresetList.parse([{ ...base, model: name }])
  expect(resolveStudioPresetVariant(model, plain)).toBe(variant)
})

it('selects the variant that can encode the requested aspect ratio instead of auto framing', () => {
  const name = 'gpt-image-2.6-flare'
  const [preset] = creationPresetList.parse([
    { ...base, model: name, parameters: { aspectRatio: '4:3' } },
  ])
  for (const resolutions of [['auto'], ['auto', '2K']]) {
    const modelContract = {
      version: 'v1',
      variants: [
        {
          group: 'default',
          category: 'image' as const,
          protocol: 'openai-images' as const,
          endpoints: ['image-generation'],
          capabilities: { resolutions, aspect_ratios: ['1:1', '4:3'] },
        },
      ],
    }
    expect(
      presetAvailable(preset, {
        catalog: [
          {
            model_name: name,
            enable_groups: ['default'],
            model_contract: modelContract,
          } as PricingModel,
        ],
        allowed: [{ value: name, label: name, modelContract }],
      })
    ).toBe(resolutions.includes('2K'))
  }
})

it.each([
  ['auto', '4:3', '2368x1776'],
  ['2304x2304', '4:3', undefined],
  ['2304x1728', '4:3', '2304x1728'],
  ['1424x800', '16:9', '1424x800'],
])(
  'matches the actual Seedream pixels for %s and %s',
  (imageSize, aspectRatio, expected) => {
    const name = 'seedream-5.5'
    const [preset] = creationPresetList.parse([
      { ...base, model: name, parameters: { imageSize, aspectRatio } },
    ])
    if (preset.mode !== 'image') throw new Error('Expected image preset')
    const variant = {
      category: 'image' as const,
      protocol: 'openai-images' as const,
      group: 'default',
      endpoints: ['image-generation'],
      capabilities: {
        resolutions: ['1K', '2K'],
        aspect_ratios: ['4:3', '16:9'],
        custom_pixels: true,
      },
    }
    const model = {
      model_name: name,
      enable_groups: ['default'],
      model_contract: { version: 'v1', variants: [variant] },
    } as PricingModel
    const selected = resolveStudioPresetVariant(model, preset)
    if (!expected) {
      expect(selected).toBeUndefined()
      return
    }
    expect(selected).toEqual(variant)
    const profile = resolveImageModelProfile(name, 'default', selected)
    const payload = buildImageRequestPayload({
      model: name,
      prompt: preset.prompt,
      references: [],
      params: createDefaultImageParams(profile, preset.parameters),
      profile,
    })
    expect(payload.size).toBe(expected)
  }
)

it('uses one speech offer for exact preset voice, speed, format and Unicode length', () => {
  const voice = 'Chinese (Mandarin)_HK_Flight_Attendant'
  const model: PricingModel = {
    id: 1,
    model_name: base.model,
    quota_type: 0,
    model_ratio: 1,
    completion_ratio: 1,
    enable_groups: ['default'],
    model_contract: {
      version: 'rev',
      spec_version: 2,
      variants: [
        {
          group: 'default',
          category: 'audio',
          protocol: 'audio-speech',
          endpoints: ['audio-speech'],
          capabilities: {
            voices: ['voice-01', voice],
            default_voice: 'voice-01',
            output_formats: ['mp3', 'wav'],
            default_output_format: 'mp3',
            min_speed: 1,
            max_speed: 1,
            default_speed: 1,
            max_prompt_length: 2,
            voice_instructions: false,
          },
        },
      ],
    },
  }
  const resolve = (parameters: object, prompt = '好🙂') => {
    const [item] = creationPresetList.parse([
      { ...base, mode: 'audio', parameters, prompt },
    ])
    return resolveStudioPresetVariant(model, item)
  }
  expect(resolve({ voice, audioFormat: 'wav', speed: 1 })).toBeDefined()
  expect(resolve({})).toBeDefined()
  expect(resolve({ voice: 'nova' })).toBeUndefined()
  expect(resolve({ voice: voice.toLowerCase() })).toBeUndefined()
  expect(resolve({ audioFormat: 'opus' })).toBeUndefined()
  expect(resolve({ speed: 1.1 })).toBeUndefined()
  expect(resolve({ voice }, '好🙂!')).toBeUndefined()
})

it('requires a speech offer that accepts the explicit voice instructions before advertising a preset', () => {
  const [preset] = creationPresetList.parse([
    { ...base, mode: 'audio', parameters: { instructions: 'Softly' } },
  ])
  const [plain] = creationPresetList.parse([
    { ...base, mode: 'audio', parameters: { instructions: '  ' } },
  ])
  const disabled = {
    group: 'default',
    category: 'audio' as const,
    protocol: 'audio-speech' as const,
    endpoints: ['audio-speech'],
    capabilities: { voice_instructions: false },
  }
  const enabled = {
    ...disabled,
    group: 'pro',
    capabilities: { voice_instructions: true },
  }
  const modelContract = { version: 'rev', variants: [disabled] }
  const model: PricingModel = {
    id: 1,
    model_name: base.model,
    enable_groups: ['default', 'pro'],
    quota_type: 0,
    model_ratio: 1,
    completion_ratio: 1,
    model_contract: modelContract,
  }
  const access = {
    catalog: [model],
    allowed: [{ value: base.model, label: base.model, modelContract }],
  }
  expect(presetAvailable(preset, access)).toBe(false)
  expect(presetAvailable(plain, access)).toBe(true)
  modelContract.variants.push(enabled)
  expect(resolveStudioPresetVariant(model, preset)?.group).toBe('pro')
  expect(presetAvailable(preset, access)).toBe(true)
})

it('only offers a preset when one authorized variant accepts the complete task, size, duration and audio intent', () => {
  const [preset] = creationPresetList.parse([
    {
      ...base,
      mode: 'video',
      parameters: {
        videoTask: 'i2v',
        resolution: '1080p',
        duration: 5,
        nativeAudio: true,
      },
    },
  ])
  const route = {
    category: 'video' as const,
    protocol: 'video-api' as const,
    group: 'default',
    endpoints: ['openai-video'],
    video_profile: 'flat-media',
    capabilities: {
      modes: ['image'],
      durations: [5],
      resolutions: ['1080p'],
      native_audio: true,
    },
  }
  const catalog = [
    {
      model_name: base.model,
      enable_groups: ['default'],
      model_contract: { version: 'v1', variants: [route] },
    } as PricingModel,
  ]
  const limited = [
    { ...route, capabilities: { ...route.capabilities, modes: ['text'] } },
    {
      ...route,
      capabilities: { ...route.capabilities, resolutions: ['720p'] },
    },
    { ...route, capabilities: { ...route.capabilities, durations: [8] } },
    { ...route, capabilities: { ...route.capabilities, native_audio: false } },
  ]
  const option = { value: base.model, label: base.model }
  expect(presetAvailable(preset, { catalog, allowed: [option] })).toBe(false)
  expect(
    presetAvailable(preset, {
      catalog,
      allowed: [
        { ...option, modelContract: { version: 'v2', variants: limited } },
      ],
    })
  ).toBe(false)
  expect(
    presetAvailable(preset, {
      catalog,
      allowed: [
        {
          ...option,
          modelContract: { version: 'v2', variants: [...limited, route] },
        },
      ],
    })
  ).toBe(true)
  expect(presetAvailable(preset, { catalog, allowed: [] })).toBe(false)
})

it('requires both a supported operation and an actual compatible endpoint; never guesses from a model name', () => {
  const model = {
    model_name: 'tts-video-image',
    input_modalities: ['text'],
    output_modalities: ['image'],
    supported_endpoint_types: ['image-generation'],
  } as PricingModel
  expect(supportsStudioTask(model, 'image', 'generate')).toBe(true)
  expect(supportsStudioTask(model, 'image', 'edit')).toBe(false)
  expect(
    supportsStudioTask(
      { ...model, supported_endpoint_types: ['openai'] },
      'image',
      'generate'
    )
  ).toBe(false)
  expect(
    supportsStudioTask({ ...model, supported_endpoint_types: [] }, 'audio')
  ).toBe(false)

  const nanoBanana = {
    model_name: 'nano-banana-2',
    input_modalities: ['text', 'image'],
    output_modalities: ['image'],
    supported_endpoint_types: ['gemini'],
  } as PricingModel
  expect(supportsStudioTask(nanoBanana, 'image', 'generate')).toBe(true)
  expect(supportsStudioTask(nanoBanana, 'image', 'edit')).toBe(true)

  const geminiChatOnly = {
    model_name: 'gemini-4-neon',
    input_modalities: ['text'],
    output_modalities: ['text'],
    supported_endpoint_types: ['gemini'],
  } as PricingModel
  expect(supportsStudioTask(geminiChatOnly, 'image', 'generate')).toBe(false)

  const catalogGeminiImage = {
    model_name: 'gemini-nano-banana-3',
    tags: '推理,多模态,8K,@mr:catalog:v1=image',
    supported_endpoint_types: ['gemini'],
  } as PricingModel
  expect(supportsStudioTask(catalogGeminiImage, 'image', 'generate')).toBe(true)
  expect(supportsStudioTask(catalogGeminiImage, 'image', 'edit')).toBe(true)
  expect(supportsStudioTask(catalogGeminiImage, 'chat')).toBe(false)
  expect(
    supportsStudioTask(
      { ...catalogGeminiImage, supported_endpoint_types: ['openai'] },
      'image',
      'generate'
    )
  ).toBe(false)
  expect(
    supportsStudioTask(
      {
        model_name: 'gemini-4-neon',
        tags: '推理,@mr:catalog:v1=text',
        supported_endpoint_types: ['gemini'],
      } as PricingModel,
      'image',
      'generate'
    )
  ).toBe(false)

  const unifiedVideoModel = {
    model_name: 'veo-3.1-generate-preview',
    supported_endpoint_types: ['openai-video'],
  } as PricingModel
  expect(supportsStudioTask(unifiedVideoModel, 'video', 't2v')).toBe(true)
  expect(supportsStudioTask(unifiedVideoModel, 'video', 'i2v')).toBe(true)
  expect(supportsStudioTask(unifiedVideoModel, 'video', 'ref2v')).toBe(true)
  expect(
    supportsStudioTask(
      { ...unifiedVideoModel, input_modalities: ['text'] },
      'video',
      'i2v'
    )
  ).toBe(false)
  expect(
    supportsStudioTask(
      { ...unifiedVideoModel, tags: '@mr:vcap:v1=m:t2v' },
      'video',
      'i2v'
    )
  ).toBe(false)
})
