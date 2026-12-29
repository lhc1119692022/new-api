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
import { ChannelCosts } from '../drawers/channel-costs'
import { ChannelMutateDrawer } from '../drawers/channel-mutate-drawer'

test('unit sales stay pending at 1x and only matching purchase quotes can fill missing rules', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  const base = { monthly_fixed_cost: 0, note: '' }
  render(
    <ChannelCosts
      channelId={18}
      groups={['default']}
      models={['short', 'long', 'manual', 'text']}
      sellingRatios={{ default: 1 }}
      channelRatio={1}
      saved={{
        default_rule: base,
        overrides: [
          {
            ...base,
            channel_id: 18,
            model_name: 'manual',
            use_group: '',
            pricing_mode: 'free',
          },
        ],
        selling_units: {
          default: {
            short: 'per_second',
            long: 'per_request',
            manual: 'per_second',
          },
        },
        upstream_prices: {
          short: {
            pricing_mode: 'per_second',
            upstream_model: 'up-short',
            upstream_value: 0.21,
          },
          long: {
            pricing_mode: 'per_second',
            upstream_model: 'up-long',
            upstream_value: 0.4,
          },
          manual: {
            pricing_mode: 'per_second',
            upstream_model: 'up-manual',
            upstream_value: 0.9,
          },
        },
      }}
      showErrors={false}
      disabled={false}
      onChange={onChange}
    />
  )
  expect(
    screen.getByRole('button', { name: 'Show models that need prices' })
  ).toHaveTextContent('2')
  expect(onChange).not.toHaveBeenCalled()
  await user.click(
    screen.getByRole('button', { name: 'Apply matching quotes' })
  )
  expect(onChange).toHaveBeenCalledWith({
    default_rule: base,
    overrides: [
      expect.objectContaining({ model_name: 'manual', pricing_mode: 'free' }),
      expect.objectContaining({
        model_name: 'short',
        pricing_mode: 'per_second',
        upstream_value: 0.21,
        use_group: 'default',
      }),
    ],
  })
})

test('video tools display time and upload costs without a resolution multiplier', () => {
  const base = { monthly_fixed_cost: 0, note: '' }
  render(
    <ChannelCosts
      channelId={235}
      groups={['public']}
      models={['video-extend']}
      saved={{
        default_rule: base,
        overrides: [
          {
            ...base,
            channel_id: 235,
            model_name: 'video-extend',
            use_group: 'public',
            pricing_mode: 'per_second',
            video_rates: {
              input: { price: 0.12336, upload_gb: 3.33252 },
            },
          },
        ],
      }}
      showErrors={false}
      disabled={false}
      onChange={vi.fn()}
    />
  )
  expect(screen.getByText(/0.12336.*Upload \/ GB: 3.33252/)).toBeVisible()
})

test('group rules show their actual character and image tier prices', () => {
  const base = { monthly_fixed_cost: 0, note: '' }
  render(
    <ChannelCosts
      channelId={18}
      groups={['public']}
      models={['speech', 'images']}
      saved={{
        default_rule: base,
        overrides: [
          {
            ...base,
            channel_id: 18,
            model_name: 'speech',
            use_group: 'public',
            pricing_mode: 'per_1k_chars',
            upstream_value: 0.115,
          },
          {
            ...base,
            channel_id: 18,
            model_name: 'images',
            use_group: 'public',
            pricing_mode: 'per_output',
            image_rates: { standard: 0.07, '4k': 0.12 },
          },
        ],
      }}
      showErrors={false}
      disabled={false}
      onChange={vi.fn()}
    />
  )
  expect(screen.getByText(/Per 1,000 characters.*0.115/)).toBeVisible()
  expect(screen.getByText(/standard: 0.07.*4k: 0.12/)).toBeVisible()
})

test('transfer input rates are not additional output resolutions', () => {
  const base = { monthly_fixed_cost: 0, note: '' }
  const names = ['photo', 'photo-pro']
  render(
    <ChannelCosts
      channelId={238}
      groups={['public']}
      models={names}
      saved={{
        default_rule: base,
        overrides: names.map((model_name, index) => ({
          ...base,
          channel_id: 238,
          model_name,
          use_group: 'public',
          pricing_mode: 'per_output',
          image_rates: {
            '1k': 0.1,
            '2k': 0.2,
            [index ? 'reference_after_first' : 'reference']: 0.03,
          },
        })),
      }}
      showErrors={false}
      disabled={false}
      onChange={vi.fn()}
    />
  )
  expect(screen.getByText(/Reference image cost: 0.03/)).toBeVisible()
  expect(screen.getByText(/Reference image cost after the first: 0.03/)).toBeVisible()
  expect(screen.queryByText(/4k/)).not.toBeInTheDocument()
})

test('FLUX price checks require only the three offered resolutions', () => {
  const base = { monthly_fixed_cost: 0, note: '' }
  render(
    <ChannelCosts
      channelId={230}
      groups={['public']}
      models={['flux-3-image']}
      saved={{
        default_rule: base,
        overrides: [
          {
            ...base,
            channel_id: 230,
            model_name: 'flux-3-image',
            use_group: 'public',
            pricing_mode: 'per_output',
            image_rates: { '1k': 0.19, '2k': 0.38, '4k': 2 },
          },
        ],
      }}
      showErrors={false}
      disabled={false}
      onChange={vi.fn()}
    />
  )
  expect(screen.getByText(/1k: 0.19.*2k: 0.38.*4k: 2/)).toBeVisible()
  expect(screen.queryByText(/768/)).not.toBeInTheDocument()
})

test('nano banana 3 four-tier image rates including 8k render without pending warning', () => {
  const base = { monthly_fixed_cost: 0, note: '' }
  render(
    <ChannelCosts
      channelId={225}
      groups={['「生图」专线']}
      models={['gemini-nano-banana-3']}
      saved={{
        default_rule: base,
        overrides: [
          {
            ...base,
            channel_id: 225,
            model_name: 'gemini-nano-banana-3',
            use_group: '「生图」专线',
            pricing_mode: 'per_output',
            image_rates: { '1k': 0.07, '2k': 0.07, '4k': 0.07, '8k': 0.12005 },
          },
        ],
      }}
      showErrors={false}
      disabled={false}
      onChange={vi.fn()}
    />
  )
  expect(
    screen.getByText(/1k: 0.07.*2k: 0.07.*4k: 0.07.*8k: 0.12005/)
  ).toBeVisible()
  expect(screen.queryByText(/Price pending/)).not.toBeInTheDocument()
})

test('a saved partial video tariff still flags the missing reference price', () => {
  const rate = { price: 0.44278, reference_pending: true }
  render(
    <ChannelCosts
      channelId={232}
      groups={['public']}
      models={['seedance-2-6']}
      channelRatio={1}
      saved={{
        default_rule: { monthly_fixed_cost: 0, note: '' },
        overrides: [
          {
            channel_id: 232,
            model_name: 'seedance-2-6',
            use_group: 'public',
            pricing_mode: 'per_second',
            monthly_fixed_cost: 0,
            note: '',
            video_rates: { '720p': rate },
          },
        ],
      }}
      showErrors={false}
      disabled={false}
      onChange={vi.fn()}
    />
  )
  expect(
    screen.getByRole('button', { name: 'Show models that need prices' })
  ).toHaveTextContent('1')
  expect(
    screen.getAllByText(/With reference video: Price pending/).length
  ).toBeGreaterThan(0)
  expect(
    screen.queryByRole('button', { name: 'Apply matching quotes' })
  ).toBeNull()
})

test('a multi-tier quotation with conflicting currency stays read-only until confirmed', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        model_prices: {
          movie: {
            upstream_model: 'mapped',
            pricing_mode: 'per_second',
            currency: 'unconfirmed',
            upstream_value: 0,
            video_rates: {
              '480p': { price: 0.14 },
              '720p': { price: 0.25, input_second: 0.125 },
            },
          },
        },
      },
    },
  })
  render(
    <ChannelCosts
      channelId={18}
      groups={['public']}
      models={['movie']}
      channelRatio={1}
      saved={{
        default_rule: { monthly_fixed_cost: 0, note: '' },
        overrides: [],
        selling_units: { public: { movie: 'per_second' } },
      }}
      showErrors={false}
      disabled={false}
      onChange={onChange}
    />
  )
  expect(post).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Sync upstream prices' }))
  expect(await screen.findByText(/480p: 0.14/)).toHaveTextContent('720p: 0.25')
  expect(
    screen.queryByRole('button', { name: 'Apply matching quotes' })
  ).toBeNull()
  await user.selectOptions(screen.getByLabelText('Confirm currency'), 'USD')
  await user.click(
    screen.getByRole('button', { name: 'Apply matching quotes' })
  )
  expect(onChange.mock.calls[0][0].overrides[0]).toMatchObject({
    model_name: 'movie',
    use_group: 'public',
    pricing_mode: 'per_second',
    video_rates: {
      '480p': { price: 0.14 },
      '720p': { price: 0.25, input_second: 0.125 },
    },
  })
})

test('applying quotes respects the selected group and model search', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  const models = Array.from({ length: 10 }, (_, index) => `clip-${index}`)
  const units = Object.fromEntries(
    models.map((id) => [id, 'per_second' as const])
  )
  render(
    <ChannelCosts
      channelId={18}
      groups={['public', 'vip']}
      models={models}
      channelRatio={1}
      saved={{
        default_rule: { monthly_fixed_cost: 0, note: '' },
        overrides: [],
        selling_units: { public: units, vip: units },
        upstream_prices: Object.fromEntries(
          models.map((id) => [
            id,
            {
              upstream_model: id,
              pricing_mode: 'per_second' as const,
              upstream_value: 0.125,
            },
          ])
        ),
      }}
      showErrors={false}
      disabled={false}
      onChange={onChange}
    />
  )
  await user.selectOptions(
    screen.getByLabelText('Cost by selling group'),
    'vip'
  )
  await user.type(screen.getByRole('searchbox'), 'clip-3')
  await user.click(
    screen.getByRole('button', { name: 'Apply matching quotes' })
  )
  expect(onChange.mock.calls[0][0].overrides).toEqual([
    expect.objectContaining({
      model_name: 'clip-3',
      use_group: 'vip',
      upstream_value: 0.125,
    }),
  ])
})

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

test.each([
  { selection: 'other', id: 24 },
  { selection: 'legacy', id: undefined },
])(
  'choosing $selection replaces the previous Model Plaza binding even at the same ratio',
  async ({ selection, id }) => {
    const user = userEvent.setup()
    const source = 'https://relay.example/api/v1/model-plaza'
    vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        data: {
          supported: true,
          source,
          groups: [
            { group: 'first', group_id: 13, ratio: 0.07 },
            { group: 'other', group_id: 24, ratio: 0.07 },
            { group: 'legacy', ratio: 0.07 },
          ],
        },
      },
    })
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true } })
    render(<DrawerHarness initialChannelId={18} />)
    await screen.findByDisplayValue('0.08')
    await user.click(
      screen.getByRole('button', { name: 'Fetch upstream group ratios' })
    )
    await user.click(
      await screen.findByRole('button', { name: /first.*0\.07x/ })
    )
    await user.click(
      screen.getByRole('button', { name: new RegExp(`${selection}.*0[.]07x`) })
    )
    await user.click(screen.getByRole('button', { name: 'Update Channel' }))
    await waitFor(() => expect(put).toHaveBeenCalled())
    const setting = JSON.parse(
      (put.mock.calls[0][1] as { setting: string }).setting
    )
    expect(setting.upstream_group_name).toBe(selection)
    expect(setting.upstream_group_id).toBe(id)
    expect(setting.upstream_group_source).toBe(id ? source : undefined)
  }
)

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
