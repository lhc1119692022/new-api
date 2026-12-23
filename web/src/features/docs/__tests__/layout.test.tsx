import { readFileSync } from 'node:fs'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, assert, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import {
  buildModelDocArticle,
  buildStaticDocs,
  type DocsArticle,
} from '../data/docs-data'
import { DocsCenter } from '../index'
import { getDocsTableColumnClasses } from '../lib/docs-table'

const previousDataset = document.body.dataset.currentPage

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  if (previousDataset === undefined) {
    delete document.body.dataset.currentPage
  } else {
    document.body.dataset.currentPage = previousDataset
  }
})

async function renderDocsAt(initialEntry: string) {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/pricing') {
      return { data: { success: true, data: [], vendors: [] } }
    }
    if (url === '/api/docs_config') {
      return { data: { success: true, data: {} } }
    }
    if (url === '/api/status') {
      return { data: { success: true, data: {} } }
    }
    return { data: { success: true, data: url === '/api/notice' ? '' : {} } }
  })

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const root = createRootRoute()
  const docs = createRoute({
    getParentRoute: () => root,
    path: '/docs/',
    validateSearch: (value: Record<string, unknown>) => ({
      doc: typeof value.doc === 'string' ? value.doc : undefined,
    }),
    component: DocsCenter,
  })
  const router = createRouter({
    routeTree: root.addChildren([docs]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  })
  await router.load()

  const styles = document.createElement('style')
  styles.textContent = [
    readFileSync('src/styles/elevenlabs-spec.css', 'utf8'),
    readFileSync('src/features/docs/docs.css', 'utf8'),
  ].join('\n')
  document.head.append(styles)

  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )

  return () => styles.remove()
}

it('widens the docs article column to 840px on wide viewports without constraining the container or changing the 3-column shell', async () => {
  const removeStyles = await renderDocsAt('/docs')

  try {
    const article = await screen.findByRole('article')
    const section = document.querySelector('section[data-page="docs"]')
    const container = section?.querySelector(':scope > .el-container')
    const shell = section?.querySelector('.docs-shell')

    expect(document.body.dataset.currentPage).toBe('docs')
    assert(container && shell)

    const containerStyle = getComputedStyle(container)
    const shellStyle = getComputedStyle(shell)
    const articleStyle = getComputedStyle(article)

    expect(containerStyle.maxWidth).toBe('none')
    expect(shellStyle.gridTemplateColumns).toBe('248px minmax(0, 1fr) 204px')
    expect(shellStyle.gap).toBe('36px')
    expect(articleStyle.width).toBe('100%')
    expect(articleStyle.maxWidth).toBe('840px')
    expect(articleStyle.minWidth).toMatch(/^0(px)?$/)
    expect(articleStyle.marginLeft).toBe('auto')
    expect(articleStyle.marginRight).toBe('auto')
  } finally {
    removeStyles()
  }
})

it('prevents the mode column in task-media-ops from wrapping while keeping prose columns flexible', async () => {
  const removeStyles = await renderDocsAt('/docs?doc=task-media-ops')

  try {
    await screen.findByRole('heading', { level: 1, name: /图像生成/ })
    const section = document.querySelector('#doc-sec-tmo-modes')
    assert(section instanceof HTMLElement)
    const table = within(section).getByRole('table')
    const headers = within(table).getAllByRole('columnheader')

    expect(headers[0]).toHaveTextContent('模式')
    expect(headers[0]).toHaveClass('docs-col-compact')
    expect(getComputedStyle(headers[0]).whiteSpace).toBe('nowrap')
    expect(headers[1]).not.toHaveClass(
      'docs-col-compact',
      'docs-col-nowrap-desktop'
    )
    expect(headers[2]).not.toHaveClass(
      'docs-col-compact',
      'docs-col-nowrap-desktop'
    )
    expect(headers[3]).toHaveClass('docs-col-label')

    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(3)
    for (const [index, label] of [
      '最简同步',
      '流式保活',
      '后台异步',
    ].entries()) {
      const cells = within(rows[index]).getAllByRole('cell')
      expect(cells[0]).toHaveTextContent(label)
      expect(cells[0]).toHaveClass('docs-col-compact')
      expect(getComputedStyle(cells[0]).whiteSpace).toBe('nowrap')
      expect(getComputedStyle(cells[1]).minWidth).toBe('74.25px')
      expect(getComputedStyle(cells[1]).textWrap).toBe('balance')
      expect(cells[3]).toHaveClass('docs-col-label')
    }
  } finally {
    removeStyles()
  }
})

it('classifies short label columns across all static and representative model docs tables while keeping at least one column flexible', () => {
  const baseUrl = 'https://magirouter.com'
  const articles: DocsArticle[] = [
    ...buildStaticDocs(baseUrl),
    buildModelDocArticle('gpt-5', baseUrl, {
      name: 'GPT 系列',
      cap: 'text',
      vendor: 'OpenAI',
      models: ['gpt-5'],
    }),
    buildModelDocArticle('gemini-nano-banana-3', baseUrl, {
      name: 'Nano Banana 系列',
      cap: 'image',
      vendor: 'Google',
      models: ['gemini-nano-banana-3'],
    }),
    buildModelDocArticle('flux-3-image', baseUrl, {
      name: 'FLUX 系列',
      cap: 'image',
      vendor: 'Black Forest Labs',
      models: ['flux-3-image'],
    }),
    buildModelDocArticle('midjourney-v9', baseUrl, {
      name: 'Midjourney 系列',
      cap: 'image',
      vendor: 'Midjourney',
      models: ['midjourney-v9'],
    }),
    buildModelDocArticle('seedance-2-6', baseUrl, {
      name: 'Seedance 系列',
      cap: 'video',
      vendor: 'ByteDance',
      models: ['seedance-2-6'],
    }),
    buildModelDocArticle('deepseek-search', baseUrl, {
      name: 'DeepSeek 工具系列',
      cap: 'other',
      vendor: 'DeepSeek',
      models: ['deepseek-search'],
    }),
  ]

  const classesBySection = new Map<
    string,
    ReturnType<typeof getDocsTableColumnClasses>
  >()
  for (const article of articles) {
    for (const section of article.sections) {
      if (!section.table) continue
      const classes = getDocsTableColumnClasses(section.table)
      classesBySection.set(`${article.id}#${section.id}`, classes)

      if (section.table.headers.length >= 2) {
        const hasFlexibleColumn = classes.some(
          (colClass) =>
            colClass !== 'docs-col-compact' &&
            colClass !== 'docs-col-nowrap-desktop'
        )
        expect(hasFlexibleColumn).toBe(true)
      }
      expect(classes.at(-1)).not.toBe('docs-col-compact')
      expect(classes.at(-1)).not.toBe('docs-col-nowrap-desktop')
    }
  }

  expect(classesBySection.get('task-media-ops#tmo-modes')?.[0]).toBe(
    'docs-col-compact'
  )
  expect(classesBySection.get('overview#mt-matrix')?.[0]).toBe(
    'docs-col-compact'
  )
  expect(classesBySection.get('response-polling#rp-endpoints')?.[0]).toBe(
    'docs-col-compact'
  )
  expect(classesBySection.get('quickstart#protocol-suffixes')?.[1]).toBe(
    'docs-col-compact'
  )
  expect(classesBySection.get('client-magpie#magpie-fields')?.[0]).toBe(
    'docs-col-compact'
  )
  expect(classesBySection.get('response-async#ra-lifecycle')?.[1]).toBe(
    'docs-col-compact'
  )
  expect(classesBySection.get('response-async#ra-lifecycle')?.[2]).toBe(
    'docs-col-compact'
  )

  expect(classesBySection.get('model:gpt-5#model-overview')?.[0]).toBe(
    'docs-col-nowrap-desktop'
  )
  expect(classesBySection.get('task-batch#tb-patterns')?.[0]).toBe(
    'docs-col-nowrap-desktop'
  )
  expect(classesBySection.get('clients#other-apps-table')?.[0]).toBe(
    'docs-col-nowrap-desktop'
  )

  for (const sectionId of [
    'ec-http',
    'ec-relay',
    'ec-image',
    'ec-video-audio',
  ]) {
    expect(classesBySection.get(`error-codes#${sectionId}`)).toEqual([
      '',
      '',
      '',
    ])
  }
})

it('handles single-column, empty, and budget-constrained tables safely', () => {
  expect(getDocsTableColumnClasses({ headers: [], rows: [] })).toEqual([])
  expect(
    getDocsTableColumnClasses({ headers: ['唯一列'], rows: [['内容']] })
  ).toEqual([''])

  const multiShort = getDocsTableColumnClasses({
    headers: ['字段一', '字段二', '字段三', '说明'],
    rows: [
      [
        '一二三四五六七八',
        '一二三四五六七八',
        '一二三四五六七八',
        '长说明内容',
      ],
    ],
  })
  const nowrapCount = multiShort.filter(
    (colClass) =>
      colClass === 'docs-col-compact' || colClass === 'docs-col-nowrap-desktop'
  ).length
  expect(nowrapCount).toBeLessThanOrEqual(2)
  expect(multiShort[3]).not.toBe('docs-col-compact')
  expect(multiShort[3]).not.toBe('docs-col-nowrap-desktop')
})
