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

async function renderVideoPlayground(
  modelName: string,
  modelOverrides?: Partial<PricingModel>
) {
  useAuthStore.getState().auth.setUser({
    id: 37,
    username: 'video-user',
    role: 1,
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
          group: 'default',
          billing_key_id: 42,
          model_contracts: modelOverrides?.model_contract
            ? { [modelName]: modelOverrides.model_contract }
            : undefined,
          data: [modelName],
        },
      }
    }
    if (url === '/api/user/self/groups') {
      return {
        data: {
          success: true,
          data: { default: { desc: 'Default', ratio: 1 } },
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
          data: [
            {
              id: 101,
              model_name: modelName,
              quota_type: 1,
              model_ratio: 1,
              completion_ratio: 1,
              model_price: 0.0325,
              output_modalities: ['video'],
              supported_endpoint_types: ['openai-video'],
              enable_groups: ['default'],
              ...modelOverrides,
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
                group: 'default',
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
        <Playground initialMode='video' initialModel={modelName} />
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
  await user.click(keyPicker)
  await user.click(await screen.findByRole('option', { name: 'Studio key' }))
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: 'Select model' })).toHaveValue(
      modelName
    )
  )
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

describe('Video studio parameter panel, constraints, and async polling', () => {
  it('keeps both driving inputs across form and JSON switches and rejects an incomplete pair', async () => {
    const user = await renderVideoPlayground('wan2.2-s2v', {
      model_contract: {
        version: 'v1',
        variants: [
          {
            group: 'default',
            category: 'video',
            protocol: 'video-api',
            video_profile: 'multishot',
            endpoints: ['openai-video'],
            capabilities: {
              modes: ['reference'],
              min_images: 1,
              max_images: 1,
              min_audios: 1,
              max_audios: 1,
              max_videos: 0,
              native_audio: false,
            },
          },
        ],
      },
    })
    const generate = screen.getByRole('button', { name: /^Generate/ })
    await user.click(screen.getByRole('tab', { name: 'JSON' }))
    const editor = screen.getByRole('textbox', { name: 'Request body JSON' })
    const request = {
      model: 'wan2.2-s2v',
      prompt: 'Pan',
      image_url: 'https://example.test/face.jpg',
    }
    fireEvent.input(editor, { target: { value: JSON.stringify(request) } })
    expect(generate).toBeDisabled()
    const complete = { ...request, audio_url: 'https://example.test/voice.mp3' }
    fireEvent.input(editor, { target: { value: JSON.stringify(complete) } })
    expect(generate).toBeEnabled()
    await user.click(screen.getByRole('tab', { name: 'Form' }))
    expect(screen.getByText('参考图 1/1')).toBeVisible()
    expect(screen.getByText('参考音频 1/1')).toBeVisible()
    await user.click(screen.getByRole('tab', { name: 'JSON' }))
    const roundtrip = screen.getByRole('textbox', {
      name: 'Request body JSON',
    }) as HTMLTextAreaElement
    expect(JSON.parse(roundtrip.value)).toMatchObject(complete)
  })

  it.each(['wan2.2-s2v', 'gemini-omni-1.2-edit'])(
    'does not record the duration placeholder for %s',
    async (model) => {
      const user = await renderVideoPlayground(model)
      vi.spyOn(api, 'post').mockResolvedValue({
        data: { success: true, data: { key: 'test-only' } },
      })
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          Response.json({
            status: 'completed',
            seconds: 12,
            result_url: 'https://cdn.example.test/result.mp4',
          })
        )
      )
      await user.click(screen.getByRole('tab', { name: 'JSON' }))
      const body = {
        model,
        prompt: 'Pan',
        ...(model === 'wan2.2-s2v'
          ? {
              image_url: 'https://cdn.example.test/face.jpg',
              audio_url: 'https://cdn.example.test/voice.mp3',
            }
          : { input_video: 'https://cdn.example.test/source.mp4' }),
      }
      fireEvent.input(
        screen.getByRole('textbox', { name: 'Request body JSON' }),
        {
          target: { value: JSON.stringify(body) },
        }
      )
      const submit = screen.getByRole('button', { name: /^Generate/ })
      expect(submit).toBeEnabled()
      await user.click(submit)
      const log = await screen.findByTestId('pg-session-runs')
      expect(log).toHaveTextContent('视频生成完成')
      expect(log).not.toHaveTextContent('· 5s ·')
    }
  )

  it('blocks an explicit audio switch on a silent v2 route without treating omission as false', async () => {
    const name = 'wan-3.0'
    const user = await renderVideoPlayground(name, {
      model_contract: {
        version: 'no-audio-switch',
        spec_version: 2,
        variants: [
          {
            group: 'default',
            protocol: 'video-api',
            category: 'video',
            endpoints: ['openai-video'],
            capabilities: {
              modes: ['text'],
              native_audio: false,
              resolutions: ['720p'],
              durations: [4],
              aspect_ratios: ['16:9'],
            },
          },
        ],
      },
    })
    await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'lake')
    await user.click(screen.getByRole('tab', { name: 'JSON' }))
    const editor = screen.getByRole('textbox', {
      name: 'Request body JSON',
    }) as HTMLTextAreaElement
    const send = screen.getByRole('button', { name: /^Generate/ })
    const request = JSON.parse(editor.value)
    expect(request).not.toHaveProperty('generate_audio')
    expect(send).toBeEnabled()
    for (const generate_audio of [false, true]) {
      fireEvent.input(editor, {
        target: { value: JSON.stringify({ ...request, generate_audio }) },
      })
      expect(send).toBeDisabled()
    }
  })

  it('locks HappyWan discount audio on and blocks invalid JSON even after switching modes', async () => {
    const user = await renderVideoPlayground('happywan-特惠')
    const audio = screen.getByRole('checkbox', { name: '生成原生音频' })
    expect(audio).toBeChecked()
    expect(audio).toBeDisabled()
    expect(screen.getByRole('slider', { name: '视频时长' })).toHaveAttribute(
      'min',
      '10'
    )
    await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'lake')
    await user.click(screen.getByRole('tab', { name: 'JSON' }))
    const editor = screen.getByRole('textbox', {
      name: 'Request body JSON',
    }) as HTMLTextAreaElement
    const request = JSON.parse(editor.value)
    expect(request).toMatchObject({ duration: 10, generate_audio: true })
    for (const field of [
      { duration: 10.5 },
      { generate_audio: false },
      { last_frame_url: 'https://example.com/end.jpg' },
    ]) {
      fireEvent.input(editor, {
        target: { value: JSON.stringify({ ...request, ...field }) },
      })
      expect(screen.getByRole('alert')).toHaveTextContent(Object.keys(field)[0])
    }
  })

  it('renders Muse controls with fixed 720p, 1-60s duration, and submits /v1/videos with auto polling and authenticated content download', async () => {
    const user = await renderVideoPlayground('muse')
    expect(screen.getByText('720p（固定输出）')).toBeVisible()
    expect(screen.queryByText('生成原生音频')).toBeNull()
    expect(screen.getByText('POST /v1/videos')).toBeVisible()
    await user.click(screen.getByRole('button', { name: '文生视频' }))

    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'muse-live' } },
    })
    const createObjectUrl = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:muse-finished-video')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    const calls: Array<{ url: string; method?: string; auth?: string }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const headers = (init?.headers ?? {}) as Record<string, string>
        calls.push({ url, method: init?.method, auth: headers.Authorization })

        if (url === '/v1/videos' && init?.method === 'POST') {
          return new Response(
            JSON.stringify({
              id: 'task_muse_001',
              task_id: 'task_muse_001',
              object: 'video',
              model: 'muse',
              status: 'completed',
              progress: 100,
              result_url:
                'https://api-new.ip233.com/v1/videos/task_muse_001/content',
            }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }
          )
        }
        if (url === '/v1/videos/task_muse_001/content') {
          return new Response(new Blob(['mp4-bytes'], { type: 'video/mp4' }), {
            status: 200,
            headers: { 'Content-Type': 'video/mp4' },
          })
        }
        return new Response('{}', { status: 404 })
      })
    )

    await user.type(
      screen.getByRole('textbox', { name: /Prompt/ }),
      'A cinematic product reveal with slow push-in'
    )
    await user.click(screen.getByRole('button', { name: /^Generate/ }))

    await waitFor(() => {
      expect(createObjectUrl).toHaveBeenCalledTimes(1)
    })
    expect(calls).toEqual([
      { url: '/v1/videos', method: 'POST', auth: 'Bearer sk-muse-live' },
      {
        url: '/v1/videos/task_muse_001/content',
        method: 'GET',
        auth: 'Bearer sk-muse-live',
      },
    ])
    const videoEl = document.querySelector('video')
    expect(videoEl).not.toBeNull()
    expect(videoEl).toHaveAttribute('src', 'blob:muse-finished-video')
  })

  it('silently hides disallowed controls without a warning banner and omits disabled fields from the request body', async () => {
    const user = await renderVideoPlayground('Seedance 2.0', {
      tags: '@mr:vcap:v1=m:t2v;r:720p;d:5;au:0;cf:0;rv:0;sd:0',
    })

    expect(screen.queryByTestId('pg-video-restriction-banner')).toBeNull()
    expect(screen.getByText('文生视频（固定）')).toBeVisible()
    expect(screen.getByText('720p（固定输出）')).toBeVisible()
    expect(screen.getByText('固定 5 秒')).toBeVisible()
    expect(screen.queryByRole('button', { name: '1080p' })).toBeNull()
    expect(screen.queryByRole('button', { name: '4k' })).toBeNull()
    expect(screen.queryByText('生成原生音频')).toBeNull()
    expect(screen.queryByText('固定镜头')).toBeNull()

    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'restricted-key' } },
    })
    const capturedBodies: Array<Record<string, unknown>> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (typeof init?.body === 'string') {
          capturedBodies.push(JSON.parse(init.body) as Record<string, unknown>)
        }
        return new Response(
          JSON.stringify({
            id: 'task_restricted',
            status: 'completed',
            result_url: 'https://cdn.example.test/video.mp4',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      })
    )

    await user.type(
      screen.getByRole('textbox', { name: /Prompt/ }),
      'Sunset over mountains'
    )
    await user.click(screen.getByRole('button', { name: /^Generate/ }))

    await waitFor(() => expect(capturedBodies.length).toBeGreaterThan(0))
    const metadata = (capturedBodies.at(-1)?.metadata ?? {}) as Record<
      string,
      unknown
    >
    expect('generate_audio' in metadata).toBe(false)
    expect('camera_fixed' in metadata).toBe(false)
    expect(metadata.resolution).toBe('720p')
  })

  it('recovers an existing async task by task_id without recreating a new task', async () => {
    const user = await renderVideoPlayground('wan-3.0-prime')
    expect(screen.getByRole('button', { name: '1080P' })).toBeVisible()
    expect(screen.getByRole('button', { name: '多镜头' })).toBeVisible()

    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'sk-wan-recover' } },
    })
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:wan-recovered-video')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    const requestedUrls: Array<{ url: string; method?: string }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        requestedUrls.push({ url, method: init?.method })
        if (url === '/v1/videos/task_existing_99') {
          return new Response(
            JSON.stringify({
              id: 'task_existing_99',
              status: 'completed',
              progress: 100,
              result_url: '/v1/videos/task_existing_99/content',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }
        if (url === '/v1/videos/task_existing_99/content') {
          return new Response(new Blob(['video-data'], { type: 'video/mp4' }), {
            status: 200,
            headers: { 'Content-Type': 'video/mp4' },
          })
        }
        return new Response('{}', { status: 404 })
      })
    )

    const guide = screen.getByTestId('pg-video-polling-guide')
    await user.click(
      within(guide).getByRole('button', {
        name: /已有任务？按任务 ID 恢复查询/,
      })
    )
    await user.type(
      within(guide).getByPlaceholderText(
        '输入已有 task_id 恢复查询与下载（无需重新生成）'
      ),
      'task_existing_99'
    )
    await user.click(
      within(guide).getByRole('button', { name: '按任务 ID 恢复查询' })
    )

    await waitFor(() => {
      const videoEl = document.querySelector('video')
      expect(videoEl).not.toBeNull()
      expect(videoEl).toHaveAttribute('src', 'blob:wan-recovered-video')
    })
    expect(requestedUrls).toEqual([
      { url: '/v1/videos/task_existing_99', method: 'GET' },
      { url: '/v1/videos/task_existing_99/content', method: 'GET' },
    ])
  })

  it('automatically polls a queued task until completion and downloads /content with auth', async () => {
    const user = await renderVideoPlayground('muse')
    await user.click(screen.getByRole('button', { name: '文生视频' }))
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'muse-poll' } },
    })
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:muse-polled-video')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    const originalSetTimeout = window.setTimeout.bind(window)
    vi.spyOn(window, 'setTimeout').mockImplementation(((
      handler: TimerHandler,
      timeout?: number,
      ...args: unknown[]
    ) =>
      originalSetTimeout(
        handler,
        timeout === 3000 ? 10 : timeout,
        ...args
      )) as typeof window.setTimeout)

    let pollAttempts = 0
    const calls: Array<{ url: string; method?: string }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        calls.push({ url, method: init?.method })
        if (url === '/v1/videos' && init?.method === 'POST') {
          return new Response(
            JSON.stringify({
              id: 'task_poll_42',
              task_id: 'task_poll_42',
              status: 'queued',
              progress: 0,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }
        if (url === '/v1/videos/task_poll_42') {
          pollAttempts += 1
          if (pollAttempts === 1) {
            return new Response(
              JSON.stringify({
                id: 'task_poll_42',
                status: 'running',
                progress: 65,
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            )
          }
          return new Response(
            JSON.stringify({
              id: 'task_poll_42',
              status: 'completed',
              progress: 100,
              result_url:
                'https://api-new.ip233.com/v1/videos/task_poll_42/content',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }
        if (url === '/v1/videos/task_poll_42/content') {
          return new Response(new Blob(['polled-mp4'], { type: 'video/mp4' }), {
            status: 200,
            headers: { 'Content-Type': 'video/mp4' },
          })
        }
        return new Response('{}', { status: 404 })
      })
    )

    await user.type(
      screen.getByRole('textbox', { name: /Prompt/ }),
      'Slow camera orbit around a glowing lantern'
    )
    await user.click(screen.getByRole('button', { name: /^Generate/ }))

    await waitFor(
      () => {
        const videoEl = document.querySelector('video')
        expect(videoEl).not.toBeNull()
        expect(videoEl).toHaveAttribute('src', 'blob:muse-polled-video')
      },
      { timeout: 4000 }
    )

    expect(calls).toEqual([
      { url: '/v1/videos', method: 'POST' },
      { url: '/v1/videos/task_poll_42', method: 'GET' },
      { url: '/v1/videos/task_poll_42', method: 'GET' },
      { url: '/v1/videos/task_poll_42/content', method: 'GET' },
    ])
  })

  it('adapts sidebar controls for Google Veo 3.1 with discrete 4/6/8s durations, local image upload, and non-blocked i2v submit', async () => {
    const user = await renderVideoPlayground('veo-3.1-generate-preview')
    expect(screen.getByRole('button', { name: '4s' })).toBeVisible()
    expect(screen.getByRole('button', { name: '6s' })).toBeVisible()
    expect(screen.getByRole('button', { name: '8s' })).toBeVisible()
    expect(screen.queryByRole('slider', { name: '视频时长' })).toBeNull()

    await user.click(screen.getByRole('button', { name: '首尾帧' }))
    expect(
      screen.queryByText('This model is not available for this preset.')
    ).toBeNull()

    const fileInput = document.querySelector(
      'input[type="file"]'
    ) as HTMLInputElement | null
    if (!fileInput) {
      throw new Error('Expected local image upload input')
    }
    const sampleFile = new File(['png-bytes'], 'hero.png', {
      type: 'image/png',
    })
    await user.upload(fileInput, sampleFile)
    await screen.findByText('hero.png')

    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'veo-live' } },
    })
    const capturedBodies: Record<string, unknown>[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (typeof init?.body === 'string') {
          capturedBodies.push(JSON.parse(init.body) as Record<string, unknown>)
        }
        return new Response(
          JSON.stringify({
            id: 'task_veo_1',
            status: 'completed',
            result_url: 'https://cdn.example.test/veo.mp4',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      })
    )

    await user.click(screen.getByRole('button', { name: '6s' }))
    await user.type(
      screen.getByRole('textbox', { name: /Prompt/ }),
      'Camera glides through misty pines'
    )
    await user.click(screen.getByRole('button', { name: /^Generate/ }))

    await waitFor(() => expect(capturedBodies.length).toBeGreaterThan(0))
    const capturedBody = capturedBodies[0]
    expect(capturedBody?.seconds).toBe(6)
    expect(capturedBody?.resolution).toBe('720p')
    expect(capturedBody?.metadata).toEqual({
      resolution: '720p',
      aspectRatio: '16:9',
    })
    const images = Array.isArray(capturedBody?.images)
      ? capturedBody.images
      : []
    expect(images).toHaveLength(1)
    expect(String(images[0])).toMatch(/^data:image\/png;base64,/)
  })

  it('renders Kling v2.6 quality modes without resolution buttons and upgrades mode to pro when audio is enabled', async () => {
    const user = await renderVideoPlayground('kling-v2-6')
    expect(screen.getByRole('group', { name: '画质档位' })).toBeVisible()
    expect(screen.queryByRole('group', { name: '分辨率' })).toBeNull()
    expect(screen.getByRole('button', { name: '5s' })).toBeVisible()
    expect(screen.getByRole('button', { name: '10s' })).toBeVisible()

    await user.click(screen.getByLabelText('生成原生音频'))
    expect(screen.getByRole('button', { name: '高品质 (pro)' })).toHaveClass(
      'is-active'
    )
  })

  it('reconciles xAI Grok Imagine 1.5 resolution down from 1080p to 720p in ref2v mode', async () => {
    const user = await renderVideoPlayground('grok-imagine-video-1.5')
    expect(screen.getByRole('button', { name: '参考生成' })).toHaveClass(
      'is-active'
    )
    expect(screen.queryByRole('button', { name: '1080p' })).toBeNull()
    expect(screen.getByRole('button', { name: '720p' })).toHaveClass(
      'is-active'
    )

    await user.click(screen.getByRole('button', { name: '文生视频' }))
    await user.click(screen.getByRole('button', { name: '1080p' }))
    expect(screen.getByRole('button', { name: '1080p' })).toHaveClass(
      'is-active'
    )

    await user.click(screen.getByRole('button', { name: '参考生成' }))
    expect(screen.queryByRole('button', { name: '1080p' })).toBeNull()
    expect(screen.getByRole('button', { name: '720p' })).toHaveClass(
      'is-active'
    )
  })

  it('uses the H3 template limits and omits the non-selectable resolution', async () => {
    const user = await renderVideoPlayground('MiniMax-H3-按条-视参免费')
    expect(screen.queryByText('768p（固定输出）')).toBeNull()
    expect(screen.getByText('参考图 0/7')).toBeVisible()
    await user.click(screen.getByRole('button', { name: '20s' }))
    expect(screen.getByText('参考图 0/9')).toBeVisible()
    expect(screen.getByText(/-------/)).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'dialogue' }))
    expect(screen.getByText('参考图 0/3')).toBeVisible()
    expect(screen.getByText('参考音频 0/2')).toBeVisible()
    expect(screen.queryByText(/^参考视频 0\//)).toBeNull()
    expect(screen.queryByRole('button', { name: '20s' })).toBeNull()
    expect(screen.queryByRole('button', { name: '9:16' })).toBeNull()
  })

  it('does not request a prompt for motion transfer and shows the driving duration', async () => {
    await renderVideoPlayground('MiniMax-H3-motion')
    expect(screen.queryByRole('textbox', { name: /Prompt/ })).toBeNull()
    expect(screen.getByRole('slider', { name: '视频时长' })).toHaveValue('8')
    expect(screen.getByText('参考图 0/1')).toBeVisible()
    expect(screen.getByText('参考视频 0/1')).toBeVisible()
  })

  it('labels Grok Lite as a single first frame and never offers a last frame', async () => {
    const user = await renderVideoPlayground('grok-imagine-video-1.5-lite-受限')
    await user.click(screen.getByRole('button', { name: 'First frame' }))
    expect(screen.getByText('首帧图 0/1')).toBeVisible()
    expect(screen.queryByText(/尾帧图/)).toBeNull()
  })

  it('displays Sora 2 Pro pixel size mapping in the sidebar panel', async () => {
    const user = await renderVideoPlayground('sora-2-pro')
    expect(screen.getByText('1280x720')).toBeVisible()
    await user.click(screen.getByRole('button', { name: '1080p' }))
    await user.click(screen.getByRole('button', { name: '9:16' }))
    expect(screen.getByText('1024x1792')).toBeVisible()
  })

  it('places generation mode above prompt, renames modes, and aligns duration slider inline with readout above smart duration', async () => {
    const user = await renderVideoPlayground('wan-3.0')

    const modeGroup = screen.getByRole('group', { name: '生成方式' })
    const promptBox = screen.getByRole('textbox', { name: /Prompt/ })
    const mediaZoneTitle = screen.getByText('参考素材')
    expect(
      modeGroup.compareDocumentPosition(promptBox) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).not.toBe(0)
    expect(
      modeGroup.compareDocumentPosition(mediaZoneTitle) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).not.toBe(0)
    expect(
      mediaZoneTitle.compareDocumentPosition(promptBox) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).not.toBe(0)
    expect(mediaZoneTitle.closest('.pg-field')).toBe(
      modeGroup.closest('.pg-field')
    )
    const modeButtons = within(modeGroup).getAllByRole('button')
    expect(modeButtons.map((button) => button.textContent)).toEqual([
      '参考生成',
      '文生视频',
      '首尾帧',
    ])
    expect(modeButtons[0]).toHaveClass('is-active')

    const durationSlider = screen.getByRole('slider', { name: '视频时长' })
    const durationRow = durationSlider.parentElement
    if (!durationRow) {
      throw new Error('Expected duration slider container')
    }
    expect(within(durationRow).getByText('5s')).toBeVisible()

    const smartDurationCheckbox = screen.getByRole('checkbox', {
      name: '智能时长（由模型自动决定）',
    })
    expect(
      durationRow.compareDocumentPosition(smartDurationCheckbox) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).not.toBe(0)

    await user.click(smartDurationCheckbox)
    expect(durationSlider).toBeDisabled()
    expect(within(durationRow).getByText('智能时长 (-1)')).toBeVisible()
  })

  it('falls back to text-to-video as default mode when reference generation is unsupported', async () => {
    await renderVideoPlayground('sora-2-pro')
    const modeGroup = screen.getByRole('group', { name: '生成方式' })
    const modeButtons = within(modeGroup).getAllByRole('button')
    expect(modeButtons.map((button) => button.textContent)).toEqual([
      '文生视频',
      '首尾帧',
    ])
    expect(modeButtons[0]).toHaveClass('is-active')
  })
})
