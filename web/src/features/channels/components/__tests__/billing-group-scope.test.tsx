import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from '@tanstack/react-router'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { useEffect, useState } from 'react'
import { I18nextProvider } from 'react-i18next'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  onTestFinished,
  test,
  vi,
} from 'vitest'

import { api, type ApiRequestConfig } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { getGroups } from '../../api'
import { channelSchema, type Channel } from '../../types'
import { ChannelsProvider, useChannels } from '../channels-provider'
import { EditTagDialog } from '../dialogs/edit-tag-dialog'
import { TagBatchEditDialog } from '../dialogs/tag-batch-edit-dialog'
import { ChannelMutateDrawer } from '../drawers/channel-mutate-drawer'

const originalAuth = useAuthStore.getState().auth
let client: QueryClient
let billingGroups: string[]
let groupRatios: Record<string, number> | undefined
let groupRequestConfigs: Array<ApiRequestConfig | undefined>

function savedChannel() {
  return channelSchema.parse({
    id: 42,
    name: 'Existing channel',
    type: 1,
    key: '',
    status: 1,
    created_time: 1,
    test_time: 0,
    response_time: 0,
    balance_updated_time: 0,
    models: 'gpt-4o',
    group: 'default',
    base_url: 'https://saved.example',
    setting: '{"upstream_group_ratio":1}',
  })
}

function TagEditor(props: { batch: boolean }) {
  const { setCurrentTag } = useChannels()
  useEffect(() => setCurrentTag('prod'), [setCurrentTag])
  const Editor = props.batch ? TagBatchEditDialog : EditTagDialog
  return <Editor open onOpenChange={vi.fn()} />
}

function ChannelDrawerHarness(props: { currentRow?: Channel }) {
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
            currentRow={props.currentRow}
          />
        </ChannelsProvider>
      </RouterContextProvider>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  billingGroups = ['standard', 'vip']
  groupRatios = undefined
  groupRequestConfigs = []
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  useAuthStore.setState({
    auth: {
      ...originalAuth,
      user: { id: 1, username: 'root', role: ROLE.SUPER_ADMIN },
    },
  })
  vi.spyOn(api, 'get').mockImplementation(
    async (url, config?: ApiRequestConfig) => {
      if (url === '/api/group/') {
        groupRequestConfigs.push(config)
        return {
          data: {
            success: true,
            data: billingGroups,
            group_ratio: groupRatios,
          },
        }
      }
      if (url === '/api/channel/tag/models') {
        return { data: { success: true, data: 'gpt-4o' } }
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
      if (url === '/api/prefill_group') {
        return { data: { success: true, data: [] } }
      }
      if (url === '/api/channel/42') {
        return { data: { success: true, data: savedChannel() } }
      }
      throw new Error(`Unexpected GET ${url}`)
    }
  )
})

afterEach(() => {
  cleanup()
  client.clear()
  useAuthStore.setState({ auth: originalAuth })
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('channels billing group scope', () => {
  test('getGroups requests /api/group/ with scope=billing', async () => {
    const response = await getGroups()

    expect(response).toEqual({ success: true, data: ['standard', 'vip'] })
    expect(groupRequestConfigs).toEqual([{ params: { scope: 'billing' } }])
  })

  test('clears untouched default group on new channel when default is not in billing groups', async () => {
    groupRatios = { standard: 0.012345, vip: 0 }
    const post = vi
      .spyOn(api, 'post')
      .mockResolvedValue({ data: { success: true } })
    const user = userEvent.setup()

    render(<ChannelDrawerHarness />)
    await user.click(await screen.findByRole('option', { name: /^OpenAI / }))

    await waitFor(() => {
      expect(groupRequestConfigs).toEqual([{ params: { scope: 'billing' } }])
    })
    expect(client.getQueryData(['groups', 'billing'])).toEqual({
      success: true,
      data: ['standard', 'vip'],
      group_ratio: groupRatios,
    })

    const groupField = screen
      .getByText('Groups')
      .closest<HTMLElement>('[data-slot="form-item"]')
    expect(groupField).toBeTruthy()
    if (!groupField) return

    await waitFor(() => {
      expect(within(groupField).queryByText('default')).not.toBeInTheDocument()
    })

    fireEvent.change(screen.getByRole('textbox', { name: /^Name\s*\*$/ }), {
      target: { value: 'Billing Channel' },
    })
    fireEvent.change(screen.getByLabelText('API Key *'), {
      target: { value: 'sk-test-key' },
    })
    fireEvent.change(screen.getByLabelText('Upstream Group Ratio *'), {
      target: { value: '1' },
    })
    await user.type(
      screen.getByRole('combobox', {
        name: 'Select models or add custom ones',
      }),
      'gpt-4o,'
    )
    await user.keyboard('{Escape}')

    await user.click(screen.getByRole('button', { name: 'Create Channel' }))
    expect(
      await within(groupField).findByText('Group is required')
    ).toBeVisible()
    expect(post).not.toHaveBeenCalled()

    await user.click(within(groupField).getByRole('combobox'))
    expect(await screen.findByRole('option', { name: 'vip 0x' })).toBeVisible()
    await user.click(screen.getByRole('option', { name: 'standard 0.012345x' }))
    await user.keyboard('{Escape}')
    expect(within(groupField).getByText('standard 0.012345x')).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Create Channel' }))
    await waitFor(() => expect(post).toHaveBeenCalled())
    expect(post.mock.calls[0]?.[1]).toMatchObject({
      mode: 'single',
      channel: {
        name: 'Billing Channel',
        group: 'standard',
      },
    })
  })

  test('keeps default group on new channel when default is included in billing groups', async () => {
    billingGroups = ['default', 'vip']
    groupRatios = { default: 1, vip: -1 }
    const user = userEvent.setup()

    render(<ChannelDrawerHarness />)
    await user.click(await screen.findByRole('option', { name: /^OpenAI / }))

    await waitFor(() => {
      expect(groupRequestConfigs).toEqual([{ params: { scope: 'billing' } }])
    })

    const groupField = screen
      .getByText('Groups')
      .closest<HTMLElement>('[data-slot="form-item"]')
    expect(groupField).toBeTruthy()
    if (!groupField) return

    expect(await within(groupField).findByText('default 1x')).toBeVisible()
    await user.click(within(groupField).getByRole('combobox'))
    expect(await screen.findByRole('option', { name: 'vip' })).toBeVisible()
  })

  test('preserves saved default group when editing an existing channel even if default is absent from billing groups', async () => {
    groupRatios = { standard: 0.8 }

    render(<ChannelDrawerHarness currentRow={savedChannel()} />)
    await screen.findByDisplayValue('Existing channel')
    await waitFor(() => {
      expect(groupRequestConfigs).toEqual([{ params: { scope: 'billing' } }])
    })

    const groupField = screen
      .getByText('Groups')
      .closest<HTMLElement>('[data-slot="form-item"]')
    expect(groupField).toBeTruthy()
    if (!groupField) return

    expect(await within(groupField).findByText('default')).toBeVisible()
    const user = userEvent.setup()
    await user.click(within(groupField).getByRole('combobox'))
    expect(
      await screen.findByRole('option', { name: 'standard 0.8x' })
    ).toBeVisible()
    expect(screen.getByRole('option', { name: 'vip' })).toBeVisible()
  })

  test('switching languages reformats the selected multiplier and options without changing the submitted groups', async () => {
    billingGroups = ['default', 'vip']
    groupRatios = { default: 1, vip: 1.125 }
    const labels = {
      en: '1.125x',
      fr: '1,125x',
      zhCN: '1.125x',
      ru: '1,125x',
      zhTW: '1.125x',
      vi: '1,125x',
      ja: '1.125x',
      invalid_locale: `${(1.125).toLocaleString()}x`,
    }
    const translations = createInstance()
    await translations.init({
      lng: 'en',
      fallbackLng: false,
      resources: Object.fromEntries(
        Object.keys(labels).map((code) => [
          code,
          { translation: { Groups: 'Groups' } },
        ])
      ),
    })
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true } })
    const user = userEvent.setup()
    render(
      <I18nextProvider i18n={translations}>
        <ChannelDrawerHarness currentRow={savedChannel()} />
      </I18nextProvider>
    )
    const field = (await screen.findByText('default 1x')).closest<HTMLElement>(
      '[data-slot="form-item"]'
    )
    expect(field).toBeTruthy()
    if (!field) return
    const groups = within(field)
    await user.click(groups.getByRole('combobox'))
    await user.click(await screen.findByRole('option', { name: 'vip 1.125x' }))
    await user.keyboard('{Escape}')

    for (const [language, label] of Object.entries(labels)) {
      await act(() => translations.changeLanguage(language))
      expect(groups.getByText(`vip ${label}`), language).toBeVisible()
    }
    await act(() => translations.changeLanguage('fr'))
    await user.click(groups.getByRole('combobox'))
    expect(
      await screen.findByRole('option', { name: 'vip 1,125x', selected: true })
    ).toBeVisible()
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Update Channel' }))
    await waitFor(() => expect(put).toHaveBeenCalled())
    expect(put.mock.calls[0]?.[1]).toMatchObject({ group: 'default,vip' })
  })

  test.each([true, false])(
    'tag editor (batch=%s) shows the group price without submitting it as part of the name',
    async (batch) => {
      if (!('getAnimations' in HTMLElement.prototype)) {
        Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
          configurable: true,
          value: () => [],
        })
        onTestFinished(() => {
          Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
        })
      }
      groupRatios = { standard: 0.25, vip: 0 }
      const put = vi
        .spyOn(api, 'put')
        .mockResolvedValue({ data: { success: true } })
      const user = userEvent.setup()
      render(
        <QueryClientProvider client={client}>
          <ChannelsProvider>
            <TagEditor batch={batch} />
          </ChannelsProvider>
        </QueryClientProvider>
      )

      await screen.findByDisplayValue('prod')
      if (batch) {
        await user.click(
          await screen.findByRole('combobox', { name: /Select groups/ })
        )
      }
      await user.click(await screen.findByText('standard 0.25x'))
      if (batch) await user.keyboard('{Escape}')
      await user.click(screen.getByRole('button', { name: 'Save Changes' }))
      await waitFor(() => expect(put).toHaveBeenCalled())
      expect(put.mock.calls[0]?.[1]).toMatchObject({ groups: 'standard' })
    }
  )
})
