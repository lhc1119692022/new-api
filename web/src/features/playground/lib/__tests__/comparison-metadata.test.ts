import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'

import type { PricingModel } from '@/features/pricing/types'

import {
  resolveComparisonContextWindow,
  resolveComparisonFacts,
  resolveComparisonFormats,
} from '../comparison-metadata'
import { resolveImageModelProfile } from '../image-model-params'

const identityT = ((key: string) => key) as unknown as TFunction

function makeModel(overrides: Partial<PricingModel>): PricingModel {
  return {
    id: 1,
    model_name: 'test-model',
    quota_type: 0,
    model_ratio: 1,
    completion_ratio: 1,
    enable_groups: ['default'],
    ...overrides,
  }
}

describe('Playground comparison metadata auto-recognition', () => {
  it.each([0, 1])(
    'respects max_images=%i over stale image endpoints and input modalities',
    (max_images) => {
      const endpoints = ['image-generation', 'image-edits']
      const model = makeModel({
        model_name: 'gpt-image-2.6-flare',
        input_modalities: ['text', 'image'],
        output_modalities: ['image'],
        supported_endpoint_types: endpoints,
        model_contract: {
          version: 'v1',
          variants: [
            {
              category: 'image',
              protocol: 'openai-images',
              group: 'default',
              endpoints,
              capabilities: {
                max_images,
                modes: max_images ? ['text', 'image'] : ['text'],
              },
            },
          ],
        },
      })
      const [inputs, , tasks] = resolveComparisonFacts(model, 'image', {
        t: identityT,
      })
      expect(inputs).toBe(max_images ? 'Text · Image' : 'Text')
      expect(tasks?.includes('Image to image')).toBe(Boolean(max_images))
      expect(resolveComparisonFormats(model, 'image', {})).toBe(
        max_images ? 'Images · Image edits' : 'Images'
      )
    }
  )

  it('derives image inputs, outputs, capabilities, and clean request formats for gpt-image families even without backend modality fields', () => {
    const pollutedEndpoints = [
      'image-generation',
      'openai',
      'openai-response',
      'openai-response-compact',
      'anthropic',
      'gemini',
      'openai-alpha-search',
      'image-edits',
    ]
    const endpointMap = {
      'openai-alpha-search': { path: '/v1/alpha/search' },
      'image-edits': { path: '/v1/images/edits' },
    }
    const sunburst26 = makeModel({
      model_name: 'gpt-image-2.6-sunburst',
      supported_endpoint_types: pollutedEndpoints,
      image_delivery_mode: 'async',
    })
    const flare25 = makeModel({
      model_name: 'gpt-image-2.5-flare',
      supported_endpoint_types: pollutedEndpoints,
    })

    expect(
      resolveComparisonFacts(sunburst26, 'image', {
        t: identityT,
        locale: 'en-US',
      })
    ).toEqual([
      'Text · Image',
      'Image (PNG / JPEG / WEBP / GIF / SVG)',
      'Text to Image · Image to image · Background alpha · Streaming · GIF · SVG · Async task',
    ])
    expect(
      resolveComparisonFacts(flare25, 'image', {
        t: identityT,
        locale: 'en-US',
      })
    ).toEqual([
      'Text · Image',
      'Image (PNG / JPEG / WEBP)',
      'Text to Image · Image to image · Background alpha · Streaming',
    ])
    expect(resolveComparisonFormats(sunburst26, 'image', endpointMap)).toBe(
      'Images · Image edits'
    )
    expect(resolveComparisonFormats(flare25, 'image', endpointMap)).toBe(
      'Images · Image edits'
    )
  })

  it('differentiates seedream, nano-banana, dall-e-3, and generic image models accurately', () => {
    const seedream = makeModel({
      model_name: 'seedream-5.5',
      supported_endpoint_types: ['image-generation', 'image-edits'],
    })
    const nanoBanana = makeModel({
      model_name: 'nano-banana-2',
      supported_endpoint_types: [
        'gemini',
        'openai',
        'anthropic',
        'image-generation',
      ],
    })
    const dalle3 = makeModel({
      model_name: 'dall-e-3',
      supported_endpoint_types: ['image-generation'],
    })
    const unknownImage = makeModel({
      model_name: 'custom/studio-painter',
      supported_endpoint_types: ['image-generation'],
    })

    expect(
      resolveComparisonFacts(seedream, 'image', {
        t: identityT,
        locale: 'en-US',
      })
    ).toEqual([
      'Text · Image',
      'Image (PNG / JPEG)',
      'Text to Image · Image to image · Layer decomposition · Background alpha',
    ])
    expect(
      resolveComparisonFacts(nanoBanana, 'image', {
        t: identityT,
        locale: 'en-US',
      })
    ).toEqual([
      'Text · Image',
      'Image (512px / 1K / 2K / 4K)',
      'Text to Image · Image to image · Web search · Image search',
    ])
    expect(resolveComparisonFormats(nanoBanana, 'image', {})).toBe(
      'generateContent · Images'
    )
    const nanoBanana3 = makeModel({
      model_name: 'gemini-nano-banana-3',
      supported_endpoint_types: ['gemini', 'openai'],
    })
    expect(
      resolveImageModelProfile('gemini-nano-banana-3').outputFormats
    ).toEqual(['png', 'jpeg'])
    expect(
      resolveComparisonFacts(nanoBanana3, 'image', {
        t: identityT,
        locale: 'en-US',
      })
    ).toEqual([
      'Text · Image',
      'Image (1K / 2K / 4K / 8K)',
      'Text to Image · Image to image · Background alpha · Direct upscale · Layered SVG · Web search · Image search',
    ])
    expect(resolveComparisonFormats(nanoBanana3, 'image', {})).toBe(
      'generateContent'
    )
    expect(
      resolveComparisonFacts(dalle3, 'image', {
        t: identityT,
        locale: 'en-US',
      })
    ).toEqual(['Text', 'Image', 'Text to Image'])
    expect(
      resolveComparisonFacts(unknownImage, 'image', {
        t: identityT,
        locale: 'en-US',
      })
    ).toEqual(['Text', 'Image', 'Text to Image'])
  })

  it('derives video facts and filters non-video endpoints while avoiding fabricated specs for generic models', () => {
    const seedance = makeModel({
      model_name: 'seedance-2.5',
      supported_endpoint_types: ['openai', 'anthropic', 'openai-video'],
    })
    const genericVideo = makeModel({
      model_name: 'custom/video-maker',
      supported_endpoint_types: ['openai-video'],
    })

    const seedanceFacts = resolveComparisonFacts(seedance, 'video', {
      t: identityT,
      locale: 'en-US',
    })
    expect(seedanceFacts[0]).toContain('Text')
    expect(seedanceFacts[0]).toContain('Image')
    expect(seedanceFacts[1]).toContain('Video')
    expect(seedanceFacts[1]).toContain('1080p')
    expect(seedanceFacts[2]).toContain('Text to Video')
    expect(seedanceFacts[2]).toContain('Image to Video')
    expect(resolveComparisonFormats(seedance, 'video', {})).toBe('Videos')

    expect(
      resolveComparisonFacts(genericVideo, 'video', {
        t: identityT,
        locale: 'en-US',
      })
    ).toEqual(['Text', 'Video', 'Text to Video'])
  })

  it('parses chat context window tags when context_length is absent and ignores image resolution tags', () => {
    expect(
      resolveComparisonContextWindow(
        makeModel({ tags: '推理,1M,@mr:catalog:v1=text' }),
        'en-US'
      )
    ).toBe('1M')
    expect(
      resolveComparisonContextWindow(
        makeModel({ tags: '200K 上下文,低延迟' }),
        'en-US'
      )
    ).toBe('200K')
    expect(
      resolveComparisonContextWindow(makeModel({ tags: '4K,2K' }), 'en-US')
    ).toBeUndefined()
    expect(
      resolveComparisonContextWindow(
        makeModel({ context_length: 98304, tags: '128K' }),
        'en-US'
      )
    ).toBe('98,304')
  })
})
