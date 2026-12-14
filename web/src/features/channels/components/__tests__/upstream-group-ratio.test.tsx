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
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from '@tanstack/react-router'
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { channelSchema } from '../../types'
import { ChannelsProvider } from '../channels-provider'
import { ChannelMutateDrawer } from '../drawers/channel-mutate-drawer'

const originalAuth = useAuthStore.getState().auth
let client: QueryClient

function DrawerHarness(props: { initialChannelId?: number }) {
  const [open, setOpen] = useState(true)
  const [router] = useState(() =>
    createRouter({
      routeTree: createRootRoute(),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    })
  )
  return (
    <QueryClientProvider client={client}>
      <RouterContextProvider router={router}>
        <ChannelsProvider>
          <ChannelMutateDrawer
            open={open}
            onOpenChange={setOpen}
            initialChannelId={props.initialChannelId}
          />
        </ChannelsProvider>
      </RouterContextProvider>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  useAuthStore.setState({
    auth: {
      ...originalAuth,
      user: { id: 1, username: 'root', role: ROLE.SUPER_ADMIN },
    },
  })
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/channel/18') {
      return {
        data: {
          success: true,
          data: channelSchema.parse({
            id: 18,
            name: 'GPT Pro',
            type: 1,
            key: '',
            base_url: 'https://relay.example/v1',
            status: 1,
            created_time: 1,
            test_time: 0,
            response_time: 0,
            balance_updated_time: 0,
            group: 'enterprise',
            models: 'text,video,voice',
            model_mapping: '{"text":"provider-text"}',
            setting: JSON.stringify({ upstream_group_ratio: 0.08 }),
            profit_cost: {
              default_rule: { monthly_fixed_cost: 9, note: 'pool' },
              overrides: [],
              upstream_prices: {
                voice: {
                  upstream_model: 'voice',
                  pricing_mode: 'per_request',
                  upstream_value: 0.25,
                },
                video: {
                  upstream_model: 'video',
                  pricing_mode: 'per_request',
                  upstream_value: 0.24,
                },
              },
            },
          }),
        },
      }
    }
    if (url === '/api/task_plugin_options') {
      return { data: { success: true, data: [] } }
    }
    if (url === '/api/request_plugin/instances') {
      return { data: { success: true, data: { instances: [] } } }
    }
    if (url === '/api/channel/models') {
      return { data: { success: true, data: [{ id: 'gpt-4o' }] } }
    }
    if (url === '/api/channel/default_base_urls') {
      return { data: { success: true, data: {} } }
    }
    if (url === '/api/group/') {
      return {
        data: {
          success: true,
          data: ['default', 'vip', 'enterprise'],
          group_ratio: { default: 1, vip: 1.5, enterprise: 0.18 },
        },
      }
    }
    if (url === '/api/prefill_group') {
      return { data: { success: true, data: [] } }
    }
    throw new Error(`Unexpected GET ${url}`)
  })
})

afterEach(() => {
  cleanup()
  client.clear()
  useAuthStore.setState({ auth: originalAuth })
  vi.restoreAllMocks()
})

async function openOpenAICreateForm(user: ReturnType<typeof userEvent.setup>) {
  render(<DrawerHarness />)
  await user.click(await screen.findByRole('option', { name: /^OpenAI\b/ }))
  await user.type(
    await screen.findByRole('textbox', { name: /^Name\s*\*$/ }),
    'Relay A'
  )
  await user.type(screen.getByLabelText('API Key *'), 'sk-test-key')
  await user.type(
    screen.getByRole('combobox', { name: 'Select models or add custom ones' }),
    'gpt-4o,'
  )
  await user.keyboard('{Escape}')
}

test('requires upstream group ratio before creating a channel and supports fetching upstream groups', async () => {
  const user = userEvent.setup()
  const postSpy = vi
    .spyOn(api, 'post')
    .mockImplementation(async (url: string) => {
      if (url === '/api/channel/fetch_upstream_ratios') {
        return {
          data: {
            success: true,
            data: {
              supported: true,
              source: 'https://relay.example/api/pricing',
              groups: [
                { group: 'default', ratio: 1, description: 'Default' },
                { group: 'vip', ratio: 0.75, description: 'VIP' },
              ],
            },
          },
        }
      }
      if (url === '/api/channel') {
        return { data: { success: true, data: { ids: [101] } } }
      }
      throw new Error(`Unexpected POST ${url}`)
    })

  await openOpenAICreateForm(user)
  await user.type(
    screen.getByLabelText(/Base URL/i),
    'https://relay.example/v1'
  )

  await user.click(screen.getByRole('button', { name: 'Create Channel' }))
  expect(
    await screen.findByText('Upstream group ratio is required')
  ).toBeVisible()
  expect(postSpy).not.toHaveBeenCalledWith(
    '/api/channel',
    expect.anything(),
    expect.anything()
  )

  await user.click(
    screen.getByRole('button', { name: 'Fetch upstream prices' })
  )
  const vipChip = await screen.findByRole('button', { name: /vip.*0\.75x/ })
  await user.click(vipChip)

  await user.click(screen.getByRole('button', { name: 'Create Channel' }))
  await waitFor(() =>
    expect(postSpy).toHaveBeenCalledWith(
      '/api/channel',
      expect.anything(),
      expect.anything()
    )
  )
  const createCall = postSpy.mock.calls.find(([url]) => url === '/api/channel')
  const payload = createCall?.[1] as { channel: { setting: string } }
  expect(JSON.parse(payload.channel.setting)).toMatchObject({
    upstream_group_ratio: 0.75,
    upstream_group_name: 'vip',
  })
})

test('guides manual entry when upstream does not expose group ratios', async () => {
  const user = userEvent.setup()
  const postSpy = vi
    .spyOn(api, 'post')
    .mockImplementation(async (url: string) => {
      if (url === '/api/channel/fetch_upstream_ratios') {
        return {
          data: {
            success: true,
            data: { supported: false, groups: [] },
          },
        }
      }
      if (url === '/api/channel') {
        return { data: { success: true, data: { ids: [102] } } }
      }
      throw new Error(`Unexpected POST ${url}`)
    })

  await openOpenAICreateForm(user)
  await user.click(
    screen.getByRole('button', { name: 'Fetch upstream prices' })
  )
  expect(
    await screen.findByText(/Upstream did not return public group ratios/)
  ).toBeVisible()

  await user.click(screen.getByRole('button', { name: 'Official 1x' }))
  expect(await screen.findByText(/Matching ratios in default/)).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Create Channel' }))

  await waitFor(() =>
    expect(postSpy).toHaveBeenCalledWith(
      '/api/channel',
      expect.anything(),
      expect.anything()
    )
  )
  const createCall = postSpy.mock.calls.find(([url]) => url === '/api/channel')
  const payload = createCall?.[1] as { channel: { setting: string } }
  expect(JSON.parse(payload.channel.setting)).toMatchObject({
    upstream_group_ratio: 1,
  })
})

test('a linked channel discovers mapped prices and lets only one model override the channel default', async () => {
  const user = userEvent.setup()
  const tieredPrice = {
    upstream_model: 'provider-text',
    pricing_mode: 'ratio',
    upstream_value: 0.6,
    completion_ratio: 4,
    cache_ratio: 0.1,
    above_tokens: 128000,
    long_context: {
      upstream_model: 'provider-text',
      pricing_mode: 'ratio',
      upstream_value: 1.2,
      completion_ratio: 4,
      cache_long_ratio: 1.3,
    },
  }
  const post = vi.spyOn(api, 'post').mockImplementation(async (url: string) => {
    if (url !== '/api/channel/fetch_upstream_ratios') {
      throw new Error(`Unexpected POST ${url}`)
    }
    return {
      data: {
        success: true,
        data: {
          supported: false,
          groups: [],
          model_prices: {
            text: tieredPrice,
          },
          unsupported_models: ['video'],
        },
      },
    }
  })
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  render(<DrawerHarness initialChannelId={18} />)
  expect(
    await screen.findByText(/provider-text.*0\.6x/, {}, { timeout: 5000 })
  ).toBeVisible()
  expect(post).toHaveBeenCalledWith(
    '/api/channel/fetch_upstream_ratios',
    expect.objectContaining({
      channel_id: 18,
      include_model_prices: true,
      upstream_group_ratio: 0.08,
      models: ['text', 'video', 'voice'],
      model_mapping: { text: 'provider-text' },
    }),
    expect.anything()
  )
  expect(screen.getByLabelText('Upstream Group Ratio *')).toHaveValue(0.08)
  expect(screen.getByText(/enterprise · 0\.18x/)).toBeVisible()
  expect(screen.getByText(/Input.*0\.096/)).toBeVisible()
  expect(screen.getByText(/128,?000.*0\.192/)).toBeVisible()
  expect(screen.getByText(/0\.25.*0\.02.*Per request/)).toBeVisible()
  expect(screen.getByText('Price pending')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Monthly fixed cost' }))
  expect(
    screen.getByRole('spinbutton', { name: 'Monthly fixed cost' })
  ).toHaveValue(9)
  expect(screen.getByLabelText('Note (optional)')).toHaveValue('pool')
  await user.selectOptions(screen.getByLabelText('Channel cost mode'), 'ratio')
  const model = screen.getByLabelText('video cost mode')
  expect(
    within(model).getByRole('option', { name: 'Inherit' })
  ).toBeInTheDocument()
  await user.selectOptions(model, 'free')
  await user.click(screen.getByRole('button', { name: 'Update Channel' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/api/channel/',
      expect.objectContaining({
        id: 18,
        profit_cost: expect.objectContaining({
          default_rule: expect.objectContaining({
            pricing_mode: 'ratio',
            upstream_value: 0.08,
            monthly_fixed_cost: 9,
            note: 'pool',
          }),
          overrides: [
            expect.objectContaining({
              model_name: 'video',
              use_group: '',
              pricing_mode: 'free',
            }),
          ],
          upstream_prices: {
            voice: {
              upstream_model: 'voice',
              pricing_mode: 'per_request',
              upstream_value: 0.25,
            },
            text: tieredPrice,
          },
          unsupported_models: ['video'],
        }),
      }),
      expect.anything()
    )
  )
})

test('autofilling a single upstream group triggers one follow-up lookup, including a zero ratio', async () => {
  const user = userEvent.setup()
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: { supported: true, groups: [{ group: 'trial', ratio: 0 }] },
    },
  })
  await openOpenAICreateForm(user)
  await user.type(screen.getByLabelText(/Base URL/i), 'https://relay.example')
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2), { timeout: 3000 })
  expect(post.mock.calls[0][1]).not.toHaveProperty('upstream_group_ratio', 0)
  expect(post.mock.calls[1][1]).toMatchObject({
    upstream_group_name: 'trial',
    upstream_group_ratio: 0,
  })
  expect(screen.getByLabelText('Upstream Group Ratio *')).toHaveValue(0)
  expect(await screen.findByRole('button', { name: /trial.*0x/ })).toBeVisible()
})

test('many upstream groups use a compact picker and retrieve prices for the selected ratio', async () => {
  const user = userEvent.setup()
  const groups = Array.from({ length: 80 }, (_, index) => ({
    group: `group-${index}`,
    ratio: index / 100,
  }))
  const post = vi.spyOn(api, 'post').mockImplementation(async (_, body) => {
    const { upstream_group_ratio } = body as { upstream_group_ratio?: number }
    return {
      data: {
        success: true,
        data: {
          supported: true,
          groups,
          model_prices: {
            text: {
              upstream_model: 'provider-text',
              pricing_mode: 'per_request',
              upstream_value: upstream_group_ratio === 0.25 ? 0.4 : 0.5,
            },
          },
        },
      },
    }
  })
  render(<DrawerHarness initialChannelId={18} />)
  const picker = await screen.findByRole(
    'combobox',
    { name: /Select the upstream group/ },
    { timeout: 3000 }
  )
  expect(within(picker).getAllByRole('option')).toHaveLength(81)
  expect(
    screen.queryByRole('button', { name: /group-25/ })
  ).not.toBeInTheDocument()
  expect(screen.getByText(/provider-text.*0\.5.*0\.04/)).toBeVisible()
  await user.selectOptions(picker, 'group-25')
  expect(picker).toBeVisible()
  expect(picker).toHaveValue('group-25')
  expect(screen.getByLabelText('Upstream Group Ratio *')).toHaveValue(0.25)
  expect(screen.queryByText(/provider-text.*0\.5/)).not.toBeInTheDocument()
  expect(screen.queryByText(/0\.25.*Per request/)).not.toBeInTheDocument()
  expect(
    await screen.findByText(/provider-text.*0\.4.*0\.1/, {}, { timeout: 3000 })
  ).toBeVisible()
  expect(post.mock.calls[1]?.[1]).toMatchObject({
    upstream_group_name: 'group-25',
    upstream_group_ratio: 0.25,
  })
})

test('editing only the upstream ratio invalidates old quotes before a fast save', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        supported: false,
        groups: [],
        model_prices: {
          text: {
            upstream_model: 'provider-text',
            pricing_mode: 'per_output',
            upstream_value: 0.1,
          },
        },
      },
    },
  })
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  render(<DrawerHarness initialChannelId={18} />)
  expect(
    await screen.findByText(/provider-text.*Per output/, {}, { timeout: 3000 })
  ).toBeVisible()
  const ratio = screen.getByLabelText('Upstream Group Ratio *')
  await user.clear(ratio)
  await user.type(ratio, '0')
  expect(
    screen.queryByText(/provider-text.*Per output/)
  ).not.toBeInTheDocument()
  expect(screen.queryByText(/0\.25.*Per request/)).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Update Channel' }))
  await waitFor(() => expect(put).toHaveBeenCalled())
  expect(put.mock.calls[0][1]).not.toHaveProperty('profit_cost')
  const payload = put.mock.calls[0][1] as { setting: string }
  expect(JSON.parse(payload.setting)).toMatchObject({ upstream_group_ratio: 0 })
})

test('same-price confirmation overrides an unresolved 1x group without changing the upstream multiplier', async () => {
  const user = userEvent.setup()
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true, data: { ids: [101] } } })
  await openOpenAICreateForm(user)
  await user.click(screen.getByRole('button', { name: 'Official 1x' }))
  expect(screen.getByText('Price pending')).toBeVisible()
  await user.selectOptions(screen.getByLabelText('gpt-4o cost mode'), 'at_cost')
  expect(screen.queryByText('Price pending')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Create Channel' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/channel',
      expect.objectContaining({
        channel: expect.objectContaining({
          profit_cost: expect.objectContaining({
            overrides: [
              expect.objectContaining({
                model_name: 'gpt-4o',
                use_group: '',
                cost_ratio: 1,
              }),
            ],
          }),
        }),
      }),
      expect.anything()
    )
  )
})

test('an unsuccessful lookup preserves saved pricing on unrelated edits', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'post').mockRejectedValue(new Error('Unavailable'))
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  render(<DrawerHarness initialChannelId={18} />)
  expect(
    await screen.findByText(
      'Price lookup failed. Saved prices still apply.',
      {},
      { timeout: 5000 }
    )
  ).toBeVisible()
  expect(screen.getByText(/0\.25.*0\.02.*Per request/)).toBeVisible()
  expect(
    screen.getByText('No upstream price. Estimated from group ratios.')
  ).toBeVisible()
  await user.type(screen.getByLabelText('Name *'), ' updated')
  await user.click(screen.getByRole('button', { name: 'Update Channel' }))
  await waitFor(() => expect(put).toHaveBeenCalled())
  expect(put.mock.calls[0][1]).not.toHaveProperty('profit_cost')
})

test('a failed lookup at a new upstream does not claim that the previous prices are active', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'post').mockRejectedValue(new Error('Unavailable'))
  render(<DrawerHarness initialChannelId={18} />)
  const baseUrl = await screen.findByDisplayValue('https://relay.example/v1')
  await user.clear(baseUrl)
  await user.type(baseUrl, 'https://other.example/v1')
  expect(
    await screen.findByText('Price lookup failed', {}, { timeout: 3000 })
  ).toBeVisible()
  expect(screen.queryByText(/Saved prices still apply/)).not.toBeInTheDocument()
  expect(
    screen.queryByText(/0\.25.*0\.02.*Per request/)
  ).not.toBeInTheDocument()
  expect(
    screen.getAllByText('No upstream price. Estimated from group ratios.')
  ).toHaveLength(3)
})

test('saving only a per-second model exception preserves the channel default and saved catalogue', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: { supported: false, groups: [], model_prices: {} },
    },
  })
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  render(<DrawerHarness initialChannelId={18} />)
  const video = await screen.findByLabelText('video cost mode')
  await user.selectOptions(video, 'per_second')
  const cost = screen.getByLabelText('video Cost per second')
  await user.type(cost, '0.008')
  expect(cost).toHaveValue(0.008)
  await user.click(screen.getByRole('button', { name: 'Update Channel' }))
  await waitFor(() => expect(put).toHaveBeenCalled())
  expect(put.mock.calls[0][1]).toMatchObject({
    id: 18,
    profit_cost: {
      default_rule: { monthly_fixed_cost: 9, note: 'pool' },
      overrides: [
        {
          model_name: 'video',
          use_group: '',
          pricing_mode: 'per_second',
          upstream_value: 0.008,
        },
      ],
    },
  })
  expect(put.mock.calls[0][1]).not.toHaveProperty('profit_cost.upstream_prices')
})

test('a group-specific model purchase price requires a value and preserves a zero', async () => {
  const user = userEvent.setup()
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true, data: { ids: [101] } } })
  await openOpenAICreateForm(user)
  await user.click(screen.getByRole('button', { name: 'Official 1x' }))
  await user.selectOptions(
    screen.getByLabelText('Cost by selling group'),
    'default'
  )
  await user.selectOptions(
    screen.getByLabelText('gpt-4o cost mode'),
    'per_output'
  )
  await user.click(screen.getByRole('button', { name: 'Create Channel' }))
  expect(
    await screen.findByText('Complete the highlighted purchase price.')
  ).toBeVisible()
  expect(post).not.toHaveBeenCalled()
  await user.type(screen.getByLabelText('gpt-4o Cost per output'), '0')
  await user.click(screen.getByRole('button', { name: 'Create Channel' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/channel',
      expect.objectContaining({
        channel: expect.objectContaining({
          profit_cost: expect.objectContaining({
            overrides: [
              expect.objectContaining({
                model_name: 'gpt-4o',
                use_group: 'default',
                pricing_mode: 'per_output',
                upstream_value: 0,
              }),
            ],
          }),
        }),
      }),
      expect.anything()
    )
  )
})
