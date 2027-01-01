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
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { CreationCenter } from '..'
import {
  buildUnifiedCreationScenes,
  BUILTIN_CREATION_PRESETS,
  CREATION_SCENE_CATEGORIES,
  CREATION_TOOL_PRESETS,
  STUDIO_WORKSPACE_TOOLS,
  WORKSPACE_ONLY_SCENE_TOOLS,
} from '../builtin-presets'
import { SkillCatalog } from '../components/skill-catalog'
import { PresetWorkspace } from '../preset-workspace'

const preset = {
  id: 'studio-photo',
  title: 'Published studio brief',
  model: 'configured-model',
  mode: 'image',
  prompt: 'Photograph the supplied product.',
}

async function renderPage(
  page: typeof CreationCenter,
  presets: unknown[] | Error | Promise<unknown[]>,
  allowed: boolean,
  groupAllowed = allowed,
  options?: { workspaceUrl?: string }
) {
  vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
    if (url === '/api/user/self/creation-presets') {
      if (presets instanceof Error) throw presets
      return { data: { success: true, data: await presets } }
    }
    if (url === '/api/agent/catalog') {
      return {
        data: {
          skills: [
            {
              id: 'car-photo-prompt',
              name: '汽车摄影',
              description: '车型摄影',
              category: 'brand',
              legacyCategory: 'visual',
              pageContexts: ['studio_agent'],
            },
            {
              id: 'ip-mascot-architect',
              name: '原创 IP 与吉祥物',
              description: '角色',
              category: 'brand',
              legacyCategory: 'acg_mv',
            },
            {
              id: 'canvas-review',
              name: '画布诊断',
              description: '',
              category: 'workflow',
              pageContexts: ['canvas'],
            },
            {
              id: 'private-test',
              name: '不可用',
              description: '',
              category: 'commerce',
              executionMode: 'blackbox',
            },
          ],
        },
      }
    }
    const params = config?.params
    const scopedGroup =
      params && typeof params === 'object' && 'group' in params && params.group
    const fixtures: Record<string, unknown> = {
      '/api/status': {
        SidebarModulesAdmin: '{"chat":{"enabled":false,"playground":false}}',
        HeaderNavModules: JSON.stringify({
          workspaceUrl:
            options?.workspaceUrl ?? 'https://workspace.example.test',
        }),
      },
      '/api/user/models': (scopedGroup ? groupAllowed : allowed)
        ? [
            preset.model,
            'gpt-6.2-sol',
            'gpt-image-2.6-sunburst',
            'seedance-2.5',
            'gpt-4o-mini-tts',
          ]
        : ['other-model'],
      '/api/user/self/groups': {
        default: { desc: 'Default', ratio: 1 },
        studio: { desc: 'Studio', ratio: 2 },
      },
      '/api/pricing': [
        {
          model_name: preset.model,
          supported_endpoint_types: ['image-generation'],
          output_modalities: ['image'],
          input_modalities: ['text'],
          enable_groups: ['studio'],
        },
        {
          model_name: 'gpt-6.2-sol',
          supported_endpoint_types: ['openai'],
          output_modalities: ['text'],
          input_modalities: ['text'],
          enable_groups: ['studio'],
        },
        {
          model_name: 'gpt-image-2.6-sunburst',
          supported_endpoint_types: ['image-generation', 'image-edit'],
          output_modalities: ['image'],
          input_modalities: ['text', 'image'],
          enable_groups: ['studio'],
        },
        {
          model_name: 'seedance-2.5',
          supported_endpoint_types: ['openai-video'],
          output_modalities: ['video'],
          input_modalities: ['text', 'image'],
          enable_groups: ['studio'],
        },
        {
          model_name: 'gpt-4o-mini-tts',
          supported_endpoint_types: ['audio-speech'],
          output_modalities: ['audio'],
          input_modalities: ['text'],
          enable_groups: ['studio'],
        },
      ],
    }
    return { data: { success: true, data: fixtures[url] ?? [], vendors: [] } }
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const router = createRouter({
    routeTree: createRootRoute({ component: page }),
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
  vi.restoreAllMocks()
})

function expectHubFrame() {
  const header = screen.getByRole('banner')
  const search = screen.getByRole('searchbox', { name: 'Search scenes' })
  expect(header).toContainElement(search)
  expect(within(header).queryByRole('group', { name: 'Mode' })).toBeNull()
  expect(
    within(header).queryByRole('group', { name: 'All categories' })
  ).toBeNull()

  const toolsRegion = screen.getByRole('region', { name: 'Creation tools' })
  const scenesRegion = screen.getByRole('region', {
    name: 'Creation scenarios',
  })
  const modeGroup = screen.getByRole('group', { name: 'Mode' })
  const categoryGroup = screen.getByRole('group', { name: 'All categories' })

  expect(toolsRegion).toBeVisible()
  expect(scenesRegion).toBeVisible()
  expect(scenesRegion).toContainElement(modeGroup)
  expect(scenesRegion).toContainElement(categoryGroup)
  expect(
    toolsRegion.compareDocumentPosition(modeGroup) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
}

it('renders hero search, 4 creation tool cards, sticky filters below tools, and unified hover button order', async () => {
  await renderPage(CreationCenter, [], true)
  expectHubFrame()

  const toolsRegion = screen.getByRole('region', { name: 'Creation tools' })
  const toolArticles = within(toolsRegion).getAllByRole('article')
  expect(toolArticles).toHaveLength(4)
  expect(
    toolArticles.map((card) => within(card).getByRole('heading').textContent)
  ).toEqual(['文本推理', '图片生成', '视频生成', '音频生成'])
  for (const card of toolArticles) {
    expect(card.querySelector('.creation-scene-badge')).not.toBeNull()
    expect(card.querySelector('.creation-tool-desc')).toBeNull()
    expect(card.querySelector('.creation-tool-footer')).toBeNull()
  }

  expect(document.querySelector('.creation-section-subtitle')).toBeNull()
  expect(document.querySelector('.creation-scene-subheader')).toBeNull()

  const scenesRegion = screen.getByRole('region', {
    name: 'Creation scenarios',
  })
  const modeGroup = within(scenesRegion).getByRole('group', { name: 'Mode' })
  const modeButtons = within(modeGroup).getAllByRole('button')
  expect(modeButtons.map((btn) => btn.textContent?.trim())).toEqual([
    'All',
    'Image',
    'Video',
  ])
  for (const label of ['Image', 'Video']) {
    expect(within(modeGroup).getByRole('button', { name: label })).toBeEnabled()
  }
  expect(
    within(modeGroup).queryByRole('button', { name: 'Text Chat' })
  ).toBeNull()
  expect(within(modeGroup).queryByRole('button', { name: 'Audio' })).toBeNull()

  // Wait for pricing/models queries to resolve so launch links are enabled.
  const tool = CREATION_TOOL_PRESETS[0]
  const toolPlaygroundLinks = await within(toolsRegion).findAllByRole('link', {
    name: `Try in Playground: ${tool.title}`,
  })
  expect(toolPlaygroundLinks[0]).toHaveAttribute(
    'href',
    `/playground?preset=${tool.id}&group=studio`
  )
  const toolCard = toolPlaygroundLinks[0].closest('article')
  if (!toolCard) throw new Error('Expected creation tool card')
  const toolLinks = within(toolCard).getAllByRole('link')
  expect(toolLinks[0]).toHaveAccessibleName(`Try in Playground: ${tool.title}`)
  expect(toolLinks[1]).toHaveAccessibleName(
    `Continue in Workspace: ${tool.title}`
  )
  expect(toolLinks[0].className).toBe('creation-hover-pill')
  expect(toolLinks[1].className).toBe('creation-hover-pill')
  expect(toolCard.querySelector('.creation-hover-arrow')).toBeNull()

  const firstScene = BUILTIN_CREATION_PRESETS[0]
  const scenePlaygroundLink = await within(scenesRegion).findByRole('link', {
    name: `Try in Playground: ${firstScene.title}`,
  })
  const sceneCard = scenePlaygroundLink.closest('article')
  if (!sceneCard) throw new Error('Expected creation scene card')
  const sceneLinks = within(sceneCard).getAllByRole('link')
  expect(sceneLinks[0]).toHaveAccessibleName(
    `Try in Playground: ${firstScene.title}`
  )
  expect(sceneLinks[1]).toHaveAccessibleName(
    `Continue in Workspace: ${firstScene.title}`
  )
  expect(sceneLinks[0].className).toBe('creation-hover-pill')
  expect(sceneLinks[1].className).toBe('creation-hover-pill')
  expect(sceneLinks[1].getAttribute('href')).toContain(
    'https://workspace.example.test/#/agent?'
  )
  expect(sceneLinks[1].getAttribute('href')).toContain(
    `mode=${firstScene.mode}`
  )
  expect(sceneCard.querySelector('.creation-hover-pill-primary')).toBeNull()
  expect(sceneCard.querySelector('.creation-hover-pill-secondary')).toBeNull()
  expect(sceneCard.querySelector('.creation-hover-arrow')).toBeNull()
  expect(sceneCard.querySelector('.creation-scene-overlay-copy')).not.toBeNull()
  expect(sceneCard.querySelector('.creation-scene-meta')).toBeNull()
  expect(sceneCard).toHaveTextContent(/\d+ models/)
})

it('excludes chat and audio admin presets from Creation scenarios', async () => {
  await renderPage(
    CreationCenter,
    [
      {
        id: 'admin-chat-scene',
        title: 'Admin text scene',
        model: 'gpt-6.2-sol',
        mode: 'chat',
        prompt: 'Summarize this text.',
      },
      {
        id: 'admin-audio-scene',
        title: 'Admin audio scene',
        model: 'gpt-4o-mini-tts',
        mode: 'audio',
        prompt: 'Read this aloud.',
      },
      preset,
    ],
    true
  )
  const scenesRegion = screen.getByRole('region', {
    name: 'Creation scenarios',
  })
  expect(
    await within(scenesRegion).findByRole('heading', { name: preset.title })
  ).toBeVisible()
  expect(within(scenesRegion).queryByText('Admin text scene')).toBeNull()
  expect(within(scenesRegion).queryByText('Admin audio scene')).toBeNull()
})

it('paginates unified scenarios at 20 cards per page and expands via Show more', async () => {
  const user = userEvent.setup()
  await renderPage(CreationCenter, [], true)
  const expectedTotal =
    BUILTIN_CREATION_PRESETS.length + WORKSPACE_ONLY_SCENE_TOOLS.length
  const scenesRegion = screen.getByRole('region', {
    name: 'Creation scenarios',
  })
  expect(within(scenesRegion).getAllByRole('article')).toHaveLength(20)
  // Flagship workspace-only cards appear on page 1 with only Open in Workspace.
  for (const title of ['详情页长图', '表情包编辑', '短漫剧创作工坊']) {
    const card = within(scenesRegion)
      .getByRole('heading', { name: title })
      .closest('article')
    if (!card) throw new Error(`Expected workspace-only scene card: ${title}`)
    expect(
      within(card).queryByRole('link', { name: /Try in Playground/ })
    ).toBeNull()
    expect(
      within(card).getByRole('link', { name: `Open in Workspace: ${title}` })
    ).toBeVisible()
  }
  const loadMore = within(scenesRegion).getByRole('button', {
    name: /Show more/,
  })
  expect(loadMore).toHaveTextContent(`20 / ${expectedTotal}`)

  await user.click(loadMore)
  const afterFirstClick = Math.min(40, expectedTotal)
  expect(within(scenesRegion).getAllByRole('article')).toHaveLength(
    afterFirstClick
  )
  let nextLoadMore = within(scenesRegion).queryByRole('button', {
    name: /Show more/,
  })
  while (nextLoadMore) {
    await user.click(nextLoadMore)
    nextLoadMore = within(scenesRegion).queryByRole('button', {
      name: /Show more/,
    })
  }
  expect(within(scenesRegion).getAllByRole('article')).toHaveLength(
    expectedTotal
  )
  expect(
    within(scenesRegion).queryByRole('button', { name: /Show more/ })
  ).toBeNull()
})

it('filters by video mode, disables empty categories, and builds Workspace handoff links', async () => {
  const user = userEvent.setup()
  await renderPage(CreationCenter, [], true)
  const scenesRegion = screen.getByRole('region', {
    name: 'Creation scenarios',
  })
  const modeGroup = within(scenesRegion).getByRole('group', { name: 'Mode' })
  await user.click(within(modeGroup).getByRole('button', { name: 'Video' }))

  const categoryGroup = within(scenesRegion).getByRole('group', {
    name: 'All categories',
  })
  expect(
    within(categoryGroup).getByRole('button', { name: /图片编辑/ })
  ).toBeDisabled()
  expect(
    within(categoryGroup).getByRole('button', { name: /影视与视频/ })
  ).toBeEnabled()

  const videoPreset = BUILTIN_CREATION_PRESETS.find(
    (item) => item.mode === 'video' && item.featured
  )
  if (!videoPreset) throw new Error('Expected featured video built-in preset')
  const videoCard = within(scenesRegion)
    .getByRole('heading', { name: videoPreset.title })
    .closest('article')
  if (!videoCard) throw new Error('Expected video card')

  const workspaceLaunch = within(videoCard).getByRole('link', {
    name: `Continue in Workspace: ${videoPreset.title}`,
  })
  expect(new URL(workspaceLaunch.getAttribute('href') ?? '').hash).toContain(
    'mode=video'
  )
})

it('resets pagination when switching filters after loading more cards', async () => {
  const user = userEvent.setup()
  await renderPage(CreationCenter, [], true)
  const scenesRegion = screen.getByRole('region', {
    name: 'Creation scenarios',
  })
  await user.click(
    within(scenesRegion).getByRole('button', { name: /Show more/ })
  )
  const expectedTotal =
    BUILTIN_CREATION_PRESETS.length + WORKSPACE_ONLY_SCENE_TOOLS.length
  expect(within(scenesRegion).getAllByRole('article')).toHaveLength(
    Math.min(40, expectedTotal)
  )

  const modeGroup = within(scenesRegion).getByRole('group', { name: 'Mode' })
  await user.click(within(modeGroup).getByRole('button', { name: 'Image' }))
  await user.click(within(modeGroup).getByRole('button', { name: 'All' }))
  expect(within(scenesRegion).getAllByRole('article')).toHaveLength(20)
})

it('keeps the hub frame visible while loading and if the endpoint fails', async () => {
  let reject!: (error: Error) => void
  const pending = new Promise<unknown[]>((_, rejectPromise) => {
    reject = rejectPromise
  })
  await renderPage(CreationCenter, pending, false)
  expectHubFrame()
  reject(Object.assign(new Error('missing'), { response: { status: 404 } }))
  expect(
    await screen.findByText('Creation presets are unavailable on this site.')
  ).toBeVisible()
  expectHubFrame()
  expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled()
})

it('lets visitors clear a search with no matches', async () => {
  await renderPage(CreationCenter, [preset], true)
  await screen.findByRole('link', {
    name: /Try in Playground: Published studio brief/,
  })
  const search = screen.getByRole('searchbox')
  await userEvent.type(search, 'definitely-missing-scene-xyz')
  expectHubFrame()
  const toolsRegion = screen.getByRole('region', { name: 'Creation tools' })
  expect(
    within(toolsRegion).getByText('No matching tools found.')
  ).toBeVisible()
  const results = screen.getByRole('region', { name: 'Creation scenarios' })
  expect(within(results).getByText('No results found')).toBeVisible()
  await userEvent.click(
    within(results).getByRole('button', { name: 'Clear filters' })
  )
  expect(search).toHaveValue('')
  expect(
    within(results).getByRole('heading', { name: preset.title })
  ).toBeVisible()
})

it('finds a published preset by tag without including private drafts', async () => {
  await renderPage(
    CreationCenter,
    [
      preset,
      { ...preset, id: 'cover', title: 'Cover design', tags: ['Editorial'] },
      {
        ...preset,
        id: 'draft',
        title: 'Private',
        tags: ['Editorial'],
        published: false,
      },
    ],
    true
  )
  await screen.findByRole('heading', { name: 'Cover design' })
  await userEvent.type(screen.getByRole('searchbox'), 'EDITORIAL')
  const results = screen.getByRole('region', { name: 'Creation scenarios' })
  const card = within(results)
    .getByRole('heading', { name: 'Cover design' })
    .closest('article')
  if (!card) throw new Error('Expected Cover design card')
  expect(within(card).getByText('Editorial')).toBeVisible()
  expect(screen.queryByText('Private')).not.toBeInTheDocument()
  expect(screen.queryByText('Published studio brief')).not.toBeInTheDocument()
})

it('opens only the published target when the sidebar entry is hidden and falls back on broken cover', async () => {
  const draft = {
    ...preset,
    id: 'draft',
    title: 'Unreleased request',
    published: false,
  }
  const cover = 'https://assets.example.test/cover.jpg'
  await renderPage(
    CreationCenter,
    [{ ...preset, cover_url: cover }, draft],
    true
  )
  const link = await screen.findByRole('link', {
    name: `Try in Playground: ${preset.title}`,
  })
  expect(link).toHaveAttribute(
    'href',
    '/playground?preset=studio-photo&group=studio'
  )
  expect(screen.queryByText(draft.title)).toBeNull()
  const card = link.closest('article')
  if (!card) throw new Error('Expected published preset card')
  const artwork = within(card).getByRole('presentation')
  expect(artwork).toHaveAttribute('src', cover)
  fireEvent.error(artwork)
  expect(artwork).not.toBeInTheDocument()
  expect(card).toHaveTextContent(preset.title)
})

it('does not substitute an available model for an inaccessible admin preset', async () => {
  await renderPage(CreationCenter, [preset], false)
  const results = screen.getByRole('region', { name: 'Creation scenarios' })
  const card = (
    await within(results).findByRole('heading', { name: preset.title })
  ).closest('article')
  if (!card) throw new Error('Expected preset card')
  expect(
    within(card).getAllByText('This model is not available for this preset.')[0]
  ).toBeVisible()
  expect(
    within(card).queryByRole('link', { name: /Try in Playground/ })
  ).toBeNull()
})

it('rechecks the exact group on opening an admin preset without substituting a model', async () => {
  const writes = vi.spyOn(api, 'post')
  await renderPage(
    () => <PresetWorkspace id={preset.id} group='studio' />,
    [preset],
    true,
    false
  )
  expect(
    await screen.findByText('This model is not available for this preset.')
  ).toBeVisible()
  expect(api.get).toHaveBeenCalledWith('/api/user/models', {
    params: expect.objectContaining({ group: 'studio' }),
  })
  expect(api.get).not.toHaveBeenCalledWith('/api/user/models', {
    params: expect.objectContaining({ group: 'default' }),
  })
  expect(writes).not.toHaveBeenCalled()
})

it('resolves text tool presets in PresetWorkspace and passes optional model override', async () => {
  const writes = vi.spyOn(api, 'post')
  await renderPage(
    () => (
      <PresetWorkspace id='tool-doc-qa' group='studio' model='gpt-6.2-sol' />
    ),
    [],
    true
  )
  const createKeyLinks = await screen.findAllByRole('link', {
    name: 'Create an API key',
  })
  expect(createKeyLinks[0]).toHaveAttribute(
    'href',
    '/keys?action=create&playground=%7B%22preset%22%3A%22tool-doc-qa%22%2C%22group%22%3A%22studio%22%7D'
  )
  expect(screen.getByRole('button', { name: 'Text Chat' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  expect(writes).not.toHaveBeenCalled()
})

it('resolves creation tool presets in PresetWorkspace', async () => {
  const writes = vi.spyOn(api, 'post')
  await renderPage(
    () => <PresetWorkspace id='tool-image-edit' group='studio' />,
    [],
    true
  )
  const createKeyLinks = await screen.findAllByRole('link', {
    name: 'Create an API key',
  })
  expect(createKeyLinks[0]).toHaveAttribute(
    'href',
    '/keys?action=create&playground=%7B%22preset%22%3A%22tool-image-edit%22%2C%22group%22%3A%22studio%22%7D'
  )
  expect(
    screen.getByRole('button', { name: 'Image Generation' })
  ).toHaveAttribute('aria-pressed', 'true')
  expect(writes).not.toHaveBeenCalled()
})

it('loads the v2 catalog on immediate remount instead of reusing an aborted request', async () => {
  const adapter = api.defaults.adapter
  const requests: { aborted: () => boolean; accept: unknown }[] = []
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }))
  try {
    api.defaults.adapter = async (config) => {
      if (config.url !== '/api/agent/catalog') {
        throw new Error('Unexpected request')
      }
      requests.push({
        aborted: () => config.signal?.aborted === true,
        accept: config.headers.get('Accept'),
      })
      return {
        data: {
          skills: [
            {
              id: 'car-photo-prompt',
              name: 'Car photo',
              description: 'Photo',
              category: 'brand',
            },
          ],
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }
    }
    render(
      <StrictMode>
        <QueryClientProvider client={client}>
          <SkillCatalog
            search=''
            clearSearch={() => {}}
            workspaceBaseUrl='https://workspace.example.test'
          />
        </QueryClientProvider>
      </StrictMode>
    )
    expect(await screen.findByRole('link', { name: /Car photo/ })).toBeVisible()
    expect(requests.filter((request) => !request.aborted())).toHaveLength(1)
    expect(requests.at(-1)?.accept).toBe(
      'application/json; profile="skill-catalog-v2"'
    )
  } finally {
    api.defaults.adapter = adapter
    vi.unstubAllGlobals()
  }
})

it('filters the Skill tab by legacy labels, hides unavailable entries and opens the selected skill in auto mode', async () => {
  const user = userEvent.setup()
  await renderPage(CreationCenter, [], true)
  await user.click(screen.getByRole('tab', { name: 'Skills' }))
  const catalog = screen.getByRole('region', { name: 'Skill catalog' })
  const link = await within(catalog).findByRole('link', { name: /汽车摄影/ })
  expect(link.getAttribute('href')).toContain('#/agent?mode=auto')
  expect(link.getAttribute('href')).toContain('skillId=car-photo-prompt')
  expect(within(catalog).getAllByRole('article')).toHaveLength(2)
  expect(within(catalog).queryByText('Orchestration')).toBeNull()
  expect(
    within(catalog).getByRole('combobox', { name: 'Sort skills' })
  ).toBeVisible()
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '动漫' } })
  expect(within(catalog).queryByRole('link', { name: /汽车摄影/ })).toBeNull()
  expect(within(catalog).getByRole('link', { name: /吉祥物/ })).toBeVisible()
  await user.click(
    within(catalog).getByRole('combobox', { name: 'Sort skills' })
  )
  await user.click(
    await screen.findByRole('option', { name: 'My frequent skills' })
  )
  expect(within(catalog).getByText('No matching skills')).toBeVisible()
})

it('keeps scenes first, skills second and workspace tools third with skill deep-link params', async () => {
  const user = userEvent.setup()
  await renderPage(CreationCenter, [], true)

  const tablist = screen.getByRole('tablist', { name: 'Catalog view' })
  const tabs = within(tablist).getAllByRole('tab')
  expect(tabs.map((tab) => tab.textContent?.trim())).toEqual([
    'Creation scenarios',
    'Skills',
    'Workspace tools',
  ])
  expect(tabs[0]).toHaveAttribute('aria-selected', 'true')

  // Verify mode segment shares the top row with the tablist
  const topRow = tablist.parentElement
  expect(topRow).toContainElement(screen.getByRole('group', { name: 'Mode' }))

  // Verify refactored 7-category taxonomy (no 游戏MV)
  const catKeys = CREATION_SCENE_CATEGORIES.map((c) => c.key)
  expect(catKeys).not.toContain('游戏MV')
  expect(catKeys).toContain('游戏与动漫')
  expect(catKeys).toContain('影视与视频')
  expect(catKeys).toContain('品牌与广告')
  expect(
    BUILTIN_CREATION_PRESETS.find((p) => p.id === 'builtin-mv-beat-storyboard')
      ?.category
  ).toBe('影视与视频')
  expect(
    BUILTIN_CREATION_PRESETS.find((p) => p.id === 'builtin-game-splash-ua')
      ?.category
  ).toBe('游戏与动漫')

  // Verify zero duplicate covers across unified scenes and workspace tools
  const unifiedCovers = buildUnifiedCreationScenes([]).map(
    (entry) => entry.item.cover_url
  )
  expect(new Set(unifiedCovers).size).toBe(unifiedCovers.length)
  const toolCovers = STUDIO_WORKSPACE_TOOLS.map((p) => p.cover_url)
  expect(new Set(toolCovers).size).toBe(toolCovers.length)
  expect(
    BUILTIN_CREATION_PRESETS.find((p) => p.id === 'builtin-ai-headshot')?.title
  ).toBe('高管形象照')
  expect(
    BUILTIN_CREATION_PRESETS.find((p) => p.id === 'builtin-virtual-tryon')
      ?.title
  ).toBe('模特换装与服装上身')
  expect(
    BUILTIN_CREATION_PRESETS.find((p) => p.id === 'builtin-character-casting')
      ?.workspaceSkillId
  ).toBe('character-casting-director')
  expect(
    BUILTIN_CREATION_PRESETS.find((p) => p.id === 'builtin-ip-mascot-architect')
      ?.workspaceSkillId
  ).toBe('ip-mascot-architect')
  expect(
    BUILTIN_CREATION_PRESETS.find(
      (p) => p.id === 'builtin-oriental-cultural-poster'
    )?.workspaceSkillId
  ).toBe('oriental-cultural-poster')

  const scenesRegion = screen.getByRole('region', {
    name: 'Creation scenarios',
  })
  await user.click(
    within(scenesRegion).getByRole('button', { name: /社媒图文/ })
  )
  const infoLink = await within(scenesRegion).findByRole('link', {
    name: 'Continue in Workspace: 信息图文',
  })
  expect(infoLink.getAttribute('href')).toContain('agentId=social_creator')
  expect(infoLink.getAttribute('href')).toContain(
    'skillId=social-infographic-designer'
  )

  await user.click(tabs[2])
  const workspaceRegion = screen.getByRole('region', {
    name: 'Workspace tools',
  })
  // Mode segment stays in the top row and both tabs share .creation-grid
  const toolsModeGroup = screen.getByRole('group', { name: 'Mode' })
  expect(topRow).toContainElement(toolsModeGroup)
  expect(
    within(toolsModeGroup)
      .getAllByRole('button')
      .map((btn) => btn.textContent?.trim())
  ).toEqual(['All', 'Image', 'Video'])
  expect(workspaceRegion.querySelector('.creation-grid')).not.toBeNull()
  expect(
    workspaceRegion.querySelector('.creation-workspace-tools-grid')
  ).toBeNull()
  expect(document.querySelector('.creation-section-subtitle')).toBeNull()
  expect(within(workspaceRegion).getAllByRole('article')).toHaveLength(38)
  const ipMarketingLink = within(workspaceRegion).getByRole('link', {
    name: 'Open in Workspace: IP 营销图',
  })
  expect(ipMarketingLink).toHaveAttribute(
    'href',
    'https://workspace.example.test/#/tools/ip-marketing-poster'
  )
  const detailLink = within(workspaceRegion).getByRole('link', {
    name: 'Open in Workspace: 详情页长图',
  })
  expect(detailLink).toHaveAttribute(
    'href',
    'https://workspace.example.test/#/ecommerce/detail'
  )
  const flat3dLink = within(workspaceRegion).getByRole('link', {
    name: 'Open in Workspace: 平铺转 3D',
  })
  expect(flat3dLink).toHaveAttribute(
    'href',
    'https://workspace.example.test/#/ecommerce/flat-to-3d'
  )
  const memeLink = within(workspaceRegion).getByRole('link', {
    name: 'Open in Workspace: 表情包编辑',
  })
  expect(memeLink).toHaveAttribute(
    'href',
    'https://workspace.example.test/#/tools/meme-editor'
  )
  const dramaLink = within(workspaceRegion).getByRole('link', {
    name: 'Open in Workspace: 短漫剧创作工坊',
  })
  expect(dramaLink).toHaveAttribute(
    'href',
    'https://workspace.example.test/#/drama'
  )
  // Verify single badge per StudioWorkspaceToolCard (no .creation-scene-models-pill)
  expect(
    workspaceRegion.querySelectorAll('.creation-scene-models-pill')
  ).toHaveLength(0)

  // Sub-category filter works
  await user.click(
    within(workspaceRegion).getByRole('button', { name: /^电商/ })
  )
  expect(within(workspaceRegion).getAllByRole('article')).toHaveLength(12)

  // Video mode filter narrows workspace tools (stays on 电商 since 卖点短片 is video) and disables empty categories
  await user.click(
    within(toolsModeGroup).getByRole('button', { name: 'Video' })
  )
  expect(
    within(workspaceRegion)
      .getAllByRole('article')
      .map((card) => within(card).getByRole('heading').textContent)
  ).toEqual(['卖点短片'])
  await user.click(
    within(
      within(workspaceRegion).getByRole('group', { name: 'All categories' })
    ).getByRole('button', { name: /^All/ })
  )
  expect(
    within(workspaceRegion)
      .getAllByRole('article')
      .map((card) => within(card).getByRole('heading').textContent)
  ).toEqual(['卖点短片', '表情包编辑', '分镜草稿参考', '短漫剧创作工坊'])
  for (const emptyCat of [/^社媒/, /^品牌网页/]) {
    expect(
      within(workspaceRegion).getByRole('button', { name: emptyCat })
    ).toBeDisabled()
  }
})
