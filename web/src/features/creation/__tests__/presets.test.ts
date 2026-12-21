import { expect, it } from 'vitest'

import {
  createDefaultImageParams,
  getActiveImageSize,
  resolveImageModelProfile,
} from '@/features/playground/lib/image-model-params'
import type { PricingModel } from '@/features/pricing/types'

import {
  creationPresetList,
  presetCoverUrl,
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
  expect(
    creationPresetList.parse([
      { ...base, mode: 'video', parameters: { aspectRatio: '5:2' } },
    ])
  ).toHaveLength(1)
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
