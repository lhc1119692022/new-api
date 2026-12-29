import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { PricingModel } from '@/features/pricing/types'

import {
  PlaygroundOfficialPrice,
  PlaygroundPriceQuote,
} from '../components/playground-price-quote'

const statusMock = vi.hoisted(() => ({
  rate: 7 as number | undefined,
  loading: false,
  missingStatus: false,
}))
vi.mock('@/hooks/use-status', () => ({
  useStatus: () => ({
    status: statusMock.missingStatus
      ? null
      : { usd_exchange_rate: statusMock.rate },
    loading: statusMock.loading,
  }),
}))

const model: PricingModel = {
  id: 10,
  model_name: 'example-model',
  quota_type: 0,
  model_ratio: 2,
  completion_ratio: 3,
  enable_groups: ['standard'],
  official_price: {
    source_url: 'https://example.org/prices',
    input_usd_per_million: 4,
    output_usd_per_million: 3,
  },
}
const groups = [{ label: 'Standard', value: 'standard', ratio: 0.5 }]

afterEach(() => {
  cleanup()
  statusMock.rate = 7
  statusMock.loading = false
  statusMock.missingStatus = false
})

describe('Playground price comparison', () => {
  it('shows a sourced USD list price even when zero, without converting it to a platform quote', () => {
    statusMock.rate = undefined
    const { rerender } = render(
      <PlaygroundOfficialPrice
        price={{
          source_url: 'https://publisher.example/pricing',
          input_usd_per_million: 0,
        }}
      />
    )
    const reference = screen.getByRole('link')
    expect(reference).toHaveAttribute(
      'href',
      'https://publisher.example/pricing'
    )
    expect(reference).toHaveTextContent(/Input.*\$0.*1M token/)
    expect(reference).not.toHaveTextContent(/Output|Per-request|CNY/)
    rerender(
      <PlaygroundOfficialPrice
        price={{
          source_url: 'https://publisher.example/pricing',
          usd_per_request: 0.25,
        }}
      />
    )
    expect(screen.getByRole('link')).toHaveTextContent(/\$0.25.*request/)
    expect(screen.queryByText(/token/)).toBeNull()
  })

  it.each([
    undefined,
    {
      source_url: 'http://publisher.example/pricing',
      input_usd_per_million: 3,
    },
    { source_url: 'https://publisher.example/pricing', usd_per_request: -1 },
    {
      source_url: 'https://publisher.example/pricing',
      output_usd_per_million: Infinity,
    },
    {
      source_url: 'https://publisher.example/pricing',
      usd_per_request: 1,
      input_usd_per_million: 3,
    },
  ])(
    'does not publish missing or invalid official pricing as a reference price (%j)',
    (price) => {
      render(<PlaygroundOfficialPrice price={price} />)
      expect(screen.getByText('Not provided')).toBeVisible()
      expect(screen.queryByRole('link')).toBeNull()
    }
  )

  it('does not advertise a fallback ratio or a discount when the catalog explicitly marks the price as unconfigured', () => {
    const unpriced = { ...model, model_ratio: 37.5, price_unconfigured: true }
    const { container } = render(
      <PlaygroundPriceQuote model={unpriced} group='standard' groups={groups} />
    )
    expect(screen.getByText('Unset price')).toBeVisible()
    expect(screen.queryByText(/^[¥￥]/)).toBeNull()
    expect(container.querySelector('del')).toBeNull()
  })

  it('uses the effective key multiplier and CNY rate once, striking only a higher published price in the same unit', () => {
    const { container } = render(
      <PlaygroundPriceQuote model={model} group='standard' groups={groups} />
    )
    expect(
      screen.getByRole('link', { name: 'Publisher list price' })
    ).toHaveAttribute('href', model.official_price?.source_url)
    expect(screen.getByText(/^[¥￥]14$/)).toBeVisible()
    expect(screen.getByText(/^[¥￥]42$/)).toBeVisible()
    expect(container.querySelectorAll('del')).toHaveLength(1)
    expect(container.querySelector('del')).toHaveTextContent(/4/)
  })

  it('does not invent official token or request prices when the units or the source do not match', () => {
    const request = {
      ...model,
      quota_type: 1,
      model_price: 2,
      official_price: {
        source_url: 'https://example.org/prices',
        input_usd_per_million: 10,
      },
    }
    const { container, rerender } = render(
      <PlaygroundPriceQuote model={request} group='standard' groups={groups} />
    )
    expect(screen.getByText(/^[¥￥]7$/)).toBeVisible()
    expect(
      screen.queryByRole('link', { name: 'Publisher list price' })
    ).toBeNull()
    expect(container.querySelector('del')).toBeNull()
    rerender(
      <PlaygroundPriceQuote
        model={{ ...request, official_price: undefined }}
        group='standard'
        groups={[{ ...groups[0], ratio: 0 }]}
      />
    )
    expect(screen.getByText(/^[¥￥]0$/)).toBeVisible()
    expect(screen.getByText('No published list price')).toBeVisible()
  })

  it('does not quote a made-up total for automatic routing, unknown exchange rates or tier-dependent charges', () => {
    const { container, rerender } = render(
      <PlaygroundPriceQuote model={model} group='auto' groups={groups} />
    )
    expect(screen.getByText('Determined by the routed group')).toBeVisible()
    statusMock.rate = undefined
    rerender(
      <PlaygroundPriceQuote model={model} group='standard' groups={groups} />
    )
    expect(screen.getByText('CNY exchange rate unavailable')).toBeVisible()
    statusMock.rate = 7
    rerender(
      <PlaygroundPriceQuote
        model={{
          ...model,
          billing_mode: 'tiered_expr',
          billing_expr:
            'len > 4000 ? tier("long", p * 5) : tier("short", p * 2)',
        }}
        group='standard'
        groups={groups}
      />
    )
    expect(screen.getByText('Tiered pricing')).toBeVisible()
    expect(container.querySelector('del')).toBeNull()
  })

  it('renders a single-line compact quote with full platform and publisher tooltip metadata', () => {
    const { rerender } = render(
      <PlaygroundPriceQuote
        compact
        model={model}
        group='standard'
        groups={groups}
      />
    )
    const tokenQuote = screen.getByLabelText('Reference price')
    expect(tokenQuote).toHaveTextContent(
      /Input [¥￥]14 · Output [¥￥]42 \/ 1M token/
    )
    expect(tokenQuote.getAttribute('title')).toMatch(
      /Platform price · CNY.*Publisher list price/
    )

    rerender(
      <PlaygroundPriceQuote
        compact
        model={{ ...model, quota_type: 1, model_price: 2 }}
        group='standard'
        groups={groups}
      />
    )
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      /^[¥￥]7 \/ request$/
    )

    rerender(
      <PlaygroundPriceQuote
        compact
        model={model}
        group='auto'
        groups={groups}
      />
    )
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      'Determined by the routed group'
    )
  })

  it('renders a minimal unboxed icon + concise price readout for media studio footers', async () => {
    const user = userEvent.setup()
    const { container, rerender } = render(
      <PlaygroundPriceQuote
        minimal
        model={{ ...model, quota_type: 1, model_price: 2 }}
        group='standard'
        groups={groups}
      />
    )
    const readout = screen.getByLabelText('Reference price')
    expect(readout).toHaveClass('pg-price-minimal')
    expect(readout).not.toHaveClass('is-muted')
    expect(readout).toHaveTextContent(/^[¥￥]7$/)
    expect(container.querySelector('svg')).not.toBeNull()

    rerender(
      <PlaygroundPriceQuote
        minimal
        model={model}
        group='standard'
        groups={groups}
      />
    )
    const tokenReadout = screen.getByLabelText('Reference price')
    expect(tokenReadout).toHaveClass('pg-price-minimal', 'is-muted')
    expect(tokenReadout).toHaveTextContent('Token-based')
    expect(tokenReadout).not.toHaveTextContent(/[¥￥]14/)
    expect(tokenReadout).not.toHaveTextContent(/[¥￥]42/)

    await user.hover(tokenReadout)
    const tooltip = await waitFor(() => {
      const content = document.querySelector('[data-slot="tooltip-content"]')
      expect(content).not.toBeNull()
      return content
    })
    expect(tooltip).toHaveTextContent(/Input/)
    expect(tooltip).toHaveTextContent(/[¥￥]14/)
    expect(tooltip).toHaveTextContent(/Output/)
    expect(tooltip).toHaveTextContent(/[¥￥]42/)
    expect(tooltip).toHaveTextContent(/1M token/)
  })

  it('shows Token-based with full media token breakdown on hover for 「生图」官 Key instead of a bare ¥20', async () => {
    const user = userEvent.setup()
    statusMock.rate = 1
    const imageGroups = [
      { label: '「生图」官 Key', value: '「生图」官 Key', ratio: 1 },
      { label: '「生图」官渠', value: '「生图」官渠', ratio: 1 },
    ]
    const gptImageModel: PricingModel = {
      id: 201,
      model_name: 'gpt-image-2.6-sunburst',
      quota_type: 0,
      model_ratio: 0,
      completion_ratio: 1,
      billing_mode: 'tiered_expr',
      billing_expr:
        'tier("4 汇率", p * 20 + cr * 5 + img * 32 + img_cr * 8 + img_o * 120)',
      group_billing_exprs: {
        '「生图」官渠': 'tier("image", fixed(0.12)) * image_count',
      },
      enable_groups: ['「生图」官 Key', '「生图」官渠'],
    }

    const { rerender } = render(
      <PlaygroundPriceQuote
        minimal
        model={gptImageModel}
        group='「生图」官 Key'
        groups={imageGroups}
      />
    )
    const keyReadout = screen.getByLabelText('Reference price')
    expect(keyReadout).toHaveClass('pg-price-minimal', 'is-muted')
    expect(keyReadout).toHaveTextContent('Token-based')
    expect(keyReadout).not.toHaveTextContent(/[¥￥]20/)

    await user.hover(keyReadout)
    const keyTooltip = await waitFor(() => {
      const content = document.querySelector('[data-slot="tooltip-content"]')
      expect(content).not.toBeNull()
      return content
    })
    expect(keyTooltip).toHaveTextContent(/Input.*[¥￥]20 \/ 1M token/)
    expect(keyTooltip).toHaveTextContent(/Image In.*[¥￥]32 \/ 1M token/)
    expect(keyTooltip).toHaveTextContent(/Image Out.*[¥￥]120 \/ 1M token/)
    await user.unhover(keyReadout)

    rerender(
      <PlaygroundPriceQuote
        minimal
        model={gptImageModel}
        group='「生图」官渠'
        groups={imageGroups}
      />
    )
    const channelReadout = screen.getByLabelText('Reference price')
    expect(channelReadout).toHaveClass('pg-price-minimal')
    expect(channelReadout).not.toHaveClass('is-muted')
    expect(channelReadout).toHaveTextContent(/^[¥￥]0\.12$/)

    await user.hover(channelReadout)
    const channelTooltip = await waitFor(() => {
      const content = document.querySelector('[data-slot="tooltip-content"]')
      expect(content).not.toBeNull()
      expect(content).toHaveTextContent(/Per image.*[¥￥]0\.12 \/ image/)
      return content
    })
    expect(channelTooltip).toHaveTextContent(/Per image.*[¥￥]0\.12 \/ image/)
    await user.unhover(channelReadout)

    rerender(
      <PlaygroundPriceQuote
        compact
        model={gptImageModel}
        group='「生图」官 Key'
        groups={imageGroups}
      />
    )
    const compactReadout = screen.getByLabelText('Reference price')
    expect(compactReadout).toHaveTextContent(/Input.*[¥￥]20/)
    expect(compactReadout).toHaveTextContent(/Image In.*[¥￥]32/)
    expect(compactReadout).toHaveTextContent(/Image Out.*[¥￥]120/)
    expect(compactReadout).toHaveTextContent(/\/ 1M token/)
  })

  it('keeps media-only token expressions labeled as Token-based with Image In and Image Out rates on hover', async () => {
    const user = userEvent.setup()
    statusMock.rate = 1
    const mediaOnlyModel: PricingModel = {
      id: 202,
      model_name: 'media-only-image',
      quota_type: 0,
      model_ratio: 0,
      completion_ratio: 1,
      billing_mode: 'tiered_expr',
      billing_expr: 'tier("standard", img * 8 + img_o * 30)',
      enable_groups: ['standard'],
    }
    const standardGroups = [{ label: 'Standard', value: 'standard', ratio: 1 }]

    render(
      <PlaygroundPriceQuote
        minimal
        model={mediaOnlyModel}
        group='standard'
        groups={standardGroups}
      />
    )
    const readout = screen.getByLabelText('Reference price')
    expect(readout).toHaveClass('pg-price-minimal', 'is-muted')
    expect(readout).toHaveTextContent('Token-based')
    expect(readout).not.toHaveTextContent('Unset price')

    await user.hover(readout)
    const tooltip = await waitFor(() => {
      const content = document.querySelector('[data-slot="tooltip-content"]')
      expect(content).not.toBeNull()
      return content
    })
    expect(tooltip).toHaveTextContent(/Image In.*[¥￥]8 \/ 1M token/)
    expect(tooltip).toHaveTextContent(/Image Out.*[¥￥]30 \/ 1M token/)
  })

  it('preserves the / s unit for per-second video models in minimal mode', () => {
    const videoModel: PricingModel = {
      id: 203,
      model_name: 'video-per-second',
      quota_type: 0,
      model_ratio: 0,
      completion_ratio: 1,
      billing_mode: 'tiered_expr',
      billing_expr: 'tier("video", fixed(0.1)) * video_seconds',
      enable_groups: ['standard'],
    }
    const standardGroups = [{ label: 'Standard', value: 'standard', ratio: 1 }]

    render(
      <PlaygroundPriceQuote
        minimal
        model={videoModel}
        group='standard'
        groups={standardGroups}
      />
    )
    const readout = screen.getByLabelText('Reference price')
    expect(readout).toHaveClass('pg-price-minimal')
    expect(readout).not.toHaveClass('is-muted')
    expect(readout).toHaveTextContent(/^[¥￥]0\.7 \/ s$/)
  })

  it('quotes per-group billing override for the selected group while preserving default group billing', () => {
    const multiGroupModel = {
      ...model,
      billing_mode: 'tiered_expr',
      billing_expr: 'tier("standard", p * 4 + c * 12)',
      group_billing_exprs: {
        percall: 'tier("image", fixed(0.1)) * image_count',
      },
      enable_groups: ['standard', 'percall'],
    }
    const extendedGroups = [
      ...groups,
      { value: 'percall', label: 'Per image', ratio: 1.5 },
    ]
    const { rerender } = render(
      <PlaygroundPriceQuote
        compact
        model={multiGroupModel}
        group='standard'
        groups={extendedGroups}
      />
    )
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      /Input [¥￥]14 · Output [¥￥]42 \/ 1M token/
    )

    rerender(
      <PlaygroundPriceQuote
        compact
        model={multiGroupModel}
        group='percall'
        groups={extendedGroups}
      />
    )
    // 0.1 USD * 1.5 group ratio * 7 CNY/USD = ¥1.05 / image
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      /[¥￥]1\.05 \/ image/
    )
  })

  it('selects the flux-3-image literal resolution enum including request multipliers', () => {
    const view = (requestBody?: object) => (
      <PlaygroundPriceQuote
        minimal
        mode='image'
        model={{
          ...model,
          model_name: 'flux-3-image',
          billing_mode: 'tiered_expr',
          billing_expr:
            '(tier("image", fixed(0.1)) * image_count) * (param("resolution") in ["4k", "4K"] ? 2 : 1)',
        }}
        group='standard'
        groups={groups}
        requestBody={requestBody}
      />
    )
    const { rerender } = render(view())
    const quote = () => screen.getByLabelText('Reference price')
    expect(quote()).toHaveTextContent('Tiered pricing')
    rerender(view({ resolution: '4K' }))
    expect(quote()).toHaveTextContent(/^¥0\.7$/)
    rerender(view({ resolution: '2k' }))
    expect(quote()).toHaveTextContent(/^¥0\.35$/)
  })

  it('quotes moss-image-sft-1.0 using strict prompt enhancement, nil, blank and enumerated sizes', () => {
    const view = (requestBody: object) => (
      <PlaygroundPriceQuote
        minimal
        mode='image'
        model={{
          ...model,
          model_name: 'moss-image-sft-1.0',
          billing_mode: 'tiered_expr',
          billing_expr:
            '(param("prompt_enhance") == true ? tier("enhanced", fixed(0.3)) : param("size") == nil || param("size") == "" || param("size") in ["1024x1024", "1024x768"] ? tier("small", fixed(0.1)) : tier("large", fixed(0.2))) * image_count',
        }}
        group='standard'
        groups={groups}
        requestBody={requestBody}
      />
    )
    const { rerender } = render(view({ prompt_enhance: true }))
    const quote = () => screen.getByLabelText('Reference price')
    expect(quote()).toHaveTextContent(/^¥1\.05$/)
    for (const size of [undefined, '', '1024x768', '1024x1024']) {
      rerender(view({ size, prompt_enhance: 'true' }))
      expect(quote()).toHaveTextContent(/^¥0\.35$/)
    }
    rerender(view({ size: '2048x2048' }))
    expect(quote()).toHaveTextContent(/^¥0\.7$/)
  })

  it.each([
    { body: { n: 3, size: '1K', images: ['a', 'b'] }, price: '¥1.2775' },
    { body: { n: 3, size: '1024x1024', image: 'a' }, price: '¥1.1375' },
    { body: { n: 3, size: '1.5K' }, price: '¥1.7325' },
    { body: { image: 'a', layer_decomposition: true }, price: '≤ ¥17.465' },
    {
      body: {
        n: 1,
        image: 'a',
        layer_decomposition: true,
        layer_decomposition_options: { max_images: 2 },
      },
      price: '¥1.295',
    },
  ])(
    'prices the selected size and charges each reference only once with the group ratio for $body',
    ({ body, price }) => {
      render(
        <PlaygroundPriceQuote
          minimal
          mode='image'
          model={{
            ...model,
            model_contract: {
              version: 'v2',
              spec_version: 2,
              variants: [
                {
                  category: 'image',
                  group: 'standard',
                  protocol: 'openai-images',
                  endpoints: ['image-generation'],
                  capabilities: {
                    max_images: 14,
                    max_outputs: 16,
                    max_layers: 30,
                    reference_image_price: 0.04,
                    free_reference_images: 0,
                  },
                },
              ],
            },
            billing_mode: 'tiered_expr',
            billing_expr:
              '(param("size") in ["1K","1k","1024x1024"] ? tier("1k", fixed(0.095)) : tier("2k", fixed(0.165))) * image_count',
          }}
          group='standard'
          groups={groups}
          requestBody={body}
        />
      )
      expect(screen.getByLabelText('Reference price')).toHaveTextContent(price)
    }
  )

  it('quotes the selected fixed resolution branch and the requested image count, never multiplying a per-call fee', () => {
    const expression =
      '(param("size") == "4K" ? tier("large", fixed(0.4)) : tier("small", fixed(0.1))) * image_count'
    const image = {
      ...model,
      billing_mode: 'tiered_expr',
      billing_expr: expression,
    }
    const { rerender } = render(
      <PlaygroundPriceQuote
        minimal
        model={image}
        group='standard'
        groups={groups}
        requestBody={{ size: '4K', n: 3 }}
      />
    )
    expect(screen.getByLabelText('Reference price')).toHaveTextContent('¥4.2')
    rerender(
      <PlaygroundPriceQuote
        minimal
        model={{ ...image, billing_expr: 'tier("call", fixed(0.4))' }}
        group='standard'
        groups={groups}
        requestBody={{ size: '4K', n: 3 }}
      />
    )
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      /^¥1\.4$/
    )
  })

  it('keeps image-unit prices in the tooltip but shows the multi-image estimate after request multipliers', async () => {
    const user = userEvent.setup()
    render(
      <PlaygroundPriceQuote
        minimal
        model={{
          ...model,
          group_billing_exprs: {
            standard:
              '(tier("image", fixed(0.1)) * image_count) * (param("resolution") == "8K" ? 2.5 : 1)',
          },
        }}
        group='standard'
        groups={groups}
        requestBody={{ n: 4, resolution: '8K' }}
      />
    )
    const price = screen.getByLabelText('Reference price')
    expect(price).toHaveTextContent('¥3.5')
    await user.hover(price)
    expect(await screen.findByText(/¥0\.875 \/ image/)).toBeVisible()
  })

  it.each([
    ['header("x-mode") == "fast"', { size: '4K' }],
    ['param("size") == "4K"', { n: 129 }],
  ] as const)(
    'does not guess a charge for missing headers or invalid counts (%s)',
    (condition, requestBody) => {
      render(
        <PlaygroundPriceQuote
          minimal
          model={{
            ...model,
            billing_mode: 'tiered_expr',
            billing_expr: `(tier("image", fixed(0.1)) * image_count) * (${condition} ? 2 : 1)`,
          }}
          group='standard'
          groups={groups}
          requestBody={requestBody}
        />
      )
      expect(screen.getByLabelText('Reference price')).toHaveTextContent(
        'Tiered pricing'
      )
    }
  )

  it('uses only the selected group’s task variant and keeps a per-second rate separate from a fixed surcharge', () => {
    const video: PricingModel = {
      ...model,
      enable_groups: ['standard', 'other'],
      billing_plugin_variants: ['standard', 'other'].map((group) => ({
        plugin_key: group,
        plugin_name: group,
        enable_groups: [group],
        billing_usage_schema: { seconds: { type: 'number', unit: 'second' } },
        billing_expr:
          group === 'standard'
            ? 'tier("base", 0.1 + u("seconds") * 0.4)'
            : 'tier("base", u("seconds") * 0.01)',
      })),
    }
    render(
      <PlaygroundPriceQuote
        minimal
        model={video}
        group='standard'
        groups={groups}
      />
    )
    const quote = screen.getByLabelText('Reference price')
    expect(quote).toHaveTextContent('¥1.4 / s')
    expect(quote).toHaveTextContent('¥0.35 / request')
  })

  it('selects only the declared video resolution rate without promising a measured duration', () => {
    const video: PricingModel = {
      ...model,
      billing_mode: 'tiered_expr',
      billing_expr:
        'u("resolution") == "720p" ? tier("low", u("seconds") * 0.1) : tier("high", u("seconds") * 0.2)',
      billing_usage_schema: {
        resolution: { enum: ['720p', '1080p'] },
        seconds: { type: 'number', unit: 'second' },
      },
      billing_usage_examples: [
        { label: 'example', facts: { resolution: '1080p', seconds: 40 } },
      ],
    }
    const view = (requestBody?: object) => (
      <PlaygroundPriceQuote
        minimal
        mode='video'
        model={video}
        group='standard'
        groups={groups}
        requestBody={requestBody}
      />
    )
    const { rerender } = render(view({ resolution: '720p', duration: 8 }))
    const quote = () => screen.getByLabelText('Reference price')
    expect(quote()).toHaveTextContent(/^¥0\.35 \/ s$/)
    rerender(view({ resolution: '1080p', seconds: -1 }))
    expect(quote()).toHaveTextContent(/^¥0\.7 \/ s$/)
    rerender(view({ metadata: { resolution: '720p' } }))
    expect(quote()).toHaveTextContent(/^¥0\.35 \/ s$/)
    for (const body of [
      undefined,
      { duration: 8 },
      { resolution: '4k' },
      { resolution: '720p', metadata: { resolution: '1080p' } },
    ]) {
      rerender(view(body))
      expect(quote()).toHaveTextContent('Tiered pricing')
    }
  })

  it('leaves request params nil on usage tasks and never copies arbitrary request fields into u()', () => {
    const view = (condition: string) => (
      <PlaygroundPriceQuote
        minimal
        mode='video'
        group='standard'
        groups={groups}
        requestBody={{ resolution: '720p', has_audio: true, seconds: 8 }}
        model={{
          ...model,
          billing_mode: 'tiered_expr',
          billing_expr: `${condition} ? tier("first", u("seconds") * 0.1) : tier("other", u("seconds") * 0.2)`,
          billing_usage_schema: {
            resolution: { enum: ['720p', '1080p'] },
            seconds: { type: 'number', unit: 'second' },
            has_audio: { type: 'boolean' },
          },
        }}
      />
    )
    const { rerender } = render(view('param("resolution") == nil'))
    const quote = () => screen.getByLabelText('Reference price')
    expect(quote()).toHaveTextContent(/^¥0\.35 \/ s$/)
    rerender(view('param("resolution") == "720p"'))
    expect(quote()).toHaveTextContent(/^¥0\.7 \/ s$/)
    rerender(view('u("resolution") in ["720p"]'))
    expect(quote()).toHaveTextContent(/^¥0\.35 \/ s$/)
    rerender(view('u("has_audio") == true'))
    expect(quote()).toHaveTextContent('Tiered pricing')
    rerender(view('u("seconds") > 5'))
    expect(quote()).toHaveTextContent('Tiered pricing')
  })

  it('quotes the selected duration tier using the server duration path order and never invents a smart duration', () => {
    const video = {
      ...model,
      billing_mode: 'tiered_expr',
      billing_expr:
        '(video_seconds > 5 ? tier("long", fixed(0.4)) : tier("short", fixed(0.1))) * video_seconds',
    }
    const view = (requestBody: object) => (
      <PlaygroundPriceQuote
        minimal
        model={video}
        group='standard'
        groups={groups}
        mode='video'
        requestBody={requestBody}
      />
    )
    const { rerender } = render(view({ parameters: { duration: '8' } }))
    const quote = () => screen.getByLabelText('Reference price')
    expect(quote()).toHaveTextContent('¥11.2')
    expect(quote()).toHaveTextContent('¥1.4 / s')
    rerender(view({ seconds: 4, duration: 8 }))
    expect(quote()).toHaveTextContent('¥1.4')
    expect(quote()).toHaveTextContent('¥0.35 / s')
    rerender(view({ duration: -1 }))
    expect(quote()).toHaveTextContent('Tiered pricing')
  })

  it('does not reuse an inactive image multiplier or classify a flat charge as an image unit', () => {
    const image = {
      ...model,
      billing_mode: 'tiered_expr',
      billing_expr:
        'param("batch") == true ? tier("images", fixed(0.4)) * image_count : tier("flat", fixed(0.1))',
    }
    render(
      <PlaygroundPriceQuote
        minimal
        model={image}
        group='standard'
        groups={groups}
        requestBody={{ n: 4, batch: false }}
      />
    )
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      /^¥0\.35$/
    )
  })

  it('distinguishes string-valued ratios, zero, and missing rates without making an unknown price free', () => {
    const view = (ratio: string) => (
      <PlaygroundPriceQuote
        compact
        model={{ ...model, quota_type: 1, model_price: 1 }}
        group='standard'
        groups={[{ label: 'Standard', value: 'standard', ratio }]}
      />
    )
    const { rerender } = render(view('0.25'))
    expect(screen.getByLabelText('Reference price')).toHaveTextContent('¥1.75')
    rerender(view('0'))
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      '¥0 / request'
    )
    rerender(view(''))
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      'Unset price'
    )
  })

  it('shows a per-image rate rather than a guaranteed total for sequential outputs', () => {
    render(
      <PlaygroundPriceQuote
        minimal
        mode='image'
        group='standard'
        groups={groups}
        model={{
          ...model,
          model_name: 'seedream-5.0-pro',
          billing_mode: 'tiered_expr',
          billing_expr: 'tier("image", fixed(0.1)) * image_count',
        }}
        requestBody={{
          sequential_image_generation: 'auto',
          sequential_image_generation_options: { max_images: 4 },
        }}
      />
    )
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      /^¥0\.35 \/ image$/
    )
  })

  it('uses an unambiguous single provider rate but does not borrow a plugin from another group for an ordinary route', () => {
    const variant = {
      plugin_key: 'one',
      plugin_name: 'One',
      billing_expr: 'tier("images", u("image_count") * 0.2)',
      billing_usage_schema: {
        image_count: {
          type: 'number' as const,
          unit: 'count' as const,
          unitLabel: 'image',
        },
      },
    }
    const view = (entry: PricingModel) => (
      <PlaygroundPriceQuote
        minimal
        mode='image'
        group='standard'
        groups={groups}
        model={entry}
      />
    )
    const { rerender } = render(
      view({ ...model, billing_plugin_variants: [variant] })
    )
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      '¥0.7 / image'
    )
    rerender(
      view({
        ...model,
        ordinary_pricing: true,
        billing_plugin_variants: [{ ...variant, enable_groups: ['other'] }],
      })
    )
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      'Token-based'
    )
  })

  it('keeps an explicit plugin override ahead of the group rule, but not a model fallback', () => {
    const view = (overridden: boolean) => {
      const provider = {
        plugin_key: 'video',
        plugin_name: 'Video',
        enable_groups: ['standard'],
        billing_expr: 'tier("seconds", u("seconds") * 0.4)',
        billing_expr_overridden: overridden,
        billing_usage_schema: {
          seconds: { type: 'number' as const, unit: 'second' as const },
        },
      }
      return (
        <PlaygroundPriceQuote
          minimal
          mode='video'
          group='standard'
          groups={groups}
          model={{
            ...model,
            billing_plugin_variants: [provider],
            group_billing_exprs: {
              standard: 'tier("discount", u("seconds") * 0.1)',
            },
          }}
        />
      )
    }
    const { rerender } = render(view(true))
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      '¥1.4 / s'
    )
    rerender(view(false))
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      '¥0.35 / s'
    )
  })

  it('keeps legacy per-image totals separate from token and fixed per-call prices', () => {
    const view = (entry: PricingModel) => (
      <PlaygroundPriceQuote
        minimal
        mode='image'
        group='standard'
        groups={groups}
        requestBody={{ n: 4 }}
        model={entry}
      />
    )
    const { rerender } = render(
      view({ ...model, quota_type: 1, model_price: 0.2 })
    )
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      '¥2.8 (4 × ¥0.7)'
    )
    rerender(view(model))
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      'Token-based'
    )
    rerender(
      view({
        ...model,
        billing_mode: 'tiered_expr',
        billing_expr: 'tier("call", fixed(0.2))',
      })
    )
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      /^¥0\.7$/
    )
  })

  it('shows loading state instead of an exchange-rate error while status is still loading', () => {
    statusMock.missingStatus = true
    statusMock.loading = true
    const { rerender } = render(
      <PlaygroundPriceQuote
        minimal
        model={{ ...model, quota_type: 1, model_price: 2 }}
        group='standard'
        groups={groups}
      />
    )
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      'Loading'
    )
    expect(screen.queryByText('CNY exchange rate unavailable')).toBeNull()

    statusMock.missingStatus = false
    statusMock.loading = false
    statusMock.rate = 7
    rerender(
      <PlaygroundPriceQuote
        minimal
        model={{ ...model, quota_type: 1, model_price: 2 }}
        group='standard'
        groups={groups}
      />
    )
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      /^[¥￥]7$/
    )
  })

  it('evaluates live request-rule pricing for Nano Banana 3 1K/2K/4K versus 8K tiers when requestBody is provided', () => {
    const nb3Expr =
      '(tier("image", fixed(0.1)) * image_count) * (param("generationConfig.imageConfig.imageSize") == "8K" || param("generationConfig.imageConfig.imageSize") == "8k" || param("generation_config.image_config.image_size") == "8K" || param("generation_config.image_config.image_size") == "8k" || param("response_format.image_size") == "8K" || param("response_format.image_size") == "8k" || param("size") == "8K" || param("size") == "8k" || param("resolution") == "8K" || param("resolution") == "8k" ? 2.5 : 1)'
    const nb3Model: PricingModel = {
      ...model,
      model_name: 'gemini-nano-banana-3',
      billing_mode: 'tiered_expr',
      billing_expr: nb3Expr,
      official_price: undefined,
    }
    const standardGroups = [{ label: 'Standard', value: 'standard', ratio: 1 }]

    const { rerender } = render(
      <PlaygroundPriceQuote
        compact
        model={nb3Model}
        group='standard'
        groups={standardGroups}
      />
    )
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      'Tiered pricing'
    )

    rerender(
      <PlaygroundPriceQuote
        compact
        model={nb3Model}
        group='standard'
        groups={standardGroups}
        requestBody={{
          generationConfig: {
            imageConfig: { imageSize: '4K', aspectRatio: '16:9' },
          },
        }}
      />
    )
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      /Per image [¥￥]0\.7 \/ image/
    )

    rerender(
      <PlaygroundPriceQuote
        minimal
        model={nb3Model}
        group='standard'
        groups={standardGroups}
        requestBody={{
          generationConfig: {
            imageConfig: { imageSize: '8K', aspectRatio: '16:9' },
          },
        }}
      />
    )
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      /^[¥￥]1\.75$/
    )

    rerender(
      <PlaygroundPriceQuote
        compact
        model={nb3Model}
        group='standard'
        groups={standardGroups}
        requestBody={{
          generationConfig: {
            imageConfig: { imageSize: '8k' },
          },
        }}
      />
    )
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      /Per image [¥￥]1\.75 \/ image/
    )
  })
})
