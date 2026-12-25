import { readFileSync } from 'node:fs'

import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import type { PricingModel } from '@/features/pricing/types'

import { Hero } from '../components/hero'
import type { HomeShowcaseConfig } from '../lib/showcase-config'

afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

const sampleModels: PricingModel[] = [
  {
    id: 1,
    model_name: 'gpt-6.2-sol',
    vendor_name: 'OpenAI',
    quota_type: 0,
    model_ratio: 1,
    completion_ratio: 2,
    enable_groups: ['default'],
    supported_endpoint_types: ['openai-response'],
  },
  {
    id: 2,
    model_name: 'gpt-image-2.5',
    vendor_name: 'OpenAI',
    quota_type: 1,
    model_ratio: 0,
    completion_ratio: 1,
    model_price: 0.04,
    enable_groups: ['default'],
    supported_endpoint_types: ['image-generation'],
  },
]

async function renderHero(showcaseConfig?: HomeShowcaseConfig) {
  const root = createRootRoute()
  const home = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => (
      <Hero
        isAuthenticated
        baseUrl='https://api.example.test'
        models={sampleModels}
        showcaseConfig={showcaseConfig}
      />
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([home]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  return render(<RouterProvider router={router} />)
}

test('the home page keeps its centered intro and the original showcase fallback', async () => {
  await renderHero()
  const heading = await screen.findByRole('heading', { level: 1 })
  const intro = heading.closest('.hero-header-center')
  expect(intro).toContainElement(
    screen.getByRole('link', { name: '进入控制台' })
  )
  expect(intro).toContainElement(
    screen.getByRole('button', { name: /复制 Base URL/ })
  )
  const panel = screen.getByRole('tabpanel')
  expect(intro).not.toContainElement(panel)
  expect(panel.querySelector('.showcase-ambient')).toBeVisible()
  expect(panel.querySelector('.showcase-grain')).toBeInTheDocument()
  expect(panel.querySelector('.showcase-media-layer')).toHaveAttribute(
    'aria-hidden',
    'true'
  )
})

test('a long unbroken model identifier wraps inside the showcase and keeps its full destination', async () => {
  const name = `provider/${'long'.repeat(22)}`
  await renderHero({ text: { models: [name] } })
  render(
    <style>{readFileSync('src/styles/elevenlabs-spec.css', 'utf8')}</style>
  )
  const link = await screen.findByRole('link', { name })
  expect(link).toHaveStyle({ maxWidth: '100%', overflowWrap: 'anywhere' })
  expect(
    new URL(
      link.getAttribute('href') ?? '',
      window.location.origin
    ).searchParams.get('model')
  ).toBe(name)
})

test('featured model links keep a solid plate with its matching text color on every tab', async () => {
  const user = userEvent.setup()
  await renderHero()
  render(
    <style>{readFileSync('src/styles/elevenlabs-spec.css', 'utf8')}</style>
  )
  for (const [tab, model] of [
    ['语言模型', /gpt-6\.2-sol/],
    ['图片生成', /gpt-image-2\.5/],
  ] as const) {
    await user.click(await screen.findByRole('tab', { name: tab }))
    const style = getComputedStyle(screen.getByRole('link', { name: model }))
    expect(style.background, tab).toBe('var(--btn-white-bg)')
    expect(style.color, tab).toBe('var(--btn-white-fg)')
  }
})

test('links featured models directly to Playground and appends inline explore-all link', async () => {
  await renderHero({
    text: {
      title: '定制语言模型舞台',
      description: '左侧垂直居中展示文案。',
      media_url: 'https://cdn.example.test/hero-text.webp',
      models: ['gpt-6.2-sol', 'claude-opus-5.5'],
    },
  })

  expect(
    await screen.findByRole('heading', { name: '定制语言模型舞台' })
  ).toBeVisible()

  const baseUrlButton = screen.getByRole('button', {
    name: '复制 Base URL https://api.example.test',
  })
  expect(baseUrlButton).toHaveTextContent('https://api.example.test')
  expect(baseUrlButton).not.toHaveTextContent('/v1')

  const bgImage = document.querySelector('img.showcase-media-bg')
  expect(screen.getByRole('tabpanel')).toHaveAttribute('data-media', 'image')
  expect(document.querySelector('.showcase-scrim')).toBeInTheDocument()
  expect(bgImage).toHaveAttribute(
    'src',
    'https://cdn.example.test/hero-text.webp'
  )

  const gptLink = screen.getByRole('link', { name: /gpt-6\.2-sol/ })
  const gptDest = new URL(gptLink.getAttribute('href') ?? '', 'https://x.test')
  expect(gptDest.pathname).toBe('/playground')
  expect(Object.fromEntries(gptDest.searchParams)).toEqual({
    mode: 'chat',
    model: 'gpt-6.2-sol',
  })

  const exploreLink = screen.getByRole('link', { name: '探索全部' })
  expect(exploreLink).toHaveClass('showcase-explore-link')
  expect(exploreLink).not.toHaveClass('el-btn')
  const exploreDest = new URL(
    exploreLink.getAttribute('href') ?? '',
    'https://x.test'
  )
  expect(exploreDest.pathname).toBe('/pricing')
  expect(exploreDest.searchParams.get('task')).toBe('text')
})

test('switches tabs to render video background media and image Playground links', async () => {
  const user = userEvent.setup()
  await renderHero({
    image: {
      media_url: 'https://cdn.example.test/image-reel.mp4',
      poster_url: '/poster-image.webp',
    },
  })

  const panel = await screen.findByRole('tabpanel')
  expect(panel).not.toHaveAttribute('data-media')
  expect(panel.querySelector('.showcase-scrim')).toBeNull()
  await user.click(screen.getByRole('tab', { name: '图片生成' }))

  const video = document.querySelector('video.showcase-media-bg')
  expect(panel).toHaveAttribute('data-media', 'video')
  expect(panel.querySelector('.showcase-scrim')).toBeInTheDocument()
  expect(video).toHaveAttribute(
    'src',
    'https://cdn.example.test/image-reel.mp4'
  )
  expect(video).toHaveAttribute('poster', '/poster-image.webp')

  const imageModelLink = screen.getByRole('link', { name: /gpt-image-2\.5/ })
  const imageDest = new URL(
    imageModelLink.getAttribute('href') ?? '',
    'https://x.test'
  )
  expect(imageDest.pathname).toBe('/playground')
  expect(Object.fromEntries(imageDest.searchParams)).toEqual({
    mode: 'image',
    model: 'gpt-image-2.5',
  })

  await user.tab({ shift: true })
  await user.keyboard('{Enter}')
  expect(
    screen.getByRole('tab', { name: '语言模型', selected: true })
  ).toHaveFocus()
  expect(panel).not.toHaveAttribute('data-media')
  expect(panel.querySelector('.showcase-scrim')).toBeNull()
})

test('auto-rotates across all four showcase tabs at the configured interval and pauses on hover', async () => {
  vi.useFakeTimers()
  await renderHero({
    carousel: {
      enabled: true,
      interval_seconds: 3,
    },
  })

  const textTab = screen.getByRole('tab', { name: '语言模型' })
  const imageTab = screen.getByRole('tab', { name: '图片生成' })
  const videoTab = screen.getByRole('tab', { name: '视频生成' })
  const audioTab = screen.getByRole('tab', { name: '音频生成' })
  const shell = document.querySelector('.showcase-shell')
  expect(shell).not.toBeNull()
  if (!shell) throw new Error('Expected .showcase-shell element')
  expect(textTab).toHaveAttribute('aria-selected', 'true')
  expect(document.querySelector('.showcase-tab-progress')).toBeNull()

  act(() => {
    vi.advanceTimersByTime(3000)
  })
  expect(imageTab).toHaveAttribute('aria-selected', 'true')
  expect(document.querySelector('.showcase-tab-progress')).toBeNull()

  fireEvent.pointerEnter(shell, { pointerType: 'mouse' })
  act(() => {
    vi.advanceTimersByTime(9000)
  })
  expect(imageTab).toHaveAttribute('aria-selected', 'true')

  fireEvent.pointerLeave(shell, { pointerType: 'mouse' })
  act(() => {
    vi.advanceTimersByTime(3000)
  })
  expect(videoTab).toHaveAttribute('aria-selected', 'true')

  act(() => {
    vi.advanceTimersByTime(3000)
  })
  expect(audioTab).toHaveAttribute('aria-selected', 'true')

  act(() => {
    vi.advanceTimersByTime(3000)
  })
  expect(textTab).toHaveAttribute('aria-selected', 'true')
})

test('does not auto-rotate showcase tabs when carousel is disabled in config', async () => {
  vi.useFakeTimers()
  await renderHero({
    carousel: {
      enabled: false,
      interval_seconds: 2,
    },
  })

  const textTab = screen.getByRole('tab', { name: '语言模型' })
  expect(textTab).toHaveAttribute('aria-selected', 'true')

  act(() => {
    vi.advanceTimersByTime(10000)
  })
  expect(textTab).toHaveAttribute('aria-selected', 'true')
})

test('renders light-tone default media assets across image, video, and audio tabs', async () => {
  const user = userEvent.setup()
  await renderHero()

  const panel = await screen.findByRole('tabpanel')
  expect(panel).not.toHaveAttribute('data-media')

  await user.click(screen.getByRole('tab', { name: '图片生成' }))
  expect(panel).toHaveAttribute('data-media', 'image')
  expect(panel).toHaveAttribute('data-media-tone', 'light')
  expect(document.querySelector('img.showcase-media-bg')).toHaveAttribute(
    'src',
    'https://media.magirouter.com/v1/showcase/image.webp'
  )

  await user.click(screen.getByRole('tab', { name: '视频生成' }))
  expect(panel).toHaveAttribute('data-media', 'video')
  expect(panel).toHaveAttribute('data-media-tone', 'light')
  const videoBg = document.querySelector('video.showcase-media-bg')
  expect(videoBg).toHaveAttribute(
    'src',
    'https://media.magirouter.com/v1/showcase/video.mp4'
  )
  expect(videoBg).toHaveAttribute(
    'poster',
    'https://media.magirouter.com/v1/showcase/video-poster.webp'
  )

  await user.click(screen.getByRole('tab', { name: '音频生成' }))
  expect(panel).toHaveAttribute('data-media', 'video')
  expect(panel).toHaveAttribute('data-media-tone', 'light')
  const audioBg = document.querySelector('video.showcase-media-bg')
  expect(audioBg).toHaveAttribute(
    'src',
    'https://media.magirouter.com/v1/showcase/audio.mp4'
  )
  expect(audioBg).toHaveAttribute(
    'poster',
    'https://media.magirouter.com/v1/showcase/audio-poster.webp'
  )
})

test('applies slow zoom animation only to static image backgrounds on the image showcase tab', async () => {
  const user = userEvent.setup()
  const css = readFileSync('src/styles/elevenlabs-spec.css', 'utf8')
  const { unmount } = await renderHero()
  render(<style>{css}</style>)

  await user.click(screen.getByRole('tab', { name: '图片生成' }))
  const panel = screen.getByRole('tabpanel')
  expect(panel).toHaveClass('showcase-stage-image')
  expect(panel).toHaveAttribute('data-media', 'image')

  const mediaLayer = panel.querySelector('.showcase-media-layer')
  const scrim = panel.querySelector('.showcase-scrim')
  const bgImage = panel.querySelector('img.showcase-media-bg')
  expect(mediaLayer).not.toBeNull()
  expect(scrim).not.toBeNull()
  expect(bgImage).not.toBeNull()
  if (!mediaLayer || !scrim || !bgImage) {
    throw new Error('Expected image showcase media elements')
  }

  expect(getComputedStyle(mediaLayer).overflow).toBe('hidden')
  expect(getComputedStyle(mediaLayer).borderRadius).toBe(
    getComputedStyle(panel).borderRadius
  )
  expect(getComputedStyle(scrim).zIndex).toBe('1')
  expect(bgImage).toHaveStyle({
    transformOrigin: '68% 52%',
    willChange: 'transform',
  })
  expect(getComputedStyle(bgImage).animation).toBe(
    'showcaseImageZoom 5s linear forwards'
  )
  expect(css).toMatch(
    /@keyframes\s+showcaseImageZoom\s*\{\s*from\s*\{\s*transform:\s*scale\(1\);?\s*\}\s*to\s*\{\s*transform:\s*scale\(1\.12\);?\s*\}\s*\}/
  )
  expect(css).toMatch(
    /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{\s*\.showcase-stage-image\s+img\.showcase-media-bg\s*\{\s*animation:\s*none;\s*transform:\s*none;/
  )

  unmount()
  cleanup()

  const textView = await renderHero({
    text: { media_url: 'https://cdn.example.test/hero-text.webp' },
  })
  render(<style>{css}</style>)
  const textImage = document.querySelector('img.showcase-media-bg')
  expect(textImage).not.toBeNull()
  if (!textImage) throw new Error('Expected text tab image backdrop')
  expect(getComputedStyle(textImage).animation).not.toContain(
    'showcaseImageZoom'
  )
  textView.unmount()
  cleanup()

  await renderHero({
    image: { media_url: 'https://cdn.example.test/image-reel.mp4' },
  })
  render(<style>{css}</style>)
  await user.click(screen.getByRole('tab', { name: '图片生成' }))
  const imageVideo = document.querySelector('video.showcase-media-bg')
  expect(imageVideo).not.toBeNull()
  if (!imageVideo) throw new Error('Expected image tab video backdrop')
  expect(getComputedStyle(imageVideo).animation).not.toContain(
    'showcaseImageZoom'
  )
})

test('hero pricing CTA renders with a visible resting button plate and hover feedback', async () => {
  const css = readFileSync('src/styles/elevenlabs-spec.css', 'utf8')
  await renderHero()
  render(<style>{css}</style>)

  const pricingLink = await screen.findByRole('link', {
    name: '浏览价格列表',
  })
  expect(pricingLink).toHaveAttribute('href', '/pricing')
  expect(pricingLink.closest('.hero-cta-row')).not.toBeNull()
  expect(pricingLink).toHaveClass('hero-pricing-btn')

  const styles = getComputedStyle(pricingLink)
  expect(styles.backgroundColor).toBe('var(--btn-white-bg)')
  expect(styles.backgroundColor).not.toBe('transparent')
  expect(styles.backgroundColor).not.toBe('')
  expect(styles.color).toBe('var(--btn-white-fg)')
  expect(styles.boxShadow).toContain('var(--card-paper-edge)')
  expect(styles.boxShadow).toContain('var(--shadow-sm)')
  expect(styles.boxShadow).not.toBe('none')

  expect(css).toMatch(
    /\.hero-cta-row\s+\.hero-pricing-btn:hover\s*\{[^}]*background-color:\s*var\(--btn-white-hover\)/
  )
})
