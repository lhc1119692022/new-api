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
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { CreationCenter } from '..'
import { BUILTIN_CREATION_PRESETS } from '../builtin-presets'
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
          supported_endpoint_types: ['image-generation'],
          output_modalities: ['image'],
          input_modalities: ['text'],
          enable_groups: ['studio'],
        },
        {
          model_name: 'seedance-2.5',
          supported_endpoint_types: ['openai-video'],
          output_modalities: ['video'],
          input_modalities: ['text'],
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
  expect(screen.getByRole('searchbox', { name: 'Search scenes' })).toBeVisible()
  expect(screen.getByRole('group', { name: 'Mode' })).toBeVisible()
  expect(screen.getByRole('group', { name: 'All categories' })).toBeVisible()
  expect(
    screen.getByRole('region', { name: 'Featured inspiration' })
  ).toBeVisible()
  expect(screen.getByRole('region', { name: 'Scene presets' })).toBeVisible()
}

it('renders built-in 4-modality scenarios and dual launch entries when admin presets are empty', async () => {
  await renderPage(CreationCenter, [], true)
  expectHubFrame()
  const modeGroup = screen.getByRole('group', { name: 'Mode' })
  const modeButtons = within(modeGroup).getAllByRole('button')
  expect(
    modeButtons.map((btn) => btn.textContent?.replace(/\d+$/, '').trim())
  ).toEqual(['All', 'Image', 'Video', 'Text Chat', 'Audio'])
  expect(
    within(modeGroup).getByRole('button', { name: /Text Chat/ })
  ).toBeEnabled()
  expect(within(modeGroup).getByRole('button', { name: /Image/ })).toBeEnabled()
  expect(within(modeGroup).getByRole('button', { name: /Video/ })).toBeEnabled()
  expect(within(modeGroup).getByRole('button', { name: /Audio/ })).toBeEnabled()
  expect(screen.queryByRole('definition')).toBeNull()
  expect(screen.queryByLabelText('Catalog summary')).toBeNull()

  const firstFeatured = BUILTIN_CREATION_PRESETS.find((item) => item.featured)
  if (!firstFeatured) throw new Error('Expected featured built-in preset')
  const playgroundLinks = await screen.findAllByRole('link', {
    name: `Try in Playground: ${firstFeatured.title}`,
  })
  expect(playgroundLinks[0]).toHaveAttribute(
    'href',
    `/playground?preset=${firstFeatured.id}&group=studio`
  )
  const workspaceLinks = screen.getAllByRole('link', {
    name: `Continue in Workspace: ${firstFeatured.title}`,
  })
  expect(workspaceLinks[0].getAttribute('href')).toContain(
    'https://workspace.example.test/#/agent?'
  )
  expect(workspaceLinks[0].getAttribute('href')).toContain(
    `mode=${firstFeatured.mode}`
  )
  const featuredRegion = screen.getByRole('region', {
    name: 'Featured inspiration',
  })
  expect(featuredRegion.querySelector('.creation-bento')).not.toBeNull()
  expect(within(featuredRegion).getAllByRole('article')).toHaveLength(6)
  const featuredCard = playgroundLinks[0].closest('article')
  if (!featuredCard) throw new Error('Expected featured card')
  const cardLinks = within(featuredCard).getAllByRole('link')
  expect(cardLinks[0]).toHaveAccessibleName(
    `Continue in Workspace: ${firstFeatured.title}`
  )
  expect(cardLinks[1]).toHaveAccessibleName(
    `Try in Playground: ${firstFeatured.title}`
  )
  expect(featuredCard).toHaveTextContent(/\d+ models/)
  expect(screen.queryByText('Hover to launch')).toBeNull()
  expect(
    within(featuredCard).queryByRole('button', {
      name: /View & copy prompt|View prompt/i,
    })
  ).toBeNull()
})

it('filters by audio mode and builds Workspace handoff links without prompt modal button', async () => {
  const user = userEvent.setup()
  await renderPage(CreationCenter, [], true)
  const modeGroup = screen.getByRole('group', { name: 'Mode' })
  await user.click(within(modeGroup).getByRole('button', { name: /Audio/ }))

  const audioPreset = BUILTIN_CREATION_PRESETS.find(
    (item) => item.mode === 'audio' && item.featured
  )
  if (!audioPreset) throw new Error('Expected featured audio built-in preset')
  const results = screen.getByRole('region', { name: 'Scene presets' })
  const audioCard = within(results)
    .getByRole('heading', { name: audioPreset.title })
    .closest('article')
  if (!audioCard) throw new Error('Expected audio card')
  expect(
    within(audioCard).queryByRole('button', {
      name: /View & copy prompt|View prompt/i,
    })
  ).toBeNull()

  const workspaceLaunch = within(audioCard).getByRole('link', {
    name: `Continue in Workspace: ${audioPreset.title}`,
  })
  expect(new URL(workspaceLaunch.getAttribute('href') ?? '').hash).toContain(
    'mode=audio'
  )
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
  const results = screen.getByRole('region', { name: 'Scene presets' })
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
  const results = screen.getByRole('region', { name: 'Scene presets' })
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
  const results = screen.getByRole('region', { name: 'Scene presets' })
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

it('resolves built-in presets in PresetWorkspace and passes optional model override', async () => {
  const writes = vi.spyOn(api, 'post')
  await renderPage(
    () => (
      <PresetWorkspace
        id='builtin-deep-reasoning-arch'
        group='studio'
        model='gpt-6.2-sol'
      />
    ),
    [],
    true
  )
  const createKeyLinks = await screen.findAllByRole('link', {
    name: 'Create an API key',
  })
  expect(createKeyLinks[0]).toHaveAttribute(
    'href',
    '/keys?action=create&playground=%7B%22preset%22%3A%22builtin-deep-reasoning-arch%22%2C%22group%22%3A%22studio%22%7D'
  )
  expect(screen.getByRole('button', { name: 'Text Chat' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  expect(writes).not.toHaveBeenCalled()
})
