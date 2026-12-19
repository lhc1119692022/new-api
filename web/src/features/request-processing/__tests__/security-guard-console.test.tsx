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
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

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
      prefilter: {
        enabled: true,
        skip_system_and_tools: true,
        normalize_unicode: true,
        default_reject_message: 'Blocked',
        categories: [
          {
            id: 'political_content_blocked',
            enabled: true,
            action: 'block',
            task_types: ['image', 'video'],
            custom_words: [],
            disabled_builtin_words: [],
          },
          {
            id: 'celebrity_likeness_blocked',
            enabled: true,
            action: 'block',
            task_types: ['image', 'video'],
            custom_words: [],
            disabled_builtin_words: [],
          },
          {
            id: 'ip_copyright_blocked',
            enabled: true,
            action: 'block',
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
      task_policies: [
        {
          task_type: 'image',
          prefilter_enabled: true,
          ai_mode: 'all',
          risk_threshold: 70,
          reject_status: 451,
          skip_system_and_tools: true,
        },
        {
          task_type: 'video',
          prefilter_enabled: true,
          ai_mode: 'all',
          risk_threshold: 70,
          reject_status: 451,
          skip_system_and_tools: true,
        },
        {
          task_type: 'text',
          prefilter_enabled: true,
          ai_mode: 'trigger_only',
          risk_threshold: 80,
          reject_status: 451,
          skip_system_and_tools: true,
        },
        {
          task_type: 'audio',
          prefilter_enabled: true,
          ai_mode: 'trigger_only',
          risk_threshold: 75,
          reject_status: 451,
          skip_system_and_tools: true,
        },
      ],
      ai_review: {
        enabled: true,
        protocol: 'openai_responses',
        endpoint: 'https://api.deepseek.com/v1/responses',
        model: 'deepseek-flash',
        reasoning_effort: 'none',
        risk_threshold: 70,
        timeout_seconds: 8,
        failure_strategy: 'fail_open',
        has_api_key: true,
        api_key_masked: 'sk-6d55****a2d2',
        extra_policy: '',
        cache_ttl_seconds: 900,
        cache_max_entries: 2048,
        max_text_chars: 2000,
        scope: 'last_user',
      },
      lexicon_sync: {
        version: 'de2d0f87cc6f',
        synced_word_count: 568,
        synced_at: 1700000000,
      },
    },
    categories: [
      {
        id: 'political_content_blocked',
        code: 'political_content_blocked',
        name: '政治相关',
        name_en: 'Political content',
        description: '政治敏感词',
        description_en: 'Political figures and events',
        tone: 'danger',
        enabled: true,
        action: 'block',
        task_types: ['image', 'video'],
        builtin_count: 101,
        custom_count: 0,
        disabled_count: 0,
        active_count: 101,
        total_count: 101,
        block_count: 3,
      },
      {
        id: 'celebrity_likeness_blocked',
        code: 'celebrity_likeness_blocked',
        name: '明星人像',
        name_en: 'Celebrity likeness',
        description: '明星肖像',
        description_en: 'Celebrity names and likeness',
        tone: 'warning',
        enabled: true,
        action: 'block',
        task_types: ['image', 'video'],
        builtin_count: 183,
        custom_count: 0,
        disabled_count: 0,
        active_count: 183,
        total_count: 183,
        block_count: 11,
      },
      {
        id: 'ip_copyright_blocked',
        code: 'ip_copyright_blocked',
        name: 'IP 版权',
        name_en: 'IP & copyright',
        description: '版权角色',
        description_en: 'Copyrighted characters',
        tone: 'info',
        enabled: true,
        action: 'block',
        task_types: ['image', 'video'],
        builtin_count: 284,
        custom_count: 0,
        disabled_count: 0,
        active_count: 284,
        total_count: 284,
        block_count: 1784,
      },
      {
        id: 'illegal_high_risk_blocked',
        code: 'illegal_high_risk_blocked',
        name: '高危违禁',
        name_en: 'Illegal & high-risk',
        description: '高危内容',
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
        name: '网安攻击与黑灰产',
        name_en: 'Cyber abuse & fraud',
        description: '触发复核',
        description_en: 'Cyber abuse trigger terms',
        tone: 'orange',
        enabled: true,
        action: 'ai_trigger',
        task_types: ['text'],
        builtin_count: 70,
        custom_count: 0,
        disabled_count: 0,
        active_count: 70,
        total_count: 70,
        block_count: 0,
      },
    ],
    lexicon: {
      version: 'de2d0f87cc6f',
      total_words: 698,
      active_words: 698,
      custom_words: 0,
      disabled_words: 0,
      needs_sync: false,
    },
    stats: {
      prefilter_checks: 5000,
      prefilter_blocks: 1800,
      category_blocks: { ip_copyright_blocked: 1784 },
      ai_reviews: 22107,
      ai_blocks: 2077,
      builtin_bypass_saved: 1665,
      result_cache_hits: 719,
      result_cache_entries: 133,
      ai_api_calls: 19723,
      average_latency_ms: 998.7,
      prompt_input_tokens: 10000,
      prompt_cached_tokens: 5330,
      prompt_cache_rate: 53.3,
      ai_error_count: 115,
      recent_block_count: 1,
      recent_all_count: 2,
    },
  }
}

beforeEach(() => {
  state = makeInitialState()
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
    if (url === '/api/request_plugin/security') {
      return { data: { success: true, data: state } }
    }
    if (
      url === '/api/request_plugin/security/categories/ip_copyright_blocked/words'
    ) {
      return {
        data: {
          success: true,
          data: {
            id: 'ip_copyright_blocked',
            name: 'IP 版权',
            name_en: 'IP & copyright',
            builtin_words: ['Pikachu', 'Batman'],
            custom_words: ['existing-custom'],
            disabled_builtin_words: [],
          },
        },
      }
    }
    if (url === '/api/request_plugin/security/records') {
      const mode = (config?.params as { mode?: string } | undefined)?.mode
      const items =
        mode === 'all'
          ? [
              {
                id: 1,
                timestamp: 1700000000,
                request_id: 'r1',
                user_id: 1,
                username: 'alice',
                model: 'gpt-image-1',
                task_type: 'image',
                action: 'block',
                category: 'ip_copyright_blocked',
                risk_score: 92,
                reason: 'variant bypass',
                latency_ms: 280,
                cached: false,
                prompt_cached_tokens: 50,
                prompt_input_tokens: 100,
                prompt_excerpt: 'yellow electric mouse',
              },
              {
                id: 2,
                timestamp: 1700000001,
                request_id: 'r2',
                user_id: 2,
                username: 'bob',
                model: 'gpt-4o',
                task_type: 'text',
                action: 'allow',
                category: 'other',
                risk_score: 12,
                reason: 'defensive discussion',
                latency_ms: 0,
                cached: true,
                prompt_cached_tokens: 0,
                prompt_input_tokens: 0,
                prompt_excerpt: 'explain sql injection defense',
              },
            ]
          : [
              {
                id: 1,
                timestamp: 1700000000,
                request_id: 'r1',
                user_id: 1,
                username: 'alice',
                model: 'gpt-image-1',
                task_type: 'image',
                action: 'block',
                category: 'ip_copyright_blocked',
                risk_score: 92,
                reason: 'variant bypass',
                latency_ms: 280,
                cached: false,
                prompt_cached_tokens: 50,
                prompt_input_tokens: 100,
                prompt_excerpt: 'yellow electric mouse',
              },
            ]
      return {
        data: { success: true, data: { items, block_count: 1, all_count: 2 } },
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

function renderConsole() {
  return render(
    <QueryClientProvider client={client}>
      <SecurityGuardConsole />
    </QueryClientProvider>
  )
}

test('renders prefilter KPIs, five category cards, masked key and handles toggles/saves', async () => {
  const putSpy = vi.spyOn(api, 'put').mockImplementation(async (_url, body) => {
    const payload = body as SecurityGuardConfig & { auto_sync_lexicon?: boolean }
    state = { ...state, config: payload }
    return { data: { success: true, data: state } }
  })
  const user = userEvent.setup()
  renderConsole()

  await screen.findByText('Prefilter running')
  expect(screen.getByText('political_content_blocked')).toBeVisible()
  expect(screen.getByText('celebrity_likeness_blocked')).toBeVisible()
  expect(screen.getByText('ip_copyright_blocked')).toBeVisible()
  expect(screen.getByText('illegal_high_risk_blocked')).toBeVisible()
  expect(screen.getByText('cyber_fraud_abuse_blocked')).toBeVisible()
  expect(screen.getByLabelText('API Key (sk-6d55****a2d2)')).toBeVisible()
  expect(screen.getByText('53.3%')).toBeVisible()

  // Toggle master switch off.
  await user.click(screen.getByRole('switch', { name: 'Prefilter master switch' }))
  await waitFor(() => expect(putSpy).toHaveBeenCalledTimes(1))
  expect((putSpy.mock.calls[0][1] as SecurityGuardConfig).prefilter.enabled).toBe(false)

  // Toggle one category switch.
  await user.click(screen.getByRole('switch', { name: 'Toggle Political content' }))
  await waitFor(() => expect(putSpy).toHaveBeenCalledTimes(2))

  // Open category dialog, add custom term, disable one built-in term, and save.
  const manageButtons = screen.getAllByRole('button', { name: 'Manage terms' })
  await user.click(manageButtons[2])
  const dialog = await screen.findByRole('dialog')
  const customTextarea = within(dialog).getByRole('textbox', {
    name: 'One term per line',
  })
  fireEvent.change(customTextarea, {
    target: { value: 'existing-custom\nbrand-mascot' },
  })
  await user.click(within(dialog).getByRole('tab', { name: /Built-in lexicon/ }))
  await user.click(within(dialog).getByRole('checkbox', { name: 'Pikachu' }))
  await user.click(within(dialog).getByRole('button', { name: 'Save category' }))

  await waitFor(() => expect(putSpy).toHaveBeenCalledTimes(3))
  const savedCats = (putSpy.mock.calls[2][1] as SecurityGuardConfig).prefilter.categories
  const ipCat = savedCats.find((c) => c.id === 'ip_copyright_blocked')
  expect(ipCat?.custom_words).toEqual(['existing-custom', 'brand-mascot'])
  expect(ipCat?.disabled_builtin_words).toEqual(['Pikachu'])

  // Save task policies and AI config (blank key keeps existing key).
  await user.click(screen.getByRole('button', { name: 'Save task policies' }))
  await waitFor(() => expect(putSpy).toHaveBeenCalledTimes(4))
  await user.click(screen.getByRole('button', { name: 'Save AI config' }))
  await waitFor(() => expect(putSpy).toHaveBeenCalledTimes(5))
})

test('handles sync lexicon, clear cache, test connection, records toggle and clear records', async () => {
  const postSpy = vi.spyOn(api, 'post').mockImplementation(async (url) => {
    if (url === '/api/request_plugin/security/sync_lexicon') {
      return { data: { success: true, data: state } }
    }
    if (url === '/api/request_plugin/security/clear_cache') {
      return { data: { success: true, data: { cleared: 133 } } }
    }
    if (url === '/api/request_plugin/security/test_ai') {
      return {
        data: {
          success: true,
          data: {
            protocol: 'openai_responses',
            model: 'deepseek-flash',
            latency_ms: 145,
            reply: '{"action":"allow"}',
            input_tokens: 40,
            cached_tokens: 20,
          },
        },
      }
    }
    if (url === '/api/request_plugin/security/clear_records') {
      return { data: { success: true, data: { cleared: true } } }
    }
    throw new Error(`Unexpected POST ${url}`)
  })

  const user = userEvent.setup()
  renderConsole()
  await screen.findByText('yellow electric mouse')

  await user.click(screen.getByRole('button', { name: 'Sync lexicon' }))
  await user.click(screen.getByRole('button', { name: 'Clear cache (133)' }))
  await user.click(screen.getByRole('button', { name: 'Test connection' }))
  await screen.findByText(/Connected \(openai_responses, 145 ms/)

  // Switch records view to Recent reviews.
  await user.click(screen.getByRole('button', { name: 'Recent reviews (2)' }))
  await screen.findByText('explain sql injection defense')

  // Confirm clearing records.
  await user.click(screen.getByRole('button', { name: 'Clear AI records' }))
  const confirm = await screen.findByRole('alertdialog', {
    name: 'Clear AI review records?',
  })
  await user.click(within(confirm).getByRole('button', { name: 'Clear' }))

  await waitFor(() =>
    expect(postSpy).toHaveBeenCalledWith(
      '/api/request_plugin/security/clear_records',
      {},
      expect.anything()
    )
  )
})
