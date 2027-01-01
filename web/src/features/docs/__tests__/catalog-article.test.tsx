import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import {
  buildDocMarkdown,
  buildDocsModelFamilies,
  buildModelDocArticle,
} from '../data/docs-data'
import { DocsCenter } from '../index'
import { renderSectionsToMarkdown } from '../lib/docs-config'

async function showDocs(
  doc: string | undefined,
  catalog: () => Promise<object[]>,
  options?: {
    statusData?: Record<string, unknown>
    docsConfig?: Record<string, unknown>
  }
) {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/pricing') {
      return { data: { success: true, data: await catalog(), vendors: [] } }
    }
    if (url === '/api/docs_config') {
      return { data: { success: true, data: options?.docsConfig ?? {} } }
    }
    if (url === '/api/status') {
      return { data: { success: true, data: options?.statusData ?? {} } }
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
    history: createMemoryHistory({
      initialEntries: [doc ? `/docs?doc=${encodeURIComponent(doc)}` : '/docs'],
    }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return router
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('shows the documentation without the public site footer', async () => {
  await showDocs(undefined, async () => [])
  expect(await screen.findByRole('heading', { level: 1 })).toBeVisible()
  expect(screen.queryByRole('contentinfo', { hidden: true })).toBeNull()
})

it('opens all six document export actions from the keyboard and returns focus on Escape', async () => {
  await showDocs(undefined, async () => [])
  const user = userEvent.setup()
  const trigger = await screen.findByRole('button', { name: '复制 Markdown' })
  trigger.focus()
  await user.keyboard('{ArrowDown}')
  expect(await screen.findByRole('menu')).toBeVisible()
  const actions = screen.getAllByRole('menuitem')
  expect(actions).toHaveLength(6)
  await user.keyboard('{End}')
  expect(actions[5]).toHaveFocus()
  await user.keyboard('{Escape}')
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  expect(trigger).toHaveFocus()
})

it('keeps the requested model link pending, then renders only a catalog-backed article', async () => {
  let resolveCatalog: (models: object[]) => void = () => {
    throw new Error('Uninitialized catalog')
  }
  const pending = new Promise<object[]>((resolve) => {
    resolveCatalog = resolve
  })
  await showDocs('model:catalog-only', () => pending)
  expect(await screen.findByRole('heading', { name: 'Loading' })).toBeVisible()
  expect(
    screen.queryByRole('heading', { name: 'Model documentation unavailable' })
  ).not.toBeInTheDocument()
  await act(async () => {
    resolveCatalog([
      {
        id: 1,
        model_name: 'catalog-only',
        supported_endpoint_types: ['openai'],
      },
    ])
    await pending
  })
  expect(
    await screen.findByRole('heading', { name: 'catalog-only' })
  ).toBeVisible()
})

it('leaves an unknown model deep link in place until the user returns to the directory', async () => {
  const user = userEvent.setup()
  const router = await showDocs('model:absent', async () => [])
  expect(
    await screen.findByRole('heading', {
      name: 'Model documentation unavailable',
    })
  ).toBeVisible()
  expect(router.state.location.search.doc).toBe('model:absent')
  expect(document.body).not.toHaveTextContent(
    '可直接通过 MagiRouter 统一密钥调用'
  )
  await user.click(screen.getByRole('link', { name: 'Back to documentation' }))
  expect(
    await screen.findByRole('heading', { level: 1, name: '快速开始' })
  ).toBeVisible()
})

it('reports a catalog error without inventing a model document', async () => {
  await showDocs('model:unknown', async () => {
    throw new Error('Offline')
  })
  expect(
    await screen.findByRole('heading', { name: 'Failed to load models' })
  ).toBeVisible()
  expect(
    screen.queryByRole('heading', { name: 'unknown' })
  ).not.toBeInTheDocument()
})

it('keeps all API overview model families collapsed by default and toggles per modality', async () => {
  const user = userEvent.setup()
  await showDocs(undefined, async () => [
    {
      id: 1,
      model_name: 'gpt-5',
      supported_endpoint_types: ['openai'],
    },
    {
      id: 2,
      model_name: 'custom-text-model',
      supported_endpoint_types: ['openai'],
    },
    {
      id: 3,
      model_name: 'custom-image-model',
      supported_endpoint_types: ['image'],
    },
  ])

  const gptFamilyButton = await screen.findByRole('button', {
    name: /GPT 系列/,
  })
  const otherFamilyButtons = screen.getAllByRole('button', {
    name: /其他 系列/,
  })

  expect(gptFamilyButton).toHaveAttribute('aria-expanded', 'false')
  expect(otherFamilyButtons).toHaveLength(2)
  for (const button of otherFamilyButtons) {
    expect(button).toHaveAttribute('aria-expanded', 'false')
  }
  expect(
    screen.queryByRole('button', { name: 'gpt-5' })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'custom-text-model' })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'custom-image-model' })
  ).not.toBeInTheDocument()

  await user.click(otherFamilyButtons[0])
  expect(otherFamilyButtons[0]).toHaveAttribute('aria-expanded', 'true')
  expect(otherFamilyButtons[1]).toHaveAttribute('aria-expanded', 'false')
  expect(
    screen.getByRole('button', { name: 'custom-text-model' })
  ).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'custom-image-model' })
  ).not.toBeInTheDocument()

  await user.click(otherFamilyButtons[0])
  expect(otherFamilyButtons[0]).toHaveAttribute('aria-expanded', 'false')
  expect(
    screen.queryByRole('button', { name: 'custom-text-model' })
  ).not.toBeInTheDocument()
})

it('expands only the active model family when opening a model deep link', async () => {
  await showDocs('model:claude-sonnet-4-6', async () => [
    {
      id: 1,
      model_name: 'gpt-5',
      supported_endpoint_types: ['openai'],
    },
    {
      id: 2,
      model_name: 'claude-sonnet-4-6',
      supported_endpoint_types: ['anthropic'],
    },
  ])

  expect(
    await screen.findByRole('heading', { name: 'claude-sonnet-4-6' })
  ).toBeVisible()
  expect(screen.getByRole('button', { name: /GPT 系列/ })).toHaveAttribute(
    'aria-expanded',
    'false'
  )
  expect(screen.getByRole('button', { name: /Claude 系列/ })).toHaveAttribute(
    'aria-expanded',
    'true'
  )
})

it('syncs bare entry domains from api_info without appending /v1 and picks live example models automatically', async () => {
  await showDocs(
    undefined,
    async () => [
      {
        id: 1,
        model_name: 'gpt-9-live',
        supported_endpoint_types: ['openai'],
      },
      {
        id: 2,
        model_name: 'claude-live-5',
        supported_endpoint_types: ['anthropic'],
      },
    ],
    {
      statusData: {
        server_address: 'https://api.custom.test',
        api_info_enabled: true,
        api_info: [
          {
            id: 1,
            route: '香港直连',
            url: 'https://hk.custom.test',
            description: '亚洲低延迟入口',
            color: 'blue',
          },
          {
            id: 2,
            route: '海外备选',
            url: 'https://legacy.custom.test/v1',
            description: '海外备选线路',
            color: 'green',
          },
        ],
      },
    }
  )

  expect(await screen.findByText('香港直连')).toBeVisible()
  expect(screen.getByText('亚洲低延迟入口')).toBeVisible()
  expect(screen.getByText('海外备选线路')).toBeVisible()
  expect(screen.getAllByText('https://hk.custom.test').length).toBeGreaterThan(
    0
  )
  expect(
    screen.getAllByText('https://legacy.custom.test').length
  ).toBeGreaterThan(0)
  expect(document.body).not.toHaveTextContent('https://hk.custom.test/v1')
  expect(document.body).not.toHaveTextContent('https://legacy.custom.test/v1')
  expect(document.body).not.toHaveTextContent('cn.magirouter.com')
  expect(document.body).toHaveTextContent('gpt-9-live')
})

it('merges compact domain table and model-first protocol table into quickstart without top tabs or /v1 preaching', async () => {
  await showDocs(undefined, async () => [])

  expect(
    await screen.findByRole('heading', { level: 1, name: '快速开始' })
  ).toBeVisible()
  expect(
    screen.queryByRole('navigation', { name: '文档分区导航' })
  ).not.toBeInTheDocument()
  expect(screen.getByRole('heading', { name: '可用域名' })).toBeVisible()
  expect(screen.getByRole('heading', { name: '按模型选择协议' })).toBeVisible()
  const tables = screen.getAllByRole('table')
  expect(tables.length).toBeGreaterThanOrEqual(2)
  expect(within(tables[0]).getByText('线路')).toBeVisible()
  expect(within(tables[0]).getByText('接口地址')).toBeVisible()
  expect(within(tables[0]).getByText('适用环境')).toBeVisible()
  expect(
    within(tables[0]).getAllByRole('button', { name: /复制域名/ }).length
  ).toBeGreaterThan(0)
  expect(
    within(tables[0]).getAllByRole('button', { name: /测试延迟/ }).length
  ).toBeGreaterThan(0)
  expect(within(tables[1]).getByText('协议（自动拼接路径）')).toBeVisible()
  expect(within(tables[1]).getByText('厂家')).toBeVisible()
  expect(within(tables[1]).getByText('常见模型')).toBeVisible()
  expect(within(tables[1]).queryByText('常见客户端')).not.toBeInTheDocument()
  expect(within(tables[1]).getByText('Responses 协议')).toBeVisible()
  expect(within(tables[1]).getByText('Chat 协议')).toBeVisible()
  expect(within(tables[1]).getByText('Messages 协议')).toBeVisible()
  expect(within(tables[1]).getByText('Gemini 原生协议')).toBeVisible()
  expect(within(tables[1]).getByText('Anthropic').closest('code')).toBeNull()
  expect(within(tables[1]).getByText('Google').closest('code')).toBeNull()
  expect(document.querySelector('#doc-sec-auth')).not.toBeNull()
  expect(document.body).toHaveTextContent('/v1/v1/')
  expect(document.body).not.toHaveTextContent('免 /v1')
  expect(document.body).not.toHaveTextContent('重要：填写域名时不要自己加 /v1')
  expect(
    screen.queryByRole('button', { name: '可用域名与环境' })
  ).not.toBeInTheDocument()
})

it('merges 应用接入, 接口协议, 场景与任务, and 账户与排查 under 接入与使用 with 应用接入 first', async () => {
  const user = userEvent.setup()
  await showDocs(undefined, async () => [])

  expect(
    await screen.findByRole('heading', { level: 1, name: '快速开始' })
  ).toBeVisible()
  expect(
    screen.queryByRole('heading', { name: '接口端点与调用示例' })
  ).not.toBeInTheDocument()

  const sidebar = screen.getByRole('complementary', { name: '文档目录' })
  const sidebarText = sidebar.textContent ?? ''
  expect(sidebarText).not.toContain('代码与 SDK 接入')

  const startIdx = sidebarText.indexOf('开始使用')
  const quickstartIdx = sidebarText.indexOf('快速开始')
  const overviewIdx = sidebarText.indexOf('模型总览')
  const errorIdx = sidebarText.indexOf('常见错误排查')
  const guideIdx = sidebarText.indexOf('接入与使用')
  const appIdx = sidebarText.indexOf('应用接入')
  const ccsIdx = sidebarText.indexOf('CC Switch')
  const magpieIdx = sidebarText.indexOf('Magpie')
  const codexIdx = sidebarText.indexOf('Codex')
  const ccIdx = sidebarText.indexOf('Claude Code')
  const wbIdx = sidebarText.indexOf('WorkBuddy')
  const otherIdx = sidebarText.indexOf('其他桌面软件')
  const protoIdx = sidebarText.indexOf('接口协议')
  const taskIdx = sidebarText.indexOf('场景与任务')
  const accountIdx = sidebarText.indexOf('账户与排查')
  const modelIdx = sidebarText.indexOf('模型目录')

  expect(startIdx).toBeGreaterThanOrEqual(0)
  expect(overviewIdx).toBeGreaterThan(quickstartIdx)
  expect(errorIdx).toBeGreaterThan(overviewIdx)
  expect(guideIdx).toBeGreaterThan(errorIdx)
  expect(appIdx).toBeGreaterThan(guideIdx)
  expect(magpieIdx).toBeGreaterThan(ccsIdx)
  expect(codexIdx).toBeGreaterThan(magpieIdx)
  expect(ccIdx).toBeGreaterThan(codexIdx)
  expect(wbIdx).toBeGreaterThan(ccIdx)
  expect(otherIdx).toBeGreaterThan(wbIdx)
  expect(protoIdx).toBeGreaterThan(otherIdx)
  expect(taskIdx).toBeGreaterThan(protoIdx)
  expect(accountIdx).toBeGreaterThan(taskIdx)
  expect(modelIdx).toBeGreaterThan(accountIdx)

  const appsToggle = within(sidebar).getByRole('button', { name: /应用接入/ })
  const protocolsToggle = within(sidebar).getByRole('button', {
    name: /接口协议/,
  })
  const tasksToggle = within(sidebar).getByRole('button', {
    name: /场景与任务/,
  })
  const accountToggle = within(sidebar).getByRole('button', {
    name: /账户与排查/,
  })

  expect(appsToggle).toHaveAttribute('aria-expanded', 'true')
  expect(appsToggle).toHaveTextContent('8')
  const qoderIdx = sidebarText.indexOf('Qoder CN')
  const harnessIdx = sidebarText.indexOf('DeepSeek Harness 桌面端')
  expect(qoderIdx).toBeGreaterThan(wbIdx)
  expect(harnessIdx).toBeGreaterThan(qoderIdx)
  expect(harnessIdx).toBeLessThan(otherIdx)
  expect(protocolsToggle).toHaveAttribute('aria-expanded', 'false')
  expect(protocolsToggle).toHaveTextContent('4')
  expect(tasksToggle).toHaveAttribute('aria-expanded', 'false')
  expect(tasksToggle).toHaveTextContent('7')
  expect(accountToggle).toHaveAttribute('aria-expanded', 'false')
  expect(accountToggle).toHaveTextContent('4')

  expect(
    within(sidebar).queryByRole('button', { name: /OpenAI Responses API/ })
  ).not.toBeInTheDocument()
  expect(
    within(sidebar).queryByRole('button', { name: '计费与余额查询' })
  ).not.toBeInTheDocument()

  await user.click(accountToggle)
  expect(accountToggle).toHaveAttribute('aria-expanded', 'true')
  expect(
    within(sidebar).getByRole('button', { name: '计费与余额查询' })
  ).toBeVisible()
  expect(
    within(accountToggle.parentElement ?? sidebar).queryByRole('button', {
      name: '常见错误排查',
    })
  ).not.toBeInTheDocument()

  await user.click(protocolsToggle)
  expect(protocolsToggle).toHaveAttribute('aria-expanded', 'true')
  await user.click(
    within(sidebar).getByRole('button', { name: /OpenAI Responses API/ })
  )
  expect(
    await screen.findByRole('heading', {
      level: 1,
      name: 'OpenAI Responses API',
    })
  ).toBeVisible()
  expect(
    screen.getByRole('heading', { name: '接口端点与调用示例' })
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'cURL' })).toBeVisible()
})

it('auto-expands 账户与排查 when opening a resource deep link', async () => {
  await showDocs('billing-model', async () => [])
  expect(
    await screen.findByRole('heading', { level: 1, name: '计费与余额查询' })
  ).toBeVisible()
  const sidebar = screen.getByRole('complementary', { name: '文档目录' })
  expect(
    within(sidebar).getByRole('button', { name: /账户与排查/ })
  ).toHaveAttribute('aria-expanded', 'true')
  expect(
    within(sidebar).getByRole('button', { name: '计费与余额查询' })
  ).toBeVisible()
})

it('renders standalone app integration sub-pages without interactive tab hiding', async () => {
  const user = userEvent.setup()
  await showDocs('client-cc-switch', async () => [], {
    statusData: {
      server_address: 'https://main.custom.test',
      api_info_enabled: true,
      api_info: [
        {
          id: 1,
          route: '主线',
          url: 'https://main.custom.test',
          description: '默认线路',
          color: 'blue',
        },
        {
          id: 2,
          route: '备用线',
          url: 'https://backup.custom.test/v1',
          description: '备选线路',
          color: 'green',
        },
      ],
    },
  })

  expect(
    await screen.findByRole('heading', { level: 1, name: 'CC Switch' })
  ).toBeVisible()
  expect(
    (await screen.findAllByText('https://main.custom.test')).length
  ).toBeGreaterThan(0)
  expect(document.body).not.toHaveTextContent('免 /v1')

  const sidebar = screen.getByRole('complementary', { name: '文档目录' })

  await user.click(within(sidebar).getByRole('button', { name: 'Codex' }))
  expect(
    await screen.findByRole('heading', { level: 1, name: 'Codex' })
  ).toBeVisible()
  expect(document.body).toHaveTextContent('wire_api = "responses"')
  expect(document.body).toHaveTextContent('https://main.custom.test')

  await user.click(within(sidebar).getByRole('button', { name: 'Claude Code' }))
  expect(
    await screen.findByRole('heading', { level: 1, name: 'Claude Code' })
  ).toBeVisible()
  expect(document.body).toHaveTextContent('ANTHROPIC_BASE_URL')
  expect(document.body).toHaveTextContent(
    'https://main.custom.test/v1/v1/messages'
  )

  await user.click(within(sidebar).getByRole('button', { name: 'Magpie' }))
  expect(
    await screen.findByRole('heading', { level: 1, name: 'Magpie' })
  ).toBeVisible()
  expect(document.body).toHaveTextContent('按目标模型选择')
  expect(document.body).toHaveTextContent('不要优先选 Chat')
  expect(
    within(screen.getByRole('table'))
      .getByText('https://main.custom.test')
      .closest('code')
  ).toHaveClass('docs-code-nowrap')
  expect(
    screen.getByRole('button', { name: /前往「快速开始」确认按模型选择协议/ })
  ).toBeVisible()

  await user.click(within(sidebar).getByRole('button', { name: 'WorkBuddy' }))
  expect(
    await screen.findByRole('heading', { level: 1, name: 'WorkBuddy' })
  ).toBeVisible()
  expect(screen.getByText(/只有主动开启「自定义协议」/)).toBeVisible()
  await user.click(within(sidebar).getByRole('button', { name: 'Qoder CN' }))
  expect(
    await screen.findByRole('heading', { level: 1, name: 'Qoder CN' })
  ).toBeVisible()
  expect(screen.getByText(/会逐个校验 Model ID/)).toBeVisible()

  await user.click(
    within(sidebar).getByRole('button', { name: 'DeepSeek Harness 桌面端' })
  )
  expect(
    await screen.findByRole('heading', {
      level: 1,
      name: 'DeepSeek Harness 桌面端',
    })
  ).toBeVisible()
  expect(screen.getByText(/选择模型也会更改新会话的默认模型/)).toBeVisible()
  expect(
    within(screen.getByRole('table')).getByText(
      'https://main.custom.test/v1beta'
    )
  ).toBeVisible()

  await user.click(
    within(sidebar).getByRole('button', { name: '其他桌面软件' })
  )
  expect(
    await screen.findByRole('heading', { level: 1, name: '其他桌面软件' })
  ).toBeVisible()
})

it('provides comprehensive troubleshooting covering HTTP, relay, image, video, and audio errors without a fake URL bar', async () => {
  await showDocs('error-codes', async () => [])
  expect(
    await screen.findByRole('heading', { level: 1, name: '常见错误排查' })
  ).toBeVisible()
  expect(document.body).not.toHaveTextContent('HTTP Status Reference')
  expect(
    screen.getByRole('heading', { name: /认证、权限与请求参数状态码/ })
  ).toBeVisible()
  expect(
    screen.getByRole('heading', { name: /中转网关、网络与对话流式常见报错/ })
  ).toBeVisible()
  expect(
    screen.getByRole('heading', { name: /图像生成与编辑常见报错/ })
  ).toBeVisible()
  expect(
    screen.getByRole('heading', { name: /视频生成、音频与异步任务常见报错/ })
  ).toBeVisible()
  expect(document.body).toHaveTextContent('artifact_expired')
  expect(document.body).toHaveTextContent('Task timed out')
  expect(document.body).toHaveTextContent('request id')
})

it('documents real /v1/files support and notes /v1/batches is not exposed', async () => {
  await showDocs('task-batch', async () => [])
  expect(
    await screen.findByRole('heading', { level: 1, name: '文件上传与批量处理' })
  ).toBeVisible()
  expect(document.body).toHaveTextContent('/v1/files')
  expect(document.body).toHaveTextContent('/v1/batches')
  expect(document.body).toHaveTextContent('暂未开放')
})

it('shows contracted native image and specialist transcription endpoints in the overview without inferring the alias', async () => {
  await showDocs('overview', async () => [
    {
      id: 1,
      model_name: 'native-photo',
      model_contract: {
        version: 'rev',
        variants: [
          {
            category: 'image',
            protocol: 'google-images',
            endpoints: ['gemini'],
            group: 'shared',
            capabilities: {},
          },
        ],
      },
    },
    {
      id: 2,
      model_name: 'transcriber',
      tags: '@mr:catalog:v1=transcription',
      supported_endpoint_types: ['audio-transcriptions'],
      model_contract: { version: 'rev', variants: [] },
    },
  ])
  expect(
    await screen.findByText('/v1beta/models/...:generateContent')
  ).toBeVisible()
  expect(screen.getByText('/audio/transcriptions')).toBeVisible()
  expect(screen.queryByText('/audio/speech')).toBeNull()
})

it('filters the model overview directory by modality and opens the selected model doc', async () => {
  const user = userEvent.setup()
  await showDocs('overview', async () => [
    {
      id: 1,
      model_name: 'gpt-live-text',
      supported_endpoint_types: ['openai'],
      description: '高速对话模型',
    },
    {
      id: 2,
      model_name: 'flux-live-image',
      supported_endpoint_types: ['image-generation'],
      description: '高质量图像模型',
    },
  ])

  expect(
    await screen.findByRole('heading', { level: 1, name: '模型总览' })
  ).toBeVisible()
  expect(
    await screen.findByRole('button', { name: 'gpt-live-text' })
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'flux-live-image' })).toBeVisible()

  await user.click(screen.getByRole('tab', { name: /图像生成/ }))
  expect(
    screen.queryByRole('button', { name: 'gpt-live-text' })
  ).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'flux-live-image' })).toBeVisible()

  await user.click(screen.getByRole('button', { name: 'flux-live-image' }))
  expect(
    await screen.findByRole('heading', { level: 1, name: 'flux-live-image' })
  ).toBeVisible()
})

it('applies docs_config overrides for hidden chapters, custom markdown articles, and model overrides', async () => {
  const user = userEvent.setup()
  await showDocs(
    'custom-guide',
    async () => [
      {
        id: 1,
        model_name: 'hidden-model',
        supported_endpoint_types: ['openai'],
      },
      {
        id: 2,
        model_name: 'special-video-v2',
        supported_endpoint_types: ['video'],
      },
    ],
    {
      statusData: {
        server_address: 'https://gateway.custom.test',
      },
      docsConfig: {
        articles: [
          { id: 'task-batch', hidden: true },
          {
            id: 'custom-guide',
            group: '快速开始',
            title: '定制接入说明',
            summary: '来自后台配置的自定义章节',
            markdown:
              '## 1. 自定义小节\n\n请访问 {{V1_URL}} 调用接口。\n\n## 2. 注意事项\n\n支持 Markdown 表格与列表。',
          },
        ],
        model_overrides: [
          { model_id: 'hidden-model', hidden: true },
          {
            model_id: 'special-video-v2',
            family_name: '专属视频系列',
            cap: 'video',
            summary: '后台覆写的视频模型简介',
            endpoint_path: '/v1/videos/generations',
            markdown:
              '## 专属参数\n\n调用 {{MODEL}} 时可传入 `resolution=1080p`，端点为 {{V1_URL}}。',
          },
        ],
      },
    }
  )

  expect(
    await screen.findByRole('heading', { level: 1, name: '定制接入说明' })
  ).toBeVisible()
  expect(screen.getByRole('button', { name: '1. 自定义小节' })).toBeVisible()
  expect(screen.getByRole('button', { name: '2. 注意事项' })).toBeVisible()
  expect(document.body).toHaveTextContent('https://gateway.custom.test/v1')
  await user.click(screen.getByRole('button', { name: /场景与任务/ }))
  expect(screen.getByRole('button', { name: '同步与流式输出' })).toBeVisible()
  expect(
    screen.queryByRole('button', { name: '文件上传与批量处理' })
  ).not.toBeInTheDocument()

  const customFamilyBtn = await screen.findByRole('button', {
    name: /专属视频系列/,
  })
  expect(customFamilyBtn).toHaveAttribute('aria-expanded', 'false')
  expect(
    screen.queryByRole('button', { name: /其他 系列/ })
  ).not.toBeInTheDocument()

  await user.click(customFamilyBtn)
  await user.click(screen.getByRole('button', { name: 'special-video-v2' }))

  expect(
    await screen.findByRole('heading', { level: 1, name: 'special-video-v2' })
  ).toBeVisible()
  expect(screen.getByText('后台覆写的视频模型简介')).toBeVisible()
  expect(
    screen.getByText('https://gateway.custom.test/v1/videos/generations')
  ).toBeVisible()
  expect(document.body).toHaveTextContent('resolution=1080p')
  expect(document.body).toHaveTextContent('special-video-v2')
})

it('uses a non-streaming request when FLUX 3 is the catalog image example', async () => {
  await showDocs('task-media-ops', async () => [
    {
      id: 1,
      model_name: 'flux-3-image',
      supported_endpoint_types: ['image-generation'],
    },
  ])
  expect(await screen.findByText(/当前示例使用 FLUX 3 Image/)).toBeVisible()
  expect(document.body).toHaveTextContent('"resolution": "1k"')
  expect(document.body).toHaveTextContent('"aspect_ratio": "1:1"')
  expect(document.body).toHaveTextContent('"async": true')
  expect(document.body).not.toHaveTextContent('"stream":true')
})

it('documents lossless PNG default, minimal sync, stream keepalive, and async poll_url in image generation docs', async () => {
  await showDocs('task-media-ops', async () => [
    {
      id: 1,
      model_name: 'gpt-image-2.5',
      supported_endpoint_types: ['image-generation'],
    },
  ])

  expect(
    await screen.findByRole('heading', {
      level: 1,
      name: '图像生成、编辑与交付模式',
    })
  ).toBeVisible()
  expect(document.body).toHaveTextContent(
    'https://api.magirouter.com/v1/images/generations'
  )
  expect(document.body).toHaveTextContent('无损 PNG')
  expect(document.body).toHaveTextContent('"stream": true')
  expect(document.body).toHaveTextContent('"async": true')
  expect(document.body).toHaveTextContent('poll_url')
})

it('classifies Stage 1/2/2.5/3 multimodal families accurately without misclassifying audio or MiniMax text', () => {
  const models = [
    { id: 1, model_name: 'seedance-2-6', tags: '@mr:catalog:v1=video' },
    {
      id: 2,
      model_name: 'seed-audio-1-5-video',
      tags: '@mr:catalog:v1=audio',
    },
    { id: 3, model_name: 'minimax-m4', tags: '@mr:catalog:v1=text' },
    { id: 4, model_name: 'MiniMax-H3', tags: '@mr:catalog:v1=video' },
    {
      id: 5,
      model_name: 'minimax-speech-2.8-hd',
      tags: '@mr:catalog:v1=audio',
    },
    {
      id: 6,
      model_name: 'gemini-omni-1.2-flash-受限',
      tags: '@mr:catalog:v1=video',
    },
    {
      id: 7,
      model_name: 'gemini-3.8-flash-tts',
      tags: '@mr:catalog:v1=audio',
    },
    {
      id: 8,
      model_name: 'grok-imagine-image-2.0',
      tags: '@mr:catalog:v1=image',
    },
    {
      id: 9,
      model_name: 'grok-imagine-video-1.5-受限',
      tags: '@mr:catalog:v1=video',
    },
    { id: 10, model_name: 'midjourney-v9', tags: '@mr:catalog:v1=image' },
    { id: 11, model_name: 'midjourney-v9-4k', tags: '@mr:catalog:v1=image' },
    { id: 12, model_name: 'flux-3-image', tags: '@mr:catalog:v1=image' },
    { id: 13, model_name: 'flux-2-pro', tags: '@mr:catalog:v1=image' },
    { id: 14, model_name: 'moss-image-sft-1.0', tags: '@mr:catalog:v1=image' },
    {
      id: 15,
      model_name: 'moss-tts-2.0-flash-preview',
      tags: '@mr:catalog:v1=audio',
    },
    { id: 16, model_name: 'suno-v6', tags: '@mr:catalog:v1=audio' },
    { id: 17, model_name: 'pixverse-v7-受限', tags: '@mr:catalog:v1=video' },
    { id: 18, model_name: 'happywan', tags: '@mr:catalog:v1=video' },
    { id: 19, model_name: 'video-edit', tags: '@mr:catalog:v1=other' },
    { id: 20, model_name: 'codex-auto-review', tags: '@mr:catalog:v1=text' },
    { id: 21, model_name: 'relayvsr-upscale', tags: '@mr:catalog:v1=other' },
    {
      id: 22,
      model_name: 'seedance-2-5-按条-受限',
      tags: '@mr:catalog:v1=video',
    },
    {
      id: 23,
      model_name: 'magi-2-视参免费-受限',
      tags: '@mr:catalog:v1=video',
    },
    { id: 24, model_name: 'deepseek-search', tags: '@mr:catalog:v1=other' },
    { id: 25, model_name: 'deepseek-fetch', tags: '@mr:catalog:v1=other' },
  ]
  const families = buildDocsModelFamilies(models as never[])
  const lookup = (modelId: string) =>
    families.find((family) => family.models.includes(modelId))

  expect(lookup('deepseek-search')?.cap).toBe('other')
  expect(lookup('deepseek-search')?.vendor).toBe('DeepSeek')
  expect(lookup('deepseek-search')?.name).toBe('DeepSeek 工具系列')
  expect(lookup('deepseek-fetch')?.cap).toBe('other')
  expect(lookup('deepseek-fetch')?.vendor).toBe('DeepSeek')
  expect(lookup('deepseek-fetch')?.name).toBe('DeepSeek 工具系列')

  expect(lookup('seedance-2-6')?.cap).toBe('video')
  expect(lookup('seedance-2-5-按条-受限')?.cap).toBe('video')
  expect(lookup('magi-2-视参免费-受限')?.cap).toBe('video')
  expect(lookup('seed-audio-1-5-video')?.cap).toBe('audio')
  expect(lookup('minimax-m4')?.cap).toBe('text')
  expect(lookup('MiniMax-H3')?.cap).toBe('video')
  expect(lookup('minimax-speech-2.8-hd')?.cap).toBe('audio')
  expect(lookup('gemini-omni-1.2-flash-受限')?.cap).toBe('video')
  expect(lookup('gemini-3.8-flash-tts')?.cap).toBe('audio')
  expect(lookup('grok-imagine-image-2.0')?.cap).toBe('image')
  expect(lookup('grok-imagine-video-1.5-受限')?.cap).toBe('video')
  expect(lookup('midjourney-v9')?.cap).toBe('image')
  expect(lookup('midjourney-v9-4k')?.cap).toBe('image')
  expect(lookup('flux-3-image')?.cap).toBe('image')
  expect(lookup('flux-2-pro')?.cap).toBe('image')
  expect(lookup('moss-image-sft-1.0')?.cap).toBe('image')
  expect(lookup('moss-tts-2.0-flash-preview')?.cap).toBe('audio')
  expect(lookup('suno-v6')?.cap).toBe('audio')
  expect(lookup('pixverse-v7-受限')?.cap).toBe('video')
  expect(lookup('happywan')?.cap).toBe('video')
  expect(lookup('video-edit')?.cap).toBe('other')
  expect(lookup('video-edit')?.vendor).toBe('ComfyUI')
  expect(lookup('video-edit')?.name).toBe('视频处理工具')
  expect(lookup('relayvsr-upscale')?.cap).toBe('other')
  expect(lookup('relayvsr-upscale')?.vendor).toBe('ComfyUI')
  expect(lookup('relayvsr-upscale')?.name).toBe('RelayVSR 超分系列')
  expect(lookup('codex-auto-review')?.name).toBe('GPT 系列')
})

it('sorts model catalog families within each modality using Model Plaza vendor order', () => {
  const models = [
    { id: 1, model_name: 'kimi-k3', vendor_id: 9, vendor_name: 'Moonshot AI' },
    { id: 2, model_name: 'gpt-5', vendor_id: 3, vendor_name: 'OpenAI' },
    {
      id: 3,
      model_name: 'deepseek-v4',
      vendor_id: 5,
      vendor_name: 'DeepSeek',
    },
    {
      id: 4,
      model_name: 'claude-sonnet-5',
      vendor_id: 2,
      vendor_name: 'Anthropic',
    },
    {
      id: 5,
      model_name: 'gemini-3-pro',
      vendor_id: 22,
      vendor_name: 'Gemini',
    },
  ]
  const families = buildDocsModelFamilies(models as never[], undefined, {
    vendors: [
      { id: 9, name: 'Moonshot AI' },
      { id: 3, name: 'OpenAI' },
      { id: 5, name: 'DeepSeek' },
      { id: 2, name: 'Anthropic' },
      { id: 22, name: 'Gemini' },
    ],
    vendorOrder: ['Anthropic', 'OpenAI', 'DeepSeek', 'Google', 'Moonshot AI'],
  })
  expect(families.map((family) => family.name)).toEqual([
    'Claude 系列',
    'GPT 系列',
    'DeepSeek 系列',
    'Gemini 系列',
    'Kimi 系列',
  ])
})

it('uses the selected video model limits for every generated snippet and the parameter table', () => {
  const model = {
    id: 1,
    model_name: 'MiniMax-H3-量化版-受限',
    quota_type: 0,
    model_ratio: 0,
    completion_ratio: 1,
    enable_groups: ['public'],
    tags: '@mr:vcap:v1=m:t2v+i2v+ref2v;r:768p;d:7-12;ri:4;rv:0;ra:0',
    supported_endpoint_types: ['openai-video'],
  }
  const article = buildModelDocArticle(
    model.model_name,
    'https://example.com',
    {
      name: 'H3',
      cap: 'video',
      vendor: 'MiniMax',
      models: [model.model_name],
    },
    model
  )
  const params = article.sections.find((s) => s.id === 'model-params')
  expect(params?.table?.rows).toEqual(
    expect.arrayContaining([
      expect.arrayContaining(['resolution', '768p']),
      expect.arrayContaining(['reference_videos']),
      expect.arrayContaining(['reference_audios']),
    ])
  )
  expect(JSON.stringify(params)).toContain('7–12')
  for (const body of Object.values(article.snippets)) {
    expect(body).toContain('"resolution": "768p"')
    expect(body).toContain('"duration": 7')
    expect(body).not.toContain('messages')
  }
})

it('does not repeat outdated video limits in the catalog-backed article', () => {
  const model = {
    id: 1,
    model_name: 'gemini-omni-1.1-flash-受限',
    description: 'Gemini Omni 1.1（3–15s）',
    tags: '多模态参考,@mr:vcap:v1=d:3-15;rv:3',
    quota_type: 0,
    model_ratio: 0,
    completion_ratio: 1,
    enable_groups: ['default'],
    supported_endpoint_types: ['openai-video'],
  }
  const article = buildModelDocArticle(
    model.model_name,
    'https://example.com',
    {
      cap: 'video',
      name: 'Omni',
      vendor: 'Google',
      models: [model.model_name],
    },
    model
  )
  expect(article.summary).toContain('3–10s')
  expect(article.summary).not.toContain('3–15s')
  expect(model.description).toContain('3–15s')
})

it('keeps verified limits visible alongside custom video documentation', () => {
  const article = buildModelDocArticle(
    'kling-4.5-样片-受限',
    'https://example.com',
    {
      name: 'Kling',
      vendor: 'Kling',
      cap: 'video',
      models: ['kling-4.5-样片-受限'],
    },
    undefined,
    {
      override: {
        model_id: 'kling-4.5-样片-受限',
        markdown: '## 提示\n\n请使用 {{MODEL}}。',
      },
    }
  )
  expect(article.markdown).toContain('请使用 kling-4.5-样片-受限。')
  expect(article.markdown).toContain('4–45')
  expect(article.markdown).toContain('reference_videos')
})

it('lists Vidu reference-mode limits separately from the eight-second image mode', () => {
  const article = buildModelDocArticle('vidu2.0', 'https://example.com', {
    name: 'Vidu',
    cap: 'video',
    vendor: 'Vidu',
    models: ['vidu2.0'],
  })
  const rows = article.sections.find((s) => s.id === 'model-params')?.table
    ?.rows
  expect(rows).toEqual(
    expect.arrayContaining([
      expect.arrayContaining(['ref2v', '4 s', '360p / 720p']),
      expect.arrayContaining(['i2v', '8 s', '720p']),
      expect.arrayContaining(['i2v', '4 s', '360p / 720p / 1080p']),
    ])
  )
  expect(JSON.parse(article.snippets.json)).toMatchObject({
    duration: 4,
    resolution: '720p',
  })
})

it('distinguishes the V8.2 discount grid from Fast and the Niji single-image endpoint', () => {
  const base = 'https://example.com'
  const model = 'midjourney-v8.2'
  const family = {
    name: 'Midjourney',
    vendor: 'Midjourney',
    cap: 'image' as const,
    models: [model],
  }
  const discount = buildModelDocArticle(model, base, family, {
    id: 1,
    model_name: model,
    quota_type: 1,
    model_ratio: 1,
    completion_ratio: 1,
    enable_groups: ['「生图」特惠'],
    supported_endpoint_types: ['image-generation'],
  })
  expect(discount.endpoints).toEqual([
    { method: 'POST', path: '/v1/images/generations' },
  ])
  expect(JSON.parse(discount.snippets.json)).toMatchObject({
    model,
    size: '16:9',
    n: 1,
  })
  expect(JSON.parse(discount.responseJson ?? '').data).toHaveLength(4)
  const text = JSON.stringify(discount.sections)
  expect(text).toContain('1024')
  expect(text).toContain('--ar')
  expect(text).not.toContain('custom_id')
  const shared = buildModelDocArticle(model, base, family)
  expect(JSON.stringify(shared.sections)).toContain('「生图」专线')
  expect(shared.endpoints).toHaveLength(2)
  const niji = buildModelDocArticle('midjourney-niji-8', base, family)
  expect(niji.endpoints).toHaveLength(1)
  expect(JSON.parse(niji.responseJson ?? '').data).toHaveLength(1)
  expect(JSON.stringify(niji.sections)).toContain('input_images')
  expect(JSON.stringify(niji.sections)).toContain('--oref')
  expect(JSON.stringify(niji.sections)).not.toContain('4 张候选图')
})

it.each([
  ['wan-3.0-特惠', '3–15', '≤ 10'],
  ['magi-2', '4–30', '≤ 10'],
  ['kling-4.5', '3–45', '480p / 1080p'],
  ['happywan-特惠', '10–45', '≤ 50'],
  ['happywan-prime-特惠', '10–45', '≤ 50'],
])(
  'publishes relay limits and URL requirements for %s',
  (model, duration, hint) => {
    const article = buildModelDocArticle(model, 'https://example.com', {
      name: 'Video',
      cap: 'video',
      vendor: 'Studio',
      models: [model],
    })
    expect(article.endpoints?.[0]).toEqual({
      method: 'POST',
      path: '/v1/videos',
    })
    expect(JSON.parse(article.snippets.json)).toMatchObject({
      model,
      duration: expect.any(Number),
      aspect_ratio: '16:9',
    })
    const text = JSON.stringify(article.sections)
    expect(text).toContain(duration)
    expect(text).toContain(hint)
    expect(text).toContain('HTTPS')
    expect(text).not.toContain('reference_video_durations')
  }
)

it('documents V9-单张 as one synchronous image without candidate actions', () => {
  const model = 'midjourney-v9-单张'
  const family = {
    name: 'Midjourney 系列',
    vendor: 'Midjourney',
    cap: 'image' as const,
    models: [model],
  }
  const base = 'https://magirouter.com'
  const article = buildModelDocArticle(model, base, family)
  const endpoint = '/v1/images/generations'
  expect(article.endpoints).toEqual([{ method: 'POST', path: endpoint }])
  expect(JSON.parse(article.responseJson ?? '').data).toEqual([
    { url: expect.any(String) },
  ])
  expect(JSON.parse(article.snippets.json)).toEqual({
    model,
    prompt: expect.any(String),
    n: 1,
    aspect_ratio: '16:9',
  })
  const text = JSON.stringify(article.sections)
  expect(text).toContain('1 张标准成图')
  expect(text).toContain('20 张')
  expect(text).not.toMatch(/4 张候选图|custom_id|U1–U4/)
  const markdown = '## V9-单张\n\n每次返回 1 张独立成图。'
  const override = { model_id: model, markdown, endpoint_path: endpoint }
  const custom = buildModelDocArticle(model, base, family, undefined, {
    override,
  })
  expect(custom.markdown).toBe(markdown)
  expect(custom.endpoints).toEqual(article.endpoints)
  const fast = buildModelDocArticle('midjourney-v9', base, family)
  expect(fast.endpoints).toHaveLength(2)
  expect(JSON.stringify(fast.sections)).toContain('Fast V9 不支持付费续作')
  expect(JSON.stringify(fast.sections)).not.toContain('custom_id')
})

it('documents verified Astra video uploads separately from text requests', () => {
  const model = 'gpt-6.3-astra'
  const family = { name: 'GPT', vendor: 'OpenAI', cap: 'text' as const, models: [model] }
  const article = buildModelDocArticle(model, 'https://example.com/v1', family)
  const section = article.sections.find((s) => s.id === 'astra-video-read')
  expect(section?.paragraphs.join(' ')).toContain(
    'https://example.com/v1/files?tool=video_read'
  )
  expect(section?.paragraphs.join(' ')).toContain('purpose=user_data')
  for (const field of ['call_id', 'video_read_call_output', 'output.frames', 'timestamp_seconds']) {
    expect(section?.paragraphs.join(' ')).toContain(field)
  }
  const body = JSON.parse(section?.codeBlocks?.[0].code ?? '{}')
  expect(body.model).toBe(model)
  expect(body.tools).toEqual([{ type: 'video_read', execution: 'server' }])
  expect(body.input[0].content[0]).toMatchObject({
    type: 'input_video_reference',
    execution: 'server',
    file_id: expect.any(String),
  })
  expect(article.snippets.json).not.toContain('input_video_reference')
  const custom = buildModelDocArticle(model, 'https://example.com', family, undefined, {
    override: { model_id: model, markdown: '## Overview\n\nText example' },
  })
  expect(custom.markdown).toContain('Text example')
  const exported = buildDocMarkdown(custom)
  expect(exported).toContain('input_video_reference')
  expect(exported).toContain('DELETE https://example.com/v1/files/{file_id}')
  const other = buildModelDocArticle('gpt-6.2-astra', 'https://example.com', family)
  expect(JSON.stringify(other.sections)).not.toContain('video_read')
})

it.each(['kling-4.5-多图', 'kling-4.5-样片-多图'])(
  'documents ordered Kling references for %s without mixing frames',
  (model) => {
    const article = buildModelDocArticle(model, 'https://example.com', {
      name: 'Kling',
      vendor: 'Kling',
      cap: 'video',
      models: [model],
    })
    const body = JSON.parse(article.snippets.json)
    expect(body.reference_images).toHaveLength(1)
    expect(body.prompt).toContain('@Image1')
    expect(body).not.toHaveProperty('first_frame_url')
    expect(body).not.toHaveProperty('last_frame_url')
    const text = JSON.stringify(article.sections)
    expect(text).toContain('1–9')
    expect(text).toContain('m2v')
    expect(text).toContain('@Image9')
  }
)

it.each(['kling-4.5-多图', 'kling-4.5-样片-多图'])(
  'keeps ordered references visible with the deployed video override for %s',
  (model) => {
    const family = {
      name: 'Kling',
      vendor: 'Kling',
      cap: 'video' as const,
      models: [model],
    }
    const override = {
      model_id: model,
      endpoint_path: '/v1/videos',
      markdown: '## Guide\n\nExisting instructions',
      snippets: { json: '{"prompt":"Custom example"}' },
    }
    const article = (markdown: string, endpoint = override.endpoint_path) =>
      buildModelDocArticle(model, 'https://example.com', family, undefined, {
        override: { ...override, markdown, endpoint_path: endpoint },
      })
    const custom = article(override.markdown)
    expect(custom.markdown).toContain('Existing instructions')
    expect(custom.snippets.json).toBe(override.snippets.json)
    expect(custom.markdown).toContain('@Image9')
    expect(buildDocMarkdown(custom)).toContain('mode=m2v')
    if (!custom.markdown) throw new Error('Expected the custom article')
    expect(article(custom.markdown).markdown).toBe(custom.markdown)
    const fromEditor = renderSectionsToMarkdown(custom.sections)
    expect(article(fromEditor).markdown).toBe(fromEditor)
    expect(article(override.markdown, '/custom/generate').markdown).toBe(
      override.markdown
    )
  }
)

it('documents actual input requirements for processing tools and the long clip template', () => {
  function video(id: string) {
    return buildModelDocArticle(id, 'https://example.com', {
      name: 'Video',
      cap: 'video',
      vendor: 'Studio',
      models: [id],
    })
  }
  const motion = JSON.parse(video('MiniMax-H3-motion').snippets.json)
  expect(motion).toMatchObject({ duration: 8, resolution: '720p' })
  expect(motion.reference_images).toHaveLength(1)
  expect(motion.reference_videos).toHaveLength(1)
  expect(motion).not.toHaveProperty('prompt')
  const source = JSON.parse(video('relayvsr-upscale').snippets.json)
  expect(source.duration_seconds).toBeGreaterThan(0)
  expect(source).not.toHaveProperty('duration')
  const long = video('MiniMax-H3-按条-视参免费')
  expect(JSON.stringify(long.sections)).toContain('2–15 / 20 / 30')
  expect(JSON.stringify(long.sections)).toContain('-------')
  expect(
    JSON.stringify(video('gemini-omni-1.1-flash-受限').sections)
  ).toContain('3–10')
})

it('uses integer duration in async video docs and renders accurate model docs for MJ, FLUX, MOSS, Nano Banana, Kivo, and Audio', async () => {
  await showDocs('response-async', async () => [
    {
      id: 1,
      model_name: 'seedance-2-6',
      supported_endpoint_types: ['openai-video'],
    },
  ])
  expect(
    await screen.findByRole('heading', { level: 1, name: '异步任务机制' })
  ).toBeVisible()
  expect(document.body).toHaveTextContent('"duration":5')
  expect(document.body).not.toHaveTextContent('"seconds":"5"')
  expect(document.body).not.toHaveTextContent('"seconds": "5"')
  expect(document.body).toHaveTextContent('3. 统一视频扁平请求契约')

  const mj9Doc = buildModelDocArticle(
    'midjourney-v9-4k',
    'https://magirouter.com',
    {
      name: 'Midjourney 系列',
      cap: 'image',
      vendor: 'Midjourney',
      models: ['midjourney-v9-4k'],
    }
  )
  expect(mj9Doc.snippets.json).toContain('"resolution": "4k"')
  expect(mj9Doc.sections.some((s) => s.id === 'model-params')).toBe(true)

  const flux3Doc = buildModelDocArticle(
    'flux-3-image',
    'https://magirouter.com',
    {
      name: 'FLUX 系列',
      cap: 'image',
      vendor: 'Black Forest Labs',
      models: ['flux-3-image'],
    }
  )
  expect(flux3Doc.urlValue).toBe('https://magirouter.com/v1/images/generations')
  expect(JSON.parse(flux3Doc.snippets.json)).toEqual({
    model: 'flux-3-image',
    prompt: expect.any(String),
    resolution: '1k',
    aspect_ratio: '1:1',
    n: 1,
  })
  for (const snippet of Object.values(flux3Doc.snippets)) {
    expect(snippet).toContain('"resolution": "1k"')
    expect(snippet).toContain('"aspect_ratio": "1:1"')
    expect(snippet).not.toMatch(/"(size|quality|image|images|response_format)"/)
  }
  const fluxLimits = JSON.stringify(flux3Doc.sections)
  expect(fluxLimits).toContain('1k / 2k / 4k')
  expect(fluxLimits).toContain('1:1 / 16:9 / 9:16 / 4:3 / 3:4')
  expect(fluxLimits).toContain('3500')
  expect(fluxLimits).toContain('aspectRatio')
  expect(fluxLimits).not.toMatch(/768|high/i)
  expect(JSON.parse(flux3Doc.responseJson).data[0].url).toBeTruthy()

  const mossImgDoc = buildModelDocArticle(
    'moss-image-sft-1.0',
    'https://magirouter.com',
    {
      name: 'MOSS Image 系列',
      cap: 'image',
      vendor: 'MOSS',
      models: ['moss-image-sft-1.0'],
    }
  )
  expect(mossImgDoc.snippets.json).toContain('"prompt_enhance": false')

  const nb3Doc = buildModelDocArticle(
    'gemini-nano-banana-3',
    'https://magirouter.com',
    {
      name: 'Nano Banana 系列',
      cap: 'image',
      vendor: 'Google',
      models: ['gemini-nano-banana-3'],
    }
  )
  expect(nb3Doc.urlValue).toContain(
    '/v1beta/models/gemini-nano-banana-3:generateContent'
  )
  expect(JSON.stringify(nb3Doc.sections)).not.toContain('池畔')
  expect(JSON.stringify(nb3Doc.sections)).toContain('按张')
  expect(JSON.stringify(nb3Doc.sections)).toContain('不支持 n')
  expect(JSON.stringify(nb3Doc.sections)).toContain('按 Token')
  for (const [id, hint] of [
    ['seedream-5.0-pro', '不支持连续出图'],
    ['seedream-5-5', '不支持连续出图'],
    ['flux-2-pro', '4 次请求'],
    ['gpt-image-2.6-flare', 'n=4'],
    ['grok-imagine-image-2.0', 'n=4'],
    ['midjourney-v9', '整组'],
  ]) {
    const article = buildModelDocArticle(id, 'https://magirouter.com', {
      name: 'Image generation',
      cap: 'image',
      vendor: 'Test',
      models: [id],
    })
    const sections = JSON.stringify(article.sections)
    expect(sections).toContain(hint)
    expect(sections).not.toContain('一次请求返回多张图片也只收一次费用')
    if (hint === 'n=4') {
      expect(sections).toContain('1–10')
      expect(sections).toContain('实际')
      expect(JSON.parse(article.snippets.json).n).toBe(1)
    }
  }

  const videoEditDoc = buildModelDocArticle(
    'video-edit',
    'https://magirouter.com',
    {
      name: '视频处理工具',
      cap: 'other',
      vendor: 'ComfyUI',
      models: ['video-edit'],
    }
  )
  expect(videoEditDoc.cap).toBe('other')
  expect(videoEditDoc.urlValue).toBe('https://magirouter.com/v1/videos')
  expect(videoEditDoc.snippets.json).toContain('"engine": "seedance-2.5-flash"')
  expect(videoEditDoc.snippets.json).toContain('"video_url"')
  expect(JSON.stringify(videoEditDoc.sections)).toContain('input_video_seconds')

  const seedAudioDoc = buildModelDocArticle(
    'seed-audio-1-5',
    'https://magirouter.com',
    {
      name: 'Seed Audio / TTS 系列',
      cap: 'audio',
      vendor: 'ByteDance',
      models: ['seed-audio-1-5'],
    }
  )
  expect(seedAudioDoc.urlValue).toBe(
    'https://magirouter.com/v1/audio/generations'
  )
  expect(seedAudioDoc.endpoints).toHaveLength(2)

  const mossTtsDoc = buildModelDocArticle(
    'moss-tts-2.0-flash-preview',
    'https://magirouter.com',
    {
      name: 'MOSS Audio 系列',
      cap: 'audio',
      vendor: 'MOSS',
      models: ['moss-tts-2.0-flash-preview'],
    }
  )
  expect(mossTtsDoc.urlValue).toBe('https://magirouter.com/v1/audio/speech')
  expect(mossTtsDoc.snippets.json).toContain('"voice_id"')

  const dsSearchDoc = buildModelDocArticle(
    'deepseek-search',
    'https://magirouter.com',
    {
      name: 'DeepSeek 工具系列',
      cap: 'other',
      vendor: 'DeepSeek',
      models: ['deepseek-search'],
    }
  )
  expect(dsSearchDoc.urlValue).toBe('https://magirouter.com/v1/tools/search')
  expect(dsSearchDoc.snippets.json).toContain('"query"')
  expect(dsSearchDoc.snippets.node).toContain('fetch(')
  expect(dsSearchDoc.sections.some((s) => s.id === 'model-params')).toBe(true)

  const dsFetchDoc = buildModelDocArticle(
    'deepseek-fetch',
    'https://magirouter.com',
    {
      name: 'DeepSeek 工具系列',
      cap: 'other',
      vendor: 'DeepSeek',
      models: ['deepseek-fetch'],
    }
  )
  expect(dsFetchDoc.urlValue).toBe('https://magirouter.com/v1/tools/fetch')
  expect(dsFetchDoc.snippets.json).toContain('"url"')
})
