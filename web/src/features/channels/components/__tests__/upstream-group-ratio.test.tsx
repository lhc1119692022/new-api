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
  fireEvent,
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

test('upstream billing defaults to ratio diff and requires manual upstream group ratio', async () => {
  const user = userEvent.setup()
  const postSpy = vi
    .spyOn(api, 'post')
    .mockImplementation(async (url: string) => {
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
  const billing = within(
    screen.getByRole('radiogroup', { name: 'Upstream billing method' })
  )
  expect(
    billing.getByRole('radio', { name: 'By ratio diff', checked: true })
  ).toBeVisible()
  expect(billing.queryByRole('radio', { name: 'Auto' })).not.toBeInTheDocument()
  const ratio = screen.getByLabelText('Upstream Group Ratio *')
  expect(ratio).toHaveValue(null)
  expect(
    screen.getByText(
      'Set upstream group ratio above to calculate by ratio difference'
    )
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Create Channel' }))
  expect(
    await screen.findByText('Upstream group ratio is required')
  ).toBeVisible()
  expect(postSpy).not.toHaveBeenCalled()

  await user.type(ratio, '0.75')
  expect(ratio).toHaveValue(0.75)
  expect(
    screen.getAllByText(/By ratio diff · 0\.75x \/ 1x \(75%\)/).length
  ).toBeGreaterThan(0)
  expect(postSpy).not.toHaveBeenCalled()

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
  })
  expect(JSON.parse(payload.channel.setting)).not.toHaveProperty(
    'upstream_group_name'
  )
  expect(payload.channel).not.toHaveProperty('profit_cost')
})

test('a manually entered 1x ratio resolves via ratio diff at 100% without pending warnings', async () => {
  const user = userEvent.setup()
  const postSpy = vi
    .spyOn(api, 'post')
    .mockImplementation(async (url: string) => {
      if (url === '/api/channel') {
        return { data: { success: true, data: { ids: [102] } } }
      }
      throw new Error(`Unexpected POST ${url}`)
    })

  await openOpenAICreateForm(user)
  await user.type(screen.getByLabelText('Upstream Group Ratio *'), '1')
  expect(
    screen.getAllByText(/By ratio diff · 1x \/ 1x \(100%\)/).length
  ).toBeGreaterThan(0)
  expect(screen.queryByText('Price pending')).not.toBeInTheDocument()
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

test('saved channel defaults to By ratio diff and lets a single model override without upstream price discovery', async () => {
  const user = userEvent.setup()
  const post = vi.spyOn(api, 'post')
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  render(<DrawerHarness initialChannelId={18} />)
  expect(
    await screen.findByDisplayValue('0.08', {}, { timeout: 5000 })
  ).toBeVisible()
  expect(post).not.toHaveBeenCalled()
  const billing = within(
    screen.getByRole('radiogroup', { name: 'Upstream billing method' })
  )
  expect(
    billing.getByRole('radio', { name: 'By ratio diff', checked: true })
  ).toBeVisible()
  expect(billing.queryByRole('radio', { name: 'Auto' })).not.toBeInTheDocument()
  expect(
    screen.getAllByText(/By ratio diff · 0\.08x \/ 0\.18x \(44\.44%\)/).length
  ).toBeGreaterThan(0)
  await user.click(screen.getByRole('button', { name: 'Monthly fixed cost' }))
  expect(
    screen.getByRole('spinbutton', { name: 'Monthly fixed cost' })
  ).toHaveValue(9)
  expect(screen.getByLabelText('Note (optional)')).toHaveValue('pool')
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
          default_rule: {
            monthly_fixed_cost: 9,
            note: 'pool',
          },
          overrides: [
            expect.objectContaining({
              model_name: 'video',
              use_group: '',
              pricing_mode: 'free',
            }),
          ],
        }),
      }),
      expect.anything()
    )
  )
  expect(put.mock.calls[0][1]).not.toHaveProperty('profit_cost.upstream_prices')
  expect(put.mock.calls[0][1]).not.toHaveProperty(
    'profit_cost.unsupported_models'
  )
})

test('editing upstream group ratio updates live ratio-diff preview immediately', async () => {
  const user = userEvent.setup()
  const post = vi.spyOn(api, 'post')
  render(<DrawerHarness initialChannelId={18} />)
  expect(
    await screen.findByDisplayValue('0.08', {}, { timeout: 3000 })
  ).toBeVisible()
  expect(
    screen.getAllByText(/0\.08x \/ 0\.18x \(44\.44%\)/).length
  ).toBeGreaterThan(0)
  const ratio = screen.getByLabelText('Upstream Group Ratio *')
  await user.clear(ratio)
  await user.type(ratio, '0.09')
  expect(ratio).toHaveValue(0.09)
  expect(
    screen.getAllByText(/0\.09x \/ 0\.18x \(50%\)/).length
  ).toBeGreaterThan(0)
  expect(post).not.toHaveBeenCalled()
})

test('model override allows At cost confirmation independently of channel ratio diff', async () => {
  const user = userEvent.setup()
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true, data: { ids: [101] } } })
  await openOpenAICreateForm(user)
  await user.type(screen.getByLabelText('Upstream Group Ratio *'), '0.5')
  expect(screen.getAllByText(/0\.5x \/ 1x \(50%\)/).length).toBeGreaterThan(0)
  await user.selectOptions(screen.getByLabelText('gpt-4o cost mode'), 'at_cost')
  expect(screen.queryByText(/0\.5x \/ 1x \(50%\)/)).toBeInTheDocument()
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

test('typing a per-request price keeps fractional zeros until the full price is submitted', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { supported: false, groups: [] } },
  })
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  render(<DrawerHarness initialChannelId={18} />)
  await user.click(await screen.findByRole('radio', { name: 'Per request' }))
  const cost = screen.getByLabelText('Upstream billing method Cost per request')
  await user.click(cost)
  // user-event coerces number inputs through Number(), unlike a browser mid-edit.
  fireEvent.input(cost, { target: { value: '0.00' } })
  expect(cost).toHaveDisplayValue('0.00')
  fireEvent.input(cost, { target: { value: '0.000125' } })
  await user.tab()
  expect(cost).toHaveValue(0.000125)

  await user.click(screen.getByRole('button', { name: 'Update Channel' }))
  await waitFor(() => expect(put).toHaveBeenCalled())
  expect(put.mock.calls[0][1]).toMatchObject({
    profit_cost: {
      default_rule: { pricing_mode: 'per_request', upstream_value: 0.000125 },
    },
  })
})

test('a fractional monthly cost keeps its leading zero when replacing an existing charge', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { supported: false, groups: [] } },
  })
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  render(<DrawerHarness initialChannelId={18} />)
  await user.click(
    await screen.findByRole('button', { name: 'Monthly fixed cost' })
  )
  const cost = screen.getByRole('spinbutton', { name: 'Monthly fixed cost' })
  await user.clear(cost)
  await user.type(cost, '0')
  expect(cost).toHaveDisplayValue('0')
  await user.keyboard('.05')
  await user.click(screen.getByRole('button', { name: 'Update Channel' }))
  await waitFor(() => expect(put).toHaveBeenCalled())
  expect(put.mock.calls[0][1]).toMatchObject({
    profit_cost: { default_rule: { monthly_fixed_cost: 0.05 } },
  })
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
  await user.type(screen.getByLabelText('Upstream Group Ratio *'), '1')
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
  await user.selectOptions(screen.getByLabelText('Cost by selling group'), '')
  expect(
    screen.getByRole('button', { name: /default.*Per output.*\$0$/ })
  ).toBeVisible()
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

test('explicitly fetching upstream group ratios binds both group name and ratio, and toggling ratio update detection saves cleanly', async () => {
  const user = userEvent.setup()
  const post = vi.spyOn(api, 'post').mockImplementation(async (url: string) => {
    if (url === '/api/channel/fetch_upstream_ratios') {
      return {
        data: {
          success: true,
          data: {
            supported: true,
            groups: [{ group: 'vip', ratio: 0.65 }],
          },
        },
      }
    }
    if (url === '/api/channel/upstream_ratio/detect') {
      return {
        data: {
          success: true,
          data: {
            channel_id: 18,
            channel_name: 'GPT Pro',
            status: 'ok',
            updated: false,
            last_check_time: 1700000000,
          },
        },
      }
    }
    throw new Error(`Unexpected POST ${url}`)
  })
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })

  render(<DrawerHarness initialChannelId={18} />)
  expect(
    await screen.findByDisplayValue('0.08', {}, { timeout: 5000 })
  ).toBeVisible()
  expect(post).not.toHaveBeenCalled()

  await user.click(
    screen.getByRole('button', { name: 'Fetch upstream group ratios' })
  )
  await user.click(await screen.findByRole('button', { name: /vip.*0\.65x/ }))
  expect(screen.getByLabelText('Upstream Group Ratio *')).toHaveValue(0.65)
  expect(screen.getByText('Upstream group: vip')).toBeVisible()

  const quick = within(screen.getByRole('group', { name: 'Quick options' }))
  const ratioSwitch = quick.getByRole('switch', {
    name: 'Detect ratio updates',
  })
  expect(ratioSwitch).not.toBeChecked()
  await user.click(ratioSwitch)
  expect(ratioSwitch).toBeChecked()

  await user.click(screen.getByRole('button', { name: 'Update Channel' }))
  await waitFor(() => expect(put).toHaveBeenCalled())
  const payload = put.mock.calls[0]?.[1] as {
    setting: string
    settings: string
  }
  expect(JSON.parse(payload.setting)).toMatchObject({
    upstream_group_ratio: 0.65,
    upstream_group_name: 'vip',
  })
  expect(JSON.parse(payload.settings)).toMatchObject({
    upstream_ratio_update_check_enabled: true,
  })
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/channel/upstream_ratio/detect',
      { id: 18 },
      expect.anything()
    )
  )
})
