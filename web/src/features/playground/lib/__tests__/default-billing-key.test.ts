import { afterEach, describe, expect, it } from 'vitest'

import type { PricingModel } from '@/features/pricing/types'

import type { BillingKeySummary } from '../../hooks/use-billing-keys'
import {
  pickDefaultBillingKey,
  readRecentBillingKeyUsage,
  recordRecentBillingKeyUsage,
  resolveQuoteGroup,
} from '../default-billing-key'

const imageModel: PricingModel = {
  id: 1,
  quota_type: 0,
  model_ratio: 1,
  completion_ratio: 1,
  model_name: 'gpt-image-2.6-sunburst',
  input_modalities: ['text', 'image'],
  output_modalities: ['image'],
  supported_endpoint_types: ['image-generation', 'image-edits'],
  enable_groups: ['studio', 'pro'],
}

const chatModel: PricingModel = {
  id: 2,
  quota_type: 0,
  model_ratio: 1,
  completion_ratio: 1,
  model_name: 'gpt-6.2-sol',
  input_modalities: ['text'],
  output_modalities: ['text'],
  supported_endpoint_types: ['openai'],
  enable_groups: ['default', 'studio'],
}

const videoModel: PricingModel = {
  id: 3,
  quota_type: 0,
  model_ratio: 1,
  completion_ratio: 1,
  model_name: 'seedance-2.5',
  input_modalities: ['text', 'image'],
  output_modalities: ['video'],
  supported_endpoint_types: ['openai-video'],
  enable_groups: ['video-vip'],
}

const catalogModels = [imageModel, chatModel, videoModel]

function makeKey(
  overrides: Partial<BillingKeySummary> & Pick<BillingKeySummary, 'id' | 'name'>
): BillingKeySummary {
  return {
    group: 'studio',
    status: 1,
    expires: -1,
    hasQuota: true,
    createdTime: 1000,
    accessedTime: 1000,
    ...overrides,
  }
}

afterEach(() => {
  localStorage.clear()
})

it('does not prefer a recent key when only another group offers the requested modality', () => {
  const selected = pickDefaultBillingKey({
    eligible: [
      makeKey({ id: 1, name: 'recent', accessedTime: 3000 }),
      makeKey({ id: 2, name: 'image', group: 'pro' }),
    ],
    activeMode: 'image',
    userGroup: 'studio',
    requestedModel: imageModel.model_name,
    catalogModels: [
      {
        ...imageModel,
        model_contract: {
          version: 'v1',
          variants: [
            {
              group: 'studio',
              category: 'text',
              protocol: 'messages',
              endpoints: ['anthropic'],
              capabilities: {},
            },
            {
              group: 'pro',
              category: 'image',
              protocol: 'openai-images',
              endpoints: ['image-generation'],
              capabilities: {},
            },
          ],
        },
      },
    ],
  })
  expect(selected?.id).toBe(2)
})

it('prefers the requested preset group over a newer key for the same model', () => {
  const key = pickDefaultBillingKey({
    eligible: [
      makeKey({ id: 2, name: 'recent', accessedTime: 3000 }),
      makeKey({ id: 1, name: 'target', group: 'pro' }),
    ],
    userGroup: 'studio',
    activeMode: 'image',
    requestedModel: imageModel.model_name,
    requestedGroup: 'pro',
    catalogModels,
  })
  expect(key?.id).toBe(1)
})

it.each([
  { effective: ['studio'], expected: 1 },
  { effective: [], expected: 1 },
  { effective: ['pro'], expected: 2 },
  { effective: null, expected: 2 },
  { effective: undefined, expected: 2 },
])(
  'uses the effective auto groups $effective when selecting a default key',
  ({ effective, expected }) => {
    const key = pickDefaultBillingKey({
      eligible: [
        makeKey({
          id: 2,
          name: 'auto',
          group: 'auto',
          autoGroups: ['pro'],
          tokenAutoGroups: effective,
          accessedTime: 3000,
        }),
        makeKey({ id: 1, name: 'target', group: 'pro' }),
      ],
      userGroup: 'studio',
      activeMode: 'image',
      requestedModel: imageModel.model_name,
      catalogModels: [{ ...imageModel, enable_groups: ['pro'] }],
      autoGroups: ['pro'],
    })
    expect(key?.id).toBe(expected)
  }
)

it('uses the key priority for addressable identical offers and never substitutes another group for explicit pricing', () => {
  const key = makeKey({
    id: 8,
    name: 'auto',
    group: 'auto',
    tokenAutoGroups: ['pro', 'studio'],
  })
  const contract: NonNullable<PricingModel['model_contract']> = {
    version: 'rev',
    spec_version: 2,
    variants: ['studio', 'pro'].map((group) => ({
      group,
      category: 'image',
      protocol: 'openai-images',
      variant_id: group,
      endpoints: ['image-generation'],
      capabilities: { modes: ['text'], max_images: 0 },
    })),
  }
  const model = { ...imageModel, model_contract: contract }
  expect(resolveQuoteGroup('auto', model, key, ['studio'], [])).toBe('pro')
  expect(resolveQuoteGroup('studio', model, key, ['pro'], [])).toBe('studio')
  expect(
    resolveQuoteGroup(
      'auto',
      model,
      { ...key, tokenAutoGroups: [] },
      ['studio'],
      []
    )
  ).toBe('auto')
  contract.variants[0].capabilities.max_images = 1
  expect(resolveQuoteGroup('auto', model, key, ['studio'], [])).toBe('auto')
})

it('does not show the first auto price when routes can change with input', () => {
  const key = makeKey({
    id: 8,
    name: 'auto',
    group: 'auto',
    tokenAutoGroups: ['studio', 'pro'],
  })
  const contract: NonNullable<PricingModel['model_contract']> = {
    version: 'v1',
    variants: ['studio', 'pro'].map((group) => ({
      group,
      category: 'image',
      protocol: 'openai-images',
      endpoints: ['image-generation'],
      capabilities: {},
    })),
  }
  const model = { ...imageModel, model_contract: contract }
  expect(resolveQuoteGroup('auto', model, key, [], [])).toBe('auto')
  contract.variants.shift()
  expect(resolveQuoteGroup('auto', model, key, [], [])).toBe('pro')
})

describe('recent billing key usage storage', () => {
  it('stores per-owner usage timestamps without leaking across owners or exceeding the limit', () => {
    for (let id = 1; id <= 25; id++) {
      recordRecentBillingKeyUsage(7, id, 100 + id)
    }
    recordRecentBillingKeyUsage(9, 999, 500)

    const owner7 = readRecentBillingKeyUsage(7)
    expect(Object.keys(owner7)).toHaveLength(20)
    expect(owner7[25]).toBe(125)
    expect(owner7[1]).toBeUndefined()
    expect(owner7[999]).toBeUndefined()
    expect(readRecentBillingKeyUsage(9)).toEqual({ 999: 500 })
  })

  it('ignores malformed storage entries safely', () => {
    localStorage.setItem('playground.recentBillingKeys:3', '{not-json')
    expect(readRecentBillingKeyUsage(3)).toEqual({})
    localStorage.setItem(
      'playground.recentBillingKeys:3',
      JSON.stringify({ '-1': 100, abc: 200, '12': -5, '15': 300 })
    )
    expect(readRecentBillingKeyUsage(3)).toEqual({ 15: 300 })
  })
})

describe('pickDefaultBillingKey', () => {
  it('returns undefined when no eligible keys exist', () => {
    expect(
      pickDefaultBillingKey({
        eligible: [],
        userGroup: 'default',
        activeMode: 'image',
        catalogModels,
      })
    ).toBeUndefined()
  })

  it('prefers the most recently used compatible key across server accessedTime and local recentUsage', () => {
    const olderCreatedMostUsed = makeKey({
      id: 1,
      name: 'Older used',
      createdTime: 100,
      accessedTime: 500,
    })
    const newerCreated = makeKey({
      id: 2,
      name: 'Newer idle',
      createdTime: 300,
      accessedTime: 300,
    })
    const localRecent = makeKey({
      id: 3,
      name: 'Local recent',
      createdTime: 200,
      accessedTime: 200,
    })

    expect(
      pickDefaultBillingKey({
        eligible: [newerCreated, olderCreatedMostUsed],
        userGroup: 'default',
        activeMode: 'image',
        requestedModel: imageModel.model_name,
        catalogModels,
      })?.id
    ).toBe(1)

    expect(
      pickDefaultBillingKey({
        eligible: [newerCreated, olderCreatedMostUsed, localRecent],
        userGroup: 'default',
        activeMode: 'image',
        requestedModel: imageModel.model_name,
        catalogModels,
        recentUsage: { 3: 900 },
      })?.id
    ).toBe(3)
  })

  it('falls back to the latest created key (createdTime then id) when usage timestamps tie', () => {
    const earliest = makeKey({
      id: 10,
      name: 'First',
      createdTime: 100,
      accessedTime: 100,
    })
    const newerTime = makeKey({
      id: 11,
      name: 'Second',
      createdTime: 200,
      accessedTime: 200,
    })
    const sameTimeHigherId = makeKey({
      id: 12,
      name: 'Third',
      createdTime: 200,
      accessedTime: 200,
    })

    expect(
      pickDefaultBillingKey({
        eligible: [earliest, newerTime, sameTimeHigherId],
        userGroup: 'default',
        activeMode: 'image',
        requestedModel: imageModel.model_name,
        catalogModels,
      })?.id
    ).toBe(12)
  })

  it('skips keys blocked by group, route policy, model limits, or groupInvalidReason', () => {
    const invalidGroupKey = makeKey({
      id: 99,
      name: 'Deleted group',
      group: 'studio',
      groupInvalidReason: 'group_deleted',
      accessedTime: 9000,
    })
    const wrongGroupKey = makeKey({
      id: 98,
      name: 'Wrong group',
      group: 'default',
      accessedTime: 8000,
    })
    const smartPolicyKey = makeKey({
      id: 97,
      name: 'Smart routing',
      group: 'auto',
      routePolicy: 'cost_first',
      accessedTime: 7000,
    })
    const limitedOtherKey = makeKey({
      id: 96,
      name: 'Limited other',
      group: 'studio',
      modelLimitsEnabled: true,
      modelLimits: ['gpt-6.2-sol'],
      accessedTime: 6000,
    })
    const validKey = makeKey({
      id: 50,
      name: 'Matching studio',
      group: 'studio',
      modelLimitsEnabled: true,
      modelLimits: [imageModel.model_name],
      accessedTime: 1000,
    })

    expect(
      pickDefaultBillingKey({
        eligible: [
          invalidGroupKey,
          wrongGroupKey,
          smartPolicyKey,
          limitedOtherKey,
          validKey,
        ],
        userGroup: 'default',
        activeMode: 'image',
        requestedModel: imageModel.model_name,
        catalogModels,
        autoGroups: ['studio'],
      })?.id
    ).toBe(50)
  })

  it('matches auto group keys via key.autoGroups and global autoGroups', () => {
    const autoWithKeyGroups = makeKey({
      id: 21,
      name: 'Auto video',
      group: 'auto',
      autoGroups: ['video-vip'],
      accessedTime: 300,
    })
    const autoOther = makeKey({
      id: 22,
      name: 'Auto studio',
      group: 'auto',
      autoGroups: ['studio'],
      accessedTime: 500,
    })

    expect(
      pickDefaultBillingKey({
        eligible: [autoOther, autoWithKeyGroups],
        userGroup: 'default',
        activeMode: 'video',
        requestedModel: videoModel.model_name,
        catalogModels,
        autoGroups: ['default'],
      })?.id
    ).toBe(21)

    const autoInheritingGlobal = makeKey({
      id: 23,
      name: 'Auto global',
      group: 'auto',
      accessedTime: 600,
    })
    expect(
      pickDefaultBillingKey({
        eligible: [autoOther, autoInheritingGlobal],
        userGroup: 'default',
        activeMode: 'video',
        requestedModel: videoModel.model_name,
        catalogModels,
        autoGroups: ['video-vip'],
      })?.id
    ).toBe(23)
  })

  it('matches active mode when no requestedModel is provided', () => {
    const chatOnlyKey = makeKey({
      id: 30,
      name: 'Chat key',
      group: 'default',
      accessedTime: 900,
    })
    const videoKey = makeKey({
      id: 31,
      name: 'Video key',
      group: 'video-vip',
      accessedTime: 400,
    })

    expect(
      pickDefaultBillingKey({
        eligible: [chatOnlyKey, videoKey],
        userGroup: 'default',
        activeMode: 'video',
        catalogModels,
      })?.id
    ).toBe(31)
  })

  it('falls back to the most active valid key when catalog is empty or no key supports the model', () => {
    const older = makeKey({
      id: 40,
      name: 'Older',
      group: 'unlisted',
      accessedTime: 100,
    })
    const latest = makeKey({
      id: 41,
      name: 'Latest',
      group: 'unlisted',
      accessedTime: 400,
    })

    expect(
      pickDefaultBillingKey({
        eligible: [older, latest],
        userGroup: 'default',
        activeMode: 'video',
        requestedModel: videoModel.model_name,
        catalogModels,
      })?.id
    ).toBe(41)

    expect(
      pickDefaultBillingKey({
        eligible: [older, latest],
        userGroup: 'default',
        activeMode: 'video',
        requestedModel: videoModel.model_name,
        catalogModels: [],
      })?.id
    ).toBe(41)
  })
})
