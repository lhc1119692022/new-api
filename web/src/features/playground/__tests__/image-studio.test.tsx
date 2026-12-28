import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { PricingModel } from '@/features/pricing/types'
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { Playground } from '..'

const clients: QueryClient[] = []

async function renderImagePlayground(
  modelName: string,
  options?: {
    role?: number
    group?: string
    initialGroup?: string
    keyContract?: PricingModel['model_contract']
    autoGroups?: string[] | null
    tokenAutoGroups?: string[] | null
    omitFirstGroup?: boolean
    routePolicy?: string
    autoSelectKey?: boolean
    supportedEndpointTypes?: string[]
    initialMode?: 'image' | 'video'
    imageDeliveryMode?: '' | 'stream' | 'sync' | 'async'
    pricingOverride?: Partial<PricingModel>
  }
) {
  const group = options?.group ?? 'default'
  const keyContract =
    options?.keyContract ?? options?.pricingOverride?.model_contract
  const initialMode = options?.initialMode ?? 'image'
  const outputModalities = initialMode === 'video' ? ['video'] : ['image']
  const defaultEndpoints =
    initialMode === 'video'
      ? ['openai-video']
      : ['image-generation', 'image-edits']
  useAuthStore.getState().auth.setUser({
    id: 37,
    username: 'studio-user',
    role: options?.role ?? 1,
    group: 'default',
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)

  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/user/models') {
      return {
        data: {
          success: true,
          group,
          billing_key_id: 42,
          model_contracts: keyContract
            ? { [modelName]: keyContract }
            : undefined,
          data: [modelName],
        },
      }
    }
    if (url === '/api/user/self/groups') {
      return {
        data: {
          success: true,
          data: {
            [group]: { desc: 'Default', ratio: 1 },
            ...(options?.omitFirstGroup
              ? {}
              : { first: { desc: 'First', ratio: 2 } }),
            cheap: { desc: 'Cheap', ratio: 0.5 },
          },
        },
      }
    }
    if (url === '/api/status') {
      return {
        data: { success: true, data: { usd_exchange_rate: 7 } },
      }
    }
    if (url === '/api/pricing') {
      return {
        data: {
          success: true,
          vendors: [],
          auto_groups: ['cheap', 'first'],
          group_ratio: { default: 1, cheap: 0.5, first: 2 },
          data: [
            {
              model_name: modelName,
              quota_type: 1,
              model_price: 0.01,
              input_modalities: ['text', 'image'],
              output_modalities: outputModalities,
              supported_endpoint_types: options?.supportedEndpointTypes ?? [
                ...defaultEndpoints,
              ],
              enable_groups: [group],
              ...(options?.imageDeliveryMode !== undefined
                ? { image_delivery_mode: options.imageDeliveryMode }
                : {}),
              ...options?.pricingOverride,
            },
          ],
        },
      }
    }
    if (url.startsWith('/api/token/')) {
      return {
        data: {
          success: true,
          data: {
            items: [
              {
                id: 42,
                name: 'Studio key',
                status: 1,
                expired_time: -1,
                unlimited_quota: true,
                group,
                auto_groups: options?.autoGroups,
                token_auto_groups: options?.tokenAutoGroups,
                route_policy: options?.routePolicy,
              },
            ],
          },
        },
      }
    }
    return { data: { success: true, data: [], vendors: [] } }
  })

  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <Playground
          initialMode={initialMode}
          initialModel={modelName}
          initialGroup={options?.initialGroup}
        />
      ),
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )

  const user = userEvent.setup()
  const keyPicker = await screen.findByRole('combobox', { name: 'API Key' })
  await waitFor(() => expect(keyPicker).toBeEnabled())
  if (options?.autoSelectKey !== false) {
    await user.click(keyPicker)
    await user.click(await screen.findByRole('option', { name: 'Studio key' }))
    await waitFor(() =>
      expect(
        screen.getByRole('combobox', { name: 'Select model' })
      ).toHaveValue(modelName)
    )
  }
  return user
}

afterEach(() => {
  cleanup()
  clients.splice(0).forEach((client) => client.clear())
  useAuthStore.getState().auth.reset()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Image Playground Studio', () => {
  it('shows all seven authorized native levels and submits the selected level', async () => {
    const user = await renderImagePlayground('nano-banana-3', {
      supportedEndpointTypes: ['gemini'],
      pricingOverride: {
        model_contract: {
          version: 'v1',
          variants: [
            {
              group: 'default',
              category: 'image',
              protocol: 'google-images',
              endpoints: ['gemini'],
              capabilities: {
                efforts: [
                  'none',
                  'minimal',
                  'low',
                  'medium',
                  'high',
                  'xhigh',
                  'max',
                ],
                default_effort: 'xhigh',
              },
            },
          ],
        },
      },
    })
    const levels = within(
      await screen.findByRole('group', { name: 'Thinking level' })
    )
    expect(
      levels.getAllByRole('button').map((button) => button.textContent)
    ).toEqual(['Off', 'Minimal', 'Low', 'Medium', 'High', 'Extra high', 'Max'])
    expect(levels.getByRole('button', { name: 'Extra high' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    await user.click(levels.getByRole('button', { name: 'Max' }))
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'test' } },
    })
    const gateway = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ candidates: [] })))
    vi.stubGlobal('fetch', gateway)
    await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'Lamp')
    await user.click(screen.getByRole('button', { name: /^Generate/ }))
    await waitFor(() => expect(gateway).toHaveBeenCalledTimes(1))
    expect(JSON.parse(String(gateway.mock.calls[0]?.[1]?.body))).toMatchObject({
      generationConfig: { thinkingConfig: { thinkingLevel: 'max' } },
    })
  })

  it.each([
    {
      autoGroups: ['first', 'cheap'],
      tokenAutoGroups: ['cheap'],
      expected: '¥0.35',
    },
    {
      autoGroups: null,
      tokenAutoGroups: [],
      expected: 'Determined by the routed group',
    },
    { autoGroups: undefined, tokenAutoGroups: null, expected: '¥0.35' },
    {
      autoGroups: ['unavailable', 'first', 'cheap'],
      routePolicy: undefined,
      expected: '¥2.8',
    },
    { autoGroups: null, routePolicy: undefined, expected: '¥0.35' },
    { autoGroups: [], routePolicy: undefined, expected: '¥0.35' },
    {
      autoGroups: ['unavailable'],
      routePolicy: undefined,
      expected: 'Determined by the routed group',
    },
    {
      autoGroups: undefined,
      routePolicy: undefined,
      expected: 'Determined by the routed group',
    },
    {
      autoGroups: ['first'],
      routePolicy: 'cost_first',
      expected: 'Determined by the routed group',
    },
  ])(
    'uses the same auto candidate for the footer and comparison for $autoGroups / $tokenAutoGroups / $routePolicy',
    async ({ autoGroups, tokenAutoGroups, routePolicy, expected }) => {
      const model = 'gpt-image-2.6-sunburst'
      await renderImagePlayground(model, {
        group: 'auto',
        autoGroups,
        tokenAutoGroups,
        routePolicy,
        pricingOverride: {
          enable_groups: ['cheap', 'first'],
          group_billing_exprs: {
            first: 'tier("image", fixed(0.2)) * image_count',
            cheap: 'tier("image", fixed(0.1)) * image_count',
          },
        },
      })
      const table = await screen.findByRole('table')
      const row = within(table).getByRole('row', {
        name: /gpt-image-2\.6-sunburst/,
      })
      expect(row).toHaveTextContent(expected)
      expect(screen.getByLabelText('Reference price')).toHaveTextContent(
        expected
      )
    }
  )

  it.each(['allowed', 'missing', 'unaddressable'])(
    'pins the initial Auto-key request to the pricing group only when authorized (%s)',
    async (access) => {
      const name = 'seedream-5.5'
      const first = {
        group: 'first',
        variant_id: 'key-first',
        category: 'image' as const,
        protocol: 'openai-images' as const,
        endpoints: ['image-generation'],
        capabilities: { resolutions: ['1K'], aspect_ratios: ['1:1'] },
      }
      const target = {
        ...first,
        group: 'cheap',
        variant_id: access === 'unaddressable' ? undefined : 'key-cheap',
        capabilities: { resolutions: ['2K'], aspect_ratios: ['4:3'] },
      }
      const user = await renderImagePlayground(name, {
        group: 'auto',
        initialGroup: 'cheap',
        tokenAutoGroups: ['first', 'cheap'],
        autoSelectKey: false,
        keyContract: {
          version: 'key-complete',
          variants: access === 'missing' ? [first] : [first, target],
        },
        pricingOverride: {
          enable_groups: ['first', 'cheap'],
          model_contract: {
            version: 'catalog',
            variants: [first, { ...target, variant_id: 'public' }],
          },
        },
      })
      if (access !== 'allowed') {
        expect(
          await screen.findByText(
            `Requested model is unavailable in this group: ${name}`
          )
        ).toBeVisible()
        expect(
          screen.queryByRole('combobox', { name: 'Capabilities' })
        ).toBeNull()
        return
      }
      await waitFor(() =>
        expect(
          screen.getByRole('combobox', { name: 'Select model' })
        ).toHaveValue(name)
      )
      vi.spyOn(api, 'post').mockResolvedValue({
        data: { success: true, data: { key: 'stub' } },
      })
      const send = vi.fn().mockResolvedValue(Response.json({ data: [] }))
      vi.stubGlobal('fetch', send)
      await user.type(
        screen.getByRole('textbox', { name: /Prompt/ }),
        'Still life'
      )
      await user.click(screen.getByRole('button', { name: /^Generate/ }))
      await waitFor(() => expect(send).toHaveBeenCalledOnce())
      const [, options] = send.mock.calls[0]
      expect(options.headers['X-Magi-Contract-Version']).toBe('key-complete')
      expect(options.headers['X-Magi-Contract-Variant']).toBe('key-cheap')
      expect(JSON.parse(options.body).size).toBe('2368x1776')
      const picker = screen.getByRole('combobox', { name: 'API Key' })
      await waitFor(() => expect(picker).toBeEnabled())
      await user.click(picker)
      await user.click(
        await screen.findByRole('option', { name: 'Clear selection' })
      )
      await user.click(picker)
      await user.click(
        await screen.findByRole('option', { name: 'Studio key' })
      )
      expect(
        await screen.findByRole('combobox', { name: 'Capabilities' })
      ).toHaveTextContent('first')
    }
  )

  it('does not switch to a cheaper group when the first effective candidate lacks a rate', async () => {
    await renderImagePlayground('gpt-image-2.6-sunburst', {
      group: 'auto',
      tokenAutoGroups: ['first', 'cheap'],
      omitFirstGroup: true,
      pricingOverride: { enable_groups: ['first', 'cheap'] },
    })
    const table = await screen.findByRole('table')
    expect(table).not.toHaveTextContent('¥')
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      'Unset price'
    )
  })

  it('offers only public HTTPS links for Kolors and blocks inline JSON edits', async () => {
    const user = await renderImagePlayground('kolors-4-0', {
      supportedEndpointTypes: ['image-generation'],
    })
    expect(screen.queryByLabelText('Upload reference image')).toBeNull()
    const url = screen.getByRole('textbox', { name: 'Reference image URL' })
    await user.type(url, 'data:image/png;base64,AAAA{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent('HTTPS')
    expect(screen.queryByTestId('pg-ref-slot-filled')).toBeNull()
    await user.clear(url)
    const image = 'https://cdn.example/poster.png'
    await user.type(url, `${image}{Enter}`)
    await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'Lamp')
    await user.click(screen.getByRole('tab', { name: 'JSON' }))
    const editor = screen.getByRole('textbox', {
      name: 'Request body JSON',
    }) as HTMLTextAreaElement
    const body = JSON.parse(editor.value)
    expect(body.image).toBe(image)
    const generate = screen.getByRole('button', { name: /^Generate/ })
    expect(generate).toBeEnabled()
    fireEvent.input(editor, {
      target: {
        value: JSON.stringify({ ...body, image: 'data:image/png;base64,AAAA' }),
      },
    })
    expect(generate).toBeDisabled()
  })

  it('selects the synchronous four-image contract from the V8.2 billing group', async () => {
    const model = 'midjourney-v8.2'
    const user = await renderImagePlayground(model, {
      group: '「生图」特惠',
      supportedEndpointTypes: ['image-generation'],
      imageDeliveryMode: 'async',
    })
    const prompt = screen.getByRole('textbox', { name: /Prompt/ })
    const text = '风'.repeat(1025)
    fireEvent.input(prompt, { target: { value: text } })
    expect(prompt).toHaveValue(text)
    expect(screen.getByRole('button', { name: /^Generate/ })).toBeDisabled()
    fireEvent.input(prompt, { target: { value: 'wind' } })
    await user.click(screen.getByRole('tab', { name: 'JSON' }))
    const editor = screen.getByRole('textbox', {
      name: 'Request body JSON',
    }) as HTMLTextAreaElement
    expect(JSON.parse(editor.value)).toEqual({
      model,
      prompt: 'wind',
      size: '1:1',
      n: 1,
    })
  })

  it('blocks unsupported Niji flags in the form and preserves style links when switching input modes', async () => {
    const user = await renderImagePlayground('midjourney-niji-8', {
      supportedEndpointTypes: ['image-generation'],
      imageDeliveryMode: 'async',
    })
    const prompt = screen.getByRole('textbox', { name: /Prompt/ })
    fireEvent.input(prompt, { target: { value: 'A vase --cref x' } })
    const generate = screen.getByRole('button', { name: /^Generate/ })
    expect(generate).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent('cref')
    fireEvent.input(prompt, { target: { value: 'A vase' } })
    const url = 'https://example.com/style.png'
    fireEvent.input(screen.getByRole('textbox', { name: /sref/ }), {
      target: { value: url },
    })
    await user.type(screen.getByRole('textbox', { name: 'Style' }), 'raw')
    expect(generate).toBeEnabled()
    await user.click(screen.getByRole('tab', { name: 'JSON' }))
    const editor = screen.getByRole('textbox', {
      name: 'Request body JSON',
    }) as HTMLTextAreaElement
    expect(JSON.parse(editor.value)).toMatchObject({
      style: 'raw',
      sref: [url],
      n: 1,
    })
    expect(JSON.parse(editor.value)).not.toHaveProperty('async')
  })

  it('offers only three FLUX 3 tiers and rejects unsupported edited JSON before submission', async () => {
    const user = await renderImagePlayground('flux-3-image', {
      supportedEndpointTypes: ['image-generation'],
    })
    const tiers = within(screen.getByRole('group', { name: 'Resolution tier' }))
    expect(
      tiers.getAllByRole('button').map((item) => item.textContent)
    ).toEqual(['1k', '2k', '4k'])
    expect(screen.queryByRole('group', { name: 'Quality' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Base64' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add image URL' })).toBeNull()
    await user.click(tiers.getByRole('button', { name: '4k' }))
    await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'A vase')
    await user.click(screen.getByRole('tab', { name: 'JSON' }))
    const editor = screen.getByRole('textbox', {
      name: 'Request body JSON',
    }) as HTMLTextAreaElement
    const request = JSON.parse(editor.value)
    expect(request).toEqual({
      model: 'flux-3-image',
      prompt: 'A vase',
      resolution: '4k',
      aspect_ratio: '1:1',
      n: 1,
    })
    const generate = screen.getByRole('button', { name: /^Generate/ })
    for (const field of [
      { resolution: '768' },
      { quality: 'high' },
      { size: '1024x1024' },
      { images: ['ref'] },
      { n: 2 },
      { aspect_ratio: '3:2' },
      { prompt: '画'.repeat(3501) },
    ]) {
      fireEvent.input(editor, {
        target: { value: JSON.stringify({ ...request, ...field }) },
      })
      expect(screen.getByRole('alert')).toHaveTextContent(Object.keys(field)[0])
      expect(generate).toBeDisabled()
    }
    fireEvent.input(editor, {
      target: { value: JSON.stringify({ ...request, resolution: '2k' }) },
    })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(generate).toBeEnabled()
  })

  it('renders clean sidebar without Parameters header/doc link/watermark/safety_id, places Save as preset right of Copy cURL, and shows minimal icon+price next to Generate', async () => {
    const user = await renderImagePlayground('seedream-5.5', { role: 100 })

    expect(
      screen.getByRole('heading', { name: 'Image generation' })
    ).toBeVisible()
    const switcher = screen.getByRole('tablist', { name: 'Input mode' })
    expect(
      within(switcher).getByRole('tab', { name: 'Form', selected: true })
    ).toBeVisible()
    expect(
      within(switcher).getByRole('tab', { name: 'JSON', selected: false })
    ).toBeVisible()

    const billing = screen.getByRole('region', { name: 'Billing' })
    expect(billing.querySelectorAll('.pg-api-row')).toHaveLength(2)

    expect(screen.queryByText('Parameters')).toBeNull()
    expect(
      screen.queryByRole('link', { name: /Volcengine Ark API Reference/ })
    ).toBeNull()
    expect(screen.queryByTestId('pg-image-route-indicator')).toBeNull()
    expect(screen.queryByRole('switch', { name: 'Watermark' })).toBeNull()
    expect(
      screen.queryByRole('textbox', { name: 'End-user identifier' })
    ).toBeNull()

    const copyCurlBtn = screen.getByRole('button', { name: '复制 cURL' })
    const savePresetBtn = screen.getByRole('button', { name: 'Save as preset' })
    expect(copyCurlBtn.parentElement).toBe(savePresetBtn.parentElement)
    expect(
      Boolean(
        copyCurlBtn.compareDocumentPosition(savePresetBtn) &
        Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true)

    const generateBtn = screen.getByRole('button', { name: /^Generate/ })
    const priceReadout = screen.getByLabelText('Reference price')
    expect(priceReadout).toHaveClass('pg-price-minimal')
    expect(generateBtn).toHaveClass('pg-generate-btn')
    expect(priceReadout).toHaveTextContent(/^[¥￥]0\.07$/)
    expect(priceReadout.parentElement).toBe(generateBtn.parentElement)
    expect(
      Boolean(
        priceReadout.compareDocumentPosition(generateBtn) &
        Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true)

    expect(screen.getByRole('button', { name: '2K' })).toHaveClass('is-active')
    expect(screen.getByTestId('pg-resolved-pixel-size')).toHaveTextContent(
      '2048 × 2048 px'
    )
    expect(
      screen.getByRole('switch', { name: 'Layer decomposition' })
    ).not.toBeChecked()

    await user.click(screen.getByRole('combobox', { name: 'Aspect ratio' }))
    await user.click(await screen.findByRole('option', { name: '16:9' }))
    expect(screen.getByTestId('pg-resolved-pixel-size')).toHaveTextContent(
      '2816 × 1584 px'
    )

    await user.click(screen.getByRole('button', { name: '1K' }))
    expect(screen.getByTestId('pg-resolved-pixel-size')).toHaveTextContent(
      '1424 × 800 px'
    )

    await user.click(screen.getByRole('button', { name: 'Custom pixels' }))
    expect(
      screen.getByRole('textbox', { name: 'Custom pixel size' })
    ).toHaveValue('1424x800')

    await user.click(screen.getByRole('button', { name: 'JPEG' }))
    await user.click(screen.getByRole('button', { name: 'Transparent (RGBA)' }))
    expect(screen.getByRole('button', { name: 'PNG' })).toHaveClass('is-active')
  })

  it('shows Select API key on the primary button when no key is chosen and expands the key dropdown on click', async () => {
    const user = await renderImagePlayground('seedream-5.5', {
      autoSelectKey: false,
    })

    const keyPicker = screen.getByRole('combobox', { name: 'API Key' })
    await waitFor(() => expect(keyPicker).toHaveTextContent('Studio key'))
    await user.click(keyPicker)
    await user.click(
      await screen.findByRole('option', { name: 'Clear selection' })
    )

    const selectKeyBtn = await screen.findByRole('button', {
      name: 'Select API key',
    })
    expect(selectKeyBtn).toBeEnabled()
    expect(screen.queryByRole('button', { name: /^Generate/ })).toBeNull()

    await user.click(selectKeyBtn)
    const keyOption = await screen.findByRole('option', { name: 'Studio key' })
    expect(keyOption).toBeVisible()
    await user.click(keyOption)

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^Generate/ })).toBeVisible()
    )
  })

  it('adds drag handles for multiple reference images, reorders via handle/drop, and routes endpoints silently via prompt lexicon', async () => {
    const user = await renderImagePlayground('seedream-5.5')
    expect(screen.queryByTestId('pg-image-route-indicator')).toBeNull()
    expect(screen.getAllByTestId('pg-ref-slot-empty')).toHaveLength(1)
    expect(screen.queryAllByTestId('pg-ref-drag-handle')).toHaveLength(0)

    await user.click(screen.getByRole('button', { name: 'Add image URL' }))
    await user.type(
      screen.getByPlaceholderText('Paste image URL and press Enter'),
      'https://example.com/ref-1.png{Enter}'
    )

    expect(screen.getAllByTestId('pg-ref-slot-filled')).toHaveLength(1)
    expect(screen.queryAllByTestId('pg-ref-drag-handle')).toHaveLength(0)
    expect(screen.getAllByTestId('pg-ref-slot-empty')).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: 'Add image URL' }))
    await user.type(
      screen.getByPlaceholderText('Paste image URL and press Enter'),
      'https://example.com/ref-2.png{Enter}'
    )
    const filledSlots = screen.getAllByTestId('pg-ref-slot-filled')
    expect(filledSlots).toHaveLength(2)
    expect(screen.getAllByTestId('pg-ref-drag-handle')).toHaveLength(2)
    expect(filledSlots[0]).toHaveTextContent('ref-1.png')
    expect(filledSlots[1]).toHaveTextContent('ref-2.png')
    expect(screen.getAllByTestId('pg-ref-slot-empty')).toHaveLength(1)

    fireEvent.keyDown(screen.getAllByTestId('pg-ref-drag-handle')[1], {
      key: 'ArrowUp',
    })
    const reorderedSlots = screen.getAllByTestId('pg-ref-slot-filled')
    expect(reorderedSlots[0]).toHaveTextContent('ref-2.png')
    expect(reorderedSlots[1]).toHaveTextContent('ref-1.png')

    const promptBox = screen.getByRole('textbox', { name: /Prompt/ })
    await user.type(promptBox, '参考这张图的画风和构图生成新场景')
    expect(screen.getByText('POST /v1/images/generations')).toBeVisible()

    await user.clear(promptBox)
    await user.type(promptBox, '把背景换成樱花街道')
    expect(screen.getByText('POST /v1/images/edits')).toBeVisible()
  })

  it('switches the entire sidebar into an editable JSON request body, submits edited JSON, and syncs back to Form', async () => {
    const user = await renderImagePlayground('seedream-5.5')
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'ark-secret-key' } },
    })
    const gateway = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [{ url: 'https://cdn.example.test/out.png' }],
        })
      )
    )
    vi.stubGlobal('fetch', gateway)

    await user.type(
      screen.getByRole('textbox', { name: /Prompt/ }),
      'Initial form prompt'
    )
    await user.click(screen.getByRole('tab', { name: 'JSON' }))

    expect(screen.queryByRole('region', { name: 'Billing' })).toBeNull()
    const jsonEditor = screen.getByRole('textbox', {
      name: 'Request body JSON',
    })
    expect(jsonEditor).toBeVisible()

    fireEvent.input(jsonEditor, { target: { value: '{broken' } })
    expect(screen.getByRole('alert')).toHaveTextContent('Invalid JSON syntax.')
    expect(screen.getByRole('button', { name: /^Generate/ })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Sync from form' }))
    expect(screen.queryByRole('alert')).toBeNull()

    const editedBody = JSON.stringify(
      {
        model: 'seedream-5.5',
        prompt: '把背景换成海边日落',
        image: 'https://example.com/source.png',
        size: '2048x1152',
        output_format: 'png',
        background: 'transparent',
        response_format: 'url',
        watermark: false,
      },
      null,
      2
    )
    fireEvent.input(jsonEditor, { target: { value: editedBody } })

    await user.click(screen.getByRole('button', { name: /^Generate/ }))
    await waitFor(() =>
      expect(gateway).toHaveBeenCalledWith(
        '/v1/images/edits',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify(JSON.parse(editedBody)),
        })
      )
    )

    await user.click(screen.getByRole('tab', { name: 'Form' }))
    expect(screen.getByRole('textbox', { name: /Prompt/ })).toHaveValue(
      '把背景换成海边日落'
    )
    expect(screen.getByRole('button', { name: '1.5K' })).toHaveClass(
      'is-active'
    )
    expect(screen.getByTestId('pg-resolved-pixel-size')).toHaveTextContent(
      '2048 × 1152 px'
    )
  })

  it('supports Seedream 5.5 layer decomposition end-to-end with interactive composite/solo inspector and OCR details', async () => {
    const user = await renderImagePlayground('seedream-5.5')
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'ark-layer-key' } },
    })
    const gateway = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [
            {
              url: 'https://cdn.example.test/base.png',
              z_index: 0,
              name: 'Base',
              size: '2048x1152',
            },
            {
              url: 'https://cdn.example.test/title.png',
              z_index: 1,
              name: 'Title',
              description: 'White bold headline text at top center',
              size: '820x160',
              bounding_box: {
                absolute: [614, 120, 1434, 280],
                normalized: [300, 104, 700, 243],
              },
              text_recognition: {
                text: 'SUMMER SALE',
                lines: [
                  {
                    runs: [
                      {
                        text: 'SUMMER SALE',
                        style: {
                          similar_font_family: 'PingFang SC',
                          foreground_color: '#FFFFFF',
                          bold: true,
                        },
                      },
                    ],
                  },
                ],
              },
            },
          ],
        })
      )
    )
    vi.stubGlobal('fetch', gateway)

    await user.click(
      screen.getByRole('switch', { name: 'Layer decomposition' })
    )
    expect(screen.getByRole('button', { name: 'auto' })).toHaveClass(
      'is-active'
    )
    expect(screen.getByRole('button', { name: /^Generate/ })).toBeDisabled()

    const fileInput = screen.getByLabelText(
      'Upload reference image'
    ) as HTMLInputElement
    const pngFile = new File(
      [new Uint8Array([137, 80, 78, 71])],
      'poster.png',
      {
        type: 'image/png',
      }
    )
    await user.upload(fileInput, pngFile)

    await waitFor(() =>
      expect(screen.getAllByTestId('pg-ref-slot-filled')).toHaveLength(1)
    )
    expect(screen.queryAllByTestId('pg-ref-slot-empty')).toHaveLength(0)
    expect(screen.getByText('POST /v1/images/generations')).toBeVisible()

    await user.click(screen.getByRole('switch', { name: 'Rich text OCR' }))
    await user.click(screen.getByRole('button', { name: /^Generate/ }))

    await waitFor(() =>
      expect(gateway).toHaveBeenCalledWith(
        '/v1/images/generations',
        expect.objectContaining({ method: 'POST' })
      )
    )
    const sentPayload = JSON.parse(
      String(gateway.mock.calls[0]?.[1]?.body ?? '{}')
    ) as Record<string, unknown>
    expect(sentPayload.layer_decomposition).toBe(true)
    expect(sentPayload.layer_decomposition_options).toEqual({
      max_images: 30,
      text_recognition: true,
    })
    expect(sentPayload.size).toBe('auto')
    expect(sentPayload.watermark).toBe(false)
    expect(sentPayload).not.toHaveProperty('background')
    expect(sentPayload).not.toHaveProperty('prompt')
    expect(String(sentPayload.image)).toMatch(/^data:image\/png;base64,/)

    const inspector = await screen.findByTestId('pg-layer-inspector')
    expect(
      within(inspector).getByRole('tab', { name: 'Composite' })
    ).toHaveAttribute('aria-selected', 'true')
    const titleRowBtn = within(inspector)
      .getAllByRole('button', { name: /Title/ })
      .find((btn) => btn.classList.contains('pg-layer-select-btn'))
    expect(titleRowBtn).toBeDefined()
    if (!titleRowBtn) {
      throw new Error('Expected Title layer row button to be rendered')
    }
    await user.click(titleRowBtn)

    const ocrBox = within(inspector).getByTestId('pg-layer-ocr-box')
    expect(ocrBox).toHaveTextContent('SUMMER SALE')
    expect(ocrBox).toHaveTextContent('PingFang SC')
    expect(ocrBox).toHaveTextContent('#FFFFFF')

    await user.click(within(inspector).getByRole('tab', { name: 'Solo layer' }))
    expect(
      within(inspector).getByRole('tab', { name: 'Solo layer' })
    ).toHaveAttribute('aria-selected', 'true')
  })

  it('adapts form controls, 16-reference edits routing, compression, background, and extended quality for gpt-image-2.5-flare', async () => {
    const user = await renderImagePlayground('gpt-image-2.5-flare')
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'oai-test-key' } },
    })
    const gateway = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [{ b64_json: 'iVBORw0KGgo=' }],
        })
      )
    )
    vi.stubGlobal('fetch', gateway)

    expect(screen.getByText('0 / 32000')).toBeVisible()
    expect(screen.getByText('0 / 16')).toBeVisible()

    const tierGroup = screen.getByRole('group', { name: 'Resolution tier' })
    expect(within(tierGroup).getByRole('button', { name: 'auto' })).toHaveClass(
      'is-active'
    )
    expect(within(tierGroup).getByRole('button', { name: '2K' })).toBeVisible()
    expect(within(tierGroup).getByRole('button', { name: '4K' })).toBeVisible()
    expect(screen.queryByRole('combobox', { name: 'Aspect ratio' })).toBeNull()

    await user.click(within(tierGroup).getByRole('button', { name: '2K' }))
    const ratioSelect = screen.getByRole('combobox', { name: 'Aspect ratio' })
    await user.click(ratioSelect)
    await user.click(await screen.findByRole('option', { name: '16:9' }))
    expect(screen.getByTestId('pg-resolved-pixel-size')).toHaveTextContent(
      '2048 × 1152 px'
    )

    const qualityGroup = screen.getByRole('group', { name: 'Quality' })
    expect(
      within(qualityGroup).getByRole('button', { name: 'auto' })
    ).toHaveClass('is-active')
    await user.click(
      within(qualityGroup).getByRole('button', { name: 'xhigh' })
    )
    expect(
      within(qualityGroup).getByRole('button', { name: 'max' })
    ).toBeVisible()
    expect(
      screen.queryByRole('group', { name: 'Planning complexity' })
    ).toBeNull()

    const formatGroup = screen.getByRole('group', { name: 'Output format' })
    await user.click(within(formatGroup).getByRole('button', { name: 'JPEG' }))
    const compressionSlider = screen.getByRole('slider', {
      name: 'Output compression',
    })
    expect(compressionSlider).toHaveValue('100')
    fireEvent.change(compressionSlider, { target: { value: '85' } })

    const bgGroup = screen.getByRole('group', { name: 'Background alpha' })
    await user.click(
      within(bgGroup).getByRole('button', { name: 'Transparent (RGBA)' })
    )
    expect(
      within(formatGroup).getByRole('button', { name: 'PNG' })
    ).toHaveClass('is-active')
    await user.click(within(formatGroup).getByRole('button', { name: 'WEBP' }))
    expect(
      within(bgGroup).getByRole('button', { name: 'Transparent (RGBA)' })
    ).toHaveClass('is-active')

    expect(screen.queryByRole('slider', { name: 'Image count' })).toBeNull()
    const imageCountGroup = screen.getByRole('group', { name: 'Image count' })
    const imageCountReadout = screen.getByTestId('pg-image-count-value')
    expect(imageCountGroup.parentElement).toBe(imageCountReadout.parentElement)
    expect(imageCountReadout).toHaveTextContent('1 image(s)')
    expect(within(imageCountGroup).getAllByRole('button')).toHaveLength(3)
    await user.click(
      within(imageCountGroup).getByRole('button', { name: '2 image(s)' })
    )
    expect(imageCountReadout).toHaveTextContent('2 image(s)')
    await user.click(
      within(imageCountGroup).getByRole('button', { name: '1 image(s)' })
    )
    expect(imageCountReadout).toHaveTextContent('1 image(s)')

    expect(screen.queryByRole('group', { name: 'Moderation level' })).toBeNull()

    const deliveryGroup = screen.getByRole('group', { name: 'Delivery mode' })
    expect(
      within(deliveryGroup)
        .getAllByRole('button')
        .map((button) => button.textContent)
    ).toEqual(['Standard sync', 'Async task', 'Stream keepalive'])
    expect(
      within(deliveryGroup).getByRole('button', { name: 'Standard sync' })
    ).toHaveAttribute('aria-pressed', 'true')
    await user.click(
      within(deliveryGroup).getByRole('button', { name: 'Stream keepalive' })
    )
    expect(
      within(deliveryGroup).getByRole('button', { name: 'Stream keepalive' })
    ).toHaveAttribute('aria-pressed', 'true')
    await user.click(
      within(deliveryGroup).getByRole('button', { name: 'Standard sync' })
    )
    expect(
      within(deliveryGroup).getByRole('button', { name: 'Standard sync' })
    ).toHaveAttribute('aria-pressed', 'true')
    expect(
      screen.queryByRole('group', { name: 'Partial preview images' })
    ).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Add image URL' }))
    await user.type(
      screen.getByPlaceholderText('Paste image URL and press Enter'),
      'https://example.com/cat.png{Enter}'
    )
    await user.type(
      screen.getByRole('textbox', { name: /Prompt/ }),
      '参考这张图的画风生成雪山新场景'
    )
    expect(screen.getByText('POST /v1/images/edits')).toBeVisible()
    expect(screen.queryByRole('group', { name: 'Input fidelity' })).toBeNull()

    await user.click(screen.getByRole('button', { name: /^Generate/ }))
    await waitFor(() =>
      expect(gateway).toHaveBeenCalledWith(
        '/v1/images/edits',
        expect.objectContaining({ method: 'POST' })
      )
    )
    const sentPayload = JSON.parse(
      String(gateway.mock.calls[0]?.[1]?.body ?? '{}')
    ) as Record<string, unknown>
    expect(sentPayload).toEqual({
      model: 'gpt-image-2.5-flare',
      prompt: '参考这张图的画风生成雪山新场景',
      images: [{ image_url: 'https://example.com/cat.png' }],
      size: '2048x1152',
      quality: 'xhigh',
      n: 1,
      background: 'transparent',
      output_format: 'webp',
      output_compression: 85,
      moderation: 'low',
    })
  })

  it('shows discrete sizes without custom pixel toggle and edit-only input fidelity for gpt-image-1.5', async () => {
    const user = await renderImagePlayground('gpt-image-1.5')
    expect(screen.queryByRole('button', { name: 'Custom pixels' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Resolution tier' })).toBeNull()
    expect(
      within(screen.getByRole('group', { name: 'Image size' })).getByRole(
        'button',
        { name: 'auto' }
      )
    ).toHaveClass('is-active')
    expect(screen.queryByRole('group', { name: 'Input fidelity' })).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Add image URL' }))
    await user.type(
      screen.getByPlaceholderText('Paste image URL and press Enter'),
      'https://example.com/portrait.png{Enter}'
    )
    const fidelityGroup = screen.getByRole('group', { name: 'Input fidelity' })
    expect(
      within(fidelityGroup).getByRole('button', { name: 'low' })
    ).toHaveClass('is-active')
    expect(
      within(fidelityGroup).getByRole('button', { name: 'high' })
    ).toBeVisible()
  })

  it('exposes complexity, GIF frame controls, and SVG safeguards for gpt-image-2.6-flare', async () => {
    const user = await renderImagePlayground('gpt-image-2.6-flare')
    const complexityGroup = screen.getByRole('group', {
      name: 'Planning complexity',
    })
    expect(
      within(complexityGroup).getByRole('button', { name: 'high' })
    ).toHaveClass('is-active')
    await user.click(
      within(complexityGroup).getByRole('button', { name: 'low' })
    )

    const formatGroup = screen.getByRole('group', { name: 'Output format' })
    await user.click(within(formatGroup).getByRole('button', { name: 'GIF' }))
    expect(screen.getByRole('slider', { name: 'Frame count' })).toHaveValue('9')
    expect(screen.getByRole('slider', { name: 'Frame duration' })).toHaveValue(
      '200'
    )
    expect(screen.queryByRole('group', { name: 'Delivery mode' })).toBeNull()

    await user.click(within(formatGroup).getByRole('button', { name: 'SVG' }))
    expect(
      screen.getByText('SVG output supports 1 image per request.')
    ).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Add image URL' }))
    await user.type(
      screen.getByPlaceholderText('Paste image URL and press Enter'),
      'https://example.com/icon.png{Enter}'
    )
    expect(
      within(formatGroup).getByRole('button', { name: 'PNG' })
    ).toHaveClass('is-active')
    expect(
      within(formatGroup).getByRole('button', { name: 'SVG' })
    ).toBeDisabled()
  })

  it('limits seedream-5.0-pro to 1K/1.5K/2K, 10 references, and no group, web search, or stream controls', async () => {
    await renderImagePlayground('seedream-5.0-pro')

    expect(screen.getByText('0 / 10')).toBeVisible()
    const tierGroup = screen.getByRole('group', { name: 'Resolution tier' })
    expect(
      within(tierGroup)
        .getAllByRole('button')
        .map((button) => button.textContent)
    ).toEqual(['1K', '1.5K', '2K'])
    expect(screen.queryByRole('button', { name: 'Auto group' })).toBeNull()
    expect(screen.queryByRole('switch', { name: 'Web search' })).toBeNull()
    expect(
      screen.queryByRole('button', { name: 'Stream keepalive' })
    ).toBeNull()
  })

  it('exposes 4K tier, 14 references, sequential group, and stream output for seedream-4-0', async () => {
    const user = await renderImagePlayground('seedream-4-0')
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'ark-40-key' } },
    })
    const gateway = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [{ url: 'https://cdn.example.test/seedream-40.png' }],
        })
      )
    )
    vi.stubGlobal('fetch', gateway)

    expect(screen.getByText('0 / 14')).toBeVisible()
    const tierGroup = screen.getByRole('group', { name: 'Resolution tier' })
    await user.click(within(tierGroup).getByRole('button', { name: '4K' }))
    await user.click(screen.getByRole('combobox', { name: 'Aspect ratio' }))
    await user.click(await screen.findByRole('option', { name: '16:9' }))
    expect(screen.getByTestId('pg-resolved-pixel-size')).toHaveTextContent(
      '5504 × 3040 px'
    )

    await user.click(screen.getByRole('button', { name: 'Auto group' }))
    const deliveryGroup = screen.getByRole('group', { name: 'Delivery mode' })
    expect(
      within(deliveryGroup).getByRole('button', { name: 'Standard sync' })
    ).toHaveAttribute('aria-pressed', 'true')
    await user.click(
      within(deliveryGroup).getByRole('button', { name: 'Stream keepalive' })
    )
    expect(
      within(deliveryGroup).getByRole('button', { name: 'Stream keepalive' })
    ).toHaveAttribute('aria-pressed', 'true')
    await user.type(
      screen.getByRole('textbox', { name: /Prompt/ }),
      'Shanghai skyline live weather graphic'
    )
    await user.click(screen.getByRole('button', { name: /^Generate/ }))

    await waitFor(() =>
      expect(gateway).toHaveBeenCalledWith(
        '/v1/images/generations',
        expect.objectContaining({ method: 'POST' })
      )
    )
    const sentPayload = JSON.parse(
      String(gateway.mock.calls[0]?.[1]?.body ?? '{}')
    ) as Record<string, unknown>
    expect(sentPayload.size).toBe('5504x3040')
    expect(sentPayload.sequential_image_generation).toBe('auto')
    expect(sentPayload.stream).toBe(true)
  })

  it('supports Nano Banana Pro with Gemini native endpoint, 1K/2K/4K tiers, fixed image-only output without thoughts controls, web search, and Gemini candidate image decoding', async () => {
    const user = await renderImagePlayground('nano-banana-pro', {
      supportedEndpointTypes: ['gemini'],
    })
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'gemini-nb-pro-key' } },
    })
    const gateway = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [
                  { text: 'Generated studio render.' },
                  {
                    inlineData: {
                      mimeType: 'image/png',
                      data: 'iVBORw0KGgo=',
                    },
                  },
                ],
              },
            },
          ],
        })
      )
    )
    vi.stubGlobal('fetch', gateway)

    expect(
      screen.getByText('POST /v1beta/models/nano-banana-pro:generateContent')
    ).toBeVisible()
    expect(screen.getByText('0 / 14')).toBeVisible()

    const tierGroup = screen.getByRole('group', { name: 'Resolution tier' })
    expect(
      within(tierGroup).queryByRole('button', { name: '512px' })
    ).toBeNull()
    await user.click(within(tierGroup).getByRole('button', { name: '2K' }))
    expect(screen.getByTestId('pg-resolved-pixel-size')).toHaveTextContent(
      '2K · Auto'
    )

    expect(screen.queryByRole('group', { name: 'Thinking level' })).toBeNull()
    expect(screen.queryByRole('switch', { name: 'Image search' })).toBeNull()
    expect(
      screen.queryByRole('group', { name: 'Output modalities' })
    ).toBeNull()
    expect(
      screen.queryByRole('switch', { name: 'Include thoughts' })
    ).toBeNull()
    await user.click(screen.getByRole('switch', { name: 'Web search' }))
    await user.type(
      screen.getByRole('textbox', { name: /Prompt/ }),
      'Ceramic teapot under morning sunlight'
    )
    await user.click(screen.getByRole('button', { name: /^Generate/ }))

    await waitFor(() =>
      expect(gateway).toHaveBeenCalledWith(
        '/v1beta/models/nano-banana-pro:generateContent',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            'x-goog-api-key': 'sk-gemini-nb-pro-key',
          }),
        })
      )
    )
    const sentPayload = JSON.parse(
      String(gateway.mock.calls[0]?.[1]?.body ?? '{}')
    ) as Record<string, unknown>
    expect(sentPayload).toEqual({
      contents: [
        {
          role: 'user',
          parts: [{ text: 'Ceramic teapot under morning sunlight' }],
        },
      ],
      generationConfig: {
        responseModalities: ['IMAGE'],
        imageConfig: {
          imageSize: '2K',
        },
      },
      tools: [{ googleSearch: {} }],
    })

    await waitFor(() =>
      expect(
        screen.getByRole('img', {
          name: 'Ceramic teapot under morning sunlight',
        })
      ).toHaveAttribute('src', 'data:image/png;base64,iVBORw0KGgo=')
    )
  })

  it('supports Nano Banana 2.1 with 1K/2K/4K tiers, panoramic aspect ratios, thinking level, and web+image search grounding', async () => {
    const user = await renderImagePlayground('nano-banana-2.1', {
      supportedEndpointTypes: ['gemini'],
    })
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'gemini-nb21-key' } },
    })
    const gateway = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    inlineData: {
                      mimeType: 'image/png',
                      data: 'iVBORw0KGgo=',
                    },
                  },
                ],
              },
            },
          ],
        })
      )
    )
    vi.stubGlobal('fetch', gateway)

    expect(
      screen.getByText('POST /v1beta/models/nano-banana-2.1:generateContent')
    ).toBeVisible()
    const tierGroup = screen.getByRole('group', { name: 'Resolution tier' })
    expect(
      within(tierGroup).queryByRole('button', { name: '512px' })
    ).toBeNull()
    await user.click(within(tierGroup).getByRole('button', { name: '2K' }))
    await user.click(screen.getByRole('combobox', { name: 'Aspect ratio' }))
    await user.click(await screen.findByRole('option', { name: '8:1' }))
    expect(screen.getByTestId('pg-resolved-pixel-size')).toHaveTextContent(
      '6144 × 768 px'
    )

    const thinkingGroup = screen.getByRole('group', { name: 'Thinking level' })
    expect(
      within(thinkingGroup)
        .getAllByRole('button')
        .map((button) => button.textContent)
    ).toEqual(['Minimal', 'Medium', 'High'])
    expect(
      within(thinkingGroup).getByRole('button', { name: 'Medium' })
    ).toHaveClass('is-active')
    expect(
      screen.queryByRole('group', { name: 'Output modalities' })
    ).toBeNull()
    expect(
      screen.queryByRole('switch', { name: 'Include thoughts' })
    ).toBeNull()
    await user.click(
      within(thinkingGroup).getByRole('button', { name: 'High' })
    )
    await user.click(screen.getByRole('switch', { name: 'Web search' }))
    await user.click(screen.getByRole('switch', { name: 'Image search' }))
    await user.type(
      screen.getByRole('textbox', { name: /Prompt/ }),
      'Panoramic banner of Kyoto autumn street'
    )
    await user.click(screen.getByRole('button', { name: /^Generate/ }))

    await waitFor(() =>
      expect(gateway).toHaveBeenCalledWith(
        '/v1beta/models/nano-banana-2.1:generateContent',
        expect.objectContaining({ method: 'POST' })
      )
    )
    const sentPayload = JSON.parse(
      String(gateway.mock.calls[0]?.[1]?.body ?? '{}')
    ) as Record<string, unknown>
    expect(sentPayload).toEqual({
      contents: [
        {
          role: 'user',
          parts: [{ text: 'Panoramic banner of Kyoto autumn street' }],
        },
      ],
      generationConfig: {
        responseModalities: ['IMAGE'],
        imageConfig: {
          imageSize: '2K',
          aspectRatio: '8:1',
        },
        thinkingConfig: {
          thinkingLevel: 'high',
        },
      },
      tools: [
        {
          googleSearch: {
            searchTypes: {
              webSearch: {},
              imageSearch: {},
            },
          },
        },
      ],
    })
  })

  it('shows a flat breathing preview stage with seconds-only timer, concise description, no progress bar, and cancel action while running', async () => {
    const user = await renderImagePlayground('gpt-image-2.5-flare')
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'live-stage-key' } },
    })
    const fetchResolvers: Array<(response: Response) => void> = []
    const gateway = vi.fn().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          fetchResolvers.push(resolve)
        })
    )
    vi.stubGlobal('fetch', gateway)

    await user.type(
      screen.getByRole('textbox', { name: /Prompt/ }),
      'Warm sunset lighthouse illustration'
    )
    const realNow = Date.now.bind(Date)
    let extraElapsedMs = 0
    const dateNowSpy = vi
      .spyOn(Date, 'now')
      .mockImplementation(() => realNow() + extraElapsedMs)

    await user.click(screen.getByRole('button', { name: /^Generate/ }))

    const runningOverlay = await screen.findByTestId('pg-stage-running-overlay')
    expect(runningOverlay).toBeVisible()
    const stageBox = runningOverlay.closest('#create-stage-box')
    expect(stageBox).toHaveClass('is-running')
    expect(within(runningOverlay).queryByRole('progressbar')).toBeNull()
    expect(screen.queryByTestId('pg-stage-elapsed-pill')).toBeNull()
    expect(runningOverlay.querySelector('.pg-stage-breath-mark')).not.toBeNull()
    expect(within(runningOverlay).getByText('Generating image…')).toBeVisible()
    const clockEl = screen.getByTestId('pg-stage-elapsed-clock')
    expect(clockEl).toHaveTextContent(/^\d+\.\ds$/)
    expect(clockEl).not.toHaveTextContent(/m/)

    extraElapsedMs = 71_000
    await waitFor(
      () => {
        expect(clockEl).toHaveTextContent(/^7[1-9]\.\ds$/)
        expect(clockEl).not.toHaveTextContent(/m/)
      },
      { timeout: 1500 }
    )

    dateNowSpy.mockRestore()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() =>
      expect(screen.queryByTestId('pg-stage-running-overlay')).toBeNull()
    )

    await user.click(screen.getByRole('button', { name: /^Generate/ }))
    await screen.findByTestId('pg-stage-running-overlay')
    fetchResolvers.at(-1)?.(
      new Response(
        JSON.stringify({
          data: [{ url: 'https://cdn.example.test/lighthouse.png' }],
        })
      )
    )

    await waitFor(() =>
      expect(screen.queryByTestId('pg-stage-running-overlay')).toBeNull()
    )
    expect(
      screen.getByRole('img', { name: 'Warm sunset lighthouse illustration' })
    ).toHaveAttribute('src', 'https://cdn.example.test/lighthouse.png')
  })

  it('uses minute units on the flat breathing stage during video generation', async () => {
    const user = await renderImagePlayground('seedance-1.5', {
      initialMode: 'video',
      supportedEndpointTypes: ['openai-video'],
    })
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'live-video-key' } },
    })
    const gateway = vi
      .fn()
      .mockImplementation(() => new Promise<Response>(() => {}))
    vi.stubGlobal('fetch', gateway)

    await user.type(
      screen.getByRole('textbox', { name: /Prompt/ }),
      'Ocean waves crashing in slow motion at sunset'
    )
    const realNow = Date.now.bind(Date)
    let extraElapsedMs = 0
    vi.spyOn(Date, 'now').mockImplementation(() => realNow() + extraElapsedMs)

    await user.click(screen.getByRole('button', { name: /^Generate/ }))

    const runningOverlay = await screen.findByTestId('pg-stage-running-overlay')
    expect(within(runningOverlay).queryByRole('progressbar')).toBeNull()
    expect(within(runningOverlay).getByText('Generating video…')).toBeVisible()
    const clockEl = screen.getByTestId('pg-stage-elapsed-clock')
    expect(clockEl).toHaveTextContent(/^0m \d{2}s$/)

    extraElapsedMs = 71_000
    await waitFor(
      () => {
        expect(clockEl).toHaveTextContent(/^1m 1[1-5]s$/)
      },
      { timeout: 1500 }
    )

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() =>
      expect(screen.queryByTestId('pg-stage-running-overlay')).toBeNull()
    )
  })

  it('renders xAI grok-imagine-image-2.0 controls without unsupported OpenAI options and routes edits to /v1/images/edits', async () => {
    const user = await renderImagePlayground('grok-imagine-image-2.0')

    expect(screen.queryByRole('button', { name: 'Custom pixels' })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Output format' })).toBeNull()

    const resolutionGroup = screen.getByRole('group', {
      name: 'Resolution tier',
    })
    expect(
      within(resolutionGroup).getByRole('button', { name: '1k' })
    ).toBeVisible()
    expect(
      within(resolutionGroup).getByRole('button', { name: '2k' })
    ).toBeVisible()

    const qualityGroup = screen.getByRole('group', { name: 'Quality' })
    expect(
      within(qualityGroup).getByRole('button', { name: 'auto' })
    ).toBeVisible()
    expect(
      within(qualityGroup).getByRole('button', { name: 'low' })
    ).toBeVisible()
    expect(
      within(qualityGroup).getByRole('button', { name: 'medium' })
    ).toBeVisible()
    expect(
      within(qualityGroup).queryByRole('button', { name: 'high' })
    ).toBeNull()

    expect(screen.getByText('0 / 5')).toBeVisible()
    expect(screen.getByTestId('pg-resolved-pixel-size')).toHaveTextContent(
      '1k · Auto'
    )

    await user.click(
      within(resolutionGroup).getByRole('button', { name: '2k' })
    )
    await user.click(
      within(qualityGroup).getByRole('button', { name: 'medium' })
    )
    await user.click(screen.getByRole('button', { name: 'Base64' }))
    await user.type(
      screen.getByRole('textbox', { name: /Prompt/ }),
      'Render as pencil sketch'
    )

    await user.click(screen.getByRole('button', { name: 'Add image URL' }))
    await user.type(
      screen.getByRole('textbox', { name: 'Reference image URL' }),
      'https://cdn.example/source.png{Enter}'
    )

    expect(screen.getByText('POST /v1/images/edits')).toBeVisible()

    await user.click(screen.getByRole('tab', { name: 'JSON' }))
    const jsonEditor = screen.getByRole('textbox', {
      name: 'Request body JSON',
    }) as HTMLTextAreaElement
    expect(JSON.parse(jsonEditor.value)).toEqual({
      model: 'grok-imagine-image-2.0',
      prompt: 'Render as pencil sketch',
      image: { url: 'https://cdn.example/source.png', type: 'image_url' },
      resolution: '2k',
      quality: 'medium',
      n: 1,
      response_format: 'b64_json',
    })
  })

  it('surfaces SSE error messages emitted after keepalive heartbeats instead of empty-image fallback', async () => {
    const user = await renderImagePlayground('gpt-image-2.5-flare')
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'gpt-image-sse-key' } },
    })
    const ssePayload = [
      ': keep-alive',
      '',
      'data: {"type":"image_generation.partial_image","b64_json":"YQ=="}',
      '',
      'data: {"error":{"message":"upstream image generation timed out"}}',
      '',
      'data: [DONE]',
      '',
    ].join('\n')
    const gateway = vi.fn().mockResolvedValue(
      new Response(ssePayload, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      })
    )
    vi.stubGlobal('fetch', gateway)

    await user.type(
      screen.getByRole('textbox', { name: /Prompt/ }),
      'Studio product photo'
    )
    await user.click(screen.getByRole('button', { name: /^Generate/ }))

    expect(
      await screen.findByText('upstream image generation timed out')
    ).toBeVisible()
  })

  it('auto-selects recommended async delivery mode, shows recommendation hint, polls poll_url, and renders the completed PNG', async () => {
    const user = await renderImagePlayground('gpt-image-2.5-flare', {
      imageDeliveryMode: 'async',
    })
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'async-studio-key' } },
    })

    const deliveryGroup = screen.getByRole('group', { name: 'Delivery mode' })
    expect(
      within(deliveryGroup).getByRole('button', { name: 'Async task' })
    ).toHaveAttribute('aria-pressed', 'true')
    expect(
      screen.queryByRole('group', { name: 'Partial preview images' })
    ).toBeNull()
    expect(
      screen.getByTestId('pg-image-delivery-recommendation')
    ).toHaveTextContent('Recommended mode for this model: Async task')

    let pollCalls = 0
    const gateway = vi.fn().mockImplementation(async (url: string) => {
      if (url === '/v1/images/generations') {
        return new Response(
          JSON.stringify({
            task_id: 'img_task_async_01',
            status: 'queued',
            poll_url: '/v1/images/tasks/img_task_async_01',
            poll_interval_ms: 10,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      pollCalls += 1
      if (pollCalls === 1) {
        return new Response(
          JSON.stringify({
            task_id: 'img_task_async_01',
            status: 'in_progress',
            progress: 55,
            poll_interval_ms: 10,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      return new Response(
        JSON.stringify({
          task_id: 'img_task_async_01',
          status: 'completed',
          data: [{ url: 'https://cdn.example.test/async-final.png' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    })
    vi.stubGlobal('fetch', gateway)

    await user.type(
      screen.getByRole('textbox', { name: /Prompt/ }),
      'Minimalist ceramic diffuser in soft morning light'
    )
    await user.click(screen.getByRole('button', { name: /^Generate/ }))

    const img = await screen.findByRole('img', {
      name: 'Minimalist ceramic diffuser in soft morning light',
    })
    expect(img).toHaveAttribute(
      'src',
      'https://cdn.example.test/async-final.png'
    )

    const submitCall = gateway.mock.calls[0]
    expect(submitCall?.[0]).toBe('/v1/images/generations')
    const sentPayload = JSON.parse(
      String(submitCall?.[1]?.body ?? '{}')
    ) as Record<string, unknown>
    expect(sentPayload.async).toBe(true)
    expect(sentPayload.output_format).toBe('png')
    expect(sentPayload).not.toHaveProperty('stream')
    expect(sentPayload).not.toHaveProperty('partial_images')

    expect(gateway).toHaveBeenCalledWith(
      '/v1/images/tasks/img_task_async_01',
      expect.objectContaining({
        method: 'GET',
        headers: { Authorization: 'Bearer sk-async-studio-key' },
      })
    )
  })

  it('surfaces error message when an async image task fails during polling', async () => {
    const user = await renderImagePlayground('gpt-image-2.5-flare', {
      imageDeliveryMode: 'async',
    })
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'async-fail-key' } },
    })
    const gateway = vi.fn().mockImplementation(async (url: string) => {
      if (url === '/v1/images/generations') {
        return new Response(
          JSON.stringify({
            task_id: 'img_task_fail_01',
            status: 'queued',
            poll_url: '/v1/images/tasks/img_task_fail_01',
            poll_interval_ms: 10,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      return new Response(
        JSON.stringify({
          task_id: 'img_task_fail_01',
          status: 'failed',
          error: { message: 'Upstream image renderer failed' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    })
    vi.stubGlobal('fetch', gateway)

    await user.type(
      screen.getByRole('textbox', { name: /Prompt/ }),
      'Broken render prompt'
    )
    await user.click(screen.getByRole('button', { name: /^Generate/ }))

    expect(
      await screen.findByText('Upstream image renderer failed')
    ).toBeVisible()
    expect(screen.getByText('调用失败')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Resume polling' })).toBeNull()
    expect(screen.getByTestId('pg-session-run-item')).toHaveTextContent(
      'Upstream image renderer failed'
    )
    expect(gateway).toHaveBeenCalledTimes(2)
  })

  it('surfaces requested vs returned pixel mismatch below the preview and in session run records', async () => {
    const user = await renderImagePlayground('gpt-image-2.6-flare')
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'mismatch-key' } },
    })
    const gateway = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [
            {
              url: 'https://cdn.example.test/kitten-small.png',
              size: '1448x1086',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )
    vi.stubGlobal('fetch', gateway)

    const tierGroup = screen.getByRole('group', { name: 'Resolution tier' })
    await user.click(within(tierGroup).getByRole('button', { name: '4K' }))
    await user.click(screen.getByRole('combobox', { name: 'Aspect ratio' }))
    await user.click(await screen.findByRole('option', { name: '21:9' }))
    expect(screen.getByTestId('pg-resolved-pixel-size')).toHaveTextContent(
      '3808 × 1632 px'
    )

    await user.type(
      screen.getByRole('textbox', { name: /Prompt/ }),
      'A curious tabby kitten'
    )
    await user.click(screen.getByRole('button', { name: /^Generate/ }))

    const mismatchBanner = await screen.findByTestId('pg-image-size-mismatch')
    expect(mismatchBanner).toHaveTextContent(
      'Returned pixel size does not match request'
    )
    expect(mismatchBanner).toHaveTextContent('Requested pixels')
    expect(mismatchBanner).toHaveTextContent('3808x1632')
    expect(mismatchBanner).toHaveTextContent('Returned pixels')
    expect(mismatchBanner).toHaveTextContent('1448x1086')
    expect(screen.getByText('Completed · Size mismatch')).toBeVisible()

    const runItem = screen.getByTestId('pg-session-run-item')
    expect(runItem).toHaveTextContent('Pixel mismatch')
    const runMismatch = within(runItem).getByTestId('pg-session-run-mismatch')
    expect(runMismatch).toHaveTextContent('Requested pixels 3808x1632')
    expect(runMismatch).toHaveTextContent('Returned pixels 1448x1086')
  })

  it('detects pixel mismatch from loaded natural image dimensions when upstream omits or misreports size', async () => {
    const user = await renderImagePlayground('gpt-image-2.6-flare')
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'natural-size-key' } },
    })
    const gateway = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [
            {
              url: 'https://cdn.example.test/kitten-no-meta.png',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )
    vi.stubGlobal('fetch', gateway)

    const tierGroup = screen.getByRole('group', { name: 'Resolution tier' })
    await user.click(within(tierGroup).getByRole('button', { name: '4K' }))
    await user.click(screen.getByRole('combobox', { name: 'Aspect ratio' }))
    await user.click(await screen.findByRole('option', { name: '21:9' }))

    await user.type(
      screen.getByRole('textbox', { name: /Prompt/ }),
      'Kitten on tiled floor'
    )
    await user.click(screen.getByRole('button', { name: /^Generate/ }))

    const previewImg = (await screen.findByRole('img', {
      name: 'Kitten on tiled floor',
    })) as HTMLImageElement
    expect(screen.queryByTestId('pg-image-size-mismatch')).toBeNull()
    expect(screen.getByTestId('pg-session-run-item')).toHaveTextContent(
      'Requested 3808x1632'
    )

    Object.defineProperty(previewImg, 'naturalWidth', {
      configurable: true,
      value: 1448,
    })
    Object.defineProperty(previewImg, 'naturalHeight', {
      configurable: true,
      value: 1086,
    })
    fireEvent.load(previewImg)

    const mismatchBanner = await screen.findByTestId('pg-image-size-mismatch')
    expect(mismatchBanner).toHaveTextContent('3808x1632')
    expect(mismatchBanner).toHaveTextContent('1448x1086')
    expect(
      screen.getByText('IMAGE · gpt-image-2.6-flare · 1448x1086')
    ).toBeVisible()
    expect(screen.getByTestId('pg-session-run-mismatch')).toHaveTextContent(
      'Requested pixels 3808x1632'
    )
    expect(screen.getByTestId('pg-session-run-mismatch')).toHaveTextContent(
      'Returned pixels 1448x1086'
    )
  })

  it('does not show a pixel mismatch alert when returned pixels match or when auto size is requested', async () => {
    const user = await renderImagePlayground('gpt-image-2.6-flare')
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'match-key' } },
    })
    const gateway = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [
            {
              url: 'https://cdn.example.test/auto-result.png',
              size: '1448x1086',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )
    vi.stubGlobal('fetch', gateway)

    await user.type(
      screen.getByRole('textbox', { name: /Prompt/ }),
      'Auto size portrait'
    )
    await user.click(screen.getByRole('button', { name: /^Generate/ }))

    await screen.findByRole('img', { name: 'Auto size portrait' })
    expect(screen.queryByTestId('pg-image-size-mismatch')).toBeNull()
    expect(screen.getByTestId('pg-session-run-item')).toHaveTextContent(
      'Requested auto · Returned 1448x1086'
    )
  })

  it('supports Nano Banana 3 standard generation with 8K live pricing, RGBA background, and medium thinking default', async () => {
    const nb3Expr =
      '(tier("image", fixed(0.1)) * image_count) * (param("generationConfig.imageConfig.imageSize") == "8K" || param("generationConfig.imageConfig.imageSize") == "8k" || param("generation_config.image_config.image_size") == "8K" || param("generation_config.image_config.image_size") == "8k" || param("response_format.image_size") == "8K" || param("response_format.image_size") == "8k" || param("size") == "8K" || param("size") == "8k" || param("resolution") == "8K" || param("resolution") == "8k" ? 2.5 : 1)'
    const user = await renderImagePlayground('gemini-nano-banana-3', {
      supportedEndpointTypes: ['gemini'],
      pricingOverride: {
        billing_mode: 'tiered_expr',
        billing_expr: nb3Expr,
      },
    })
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'gemini-nb3-key' } },
    })
    const gateway = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    inlineData: {
                      mimeType: 'image/png',
                      data: 'iVBORw0KGgo=',
                    },
                  },
                ],
              },
            },
          ],
        })
      )
    )
    vi.stubGlobal('fetch', gateway)

    expect(
      screen.getByText(
        'POST /v1beta/models/gemini-nano-banana-3:generateContent'
      )
    ).toBeVisible()
    expect(screen.getByText('0 / 14')).toBeVisible()

    // Default 1K tier bills at 0.1 USD * 7 CNY/USD = ¥0.7
    await waitFor(() =>
      expect(screen.getByLabelText('Reference price')).toHaveTextContent(
        /^[¥￥]0\.7$/
      )
    )

    const tierGroup = screen.getByRole('group', { name: 'Resolution tier' })
    expect(
      within(tierGroup).queryByRole('button', { name: '512px' })
    ).toBeNull()
    await user.click(within(tierGroup).getByRole('button', { name: '8K' }))

    // Live 8K quote updates to 0.25 USD * 7 CNY/USD = ¥1.75
    await waitFor(() =>
      expect(screen.getByLabelText('Reference price')).toHaveTextContent(
        /^[¥￥]1\.75$/
      )
    )
    expect(
      screen.getByText(
        '8K high-resolution output takes longer to process and bills at the 8K rate when configured.'
      )
    ).toBeVisible()

    await user.click(screen.getByRole('combobox', { name: 'Aspect ratio' }))
    await user.click(await screen.findByRole('option', { name: '16:9' }))
    expect(screen.getByTestId('pg-resolved-pixel-size')).toHaveTextContent(
      '10880 × 6120 px'
    )

    const formatGroup = screen.getByRole('group', { name: 'Output format' })
    expect(
      within(formatGroup).getByRole('button', { name: 'PNG' })
    ).toHaveClass('is-active')
    await user.click(within(formatGroup).getByRole('button', { name: 'JPEG' }))
    expect(
      within(formatGroup).getByRole('button', { name: 'JPEG' })
    ).toHaveClass('is-active')
    expect(screen.getByText('8K · 16:9 · 10880 × 6120 · JPEG')).toBeVisible()

    const bgGroup = screen.getByRole('group', { name: 'Background alpha' })
    await user.click(
      within(bgGroup).getByRole('button', { name: 'Transparent (RGBA)' })
    )
    expect(
      within(formatGroup).getByRole('button', { name: 'PNG' })
    ).toHaveClass('is-active')
    expect(
      within(formatGroup).getByRole('button', { name: 'JPEG' })
    ).toBeDisabled()
    expect(
      screen.getByText('Outputs an RGBA PNG with native alpha transparency.')
    ).toBeVisible()
    expect(screen.getByText('8K · 16:9 · 10880 × 6120 · PNG')).toBeVisible()

    const thinkingGroup = screen.getByRole('group', { name: 'Thinking level' })
    expect(
      within(thinkingGroup).getByRole('button', { name: 'Medium' })
    ).toHaveClass('is-active')

    await user.type(
      screen.getByRole('textbox', { name: /Prompt/ }),
      'Steampunk brass compass emblem'
    )
    await user.click(screen.getByRole('button', { name: /^Generate/ }))

    await waitFor(() =>
      expect(gateway).toHaveBeenCalledWith(
        '/v1beta/models/gemini-nano-banana-3:generateContent',
        expect.objectContaining({ method: 'POST' })
      )
    )
    const sentPayload = JSON.parse(
      String(gateway.mock.calls[0]?.[1]?.body ?? '{}')
    ) as Record<string, unknown>
    expect(sentPayload).toEqual({
      contents: [
        {
          role: 'user',
          parts: [{ text: 'Steampunk brass compass emblem' }],
        },
      ],
      generationConfig: {
        responseModalities: ['IMAGE'],
        imageConfig: {
          imageSize: '8K',
          aspectRatio: '16:9',
          background: 'TRANSPARENT',
        },
        responseFormat: {
          image: {
            mimeType: 'IMAGE_PNG',
          },
        },
        thinkingConfig: {
          thinkingLevel: 'medium',
        },
      },
    })
  })

  it('sends IMAGE_JPEG for Nano Banana 3 standard generation and re-enables JPEG when leaving transparent background', async () => {
    const user = await renderImagePlayground('gemini-nano-banana-3', {
      supportedEndpointTypes: ['gemini'],
    })
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'gemini-nb3-jpeg-key' } },
    })
    const gateway = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    inlineData: {
                      mimeType: 'image/jpeg',
                      data: '/9j/4AAQ',
                    },
                  },
                ],
              },
            },
          ],
        })
      )
    )
    vi.stubGlobal('fetch', gateway)

    const bgGroup = screen.getByRole('group', { name: 'Background alpha' })
    const formatGroup = screen.getByRole('group', { name: 'Output format' })
    await user.click(
      within(bgGroup).getByRole('button', { name: 'Transparent (RGBA)' })
    )
    expect(
      within(formatGroup).getByRole('button', { name: 'JPEG' })
    ).toBeDisabled()

    await user.click(
      within(bgGroup).getByRole('button', { name: 'Opaque (RGB)' })
    )
    expect(
      within(formatGroup).getByRole('button', { name: 'JPEG' })
    ).toBeEnabled()
    await user.click(within(formatGroup).getByRole('button', { name: 'JPEG' }))

    await user.type(
      screen.getByRole('textbox', { name: /Prompt/ }),
      'Editorial studio portrait'
    )
    await user.click(screen.getByRole('button', { name: /^Generate/ }))

    await waitFor(() => expect(gateway).toHaveBeenCalledTimes(1))
    const sentPayload = JSON.parse(
      String(gateway.mock.calls[0]?.[1]?.body ?? '{}')
    ) as Record<string, unknown>
    expect(sentPayload).toEqual({
      contents: [
        {
          role: 'user',
          parts: [{ text: 'Editorial studio portrait' }],
        },
      ],
      generationConfig: {
        responseModalities: ['IMAGE'],
        imageConfig: {
          imageSize: '1K',
          background: 'OPAQUE',
        },
        responseFormat: {
          image: {
            mimeType: 'IMAGE_JPEG',
          },
        },
        thinkingConfig: {
          thinkingLevel: 'medium',
        },
      },
    })
  })

  it('supports Nano Banana 3 direct upsampling without a prompt and layered SVG multi-part output', async () => {
    const user = await renderImagePlayground('gemini-nano-banana-3', {
      supportedEndpointTypes: ['gemini'],
    })
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'gemini-nb3-task-key' } },
    })
    const gateway = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: 'image/jpeg',
                        data: '/9j/4AAQ',
                      },
                    },
                  ],
                },
              },
            ],
          })
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: 'image/svg+xml',
                        data: 'PHN2Zz48L3N2Zz4=',
                      },
                    },
                    {
                      inlineData: {
                        mimeType: 'image/png',
                        data: 'iVBORw0KGgo=',
                      },
                    },
                  ],
                },
              },
            ],
          })
        )
      )
    vi.stubGlobal('fetch', gateway)

    const taskGroup = screen.getByRole('group', { name: 'Image task' })
    await user.click(
      within(taskGroup).getByRole('button', { name: 'Direct upscale' })
    )

    const tierGroup = screen.getByRole('group', { name: 'Resolution tier' })
    expect(within(tierGroup).queryByRole('button', { name: '1K' })).toBeNull()
    expect(within(tierGroup).getByRole('button', { name: '2K' })).toHaveClass(
      'is-active'
    )
    expect(screen.queryByRole('combobox', { name: 'Aspect ratio' })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Background alpha' })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Thinking level' })).toBeNull()
    expect(screen.queryByRole('switch', { name: 'Web search' })).toBeNull()
    expect(screen.queryByRole('switch', { name: 'Image search' })).toBeNull()
    const upscaleFormatGroup = screen.getByRole('group', {
      name: 'Output format',
    })
    expect(
      within(upscaleFormatGroup).getByRole('button', { name: 'PNG' })
    ).toHaveClass('is-active')
    await user.click(
      within(upscaleFormatGroup).getByRole('button', { name: 'JPEG' })
    )
    expect(
      within(upscaleFormatGroup).getByRole('button', { name: 'JPEG' })
    ).toHaveClass('is-active')

    expect(
      screen.getByText(
        'Please add at least one reference image for direct upsampling.'
      )
    ).toBeVisible()
    expect(screen.getByRole('button', { name: /^Generate/ })).toBeDisabled()

    await user.click(within(tierGroup).getByRole('button', { name: '4K' }))
    expect(screen.getByText('4K · JPEG')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Add image URL' }))
    await user.type(
      screen.getByPlaceholderText('Paste image URL and press Enter'),
      'https://example.com/photo-1k.jpg{Enter}'
    )

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^Generate/ })).toBeEnabled()
    )
    await user.click(screen.getByRole('button', { name: /^Generate/ }))

    await waitFor(() => expect(gateway).toHaveBeenCalledTimes(1))
    const upscalePayload = JSON.parse(
      String(gateway.mock.calls[0]?.[1]?.body ?? '{}')
    ) as Record<string, unknown>
    expect(upscalePayload).toEqual({
      contents: [
        {
          role: 'user',
          parts: [
            {
              fileData: {
                mimeType: 'image/jpeg',
                fileUri: 'https://example.com/photo-1k.jpg',
              },
            },
          ],
        },
      ],
      generationConfig: {
        responseModalities: ['IMAGE'],
        imageConfig: {
          task: 'UPSCALE',
          imageSize: '4K',
        },
        responseFormat: {
          image: {
            mimeType: 'IMAGE_JPEG',
          },
        },
      },
    })

    // Switch to Layered SVG mode
    await user.click(
      within(taskGroup).getByRole('button', { name: 'Layered SVG' })
    )
    expect(screen.queryByRole('group', { name: 'Output format' })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Background alpha' })).toBeNull()
    expect(screen.queryByRole('switch', { name: 'Web search' })).toBeNull()
    expect(screen.queryByRole('switch', { name: 'Image search' })).toBeNull()
    expect(screen.getByRole('group', { name: 'Thinking level' })).toBeVisible()

    await user.click(
      within(screen.getByRole('group', { name: 'Resolution tier' })).getByRole(
        'button',
        { name: '2K' }
      )
    )
    await user.click(screen.getByRole('combobox', { name: 'Aspect ratio' }))
    await user.click(await screen.findByRole('option', { name: '3:4' }))
    await user.type(
      screen.getByRole('textbox', { name: /Prompt/ }),
      'Paris Jazz 2026 geometric poster'
    )
    await user.click(screen.getByRole('button', { name: /^Generate/ }))

    await waitFor(() => expect(gateway).toHaveBeenCalledTimes(2))
    const svgPayload = JSON.parse(
      String(gateway.mock.calls[1]?.[1]?.body ?? '{}')
    ) as Record<string, unknown>
    expect(svgPayload).toEqual({
      contents: [
        {
          role: 'user',
          parts: [
            { text: 'Paris Jazz 2026 geometric poster' },
            {
              fileData: {
                mimeType: 'image/jpeg',
                fileUri: 'https://example.com/photo-1k.jpg',
              },
            },
          ],
        },
      ],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: {
          task: 'SVG_LAYERING',
          imageSize: '2K',
          aspectRatio: '3:4',
        },
        thinkingConfig: {
          thinkingLevel: 'medium',
        },
      },
    })

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'SVG' })).toBeVisible()
    )
    expect(screen.getByRole('button', { name: 'PNG Preview' })).toBeVisible()
    expect(screen.getByRole('link', { name: /下载原图/ })).toHaveAttribute(
      'download',
      'magirouter-image.svg'
    )
  })

  it('accepts Gemini native image models tagged with @mr:catalog:v1=image when /api/pricing omits modalities', async () => {
    await renderImagePlayground('gemini-nano-banana-3', {
      supportedEndpointTypes: ['gemini'],
      pricingOverride: {
        tags: '推理,多模态,8K,@mr:catalog:v1=image',
        input_modalities: undefined,
        output_modalities: undefined,
        billing_mode: 'tiered_expr',
        billing_expr:
          'tier("6.8 汇率", p * 10.2 + cr * 1.02 + c * 51 + img_o * 204)',
      },
    })

    expect(
      screen.queryByText(
        'This model does not have /v1beta/models/gemini-nano-banana-3:generateContent configured.'
      )
    ).toBeNull()
    expect(
      screen.getByText(
        'POST /v1beta/models/gemini-nano-banana-3:generateContent'
      )
    ).toBeVisible()
    const priceReadout = screen.getByLabelText('Reference price')
    expect(priceReadout).toHaveClass('pg-price-minimal', 'is-muted')
    expect(priceReadout).toHaveTextContent('Token-based')
    expect(priceReadout).not.toHaveTextContent(/[¥￥]/)
  })
})
