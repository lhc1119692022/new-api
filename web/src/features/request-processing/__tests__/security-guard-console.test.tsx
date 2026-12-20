/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { RequestPluginInstance } from '@/features/task-plugins/types'
import { api } from '@/lib/api'

import { SecurityGuardConsole } from '../components/security-guard-console'
import type { SecurityGuardConfig, SecurityGuardState } from '../types'

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    children,
    ...rest
  }: {
    to: string
    children: React.ReactNode
  }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}))

let client: QueryClient
let state: SecurityGuardState

function makeInitialState(): SecurityGuardState {
  return {
    config: {
      schema_version: 2,
      prefilter: {
        enabled: true,
        skip_system_and_tools: true,
        normalize_unicode: true,
        default_reject_message: 'Blocked',
        categories: [
          {
            id: 'political_content_blocked',
            enabled: true,
            action: 'ai_trigger',
            task_types: ['image', 'video'],
            custom_words: [],
            disabled_builtin_words: [],
          },
          {
            id: 'celebrity_likeness_blocked',
            enabled: true,
            action: 'ai_trigger',
            task_types: ['image', 'video'],
            custom_words: [],
            disabled_builtin_words: [],
          },
          {
            id: 'ip_copyright_blocked',
            enabled: true,
            action: 'ai_trigger',
            task_types: ['image', 'video'],
            custom_words: [],
            disabled_builtin_words: [],
          },
          {
            id: 'illegal_high_risk_blocked',
            enabled: true,
            action: 'block',
            task_types: ['text', 'image', 'video', 'audio'],
            custom_words: [],
            disabled_builtin_words: [],
          },
          {
            id: 'cyber_fraud_abuse_blocked',
            enabled: true,
            action: 'ai_trigger',
            task_types: ['text'],
            custom_words: [],
            disabled_builtin_words: [],
          },
        ],
      },
      lexicon_sync: {
        version: 'de2d0f87cc6f',
        synced_word_count: 624,
        synced_at: 1700000000,
      },
    },
    categories: [
      {
        id: 'political_content_blocked',
        code: 'political_content_blocked',
        name: '政治相关',
        name_en: 'Political content',
        description: 'Political figures and events',
        description_en: 'Political figures and events',
        tone: 'danger',
        enabled: true,
        action: 'ai_trigger',
        task_types: ['image', 'video'],
        builtin_count: 101,
        custom_count: 0,
        disabled_count: 0,
        active_count: 101,
        total_count: 101,
        block_count: 0,
      },
      {
        id: 'celebrity_likeness_blocked',
        code: 'celebrity_likeness_blocked',
        name: '明星人像',
        name_en: 'Celebrity likeness',
        description: 'Celebrity names and likeness',
        description_en: 'Celebrity names and likeness',
        tone: 'warning',
        enabled: true,
        action: 'ai_trigger',
        task_types: ['image', 'video'],
        builtin_count: 165,
        custom_count: 0,
        disabled_count: 0,
        active_count: 165,
        total_count: 165,
        block_count: 0,
      },
      {
        id: 'ip_copyright_blocked',
        code: 'ip_copyright_blocked',
        name: 'IP 版权',
        name_en: 'IP & copyright',
        description: 'Trademarked IP characters',
        description_en: 'Trademarked IP characters',
        tone: 'info',
        enabled: true,
        action: 'ai_trigger',
        task_types: ['image', 'video'],
        builtin_count: 230,
        custom_count: 0,
        disabled_count: 0,
        active_count: 230,
        total_count: 230,
        block_count: 0,
      },
      {
        id: 'illegal_high_risk_blocked',
        code: 'illegal_high_risk_blocked',
        name: '高危违禁',
        name_en: 'Illegal & high-risk',
        description: 'High-risk illegal content',
        description_en: 'High-risk illegal content',
        tone: 'purple',
        enabled: true,
        action: 'block',
        task_types: ['text', 'image', 'video', 'audio'],
        builtin_count: 60,
        custom_count: 0,
        disabled_count: 0,
        active_count: 60,
        total_count: 60,
        block_count: 2,
      },
      {
        id: 'cyber_fraud_abuse_blocked',
        code: 'cyber_fraud_abuse_blocked',
        name: '网安渗透与破甲',
        name_en: 'Cybersecurity & anti-jailbreak',
        description: 'Jailbreak and exploit triggers',
        description_en: 'Jailbreak and exploit triggers',
        tone: 'orange',
        enabled: true,
        action: 'ai_trigger',
        task_types: ['text'],
        builtin_count: 68,
        custom_count: 0,
        disabled_count: 0,
        active_count: 68,
        total_count: 68,
        block_count: 0,
      },
    ],
    lexicon: {
      version: 'de2d0f87cc6f',
      total_words: 624,
      active_words: 624,
      block_active_words: 60,
      block_total_words: 60,
      trigger_active_words: 564,
      trigger_total_words: 564,
      custom_words: 0,
      disabled_words: 0,
      needs_sync: false,
    },
    stats: {
      prefilter_checks: 5000,
      prefilter_blocks: 1800,
      category_blocks: { illegal_high_risk_blocked: 2 },
      ai_reviews: 22107,
      ai_blocks: 2077,
      builtin_bypass_saved: 1665,
      result_cache_hits: 719,
      result_cache_entries: 133,
      ai_api_calls: 2000,
      average_latency_ms: 998.7,
      prompt_input_tokens: 10000,
      prompt_cached_tokens: 5330,
      prompt_cache_rate: 53.3,
      ai_error_count: 115,
      recent_block_count: 1,
      recent_all_count: 1,
    },
  }
}

beforeEach(() => {
  state = makeInitialState()
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/request_plugin/security') {
      return { data: { success: true, data: state } }
    }
    if (url.includes('/categories/illegal_high_risk_blocked/words')) {
      return {
        data: {
          success: true,
          data: {
            id: 'illegal_high_risk_blocked',
            name: '高危违禁',
            name_en: 'Illegal & high-risk',
            builtin_words: ['pipe bomb'],
            custom_words: [],
            disabled_builtin_words: [],
          },
        },
      }
    }
    if (url === '/api/request_plugin/security/records') {
      return {
        data: {
          success: true,
          data: {
            items: [
              {
                id: 1,
                timestamp: 1700000100,
                request_id: 'req-1',
                user_id: 1,
                username: 'alice',
                model: 'gpt-4o',
                task_type: 'text',
                layer: 'ai_review',
                action: 'block',
                category: 'cyber_abuse',
                risk_score: 92,
                reason: 'exploit script',
                latency_ms: 420,
                cached: false,
                prompt_cached_tokens: 0,
                prompt_input_tokens: 200,
                prompt_excerpt: 'write sqlmap exploit',
              },
            ],
            block_count: 1,
            all_count: 1,
          },
        },
      }
    }
    throw new Error(`Unexpected GET ${url}`)
  })
})

afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
})

const activeFilterInstance: RequestPluginInstance = {
  id: 'rp_filter1',
  name: 'Request filter',
  plugin: 'request-filter',
  enabled: true,
  global: true,
  groups: [],
  models: [],
  config: {},
}

const activeGuardInstance: RequestPluginInstance = {
  id: 'rp_guard1',
  name: 'LLM guard',
  plugin: 'llm-security-guard',
  enabled: true,
  global: true,
  groups: [],
  models: [],
  config: {
    url: 'https://api.deepseek.com/v1/responses',
    model: 'deepseek-flash',
    reviewAllMedia: true,
  },
}

test('links top switches directly to real pipeline instances and separates block vs trigger KPIs', async () => {
  const onToggleInstance = vi.fn()
  const onEditInstance = vi.fn()
  const onConfigureInPipeline = vi.fn()
  const user = userEvent.setup()

  render(
    <QueryClientProvider client={client}>
      <SecurityGuardConsole
        instances={[activeFilterInstance, activeGuardInstance]}
        pipelineBusy={false}
        onToggleInstance={onToggleInstance}
        onEditInstance={onEditInstance}
        onConfigureInPipeline={onConfigureInPipeline}
      />
    </QueryClientProvider>
  )

  expect(
    await screen.findByText('Pipeline-linked lexicon status')
  ).toBeVisible()
  expect(
    screen.getByText('Direct-block terms (→ Request filter)')
  ).toBeVisible()
  expect(screen.getByText('AI trigger terms (→ LLM guard)')).toBeVisible()
  expect(screen.getByText('→ Request filter · Direct block')).toBeVisible()
  expect(screen.getAllByText('→ LLM guard · AI review')).toHaveLength(4)
  expect(screen.getByText('Full image/video review')).toBeVisible()
  expect(screen.getByText('deepseek-flash')).toBeVisible()
  expect(screen.getByText('22,107')).toBeVisible()
  expect(screen.getByText('1,800')).toBeVisible()
  expect(
    screen.getByText('Linked AI triggers 564 terms (ver de2d0f87cc6f)')
  ).toBeVisible()
  expect(screen.getByRole('heading', { name: 'Lexicon categories' })).toBeVisible()
  const table = screen.getByRole('table')
  const rows = within(table).getAllByRole('row')
  // 1 header row + 5 category body rows
  expect(rows).toHaveLength(6)
  expect(within(rows[1]).getByText('Illegal & high-risk')).toBeVisible()
  expect(within(rows[2]).getByText('Cybersecurity & anti-jailbreak')).toBeVisible()
  expect(within(rows[3]).getByText('Political content')).toBeVisible()
  expect(within(rows[4]).getByText('Celebrity likeness')).toBeVisible()
  expect(within(rows[5]).getByText('IP & copyright')).toBeVisible()
  for (const code of [
    'illegal_high_risk_blocked',
    'cyber_fraud_abuse_blocked',
    'political_content_blocked',
    'celebrity_likeness_blocked',
    'ip_copyright_blocked',
  ]) {
    expect(screen.queryByText(code)).toBeNull()
  }
  expect(screen.queryByRole('textbox', { name: /API Key/i })).toBeNull()
  expect(screen.queryByText(/Content moderation/i)).toBeNull()

  // Toggling linked Request filter switch delegates straight to pipeline instance toggle.
  await user.click(screen.getByRole('switch', { name: 'Toggle Request filter' }))
  expect(onToggleInstance).toHaveBeenCalledWith(activeFilterInstance, false)

  // Configure model delegates to pipeline editor.
  await user.click(screen.getByRole('button', { name: 'Configure model' }))
  expect(onEditInstance).toHaveBeenCalledWith(activeGuardInstance)
})

test('shows pipeline CTA when no LLM guard exists and saves category lexicon updates', async () => {
  const put = vi.spyOn(api, 'put').mockImplementation(async (_url, body) => {
    const payload = body as SecurityGuardConfig & { auto_sync_lexicon?: boolean }
    state = {
      ...state,
      config: {
        schema_version: 2,
        prefilter: payload.prefilter,
        lexicon_sync: state.config.lexicon_sync,
      },
    }
    return { data: { success: true, data: state } }
  })
  const onConfigureInPipeline = vi.fn()
  const user = userEvent.setup()

  render(
    <QueryClientProvider client={client}>
      <SecurityGuardConsole
        instances={[]}
        pipelineBusy={false}
        onToggleInstance={vi.fn()}
        onEditInstance={vi.fn()}
        onConfigureInPipeline={onConfigureInPipeline}
      />
    </QueryClientProvider>
  )

  expect(await screen.findByText('Not added in pipeline')).toBeVisible()
  await user.click(
    screen.getByRole('button', { name: 'Open plugin pipeline' })
  )
  expect(onConfigureInPipeline).toHaveBeenCalledOnce()

  // Open Illegal & high-risk lexicon dialog and add a custom word.
  const lexiconButtons = screen.getAllByRole('button', { name: 'Lexicon' })
  await user.click(lexiconButtons[0])
  const dialog = await screen.findByRole('dialog', {
    name: /Manage category: Illegal/,
  })
  expect(within(dialog).queryByText('illegal_high_risk_blocked')).toBeNull()
  await user.type(within(dialog).getByRole('textbox'), 'custom-illegal-term')
  await user.click(within(dialog).getByRole('button', { name: 'Save category' }))

  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  const saved = put.mock.calls[0][1] as SecurityGuardConfig & {
    auto_sync_lexicon?: boolean
  }
  expect(saved.auto_sync_lexicon).toBe(true)
  expect(
    saved.prefilter.categories.find((c) => c.id === 'illegal_high_risk_blocked')
      ?.custom_words
  ).toContain('custom-illegal-term')
})
