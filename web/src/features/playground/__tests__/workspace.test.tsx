import { webcrypto } from 'node:crypto'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { findBuiltinCreationPreset } from '@/features/creation/builtin-presets'
import {
  creationPresetList,
  stripCatalogItemToPreset,
  type CreationPreset,
} from '@/features/creation/presets'
import { api } from '@/lib/api'
import { formatLogQuota } from '@/lib/format'
import type { ModelContract } from '@/lib/model-contract'
import { useAuthStore } from '@/stores/auth-store'

import { Playground } from '..'
import { buildFileOutputSystemInstruction } from '../lib/message/message-file-utils'
import { saveConfig, saveMessages } from '../lib/storage/storage'
import type { ChatControls } from '../types'

const clients: QueryClient[] = []

async function chooseWorkspaceOption(
  user: ReturnType<typeof userEvent.setup>,
  field: string,
  option: string
) {
  const picker = await screen.findByRole('combobox', { name: field })
  await waitFor(() => expect(picker).toBeEnabled())
  await user.click(picker)
  await user.click(await screen.findByRole('option', { name: option }))
}

async function renderPlayground(
  initialModel?: string,
  preset?: CreationPreset,
  allowed: string[] = initialModel ? [initialModel] : [],
  chatControls?: Record<string, ChatControls>,
  keyAccess?: {
    hasKeys?: boolean
    keyScopeReady?: Promise<void>
    group?: string
    inheritsGroup?: boolean
    alias?: string
    models?: string[]
    echo?: number | null
    controls?: Record<string, ChatControls>
    contracts?: Record<string, ModelContract>
    editPreset?: boolean
    priced?: boolean
    extraPricing?: Array<Record<string, unknown>>
    unlistedModels?: string[]
  },
  initialMode: CreationPreset['mode'] | undefined = preset?.mode ??
    (initialModel ? 'image' : undefined)
) {
  // jsdom exposes getRandomValues but not Web Crypto's digest API.
  if (initialMode === 'audio' && !globalThis.crypto?.subtle) {
    vi.stubGlobal('crypto', webcrypto)
  }
  if (!useAuthStore.getState().auth.user) {
    useAuthStore.getState().auth.setUser({
      id: 37,
      username: 'billing-fixture',
      role: 1,
      group: 'default',
    })
  }
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  const group = keyAccess?.group ?? 'default'
  vi.spyOn(api, 'get').mockImplementation(async (url, options) => {
    if (url === '/api/user/models') {
      const params = options?.params as Record<string, unknown> | undefined
      const billingKeyId = params?.billing_key_id
      if (billingKeyId != null && params?.group != null) {
        return { data: { success: false, message: 'Wrong key group' } }
      }
      if (billingKeyId && keyAccess?.keyScopeReady) {
        await keyAccess.keyScopeReady
      }
      const models = billingKeyId ? (keyAccess?.models ?? allowed) : allowed
      return {
        data: {
          success: true,
          group: billingKeyId === 43 ? 'vip' : group,
          data: billingKeyId === 43 ? ['first-catalog-entry'] : models,
          model_limit_names:
            initialModel && keyAccess?.alias
              ? { [initialModel]: [keyAccess.alias] }
              : {},
          model_contracts: keyAccess?.contracts,
          chat_controls: billingKeyId
            ? (keyAccess?.controls ?? chatControls)
            : chatControls,
          ...(billingKeyId
            ? {
                billing_key_id:
                  keyAccess?.echo === undefined ? billingKeyId : keyAccess.echo,
              }
            : {}),
        },
      }
    }
    if (url === '/api/user/self/groups') {
      return {
        data: {
          success: true,
          data: {
            [group]: {
              desc: 'Test group',
              ratio: group === 'auto' ? 'auto' : 2,
            },
            vip: {
              desc: 'VIP group',
              ratio: 1,
            },
          },
        },
      }
    }
    if (url === '/api/status') {
      return {
        data: {
          success: true,
          data: {
            usd_exchange_rate: 7,
          },
        },
      }
    }
    if (initialModel && url === '/api/pricing') {
      const studio = initialMode ?? 'image'
      const endpoints = {
        image: ['image-generation', 'image-edits'],
        chat: ['openai'],
        video: ['openai-video'],
        audio: ['audio-speech'],
      }
      const extraPricing = keyAccess?.extraPricing ?? []
      const unlisted = new Set(keyAccess?.unlistedModels ?? [])
      const explicitNames = new Set([
        'first-catalog-entry',
        initialModel,
        ...extraPricing.map((item) => String(item.model_name ?? '')),
      ])
      const allowedChatCatalog =
        studio === 'chat'
          ? [...new Set([...allowed, ...(keyAccess?.models ?? [])])]
              .filter((name) => !explicitNames.has(name) && !unlisted.has(name))
              .map((modelName) => ({
                model_name: modelName,
                input_modalities: ['text'],
                supported_endpoint_types: endpoints.chat,
                output_modalities: ['text'],
                enable_groups: ['default', group],
              }))
          : []
      return {
        data: {
          success: true,
          vendors: [],
          data: [
            {
              model_name: 'first-catalog-entry',
              output_modalities: ['image'],
              enable_groups: ['default'],
            },
            ...(unlisted.has(initialModel) ||
            extraPricing.some((item) => item.model_name === initialModel)
              ? []
              : [
                  {
                    model_name: initialModel,
                    input_modalities: ['image', 'text'],
                    supported_endpoint_types: endpoints[studio],
                    output_modalities: [studio === 'chat' ? 'text' : studio],
                    enable_groups: ['default', group],
                    ...(keyAccess?.priced
                      ? {
                          quota_type: 0,
                          model_ratio: 1,
                          completion_ratio: 2,
                        }
                      : {}),
                  },
                ]),
            ...allowedChatCatalog,
            ...extraPricing,
          ],
        },
      }
    }
    if (
      (!initialModel || keyAccess?.hasKeys === false) &&
      url.startsWith('/api/token/')
    ) {
      return { data: { success: true, data: { items: [], total: 0 } } }
    }
    if (initialModel && url.startsWith('/api/token/')) {
      return {
        data: {
          success: true,
          data: {
            items: [
              {
                id: 42,
                name: 'Test key',
                status: 1,
                expired_time: -1,
                unlimited_quota: true,
                group: keyAccess?.inheritsGroup ? '' : group,
                model_limits_enabled: !!keyAccess?.alias,
                model_limits: keyAccess?.alias,
              },
              {
                id: 43,
                name: 'VIP key',
                status: 1,
                expired_time: -1,
                unlimited_quota: true,
                group: 'vip',
              },
              {
                id: 44,
                name: 'Expired at epoch',
                group,
                status: 1,
                expired_time: 0,
                unlimited_quota: true,
              },
              {
                id: 45,
                name: 'Alternative key',
                group,
                status: 1,
                expired_time: -1,
                unlimited_quota: true,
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
          editPreset={keyAccess?.editPreset}
          initialMode={initialMode}
          initialModel={initialModel}
          initialGroup={preset ? group : undefined}
          preset={preset}
        />
      ),
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

afterEach(() => {
  cleanup()
  clients.splice(0).forEach((client) => client.clear())
  useAuthStore.getState().auth.reset()
  localStorage.clear()
  sessionStorage.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function openGenerationWorkspace(
  model: string,
  mode: CreationPreset['mode'],
  admin = false
) {
  if (admin) {
    useAuthStore.getState().auth.setUser({
      id: 37,
      role: 100,
      username: 'preset-author',
      group: 'default',
    })
  }
  const user = userEvent.setup()
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { key: 'workspace-test' } },
  })
  await renderPlayground(model, undefined, [model], undefined, undefined, mode)
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: 'Select model' })).toHaveValue(
      model
    )
  )
  return user
}

it.each<[string, Record<string, ModelContract>]>([
  ['missing', {}],
  ['empty', { 'restricted-chat': { version: 'key-v1', variants: [] } }],
])(
  'never borrows public capabilities when the key contract is %s',
  async (_, contracts) => {
    const user = userEvent.setup()
    await renderPlayground(
      'restricted-chat',
      undefined,
      ['restricted-chat'],
      undefined,
      { contracts },
      'chat'
    )
    await chooseWorkspaceOption(user, 'API Key', 'Test key')
    expect(
      await screen.findByText(
        'Selected key (Test key) has no available models for Text Chat.'
      )
    ).toBeVisible()
    expect(
      screen.getByText(
        'Requested model is unavailable in this group: restricted-chat'
      )
    ).toBeVisible()
    expect(screen.queryByRole('textbox', { name: 'Ask anything' })).toBeNull()
  }
)

it('does not turn a public contract into key permissions when a legacy response has only the model name', async () => {
  const user = userEvent.setup()
  const name = 'public-image'
  await renderPlayground(name, undefined, [name], undefined, {
    extraPricing: [
      {
        model_name: name,
        enable_groups: ['default'],
        model_contract: {
          version: 'public',
          variants: [
            {
              group: 'default',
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
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  expect(
    await screen.findByText(
      /Requested model is unavailable in this group: public-image/
    )
  ).toBeVisible()
  expect(screen.queryByRole('option', { name })).toBeNull()
})

it('only offers a key contract for the selected group when public chat models overlap', async () => {
  const user = userEvent.setup()
  const route: ModelContract['variants'][number] = {
    group: 'default',
    category: 'text',
    protocol: 'chatCompletions',
    endpoints: ['openai'],
    capabilities: {},
  }
  await renderPlayground(
    'restricted-chat',
    undefined,
    ['restricted-chat', 'allowed-chat'],
    undefined,
    {
      contracts: {
        'restricted-chat': {
          version: 'vip-v1',
          variants: [{ ...route, group: 'vip' }],
        },
        'allowed-chat': { version: 'default-v1', variants: [route] },
      },
    },
    'chat'
  )
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  expect(
    await screen.findByText(
      'Selected key (Test key) does not support model restricted-chat.'
    )
  ).toBeVisible()
  expect(screen.queryByRole('textbox', { name: 'Ask anything' })).toBeNull()
  const chatShell = screen
    .getByRole('region', { name: 'Billing' })
    .closest('.pg-chat-shell') as HTMLElement
  await user.click(
    within(chatShell).getByRole('button', { name: 'Switch to allowed-chat' })
  )
  expect(
    await screen.findByRole('textbox', { name: 'Ask anything' })
  ).toBeVisible()
  expect(screen.getByRole('combobox', { name: 'Select model' })).toHaveValue(
    'allowed-chat'
  )
})

it('submits the non-square image preset and selected compatible effort as shown in the form', async () => {
  const user = userEvent.setup()
  const name = 'gpt-image-2.6-flare'
  const variant = {
    group: 'default',
    category: 'image' as const,
    protocol: 'openai-images' as const,
    endpoints: ['image-generation'],
    capabilities: {
      max_images: 0,
      resolutions: ['auto', '2K'],
      aspect_ratios: ['1:1', '4:3'],
      efforts: ['none', 'low', 'max'],
      default_effort: 'low',
    },
  }
  await renderPlayground(
    name,
    {
      id: 'landscape',
      title: 'Landscape',
      prompt: 'Wide field',
      mode: 'image',
      model: name,
      parameters: { aspectRatio: '4:3', imageTask: 'generate' },
    },
    [name],
    undefined,
    { contracts: { [name]: { version: 'v1', variants: [variant] } } }
  )
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  expect(await screen.findByTestId('pg-resolved-pixel-size')).toHaveTextContent(
    '2048 × 1536 px'
  )
  const levels = within(screen.getByRole('group', { name: 'Thinking level' }))
  expect(levels.getByRole('button', { name: 'Low' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await user.click(levels.getByRole('button', { name: 'Off' }))
  const gateway = vi
    .fn()
    .mockResolvedValue(
      Response.json({ data: [{ url: 'https://example.test/p.png' }] })
    )
  vi.stubGlobal('fetch', gateway)
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { key: 'stub' } },
  })
  await user.click(screen.getByRole('button', { name: /^Generate/ }))
  await waitFor(() => expect(gateway).toHaveBeenCalledTimes(1))
  const [url, options] = gateway.mock.calls[0]
  expect(url).toBe('/v1/images/generations')
  expect(JSON.parse(options.body)).toMatchObject({
    size: '2048x1536',
    thinking_level: 'none',
  })
})

it('keeps same-group parameter sets separate when switching image capabilities and does not offer a different group', async () => {
  const user = userEvent.setup()
  const route = {
    group: 'default',
    category: 'image',
    protocol: 'google-images',
    endpoints: ['gemini'],
  } as const
  await renderPlayground('alias', undefined, ['alias'], undefined, {
    contracts: {
      alias: {
        version: 'key-v1',
        variants: [
          {
            ...route,
            endpoints: ['gemini'],
            summary: 'Portrait',
            capabilities: {
              aspect_ratios: ['9:16'],
              resolutions: ['1K'],
              max_images: 0,
            },
          },
          {
            ...route,
            endpoints: ['gemini'],
            summary: 'Square',
            variant_id: 'square',
            capabilities: {
              aspect_ratios: ['1:1'],
              resolutions: ['2K'],
              max_images: 2,
            },
          },
          {
            ...route,
            endpoints: ['gemini'],
            group: 'vip',
            summary: 'Private',
            capabilities: { aspect_ratios: ['3:2'] },
          },
        ],
      },
    },
  })
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  const picker = await screen.findByRole('combobox', { name: 'Capabilities' })
  expect(picker).toHaveTextContent('Portrait')
  expect(
    screen.getByRole('combobox', { name: 'Aspect ratio' })
  ).toHaveTextContent('9:16')
  await user.click(picker)
  expect(screen.queryByRole('option', { name: /Private/ })).toBeNull()
  await user.click(await screen.findByRole('option', { name: /Square/ }))
  await waitFor(() =>
    expect(
      screen.getByRole('combobox', { name: 'Aspect ratio' })
    ).toHaveTextContent('1:1')
  )
  expect(picker).toHaveTextContent('2K')
  expect(
    screen.getByText('POST /v1beta/models/alias:generateContent')
  ).toBeVisible()
  const send = vi
    .fn()
    .mockResolvedValue(
      Response.json({ data: [{ url: 'https://example.com/image.png' }] })
    )
  vi.stubGlobal('fetch', send)
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { key: 'stub' } },
  })
  await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'Still life')
  await user.click(screen.getByRole('button', { name: /^Generate/ }))
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  const [url, options] = send.mock.calls[0]
  expect(url).toBe('/v1beta/models/alias:generateContent')
  expect(options.headers['X-Magi-Contract-Version']).toBe('key-v1')
  expect(options.headers['X-Magi-Contract-Variant']).toBe('square')
  expect(JSON.parse(options.body).generationConfig.imageConfig).toMatchObject({
    aspectRatio: '1:1',
    imageSize: '2K',
  })
})

it('opens an image-to-video preset on the complete parameter variant, without disabling other modes', async () => {
  const user = userEvent.setup()
  const name = 'Hailuo-02'
  const route = {
    group: 'default',
    category: 'video' as const,
    protocol: 'video-api' as const,
    endpoints: ['openai-video'],
    video_profile: 'subject-reference',
  }
  const preset: CreationPreset = {
    id: 'frames',
    title: 'Moving scene',
    model: name,
    prompt: 'A moving scene',
    mode: 'video',
    parameters: { videoTask: 'i2v', resolution: '512p', duration: 6 },
  }
  await renderPlayground(name, preset, [name], undefined, {
    contracts: {
      [name]: {
        version: 'key-v2',
        variants: [
          {
            ...route,
            summary: 'Text',
            capabilities: {
              modes: ['text'],
              resolutions: ['768p'],
              durations: [6],
            },
          },
          {
            ...route,
            summary: 'Frames',
            capabilities: {
              modes: ['frames'],
              resolutions: ['768p'],
              durations: [6],
            },
          },
          {
            ...route,
            summary: 'Single',
            capabilities: {
              modes: ['image'],
              resolutions: ['512p'],
              durations: [6],
            },
          },
        ],
      },
    },
  })
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  const picker = await screen.findByRole('combobox', { name: 'Capabilities' })
  expect(picker).toHaveTextContent('Single')
  expect(screen.getByText('首帧图 0/1')).toBeVisible()
  expect(screen.queryByText(/尾帧图/)).toBeNull()
  expect(screen.getByRole('button', { name: /^Generate/ })).toBeDisabled()
  await user.click(screen.getByRole('tab', { name: 'JSON' }))
  expect(screen.getByRole('button', { name: /^Generate/ })).toBeDisabled()
  await user.click(screen.getByRole('tab', { name: 'Form' }))
  await user.click(screen.getByRole('button', { name: '文生视频' }))
  expect(picker).toHaveTextContent('Text')
  expect(screen.getByRole('button', { name: /^Generate/ })).toBeEnabled()
  await user.click(screen.getByRole('button', { name: '首尾帧' }))
  expect(picker).toHaveTextContent('Frames')
  expect(screen.getByText('尾帧图 0/1')).toBeVisible()
  expect(screen.getByRole('button', { name: /^Generate/ })).toBeDisabled()
})

it('switches Vidu between text and reference variants without offering the other mode’s first resolution', async () => {
  const user = userEvent.setup()
  const name = 'vidu-q3-turbo'
  const variants = ['text', 'reference'].map((mode) => ({
    group: 'default',
    category: 'video' as const,
    protocol: 'video-api' as const,
    endpoints: ['openai-video'],
    video_profile: 'action-images',
    capabilities: {
      modes: [mode],
      max_images: mode === 'reference' ? 3 : 0,
      resolutions: [mode === 'reference' ? '540p' : '360p', '720p'],
      durations: [5],
    },
  }))
  await renderPlayground(
    name,
    undefined,
    [name],
    undefined,
    {
      contracts: { [name]: { version: 'v1', variants } },
    },
    'video'
  )
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  await user.click(await screen.findByRole('button', { name: '360p' }))
  expect(screen.queryByRole('button', { name: '540p' })).toBeNull()
  await user.click(screen.getByRole('button', { name: '参考生成' }))
  expect(screen.queryByRole('button', { name: '360p' })).toBeNull()
  await user.click(screen.getByRole('button', { name: '540p' }))
  expect(screen.getByText('参考图 0/3')).toBeVisible()
  await user.click(screen.getByRole('button', { name: '文生视频' }))
  expect(screen.queryByRole('button', { name: '540p' })).toBeNull()
  expect(screen.getByRole('button', { name: '360p' })).toBeEnabled()
})

it('keeps all video references visible and blocks sending after a three-to-one variant change until removed', async () => {
  const user = userEvent.setup()
  const name = 'vidu-q3'
  const variants = [3, 1].map((max_images) => ({
    group: 'default',
    category: 'video' as const,
    protocol: 'video-api' as const,
    endpoints: ['openai-video'],
    video_profile: 'action-images',
    summary: max_images === 1 ? 'One' : 'Three',
    capabilities: {
      modes: ['reference'],
      max_images,
      resolutions: ['720p'],
      durations: [5],
    },
  }))
  await renderPlayground(
    name,
    undefined,
    [name],
    undefined,
    {
      contracts: { [name]: { version: 'key-v2', variants } },
    },
    'video'
  )
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  const picker = await screen.findByRole('combobox', { name: 'Capabilities' })
  await user.click(screen.getByRole('tab', { name: 'JSON' }))
  const editor = screen.getByRole('textbox', {
    name: 'Request body JSON',
  }) as HTMLTextAreaElement
  const images = ['a', 'b', 'c'].map(
    (file) => `https://example.test/${file}.png`
  )
  fireEvent.input(editor, {
    target: {
      value: JSON.stringify({
        ...JSON.parse(editor.value),
        prompt: 'A scene',
        images,
        metadata: { action: 'reference_to_video' },
      }),
    },
  })
  await user.click(screen.getByRole('tab', { name: 'Form' }))
  const generate = screen.getByRole('button', { name: /^Generate/ })
  expect(generate).toBeEnabled()
  await user.click(picker)
  await user.click(await screen.findByRole('option', { name: /One/ }))
  expect(generate).toBeDisabled()
  expect(screen.getByText('参考图 3/1')).toBeVisible()
  await user.click(screen.getByRole('tab', { name: 'JSON' }))
  const overLimitJson = screen.getByRole('textbox', {
    name: 'Request body JSON',
  }) as HTMLTextAreaElement
  expect(JSON.parse(overLimitJson.value).images).toEqual(images)
  fireEvent.input(overLimitJson, {
    target: {
      value: JSON.stringify({
        ...JSON.parse(overLimitJson.value),
        prompt: 'A new scene',
      }),
    },
  })
  expect(screen.getByRole('button', { name: /^Generate/ })).toBeDisabled()
  await user.click(screen.getByRole('tab', { name: 'Form' }))
  await user.click(screen.getAllByRole('button', { name: '删除' })[2])
  expect(generate).toBeDisabled()
  await user.click(screen.getAllByRole('button', { name: '删除' })[1])
  expect(generate).toBeEnabled()
  await user.click(screen.getByRole('tab', { name: 'JSON' }))
  expect(
    JSON.parse(
      (
        screen.getByRole('textbox', {
          name: 'Request body JSON',
        }) as HTMLTextAreaElement
      ).value
    ).images
  ).toEqual([images[0]])
})

it('keeps an incompatible key preset blocked instead of falling back to the first text variant', async () => {
  const user = userEvent.setup()
  const name = 'video-alias'
  await renderPlayground(
    name,
    {
      id: 'frames',
      title: 'Moving scene',
      model: name,
      prompt: 'A moving scene',
      mode: 'video',
      parameters: { videoTask: 'i2v', resolution: '1080p' },
    },
    [name],
    undefined,
    {
      contracts: {
        [name]: {
          version: 'v1',
          variants: [
            {
              group: 'default',
              category: 'video',
              protocol: 'video-api',
              endpoints: ['openai-video'],
              capabilities: { modes: ['text'], resolutions: ['720p'] },
            },
          ],
        },
      },
    }
  )
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  expect(
    await screen.findByText('This model is not available for this preset.')
  ).toBeVisible()
  expect(screen.getByRole('button', { name: /^Generate/ })).toBeDisabled()
})

it('switches between Kling std and pro without offering sound on std or accepting it in JSON', async () => {
  const user = userEvent.setup()
  const name = 'kling-v2-6'
  const variants = ['std', 'pro'].map((quality) => ({
    group: 'default',
    category: 'video' as const,
    protocol: 'video-api' as const,
    endpoints: ['openai-video'],
    video_profile: 'quality-mode',
    capabilities: {
      modes: ['text'],
      resolutions: [quality],
      native_audio: quality === 'pro',
    },
  }))
  await renderPlayground(
    name,
    undefined,
    [name],
    undefined,
    {
      contracts: { [name]: { version: 'v1', variants } },
    },
    'video'
  )
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  await user.type(
    await screen.findByRole('textbox', { name: /Prompt/ }),
    'Lake'
  )
  expect(screen.queryByLabelText('生成原生音频')).toBeNull()
  await user.click(screen.getByRole('tab', { name: 'JSON' }))
  const editor = screen.getByRole('textbox', {
    name: 'Request body JSON',
  }) as HTMLTextAreaElement
  fireEvent.input(editor, {
    target: {
      value: JSON.stringify({
        ...JSON.parse(editor.value),
        metadata: { sound: 'on' },
      }),
    },
  })
  expect(screen.getByRole('button', { name: /^Generate/ })).toBeDisabled()
  await user.click(screen.getByRole('tab', { name: 'Form' }))
  await user.click(screen.getByRole('button', { name: '高品质 (pro)' }))
  expect(screen.getByLabelText('生成原生音频')).toBeEnabled()
  expect(screen.getByRole('button', { name: '高品质 (pro)' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await user.click(screen.getByRole('button', { name: '标准 (std)' }))
  expect(screen.queryByLabelText('生成原生音频')).toBeNull()
})

it('opens an inline edit preset with its old custom size on the generation-only variant and waits for an image', async () => {
  const user = userEvent.setup()
  const name = 'gpt-image-2.5-flare'
  const variants = [false, true].map((custom_pixels) => ({
    group: 'default',
    category: 'image' as const,
    protocol: 'openai-images' as const,
    endpoints: ['image-generation'],
    summary: custom_pixels ? 'Custom' : 'Tiers',
    capabilities: {
      modes: ['text', 'image'],
      max_images: 2,
      resolutions: ['auto', '1K', '2K'],
      custom_pixels,
    },
  }))
  await renderPlayground(
    name,
    {
      id: 'legacy',
      title: 'Repaint',
      model: name,
      prompt: 'Remove background',
      mode: 'image',
      parameters: { imageTask: 'edit', imageSize: '1440x1440' },
    },
    [name],
    undefined,
    { contracts: { [name]: { version: 'v1', variants } } }
  )
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  expect(
    await screen.findByRole('combobox', { name: 'Capabilities' })
  ).toHaveTextContent('Custom')
  expect(
    screen.getByRole('textbox', { name: 'Custom pixel size' })
  ).toHaveValue('1440x1440')
  const generate = screen.getByRole('button', { name: /^Generate/ })
  expect(generate).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Add image URL' }))
  await user.type(
    screen.getByPlaceholderText('Paste image URL and press Enter'),
    'https://example.test/a.png{Enter}'
  )
  expect(generate).toBeEnabled()
  expect(screen.getByText('POST /v1/images/generations')).toBeVisible()
  await user.click(screen.getByRole('tab', { name: 'JSON' }))
  const editor = screen.getByRole('textbox', {
    name: 'Request body JSON',
  }) as HTMLTextAreaElement
  expect(JSON.parse(editor.value)).toMatchObject({
    size: '1440x1440',
    images: [{ image_url: 'https://example.test/a.png' }],
  })
})

const pendingImageModel = 'gpt-image-2.5-flare'
const pendingImageStorageKey = `playground.imageTask:37:["image",42,"${pendingImageModel}"]`

it('isolates a second image when polling returns 401 and records its original server duration on resume', async () => {
  const gateway = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ data: [{ url: 'https://cdn.example.test/first.png' }] })
    )
    .mockResolvedValueOnce(
      Response.json({
        task_id: 'img_second',
        status: 'queued',
        poll_interval_ms: 10,
        poll_url: '/v1/images/tasks/img_first',
      })
    )
    .mockResolvedValueOnce(
      Response.json({ error: { message: 'Access denied' } }, { status: 401 })
    )
    .mockResolvedValueOnce(
      Response.json({
        task_id: 'img_second',
        status: 'completed',
        created_at: 1_800_000_000,
        finished_at: 1_800_000_050,
        data: [{ url: 'https://cdn.example.test/second.png' }],
      })
    )
  vi.stubGlobal('fetch', gateway)
  const user = await openGenerationWorkspace(pendingImageModel, 'image')
  await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'ocean')
  await user.click(screen.getByRole('button', { name: /^Generate/ }))
  expect(await screen.findByRole('img')).toHaveAttribute(
    'src',
    'https://cdn.example.test/first.png'
  )
  await user.click(screen.getByRole('button', { name: 'Async task' }))
  await user.click(screen.getByRole('button', { name: /^Generate/ }))
  const resume = await screen.findByRole('button', { name: 'Resume polling' })
  expect(screen.queryByRole('img')).toBeNull()
  expect(screen.queryByRole('link', { name: /下载原图/ })).toBeNull()
  expect(screen.getByText('Polling paused')).toBeVisible()
  expect(screen.getByText('Access denied')).toBeVisible()
  expect(screen.queryByText('调用失败')).toBeNull()
  expect(screen.getByTestId('pg-session-runs')).not.toHaveTextContent(
    'Access denied'
  )
  expect(gateway).toHaveBeenCalledTimes(3)
  await user.click(resume)
  expect(await screen.findByRole('img')).toHaveAttribute(
    'src',
    'https://cdn.example.test/second.png'
  )
  const runs = screen.getAllByTestId('pg-session-run-item')
  expect(runs).toHaveLength(2)
  expect(runs[0]).toHaveTextContent('50.0s')
  expect(within(runs[0]).getByRole('link')).toHaveAttribute(
    'href',
    '/usage-logs/task?filter=img_second'
  )
  expect(gateway.mock.calls.map(([path, init]) => [path, init.method])).toEqual(
    [
      ['/v1/images/generations', 'POST'],
      ['/v1/images/generations', 'POST'],
      ['/v1/images/tasks/img_second', 'GET'],
      ['/v1/images/tasks/img_second', 'GET'],
    ]
  )
})

it('recovers rate limits and network interruptions by retrying only the accepted image query', async () => {
  storePendingImage('img_busy')
  const gateway = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({}, { status: 429, headers: { 'Retry-After': '5' } })
    )
    .mockRejectedValueOnce(new TypeError('Offline'))
    .mockResolvedValueOnce(
      Response.json({
        status: 'completed',
        data: [{ url: 'https://cdn.example.test/recovered.png' }],
      })
    )
  vi.stubGlobal('fetch', gateway)
  await openGenerationWorkspace(pendingImageModel, 'image')
  const resume = await screen.findByRole('button', { name: 'Resume polling' })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  fireEvent.click(resume)
  await act(() => vi.advanceTimersByTimeAsync(4_999))
  expect(gateway).toHaveBeenCalledTimes(1)
  expect(screen.getByTestId('pg-stage-running-overlay')).toBeVisible()
  await act(() => vi.advanceTimersByTimeAsync(10_000))
  expect(screen.getByRole('img')).toHaveAttribute(
    'src',
    'https://cdn.example.test/recovered.png'
  )
  expect(gateway.mock.calls.map(([path, init]) => [path, init.method])).toEqual(
    [
      ['/v1/images/tasks/img_busy', 'GET'],
      ['/v1/images/tasks/img_busy', 'GET'],
      ['/v1/images/tasks/img_busy', 'GET'],
    ]
  )
  expect(screen.getByTestId('pg-session-run-item')).not.toHaveTextContent(
    /\d+\.\d+s/
  )
})

it('stops a scheduled image retry without losing the receipt or reporting task failure', async () => {
  storePendingImage('img_paused')
  const gateway = vi.fn().mockRejectedValue(new TypeError('Offline'))
  vi.stubGlobal('fetch', gateway)
  await openGenerationWorkspace(pendingImageModel, 'image')
  const resume = await screen.findByRole('button', { name: 'Resume polling' })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  fireEvent.click(resume)
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(screen.getByText(/Retrying…/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  await act(() => vi.advanceTimersByTimeAsync(10_000))
  expect(gateway).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('button', { name: 'Resume polling' })).toBeEnabled()
  expect(screen.getByText(/img_paused/)).toBeVisible()
  expect(screen.queryByText('Offline')).toBeNull()
  expect(screen.queryByTestId('pg-session-run-item')).toBeNull()
})

it('does not accept a completion from another image task', async () => {
  storePendingImage('img_pending')
  const gateway = vi.fn().mockResolvedValueOnce(
    Response.json({
      task_id: 'img_other',
      status: 'completed',
      data: [{ url: 'https://cdn.example.test/other.png' }],
    })
  )
  vi.stubGlobal('fetch', gateway)
  const user = await openGenerationWorkspace(pendingImageModel, 'image')
  await user.click(screen.getByRole('button', { name: 'Resume polling' }))
  expect(await screen.findByText('Invalid response')).toBeVisible()
  expect(screen.getByText(/img_pending/)).toBeVisible()
  expect(screen.queryByRole('img')).toBeNull()
  expect(screen.queryByTestId('pg-session-run-item')).toBeNull()
})

it('restores interrupted image polling after reopening without another generation', async () => {
  const gateway = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        task_id: 'img_fixture_42',
        status: 'queued',
        poll_url: '/v1/images/tasks/img_fixture_42?view=initial',
        poll_interval_ms: 10,
      })
    )
    .mockRejectedValueOnce(new TypeError('Connection interrupted'))
    .mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockRejectedValueOnce(new TypeError('Connection interrupted'))
    .mockResolvedValueOnce(
      Response.json({
        status: 'completed',
        data: [{ url: 'https://cdn.example.test/image.png' }],
      })
    )
  vi.stubGlobal('fetch', gateway)
  const user = await openGenerationWorkspace('gpt-image-2.5-flare', 'image')
  await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'mountain')
  await user.click(screen.getByRole('button', { name: 'Async task' }))
  const now = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  fireEvent.click(screen.getByRole('button', { name: /^Generate/ }))
  await act(() => vi.advanceTimersByTimeAsync(10_000))
  vi.useRealTimers()
  expect(screen.getByText('Connection interrupted')).toBeVisible()
  expect(screen.getByText('Polling paused')).toBeVisible()
  expect(screen.getByText(/img_fixture_42/)).toBeVisible()
  expect(screen.getByRole('link', { name: 'Task logs' })).toHaveAttribute(
    'href',
    '/usage-logs/task?filter=img_fixture_42'
  )
  await user.click(screen.getByRole('button', { name: /^Generate/ }))
  const confirm = await screen.findByRole('alertdialog')
  await user.click(within(confirm).getByRole('button', { name: 'Cancel' }))
  expect(gateway).toHaveBeenCalledTimes(4)
  expect(JSON.stringify(sessionStorage)).not.toMatch(
    /view=initial|mountain|workspace-test/
  )
  cleanup()
  now.mockReturnValue(1_800_000_050_000)
  const reopened = await openGenerationWorkspace('gpt-image-2.5-flare', 'image')
  await reopened.click(
    await screen.findByRole('button', { name: 'Resume polling' })
  )
  await waitFor(() =>
    expect(screen.getByRole('img')).toHaveAttribute(
      'src',
      'https://cdn.example.test/image.png'
    )
  )
  expect(gateway.mock.calls.map(([path, init]) => [path, init.method])).toEqual(
    [
      ['/v1/images/generations', 'POST'],
      ['/v1/images/tasks/img_fixture_42?view=initial', 'GET'],
      ['/v1/images/tasks/img_fixture_42?view=initial', 'GET'],
      ['/v1/images/tasks/img_fixture_42?view=initial', 'GET'],
      ['/v1/images/tasks/img_fixture_42', 'GET'],
    ]
  )
  expect(screen.queryByRole('button', { name: 'Resume polling' })).toBeNull()
  expect(screen.getByTestId('pg-session-run-item')).toHaveTextContent('50.0s')
})

function storePendingImage(taskId: string, key = pendingImageStorageKey) {
  sessionStorage.setItem(
    key,
    JSON.stringify({ taskId, outputFormat: 'png', requestedLabel: '1024x1024' })
  )
}

it('offers this account’s image receipt after reopening in another mode and waits for explicit polling', async () => {
  storePendingImage('img_original')
  storePendingImage(
    'img_other_owner',
    pendingImageStorageKey.replace(':37:', ':371:')
  )
  storePendingImage(
    'img_wrong_mode',
    pendingImageStorageKey.replace('"image"', '"audio"')
  )
  sessionStorage.setItem('playground.imageTask:37:malformed', '{')
  const gateway = vi.fn().mockResolvedValueOnce(
    Response.json({
      status: 'completed',
      data: [{ url: 'https://cdn.example.test/finished.png' }],
    })
  )
  vi.stubGlobal('fetch', gateway)
  const reveal = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { key: 'workspace-test' } },
  })
  const user = userEvent.setup()
  await renderPlayground(
    'muse',
    undefined,
    ['muse', pendingImageModel, 'first-catalog-entry'],
    undefined,
    {
      extraPricing: [
        {
          model_name: pendingImageModel,
          input_modalities: ['text'],
          output_modalities: ['image'],
          supported_endpoint_types: ['image-generation'],
          enable_groups: ['default'],
        },
      ],
    },
    'video'
  )
  const list = within(
    await screen.findByRole('region', { name: 'Saved image tasks' })
  )
  expect(list.getByText(/img_original/)).toBeVisible()
  expect(list.queryByText(/img_other_owner|img_wrong_mode/)).toBeNull()
  expect(await list.findByText(/Test key/)).toBeVisible()
  await user.click(list.getByRole('button', { name: 'Restore task' }))
  await screen.findByRole('button', { name: 'Resume polling' })
  expect(screen.getByRole('combobox', { name: 'Select model' })).toHaveValue(
    pendingImageModel
  )
  await chooseWorkspaceOption(user, 'Select model', 'first-catalog-entry')
  expect(screen.queryByRole('button', { name: 'Resume polling' })).toBeNull()
  await user.click(await screen.findByRole('button', { name: 'Restore task' }))
  const resume = await screen.findByRole('button', { name: 'Resume polling' })
  expect(screen.getByRole('combobox', { name: 'Select model' })).toHaveValue(
    pendingImageModel
  )
  expect(reveal).not.toHaveBeenCalled()
  expect(gateway).not.toHaveBeenCalled()
  await user.click(resume)
  await waitFor(() =>
    expect(sessionStorage.getItem(pendingImageStorageKey)).toBeNull()
  )
  expect(gateway).toHaveBeenCalledExactlyOnceWith(
    '/v1/images/tasks/img_original',
    expect.objectContaining({ method: 'GET' })
  )
  await user.click(screen.getByRole('button', { name: 'Video Generation' }))
  expect(screen.queryByText(/img_original/)).toBeNull()
})

it('keeps a missing receipt on retry, confirms a replacement and can forget an expired result locally', async () => {
  storePendingImage('img_missing')
  const gateway = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json(
        { error: { message: 'Image task not found' } },
        { status: 404 }
      )
    )
    .mockResolvedValueOnce(
      Response.json(
        { error: { message: 'Image task not found' } },
        { status: 404 }
      )
    )
    .mockResolvedValueOnce(
      Response.json({
        task_id: 'img_replacement',
        status: 'queued',
        poll_interval_ms: 10,
      })
    )
    .mockResolvedValueOnce(
      Response.json(
        { error: { message: 'Image artifact expired' } },
        { status: 410 }
      )
    )
  vi.stubGlobal('fetch', gateway)
  const user = await openGenerationWorkspace(pendingImageModel, 'image')
  for (let i = 0; i < 2; i++) {
    await user.click(
      await screen.findByRole('button', { name: 'Resume polling' })
    )
    await screen.findAllByText('Image task not found')
    expect(sessionStorage.getItem(pendingImageStorageKey)).toContain(
      'img_missing'
    )
  }
  await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'river')
  await user.click(screen.getByRole('button', { name: 'Async task' }))
  await user.click(screen.getByRole('button', { name: /^Generate/ }))
  expect(gateway).toHaveBeenCalledTimes(2)
  const confirm = within(await screen.findByRole('alertdialog'))
  await user.click(confirm.getByRole('button', { name: 'Regenerate' }))
  await screen.findAllByText('Image artifact expired')
  expect(sessionStorage.getItem(pendingImageStorageKey)).toContain(
    'img_replacement'
  )
  await user.click(screen.getByRole('button', { name: 'Remove local record' }))
  const remove = within(await screen.findByRole('alertdialog'))
  expect(remove.getByText(/does not cancel the server task/)).toBeVisible()
  await user.click(remove.getByRole('button', { name: 'Cancel' }))
  expect(sessionStorage.getItem(pendingImageStorageKey)).toContain(
    'img_replacement'
  )
  await user.click(screen.getByRole('button', { name: 'Remove local record' }))
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Remove',
    })
  )
  expect(sessionStorage.getItem(pendingImageStorageKey)).toBeNull()
  expect(screen.queryByRole('button', { name: 'Resume polling' })).toBeNull()
  expect(gateway.mock.calls.map(([path, init]) => [path, init.method])).toEqual(
    [
      ['/v1/images/tasks/img_missing', 'GET'],
      ['/v1/images/tasks/img_missing', 'GET'],
      ['/v1/images/generations', 'POST'],
      ['/v1/images/tasks/img_replacement', 'GET'],
    ]
  )
})

it('can remove an unavailable key’s saved receipt without selecting a substitute or sending a request', async () => {
  storePendingImage('img_old_key')
  const reveal = vi.spyOn(api, 'post')
  const gateway = vi.fn()
  vi.stubGlobal('fetch', gateway)
  const user = userEvent.setup()
  await renderPlayground()
  const list = within(
    await screen.findByRole('region', { name: 'Saved image tasks' })
  )
  expect(await list.findByText(/Selected key is unavailable/)).toBeVisible()
  expect(list.getByRole('button', { name: 'Restore task' })).toBeDisabled()
  expect(list.getByRole('link', { name: 'Task logs' })).toHaveAttribute(
    'href',
    '/usage-logs/task?filter=img_old_key'
  )
  await user.click(list.getByRole('button', { name: 'Remove local record' }))
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Remove',
    })
  )
  expect(sessionStorage.getItem(pendingImageStorageKey)).toBeNull()
  expect(screen.queryByText(/img_old_key/)).toBeNull()
  expect(reveal).not.toHaveBeenCalled()
  expect(gateway).not.toHaveBeenCalled()
})

it('stopping video polling preserves the pending task and links to that task in logs', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        id: 'task_test_42',
        status: 'queued',
        progress: 0,
      })
    )
  )
  const user = await openGenerationWorkspace('muse', 'video')
  await user.click(screen.getByRole('button', { name: '文生视频' }))
  await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'sky')
  await user.click(screen.getByRole('button', { name: /^Generate/ }))
  await screen.findByText(/任务 task_test_42/)
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(
    await screen.findByRole('link', { name: /前往任务日志/ })
  ).toHaveAttribute('href', '/usage-logs/task?filter=task_test_42')
  expect(screen.getByText('Polling paused')).toBeVisible()
  expect(screen.queryByText('已完成')).toBeNull()
})

it.each([true, false, undefined])(
  'honors voice_instructions=%s for an identical speech alias in the form, JSON and request',
  async (enabled) => {
    const model = 'tts-1'
    const flags = enabled === undefined ? {} : { voice_instructions: enabled }
    const contract: ModelContract = {
      version: 'voice',
      variants: [
        {
          category: 'audio',
          protocol: 'audio-speech',
          group: 'default',
          endpoints: ['audio-speech'],
          capabilities: flags,
        },
      ],
    }
    const gateway = vi.fn().mockImplementation(() => new Promise(() => {}))
    vi.stubGlobal('fetch', gateway)
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'stub' } },
    })
    const user = userEvent.setup()
    await renderPlayground(
      model,
      undefined,
      [model],
      undefined,
      { contracts: { [model]: contract } },
      'audio'
    )
    await chooseWorkspaceOption(user, 'API Key', 'Test key')
    await waitFor(() =>
      expect(
        screen.getByRole('combobox', { name: 'Select model' })
      ).toHaveValue(model)
    )
    await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'Hello')
    const cue = screen.queryByPlaceholderText(/平稳专业/)
    const generate = screen.getByRole('button', { name: /^Generate/ })
    if (enabled === false) {
      expect(cue).toBeNull()
    } else {
      await user.type(screen.getByPlaceholderText(/平稳专业/), 'Softly')
    }
    await user.click(screen.getByRole('tab', { name: 'JSON' }))
    const editor = screen.getByRole('textbox', {
      name: 'Request body JSON',
    }) as HTMLTextAreaElement
    const body = JSON.parse(editor.value)
    if (enabled === false) {
      expect(body).not.toHaveProperty('instructions')
      const incompatible = JSON.stringify({ ...body, instructions: 'Softly' })
      fireEvent.input(editor, { target: { value: incompatible } })
      expect(generate).toBeDisabled()
      expect(screen.getByRole('status')).toHaveTextContent('instructions')
      await user.click(screen.getByRole('tab', { name: 'Form' }))
      expect(editor).toHaveValue(incompatible)
      expect(gateway).not.toHaveBeenCalled()
      fireEvent.input(editor, {
        target: { value: JSON.stringify({ ...body, instructions: '   ' }) },
      })
    } else {
      expect(body.instructions).toBe('Softly')
    }
    expect(generate).toBeEnabled()
    await user.click(generate)
    await waitFor(() => expect(gateway).toHaveBeenCalledOnce())
    expect(JSON.parse(gateway.mock.calls[0][1].body)).toEqual(body)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
  }
)

it('uses the selected speech contract for controls, JSON and the submitted request', async () => {
  const model = 'narrator-alias'
  const voice = 'Chinese (Mandarin)_HK_Flight_Attendant'
  const contract: ModelContract = {
    spec_version: 2,
    version: 'speech-rev',
    variants: [
      {
        variant_id: 'speech-offer',
        category: 'audio',
        protocol: 'audio-speech',
        group: 'default',
        endpoints: ['audio-speech'],
        capabilities: {
          voices: [voice, 'voice-01'],
          default_voice: 'voice-01',
          output_formats: ['wav', 'mp3'],
          default_output_format: 'mp3',
          min_speed: 1,
          max_speed: 1,
          default_speed: 1,
          max_prompt_length: 2,
          voice_instructions: false,
        },
      },
    ],
  }
  const gateway = vi.fn().mockImplementation(() => new Promise(() => {}))
  vi.stubGlobal('fetch', gateway)
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { key: 'stub' } },
  })
  const user = userEvent.setup()
  await renderPlayground(
    model,
    undefined,
    [model],
    undefined,
    { contracts: { [model]: contract } },
    'audio'
  )
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  const prompt = screen.getByRole('textbox', { name: /Prompt/ })
  const generate = screen.getByRole('button', { name: /^Generate/ })
  fireEvent.input(prompt, { target: { value: '好🙂!' } })
  expect(generate).toBeDisabled()
  fireEvent.input(prompt, { target: { value: '好🙂' } })
  expect(
    await screen.findByRole('combobox', { name: 'Voice' })
  ).toHaveTextContent('voice-01')
  expect(screen.queryByRole('slider')).toBeNull()
  expect(screen.queryByPlaceholderText(/平稳专业/)).toBeNull()
  await chooseWorkspaceOption(user, 'Voice', voice)
  await user.click(screen.getByRole('tab', { name: 'JSON' }))
  const editor = screen.getByRole('textbox', { name: 'Request body JSON' })
  const body = { model, input: '好🙂', voice, response_format: 'mp3', speed: 1 }
  expect(JSON.parse((editor as HTMLTextAreaElement).value)).toEqual(body)
  for (const patch of [
    { voice: 'nova' },
    { voice: voice.toLowerCase() },
    { response_format: 'aac' },
    { speed: 0 },
    { speed: '1' },
    { speed: 1.1 },
    { input: '好🙂!' },
  ]) {
    const value = JSON.stringify({ ...body, ...patch })
    fireEvent.input(editor, { target: { value } })
    expect(generate).toBeDisabled()
    await user.click(screen.getByRole('tab', { name: 'Form' }))
    expect(editor).toHaveValue(value)
  }
  expect(gateway).not.toHaveBeenCalled()
  fireEvent.input(editor, {
    target: { value: JSON.stringify({ model, input: '好🙂', voice }) },
  })
  await user.click(generate)
  await waitFor(() => expect(gateway).toHaveBeenCalledOnce())
  expect(gateway.mock.calls[0][1].headers).toMatchObject({
    'X-Magi-Contract-Version': 'speech-rev',
    'X-Magi-Contract-Variant': 'speech-offer',
  })
  expect(JSON.parse(gateway.mock.calls[0][1].body)).toEqual(body)
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
})

it('submits a saved speech preset with its exact voice and selected offer', async () => {
  const model = 'narrator-alias'
  const voice = 'Chinese (Mandarin)_HK_Flight_Attendant'
  const contract: ModelContract = {
    spec_version: 2,
    version: 'voice-catalog',
    variants: [
      {
        group: 'default',
        protocol: 'audio-speech',
        category: 'audio',
        endpoints: ['audio-speech'],
        variant_id: 'narrator-offer',
        capabilities: {
          voices: ['voice-01', voice],
          default_voice: 'voice-01',
          output_formats: ['mp3', 'wav'],
          default_output_format: 'mp3',
          min_speed: 1,
          max_speed: 1,
          default_speed: 1,
          max_prompt_length: 3000,
          voice_instructions: false,
        },
      },
    ],
  }
  const gateway = vi.fn().mockImplementation(() => new Promise(() => {}))
  vi.stubGlobal('fetch', gateway)
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { key: 'stub' } },
  })
  const user = userEvent.setup()
  await renderPlayground(
    model,
    {
      id: 'narrator',
      title: 'Voice',
      model,
      mode: 'audio',
      prompt: '你好！',
      parameters: { voice, audioFormat: 'wav', speed: 1 },
    },
    [model],
    undefined,
    { contracts: { [model]: contract } }
  )
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  const generate = screen.getByRole('button', { name: /^Generate/ })
  await waitFor(() => expect(generate).toBeEnabled())
  await user.click(generate)
  await waitFor(() => expect(gateway).toHaveBeenCalledOnce())
  const [url, options] = gateway.mock.calls[0]
  expect(url).toBe('/v1/audio/speech')
  expect(options.headers).toMatchObject({
    'X-Magi-Contract-Version': 'voice-catalog',
    'X-Magi-Contract-Variant': 'narrator-offer',
  })
  expect(JSON.parse(options.body)).toEqual({
    model,
    input: '你好！',
    voice,
    response_format: 'wav',
    speed: 1,
  })
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
})

it('blocks an incompatible voice instruction preset without sending it as ordinary speech', async () => {
  const model = 'gpt-4o-mini-tts'
  const flags = { voice_instructions: false }
  const gateway = vi.fn()
  vi.stubGlobal('fetch', gateway)
  const user = userEvent.setup()
  await renderPlayground(
    model,
    {
      id: 'soft',
      title: 'Soft',
      mode: 'audio',
      model,
      prompt: 'Hello',
      parameters: { instructions: 'Softly' },
    },
    [model],
    undefined,
    {
      contracts: {
        [model]: {
          version: 'voice',
          variants: [
            {
              category: 'audio',
              protocol: 'audio-speech',
              group: 'default',
              endpoints: ['audio-speech'],
              capabilities: flags,
            },
          ],
        },
      },
    }
  )
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  expect(
    await screen.findByText('This model is not available for this preset.')
  ).toBeVisible()
  expect(screen.getByRole('button', { name: /^Generate/ })).toBeDisabled()
  expect(screen.queryByPlaceholderText(/平稳专业/)).toBeNull()
  expect(gateway).not.toHaveBeenCalled()
})

it('reopens a pending speech receipt and downloads the original audio without another POST', async () => {
  const model = 'tts-1'
  const gateway = vi.fn().mockImplementationOnce(() => new Promise(() => {}))
  vi.stubGlobal('fetch', gateway)
  const user = await openGenerationWorkspace(model, 'audio')
  await user.type(
    screen.getByRole('textbox', { name: /Prompt/ }),
    'Private narration'
  )
  await user.click(screen.getByRole('button', { name: /^Generate/ }))
  await waitFor(() => expect(gateway).toHaveBeenCalledOnce())
  const first = gateway.mock.calls[0][1]
  const id = first.headers['X-MagiRouter-Speech-Id']
  expect(id).toMatch(/^tts_[0-9a-f]{32}$/)
  expect(JSON.stringify(sessionStorage)).toContain(id)
  expect(JSON.stringify(sessionStorage)).not.toMatch(
    /Private narration|workspace-test/
  )
  cleanup()
  expect(first.signal.aborted).toBe(true)
  const path = `/v1/audio/speech/tasks/${id}`
  gateway
    .mockResolvedValueOnce(
      Response.json(
        {
          task_id: id,
          model,
          status: 'completed',
          recoverable: true,
          bytes: 5,
          content_url: 'https://other.invalid/private',
        },
        {
          headers: {
            'X-MagiRouter-Speech-Id': id,
            'X-MagiRouter-Model': model,
            'X-MagiRouter-Group': encodeURIComponent('原语音分组'),
            'X-MagiRouter-Quota': '82500',
          },
        }
      )
    )
    .mockResolvedValueOnce(
      new Response('audio', { headers: { 'Content-Type': 'audio/mpeg' } })
    )
  const original = URL.createObjectURL
  const revoke = URL.revokeObjectURL
  URL.createObjectURL = vi.fn(() => 'blob:recovered-audio')
  URL.revokeObjectURL = vi.fn()
  try {
    await renderPlayground(
      model,
      undefined,
      [model],
      undefined,
      undefined,
      'audio'
    )
    if (!screen.queryByRole('button', { name: 'Resume polling' })) {
      await chooseWorkspaceOption(user, 'API Key', 'Test key')
    }
    const resume = await screen.findByRole('button', { name: 'Resume polling' })
    expect(gateway).toHaveBeenCalledOnce()
    await user.click(resume)
    expect(
      await screen.findByRole('link', { name: /Download MP3/i })
    ).toHaveAttribute('href', 'blob:recovered-audio')
    const run = screen.getByTestId('pg-session-run-item')
    expect(run).toHaveTextContent('原语音分组')
    expect(run).toHaveTextContent(formatLogQuota(82500))
    expect(gateway.mock.calls.map(([url, init]) => [url, init.method])).toEqual(
      [
        ['/v1/audio/speech', 'POST'],
        [path, 'GET'],
        [`${path}/content`, 'GET'],
      ]
    )
    for (const [, init] of gateway.mock.calls.slice(1)) {
      expect(init).toMatchObject({
        credentials: 'omit',
        redirect: 'error',
        headers: { Authorization: first.headers.Authorization },
      })
      expect(init.body).toBeUndefined()
    }
    expect(JSON.stringify(sessionStorage)).not.toContain(id)
  } finally {
    cleanup()
    URL.createObjectURL = original
    URL.revokeObjectURL = revoke
  }
})

it('stopping a pending audio request unlocks the other generation modes', async () => {
  const gateway = vi.fn().mockImplementation(() => new Promise(() => {}))
  vi.stubGlobal('fetch', gateway)
  const user = await openGenerationWorkspace('tts-1', 'audio')
  await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'Hello')
  await user.click(screen.getByRole('button', { name: /^Generate/ }))
  await waitFor(() => expect(gateway).toHaveBeenCalled())
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(gateway.mock.calls[0][1].signal.aborted).toBe(true)
  expect(screen.getByRole('button', { name: 'Video Generation' })).toBeEnabled()
})

it('starting a new chat stops the old request and enables the composer', async () => {
  useAuthStore.getState().auth.setUser({
    id: 37,
    role: 1,
    username: 'chat-user',
    group: 'default',
  })
  saveConfig({ stream: false })
  const gateway = vi.fn().mockImplementation(() => new Promise(() => {}))
  vi.stubGlobal('fetch', gateway)
  const user = await openGenerationWorkspace('site-text', 'chat')
  await user.type(screen.getByRole('textbox', { name: 'Ask anything' }), 'Hi')
  await user.click(screen.getByRole('button', { name: /^Send/ }))
  await waitFor(() => expect(gateway).toHaveBeenCalled())
  await user.click(await screen.findByRole('button', { name: 'New chat' }))
  expect(screen.getByRole('textbox', { name: 'Ask anything' })).toBeEnabled()
  expect(gateway.mock.calls[0][1].signal.aborted).toBe(true)
})

async function saveAndReopenImagePreset(
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement
) {
  const save = vi
    .mocked(api.post)
    .mockImplementationOnce(async (_url, item) => ({
      data: { success: true, data: item },
    }))
  await user.type(within(dialog).getByLabelText('Name'), 'Landscape')
  await user.click(within(dialog).getByRole('button', { name: 'Save draft' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(save).toHaveBeenCalledWith(
    '/api/option/creation-presets',
    expect.anything()
  )
  const [saved] = creationPresetList.parse([save.mock.calls.at(-1)?.[1]])
  cleanup()
  await renderPlayground(saved.model, saved)
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  await user.click(await screen.findByRole('tab', { name: 'JSON' }))
  const body = await screen.findByRole('textbox', { name: 'Request body JSON' })
  return JSON.parse((body as HTMLTextAreaElement).value)
}

it.each([
  { model: 'grok-imagine-image-2.0', field: 'Image count', expected: '10' },
  { model: 'seedream-5.5', field: 'Output image size', expected: '2816x1584' },
])(
  'captures the selected $field in the $model preset',
  async ({ model, field, expected }) => {
    const user = await openGenerationWorkspace(model, 'image', true)
    await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'river')
    if (field === 'Image count') {
      await user.click(screen.getByRole('button', { name: '10 image(s)' }))
    } else {
      await chooseWorkspaceOption(user, 'Aspect ratio', '16:9')
    }
    await user.click(screen.getByRole('button', { name: 'Save as preset' }))
    const dialog = await screen.findByRole('dialog', { name: 'Save as preset' })
    const params = within(dialog).getByRole('region', { name: 'Parameters' })
    expect(within(params).getByText(field).parentElement).toHaveTextContent(
      expected
    )
    const body = await saveAndReopenImagePreset(user, dialog)
    expect(body.prompt).toBe('river')
    expect(field === 'Image count' ? String(body.n) : body.size).toBe(expected)
  }
)

it('saving a preset in JSON mode uses the edited prompt and size', async () => {
  const user = await openGenerationWorkspace(
    'gpt-image-2.5-flare',
    'image',
    true
  )
  await user.type(screen.getByRole('textbox', { name: /Prompt/ }), 'first')
  await user.click(screen.getByRole('tab', { name: 'JSON' }))
  const json = screen.getByRole('textbox', { name: 'Request body JSON' })
  fireEvent.input(json, {
    target: {
      value: JSON.stringify({
        model: 'gpt-image-2.5-flare',
        prompt: 'edited',
        size: '1024x1024',
        n: 3,
      }),
    },
  })
  await user.click(screen.getByRole('button', { name: 'Save as preset' }))
  const dialog = await screen.findByRole('dialog', { name: 'Save as preset' })
  expect(within(dialog).getByDisplayValue('edited')).toBeVisible()
  expect(within(dialog).getByText('1024x1024')).toBeVisible()
  expect(
    within(dialog).getByText('Image count').parentElement
  ).toHaveTextContent('3')
  expect(await saveAndReopenImagePreset(user, dialog)).toMatchObject({
    prompt: 'edited',
    n: 3,
    size: '1024x1024',
  })
})

it('opening a scene prefills an editable prompt without revealing a key or starting a generation', async () => {
  const reveal = vi.spyOn(api, 'post')
  const gateway = vi.spyOn(globalThis, 'fetch')
  await renderPlayground('catalog-image', {
    id: 'site-photo',
    title: 'Site photo',
    model: 'catalog-image',
    mode: 'image',
    prompt: 'Keep my supplied background untouched.',
    parameters: { imageTask: 'edit', imageCount: 2, quality: 'low' },
  })
  expect(
    await screen.findByDisplayValue('Keep my supplied background untouched.')
  ).toBeVisible()
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: 'API Key' })).toHaveTextContent(
      'Alternative key'
    )
  )
  await chooseWorkspaceOption(userEvent.setup(), 'API Key', 'Test key')
  expect(await screen.findByRole('button', { name: '2 image(s)' })).toHaveClass(
    'is-active'
  )
  expect(screen.queryByText(/Add reference materials first/)).toBeNull()
  expect(screen.getByRole('button', { name: /^Generate/ })).toBeEnabled()
  expect(reveal).not.toHaveBeenCalled()
  expect(gateway).not.toHaveBeenCalled()
})

it.each([1, 10])('does not offer preset creation to role %s', async (role) => {
  useAuthStore.getState().auth.setUser({ id: 2, username: 'viewer', role })
  await renderPlayground('site-image', undefined, ['site-image'], undefined, {
    hasKeys: false,
    editPreset: true,
  })
  expect(
    await screen.findByRole('combobox', { name: 'Select model' })
  ).toBeDisabled()
  expect(
    screen.queryByRole('button', { name: 'Save as preset' })
  ).not.toBeInTheDocument()
  expect(screen.queryByRole('combobox', { name: 'Preset model' })).toBeNull()
  expect(
    vi.mocked(api.get).mock.calls.filter(([url]) => url === '/api/user/models')
  ).toHaveLength(0)
})

it('captures only enabled chat overrides and an explicitly supplied prompt, never chat history, and retains an unsaved form on failure', async () => {
  const user = userEvent.setup()
  useAuthStore
    .getState()
    .auth.setUser({ id: 11, username: 'editor', role: 100 })
  saveMessages([
    {
      key: 'private',
      from: 'user',
      versions: [{ id: 'original', content: 'Not part of the template' }],
    },
  ])
  const write = vi
    .spyOn(api, 'post')
    .mockImplementation(async (_url, item) => ({
      data: { success: true, data: item },
    }))
  write.mockResolvedValueOnce({
    data: { success: false, message: 'Fixture write unavailable' },
  })
  await renderPlayground(
    'site-text',
    {
      id: 'source',
      title: 'Source',
      mode: 'chat',
      model: 'site-text',
      prompt: 'Initial draft',
      parameters: { seed: 0, temperature: 0.7, reasoning_effort: 'low' },
    },
    ['site-text'],
    { 'site-text': { fields: ['seed'], efforts: ['low'] } }
  )
  const input = await screen.findByRole('textbox', { name: 'Ask anything' })
  await waitFor(() => expect(input).toBeEnabled())
  await user.clear(input)
  await screen.findByText('Not part of the template')
  await user.click(screen.getByRole('button', { name: 'Save as preset' }))
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Save as preset' })
  )
  expect(dialog.getByLabelText('Prompt')).toHaveValue('')
  expect(dialog.queryByText('Not part of the template')).not.toBeInTheDocument()
  expect(dialog.getByRole('button', { name: 'Save draft' })).toBeDisabled()
  await user.type(dialog.getByLabelText('Prompt'), 'Public template text')
  await user.type(dialog.getByLabelText('Name'), 'Template')
  await user.type(dialog.getByLabelText('Tags'), 'Editing{Enter}')
  await user.click(dialog.getByRole('button', { name: 'Save draft' }))
  expect(await dialog.findByRole('alert')).toHaveTextContent(
    'Fixture write unavailable'
  )
  expect(dialog.getByLabelText('Name')).toHaveValue('Template')
  const captured = {
    id: expect.stringMatching(/^preset-/),
    title: 'Template',
    mode: 'chat',
    model: 'site-text',
    prompt: 'Public template text',
    category: '',
    description: '',
    tags: ['Editing'],
    featured: false,
    published: false,
    parameters: { temperature: 0.7, seed: 0, reasoning_effort: 'low' },
  }
  expect(write).toHaveBeenCalledWith('/api/option/creation-presets', captured)
  await user.click(dialog.getByRole('button', { name: 'Save draft' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(write.mock.calls).toEqual([write.mock.calls[0], write.mock.calls[0]])
  expect(input).toHaveValue('')
})

it.each([
  {
    mode: 'image',
    parameters: {
      imageTask: 'edit',
      imageSize: '1024x1536',
      quality: 'low',
      imageCount: 2,
      imageFormat: 'webp',
    },
    change: '1:1',
    expected: { imageSize: '1024x1024' },
  },
  {
    mode: 'video',
    parameters: {
      videoTask: 'i2v',
      resolution: '1080p',
      aspectRatio: '9:16',
      duration: 9,
      nativeAudio: false,
      cameraFixed: true,
    },
    change: '480p',
    expected: { resolution: '480p' },
  },
  {
    mode: 'audio',
    parameters: {
      voice: 'nova',
      audioFormat: 'opus',
      speed: 1.5,
      instructions: 'Speak softly.',
    },
    change: 'WAV',
    expected: { audioFormat: 'wav' },
  },
] as const)(
  'captures edited $mode controls without a billing key or any reference assets',
  async (studio) => {
    const user = userEvent.setup()
    useAuthStore
      .getState()
      .auth.setUser({ id: 11, username: 'editor', role: 100 })
    const write = vi
      .spyOn(api, 'post')
      .mockImplementation(async (_url, item) => ({
        data: { success: true, data: item },
      }))
    const gateway = vi.spyOn(globalThis, 'fetch')
    const model = `site-${studio.mode}`
    await renderPlayground(
      model,
      {
        id: 'source',
        title: 'Source',
        model,
        prompt: 'Editable',
        mode: studio.mode,
        parameters: studio.parameters,
      } as CreationPreset,
      [model],
      undefined,
      { hasKeys: false }
    )
    const composer = await screen.findByDisplayValue('Editable')
    await user.type(composer, ' workspace prompt')
    expect(composer).toHaveFocus()
    if (studio.mode === 'image') {
      const ratioPicker = await screen.findByRole('combobox', {
        name: 'Aspect ratio',
      })
      await user.click(ratioPicker)
      await user.click(
        await screen.findByRole('option', { name: studio.change })
      )
    } else {
      const setting = await screen.findByRole('button', { name: studio.change })
      await user.click(setting)
    }
    if (studio.mode === 'image') {
      await user.click(screen.getByRole('button', { name: 'Add image URL' }))
      await user.type(
        screen.getByPlaceholderText('Paste image URL and press Enter'),
        'https://private.example.test/reference.png{Enter}'
      )
    } else if (studio.mode === 'video') {
      await user.click(screen.getByRole('button', { name: '添加参考素材' }))
      await user.type(
        screen.getByPlaceholderText('粘贴图片链接后回车'),
        'https://private.example.test/reference.png{Enter}'
      )
    }
    expect(screen.getByRole('button', { name: /^Generate/ })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Save as preset' }))
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Save as preset' })
    )
    expect(dialog.getByLabelText('Prompt')).toHaveValue(
      'Editable workspace prompt'
    )
    const published = dialog.getByRole('checkbox', { name: 'Published' })
    expect(published).not.toBeChecked()
    await user.type(dialog.getByLabelText('Name'), 'Reusable setup')
    await user.click(published)
    await user.click(dialog.getByRole('button', { name: 'Publish preset' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(write.mock.calls).toEqual([
      [
        '/api/option/creation-presets',
        {
          id: expect.stringMatching(/^preset-/),
          mode: studio.mode,
          model,
          title: 'Reusable setup',
          category: '',
          description: '',
          prompt: 'Editable workspace prompt',
          featured: false,
          published: true,
          parameters: { ...studio.parameters, ...studio.expected },
        },
      ],
    ])
    expect(gateway).not.toHaveBeenCalled()
  }
)

it('opens the requested catalog model with an auto-selected key and uses the owner-approved key only on explicit generation', async () => {
  const user = userEvent.setup()
  const reveal = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { key: 'fixture-generation-value' } },
  })
  const gateway = vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify({ data: [] })))
  vi.stubGlobal('fetch', gateway)
  await renderPlayground('selected-catalog-entry')
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: 'API Key' })).toHaveTextContent(
      'Alternative key'
    )
  )
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: 'Select model' })).toHaveValue(
      'selected-catalog-entry'
    )
  )
  expect(reveal).not.toHaveBeenCalled()
  expect(gateway).not.toHaveBeenCalled()
  expect(screen.queryByRole('combobox', { name: 'Group' })).toBeNull()
  expect(screen.queryByText(/^~\$/)).toBeNull()
  await user.type(screen.getByRole('textbox'), 'My opt-in test prompt.')
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  expect(reveal).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: /Generate/ }))
  await waitFor(() =>
    expect(gateway).toHaveBeenCalledWith(
      '/v1/images/generations',
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        headers: expect.objectContaining({
          Authorization: 'Bearer sk-fixture-generation-value',
        }),
        body: expect.stringContaining('selected-catalog-entry'),
      })
    )
  )
  expect(reveal).toHaveBeenCalledWith('/api/token/42/key')
})

it('auto-selects the most recently used compatible key without revealing it and respects manual clearing', async () => {
  const user = userEvent.setup()
  const reveal = vi.spyOn(api, 'post')
  useAuthStore.getState().auth.setUser({
    id: 37,
    username: 'recent-user',
    role: 1,
    group: 'default',
  })
  localStorage.setItem(
    'playground.recentBillingKeys:37',
    JSON.stringify({ 42: 9999 })
  )
  await renderPlayground('selected-catalog-entry')
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: 'API Key' })).toHaveTextContent(
      'Test key'
    )
  )
  expect(reveal).not.toHaveBeenCalled()

  await user.click(screen.getByRole('combobox', { name: 'API Key' }))
  await user.click(
    await screen.findByRole('option', { name: 'Clear selection' })
  )
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: 'API Key' })).toHaveTextContent(
      'Select an API key'
    )
  )
  expect(screen.getByRole('combobox', { name: 'Select model' })).toBeDisabled()
  expect(reveal).not.toHaveBeenCalled()
})

it('does not submit a generation when the owner key lookup is rejected', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: false, message: 'Fixture key unavailable' },
  })
  const gateway = vi.fn()
  vi.stubGlobal('fetch', gateway)
  await renderPlayground('selected-catalog-entry')
  await user.type(await screen.findByRole('textbox'), 'An explicit request.')
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  await user.click(await screen.findByRole('button', { name: /Generate/ }))
  expect(
    (await screen.findAllByText(/Fixture key unavailable/))[0]
  ).toBeVisible()
  expect(gateway).not.toHaveBeenCalled()
})

it('drops the old key’s model and media controls, preserves the draft, and never substitutes another available model', async () => {
  const user = userEvent.setup()
  const post = vi.spyOn(api, 'post')
  await renderPlayground(
    'restricted-image',
    undefined,
    ['restricted-image'],
    undefined,
    { group: 'research', inheritsGroup: true }
  )
  const keys = screen.getByRole('combobox', { name: 'API Key' })
  expect(screen.queryByRole('status', { name: 'Billing group' })).toBeNull()
  const model = screen.getByRole('combobox', { name: 'Select model' })
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  await waitFor(() => expect(model).toHaveValue('restricted-image'))
  await user.type(screen.getByRole('textbox'), 'My unsent image description')
  await user.click(screen.getByRole('button', { name: '4 image(s)' }))
  expect(screen.queryByRole('status', { name: 'Billing group' })).toBeNull()
  expect(keys).toHaveTextContent('Test key')
  expect(keys).toHaveTextContent('research')
  await chooseWorkspaceOption(user, 'API Key', 'VIP key')
  expect(screen.queryByRole('status', { name: 'Billing group' })).toBeNull()
  expect(keys).toHaveTextContent('VIP key')
  expect(keys).toHaveTextContent('vip')
  await screen.findByText(
    'Requested model is unavailable in this group: restricted-image'
  )
  expect(keys).toHaveFocus()
  expect(screen.getByRole('combobox', { name: 'Select model' })).toBe(model)
  expect(model).toHaveValue('')
  await user.click(model)
  expect(screen.queryByRole('option', { name: 'restricted-image' })).toBeNull()
  expect(
    await screen.findByRole('option', { name: 'first-catalog-entry' })
  ).toBeVisible()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('button', { name: '4 image(s)' })).toBeNull()
  expect(screen.getByRole('button', { name: /^Generate/ })).toBeDisabled()
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  expect(await screen.findByRole('button', { name: '1 image(s)' })).toHaveClass(
    'is-active'
  )
  expect(screen.getByRole('textbox')).toHaveValue('My unsent image description')
  expect(post).not.toHaveBeenCalled()
})

it('never silently replaces a requested model not granted to the selected group', async () => {
  await renderPlayground('denied-media', undefined, ['first-catalog-entry'])
  await chooseWorkspaceOption(userEvent.setup(), 'API Key', 'Test key')
  expect(
    await screen.findByText(
      'Requested model is unavailable in this group: denied-media'
    )
  ).toBeVisible()
  expect(screen.getByRole('button', { name: /^Generate/ })).toBeDisabled()
})

it('excludes non-reasoning-generation models from chat model selectors and blocks direct use', async () => {
  const user = userEvent.setup()
  const post = vi.spyOn(api, 'post')
  await renderPlayground(
    'seedream-5.5',
    undefined,
    [
      'seedream-5.5',
      'listed-chat',
      'unlisted-chat',
      'unconfigured-model',
      'embed-model',
    ],
    undefined,
    {
      unlistedModels: ['unlisted-chat'],
      extraPricing: [
        {
          model_name: 'seedream-5.5',
          tags: '@mr:catalog:v1=image',
          supported_endpoint_types: ['openai', 'image-generation'],
          enable_groups: ['default'],
        },
        {
          model_name: 'unconfigured-model',
          supported_endpoint_types: [],
          enable_groups: ['default'],
        },
        {
          model_name: 'embed-model',
          supported_endpoint_types: ['embedding'],
          enable_groups: ['default'],
        },
      ],
    },
    'chat'
  )
  const model = screen.getByRole('combobox', { name: 'Select model' })
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: 'API Key' })).toHaveTextContent(
      'Alternative key'
    )
  )
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  expect(
    await screen.findByText(
      'Model seedream-5.5 does not support reasoning generation and cannot be used in Text Chat.'
    )
  ).toBeVisible()
  expect(screen.queryByRole('textbox', { name: 'Ask anything' })).toBeNull()
  const chatShell = screen
    .getByRole('region', { name: 'Billing' })
    .closest('.pg-chat-shell') as HTMLElement
  await user.click(
    within(chatShell).getByRole('button', { name: 'Switch to listed-chat' })
  )
  expect(
    await screen.findByRole('textbox', { name: 'Ask anything' })
  ).toBeVisible()
  await waitFor(() => expect(model).toBeEnabled())
  expect(model).toHaveValue('listed-chat')
  await user.click(model)
  expect(
    screen.queryByRole('option', { name: 'first-catalog-entry' })
  ).toBeNull()
  expect(screen.queryByRole('option', { name: 'seedream-5.5' })).toBeNull()
  expect(screen.queryByRole('option', { name: 'unlisted-chat' })).toBeNull()
  expect(
    screen.queryByRole('option', { name: 'unconfigured-model' })
  ).toBeNull()
  expect(screen.queryByRole('option', { name: 'embed-model' })).toBeNull()
  expect(
    await screen.findByRole('option', { name: 'listed-chat' })
  ).toBeVisible()
  await user.keyboard('{Escape}')
  await user.click(screen.getByRole('combobox', { name: 'Switch model' }))
  expect(screen.queryByRole('option', { name: 'seedream-5.5' })).toBeNull()
  expect(screen.queryByRole('option', { name: 'embed-model' })).toBeNull()
  expect(
    await screen.findByRole('option', { name: 'listed-chat' })
  ).toBeVisible()
  expect(post).not.toHaveBeenCalled()
})

it('lets an administrator choose a model to author a preset without granting generation access', async () => {
  const user = userEvent.setup()
  useAuthStore
    .getState()
    .auth.setUser({ id: 11, username: 'editor', role: 100 })
  const write = vi.spyOn(api, 'post')
  await renderPlayground(
    'catalog-image',
    undefined,
    ['first-catalog-entry', 'catalog-image'],
    undefined,
    { hasKeys: false, editPreset: true }
  )
  await chooseWorkspaceOption(user, 'Preset model', 'first-catalog-entry')
  await chooseWorkspaceOption(user, 'Preset model', 'catalog-image')
  expect(api.get).toHaveBeenCalledWith('/api/user/models', {
    params: {
      group: '',
      include_chat_controls: true,
      billing_key_id: undefined,
    },
  })
  expect(screen.getByRole('button', { name: 'Save as preset' })).toBeEnabled()
  expect(screen.getByRole('button', { name: /^Generate/ })).toBeDisabled()
  expect(screen.queryByRole('status', { name: 'Billing group' })).toBeNull()
  const create = screen.getByRole<HTMLAnchorElement>('link', {
    name: 'Create an API key',
  })
  const destination = new URL(create.href)
  expect(
    JSON.parse(destination.searchParams.get('playground') ?? 'null')
  ).toEqual({
    mode: 'image',
    model: 'catalog-image',
    editPreset: true,
  })
  expect(write).not.toHaveBeenCalled()
})

it('keeps the media key picker and selected model when key verification does not confirm the requested model', async () => {
  const user = userEvent.setup()
  const send = vi.spyOn(api, 'post')
  await renderPlayground(
    'protected-image',
    undefined,
    ['protected-image', 'first-catalog-entry'],
    undefined,
    { models: ['first-catalog-entry'] }
  )
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  expect(
    await screen.findByText(
      /Requested model is unavailable in this group: protected-image/
    )
  ).toBeVisible()
  expect(screen.getByRole('combobox', { name: 'API Key' })).toBeEnabled()
  await user.click(screen.getByRole('combobox', { name: 'API Key' }))
  expect(
    await screen.findByRole('option', { name: 'Alternative key' })
  ).toBeVisible()
  await user.keyboard('{Escape}')
  expect(screen.getByRole('button', { name: /^Generate/ })).toBeDisabled()
  expect(send).not.toHaveBeenCalled()
})

it('embeds the confirmed billing group inside the API key selector across all four modes without a standalone group row', async () => {
  const user = userEvent.setup()
  await renderPlayground(
    'scope-fixture',
    undefined,
    ['scope-fixture'],
    undefined,
    {
      group: 'research',
      inheritsGroup: true,
    }
  )
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  const modes = within(screen.getByRole('group', { name: 'Mode' }))
  for (const mode of [
    'Text Chat',
    'Image Generation',
    'Video Generation',
    'Audio Generation',
  ]) {
    await user.click(modes.getByRole('button', { name: mode }))
    const billing = screen.getByRole('region', { name: 'Billing' })
    expect(screen.queryByRole('status', { name: 'Billing group' })).toBeNull()
    const keyTrigger = within(billing).getByRole('combobox', {
      name: 'API Key',
    })
    await waitFor(() => expect(keyTrigger).toHaveTextContent('research'))
    expect(keyTrigger).toHaveTextContent('Test key')
    expect(
      within(billing).getByRole('combobox', { name: 'Select model' })
    ).toBeVisible()
  }
})

it.each([null, 7])(
  'blocks explicit chat billing on absent or mismatched key confirmation (%s) without changing the draft or billing identity',
  async (echo) => {
    const user = userEvent.setup()
    const send = vi.spyOn(api, 'post')
    await renderPlayground(
      'requested',
      {
        id: 'test',
        mode: 'chat',
        title: 'Test',
        prompt: 'Keep this',
        model: 'requested',
      },
      ['requested', 'different'],
      undefined,
      { echo }
    )
    await chooseWorkspaceOption(user, 'API Key', 'Test key')
    const chatShell = screen
      .getByRole('region', { name: 'Billing' })
      .closest('.pg-chat-shell') as HTMLElement
    expect(
      await within(chatShell).findByText('Failed to load models')
    ).toBeVisible()
    expect(screen.queryByRole('textbox', { name: 'Ask anything' })).toBeNull()
    expect(screen.getByRole('combobox', { name: 'API Key' })).toHaveTextContent(
      'Test key'
    )
    expect(screen.queryByRole('status', { name: 'Billing group' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull()
    await user.click(screen.getByRole('combobox', { name: 'API Key' }))
    expect(
      screen.queryByRole('option', { name: 'Expired at epoch' })
    ).toBeNull()
    await user.click(screen.getByRole('option', { name: 'Clear selection' }))
    expect(
      await screen.findByText(
        'Select an API key to load available models and start chatting.'
      )
    ).toBeVisible()
    expect(send).not.toHaveBeenCalled()
  }
)

it.each([true, false])(
  'charges the explicitly selected chat key and never falls back to the account (stream=%s)',
  async (stream) => {
    const user = userEvent.setup()
    useAuthStore.getState().auth.setUser({
      id: 37,
      username: 'billing-fixture',
      role: 1,
      group: 'default',
    })
    saveConfig({ stream })
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'billing-fixture-only' } },
    })
    const gateway = vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify({ choices: [{ message: { content: 'ok' } }] })
        )
      )
    vi.stubGlobal('fetch', gateway)
    const open = vi.spyOn(XMLHttpRequest.prototype, 'open')
    const header = vi.spyOn(XMLHttpRequest.prototype, 'setRequestHeader')
    const send = vi
      .spyOn(XMLHttpRequest.prototype, 'send')
      .mockImplementation(() => undefined)
    await renderPlayground(
      'site-text',
      {
        id: 'billing',
        title: 'Billing test',
        mode: 'chat',
        model: 'site-text',
        prompt: 'Draft only',
      },
      ['site-text'],
      undefined,
      {
        group: 'auto',
        alias: 'public-match-name',
        controls: {
          'site-text': {
            fields: [],
            efforts: ['low', 'high'],
            default_effort: 'low',
          },
        },
      }
    )
    expect(
      screen.queryByRole('combobox', { name: 'Thinking level' })
    ).toBeNull()
    await chooseWorkspaceOption(user, 'API Key', 'Test key')
    expect(post).not.toHaveBeenCalled()
    await chooseWorkspaceOption(user, 'Thinking level', 'High')
    await user.click(screen.getByRole('button', { name: 'Request preview' }))
    const preview = JSON.parse(
      screen.getByText(/"site-text"/, { selector: 'code' }).textContent ??
        'null'
    )
    expect(preview).not.toHaveProperty('group')
    expect(screen.queryByRole('status', { name: 'Billing group' })).toBeNull()
    expect(screen.getByRole('combobox', { name: 'API Key' })).toHaveTextContent(
      'auto'
    )
    expect(preview).toEqual({
      model: 'site-text',
      messages: [
        {
          role: 'system',
          content: buildFileOutputSystemInstruction('auto'),
        },
        { role: 'user', content: 'Draft only' },
      ],
      stream,
      reasoning_effort: 'high',
    })
    await user.click(screen.getByRole('button', { name: /^Send/ }))
    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/token/42/key'))
    if (stream) {
      await waitFor(() => expect(send).toHaveBeenCalled())
      expect(
        open.mock.calls.some((call) => call[1] === '/v1/chat/completions')
      ).toBe(true)
      expect(header).toHaveBeenCalledWith(
        'Authorization',
        'Bearer sk-billing-fixture-only'
      )
      expect(JSON.parse(String(send.mock.calls[0][0]))).toEqual(preview)
    } else {
      await waitFor(() =>
        expect(gateway).toHaveBeenCalledWith(
          '/v1/chat/completions',
          expect.objectContaining({
            body: JSON.stringify(preview),
            headers: expect.objectContaining({
              Authorization: 'Bearer sk-billing-fixture-only',
            }),
          })
        )
      )
    }
    expect(post).toHaveBeenCalledTimes(1)
  }
)

it('prefills a published chat prompt as an editable draft, selects its exact model, and does not send it', async () => {
  const post = vi.spyOn(api, 'post')
  const preset: CreationPreset = {
    id: 'editor',
    title: 'Summary',
    mode: 'chat',
    model: 'site-text',
    prompt: 'Keep this wording.',
    parameters: { temperature: 0.4, max_tokens: 30 },
  }
  await renderPlayground(preset.model, preset, ['other', preset.model])
  expect(await screen.findByDisplayValue(preset.prompt)).toBeVisible()
  await waitFor(() =>
    expect(screen.getByDisplayValue(preset.prompt)).toBeEnabled()
  )
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: 'API Key' })).toHaveTextContent(
      'Alternative key'
    )
  )
  expect(screen.getByRole('combobox', { name: 'Select model' })).toHaveValue(
    preset.model
  )
  expect(post).not.toHaveBeenCalled()
})

it.each([true, false])(
  'posts the exact JSON preview, including the edited draft and explicit overrides (stream=%s)',
  async (stream) => {
    const user = userEvent.setup()
    useAuthStore
      .getState()
      .auth.setUser({ id: 38, username: 'local-fixture', role: 1 })
    useAuthStore.setState((state) => ({
      auth: {
        ...state.auth,
        accessToken: 'fixture-only',
        accessExpiresAt: Math.floor(Date.now() / 1000) + 3600,
      },
    }))
    saveConfig({ stream })
    const network = vi
      .spyOn(XMLHttpRequest.prototype, 'send')
      .mockImplementation(() => undefined)
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'fixture-explicit-key' } },
    })
    const transport = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Fixture answer' } }],
        })
      )
    )
    vi.stubGlobal('fetch', transport)
    const preset: CreationPreset = {
      id: 'editor',
      title: 'Edit',
      mode: 'chat',
      model: 'site-text',
      prompt: 'Draft',
      parameters: { reasoning_effort: 'low', seed: 0 },
    }
    await renderPlayground(preset.model, preset, [preset.model], {
      'site-text': {
        fields: ['max_tokens'],
        efforts: ['low', 'medium'],
        default_effort: 'medium',
      },
    })
    await chooseWorkspaceOption(user, 'API Key', 'Test key')
    const input = await screen.findByRole('textbox', { name: 'Ask anything' })
    await waitFor(() => expect(input).toBeEnabled())
    await user.type(input, ' updated')
    await user.click(screen.getByRole('button', { name: 'Parameters' }))
    const maxTokens = screen.getByRole('spinbutton', { name: 'Max Tokens' })
    expect(maxTokens).toBeDisabled()
    expect(
      screen.queryByRole('combobox', { name: 'Conversation history to send' })
    ).toBeNull()
    expect(
      screen.getByRole('spinbutton', { name: 'Temperature' })
    ).toBeDisabled()
    expect(screen.getByRole('spinbutton', { name: 'Seed' })).toHaveValue(0)
    expect(screen.getByRole('switch', { name: 'Enable Seed' })).toBeChecked()
    expect(
      screen.getByRole('combobox', { name: 'Thinking level' }).closest('form')
    ).not.toBeNull()
    await chooseWorkspaceOption(user, 'Thinking level', 'Medium')
    await user.click(screen.getByRole('switch', { name: 'Enable Max Tokens' }))
    await user.clear(maxTokens)
    await user.type(maxTokens, '64')
    await user.click(screen.getByRole('button', { name: 'Request preview' }))
    const preview = JSON.parse(
      screen.getByText(/"reasoning_effort"/, { selector: 'code' })
        .textContent ?? 'null'
    )
    expect(preview).toEqual({
      model: 'site-text',
      stream,
      messages: [
        {
          role: 'system',
          content: buildFileOutputSystemInstruction('auto'),
        },
        { role: 'user', content: 'Draft updated' },
      ],
      reasoning_effort: 'medium',
      seed: 0,
      max_tokens: 64,
    })
    await user.click(screen.getByRole('button', { name: /^Send/ }))
    if (stream) {
      await waitFor(() =>
        expect(network).toHaveBeenCalledWith(JSON.stringify(preview))
      )
    } else {
      await waitFor(() =>
        expect(transport).toHaveBeenCalledWith(
          '/v1/chat/completions',
          expect.objectContaining({ body: JSON.stringify(preview) })
        )
      )
    }
    expect(post).toHaveBeenCalledWith('/api/token/42/key')
  }
)

it('opens a fresh text chat with six opt-in overrides and preserves the draft and choices when the panel reopens', async () => {
  const user = userEvent.setup()
  const post = vi.spyOn(api, 'post').mockResolvedValue({})
  await renderPlayground(
    'site-text',
    undefined,
    ['site-text'],
    undefined,
    undefined,
    'chat'
  )
  expect(
    await screen.findByRole('button', { name: 'Parameters', expanded: false })
  ).toBeEnabled()
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  const composer = await screen.findByRole('textbox', { name: 'Ask anything' })
  await user.type(composer, 'Keep this draft')
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /^Send/ })).toBeEnabled()
  )
  const toggle = screen.getByRole('button', { name: 'Parameters' })
  toggle.focus()
  await user.keyboard('{Enter}')
  const panel = within(
    screen.getByRole('complementary', { name: 'Parameters' })
  )
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  expect(panel.getAllByRole('switch')).toHaveLength(6)
  for (const name of [
    'Temperature',
    'Top P',
    'Frequency Penalty',
    'Presence Penalty',
    'Max Tokens',
    'Seed',
  ]) {
    const control = panel.getByRole('switch', { name: `Enable ${name}` })
    expect(control).not.toBeChecked()
    expect(control).toBeEnabled()
    expect(panel.getByRole('spinbutton', { name })).toBeDisabled()
  }
  await user.click(panel.getByRole('switch', { name: 'Enable Seed' }))
  const seed = panel.getByRole('spinbutton', { name: 'Seed' })
  await user.clear(seed)
  await user.type(seed, '17')
  await user.click(panel.getByRole('button', { name: 'Close' }))
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByRole('complementary', { name: 'Parameters' })).toBeNull()
  await user.click(toggle)
  const reopened = within(
    screen.getByRole('complementary', { name: 'Parameters' })
  )
  expect(reopened.getByRole('switch', { name: 'Enable Seed' })).toBeChecked()
  expect(reopened.getByRole('spinbutton', { name: 'Seed' })).toHaveValue(17)
  expect(composer).toHaveValue('Keep this draft')
  expect(post).not.toHaveBeenCalled()
})

it('shows the parameters toggle and panel only in text mode, without generating a request', async () => {
  const send = vi.spyOn(api, 'post')
  const user = userEvent.setup()
  await renderPlayground()

  expect(
    await screen.findByRole('button', {
      name: 'Video Generation',
      pressed: true,
    })
  ).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Parameters' })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Text Chat' }))
  await user.click(await screen.findByRole('button', { name: 'Parameters' }))
  expect(
    screen.getByRole('complementary', { name: 'Parameters' })
  ).toBeVisible()
  for (const mode of [
    'Image Generation',
    'Video Generation',
    'Audio Generation',
  ]) {
    await user.click(screen.getByRole('button', { name: mode }))
    expect(
      screen.getByRole('button', { name: mode, pressed: true })
    ).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Parameters' })).toBeNull()
    expect(
      screen.queryByRole('complementary', { name: 'Parameters' })
    ).toBeNull()
  }
  expect(send).not.toHaveBeenCalled()
})

it('guides a keyless user to create their own key and hides the composer', async () => {
  const user = userEvent.setup()
  const post = vi.spyOn(api, 'post')
  const fetch = vi.spyOn(globalThis, 'fetch')
  await renderPlayground()
  for (const [label, mode] of [
    ['Video Generation', 'video'],
    ['Image Generation', 'image'],
    ['Audio Generation', 'audio'],
    ['Text Chat', 'chat'],
  ]) {
    await user.click(await screen.findByRole('button', { name: label }))
    const billing = within(screen.getByRole('region', { name: 'Billing' }))
    const create = await billing.findByRole('link', {
      name: 'Create an API key',
    })
    const destination = new URL((create as HTMLAnchorElement).href)
    expect(destination.pathname).toBe('/keys')
    expect(destination.searchParams.get('action')).toBe('create')
    expect(
      JSON.parse(destination.searchParams.get('playground') ?? 'null')
    ).toEqual({ mode })
    const model = billing.getByRole('combobox', { name: 'Select model' })
    expect(model).toBeDisabled()
    expect(model).toHaveAttribute('placeholder', 'Select an API key first')
  }
  expect(screen.queryByRole('textbox', { name: 'Ask anything' })).toBeNull()
  expect(
    screen.getByText(
      'No usable API key yet. Create your first API key to start chatting.'
    )
  ).toBeVisible()
  expect(
    screen.getAllByRole('link', { name: 'Create an API key' })
  ).toHaveLength(2)
  expect(post).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it.each([false, true])(
  'preserves the intended model or preset through key creation (preset %s)',
  async (fromPreset) => {
    const model = 'catalog-image'
    const preset: CreationPreset | undefined = fromPreset
      ? {
          id: 'site-photo',
          title: 'Site photo',
          mode: 'image',
          model,
          prompt: 'Portrait',
        }
      : undefined
    await renderPlayground(model, preset, [model], undefined, {
      hasKeys: false,
    })
    const billing = within(screen.getByRole('region', { name: 'Billing' }))
    const create = await billing.findByRole('link', {
      name: 'Create an API key',
    })
    const destination = new URL((create as HTMLAnchorElement).href)
    expect(
      JSON.parse(destination.searchParams.get('playground') ?? 'null')
    ).toEqual(
      fromPreset
        ? { preset: 'site-photo', group: 'default' }
        : { mode: 'image', model }
    )
    expect(
      billing.getByRole('combobox', { name: 'Select model' })
    ).toBeDisabled()
    expect(
      billing.getByRole('combobox', { name: 'Select model' })
    ).toHaveAttribute('placeholder', model)
    expect(screen.getByRole('button', { name: 'Generate' })).toBeDisabled()
  }
)

it('reopens the signed-in user’s conversation instead of covering it with the video workspace', async () => {
  useAuthStore
    .getState()
    .auth.setUser({ id: 37, username: 'returning-user', role: 1 })
  saveMessages([
    {
      key: 'saved-message',
      from: 'user',
      versions: [
        { id: 'saved-version', content: 'Continue this conversation' },
      ],
    },
  ])
  await renderPlayground()

  expect(await screen.findByText('Continue this conversation')).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Text Chat', pressed: true })
  ).toBeVisible()
})

it('orders top mode tabs as Text Chat, Image Generation, Video Generation, Audio Generation', async () => {
  await renderPlayground()
  const modes = within(await screen.findByRole('group', { name: 'Mode' }))
  const labels = modes
    .getAllByRole('button')
    .map((button) => button.textContent?.trim())
  expect(labels).toEqual([
    'Text Chat',
    'Image Generation',
    'Video Generation',
    'Audio Generation',
  ])
})

it('syncs the composer and topbar model selectors, displays Details after Model, and places current group pricing left of Send', async () => {
  const user = userEvent.setup()
  await renderPlayground(
    'alpha-chat',
    undefined,
    ['alpha-chat', 'beta-chat'],
    undefined,
    { priced: true },
    'chat'
  )

  const billing = screen.getByRole('region', { name: 'Billing' })
  const keyTrigger = within(billing).getByRole('combobox', { name: 'API Key' })
  await waitFor(() => expect(keyTrigger).toBeEnabled())
  await user.click(keyTrigger)
  const testKeyOption = await screen.findByRole('option', { name: 'Test key' })
  expect(testKeyOption).toHaveTextContent('default')
  const vipOption = screen.getByRole('option', { name: 'VIP key' })
  expect(vipOption).toHaveTextContent('vip')
  await user.click(testKeyOption)

  const topbarModel = within(billing).getByRole('combobox', {
    name: 'Select model',
  })
  await waitFor(() => expect(topbarModel).toHaveValue('alpha-chat'))

  const leftGroup = billing.querySelector('.pg-chat-bar-left')
  const rightGroup = billing.querySelector('.pg-chat-bar-right')
  const details = within(leftGroup as HTMLElement).getByRole('button', {
    name: 'Details',
  })
  expect(
    topbarModel.compareDocumentPosition(details) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
  expect(
    within(rightGroup as HTMLElement).queryByRole('button', { name: 'Details' })
  ).toBeNull()

  const form = await screen.findByRole('form', { name: 'Text Chat' })
  const priceReadout = await within(form).findByLabelText('Reference price')
  const sendButton = within(form).getByRole('button', { name: 'Send' })
  expect(priceReadout).toHaveTextContent(
    /Input [¥￥]28 · Output [¥￥]56 \/ 1M token/
  )
  expect(
    priceReadout.compareDocumentPosition(sendButton) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()

  const composerModel = within(form).getByRole('combobox', {
    name: 'Switch model',
  })
  expect(composerModel).toHaveValue('alpha-chat')
  await user.click(composerModel)
  await user.click(await screen.findByRole('option', { name: 'beta-chat' }))
  await waitFor(() => expect(topbarModel).toHaveValue('beta-chat'))
  expect(screen.getByRole('combobox', { name: 'Switch model' })).toHaveValue(
    'beta-chat'
  )

  await user.click(topbarModel)
  await user.click(await screen.findByRole('option', { name: 'alpha-chat' }))
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: 'Switch model' })).toHaveValue(
      'alpha-chat'
    )
  )
})

it.each([true, false])(
  'stops an oversized current turn before key lookup without losing the input (stream=%s)',
  async (stream) => {
    const user = userEvent.setup()
    saveConfig({ stream })
    const name = 'preset-text'
    const prompt = '文'.repeat(5000)
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'stub' } },
    })
    const gateway = vi.fn().mockResolvedValue(Response.json({ choices: [] }))
    vi.stubGlobal('fetch', gateway)
    const send = vi
      .spyOn(XMLHttpRequest.prototype, 'send')
      .mockImplementation(() => undefined)
    await renderPlayground(
      name,
      { id: 'large', title: 'Large input', mode: 'chat', model: name, prompt },
      [name],
      undefined,
      {
        extraPricing: [
          {
            model_name: name,
            enable_groups: ['default'],
            supported_endpoint_types: ['openai'],
            output_modalities: ['text'],
            context_length: 4096,
          },
        ],
      }
    )
    await chooseWorkspaceOption(user, 'API Key', 'Test key')
    expect(screen.getByRole('textbox', { name: 'Ask anything' })).toHaveValue(
      prompt
    )
    await user.click(screen.getByRole('button', { name: /^Send/ }))
    expect(post).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
    expect(gateway).not.toHaveBeenCalled()
    expect(
      await screen.findByText(/exceeds the model context window/i)
    ).toBeVisible()
    expect(screen.getByText(prompt)).toBeVisible()
  }
)

it.each([true, false])(
  'applies the selected model window and public summary to the actual Responses preset request and preview (stream=%s)',
  async (stream) => {
    const user = userEvent.setup()
    useAuthStore.getState().auth.setUser({
      id: 37,
      username: 'chat-fixture',
      role: 1,
      group: 'default',
    })
    saveConfig({ stream })
    saveMessages([
      {
        key: 'old',
        from: 'user',
        versions: [{ id: 'old', content: '文'.repeat(3500) }],
      },
      {
        key: 'answer',
        from: 'assistant',
        versions: [{ id: 'answer', content: 'Old reply' }],
      },
      {
        key: 'recent',
        from: 'user',
        versions: [{ id: 'recent', content: 'Recent' }],
      },
      {
        key: 'reply',
        from: 'assistant',
        versions: [{ id: 'reply', content: 'Recent reply' }],
      },
    ])
    const name = 'preset-text'
    const item = findBuiltinCreationPreset('tool-doc-qa')
    if (item?.mode !== 'chat') throw new Error('Missing document QA preset')
    const preset = stripCatalogItemToPreset(item, name)
    const contract: ModelContract = {
      version: 'v1',
      variants: [
        {
          category: 'text',
          protocol: 'responses',
          group: 'default',
          endpoints: ['openai-response'],
          capabilities: { efforts: ['medium'], default_effort: 'medium' },
        },
      ],
    }
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { key: 'stub' } },
    })
    const response = {
      output: [
        {
          type: 'reasoning',
          summary: [{ type: 'summary_text', text: 'Public summary' }],
        },
      ],
      output_text: 'Latest reply',
    }
    const gateway = vi.fn().mockResolvedValue(Response.json(response))
    vi.stubGlobal('fetch', gateway)
    const send = vi
      .spyOn(XMLHttpRequest.prototype, 'send')
      .mockImplementation(function (this: XMLHttpRequest) {
        Object.defineProperties(this, {
          status: { value: 200 },
          responseText: {
            value: `event: response.completed\ndata: ${JSON.stringify({ response })}\n\n`,
          },
        })
        this.dispatchEvent(new ProgressEvent('progress'))
      })
    await renderPlayground(name, preset, [name], undefined, {
      contracts: { [name]: contract },
      extraPricing: [
        {
          model_name: name,
          enable_groups: ['default'],
          context_length: 4096,
          model_contract: contract,
        },
      ],
    })
    await chooseWorkspaceOption(user, 'API Key', 'Test key')
    await user.click(screen.getByRole('button', { name: 'Request preview' }))
    const preview = JSON.parse(
      screen.getByText(/"preset-text"/, { selector: 'code' }).textContent ??
        'null'
    )
    expect(preview.input).toEqual([
      { role: 'user', content: expect.stringContaining('Old reply') },
      { role: 'assistant', content: expect.any(String) },
      { role: 'user', content: 'Recent' },
      { role: 'assistant', content: 'Recent reply' },
      { role: 'user', content: preset.prompt },
    ])
    expect(preview.reasoning).toEqual({ effort: 'medium', summary: 'auto' })
    await user.click(screen.getByRole('button', { name: /^Send/ }))
    expect(await screen.findByText('Latest reply')).toBeVisible()
    expect(screen.getByText('Public summary')).toBeVisible()
    if (stream) {
      expect(gateway).not.toHaveBeenCalled()
      expect(send).toHaveBeenCalledTimes(1)
      expect(send).toHaveBeenCalledWith(JSON.stringify(preview))
    } else {
      expect(send).not.toHaveBeenCalled()
      expect(gateway).toHaveBeenCalledTimes(1)
      expect(gateway).toHaveBeenCalledWith(
        '/v1/responses',
        expect.objectContaining({ body: JSON.stringify(preview) })
      )
    }
  }
)

it('preserves the authorized per-request Neon search and token controls in native previews and submissions', async () => {
  const user = userEvent.setup()
  useAuthStore.getState().auth.setUser({
    id: 37,
    username: 'billing-fixture',
    role: 1,
    group: 'default',
  })
  saveConfig({ stream: false })
  const name = 'gemini-4-neon-time'
  const contract: ModelContract = {
    version: 'v1',
    variants: [
      {
        group: 'fast',
        category: 'text',
        protocol: 'gemini',
        endpoints: ['gemini'],
        capabilities: {
          efforts: ['low', 'medium', 'high', 'xhigh'],
          default_effort: 'high',
        },
      },
    ],
  }
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { key: 'stub' } },
  })
  const gateway = vi
    .fn()
    .mockResolvedValue(
      Response.json({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] })
    )
  vi.stubGlobal('fetch', gateway)
  await renderPlayground(
    name,
    undefined,
    [name],
    undefined,
    {
      group: 'fast',
      contracts: { [name]: contract },
      controls: { [name]: { web_search: true, fields: ['max_tokens'] } },
      extraPricing: [
        {
          model_name: name,
          enable_groups: ['fast'],
          quota_type: 1,
          model_price: 0.05,
          model_contract: contract,
        },
      ],
    },
    'chat'
  )
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  const search = await screen.findByRole('button', { name: 'Online search' })
  await waitFor(() => expect(search).toBeEnabled())
  await user.click(search)
  await user.type(
    screen.getByRole('textbox', { name: 'Ask anything' }),
    'Latest news'
  )
  await user.click(screen.getByRole('button', { name: 'Parameters' }))
  await user.click(screen.getByRole('switch', { name: 'Enable Max Tokens' }))
  const max = screen.getByRole('spinbutton', { name: 'Max Tokens' })
  await user.clear(max)
  await user.type(max, '64')
  await user.click(screen.getByRole('button', { name: 'Request preview' }))
  const preview = JSON.parse(
    screen.getByText(/"maxOutputTokens"/, { selector: 'code' }).textContent ??
      'null'
  )
  expect(preview).toMatchObject({
    generationConfig: { maxOutputTokens: 64 },
    tools: [{ googleSearch: {} }],
  })
  await user.click(screen.getByRole('button', { name: /^Send/ }))
  await waitFor(() =>
    expect(gateway).toHaveBeenCalledWith(
      `/v1beta/models/${name}:generateContent`,
      expect.objectContaining({ body: JSON.stringify(preview) })
    )
  )
})

it('toggles real web_search_options in preview and live requests only when declared, resetting on model or key change', async () => {
  const user = userEvent.setup()
  useAuthStore.getState().auth.setUser({
    id: 37,
    username: 'billing-fixture',
    role: 1,
    group: 'default',
  })
  saveConfig({ stream: false })
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { key: 'fixture-web-key' } },
  })
  const gateway = vi
    .fn()
    .mockResolvedValue(
      new Response(
        JSON.stringify({ choices: [{ message: { content: 'Searched' } }] })
      )
    )
  vi.stubGlobal('fetch', gateway)

  await renderPlayground(
    'search-chat',
    undefined,
    ['search-chat', 'plain-chat'],
    {
      'search-chat': { web_search: true, fields: [] },
      'plain-chat': { web_search: false, fields: [] },
    },
    undefined,
    'chat'
  )

  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  const input = await screen.findByRole('textbox', { name: 'Ask anything' })
  const searchBtn = screen.getByRole('button', { name: 'Online search' })
  expect(searchBtn).toBeEnabled()
  expect(searchBtn).toHaveAttribute('aria-pressed', 'false')

  await user.click(searchBtn)
  expect(searchBtn).toHaveAttribute('aria-pressed', 'true')
  await user.type(input, 'Latest news')

  await user.click(screen.getByRole('button', { name: 'Request preview' }))
  const preview = JSON.parse(
    screen.getByText(/"search-chat"/, { selector: 'code' }).textContent ??
      'null'
  )
  expect(preview).toEqual({
    model: 'search-chat',
    messages: [
      {
        role: 'system',
        content: buildFileOutputSystemInstruction('auto'),
      },
      { role: 'user', content: 'Latest news' },
    ],
    stream: false,
    web_search_options: { search_context_size: 'medium' },
  })

  await user.click(screen.getByRole('button', { name: /^Send/ }))
  await waitFor(() =>
    expect(gateway).toHaveBeenCalledWith(
      '/v1/chat/completions',
      expect.objectContaining({
        body: JSON.stringify(preview),
      })
    )
  )
  expect(post).toHaveBeenCalledWith('/api/token/42/key')

  await chooseWorkspaceOption(user, 'Switch model', 'plain-chat')
  const disabledSearch = await screen.findByRole('button', {
    name: 'Online search',
  })
  expect(disabledSearch).toBeDisabled()
  expect(disabledSearch).toHaveAttribute('aria-pressed', 'false')
  const updatedPreview = JSON.parse(
    screen.getByText(/"plain-chat"/, { selector: 'code' }).textContent ?? 'null'
  )
  expect(updatedPreview).not.toHaveProperty('web_search_options')

  await chooseWorkspaceOption(user, 'Switch model', 'search-chat')
  const resetSearch = await screen.findByRole('button', {
    name: 'Online search',
  })
  expect(resetSearch).toBeEnabled()
  expect(resetSearch).toHaveAttribute('aria-pressed', 'false')
})

it('hides the chat composer for an unsupported model and lets the user switch to an allowed model without silent substitution', async () => {
  const user = userEvent.setup()
  const post = vi.spyOn(api, 'post')
  await renderPlayground(
    'restricted-chat',
    undefined,
    ['allowed-chat'],
    undefined,
    undefined,
    'chat'
  )

  expect(screen.queryByRole('textbox', { name: 'Ask anything' })).toBeNull()
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  expect(
    await screen.findByText(
      'Selected key (Test key) does not support model restricted-chat.'
    )
  ).toBeVisible()
  expect(screen.queryByRole('textbox', { name: 'Ask anything' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Switch API key' })).toBeVisible()
  expect(screen.getByRole('link', { name: 'Create an API key' })).toBeVisible()

  const chatShell = screen
    .getByRole('region', { name: 'Billing' })
    .closest('.pg-chat-shell') as HTMLElement
  await user.click(
    within(chatShell).getByRole('button', { name: 'Switch to allowed-chat' })
  )
  expect(
    await screen.findByRole('textbox', { name: 'Ask anything' })
  ).toBeVisible()
  expect(screen.getByRole('combobox', { name: 'Select model' })).toHaveValue(
    'allowed-chat'
  )
  expect(post).not.toHaveBeenCalled()
})

it('enables file/image attachment and defaults to auto file-output without showing a file-output selector', async () => {
  const user = userEvent.setup()
  await renderPlayground(
    'qwen4-max',
    undefined,
    ['qwen4-max'],
    undefined,
    undefined,
    'chat'
  )

  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  const input = await screen.findByRole('textbox', { name: 'Ask anything' })
  await waitFor(() => expect(input).toBeEnabled())

  expect(
    screen.getByRole('button', { name: 'Attach images or files' })
  ).toBeEnabled()
  expect(
    screen.queryByRole('combobox', { name: 'File output' })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Clear chat history' })
  ).not.toBeInTheDocument()

  await user.type(input, 'Generate sales report')
  await user.click(screen.getByRole('button', { name: 'Request preview' }))
  const preview = JSON.parse(
    screen.getByText(/"qwen4-max"/, { selector: 'code' }).textContent ?? 'null'
  )
  expect(preview.messages[0].role).toBe('system')
  expect(preview.messages[0].content).toContain('filename="<name>.<ext>"')
  expect(preview.messages[0].content).toContain(
    'Choose the most suitable file format'
  )
  expect(preview.messages[1]).toEqual({
    role: 'user',
    content: 'Generate sales report',
  })
})

it('lets users with existing keys create and auto-select a new API key inline from the dropdown without losing their draft', async () => {
  const user = userEvent.setup()
  await renderPlayground('selected-catalog-entry')

  const existingKeys = [
    {
      id: 42,
      name: 'Test key',
      status: 1,
      expired_time: -1,
      unlimited_quota: true,
      group: 'default',
    },
    {
      id: 43,
      name: 'VIP key',
      status: 1,
      expired_time: -1,
      unlimited_quota: true,
      group: 'vip',
    },
  ]
  const createdKey = {
    id: 99,
    name: 'Image Studio Key',
    status: 1,
    expired_time: -1,
    unlimited_quota: true,
    group: 'studio',
  }
  let keys = [...existingKeys]

  vi.spyOn(api, 'get').mockImplementation(async (url, options) => {
    if (url === '/api/token/auto_groups') {
      return { data: { success: true, data: { groups: [], max_count: 5 } } }
    }
    if (url.startsWith('/api/token/')) {
      return {
        data: { success: true, data: { items: keys, total: keys.length } },
      }
    }
    if (url === '/api/user/self/groups') {
      return {
        data: {
          success: true,
          data: {
            default: { desc: 'Default group', ratio: 1 },
            studio: { desc: 'Studio group', ratio: 1 },
          },
        },
      }
    }
    if (url === '/api/user/models') {
      const params = options?.params as Record<string, unknown> | undefined
      const billingKeyId = params?.billing_key_id
      if (billingKeyId === createdKey.id) {
        return {
          data: {
            success: true,
            group: 'studio',
            billing_key_id: createdKey.id,
            data: ['selected-catalog-entry'],
          },
        }
      }
      return {
        data: {
          success: true,
          group: 'default',
          data: ['selected-catalog-entry'],
          ...(billingKeyId ? { billing_key_id: billingKeyId } : {}),
        },
      }
    }
    if (url === '/api/status') {
      return { data: { success: true, data: { usd_exchange_rate: 7 } } }
    }
    if (url === '/api/pricing') {
      return {
        data: {
          success: true,
          vendors: [],
          data: [
            {
              model_name: 'selected-catalog-entry',
              input_modalities: ['image', 'text'],
              supported_endpoint_types: ['image-generation', 'image-edits'],
              output_modalities: ['image'],
              enable_groups: ['default', 'studio'],
            },
          ],
        },
      }
    }
    return { data: { success: true, data: [] } }
  })

  const post = vi.spyOn(api, 'post').mockImplementation(async (url) => {
    if (url === '/api/token/') {
      keys = [...existingKeys, createdKey]
      return { data: { success: true, data: { id: createdKey.id } } }
    }
    return { data: { success: false, message: 'Unexpected POST' } }
  })

  const promptBox = await screen.findByRole('textbox')
  await user.type(promptBox, 'Keep my image prompt intact')

  await user.click(screen.getByRole('combobox', { name: 'API Key' }))
  const options = await screen.findAllByRole('option')
  expect(options.at(-1)).toHaveAccessibleName('Create an API key')
  await user.click(options.at(-1) as HTMLElement)

  const dialog = await screen.findByRole('dialog', { name: 'Create API Key' })
  expect(dialog).toBeVisible()
  await user.click(within(dialog).getAllByRole('button', { name: 'Close' })[0])
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Create API Key' })
    ).not.toBeInTheDocument()
  )
  expect(promptBox).toHaveValue('Keep my image prompt intact')

  await user.click(screen.getByRole('combobox', { name: 'API Key' }))
  await user.click(
    await screen.findByRole('option', { name: 'Create an API key' })
  )
  const reopenedDialog = await screen.findByRole('dialog', {
    name: 'Create API Key',
  })
  const saveButton = within(reopenedDialog).getByRole('button', {
    name: 'Save changes',
  })
  await waitFor(() => expect(saveButton).toBeEnabled())
  const nameInput = within(reopenedDialog).getByRole('textbox', {
    name: /Name/i,
  })
  await user.type(nameInput, createdKey.name)
  await user.click(saveButton)

  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Create API Key' })
    ).not.toBeInTheDocument()
  )
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: 'API Key' })).toHaveTextContent(
      createdKey.name
    )
  )
  expect(screen.getByRole('combobox', { name: 'API Key' })).toHaveTextContent(
    'studio'
  )
  expect(screen.getByRole('textbox')).toHaveValue('Keep my image prompt intact')
  expect(screen.getByRole('button', { name: /^Generate/ })).toBeEnabled()
  expect(post).toHaveBeenCalledWith(
    '/api/token/',
    expect.objectContaining({ name: createdKey.name })
  )
})

it('offers inline key creation inside the media status notice when the selected key lacks the requested model', async () => {
  const user = userEvent.setup()
  await renderPlayground(
    'protected-image',
    undefined,
    ['protected-image', 'first-catalog-entry'],
    undefined,
    { models: ['first-catalog-entry'] }
  )
  await chooseWorkspaceOption(user, 'API Key', 'Test key')
  const notice = (
    await screen.findByText(
      /Requested model is unavailable in this group: protected-image/
    )
  ).closest('[role="status"]') as HTMLElement
  expect(notice).not.toBeNull()
  await user.click(
    within(notice).getByRole('button', { name: 'Create an API key' })
  )
  expect(
    await screen.findByRole('dialog', { name: 'Create API Key' })
  ).toBeVisible()
})

it('keeps an automatically picked image key pending until its own catalog authorizes the preset', async () => {
  const user = userEvent.setup()
  const reveal = vi.spyOn(api, 'post')
  const submit = vi.spyOn(globalThis, 'fetch')
  let release!: () => void
  const keyScopeReady = new Promise<void>((resolve) => {
    release = resolve
  })
  await renderPlayground(
    'catalog-image',
    {
      id: 'slow-image-edit',
      title: 'Image edit',
      model: 'catalog-image',
      mode: 'image',
      prompt: 'Studio backdrop prompt',
      parameters: { imageTask: 'edit', imageCount: 1 },
    },
    ['catalog-image'],
    undefined,
    { keyScopeReady }
  )
  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith(
      '/api/user/models',
      expect.objectContaining({
        params: expect.objectContaining({ billing_key_id: 45 }),
      })
    )
  )
  const picker = screen.getByRole('combobox', { name: 'API Key' })
  const generate = () => screen.getByRole('button', { name: /^Generate/ })
  try {
    expect(picker).toHaveAttribute('aria-busy', 'true')
    expect(picker).not.toHaveTextContent('Alternative key')
    expect(generate()).toBeDisabled()
    await user.click(generate())
  } finally {
    release()
  }
  await waitFor(() => expect(picker).toHaveTextContent('Alternative key'))
  expect(generate()).toBeEnabled()
  expect(reveal).not.toHaveBeenCalled()
  expect(submit).not.toHaveBeenCalled()
})

it('routes an imageTask edit preset to generations without references and to edits once a reference is added', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { key: 'preset-live-key' } },
  })
  const gateway = vi.fn().mockImplementation(
    async () =>
      new Response(
        JSON.stringify({
          data: [{ url: 'https://cdn.example.test/out.png' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
  )
  vi.stubGlobal('fetch', gateway)
  await renderPlayground('catalog-image', {
    id: 'tool-image-edit',
    title: 'Image edit',
    model: 'catalog-image',
    mode: 'image',
    prompt: 'Studio backdrop prompt',
    parameters: { imageTask: 'edit', quality: 'high', imageCount: 1 },
  })
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: 'API Key' })).toHaveTextContent(
      'Alternative key'
    )
  )
  const generateBtn = screen.getByRole('button', { name: /^Generate/ })
  expect(screen.queryByText(/Add reference materials first/)).toBeNull()
  expect(generateBtn).toBeEnabled()
  await user.click(generateBtn)
  await waitFor(() => expect(gateway).toHaveBeenCalledTimes(1))
  expect(gateway.mock.calls[0]?.[0]).toBe('/v1/images/generations')

  await user.click(screen.getByRole('button', { name: 'Add image URL' }))
  await user.type(
    screen.getByPlaceholderText('Paste image URL and press Enter'),
    'https://cdn.example.test/ref.png{Enter}'
  )
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /^Generate/ })).toBeEnabled()
  )
  await user.click(screen.getByRole('button', { name: /^Generate/ }))
  await waitFor(() => expect(gateway).toHaveBeenCalledTimes(2))
  expect(gateway.mock.calls[1]?.[0]).toBe('/v1/images/edits')
})

it('allows switching a video i2v preset to text-to-video to generate without a first frame', async () => {
  const user = userEvent.setup()
  await renderPlayground('site-video', {
    id: 'tool-video-i2v',
    title: 'First frame video',
    model: 'site-video',
    mode: 'video',
    prompt: 'Gentle camera glide through pines',
    parameters: { videoTask: 'i2v', resolution: '1080p', duration: 5 },
  })
  expect(
    await screen.findByText(
      '首尾帧模式请先添加首帧图片链接，或切换为「文生视频」模式直接生成。'
    )
  ).toBeVisible()
  expect(screen.getByRole('button', { name: /^Generate/ })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: '文生视频' }))
  expect(screen.getByRole('button', { name: /^Generate/ })).toBeEnabled()
})

it('shows the server group denial reason alongside retry when Playground fails to load models for a billing key', async () => {
  await renderPlayground('catalog-image', undefined, ['catalog-image'])
  const baseGet = vi.mocked(api.get).getMockImplementation()
  vi.mocked(api.get).mockImplementation(async (url, options) => {
    if (
      url === '/api/user/models' &&
      (options?.params as Record<string, unknown> | undefined)
        ?.billing_key_id != null
    ) {
      return {
        data: {
          success: false,
          message_key: 'Group {{group}} is unavailable or unauthorized',
          message_params: { group: '测试' },
          message: 'Group 测试 is unavailable or unauthorized',
        },
      }
    }
    return baseGet ? baseGet(url, options) : { data: { success: true } }
  })
  await chooseWorkspaceOption(userEvent.setup(), 'API Key', 'Test key')
  expect(
    await screen.findByRole('button', { name: /Failed to load models/ })
  ).toBeVisible()
  expect(
    await screen.findByText('Group 测试 is unavailable or unauthorized')
  ).toBeVisible()
})
