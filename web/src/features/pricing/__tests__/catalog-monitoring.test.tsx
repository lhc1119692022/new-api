import { readFileSync } from 'node:fs'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, renderHook, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { formatTimestampToDate } from '@/lib/format'
import {
  scopeModelContract,
  withGroupContract,
  type ModelContract,
} from '@/lib/model-contract'

import { ModelDetailsApi } from '../components/model-details-api'
import { ZmModelCardGrid } from '../components/zm-model-card-grid'
import { usePricingData } from '../hooks/use-pricing-data'
import { getCatalogFacets } from '../lib/filters'
import { resolveDisplayGroup } from '../lib/model-helpers'
import type { PricingModel } from '../types'

const navigate = vi.fn()
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  useNavigate: () => navigate,
}))

const start = Date.parse('2026-01-01T00:00:00Z') / 1000
const end = start + 23 * 3600 + 1800
const models: PricingModel[] = ['sampled', 'failed', 'idle'].map(
  (name, index) => ({
    id: index + 1,
    model_name: name,
    quota_type: 0,
    model_ratio: 1,
    completion_ratio: 1,
    enable_groups: ['shared', 'premium'],
  })
)

let client: QueryClient
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})
afterEach(() => {
  client.clear()
  vi.restoreAllMocks()
})

function renderCatalog(selectedGroup?: string) {
  render(
    <QueryClientProvider client={client}>
      <ZmModelCardGrid
        models={models}
        onModelClick={vi.fn()}
        selectedGroup={selectedGroup}
      />
    </QueryClientProvider>
  )
}

it.each([
  { vendors: undefined, name: 'Inline' },
  { vendors: null, name: 'Inline' },
  { vendors: [], name: 'Inline' },
  { vendors: [{ id: 7, name: 'Directory' }], name: 'Directory' },
])(
  'keeps valid models and inline metadata with vendor directory $vendors',
  ({ vendors, name }) => {
    client.setQueryData(['status'], {})
    client.setQueryData(['pricing'], {
      success: true,
      vendors,
      data: [
        {
          ...models[0],
          vendor_id: 7,
          vendor_name: 'Inline',
          vendor_icon: 'Icon',
        },
      ],
      group_ratio: { shared: 0.5 },
    })
    const { result } = renderHook(() => usePricingData(false), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    })
    expect(result.current.modelsReady).toBe(true)
    expect(result.current.catalogReady).toBe(false)
    expect(result.current.modelsByGroup.get('shared')).toMatchObject([
      { model_name: 'sampled', vendor_name: name, vendor_icon: 'Icon' },
    ])
    expect(result.current.vendors).toEqual(vendors ?? [])
  }
)

it('keeps empty contracts out of creation without erasing specialist prices or legacy models', async () => {
  const contract = { version: 'v1', variants: [] }
  const image = {
    ...models[0],
    tags: '@mr:catalog:v1=image',
    supported_endpoint_types: ['image-generation'],
  }
  const audio = {
    ...models[1],
    tags: '@mr:catalog:v1=audio',
    supported_endpoint_types: ['music-generation'],
  }
  const tool = {
    ...models[2],
    tags: '@mr:catalog:v1=transcription',
    supported_endpoint_types: ['audio-transcriptions'],
    model_contract: contract,
  }
  client.setQueryData(['pricing'], {
    success: true,
    vendors: [],
    group_ratio: { shared: 0.9 },
    usable_group: { shared: {} },
    data: [
      { ...image, model_contract: contract },
      { ...audio, model_contract: contract },
      tool,
      { ...image, id: 4, model_name: 'legacy' },
      { ...audio, id: 5, model_name: 'legacy-music' },
      {
        ...audio,
        id: 6,
        model_name: 'speech',
        supported_endpoint_types: ['audio-speech'],
      },
    ],
  })
  client.setQueryData(['status'], {})
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { models: [] } },
  })
  const catalog: { current?: ReturnType<typeof usePricingData> } = {}
  function Directory() {
    const data = usePricingData(false)
    catalog.current = data
    return <ZmModelCardGrid models={data.models} onModelClick={vi.fn()} />
  }
  render(
    <QueryClientProvider client={client}>
      <Directory />
    </QueryClientProvider>
  )
  const cards = await screen.findAllByRole('article')
  expect(
    cards.map(
      (card) => !!within(card).queryByRole('button', { name: 'Create' })
    )
  ).toEqual([false, false, false, true, false, true])
  if (!catalog.current) throw new Error('Expected the pricing directory')
  expect(catalog.current.models[0].model_contract).toEqual(contract)
  const specialist = catalog.current.models[2]
  expect(specialist.supported_endpoint_types).toEqual(['audio-transcriptions'])
  expect(resolveDisplayGroup(specialist)).toMatchObject({
    group: 'shared',
    ratio: 0.9,
  })
  expect(getCatalogFacets([specialist], { shared: {} }).categories).toEqual([
    'transcription',
  ])
  expect(
    catalog.current.modelsByGroup.get('shared')?.map((row) => row.model_name)
  ).toEqual(['legacy', 'legacy-music', 'speech'])
})

it('passes the selected price group when opening the creation workspace', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { models: [] } },
  })
  render(
    <QueryClientProvider client={client}>
      <ZmModelCardGrid
        models={[{ ...models[0], output_modalities: ['image'] }]}
        selectedGroup='premium'
        onModelClick={vi.fn()}
      />
    </QueryClientProvider>
  )
  await userEvent.setup().click(screen.getByRole('button', { name: 'Create' }))
  expect(navigate).toHaveBeenCalledWith({
    to: '/playground',
    search: { mode: 'image', model: models[0].model_name, group: 'premium' },
  })
})

it('gives each catalog card one surface from the shared grid', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: { window_start: start, window_end: end, models: [] },
    },
  })
  renderCatalog()
  await screen.findAllByText('Not monitored')
  const styles = readFileSync('src/styles/elevenlabs-spec.css', 'utf8')
  render(<style>{styles}</style>)

  for (const card of screen.getAllByRole('article')) {
    expect(card.parentElement).toHaveClass('flat-grid', 'is-cells')
  }
})

it('displays only fixed-window observations, scopes requests to a selected group, and reserves red for below 30% availability', async () => {
  const request = vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        window_start: start,
        window_end: end,
        models: [
          {
            model_name: 'sampled',
            success_rate: 30.5,
            recent_success_series: [
              { ts: start - 3600, success_rate: 100 },
              { ts: start, success_rate: 30.5 },
              { ts: end + 3600, success_rate: 100 },
            ],
          },
          {
            model_name: 'failed',
            success_rate: 25,
            recent_success_series: [{ ts: start, success_rate: 25 }],
          },
        ],
        recent_success_series: {
          idle: [{ ts: start - 3 * 86400, success_rate: 100 }],
        },
      },
    },
  })
  renderCatalog('premium')
  const [sampled, failed, idle] = screen.getAllByRole('article')
  expect(await within(sampled).findByText('30.50%')).toBeVisible()
  expect(within(sampled).getByText('premium')).toBeVisible()
  expect(
    within(sampled).getByTitle(
      (label) =>
        label.includes(formatTimestampToDate(start)) &&
        label.includes(formatTimestampToDate(end))
    )
  ).toBeVisible()
  const sampledTicks = [
    ...within(sampled).getByRole('img', {
      name: 'Sampled request success rates',
    }).children,
  ]
  expect(sampledTicks).toHaveLength(24)
  expect(
    sampledTicks.filter((tick) => tick.getAttribute('data-state') === 'warn')
  ).toHaveLength(1)
  expect(
    sampledTicks.filter((tick) => tick.getAttribute('data-state') === 'err')
  ).toHaveLength(0)
  expect(
    sampledTicks.filter((tick) => tick.getAttribute('data-state') === 'empty')
  ).toHaveLength(23)
  expect(sampledTicks[0]).toHaveAttribute(
    'title',
    `${formatTimestampToDate(start)} · 30.50%`
  )
  expect(sampledTicks[1]).not.toHaveAttribute('title')

  expect(within(failed).getByText('25.00%')).toBeVisible()
  const failedTicks = [
    ...within(failed).getByRole('img', {
      name: 'Sampled request success rates',
    }).children,
  ]
  expect(
    failedTicks.filter((tick) => tick.getAttribute('data-state') === 'err')
  ).toHaveLength(1)
  expect(within(idle).getByText('Not monitored')).toBeVisible()
  expect(
    within(idle).queryByRole('img', { name: 'Sampled request success rates' })
  ).toBeNull()
  const idleTicks = [...idle.querySelectorAll('.zm-uptime-tick')]
  expect(idleTicks).toHaveLength(24)
  expect(
    idleTicks.every((tick) => tick.getAttribute('data-state') === 'empty')
  ).toBe(true)

  expect(request).toHaveBeenCalledWith('/api/perf-metrics/summary', {
    params: { hours: 24, recent_model: undefined, group: 'premium' },
    paramsSerializer: { indexes: null },
  })
})

it('reports a metrics failure without showing uptime, dates or sample bars', async () => {
  vi.spyOn(api, 'get').mockRejectedValue(new Error('unavailable'))
  renderCatalog()
  expect(await screen.findAllByText('Monitoring unavailable')).toHaveLength(3)
  expect(screen.queryByText(/%/)).toBeNull()
  expect(
    screen.queryByRole('img', { name: 'Sampled request success rates' })
  ).toBeNull()
  const cards = screen.getAllByRole('article')
  for (const card of cards) {
    const ticks = [...card.querySelectorAll('.zm-uptime-tick')]
    expect(ticks).toHaveLength(24)
    expect(
      ticks.every((tick) => tick.getAttribute('data-state') === 'empty')
    ).toBe(true)
  }
})

it('shows best-group scope when unfiltered and grades ticks across 95%, 80%, 30%, and below-30% thresholds', async () => {
  const request = vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        window_start: start,
        window_end: end,
        models: [
          {
            model_name: 'sampled',
            best_group: 'Claude Kiro',
            success_rate: 88.5,
            recent_success_series: [
              { ts: start + 2 * 3600, success_rate: 95 },
              { ts: start + 10 * 3600, success_rate: 80 },
              { ts: start + 18 * 3600, success_rate: 30 },
              { ts: start + 23 * 3600, success_rate: 0 },
            ],
          },
          {
            model_name: 'failed',
            best_group: 'Claude AWS',
            success_rate: 20,
            recent_success_series: [
              { ts: start + 23 * 3600, success_rate: 20 },
            ],
          },
        ],
      },
    },
  })
  renderCatalog()
  const [sampled, failed] = screen.getAllByRole('article')
  expect(await within(sampled).findByText('88.50%')).toBeVisible()
  expect(within(sampled).getByText('Best group')).toBeVisible()
  expect(
    within(sampled).getByTitle((label) =>
      label.includes('Best group: Claude Kiro')
    )
  ).toBeVisible()
  const ticks = [
    ...within(sampled).getByRole('img', {
      name: 'Sampled request success rates',
    }).children,
  ]
  expect(ticks).toHaveLength(24)
  expect(ticks[0]).toHaveAttribute('data-state', 'empty')
  expect(ticks[2]).toHaveAttribute('data-state', 'ok')
  expect(ticks[2]).toHaveClass('is-ok')
  expect(ticks[10]).toHaveAttribute('data-state', 'good')
  expect(ticks[10]).toHaveClass('is-good')
  expect(ticks[18]).toHaveAttribute('data-state', 'warn')
  expect(ticks[18]).toHaveClass('is-warn')
  expect(ticks[23]).toHaveAttribute('data-state', 'warn')
  expect(ticks[23]).toHaveClass('is-warn')
  expect(
    ticks.filter((tick) => tick.getAttribute('data-state') === 'empty')
  ).toHaveLength(20)

  const failedTicks = [
    ...within(failed).getByRole('img', {
      name: 'Sampled request success rates',
    }).children,
  ]
  expect(failedTicks[23]).toHaveAttribute('data-state', 'err')
  expect(failedTicks[23]).toHaveClass('is-err')

  expect(request).toHaveBeenCalledWith('/api/perf-metrics/summary', {
    params: { hours: 24, recent_model: undefined },
    paramsSerializer: { indexes: null },
  })
})

it.each([
  ['gpt-image-2.6-flare', 'n=4'],
  ['grok-imagine-image-2.0', 'n=4'],
  ['seedream-5.0-pro', 'sequential_image_generation_options.max_images'],
  ['midjourney-v9', 'one task'],
  ['midjourney-v9', 'Fast V9 does not support follow-ups'],
  ['midjourney-v9-单张', 'One image per request'],
  ['midjourney-niji-8', 'One image per request'],
  ['midjourney-niji-8', 'input_images'],
  ['midjourney-v9-4k', 'One image per request'],
])('explains the batch contract for %s in API details', (name, hint) => {
  client.setQueryData(['status'], {})
  render(
    <QueryClientProvider client={client}>
      <ModelDetailsApi
        model={{
          ...models[0],
          model_name: name,
          supported_endpoint_types: ['image-generation'],
        }}
        endpointMap={{ 'image-generation': { path: '/v1/images/generations' } }}
      />
    </QueryClientProvider>
  )
  expect(document.body).toHaveTextContent(hint)
})

it('uses Gemini image fields and authentication for a native image alias in the public examples', async () => {
  client.setQueryData(['status'], {})
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={client}>
      <ModelDetailsApi
        model={{
          ...models[0],
          model_name: 'native-photo',
          supported_endpoint_types: ['gemini'],
          model_contract: {
            version: 'v1',
            variants: [
              {
                group: 'shared',
                category: 'image',
                protocol: 'google-images',
                endpoints: ['gemini'],
                capabilities: {
                  modes: ['text'],
                  max_images: 0,
                  resolutions: ['2K'],
                  aspect_ratios: ['4:3'],
                },
              },
            ],
          },
        }}
        endpointMap={{
          gemini: { path: '/v1beta/models/{model}:generateContent' },
        }}
      />
    </QueryClientProvider>
  )
  for (const name of ['cURL', 'Python', 'TypeScript', 'JavaScript']) {
    await user.click(screen.getByRole('tab', { name }))
    expect(document.body).toHaveTextContent('x-goog-api-key')
    expect(document.body).toHaveTextContent('"aspectRatio": "4:3"')
    expect(document.body).toHaveTextContent('"imageSize": "2K"')
  }
})

it('limits the public image sample to the contract instead of offering a disabled edit endpoint', () => {
  client.setQueryData(['status'], {})
  const endpoints = ['image-generation', 'image-edits']
  render(
    <QueryClientProvider client={client}>
      <ModelDetailsApi
        model={{
          ...models[0],
          model_name: 'gpt-image-2.6-flare',
          supported_endpoint_types: endpoints,
          model_contract: {
            version: 'v1',
            variants: [
              {
                group: 'shared',
                category: 'image',
                protocol: 'openai-images',
                endpoints,
                capabilities: {
                  modes: ['text'],
                  max_images: 0,
                  resolutions: ['2K'],
                  aspect_ratios: ['4:3'],
                },
              },
            ],
          },
        }}
        endpointMap={{
          'image-generation': { path: '/v1/images/generations' },
          'image-edits': { path: '/v1/images/edits' },
        }}
      />
    </QueryClientProvider>
  )
  expect(screen.queryByRole('tab', { name: 'image-edits' })).toBeNull()
  expect(document.body).toHaveTextContent('"size": "2048x1536"')
})

it.each(['flux-3-image', 'seedream-5.0-pro'])(
  'uses declared v2 parameter defaults and limits rather than the public sample for %s',
  (model_name) => {
    client.setQueryData(['status'], {})
    render(
      <QueryClientProvider client={client}>
        <ModelDetailsApi
          model={{
            ...models[0],
            model_name,
            model_contract: {
              version: 'image-defaults',
              spec_version: 2,
              variants: [
                {
                  group: 'shared',
                  category: 'image',
                  protocol: 'openai-images',
                  endpoints: ['image-generation'],
                  capabilities: {
                    modes: ['text'],
                    max_outputs: 3,
                    qualities: ['high', 'low'],
                    default_quality: 'low',
                  },
                },
              ],
            },
          }}
          endpointMap={{
            'image-generation': { path: '/v1/images/generations' },
          }}
        />
      </QueryClientProvider>
    )
    expect(document.body).toHaveTextContent('"quality": "low"')
    expect(document.body).toHaveTextContent('1–3')
    expect(document.body).not.toHaveTextContent('"size":')
    expect(document.body).not.toHaveTextContent('"resolution":')
    expect(document.body).not.toHaveTextContent('sequential_image_generation')
    expect(document.body).not.toHaveTextContent(
      'size / quality / image / images'
    )
  }
)

it('selects only the requested group from a group-scoped price listing', () => {
  const listing = {
    version: 'listing',
    spec_version: 2,
    group_scoped: true,
    variants: ['direct', 'transfer'].map((group) => ({
      group,
      category: 'image' as const,
      protocol: 'openai-images' as const,
      endpoints: ['image-generation'],
      capabilities: { max_outputs: group === 'transfer' ? 16 : 1 },
    })),
  } as ModelContract
  const catalog = withGroupContract({ model_contract: listing })
  expect(catalog.model_contract.variants).toHaveLength(2)
  expect(
    withGroupContract(catalog, 'transfer').model_contract.variants
  ).toEqual([listing.variants[1]])
  expect(scopeModelContract(listing, 'transfer')?.variants).toEqual([
    listing.variants[1],
  ])
  expect(scopeModelContract(listing, 'direct')?.variants).toEqual([
    listing.variants[0],
  ])
  expect(scopeModelContract(listing, 'missing')?.variants).toEqual([])
  expect(scopeModelContract(listing, 'auto')?.variants).toEqual([])
  expect(
    scopeModelContract({ ...listing, group_scoped: false }, 'direct')?.variants
  ).toEqual([])
})

it('distinguishes independent outputs, layer limits and per-reference charges in the public API panel', () => {
  client.setQueryData(['status'], {})
  render(
    <QueryClientProvider client={client}>
      <ModelDetailsApi
        model={{
          ...models[0],
          model_name: 'seedream-5.0-pro',
          billing_mode: 'tiered_expr',
          billing_expr:
            '(param("size") in ["1K","1k","1024x1024"] ? tier("1k", fixed(0.22)) : tier("2k", fixed(0.43))) * image_count',
          model_contract: {
            version: 'image-v2',
            spec_version: 2,
            variants: [
              {
                group: 'shared',
                category: 'image',
                protocol: 'openai-images',
                endpoints: ['image-generation'],
                capabilities: {
                  image_profile: 'seedream-5.0-pro',
                  max_outputs: 16,
                  max_images: 14,
                  max_layers: 30,
                  resolutions: ['1K', '1.5K', '2K'],
                  default_resolution: '2K',
                  reference_image_price: 0.015,
                  free_reference_images: 1,
                  reference_route: 'always-generations',
                  mask: false,
                  sequential_generation: false,
                },
              },
            ],
          },
        }}
        endpointMap={{ 'image-generation': { path: '/v1/images/generations' } }}
      />
    </QueryClientProvider>
  )
  for (const value of [
    '1–16',
    '2–30',
    'image / images',
    'layer_decomposition_options.max_images',
    '$0.015',
    '$0.22',
    '$0.43',
  ]) {
    expect(document.body).toHaveTextContent(value)
  }
  expect(document.body).not.toHaveTextContent(
    'Layers of one composition are billed together.'
  )
  expect(document.body).not.toHaveTextContent(
    'sequential_image_generation_options'
  )
})

it('illustrates inline-only image references and their shared encoded byte limit', () => {
  client.setQueryData(['status'], {})
  const capabilities = {
    image_profile: 'midjourney-v9',
    max_images: 4,
    max_outputs: 1,
    reference_input: 'inline-image' as const,
    max_reference_bytes: 8388608,
    reference_route: 'always-generations' as const,
  }
  render(
    <QueryClientProvider client={client}>
      <ModelDetailsApi
        model={{
          ...models[0],
          model_name: 'example-alias',
          model_contract: {
            spec_version: 2,
            version: 'inline',
            variants: [
              {
                group: 'shared',
                category: 'image',
                protocol: 'openai-images',
                endpoints: ['image-generation'],
                capabilities,
              },
            ],
          },
        }}
        endpointMap={{ 'image-generation': { path: '/v1/images/generations' } }}
      />
    </QueryClientProvider>
  )
  expect(document.body).toHaveTextContent('data:image/png;base64,')
  expect(document.body).not.toHaveTextContent('https://example.com/input')
  expect(document.body).toHaveTextContent('PNG / JPEG / WebP')
  expect(document.body).toHaveTextContent('8388608')
  expect(document.body).toHaveTextContent('≤ 4')
})

it('does not advertise sequences or layers for a text-only single-output profile', () => {
  client.setQueryData(['status'], {})
  render(
    <QueryClientProvider client={client}>
      <ModelDetailsApi
        model={{
          ...models[0],
          model_name: 'example-alias',
          model_contract: {
            spec_version: 2,
            version: 'single',
            variants: [
              {
                group: 'shared',
                category: 'image',
                protocol: 'openai-images',
                endpoints: ['image-generation'],
                capabilities: {
                  image_profile: 'seedream-4',
                  max_outputs: 1,
                  max_images: 0,
                },
              },
            ],
          },
        }}
        endpointMap={{ 'image-generation': { path: '/v1/images/generations' } }}
      />
    </QueryClientProvider>
  )
  expect(document.body).toHaveTextContent('One image per request')
  expect(document.body).not.toHaveTextContent('Layers of one composition')
  expect(document.body).not.toHaveTextContent('sequential_image_generation')
})

it('uses the independent discount profile for public request samples even outside the old discount group', () => {
  client.setQueryData(['status'], {})
  const name = 'midjourney-v8.2-特惠'
  render(
    <QueryClientProvider client={client}>
      <ModelDetailsApi
        model={{
          ...models[0],
          model_name: name,
          model_contract: {
            version: 'v2',
            spec_version: 2,
            variants: [
              {
                group: 'shared',
                category: 'image',
                protocol: 'openai-images',
                endpoints: ['image-generation'],
                capabilities: {
                  image_profile: name,
                  max_prompt_length: 1024,
                  max_images: 1,
                  aspect_ratios: ['16:9', '1:1', '9:16'],
                  default_aspect_ratio: '16:9',
                },
              },
            ],
          },
        }}
        endpointMap={{ 'image-generation': { path: '/v1/images/generations' } }}
      />
    </QueryClientProvider>
  )
  expect(document.body).toHaveTextContent('No U/V follow-ups')
  expect(document.body).toHaveTextContent('1024')
  expect(document.body).toHaveTextContent('"size": "16:9"')
  expect(document.body).not.toHaveTextContent('Upscaling is a separate task')
})

it('explains the synchronous V8.2 discount group without recommending paid upscales', () => {
  client.setQueryData(['status'], {})
  render(
    <QueryClientProvider client={client}>
      <ModelDetailsApi
        model={{
          ...models[0],
          model_name: 'midjourney-v8.2',
          enable_groups: ['「生图」特惠'],
          supported_endpoint_types: ['image-generation'],
        }}
        endpointMap={{ 'image-generation': { path: '/v1/images/generations' } }}
      />
    </QueryClientProvider>
  )
  expect(document.body).toHaveTextContent('No U/V follow-ups')
  expect(document.body).toHaveTextContent('1024')
  expect(document.body).toHaveTextContent('"size": "1:1"')
  expect(document.body).not.toHaveTextContent('Upscaling is a separate task')
})

it('shows FLUX 3 image parameters instead of pixel sizes in every API sample', async () => {
  client.setQueryData(['status'], {})
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={client}>
      <ModelDetailsApi
        model={{
          ...models[0],
          model_name: 'flux-3-image',
          supported_endpoint_types: ['image-generation'],
        }}
        endpointMap={{ 'image-generation': { path: '/v1/images/generations' } }}
      />
    </QueryClientProvider>
  )
  expect(document.body).toHaveTextContent('1k / 2k / 4k')
  expect(document.body).toHaveTextContent('1:1 / 16:9 / 9:16 / 4:3 / 3:4')
  expect(document.body).toHaveTextContent('3500')
  expect(document.body).not.toHaveTextContent('768')
  for (const name of ['cURL', 'Python', 'TypeScript', 'JavaScript']) {
    await user.click(screen.getByRole('tab', { name }))
    expect(document.body).toHaveTextContent('/v1/images/generations')
    expect(document.body).toHaveTextContent('"resolution": "1k"')
    expect(document.body).toHaveTextContent('"aspect_ratio": "1:1"')
    expect(document.body).not.toHaveTextContent('1024x1024')
    expect(document.body).not.toHaveTextContent('/v1/videos')
  }
})

it('renders video limits and a video request instead of a chat completion for the video endpoint', () => {
  client.setQueryData(['status'], {})
  const model = {
    ...models[0],
    model_name: 'kling-4.5-样片-受限',
    supported_endpoint_types: ['openai-video'],
  }
  render(
    <QueryClientProvider client={client}>
      <ModelDetailsApi
        model={model}
        endpointMap={{ 'openai-video': { path: '/v1/videos' } }}
      />
    </QueryClientProvider>
  )
  expect(document.body).toHaveTextContent('4–45')
  expect(document.body).toHaveTextContent('reference_audios')
  expect(document.body).toHaveTextContent('reference_videos')
  expect(document.body).toHaveTextContent('/v1/videos')
  expect(document.body).toHaveTextContent('"resolution": "480p"')
  expect(document.body).not.toHaveTextContent('"messages"')
})

it.each(['erase-subtitles', 'video-edit', 'video-upscale', 'video-extend'])(
  'documents the source-based billing contract for %s',
  (name) => {
    client.setQueryData(['status'], {})
    render(
      <QueryClientProvider client={client}>
        <ModelDetailsApi
          model={{
            ...models[0],
            model_name: name,
            supported_endpoint_types: ['openai-video'],
          }}
          endpointMap={{ 'openai-video': { path: '/v1/videos' } }}
        />
      </QueryClientProvider>
    )
    expect(document.body).toHaveTextContent('input_video_seconds')
    expect(document.body).toHaveTextContent('not the returned file')
    expect(document.body).toHaveTextContent('upload size')
    if (name === 'video-extend') {
      expect(document.body).toHaveTextContent('all input videos')
    }
    if (name === 'video-upscale') {
      expect(document.body).toHaveTextContent('at least 5 seconds')
      expect(document.body).toHaveTextContent('higher than')
    }
  }
)

it('does not invent per-group request and token limits when the catalog has not published any', () => {
  client.setQueryData(['status'], {})
  render(
    <QueryClientProvider client={client}>
      <ModelDetailsApi model={models[0]} endpointMap={{}} />
    </QueryClientProvider>
  )
  expect(screen.getByText('Authentication')).toBeVisible()
  expect(screen.queryByRole('heading', { name: 'Rate limits' })).toBeNull()
  expect(screen.queryByRole('columnheader', { name: 'RPM' })).toBeNull()
})
