import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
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
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { playgroundSearchSchema } from '@/features/playground/lib/workspace-search'
import { api } from '@/lib/api'

import { Pricing } from '..'
import type { PricingModel } from '../types'

vi.mock('@/components/layout', () => ({
  PublicLayout: ({ children }: React.PropsWithChildren) => children,
}))
vi.mock('../components/model-details-performance', () => ({
  ModelDetailsPerformance: () => null,
}))

const catalogOnly: PricingModel = {
  id: 1,
  model_name: 'catalog/video-preview',
  tags: '@mr:catalog:v1=video',
  quota_type: 0,
  model_ratio: 1,
  completion_ratio: 1,
  enable_groups: ['default'],
}
const runnable: PricingModel = {
  id: 2,
  model_name: 'studio/film',
  output_modalities: ['video'],
  supported_endpoint_types: ['openai-video'],
  quota_type: 0,
  model_ratio: 1,
  completion_ratio: 1,
  enable_groups: ['default'],
}

let client: QueryClient
afterEach(() => {
  cleanup()
  client.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it.each([
  {
    label: 'opens the advertised video model',
    models: [catalogOnly, runnable],
    heading: /· studio\/film$/,
    search: { mode: 'video', model: 'studio/film' },
  },
  {
    label: 'opens the general workspace when video is only a catalog label',
    models: [catalogOnly],
    heading: /^Playground$/,
    search: {},
  },
  {
    label:
      'does not promote video output without a compatible generation endpoint',
    models: [{ ...runnable, supported_endpoint_types: ['openai'] }],
    heading: /^Playground$/,
    search: {},
  },
])('$label', async ({ models, heading, search }) => {
  const router = await renderCatalog(models)
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Slide 2' }))
  expect(screen.getByRole('heading', { name: heading, level: 2 })).toBeVisible()
  await user.click(screen.getByRole('button', { name: '打开 Playground' }))
  await waitFor(() =>
    expect(router.state.location.pathname).toBe('/playground')
  )
  expect(router.state.location.search).toEqual(search)
})

async function renderCatalog(
  models: PricingModel[],
  slides?: {
    title: string
    media_url?: string
    cta_label?: string
    cta_href?: string
  }[]
) {
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: [] } })
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(['status'], { pricing_banner: slides })
  client.setQueryData(['pricing'], { success: true, data: models, vendors: [] })
  const root = createRootRoute()
  const pricing = createRoute({
    getParentRoute: () => root,
    path: 'pricing/',
    component: Pricing,
  })
  const playground = createRoute({
    getParentRoute: () => root,
    path: 'playground',
    validateSearch: playgroundSearchSchema,
  })
  const router = createRouter({
    routeTree: root.addChildren([pricing, playground]),
    history: createMemoryHistory({ initialEntries: ['/pricing'] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return router
}

function enableAutoplay() {
  vi.useFakeTimers()
  const match = window.matchMedia
  vi.stubGlobal('matchMedia', (query: string) => ({
    ...match(query),
    matches: false,
  }))
}

function advanceSlide() {
  act(() => {
    vi.advanceTimersByTime(5000)
  })
}

it('cycles through the three built-in banners and returns to the featured model', async () => {
  enableAutoplay()
  await renderCatalog([runnable])
  expect(screen.getByRole('heading', { name: /^studio\/film ·/ })).toBeVisible()
  advanceSlide()
  expect(screen.getByRole('heading', { name: /· studio\/film$/ })).toBeVisible()
  advanceSlide()
  expect(screen.getByRole('button', { name: '查看文档说明' })).toBeVisible()
  advanceSlide()
  expect(screen.getByRole('heading', { name: /^studio\/film ·/ })).toBeVisible()
})

it('pauses custom banners while hovered, keyboard-focused or hidden and resumes on return', async () => {
  enableAutoplay()
  await renderCatalog(
    [],
    [{ title: 'First' }, { title: 'Second', media_url: '/demo.mp4' }]
  )
  const title = screen.getByRole('heading', { name: 'First' })
  fireEvent.pointerEnter(title, { pointerType: 'mouse' })
  advanceSlide()
  expect(title).toBeVisible()
  fireEvent.pointerLeave(title, { pointerType: 'mouse' })
  advanceSlide()
  expect(screen.getByRole('heading', { name: 'Second' })).toBeVisible()
  const selected = screen.getByRole('button', {
    name: 'Slide 2',
    pressed: true,
  })
  fireEvent.keyDown(document, { key: 'Tab' })
  act(() => selected.focus())
  expect(selected).toHaveFocus()
  advanceSlide()
  expect(selected).toHaveAttribute('aria-pressed', 'true')
  act(() => selected.blur())
  const visibility = vi
    .spyOn(document, 'visibilityState', 'get')
    .mockReturnValue('hidden')
  fireEvent(document, new Event('visibilitychange'))
  advanceSlide()
  expect(selected).toHaveAttribute('aria-pressed', 'true')
  visibility.mockReturnValue('visible')
  fireEvent(document, new Event('visibilitychange'))
  advanceSlide()
  expect(screen.getByRole('heading', { name: 'First' })).toBeVisible()
  expect(document.querySelector('video')).toBeNull()
})

it('resumes rotation after a touchscreen chooses a slide and sends a compatibility mouse event', async () => {
  enableAutoplay()
  await renderCatalog([runnable])
  const second = screen.getByRole('button', { name: 'Slide 2' })
  fireEvent.pointerEnter(second, { pointerType: 'touch' })
  fireEvent.pointerLeave(second, { pointerType: 'touch' })
  fireEvent.mouseEnter(second)
  fireEvent.click(second)
  expect(second).toHaveAttribute('aria-pressed', 'true')
  advanceSlide()
  expect(
    screen.getByRole('button', { name: 'Slide 3', pressed: true })
  ).toBeVisible()
})

it('keeps a single configured banner static without rotation controls', async () => {
  enableAutoplay()
  await renderCatalog([], [{ title: 'Single' }])
  advanceSlide()
  expect(screen.getByRole('heading', { name: 'Single' })).toBeVisible()
  expect(
    screen.queryByRole('group', { name: 'Model Square Banner' })
  ).toBeNull()
})

it('keeps the text and manual controls when a background fails with reduced motion enabled', async () => {
  vi.useFakeTimers()
  await renderCatalog(
    [],
    [{ title: 'Image', media_url: '/broken.png' }, { title: 'Text' }]
  )
  const title = screen.getByRole('heading', { name: 'Image' })
  const banner = title.closest('.compact-banner')
  expect(banner).toHaveAttribute('data-media', 'image')
  const image = banner?.querySelector('img')
  if (!image) throw new Error('Expected the configured image')
  fireEvent.error(image)
  advanceSlide()
  expect(banner).not.toHaveAttribute('data-media')
  expect(title).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Slide 2' }))
  expect(screen.getByRole('heading', { name: 'Text' })).toBeVisible()
})

it('fills the current model into a saved banner and opens its workspace link', async () => {
  const router = await renderCatalog(
    [catalogOnly, runnable],
    [
      {
        title: '本周推荐 {video_model}',
        cta_label: '去试用',
        cta_href: '/playground?mode=video&model={video_model}',
      },
    ]
  )
  expect(
    await screen.findByRole('heading', { name: '本周推荐 studio/film' })
  ).toBeVisible()
  await userEvent.setup().click(screen.getByRole('button', { name: '去试用' }))
  await waitFor(() =>
    expect(router.state.location.pathname).toBe('/playground')
  )
  expect(router.state.location.search).toEqual({
    mode: 'video',
    model: 'studio/film',
  })
})

it('sends a saved banner to the general workspace once its model leaves the catalog', async () => {
  const router = await renderCatalog(
    [catalogOnly],
    [
      {
        title: '本周推荐 {video_model}',
        cta_label: '去试用',
        cta_href: '/playground?mode=video&model={video_model}',
      },
    ]
  )
  expect(
    await screen.findByRole('heading', { name: 'Playground', level: 2 })
  ).toBeVisible()
  await userEvent.setup().click(screen.getByRole('button', { name: '去试用' }))
  await waitFor(() =>
    expect(router.state.location.pathname).toBe('/playground')
  )
  expect(router.state.location.search).toEqual({})
})

it('opens a featured model excluded by search without changing the catalog filter', async () => {
  await renderCatalog([runnable])
  const user = userEvent.setup()
  const search = await screen.findByRole('searchbox', {
    name: '按名称筛选模型',
  })
  await user.type(search, 'no-match')
  expect(await screen.findByText('0 models')).toBeVisible()
  await user.click(screen.getByRole('button', { name: '立即体验' }))
  expect(await screen.findByRole('dialog')).toHaveTextContent(
    runnable.model_name
  )
  expect(search).toHaveValue('no-match')
})

it('opens the model details in place from the featured model banner', async () => {
  const router = await renderCatalog([runnable])
  await userEvent
    .setup()
    .click(await screen.findByRole('button', { name: '立即体验' }))
  expect(await screen.findByRole('dialog')).toBeVisible()
  expect(router.state.location.pathname).toBe('/pricing')
})
