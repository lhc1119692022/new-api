import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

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
import { afterEach, assert, describe, expect, it, vi } from 'vitest'

import type { PricingModel } from '@/features/pricing/types'
import { api } from '@/lib/api'
import { formatLogQuota } from '@/lib/format'
import type { ModelCapabilities, ModelProtocol } from '@/lib/model-contract'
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
    keyConcurrency?: number
    accountConcurrency?: number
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
          concurrency_limit:
            options?.keyConcurrency === undefined
              ? undefined
              : {
                  enabled: true,
                  effective_limit: options.keyConcurrency,
                },
          model_contracts: keyContract
            ? { [modelName]: keyContract }
            : undefined,
          data: [modelName],
        },
      }
    }
    if (url === '/api/user/self') {
      return {
        data: {
          success: true,
          data: {
            id: 37,
            concurrency_limit: {
              enabled: true,
              effective_limit: options?.accountConcurrency,
            },
          },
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
  sessionStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// 只有显式指定离线交换目录才读取 Go 投影。用实际表单的 POST 校验跨站脚本，
// 避免脚本和表单各自选取不同的默认参数、密钥版本或协议。
const exchange = process.env.MAGI_CONTRACT_REPLAY
if (exchange) {
  const projections: { state: string; group: string; web: PricingModel }[] =
    JSON.parse(readFileSync(resolve(exchange, 'catalog.json'), 'utf8'))
  const requests: {
    site: string
    state: string
    group: string
    path: string
    version: string
    variant: string
    body: Record<string, unknown>
  }[] = JSON.parse(readFileSync(resolve(exchange, 'requests.json'), 'utf8'))
  for (const { state, group, web } of projections) {
    const name = web.model_name
    const variant = web.model_contract?.variants[0]
    if (!variant) throw new Error(`Missing projection: ${name}`)
    const video = variant.category === 'video'
    it(`submits gateway projection ${state} ${group} ${name}`, async () => {
      const expected = requests.find(
        (request) =>
          request.state === state &&
          request.site === 'web' &&
          request.group === group &&
          request.body.model === name
      )
      if (!expected) throw new Error(`Missing client request: ${name}`)
      const user = await renderImagePlayground(name, {
        group,
        initialMode: video ? 'video' : 'image',
        keyContract: web.model_contract,
        pricingOverride: web,
      })
      vi.spyOn(api, 'post').mockResolvedValue({
        data: { success: true, data: { key: 'stub' } },
      })
      const send = vi.fn().mockResolvedValue(Response.json({ data: [] }))
      vi.stubGlobal('fetch', send)
      if (video) {
        await user.click(screen.getByRole('button', { name: '文生视频' }))
        const smart = screen.queryByRole('checkbox', {
          name: '智能时长（由模型自动决定）',
        })
        expect(Boolean(smart)).toBe(variant.capabilities.smart_duration)
      }
      await user.type(
        screen.getByRole('textbox', { name: /Prompt/ }),
        video ? 'pan' : 'lamp'
      )
      const limit = variant.capabilities.max_outputs ?? 1
      const counts = screen.queryByRole('group', { name: 'Image count' })
      if (limit > 1) {
        if (!counts) throw new Error(`Missing count selector: ${name}`)
        const count = expected.body.n ?? 1
        await user.click(
          within(counts).getByRole('button', { name: new RegExp(`^${count} `) })
        )
      } else if (counts) {
        expect(
          within(counts).getByRole('button', { name: /^1 / })
        ).toHaveAttribute('aria-pressed', 'true')
      }
      const refs = [expected.body.image, expected.body.images]
        .flat()
        .filter((value): value is string => typeof value === 'string')
      if (state === 'edit') {
        const data = Buffer.from(refs[0].split(',')[1], 'base64')
        await user.upload(
          screen.getByLabelText('Upload reference image'),
          new File([new Uint8Array(data)], 'original.png', {
            type: 'image/png',
          })
        )
        await screen.findByRole('img', { name: 'original.png' })
        loadReference(
          'original.png',
          data.readUInt32BE(16),
          data.readUInt32BE(20)
        )
      } else if (
        refs.length &&
        variant.capabilities.reference_input === 'inline-image'
      ) {
        const input = screen.getByLabelText('Upload reference image')
        await user.upload(
          input,
          refs.map((_, i) => new File(['A'], `${i}.png`, { type: 'image/png' }))
        )
        await waitFor(() =>
          expect(screen.getAllByTestId('pg-ref-slot-filled')).toHaveLength(
            refs.length
          )
        )
      } else {
        for (const ref of refs) {
          await user.click(
            screen.getByRole('button', { name: 'Add image URL' })
          )
          await user.type(
            screen.getByPlaceholderText('Paste image URL and press Enter'),
            `${ref}{Enter}`
          )
        }
      }
      await user.click(screen.getByRole('button', { name: /^Generate/ }))
      await waitFor(() => expect(send).toHaveBeenCalledOnce())
      const [path, request] = send.mock.calls[0]
      expect(path).toBe(expected.path)
      expect(request.headers['X-Magi-Contract-Version']).toBe(expected.version)
      expect(request.headers['X-Magi-Contract-Variant']).toBe(expected.variant)
      expect(JSON.parse(request.body)).toEqual(expected.body)
    })
  }
}

function loadReference(name: string, width: number, height: number) {
  const image = screen.getByRole('img', { name })
  Object.defineProperties(image, {
    naturalWidth: { value: width, configurable: true },
    naturalHeight: { value: height, configurable: true },
  })
  fireEvent.load(image)
}

function editModel(
  capabilities?: ModelCapabilities,
  protocol: ModelProtocol = 'openai-images'
): PricingModel['model_contract'] {
  return {
    version: 'edit-size',
    spec_version: 2,
    variants: [
      {
        group: 'default',
        category: 'image',
        protocol,
        endpoints:
          protocol === 'google-images'
            ? ['gemini']
            : ['image-generation', 'image-edits'],
        capabilities: {
          image_profile: 'gpt-image-2.6',
          modes: ['text', 'image'],
          max_images: 2,
          resolutions: ['1K', '2K'],
          default_resolution: '1K',
          aspect_ratios: ['1:1', '16:9', '9:16'],
          default_aspect_ratio: '1:1',
          custom_pixels: true,
          pixel_multiple: 8,
          max_edge: 2304,
          max_aspect_ratio: 2,
          mask: true,
          ...capabilities,
        },
      },
    ],
  }
}

describe('Image Playground Studio', () => {
  it('keeps prompt dividers literal on a single image and blocks a mismatched batch before posting', async () => {
    const user = await renderImagePlayground('flux-3-image')
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'stub' } },
    })
    const send = vi
      .fn()
      .mockImplementation(async () =>
        Response.json({ data: [{ url: 'https://example.test/one.png' }] })
      )
    vi.stubGlobal('fetch', send)
    const prompt = 'Product brief\n---\nfront\n---\ndetail'
    fireEvent.input(screen.getByRole('textbox', { name: /Prompt/ }), {
      target: { value: prompt },
    })
    const generate = screen.getByRole('button', { name: /^Generate/ })
    await user.click(generate)
    await waitFor(() => {
      const images = screen.getAllByRole('img')
      expect(images.map((image) => image.getAttribute('src'))).toContain(
        'https://example.test/one.png'
      )
    })
    expect(send).toHaveBeenCalledTimes(1)
    expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({
      prompt,
      n: 1,
    })
    await user.click(screen.getByRole('button', { name: '4 image(s)' }))
    expect(generate).toBeDisabled()
    await user.click(generate)
    expect(send).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('button', { name: '2 image(s)' }))
    await user.click(generate)
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3))
    expect(
      send.mock.calls.slice(1).map(([, init]) => JSON.parse(init.body).prompt)
    ).toEqual(['Product brief\nfront', 'Product brief\ndetail'])
  })

  it('keeps the mixed image route available when no watermark was selected', async () => {
    const user = await renderImagePlayground('seedream-5-5', {
      pricingOverride: {
        model_contract: {
          version: 'mixed-image',
          spec_version: 2,
          variants: [
            {
              group: 'default',
              category: 'image',
              protocol: 'openai-images',
              endpoints: ['image-generation'],
              capabilities: {
                image_profile: 'seedream-5.5',
                default_resolution: '2K',
                resolutions: ['2K'],
                aspect_ratios: ['1:1'],
                max_outputs: 1,
                output_formats: ['png'],
                backgrounds: ['auto'],
                watermark: true,
                omit_default_watermark: true,
              },
            },
          ],
        },
      },
    })
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'stub' } },
    })
    const send = vi.fn().mockResolvedValue(Response.json({ data: [] }))
    vi.stubGlobal('fetch', send)
    await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'Lamp')
    await user.click(screen.getByRole('button', { name: /^Generate/ }))
    await waitFor(() => expect(send).toHaveBeenCalledOnce())
    const request = JSON.parse(send.mock.calls[0][1].body)
    expect(request).toMatchObject({ model: 'seedream-5-5', prompt: 'Lamp' })
    expect(request).not.toHaveProperty('watermark')
  })

  it.each([false, true])(
    'uses the selected route’s independent requests and per-call references, while raw JSON remains one order (reference: %s)',
    async (withReference) => {
      const capabilities = {
        image_profile: 'seedream-5.5',
        max_outputs: 16,
        independent_image_requests: true,
        max_layers: 30,
        min_pixels: 921600,
        max_pixels: 4624220,
        reference_route: 'always-generations' as const,
        reference_image_price: 0.04,
        output_formats: ['png'],
        watermark: false,
      }
      const user = await renderImagePlayground('studio-alias', {
        pricingOverride: {
          model_contract: editModel(capabilities),
          billing_mode: 'tiered_expr',
          billing_expr: 'tier("image", fixed(0.095)) * image_count',
        },
      })
      vi.spyOn(api, 'post').mockResolvedValue({
        data: { success: true, data: { key: 'stub' } },
      })
      const send = vi
        .fn()
        .mockImplementation(async () =>
          Response.json({ data: [{ url: 'https://example.test/one.png' }] })
        )
      vi.stubGlobal('fetch', send)
      const image = 'https://example.test/input.png'
      if (withReference) {
        await user.click(screen.getByRole('button', { name: 'Add image URL' }))
        await user.type(
          screen.getByPlaceholderText('Paste image URL and press Enter'),
          `${image}{Enter}`
        )
      }
      await user.click(screen.getByRole('button', { name: '2 image(s)' }))
      await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'lamp')
      const price = screen.getByLabelText('Reference price')
      expect(price).toHaveTextContent(withReference ? '¥1.89' : '¥1.33')
      await user.click(screen.getByRole('button', { name: /^Generate/ }))
      await waitFor(() => expect(send).toHaveBeenCalledTimes(2))
      const bodies = send.mock.calls.map(([path, init]) => {
        expect(path).toBe('/v1/images/generations')
        return JSON.parse(init.body)
      })
      expect(bodies[0]).toMatchObject({
        model: 'studio-alias',
        prompt: 'lamp',
        n: 1,
      })
      expect(bodies[0].image).toBe(withReference ? image : undefined)
      expect(bodies[1]).toEqual(bodies[0])

      await user.click(screen.getByRole('tab', { name: 'JSON' }))
      const manual = { ...bodies[0], n: 2 }
      fireEvent.input(
        screen.getByRole('textbox', { name: 'Request body JSON' }),
        {
          target: { value: JSON.stringify(manual) },
        }
      )
      expect(screen.getByLabelText('Reference price')).toHaveTextContent(
        withReference ? '¥1.61' : '¥1.33'
      )
      await user.click(screen.getByRole('button', { name: /^Generate/ }))
      await waitFor(() => expect(send).toHaveBeenCalledTimes(3))
      expect(JSON.parse(send.mock.calls[2][1].body)).toEqual(manual)
      const warning = await screen.findByRole('status', { name: 'Image count' })
      expect(warning).toHaveTextContent('Returned 1 image(s)')
      expect(warning).toHaveTextContent('Requested 2 image(s)')
      expect(screen.getAllByTestId('pg-session-run-item')[0]).toHaveTextContent(
        'Image count 1 / 2'
      )
      expect(send).toHaveBeenCalledTimes(3)
    }
  )

  it('shows the finished image before a slow receipt and merges headers for that order only', async () => {
    const user = await renderImagePlayground('native-batch', {
      imageDeliveryMode: 'sync',
      pricingOverride: { model_contract: editModel({ max_outputs: 4 }) },
    })
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'stub' } },
    })
    const imageUrl = 'https://example.test/immediate.png'
    const headers = {
      'X-MagiRouter-Image-Id': 'img_immediate',
      'X-MagiRouter-Group': encodeURIComponent('原图分组'),
    }
    let settle!: (response: Response) => void
    const pending = new Promise<Response>((resolve) => {
      settle = resolve
    })
    const send = vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method === 'HEAD') return pending
      return Response.json({ data: [{ url: imageUrl }] }, { headers })
    })
    vi.stubGlobal('fetch', send)
    await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'lamp')
    await user.click(screen.getByRole('button', { name: /^Generate/ }))
    try {
      const run = await screen.findByTestId('pg-session-run-item')
      expect(
        screen
          .getAllByRole('img')
          .some((img) => img.getAttribute('src') === imageUrl)
      ).toBe(true)
      expect(run).not.toHaveTextContent(formatLogQuota(20500))
    } finally {
      settle(
        new Response(null, {
          headers: {
            'X-MagiRouter-Image-Id': 'img_immediate',
            'X-MagiRouter-Model': 'native-batch',
            'X-MagiRouter-Quota': '20500',
          },
        })
      )
    }
    await waitFor(() =>
      expect(screen.getByTestId('pg-session-run-item')).toHaveTextContent(
        formatLogQuota(20500)
      )
    )
    expect(screen.getByTestId('pg-session-run-item')).toHaveTextContent(
      '原图分组'
    )
    expect(send.mock.calls.map(([, init]) => init.method)).toEqual([
      'POST',
      'HEAD',
    ])
  })

  it.each(['sync', 'stream', 'async', 'resume'])(
    'keeps a short %s batch visible and records the submitted quantity without a second order',
    async (delivery) => {
      const async = delivery === 'async' || delivery === 'resume'
      const options = {
        imageDeliveryMode: async ? ('async' as const) : ('sync' as const),
        pricingOverride: { model_contract: editModel({ max_outputs: 4 }) },
      }
      let user = await renderImagePlayground('native-batch', options)
      vi.spyOn(api, 'post').mockResolvedValue({
        data: { success: true, data: { key: 'stub' } },
      })
      const url = 'https://example.test/one.png'
      const taskId = 'img_lamp'
      let interrupted = delivery === 'resume'
      const send = vi.fn(async (path: string, init: RequestInit) => {
        if (init.method === 'POST' && async) {
          return Response.json({
            task_id: taskId,
            status: 'queued',
            poll_interval_ms: 1,
          })
        }
        if (delivery === 'stream') {
          return new Response(
            `data: {"type":"image_generation.completed","url":"${url}"}\n\ndata: [DONE]\n\n`,
            {
              headers: { 'Content-Type': 'text/event-stream' },
            }
          )
        }
        if (async) expect(path).toBe(`/v1/images/tasks/${taskId}`)
        if (interrupted) return Response.json({}, { status: 401 })
        const reply = Response.json({
          ...(async && { task_id: taskId, status: 'completed' }),
          ...(delivery !== 'resume' && {
            image_delivery: { status: 'partial', requested: 2, delivered: 1 },
          }),
          data: [{ url }],
        })
        if (async) {
          reply.headers.set('X-MagiRouter-Image-Id', taskId)
          reply.headers.set('X-MagiRouter-Model', 'native-batch')
          reply.headers.set(
            'X-MagiRouter-Group',
            encodeURIComponent('图片原组')
          )
          reply.headers.set('X-MagiRouter-Quota', '67500')
        }
        return reply
      })
      vi.stubGlobal('fetch', send)
      await user.click(screen.getByRole('button', { name: '2 image(s)' }))
      await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'lamp')
      await user.click(screen.getByRole('button', { name: /^Generate/ }))
      if (interrupted) {
        await screen.findByRole('button', { name: 'Resume polling' })
        expect(JSON.stringify(sessionStorage)).not.toContain('"prompt"')
        cleanup()
        interrupted = false
        user = await renderImagePlayground('native-batch', options)
        await user.click(
          await screen.findByRole('button', { name: 'Resume polling' })
        )
      }
      const warning = await screen.findByRole('status', { name: 'Image count' })
      expect(warning).toHaveTextContent('Returned 1 image(s)')
      expect(warning).toHaveTextContent('Requested 2 image(s)')
      const image = screen
        .getAllByRole('img')
        .find((item) => item.getAttribute('src') === url)
      assert.isDefined(image)
      expect(image).toBeVisible()
      Object.defineProperties(image, {
        naturalWidth: { value: 1040 },
        naturalHeight: { value: 1024 },
      })
      fireEvent.load(image)
      const run = screen.getByTestId('pg-session-run-item')
      expect(run).toHaveTextContent('Image count 1 / 2')
      if (async) {
        expect(run).toHaveTextContent('图片原组')
        expect(run).toHaveTextContent(formatLogQuota(67500))
        expect(
          within(run).getByRole('link', { name: 'Task logs' })
        ).toHaveAttribute('title', taskId)
      }
      expect(
        screen.queryByRole('button', { name: 'Resume polling' })
      ).toBeNull()
      const posts = send.mock.calls.filter(([, init]) => init.method === 'POST')
      expect(posts).toHaveLength(1)
      expect(JSON.parse(String(posts[0][1].body)).n).toBe(2)
    }
  )

  it('dispatches independent image prompts with the same refs, per-image routing and fees', async () => {
    const user = await renderImagePlayground('edit-alias', {
      pricingOverride: {
        model_contract: editModel({
          max_outputs: 4,
          reference_route: 'auto',
          reference_image_price: 0.05,
        }),
        billing_mode: 'tiered_expr',
        billing_expr: 'tier("image", fixed(0.1)) * image_count',
      },
    })
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'stub' } },
    })
    const send = vi
      .fn()
      .mockImplementation(async () =>
        Response.json({ data: [{ url: 'https://example.test/image.png' }] })
      )
    vi.stubGlobal('fetch', send)
    await user.upload(
      screen.getByLabelText('Upload reference image'),
      new File(['A'], 'a.png', { type: 'image/png' })
    )
    await screen.findByRole('img', { name: 'a.png' })
    loadReference('a.png', 1920, 1080)
    await user.click(screen.getByRole('button', { name: '2 image(s)' }))
    fireEvent.input(screen.getByRole('textbox', { name: /Prompt/ }), {
      target: {
        value: 'Brass lamp\r\n---\r\nreference\r\nblue\r\n---\r\nedit',
      },
    })
    await user.click(screen.getByRole('button', { name: /^Generate/ }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    expect(send.mock.calls.map(([path]) => path)).toEqual([
      '/v1/images/generations',
      '/v1/images/edits',
    ])
    const bodies = send.mock.calls.map(([, init]) => JSON.parse(init.body))
    expect(bodies[0]).toMatchObject({
      prompt: 'Brass lamp\nreference\nblue',
      n: 1,
      images: [{ image_url: 'data:image/png;base64,QQ==' }],
      size: '1920x1080',
    })
    expect(bodies[1]).toEqual({ ...bodies[0], prompt: 'Brass lamp\nedit' })
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      /^[¥￥]2\.1/
    )
    expect(screen.getByTestId('pg-image-count-value')).toHaveTextContent(
      '2 image(s)'
    )
    await user.click(screen.getByRole('button', { name: '4 image(s)' }))
    expect(screen.getByRole('button', { name: /^Generate/ })).toBeDisabled()
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('dispatches independent image prompts on Gemini without adding n, and JSON stays a single request', async () => {
    const user = await renderImagePlayground('nano-banana-pro', {
      supportedEndpointTypes: ['gemini'],
    })
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'stub' } },
    })
    const send = vi.fn().mockImplementation(async () =>
      Response.json({
        candidates: [
          {
            content: {
              parts: [{ inlineData: { mimeType: 'image/png', data: 'QQ==' } }],
            },
          },
        ],
      })
    )
    vi.stubGlobal('fetch', send)
    await user.click(screen.getByRole('button', { name: '2 image(s)' }))
    const text = '---\nred\n---\nblue'
    fireEvent.input(screen.getByRole('textbox', { name: /Prompt/ }), {
      target: { value: text },
    })
    await user.click(screen.getByRole('button', { name: /^Generate/ }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    const bodies = send.mock.calls.map(([path, init]) => {
      expect(path).toBe('/v1beta/models/nano-banana-pro:generateContent')
      return JSON.parse(init.body)
    })
    expect(bodies.map((body) => body.contents[0].parts)).toEqual([
      [{ text: 'red' }],
      [{ text: 'blue' }],
    ])
    for (const body of bodies) expect(body).not.toHaveProperty('n')
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      /^[¥￥]0\.14/
    )
    await user.click(screen.getByRole('tab', { name: 'JSON' }))
    const editor = screen.getByRole('textbox', {
      name: 'Request body JSON',
    }) as HTMLTextAreaElement
    expect(JSON.parse(editor.value)).toEqual(bodies[0])
    const manual = {
      ...bodies[0],
      contents: [{ role: 'user', parts: [{ text }] }],
    }
    fireEvent.input(editor, { target: { value: JSON.stringify(manual) } })
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      /^[¥￥]0\.07$/
    )
    await user.click(screen.getByRole('button', { name: /^Generate/ }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3))
    expect(JSON.parse(send.mock.calls[2][1].body)).toEqual(manual)
  })

  it('validates every independent image prompt before sending any request', async () => {
    const user = await renderImagePlayground('short-prompts', {
      pricingOverride: {
        model_contract: editModel({ max_outputs: 1, max_prompt_length: 6 }),
      },
    })
    const send = vi
      .fn()
      .mockImplementation(async () => Response.json({ data: [] }))
    vi.stubGlobal('fetch', send)
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'stub' } },
    })
    const prompt = screen.getByRole('textbox', { name: /Prompt/ })
    const generate = screen.getByRole('button', { name: /^Generate/ })
    await user.click(screen.getByRole('button', { name: '2 image(s)' }))
    for (const value of [
      'a\n---\nb\n---\n  ',
      'a\n---\nb\n---\n12345',
      '---\na\n'.repeat(17),
    ]) {
      fireEvent.input(prompt, { target: { value } })
      expect(generate).toBeDisabled()
      await user.click(generate)
    }
    expect(send).not.toHaveBeenCalled()
    fireEvent.input(prompt, { target: { value: 'a\n---\nb\n---\n1234' } })
    expect(generate).toBeEnabled()
    await user.click(generate)
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2))
  })

  it.each([
    { keyConcurrency: 1, accountConcurrency: 6, expected: 1 },
    { keyConcurrency: 6, accountConcurrency: 2, expected: 6 },
    { keyConcurrency: 0, accountConcurrency: 2, expected: 6 },
    { keyConcurrency: undefined, accountConcurrency: 5, expected: 5 },
  ])(
    'starts $expected independent requests under the selected platform limit, not a fixed client cap',
    async (limits) => {
      const user = await renderImagePlayground('flux-3-image', limits)
      vi.spyOn(api, 'post').mockResolvedValue({
        data: { success: true, data: { key: 'stub' } },
      })
      const send = vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_, reject) => {
            init.signal?.addEventListener('abort', () =>
              reject(init.signal?.reason)
            )
          })
      )
      vi.stubGlobal('fetch', send)
      await user.click(screen.getByRole('combobox', { name: 'Image count' }))
      await user.click(screen.getByRole('option', { name: '6 image(s)' }))
      fireEvent.input(screen.getByRole('textbox', { name: /Prompt/ }), {
        target: { value: '---\na\n---\nb\n---\nc\n---\nd\n---\ne\n---\nf' },
      })
      await user.click(screen.getByRole('button', { name: /^Generate/ }))
      await waitFor(() => expect(send).toHaveBeenCalledTimes(limits.expected))
      await user.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(send).toHaveBeenCalledTimes(limits.expected)
      expect(send.mock.calls.every(([, init]) => init.signal?.aborted)).toBe(
        true
      )
    }
  )

  it('bounds independent image requests, retains successes in prompt order and shows partial failures', async () => {
    const user = await renderImagePlayground('flux-3-image', {
      keyConcurrency: 3,
    })
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'stub' } },
    })
    const replies: ((response: Response) => void)[] = []
    const send = vi.fn().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          replies.push(resolve)
        })
    )
    vi.stubGlobal('fetch', send)
    fireEvent.input(screen.getByRole('textbox', { name: /Prompt/ }), {
      target: { value: 'A --- B' },
    })
    await user.click(screen.getByRole('button', { name: '4 image(s)' }))
    await user.click(screen.getByRole('button', { name: /^Generate/ }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3))
    replies[2](Response.json({ data: [{ url: 'https://example.test/3.png' }] }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(4))
    replies[0](Response.json({ data: [{ url: 'https://example.test/1.png' }] }))
    replies[1](
      Response.json({ error: { message: 'failed request' } }, { status: 400 })
    )
    replies[3](Response.json({ data: [{ url: 'https://example.test/4.png' }] }))
    expect(await screen.findByText(/#2.*failed request/)).toBeVisible()
    expect(screen.getByRole('img', { name: '#1' })).toHaveAttribute(
      'src',
      'https://example.test/1.png'
    )
    await user.click(screen.getByRole('button', { name: '#3' }))
    expect(screen.getByRole('img', { name: '#3' })).toHaveAttribute(
      'src',
      'https://example.test/3.png'
    )
    for (const [, init] of send.mock.calls) {
      expect(JSON.parse(init.body)).toMatchObject({ prompt: 'A --- B', n: 1 })
    }
  })

  it('cancels independent image requests without losing completed images or starting queued work', async () => {
    const user = await renderImagePlayground('flux-3-image', {
      keyConcurrency: 3,
    })
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'stub' } },
    })
    const send = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ data: [{ url: 'https://example.test/1.png' }] })
      )
      .mockImplementation(
        (_path: string, init: RequestInit) =>
          new Promise<Response>((_, reject) => {
            init.signal?.addEventListener('abort', () =>
              reject(init.signal?.reason)
            )
          })
      )
    vi.stubGlobal('fetch', send)
    await user.click(screen.getByRole('combobox', { name: 'Image count' }))
    await user.click(screen.getByRole('option', { name: '5 image(s)' }))
    fireEvent.input(screen.getByRole('textbox', { name: /Prompt/ }), {
      target: { value: '---\na\n---\nb\n---\nc\n---\nd\n---\ne' },
    })
    await user.click(screen.getByRole('button', { name: /^Generate/ }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(4))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('img', { name: '#1' })).toHaveAttribute(
      'src',
      'https://example.test/1.png'
    )
    expect(send).toHaveBeenCalledTimes(4)
    for (const [, init] of send.mock.calls) {
      expect(init.signal.aborted).toBe(true)
    }
  })

  it('uses only the completed image from each independent image stream and preserves the other result on error', async () => {
    const user = await renderImagePlayground('gpt-image-2.5-flare', {
      imageDeliveryMode: 'stream',
    })
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'stub' } },
    })
    const send = vi
      .fn()
      .mockImplementation(async (_path: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body))
        const event =
          body.prompt === 'blue'
            ? { type: 'image_generation.completed', b64_json: 'QQ==' }
            : { type: 'error', error: { message: 'stream failed' } }
        return new Response(
          `data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`,
          { headers: { 'Content-Type': 'text/event-stream' } }
        )
      })
    vi.stubGlobal('fetch', send)
    await user.click(screen.getByRole('button', { name: '2 image(s)' }))
    fireEvent.input(screen.getByRole('textbox', { name: /Prompt/ }), {
      target: { value: '---\nblue\n---\nred' },
    })
    await user.click(screen.getByRole('button', { name: /^Generate/ }))
    expect(await screen.findByRole('img', { name: '#1' })).toHaveAttribute(
      'src',
      'data:image/png;base64,QQ=='
    )
    expect(screen.getByText(/#2.*stream failed/)).toBeVisible()
    expect(send).toHaveBeenCalledTimes(2)
    for (const [, init] of send.mock.calls) {
      expect(JSON.parse(init.body)).toMatchObject({ n: 1, stream: true })
    }
  })

  it('resumes each interrupted independent image task by ID without posting twice', async () => {
    const user = await renderImagePlayground('gpt-image-2.5-flare', {
      imageDeliveryMode: 'async',
    })
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'stub' } },
    })
    let resume = false
    let submissions = 0
    const send = vi
      .fn()
      .mockImplementation(async (path: string, init: RequestInit) => {
        if (init.method === 'POST') {
          return Response.json({
            task_id: `job-${++submissions}`,
            status: 'queued',
            poll_interval_ms: 1,
          })
        }
        if (!resume) return Response.json({}, { status: 401 })
        const taskId = path.split('/').at(-1)
        return Response.json({
          task_id: taskId,
          status: 'completed',
          data: [{ url: `https://example.test/${taskId}.png` }],
        })
      })
    vi.stubGlobal('fetch', send)
    await user.click(screen.getByRole('button', { name: '2 image(s)' }))
    fireEvent.input(screen.getByRole('textbox', { name: /Prompt/ }), {
      target: { value: 'shared lamp\n---\nblue\n---\nred' },
    })
    await user.click(screen.getByRole('button', { name: /^Generate/ }))
    const actions = await screen.findAllByRole('button', {
      name: 'Resume polling',
    })
    expect(actions).toHaveLength(2)
    expect(JSON.stringify(sessionStorage)).not.toMatch(/shared lamp|blue|red/)
    resume = true
    await user.click(actions[1])
    expect(await screen.findByRole('img', { name: '#2' })).toHaveAttribute(
      'src',
      'https://example.test/job-2.png'
    )
    await user.click(screen.getByRole('button', { name: 'Resume polling' }))
    expect(await screen.findByRole('img', { name: '#1' })).toHaveAttribute(
      'src',
      'https://example.test/job-1.png'
    )
    expect(screen.getByRole('button', { name: '#2' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Resume polling' })).toBeNull()
    expect(submissions).toBe(2)
  })

  it('offers independent image counts beyond native limits and keeps the single-call JSON unchanged', async () => {
    const user = await renderImagePlayground('two-per-call', {
      pricingOverride: { model_contract: editModel({ max_outputs: 2 }) },
    })
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'stub' } },
    })
    const send = vi
      .fn()
      .mockImplementation(async () =>
        Response.json({ data: [{ url: 'https://example.test/one.png' }] })
      )
    vi.stubGlobal('fetch', send)
    await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'lamp')
    await user.click(screen.getByRole('combobox', { name: 'Image count' }))
    expect(screen.getByRole('option', { name: '16 image(s)' })).toBeVisible()
    expect(screen.queryByRole('option', { name: '17 image(s)' })).toBeNull()
    await user.click(screen.getByRole('option', { name: '5 image(s)' }))
    expect(screen.getByLabelText('Reference price')).toHaveTextContent(
      /^[¥￥]0\.35$/
    )
    const generate = screen.getByRole('button', { name: /^Generate/ })
    await user.click(generate)
    await waitFor(() => expect(send).toHaveBeenCalledTimes(5))
    for (const [, init] of send.mock.calls) {
      expect(JSON.parse(init.body).n).toBe(1)
    }
    await user.click(screen.getByRole('tab', { name: 'JSON' }))
    const editor = screen.getByRole('textbox', {
      name: 'Request body JSON',
    }) as HTMLTextAreaElement
    const body = JSON.parse(editor.value)
    expect(body.n).toBe(1)
    fireEvent.input(editor, {
      target: { value: JSON.stringify({ ...body, n: 5 }) },
    })
    expect(generate).toBeDisabled()
    expect(send).toHaveBeenCalledTimes(5)
  })

  it('keeps a fixed grid a single request even with prompt separators', async () => {
    const user = await renderImagePlayground('midjourney-v8.2', {
      group: '「生图」特惠',
      supportedEndpointTypes: ['image-generation'],
    })
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'stub' } },
    })
    const send = vi
      .fn()
      .mockImplementation(async () =>
        Response.json({ data: [{ url: 'https://example.test/grid.png' }] })
      )
    vi.stubGlobal('fetch', send)
    const prompt = 'shared\n---\nblue\n---\nred'
    fireEvent.input(screen.getByRole('textbox', { name: /Prompt/ }), {
      target: { value: prompt },
    })
    expect(screen.queryByRole('group', { name: 'Image count' })).toBeNull()
    await user.click(screen.getByRole('button', { name: /^Generate/ }))
    await waitFor(() => expect(send).toHaveBeenCalledOnce())
    expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({
      n: 1,
      prompt,
    })
  })

  it('preserves a locked pixel size by dispatching singles beyond its native batch limit', async () => {
    const user = await renderImagePlayground('locked-edit', {
      pricingOverride: {
        model_contract: editModel({
          max_outputs: 2,
          image_output_limits: { pixels: 1, '1K': 2, '2K': 2 },
        }),
      },
    })
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'stub' } },
    })
    const send = vi
      .fn()
      .mockImplementation(async () =>
        Response.json({ data: [{ url: 'https://example.test/image.png' }] })
      )
    vi.stubGlobal('fetch', send)
    await user.upload(
      screen.getByLabelText('Upload reference image'),
      new File(['A'], 'locked.png', { type: 'image/png' })
    )
    await screen.findByRole('img', { name: 'locked.png' })
    loadReference('locked.png', 1920, 1080)
    await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'Edit')
    await user.click(screen.getByRole('button', { name: '2 image(s)' }))
    await user.click(screen.getByRole('button', { name: /^Generate/ }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    for (const [, init] of send.mock.calls) {
      expect(JSON.parse(init.body)).toMatchObject({
        size: '1920x1080',
        n: 1,
        prompt: 'Edit',
      })
    }
  })

  it('uses the first local v2 edit image for size, quote, JSON and submission', async () => {
    const user = await renderImagePlayground('edit-alias', {
      pricingOverride: {
        model_contract: editModel(),
        quota_type: 0,
        model_price: 0,
        billing_mode: 'tiered_expr',
        billing_expr:
          '(param("size") == "1920x1080" ? tier("source", fixed(0.20)) : tier("other", fixed(0.10))) * image_count',
      },
    })
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'stub' } },
    })
    const send = vi.fn().mockResolvedValue(Response.json({ data: [] }))
    vi.stubGlobal('fetch', send)
    await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'Edit')
    await user.upload(screen.getByLabelText('Upload reference image'), [
      new File(['A'], 'a.png', { type: 'image/png' }),
      new File(['B'], 'b.png', { type: 'image/png' }),
    ])
    await screen.findByRole('img', { name: 'b.png' })
    loadReference('b.png', 1080, 1920)
    expect(screen.getByTestId('pg-resolved-pixel-size')).toHaveTextContent(
      '1024 × 1024 px'
    )
    loadReference('a.png', 1920, 1080)
    const pixels = screen.getByLabelText('Custom pixel size')
    expect(pixels).toHaveValue('1920x1080')
    expect(screen.getByText(/^1920x1080(?: ·|$)/)).toBeVisible()
    const price = screen.getByLabelText('Reference price')
    expect(price).toHaveTextContent(/^[¥￥]1\.4$/)
    fireEvent.keyDown(screen.getAllByTestId('pg-ref-drag-handle')[1], {
      key: 'ArrowUp',
    })
    expect(pixels).toHaveValue('1080x1920')
    expect(price).toHaveTextContent(/^[¥￥]0\.7$/)
    await user.click(
      screen.getAllByRole('button', { name: /Remove reference/ })[0]
    )
    expect(pixels).toHaveValue('1920x1080')
    await user.click(screen.getByRole('tab', { name: 'JSON' }))
    const editor = screen.getByLabelText(
      'Request body JSON'
    ) as HTMLTextAreaElement
    const preview = JSON.parse(editor.value)
    expect(preview).toMatchObject({
      size: '1920x1080',
      images: [{ image_url: 'data:image/png;base64,QQ==' }],
    })
    await user.click(screen.getByRole('tab', { name: 'Form' }))
    await user.click(screen.getByRole('button', { name: /^Generate/ }))
    await waitFor(() => expect(send).toHaveBeenCalledOnce())
    expect(send.mock.calls[0][0]).toBe('/v1/images/edits')
    expect(JSON.parse(send.mock.calls[0][1].body)).toEqual(preview)
  })

  it('aligns automatic edits to the gateway grid before choosing another preset', async () => {
    const user = await renderImagePlayground('edit-alias', {
      pricingOverride: {
        model_contract: editModel({
          pixel_multiple: 16,
          min_pixels: 655360,
          max_pixels: 8294400,
          max_edge: 3840,
          max_aspect_ratio: 3,
          default_resolution: 'auto',
          resolutions: ['auto', '1K', '2K', '4K'],
        }),
      },
    })
    await user.upload(
      screen.getByLabelText('Upload reference image'),
      new File(['A'], 'edit.png', { type: 'image/png' })
    )
    await screen.findByRole('img', { name: 'edit.png' })
    loadReference('edit.png', 1281, 719)
    expect(screen.getByLabelText('Custom pixel size')).toHaveValue('1280x720')
    loadReference('edit.png', 1920, 1080)
    expect(screen.getByLabelText('Custom pixel size')).toHaveValue('1920x1088')
  })

  it('keeps the v2 edit tier when alignment rules require a ratio preset and respects explicit selections', async () => {
    const user = await renderImagePlayground('edit-alias', {
      pricingOverride: { model_contract: editModel() },
    })
    await user.upload(
      screen.getByLabelText('Upload reference image'),
      new File(['A'], 'wide.png', { type: 'image/png' })
    )
    await screen.findByRole('img', { name: 'wide.png' })
    loadReference('wide.png', 1919, 1080)
    const badge = screen.getByTestId('pg-resolved-pixel-size')
    expect(badge).toHaveTextContent('1536 × 864 px')
    expect(screen.getByRole('button', { name: '1K' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    await user.click(screen.getByRole('combobox', { name: 'Aspect ratio' }))
    await user.click(await screen.findByRole('option', { name: '1:1' }))
    loadReference('wide.png', 1920, 1080)
    expect(badge).toHaveTextContent('1024 × 1024 px')
    await user.click(screen.getByRole('button', { name: 'Custom pixels' }))
    const pixels = screen.getByLabelText('Custom pixel size')
    fireEvent.change(pixels, { target: { value: '1792x1024' } })
    loadReference('wide.png', 1080, 1920)
    expect(pixels).toHaveValue('1792x1024')
  })

  it.each([
    {
      protocol: 'openai-images' as const,
      image_profile: 'openai',
      resolutions: ['1K', '2K'],
      aspect_ratios: ['1:1', '3:2'],
      expected: { resolution: '1K', aspect_ratio: '3:2' },
    },
    {
      protocol: 'google-images' as const,
      image_profile: 'nano-banana-3',
      resolutions: ['1K', '2K'],
      aspect_ratios: ['auto', '1:1', '3:2'],
      expected: {
        generationConfig: {
          imageConfig: { imageSize: '1K', aspectRatio: '3:2' },
        },
      },
    },
    {
      protocol: 'openai-images' as const,
      image_profile: 'gpt-image-1.5',
      resolutions: ['1024x1024', '1536x1024'],
      aspect_ratios: undefined,
      expected: { size: '1536x1024' },
    },
  ])(
    'chooses a declared v2 edit ratio without upgrading $image_profile',
    async ({
      protocol,
      image_profile,
      resolutions,
      aspect_ratios,
      expected,
    }) => {
      const user = await renderImagePlayground('edit-alias', {
        pricingOverride: {
          model_contract: editModel(
            {
              image_profile,
              resolutions,
              aspect_ratios,
              default_resolution: resolutions[0],
              reference_route: 'always-generations',
              custom_pixels: false,
            },
            protocol
          ),
        },
      })
      await user.upload(
        screen.getByLabelText('Upload reference image'),
        new File(['A'], 'photo.png', { type: 'image/png' })
      )
      await screen.findByRole('img', { name: 'photo.png' })
      loadReference('photo.png', 3000, 2000)
      await user.click(screen.getByRole('tab', { name: 'JSON' }))
      const editor = screen.getByLabelText(
        'Request body JSON'
      ) as HTMLTextAreaElement
      expect(JSON.parse(editor.value)).toMatchObject(expected)
    }
  )

  it('previews the declared native v2 edit ratio when no local pixel mapping exists', async () => {
    const user = await renderImagePlayground('edit-alias', {
      pricingOverride: {
        model_contract: editModel(
          {
            image_profile: 'nano-banana-3',
            aspect_ratios: ['1:1', '19.5:9'],
            max_aspect_ratio: 3,
            custom_pixels: false,
          },
          'google-images'
        ),
      },
    })
    await user.upload(
      screen.getByLabelText('Upload reference image'),
      new File(['A'], 'photo.png', { type: 'image/png' })
    )
    await screen.findByRole('img', { name: 'photo.png' })
    loadReference('photo.png', 1950, 900)
    expect(screen.getByTestId('pg-resolved-pixel-size')).toHaveTextContent(
      '1K · 19.5:9'
    )
    await user.click(screen.getByRole('tab', { name: 'JSON' }))
    const editor = screen.getByLabelText(
      'Request body JSON'
    ) as HTMLTextAreaElement
    expect(JSON.parse(editor.value).generationConfig.imageConfig).toMatchObject(
      {
        imageSize: '1K',
        aspectRatio: '19.5:9',
      }
    )
  })

  it('rejects an unencodable v2 edit ratio even when validating uploaded reference bytes', async () => {
    const user = await renderImagePlayground('edit-alias', {
      pricingOverride: {
        model_contract: editModel({
          max_reference_bytes: 4096,
          aspect_ratios: ['1:1', '8:1'],
        }),
      },
    })
    await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'Edit')
    await user.click(screen.getByRole('combobox', { name: 'Aspect ratio' }))
    await user.click(await screen.findByRole('option', { name: '8:1' }))
    await user.upload(
      screen.getByLabelText('Upload reference image'),
      new File(['A'], 'photo.png', { type: 'image/png' })
    )
    await screen.findByRole('img', { name: 'photo.png' })
    loadReference('photo.png', 1920, 1080)
    expect(screen.getByRole('button', { name: /^Generate/ })).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent('size')
    await user.click(screen.getByRole('combobox', { name: 'Aspect ratio' }))
    await user.click(await screen.findByRole('option', { name: '1:1' }))
    expect(screen.getByRole('button', { name: /^Generate/ })).toBeEnabled()
  })

  it('uses the lowest available v2 edit tier when auto cannot encode the ratio directly', async () => {
    const user = await renderImagePlayground('edit-alias', {
      pricingOverride: {
        model_contract: editModel({
          default_resolution: 'auto',
          resolutions: ['auto', '1K', '2K'],
          custom_pixels: false,
        }),
      },
    })
    await user.upload(
      screen.getByLabelText('Upload reference image'),
      new File(['A'], 'photo.png', { type: 'image/png' })
    )
    await screen.findByRole('img', { name: 'photo.png' })
    loadReference('photo.png', 1600, 900)
    expect(screen.getByTestId('pg-resolved-pixel-size')).toHaveTextContent(
      '1536 × 864 px'
    )
    await user.click(
      screen.getByRole('button', { name: 'Remove reference image' })
    )
    expect(screen.getByRole('button', { name: 'auto' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
  })

  it('respects an explicitly reselected default v2 edit ratio before the image loads', async () => {
    const user = await renderImagePlayground('edit-alias', {
      pricingOverride: { model_contract: editModel() },
    })
    await user.click(screen.getByRole('combobox', { name: 'Aspect ratio' }))
    await user.click(await screen.findByRole('option', { name: '1:1' }))
    await user.upload(
      screen.getByLabelText('Upload reference image'),
      new File(['A'], 'photo.png', { type: 'image/png' })
    )
    await screen.findByRole('img', { name: 'photo.png' })
    loadReference('photo.png', 1920, 1080)
    expect(screen.getByTestId('pg-resolved-pixel-size')).toHaveTextContent(
      '1024 × 1024 px'
    )
  })

  it('keeps explicit v2 edit size and ratio in JSON if the form would replace them', async () => {
    const user = await renderImagePlayground('edit-alias', {
      pricingOverride: { model_contract: editModel() },
    })
    await user.click(screen.getByRole('tab', { name: 'JSON' }))
    const editor = screen.getByLabelText('Request body JSON')
    const body = {
      model: 'edit-alias',
      prompt: 'Edit',
      images: [{ image_url: 'data:image/png;base64,QQ==' }],
    }
    for (const patch of [{ size: '1921x1080' }, { aspect_ratio: '16:9' }]) {
      const draft = JSON.stringify({ ...body, ...patch })
      fireEvent.input(editor, { target: { value: draft } })
      await user.click(screen.getByRole('tab', { name: 'Form' }))
      expect(screen.getByLabelText('Request body JSON')).toHaveValue(draft)
    }
    fireEvent.input(editor, {
      target: { value: JSON.stringify({ ...body, size: '1792x1024' }) },
    })
    await user.click(screen.getByRole('tab', { name: 'Form' }))
    loadReference('image.png', 1920, 1080)
    expect(screen.getByLabelText('Custom pixel size')).toHaveValue('1792x1024')
  })

  it('does not infer v2 edit dimensions from a remote URL or drop an explicit JSON mask', async () => {
    const user = await renderImagePlayground('edit-alias', {
      pricingOverride: { model_contract: editModel() },
    })
    const send = vi.fn()
    vi.stubGlobal('fetch', send)
    await user.click(screen.getByRole('button', { name: 'Add image URL' }))
    await user.type(
      screen.getByPlaceholderText('Paste image URL and press Enter'),
      'https://example.test/remote.png{Enter}'
    )
    loadReference('remote.png', 1920, 1080)
    expect(screen.getByTestId('pg-resolved-pixel-size')).toHaveTextContent(
      '1024 × 1024 px'
    )
    expect(send).not.toHaveBeenCalled()
    await user.click(screen.getByRole('tab', { name: 'JSON' }))
    const editor = screen.getByLabelText(
      'Request body JSON'
    ) as HTMLTextAreaElement
    const masked = JSON.stringify({
      ...JSON.parse(editor.value),
      prompt: 'Edit',
      size: '1792x1024',
      mask: 'data:image/png;base64,QQ==',
    })
    fireEvent.input(editor, { target: { value: masked } })
    await user.click(screen.getByRole('tab', { name: 'Form' }))
    expect(screen.getByLabelText('Request body JSON')).toHaveValue(masked)
    expect(screen.getByRole('button', { name: /^Generate/ })).toBeEnabled()
  })

  it.each(['catalog-photo', 'midjourney-v8.2'])(
    'submits only declared v2 image fields for %s without a named encoder',
    async (name) => {
      const group = '「生图」特惠'
      const user = await renderImagePlayground(name, {
        group,
        pricingOverride: {
          model_contract: {
            version: 'image-defaults',
            spec_version: 2,
            variants: [
              {
                variant_id: 'photo',
                group,
                category: 'image',
                protocol: 'openai-images',
                endpoints: ['image-generation'],
                capabilities: {
                  modes: ['text'],
                  max_images: 0,
                  max_outputs: 3,
                  resolutions: ['1K', '2K'],
                  default_resolution: '2K',
                  aspect_ratios: ['1:1', '4:3'],
                  default_aspect_ratio: '4:3',
                  qualities: ['low', 'medium'],
                  default_quality: 'medium',
                  output_formats: ['jpeg', 'webp'],
                  default_output_format: 'webp',
                  backgrounds: ['auto', 'opaque'],
                  default_background: 'opaque',
                  complexities: ['high', 'low'],
                  default_complexity: 'low',
                  efforts: ['minimal', 'high'],
                  default_effort: 'high',
                },
              },
            ],
          },
        },
      })
      vi.spyOn(api, 'post').mockResolvedValue({
        data: { success: true, data: { key: 'stub' } },
      })
      const send = vi.fn().mockResolvedValue(Response.json({ data: [] }))
      vi.stubGlobal('fetch', send)
      await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'Lamp')
      const counts = within(screen.getByRole('group', { name: 'Image count' }))
      await user.click(counts.getByRole('button', { name: /^3 / }))
      const generate = screen.getByRole('button', { name: /^Generate/ })
      await user.click(generate)
      await waitFor(() => expect(send).toHaveBeenCalledOnce())
      const [path, request] = send.mock.calls[0]
      expect(path).toBe('/v1/images/generations')
      expect(request.headers['X-Magi-Contract-Variant']).toBe('photo')
      const body = JSON.parse(request.body)
      expect(body).toEqual({
        model: name,
        prompt: 'Lamp',
        n: 3,
        resolution: '2K',
        aspect_ratio: '4:3',
        quality: 'medium',
        output_format: 'webp',
        background: 'opaque',
        complexity: 'low',
        thinking_level: 'high',
      })
      await user.click(screen.getByRole('tab', { name: 'JSON' }))
      const editor = screen.getByRole('textbox', { name: 'Request body JSON' })
      for (const invalid of [
        { n: 4 },
        { quality: 'high' },
        { output_format: 'png' },
      ]) {
        fireEvent.input(editor, {
          target: { value: JSON.stringify({ ...body, ...invalid }) },
        })
        expect(generate).toBeDisabled()
      }
      fireEvent.input(editor, { target: { value: JSON.stringify(body) } })
      expect(generate).toBeEnabled()
    }
  )

  it.each([
    { name: 'gpt-image-2.6-flare', capabilities: { modes: ['text'] } },
    {
      name: 'moss-image-sft-1.0',
      capabilities: {
        image_profile: 'moss-image-sft-1.0',
        max_prompt_length: 4000,
        max_outputs: 1,
        max_images: 0,
        watermark: false,
        custom_pixels: false,
        reference_route: 'always-generations' as const,
      },
    },
  ])(
    'submits $name without adding hidden v2 size or format defaults',
    async ({ name, capabilities }) => {
      const user = await renderImagePlayground(name, {
        pricingOverride: {
          model_contract: {
            version: 'image-sparse',
            spec_version: 2,
            variants: [
              {
                group: 'default',
                category: 'image',
                protocol: 'openai-images',
                endpoints: ['image-generation'],
                capabilities,
              },
            ],
          },
        },
      })
      vi.spyOn(api, 'post').mockResolvedValue({
        data: { success: true, data: { key: 'stub' } },
      })
      const send = vi.fn().mockResolvedValue(Response.json({ data: [] }))
      vi.stubGlobal('fetch', send)
      await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'Lamp')
      const generate = screen.getByRole('button', { name: /^Generate/ })
      expect(generate).toBeEnabled()
      await user.click(generate)
      await waitFor(() => expect(send).toHaveBeenCalledOnce())
      const request = JSON.parse(send.mock.calls[0][1].body)
      expect(request).toMatchObject({ model: name, prompt: 'Lamp', n: 1 })
      for (const key of [
        'size',
        'aspect_ratio',
        'quality',
        'output_format',
        'complexity',
        'background',
      ]) {
        expect(request).not.toHaveProperty(key)
      }
    }
  )

  it.each(['jpeg', 'svg'])(
    'uses an allowed WEBP instead of inventing PNG when %s becomes incompatible',
    async (format) => {
      const name = 'catalog-photo'
      const user = await renderImagePlayground(name, {
        pricingOverride: {
          model_contract: {
            version: 'image-format',
            spec_version: 2,
            variants: [
              {
                group: 'default',
                category: 'image',
                protocol: 'openai-images',
                endpoints: ['image-generation', 'image-edits'],
                capabilities: {
                  image_profile: 'gpt-image-2.6',
                  modes: ['text', 'image'],
                  max_images: 1,
                  output_formats: [format, 'webp'],
                  default_output_format: format,
                  backgrounds: ['auto', 'transparent'],
                  default_background: 'auto',
                },
              },
            ],
          },
        },
      })
      vi.spyOn(api, 'post').mockResolvedValue({
        data: { success: true, data: { key: 'stub' } },
      })
      const send = vi.fn().mockResolvedValue(Response.json({ data: [] }))
      vi.stubGlobal('fetch', send)
      await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'Lamp')
      if (format === 'svg') {
        await user.click(screen.getByRole('button', { name: 'Add image URL' }))
        await user.type(
          screen.getByPlaceholderText('Paste image URL and press Enter'),
          'https://example.test/lamp.png{Enter}'
        )
      } else {
        await user.click(
          screen.getByRole('button', { name: 'Transparent (RGBA)' })
        )
      }
      const generate = screen.getByRole('button', { name: /^Generate/ })
      expect(generate).toBeEnabled()
      await user.click(generate)
      await waitFor(() => expect(send).toHaveBeenCalledOnce())
      expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({
        output_format: 'webp',
        background: format === 'svg' ? 'auto' : 'transparent',
      })
    }
  )

  it.each([true, false])(
    'uses only published backgrounds for JPEG with transparent output available: %s',
    async (supportsAlpha) => {
      const user = await renderImagePlayground('catalog-photo', {
        pricingOverride: {
          model_contract: {
            version: 'image-alpha',
            spec_version: 2,
            variants: [
              {
                group: 'default',
                category: 'image',
                protocol: 'openai-images',
                endpoints: ['image-generation'],
                capabilities: {
                  image_profile: 'gpt-image-2.6',
                  modes: ['text'],
                  output_formats: supportsAlpha ? ['webp', 'jpeg'] : ['jpeg'],
                  default_output_format: supportsAlpha ? 'webp' : 'jpeg',
                  backgrounds: ['auto', 'transparent'],
                  default_background: supportsAlpha ? 'transparent' : 'auto',
                },
              },
            ],
          },
        },
      })
      if (!supportsAlpha) {
        expect(
          screen.getByRole('button', { name: 'Transparent (RGBA)' })
        ).toBeDisabled()
      }
      await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'Lamp')
      await user.click(screen.getByRole('button', { name: 'JPEG' }))
      expect(screen.getByRole('button', { name: /^Generate/ })).toBeEnabled()
      await user.click(screen.getByRole('tab', { name: 'JSON' }))
      const editor = screen.getByRole('textbox', {
        name: 'Request body JSON',
      }) as HTMLTextAreaElement
      expect(JSON.parse(editor.value)).toMatchObject({
        output_format: 'jpeg',
        background: 'auto',
      })
    }
  )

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

  it.each(['auto', 'cheap'])(
    'uses the key-scoped batch policy, not the public offer for another group (%s)',
    async (group) => {
      const base = editModel({ max_outputs: 4 })?.variants[0]
      assert.isDefined(base)
      const offer = (group: string, separate: boolean) => ({
        ...base,
        group,
        variant_id: `key-${group}`,
        capabilities: {
          ...base.capabilities,
          independent_image_requests: separate,
        },
      })
      const first = offer('first', true)
      const cheap = offer('cheap', false)
      const user = await renderImagePlayground('opaque-image', {
        group,
        tokenAutoGroups: ['first', 'cheap'],
        keyContract: {
          version: 'authorized',
          spec_version: 2,
          variants: [group === 'auto' ? first : cheap],
        },
        pricingOverride: {
          enable_groups: ['cheap', 'first'],
          model_contract: {
            version: 'listing',
            spec_version: 2,
            group_scoped: true,
            variants: [cheap, first],
          },
        },
      })
      vi.spyOn(api, 'post').mockResolvedValue({
        data: { success: true, data: { key: 'stub' } },
      })
      const send = vi.fn().mockImplementation(async () =>
        Response.json({
          data: [{ url: 'https://example.test/one.png' }],
        })
      )
      vi.stubGlobal('fetch', send)
      await user.click(screen.getByRole('button', { name: '2 image(s)' }))
      await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'lamp')
      await user.click(screen.getByRole('button', { name: /^Generate/ }))
      await screen.findByTestId('pg-session-run-item')
      const expected = group === 'auto' ? [1, 1] : [2]
      if (group === 'auto') {
        expect(screen.queryByRole('status', { name: 'Image count' })).toBeNull()
      }
      expect(
        send.mock.calls.map(([, init]) => JSON.parse(init.body).n)
      ).toEqual(expected)
      for (const [, init] of send.mock.calls) {
        expect(init.headers['X-Magi-Contract-Version']).toBe('authorized')
        expect(init.headers['X-Magi-Contract-Variant']).toBe(
          group === 'auto' ? 'key-first' : 'key-cheap'
        )
      }
    }
  )

  it('collapses identical image offers and uses the key’s Auto priority rather than the cheapest price', async () => {
    const name = 'gpt-image-2.6-flare'
    const user = await renderImagePlayground(name, {
      group: 'auto',
      tokenAutoGroups: ['first', 'cheap'],
      pricingOverride: {
        enable_groups: ['cheap', 'first'],
        model_contract: {
          version: 'shared',
          variants: ['cheap', 'first'].map((group) => ({
            group,
            variant_id: `pick-${group}`,
            category: 'image',
            protocol: 'openai-images',
            endpoints: ['image-generation'],
            capabilities: { modes: ['text'], max_images: 0 },
          })),
        },
      },
    })
    expect(screen.queryByRole('combobox', { name: 'Capabilities' })).toBeNull()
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
    expect(send.mock.calls[0][1].headers['X-Magi-Contract-Variant']).toBe(
      'pick-first'
    )
  })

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

  it('submits local inline references without uploading and rejects invalid JSON references', async () => {
    const name = 'custom-image'
    const capabilities = {
      image_profile: 'midjourney-v8.2',
      max_images: 4,
      max_outputs: 1,
      reference_input: 'inline-image' as const,
      max_reference_bytes: 52,
      reference_route: 'always-generations' as const,
    }
    const user = await renderImagePlayground(name, {
      pricingOverride: {
        model_contract: {
          version: 'inline',
          spec_version: 2,
          variants: [
            {
              group: 'default',
              category: 'image',
              protocol: 'openai-images',
              endpoints: ['image-generation'],
              capabilities,
            },
          ],
        },
      },
    })
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'stub' } },
    })
    const send = vi.fn().mockResolvedValue(Response.json({ data: [] }))
    vi.stubGlobal('fetch', send)
    expect(screen.queryByRole('button', { name: 'Add image URL' })).toBeNull()
    const input = screen.getByLabelText('Upload reference image')
    expect(input).toHaveAttribute('accept', 'image/png,image/jpeg,image/webp')
    const png = new File(['abc'], 'one.png', { type: 'image/png' })
    const gif = new File(['gif'], 'invalid.gif', { type: 'image/gif' })
    fireEvent.drop(screen.getByTestId('pg-ref-slot-empty'), {
      dataTransfer: { files: [gif] },
    })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'reference_input'
    )
    expect(screen.queryByTestId('pg-ref-slot-filled')).toBeNull()
    await user.upload(input, [png, png])
    await waitFor(() =>
      expect(screen.getAllByTestId('pg-ref-slot-filled')).toHaveLength(2)
    )
    await user.upload(input, png)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'max_reference_bytes'
    )
    expect(screen.getAllByTestId('pg-ref-slot-filled')).toHaveLength(2)
    expect(post).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
    await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'Lamp')
    await user.click(screen.getByRole('button', { name: /^Generate/ }))
    await waitFor(() => expect(send).toHaveBeenCalledOnce())
    const [path, request] = send.mock.calls[0]
    const body = JSON.parse(request.body)
    const inline = 'data:image/png;base64,YWJj'
    expect(path).toBe('/v1/images/generations')
    expect(body.images).toEqual([inline, inline])
    await user.click(screen.getByRole('tab', { name: 'JSON' }))
    const editor = screen.getByRole('textbox', { name: 'Request body JSON' })
    for (const images of [
      [inline, inline, inline],
      ['https://example.test/one.png'],
    ]) {
      fireEvent.input(editor, {
        target: { value: JSON.stringify({ ...body, images }) },
      })
      expect(screen.getByRole('button', { name: /^Generate/ })).toBeDisabled()
    }
    await user.click(screen.getByRole('tab', { name: 'Form' }))
    expect(editor).toHaveValue(
      JSON.stringify({ ...body, images: ['https://example.test/one.png'] })
    )
    fireEvent.input(editor, { target: { value: JSON.stringify(body) } })
    expect(screen.getByRole('button', { name: /^Generate/ })).toBeEnabled()
    expect(send).toHaveBeenCalledOnce()
  })

  it('does not expose layers or automatic sequences on a single text-only product', async () => {
    const user = await renderImagePlayground('alias', {
      pricingOverride: {
        model_contract: {
          version: 'single',
          spec_version: 2,
          variants: [
            {
              group: 'default',
              category: 'image',
              protocol: 'openai-images',
              endpoints: ['image-generation'],
              capabilities: {
                image_profile: 'seedream-4',
                max_images: 0,
                max_outputs: 1,
                resolutions: ['2K'],
                aspect_ratios: ['1:1'],
              },
            },
          ],
        },
      },
    })
    expect(screen.queryByRole('button', { name: 'Auto group' })).toBeNull()
    expect(
      screen.queryByRole('switch', { name: 'Layer decomposition' })
    ).toBeNull()
    await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'Lamp')
    await user.click(screen.getByRole('tab', { name: 'JSON' }))
    const editor = screen.getByRole('textbox', {
      name: 'Request body JSON',
    }) as HTMLTextAreaElement
    const body = JSON.parse(editor.value)
    const generate = screen.getByRole('button', { name: /^Generate/ })
    expect(generate).toBeEnabled()
    for (const patch of [
      { sequential_image_generation: 'auto' },
      { layer_decomposition: true },
    ]) {
      fireEvent.input(editor, {
        target: { value: JSON.stringify({ ...body, ...patch }) },
      })
      expect(generate).toBeDisabled()
    }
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

  it.each([
    ['midjourney-v8.2-特惠', '「生图」专线', 1024, 1, ['1:1', '16:9', '9:16']],
    [
      'midjourney-v8.2',
      '「生图」特惠',
      4000,
      5,
      [
        'auto',
        '1:1',
        '3:2',
        '2:3',
        '4:3',
        '3:4',
        '5:4',
        '4:5',
        '16:9',
        '9:16',
        '21:9',
      ],
    ],
  ] as const)(
    'uses the %s specification for prompt length, choices and JSON, not the group',
    async (name, group, max, images, ratios) => {
      const user = await renderImagePlayground(name, {
        group,
        pricingOverride: {
          model_contract: {
            version: 'v2',
            spec_version: 2,
            variants: [
              {
                protocol: 'openai-images',
                group,
                category: 'image',
                endpoints: ['image-generation'],
                capabilities: {
                  image_profile: name,
                  max_prompt_length: max,
                  max_images: images,
                  max_outputs: 1,
                  aspect_ratios: [...ratios],
                  default_aspect_ratio: '1:1',
                  modes: ['text', 'image'],
                },
              },
            ],
          },
        },
      })
      const prompt = screen.getByRole('textbox', { name: /Prompt/ })
      const generate = screen.getByRole('button', { name: /^Generate/ })
      fireEvent.input(prompt, { target: { value: '🌅'.repeat(max + 1) } })
      expect(generate).toBeDisabled()
      expect(screen.getByRole('status')).toHaveTextContent(String(max))
      fireEvent.input(prompt, { target: { value: '🌅'.repeat(max) } })
      expect(generate).toBeEnabled()
      await user.click(screen.getByRole('combobox', { name: 'Aspect ratio' }))
      expect(await screen.findAllByRole('option')).toHaveLength(ratios.length)
      await user.keyboard('{Escape}')
      await user.click(screen.getByRole('tab', { name: 'JSON' }))
      const editor = screen.getByRole('textbox', {
        name: 'Request body JSON',
      }) as HTMLTextAreaElement
      const payload = JSON.parse(editor.value)
      expect(payload).toMatchObject({
        model: name,
        n: 1,
        [images === 1 ? 'size' : 'aspect_ratio']: '1:1',
      })
      fireEvent.input(editor, {
        target: {
          value: JSON.stringify({ ...payload, prompt: '🌅'.repeat(max + 1) }),
        },
      })
      expect(generate).toBeDisabled()
    }
  )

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

  it.each([
    {
      name: 'seedream-5-5-官转',
      image_profile: 'seedream-5.5',
      low: 0.095,
      high: 0.165,
      reference_image_price: 0.04,
      free_reference_images: 0,
      batch: '¥1.2775',
      layers: '¥1.295',
    },
    {
      name: 'seedream-5.0-pro-官转',
      image_profile: 'seedream-5.0-pro',
      low: 0.22,
      high: 0.43,
      reference_image_price: 0.015,
      free_reference_images: 1,
      batch: '¥2.3625',
      layers: '¥3.01',
    },
  ])(
    'quotes and posts a v2 Seedream batch and promptless layers on $name',
    async ({
      name,
      image_profile,
      low,
      high,
      reference_image_price,
      free_reference_images,
      batch,
      layers,
    }) => {
      const user = await renderImagePlayground(name, {
        group: 'cheap',
        pricingOverride: {
          quota_type: 0,
          model_price: 0,
          billing_mode: 'tiered_expr',
          billing_expr: `(param("size") in ["1K","1k","1024x1024","1424x800"] ? tier("1k", fixed(${low})) : tier("2k", fixed(${high}))) * image_count`,
          model_contract: {
            version: 'image-v2',
            spec_version: 2,
            variants: [
              {
                group: 'cheap',
                variant_id: 'seedream',
                category: 'image',
                protocol: 'openai-images',
                endpoints: ['image-generation'],
                capabilities: {
                  image_profile,
                  max_images: 14,
                  max_outputs: 16,
                  max_layers: 30,
                  mask: false,
                  sequential_generation: false,
                  output_formats: ['png'],
                  watermark: false,
                  reference_route: 'always-generations',
                  resolutions: ['1K', '1.5K', '2K'],
                  default_resolution: '2K',
                  aspect_ratios: ['1:1', '16:9'],
                  reference_image_price,
                  free_reference_images,
                },
              },
            ],
          },
        },
      })
      vi.spyOn(api, 'post').mockResolvedValue({
        data: { success: true, data: { key: 'stub' } },
      })
      const send = vi
        .fn()
        .mockImplementation(async () =>
          Response.json({ data: [{ url: 'https://example.test/output.png' }] })
        )
      vi.stubGlobal('fetch', send)
      const refs = ['https://example.test/a.png', 'https://example.test/b.png']
      expect(screen.getByText('0 / 14')).toBeVisible()
      const input = screen.getByLabelText('Upload reference image')
      await user.upload(
        input,
        Array.from(
          { length: 15 },
          (_, i) => new File(['x'], `${i}.png`, { type: 'image/png' })
        )
      )
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'max_images: 14'
      )
      expect(screen.queryAllByTestId('pg-ref-slot-filled')).toHaveLength(0)
      expect(screen.queryByRole('button', { name: 'Auto group' })).toBeNull()
      expect(
        screen.queryByRole('button', { name: 'Stream keepalive' })
      ).toBeNull()
      const counts = within(screen.getByRole('group', { name: 'Image count' }))
      expect(counts.getAllByRole('button')).toHaveLength(16)
      await user.click(counts.getByRole('button', { name: /^3 / }))
      await user.click(screen.getByRole('button', { name: '1K' }))
      for (const ref of refs) {
        await user.click(screen.getByRole('button', { name: 'Add image URL' }))
        await user.type(
          screen.getByPlaceholderText('Paste image URL and press Enter'),
          `${ref}{Enter}`
        )
      }
      const prompt = screen.getByRole('textbox', { name: /Prompt/ })
      await user.type(prompt, 'Edit')
      expect(screen.getByLabelText('Reference price')).toHaveTextContent(batch)
      await user.click(screen.getByRole('button', { name: /^Generate/ }))
      await waitFor(() => expect(send).toHaveBeenCalledOnce())
      const [path, request] = send.mock.calls[0]
      expect(path).toBe('/v1/images/generations')
      expect(JSON.parse(request.body)).toEqual({
        model: name,
        prompt: 'Edit',
        images: refs,
        n: 3,
        size: '1024x1024',
        output_format: 'png',
        response_format: 'url',
      })
      await user.clear(prompt)
      await user.click(
        screen.getByRole('switch', { name: 'Layer decomposition' })
      )
      expect(screen.queryByRole('group', { name: 'Image count' })).toBeNull()
      expect(screen.queryByRole('switch', { name: 'Rich text OCR' })).toBeNull()
      expect(screen.getByRole('button', { name: /^Generate/ })).toBeDisabled()
      await user.click(
        within(screen.getAllByTestId('pg-ref-slot-filled')[1]).getByRole(
          'button',
          { name: /Remove/ }
        )
      )
      const slider = screen.getByRole('slider', { name: 'Max output images' })
      expect(slider).toHaveAttribute('max', '30')
      fireEvent.change(slider, { target: { value: '2' } })
      expect(screen.getByLabelText('Reference price')).toHaveTextContent(layers)
      await user.click(screen.getByRole('button', { name: /^Generate/ }))
      await waitFor(() => expect(send).toHaveBeenCalledTimes(2))
      const submitted = JSON.parse(send.mock.calls[1][1].body)
      expect(submitted).toEqual({
        model: name,
        image: refs[0],
        n: 1,
        size: '2K',
        layer_decomposition: true,
        layer_decomposition_options: { max_images: 2 },
        output_format: 'png',
        response_format: 'url',
      })
      await user.click(screen.getByRole('tab', { name: 'JSON' }))
      const editor = screen.getByRole('textbox', { name: 'Request body JSON' })
      const invalid = JSON.stringify({ ...submitted, mask: refs[0] })
      fireEvent.input(editor, { target: { value: invalid } })
      expect(screen.getByRole('button', { name: /^Generate/ })).toBeDisabled()
      await user.click(screen.getByRole('tab', { name: 'Form' }))
      expect(editor).toHaveValue(invalid)
      expect(send).toHaveBeenCalledTimes(2)
    }
  )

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
