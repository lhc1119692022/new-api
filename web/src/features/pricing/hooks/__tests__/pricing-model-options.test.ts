import { expect, it } from 'vitest'

import type { PricingModel } from '../../types'
import { groupPricingModels } from '../use-pricing-data'

it('hides revoked edit endpoints and stale image inputs for a text-only route', () => {
  const endpoints = ['image-generation', 'image-edits']
  const shared: PricingModel = {
    id: 1,
    model_name: 'example',
    quota_type: 0,
    model_ratio: 1,
    completion_ratio: 1,
    enable_groups: ['a', 'b'],
    input_modalities: ['text', 'image'],
    supported_endpoint_types: endpoints,
    model_contract: {
      version: 'v1',
      variants: ['a', 'b'].map((group) => ({
        category: 'image',
        protocol: 'openai-images',
        group,
        endpoints,
        capabilities: { max_images: group === 'a' ? 0 : 1 },
      })),
    },
  }
  const result = groupPricingModels([shared], ['a', 'b'], ['a'])
  for (const group of ['a', 'auto']) {
    expect(result.get(group)?.[0].supported_endpoint_types).toEqual([
      'image-generation',
    ])
    expect(result.get(group)?.[0].input_modalities).toEqual(['text'])
  }
  expect(result.get('b')?.[0].input_modalities).toEqual(['text', 'image'])
  expect(shared.supported_endpoint_types).toEqual(endpoints)
})

it('groups enabled models without merging contracts or endpoints across groups, including auto and legacy all', () => {
  const shared: PricingModel = {
    id: 1,
    model_name: 'shared',
    quota_type: 0,
    model_ratio: 1,
    completion_ratio: 1,
    enable_groups: ['a', 'b', 'c'],
    model_contract: {
      version: 'v1',
      variants: [
        {
          group: 'a',
          category: 'video',
          protocol: 'video-api',
          endpoints: ['openai-video'],
          capabilities: { modes: ['text'] },
        },
        {
          group: 'b',
          category: 'image',
          protocol: 'google-images',
          endpoints: ['gemini'],
          capabilities: {},
        },
      ],
    },
  }
  const legacy: PricingModel = {
    ...shared,
    model_name: 'legacy',
    enable_groups: ['all'],
    model_contract: undefined,
  }
  const result = groupPricingModels([shared, legacy], ['a', 'b', 'c'], ['b'])
  expect(result.get('a')?.[0].supported_endpoint_types).toEqual([
    'openai-video',
  ])
  expect(result.get('auto')?.[0].supported_endpoint_types).toEqual(['gemini'])
  expect(result.get('b')?.[0].model_contract?.variants).toEqual(
    result.get('auto')?.[0].model_contract?.variants
  )
  expect(result.get('c')).toEqual([legacy])
  expect(shared.model_contract?.variants).toHaveLength(2)
  expect(shared.supported_endpoint_types).toBeUndefined()
})
