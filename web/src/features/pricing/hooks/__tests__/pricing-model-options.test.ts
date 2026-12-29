import { expect, it } from 'vitest'

import type { PricingModel } from '../../types'
import { groupPricingModels } from '../use-pricing-data'

it('isolates contradictory v2 group specifications before narrowing and preserves legitimate modes', () => {
  const model: PricingModel = {
    id: 1,
    model_name: 'shared',
    quota_type: 0,
    model_ratio: 1,
    completion_ratio: 1,
    enable_groups: ['a', 'b'],
    model_contract: {
      version: 'rev',
      spec_version: 2,
      variants: ['a', 'b'].flatMap((group) => [
        {
          group,
          category: 'video',
          protocol: 'video-api',
          endpoints: ['openai-video'],
          capabilities: { modes: ['text'], durations: [8] },
        },
        {
          group,
          category: 'video',
          protocol: 'video-api',
          endpoints: ['openai-video'],
          capabilities: { modes: ['image'], durations: [5] },
        },
        {
          group,
          category: 'image',
          protocol: 'openai-images',
          endpoints: ['image-generation'],
          capabilities: { max_images: group === 'a' ? 1 : 0 },
        },
      ]),
    },
  }
  const grouped = groupPricingModels([model], ['a', 'b'], ['b'])
  for (const group of ['a', 'b', 'auto']) {
    const scoped = grouped.get(group)?.[0].model_contract
    expect(scoped?.spec_version).toBe(2)
    expect(scoped?.variants.map((item) => item.capabilities.modes)).toEqual([
      ['text'],
      ['image'],
    ])
  }
  expect(model.model_contract?.variants).toHaveLength(6)
})

it('does not re-open a denied group after scoping and keeps native tools available', () => {
  const model: PricingModel = {
    id: 1,
    model_name: 'video-upscale',
    quota_type: 1,
    model_ratio: 1,
    completion_ratio: 1,
    enable_groups: ['a', 'b'],
    model_contract: {
      version: 'rev',
      spec_version: 2,
      variants: [
        {
          category: 'video',
          protocol: 'video-api',
          group: 'a',
          endpoints: ['openai-video'],
          native_only: true,
          capabilities: {},
        },
      ],
    },
  }
  const grouped = groupPricingModels([model], ['a', 'b'], ['a'])
  expect(grouped.get('a')?.[0].model_name).toBe('video-upscale')
  expect(grouped.get('b')).toEqual([])
  expect(grouped.get('auto')).toHaveLength(1)
})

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

it('previews the first authorized group without borrowing another offer on Auto', () => {
  const offer: PricingModel = {
    id: 1,
    model_name: 'example',
    quota_type: 0,
    model_ratio: 1,
    completion_ratio: 1,
    enable_groups: ['a', 'b'],
    model_contract: {
      version: 'listing',
      spec_version: 2,
      group_scoped: true,
      variants: ['a', 'b'].map((group) => ({
        category: 'image',
        protocol: 'openai-images',
        group,
        endpoints: ['image-generation'],
        capabilities: { max_outputs: group === 'a' ? 1 : 16 },
      })),
    },
  }
  const view = groupPricingModels([offer], ['a', 'b'], ['b', 'a'])
  expect(view.get('auto')?.[0].model_contract?.variants).toEqual([
    offer.model_contract?.variants[1],
  ])
  expect(view.get('a')?.[0].model_contract?.variants).toEqual([
    offer.model_contract?.variants[0],
  ])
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
