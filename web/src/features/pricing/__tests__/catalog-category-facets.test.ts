import { expect, it } from 'vitest'

import {
  encodeModelCategoryTags,
  getConfiguredModelCategories,
  getModelCategories,
  getModelTaskCapabilities,
  getOrdinaryModelTags,
} from '@/lib/model-task-capabilities'

import {
  filterAndSortModels,
  filterByTasks,
  getCatalogFacets,
  resolveCatalogGroup,
} from '../lib/filters'
import type { PricingModel } from '../types'

it('preserves legacy-only tags at the storage limit when the selected categories match their projection', () => {
  const legacy = '@mr:tasks:v1=i2i+t2i+stt'
  const ordinary = 'a'.repeat(255 - legacy.length - 1)
  const previous = `${ordinary},${legacy}`
  expect(
    encodeModelCategoryTags([ordinary], ['transcription', 'image'], previous)
  ).toBe(previous)
  expect(
    encodeModelCategoryTags(['renamed'], ['image', 'transcription'], previous)
  ).toBe(`renamed,${legacy}`)
  expect(encodeModelCategoryTags([], [], '@mr:tasks:v1=none')).toBe(
    '@mr:tasks:v1=none'
  )
  const automatic = encodeModelCategoryTags([], undefined, legacy)
  expect(automatic).toBe(`${legacy},@mr:catalog:v1=auto`)
  expect(encodeModelCategoryTags([], undefined, automatic)).toBe(automatic)
})

it('preserves fine-grained execution and ordinary tags when the operator changes display categories', () => {
  const original = 'studio,@mr:tasks:v1=i2i+stt'
  expect(getConfiguredModelCategories(original)).toEqual([
    'image',
    'transcription',
  ])
  const edited = encodeModelCategoryTags(
    ['studio'],
    ['video', 'other'],
    original
  )
  expect(getOrdinaryModelTags(edited)).toEqual(['studio'])
  expect(getModelCategories({ tags: edited })).toEqual(['video', 'other'])
  expect(getModelTaskCapabilities({ tags: edited })).toEqual([
    'speech-to-text',
    'image-to-image',
  ])
  const automatic = encodeModelCategoryTags(['studio'], undefined, edited)
  const model = { tags: automatic, supported_endpoint_types: ['openai'] }
  expect(getConfiguredModelCategories(automatic)).toBeUndefined()
  expect(getModelCategories(model)).toEqual(['text'])
  expect(getModelTaskCapabilities(model)).toEqual([
    'speech-to-text',
    'image-to-image',
  ])
})

it('distinguishes explicitly no labels, automatic recognition and uncategorized models', () => {
  const empty = encodeModelCategoryTags([], [])
  expect(
    getModelCategories({ tags: empty, supported_endpoint_types: ['openai'] })
  ).toEqual([])
  const automatic = encodeModelCategoryTags([], undefined, empty)
  expect(getConfiguredModelCategories(automatic)).toBeUndefined()
  expect(
    getModelCategories({
      tags: automatic,
      supported_endpoint_types: ['openai'],
    })
  ).toEqual(['text'])
  expect(
    getModelCategories({ supported_endpoint_types: ['embedding'] })
  ).toEqual(['other'])
})

it('scopes the group picker, displayed price and endpoint options to the selected category', () => {
  const model = {
    id: 1,
    model_ratio: 1,
    completion_ratio: 1,
    model_name: 'shared',
    enable_groups: ['a', 'b', 'c'],
    group_ratio: { a: 0.5, b: 2, c: 0.1 },
    quota_type: 1,
    model_price: 5,
    supported_endpoint_types: ['image-generation', 'openai-video'],
    model_contract: {
      version: 'v1',
      variants: [
        {
          group: 'a',
          category: 'image',
          protocol: 'openai-images',
          endpoints: ['image-generation'],
          capabilities: {},
        },
        {
          group: 'b',
          category: 'video',
          protocol: 'video-api',
          endpoints: ['openai-video'],
          capabilities: {},
        },
      ],
    },
  } as PricingModel
  const imageGroup = getCatalogFacets([model], model.group_ratio ?? {}, {
    selectedGroup: 'a',
  })
  // Task choices can change the active group, but quotes must stay scoped.
  expect(imageGroup.categories).toEqual(['image', 'video'])
  expect(imageGroup.quotaTypes).toEqual(['request'])
  expect(
    getCatalogFacets([model], model.group_ratio ?? {}, { selectedGroup: 'b' })
      .quotaTypes
  ).toEqual(['request', 'video'])
  const visible = filterByTasks([model], ['video'])
  expect(getCatalogFacets(visible, model.group_ratio ?? {}).groups).toEqual([
    'b',
  ])
  expect(resolveCatalogGroup(visible[0])).toMatchObject({
    group: 'b',
    ratio: 2,
  })
  const filters = {
    search: '',
    vendor: 'all',
    group: 'all',
    tasks: ['video'] as const,
    quotaType: 'all',
    endpointType: 'all',
    tag: 'all',
    sortBy: 'name',
  }
  expect(filterAndSortModels([model], { ...filters, group: 'b' })).toHaveLength(
    1
  )
  expect(filterAndSortModels([model], { ...filters, group: 'a' })).toHaveLength(
    0
  )
  expect(
    filterAndSortModels([model], {
      ...filters,
      endpointType: 'image-generation',
    })
  ).toHaveLength(0)
  expect(
    filterAndSortModels([model], { ...filters, group: 'c', tasks: [] })
  ).toHaveLength(0)
  expect(model.model_contract?.variants).toHaveLength(2)
  expect(model.enable_groups).toEqual(['a', 'b', 'c'])
})

it('offers only categories, groups and billing types present in the visible directory', () => {
  const text = {
    model_name: 'chat-model',
    supported_endpoint_types: ['openai'],
    enable_groups: ['default'],
    quota_type: 0,
  } as PricingModel
  expect(getCatalogFacets([text], { default: 1, vip: 2 })).toEqual({
    categories: ['text'],
    groups: ['default'],
    quotaTypes: ['token'],
  })
  expect(getCatalogFacets([], { default: 1 })).toEqual({
    categories: [],
    groups: [],
    quotaTypes: [],
  })
})

it('clusters multiplier groups by vendor and series before sorting by ratio ascending', () => {
  const vendors = [
    { id: 1, name: 'OpenAI' },
    { id: 2, name: 'Anthropic' },
  ]
  const groupRatio = {
    'GPT Fast 「企业」': 0.25,
    'GPT Plus': 0.08,
    'GPT Plus 「稳定」': 0.09,
    'GPT Pro 「稳定」': 0.2,
    'GPT Team': 0.055,
    'GPT UltraFast 「企业」': 0.3,
    'Codex 标准': 0.15,
    'Codex 极速': 0.28,
    'Claude 标准': 0.15,
    'Claude 极速': 0.28,
    通用专线: 0.12,
    default: 1,
  }
  const usableGroups = Object.fromEntries(
    Object.keys(groupRatio)
      .sort()
      .map((name) => [name, name])
  )
  const models = [
    {
      model_name: 'gpt-5.6-sol',
      vendor_id: 1,
      vendor_name: 'OpenAI',
      supported_endpoint_types: ['openai'],
      enable_groups: [
        'GPT Fast 「企业」',
        'GPT Plus',
        'GPT Plus 「稳定」',
        'GPT Pro 「稳定」',
        'GPT Team',
        'GPT UltraFast 「企业」',
        'Codex 标准',
        'Codex 极速',
        '通用专线',
        'default',
      ],
      quota_type: 0,
    },
    {
      model_name: 'claude-4.5',
      vendor_id: 2,
      vendor_name: 'Anthropic',
      supported_endpoint_types: ['anthropic'],
      enable_groups: ['Claude 标准', 'Claude 极速', '通用专线', 'default'],
      quota_type: 0,
    },
  ] as PricingModel[]

  expect(
    getCatalogFacets(models, usableGroups, { groupRatio, vendors }).groups
  ).toEqual([
    'GPT Team',
    'GPT Plus',
    'GPT Plus 「稳定」',
    'GPT Pro 「稳定」',
    'GPT Fast 「企业」',
    'GPT UltraFast 「企业」',
    'Codex 标准',
    'Codex 极速',
    'Claude 标准',
    'Claude 极速',
    '通用专线',
    'default',
  ])
})

it('sorts unprefixed single-vendor groups by ratio ascending and places unconfigured ratios last', () => {
  const models = [
    {
      model_name: 'chat-model',
      vendor_id: 1,
      vendor_name: 'OpenAI',
      supported_endpoint_types: ['openai'],
      enable_groups: ['default', 'vip', 'svip', 'beta', 'alpha'],
      quota_type: 0,
    },
  ] as PricingModel[]

  expect(
    getCatalogFacets(
      models,
      { alpha: '', beta: '', default: '', svip: '', vip: '' },
      { groupRatio: { default: 1, vip: 0.5, svip: 0.3 } }
    ).groups
  ).toEqual(['svip', 'vip', 'default', 'alpha', 'beta'])
})
