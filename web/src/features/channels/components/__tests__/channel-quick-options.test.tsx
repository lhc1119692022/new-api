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
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import { Form } from '@/components/ui/form'
import { api } from '@/lib/api'

import {
  CHANNEL_TYPE_NEW_API,
  CHANNEL_TYPE_SUB2API,
  CHANNEL_TYPE_TASK_PLUGIN,
} from '../../constants'
import { CHANNEL_TYPE_ADVANCED_CUSTOM } from '../../lib/advanced-custom'
import {
  CHANNEL_FORM_DEFAULT_VALUES,
  transformChannelToFormDefaults,
  transformFormDataToCreatePayload,
  transformFormDataToUpdatePayload,
  type ChannelFormValues,
} from '../../lib/channel-form'
import { channelSchema } from '../../types'
import { ChannelQuickOptions } from '../channel-quick-options'
import type { PassthroughKind } from '../dialogs/passthrough-warning-dialog'

type HarnessProps = {
  channelType?: number
  layout?: 'stacked' | 'inline'
  values?: Partial<ChannelFormValues>
  locked?: boolean
  confirm: (kind: PassthroughKind) => Promise<boolean>
  onSave?: (values: ChannelFormValues) => void
}

function QuickOptionsHarness(props: HarnessProps) {
  const channelType = props.channelType ?? 1
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } })
  )
  const [router] = useState(() =>
    createRouter({
      routeTree: createRootRoute(),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    })
  )
  const form = useForm<ChannelFormValues>({
    defaultValues: {
      ...CHANNEL_FORM_DEFAULT_VALUES,
      type: channelType,
      ...props.values,
    },
  })
  return (
    <QueryClientProvider client={client}>
      <RouterContextProvider router={router}>
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit((values) => props.onSave?.(values))}
          >
            <ChannelQuickOptions
              channelType={channelType}
              sensitiveLocked={props.locked === true}
              disabled={false}
              layout={props.layout}
              confirmEnablePassthrough={props.confirm}
            />
            <button type='submit'>Save</button>
          </form>
        </Form>
      </RouterContextProvider>
    </QueryClientProvider>
  )
}

const HEADERS_SWITCH = { name: 'Pass Through Request Headers' }
const BODY_SWITCH = { name: 'Pass Through Body' }

beforeEach(() => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: {} },
  })
})

describe('header passthrough quick option', () => {
  test('is checked when the header override contains the wildcard rule', () => {
    render(
      <QuickOptionsHarness
        values={{ header_override: '{"*": true, "X-Foo": "bar"}' }}
        confirm={() => Promise.resolve(true)}
      />
    )
    expect(screen.getByRole('switch', HEADERS_SWITCH)).toBeChecked()
  })

  test('is unchecked when the header override has no wildcard rule', () => {
    render(
      <QuickOptionsHarness
        values={{ header_override: '{"X-Foo": "bar"}' }}
        confirm={() => Promise.resolve(true)}
      />
    )
    expect(screen.getByRole('switch', HEADERS_SWITCH)).not.toBeChecked()
  })

  test('enabling asks for confirmation and merges the wildcard rule into existing overrides on approval', async () => {
    const user = userEvent.setup()
    const confirm = vi.fn(() => Promise.resolve(true))
    const saved: ChannelFormValues[] = []
    render(
      <QuickOptionsHarness
        values={{ header_override: '{"X-Foo": "bar"}' }}
        confirm={confirm}
        onSave={(values) => saved.push(values)}
      />
    )
    const toggle = screen.getByRole('switch', HEADERS_SWITCH)
    await user.click(toggle)
    expect(confirm).toHaveBeenCalledWith('headers')
    await waitFor(() => expect(toggle).toBeChecked())
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(JSON.parse(saved[0].header_override ?? '')).toEqual({
      '*': true,
      'X-Foo': 'bar',
    })
  })

  test('declining the confirmation leaves the header override untouched', async () => {
    const user = userEvent.setup()
    const saved: ChannelFormValues[] = []
    render(
      <QuickOptionsHarness
        values={{ header_override: '' }}
        confirm={() => Promise.resolve(false)}
        onSave={(values) => saved.push(values)}
      />
    )
    const toggle = screen.getByRole('switch', HEADERS_SWITCH)
    await user.click(toggle)
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(toggle).not.toBeChecked()
    expect(saved[0].header_override).toBe('')
  })

  test('disabling removes the wildcard rule immediately without asking', async () => {
    const user = userEvent.setup()
    const confirm = vi.fn(() => Promise.resolve(true))
    const saved: ChannelFormValues[] = []
    render(
      <QuickOptionsHarness
        values={{ header_override: '{"*": true}' }}
        confirm={confirm}
        onSave={(values) => saved.push(values)}
      />
    )
    const toggle = screen.getByRole('switch', HEADERS_SWITCH)
    expect(toggle).toBeChecked()
    await user.click(toggle)
    expect(confirm).not.toHaveBeenCalled()
    expect(toggle).not.toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0].header_override).toBe('')
  })

  test('invalid header override JSON disables the switch and explains why', async () => {
    const user = userEvent.setup()
    const confirm = vi.fn(() => Promise.resolve(true))
    render(
      <QuickOptionsHarness
        values={{ header_override: '{"*": tru' }}
        confirm={confirm}
      />
    )
    const toggle = screen.getByRole('switch', HEADERS_SWITCH)
    expect(toggle).toHaveAttribute('aria-disabled', 'true')
    expect(toggle).not.toBeChecked()
    expect(
      screen.getByText('Fix the Request Header Override JSON first')
    ).toBeVisible()
    await user.click(toggle)
    expect(confirm).not.toHaveBeenCalled()
  })

  test('inline layout surfaces the warning as the toggle tooltip', () => {
    render(
      <QuickOptionsHarness
        layout='inline'
        confirm={() => Promise.resolve(true)}
      />
    )
    const toggle = screen.getByRole('switch', HEADERS_SWITCH)
    expect(toggle.closest('[title]')).toHaveAttribute(
      'title',
      'Enable when the upstream needs client information from Codex or Claude Code headers; may expose client information'
    )
  })
})

describe('user parameter passthrough', () => {
  const parameters = { name: 'User parameter passthrough' }

  test.each([
    { type: 1, layout: 'stacked', speed: undefined, obfuscation: true },
    { type: 14, layout: 'inline', speed: true, obfuscation: undefined },
    { type: 57, layout: 'inline', speed: undefined, obfuscation: true },
    {
      type: CHANNEL_TYPE_NEW_API,
      layout: 'stacked',
      speed: true,
      obfuscation: true,
    },
  ] as const)(
    'type $type supports partial selection and toggles only its functional fields in $layout options',
    async ({ type, layout, speed, obfuscation }) => {
      const user = userEvent.setup()
      const confirm = vi.fn(() => Promise.resolve(true))
      const saved: ChannelFormValues[] = []
      render(
        <QuickOptionsHarness
          channelType={type}
          layout={layout}
          values={{
            allow_service_tier: true,
            allow_safety_identifier: true,
            disable_store: true,
            claude_beta_query: true,
            settings: '{"unrelated":"keep"}',
          }}
          confirm={confirm}
          onSave={(values) => saved.push(values)}
        />
      )
      const toggle = screen.getByRole('checkbox', parameters)
      expect(toggle).toBePartiallyChecked()
      expect(screen.getByText('Partially enabled')).toBeVisible()
      toggle.focus()
      await user.keyboard(' ')
      expect(toggle).toBeChecked()
      expect(screen.getByRole('switch', BODY_SWITCH)).not.toBeChecked()
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(saved).toHaveLength(1))
      expect(saved[0]).toMatchObject({
        allow_safety_identifier: true,
        disable_store: true,
        claude_beta_query: true,
        allow_speed: speed === true,
        allow_include_obfuscation: obfuscation === true,
      })
      for (const payload of [
        transformFormDataToCreatePayload(saved[0]).channel,
        transformFormDataToUpdatePayload(saved[0], 42),
      ]) {
        const settings = JSON.parse(payload.settings ?? '{}')
        expect(settings).toMatchObject({
          allow_service_tier: true,
          unrelated: 'keep',
        })
        expect(settings.allow_inference_geo).toBe(speed)
        expect(settings.allow_speed).toBe(speed)
        expect(settings.allow_include_obfuscation).toBe(obfuscation)
        expect(
          JSON.parse(payload.setting ?? '{}').pass_through_body_enabled
        ).toBe(false)
      }
      await user.click(toggle)
      expect(toggle).not.toBeChecked()
      expect(toggle).not.toBePartiallyChecked()
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(saved).toHaveLength(2))
      expect(saved[1]).toMatchObject({
        allow_service_tier: false,
        allow_inference_geo: false,
        allow_speed: false,
        allow_include_obfuscation: false,
        allow_safety_identifier: true,
        disable_store: true,
        claude_beta_query: true,
      })
      expect(confirm).not.toHaveBeenCalled()
    }
  )

  test.each([
    { type: 1, geo: true },
    { type: 57, geo: false },
  ])(
    'type $type retains stored inference_geo=$geo without counting it in the shortcut',
    async ({ type, geo }) => {
      const user = userEvent.setup()
      const saved: ChannelFormValues[] = []
      const channel = channelSchema.parse({
        id: 42,
        name: 'Legacy OpenAI channel',
        type,
        key: '',
        status: 1,
        created_time: 0,
        test_time: 0,
        response_time: 0,
        balance_updated_time: 0,
        settings: JSON.stringify({ allow_inference_geo: geo }),
      })
      render(
        <QuickOptionsHarness
          channelType={type}
          values={transformChannelToFormDefaults(channel)}
          confirm={() => Promise.resolve(true)}
          onSave={(values) => saved.push(values)}
        />
      )
      const toggle = screen.getByRole('checkbox', parameters)
      expect(toggle).not.toBeChecked()
      expect(toggle).not.toBePartiallyChecked()
      for (const enabled of [true, false]) {
        await user.click(toggle)
        await user.click(screen.getByRole('button', { name: 'Save' }))
        await waitFor(() => expect(saved).toHaveLength(enabled ? 1 : 2))
        const values = saved[enabled ? 0 : 1]
        expect(values.allow_inference_geo).toBe(geo)
        const payload = transformFormDataToUpdatePayload(values, channel.id)
        expect(JSON.parse(payload.settings ?? '{}')).toMatchObject({
          allow_service_tier: enabled,
          allow_include_obfuscation: enabled,
          allow_inference_geo: geo,
        })
      }
    }
  )

  test.each([24, CHANNEL_TYPE_TASK_PLUGIN])(
    'type %s without supported relay fields hides the control',
    (type) => {
      render(
        <QuickOptionsHarness
          channelType={type}
          confirm={() => Promise.resolve(true)}
        />
      )
      expect(screen.queryByRole('checkbox', parameters)).not.toBeInTheDocument()
    }
  )

  test('the field shortcut never changes an existing raw passthrough choice', async () => {
    const user = userEvent.setup()
    const confirm = vi.fn(() => Promise.resolve(true))
    render(
      <QuickOptionsHarness
        values={{ pass_through_body_enabled: true }}
        confirm={confirm}
      />
    )
    const toggle = screen.getByRole('checkbox', parameters)
    expect(toggle).toHaveAccessibleDescription(/bypasses field controls/i)
    await user.click(toggle)
    expect(toggle).toBeChecked()
    expect(screen.getByRole('switch', BODY_SWITCH)).toBeChecked()
    expect(confirm).not.toHaveBeenCalled()
  })

  test('sensitive lock prevents changing a partial selection', async () => {
    const user = userEvent.setup()
    render(
      <QuickOptionsHarness
        locked
        values={{ allow_service_tier: true }}
        confirm={() => Promise.resolve(true)}
      />
    )
    const toggle = screen.getByRole('checkbox', parameters)
    expect(toggle).toHaveAttribute('aria-disabled', 'true')
    await user.click(toggle)
    expect(toggle).toBePartiallyChecked()
  })
})

describe('body passthrough quick option', () => {
  test.each([
    { channelType: 1, enabled: true },
    { channelType: CHANNEL_TYPE_ADVANCED_CUSTOM, enabled: true },
    { channelType: CHANNEL_TYPE_ADVANCED_CUSTOM, enabled: false },
    { channelType: CHANNEL_TYPE_ADVANCED_CUSTOM, enabled: undefined },
  ])(
    'channel type $channelType preserves body passthrough $enabled through create, update and reload',
    ({ channelType, enabled }) => {
      const channel = channelSchema.parse({
        id: 42,
        name: 'Body passthrough channel',
        type: channelType,
        key: '',
        status: 1,
        created_time: 0,
        test_time: 0,
        response_time: 0,
        balance_updated_time: 0,
        setting: JSON.stringify({ pass_through_body_enabled: enabled }),
      })
      const values = transformChannelToFormDefaults(channel)
      const payloads = [
        transformFormDataToCreatePayload(values).channel,
        transformFormDataToUpdatePayload(values, channel.id),
      ]
      for (const payload of payloads) {
        expect(
          JSON.parse(payload.setting ?? '{}').pass_through_body_enabled
        ).toBe(enabled === true)
        expect(
          transformChannelToFormDefaults({ ...channel, ...payload })
            .pass_through_body_enabled
        ).toBe(enabled === true)
      }
    }
  )

  test('enabling asks for confirmation and disabling does not', async () => {
    const user = userEvent.setup()
    const confirm = vi.fn(() => Promise.resolve(true))
    render(<QuickOptionsHarness confirm={confirm} />)
    const toggle = screen.getByRole('switch', BODY_SWITCH)
    expect(toggle).not.toBeChecked()
    await user.click(toggle)
    expect(confirm).toHaveBeenCalledWith('body')
    await waitFor(() => expect(toggle).toBeChecked())
    await user.click(toggle)
    expect(toggle).not.toBeChecked()
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  test('declining the confirmation keeps body passthrough off', async () => {
    const user = userEvent.setup()
    const saved: ChannelFormValues[] = []
    render(
      <QuickOptionsHarness
        confirm={() => Promise.resolve(false)}
        onSave={(values) => saved.push(values)}
      />
    )
    const toggle = screen.getByRole('switch', BODY_SWITCH)
    await user.click(toggle)
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(toggle).not.toBeChecked()
    expect(saved[0].pass_through_body_enabled).toBe(false)
  })

  test('shows the consequence warning as the switch description', () => {
    render(<QuickOptionsHarness confirm={() => Promise.resolve(true)} />)
    expect(
      screen.getByText(
        'Preserve upstream-specific fields when API formats match; bypasses model redirect, parameter override and format conversion'
      )
    ).toBeVisible()
  })
})

test('task plugin channels hide both passthrough switches', () => {
  render(
    <QuickOptionsHarness
      channelType={CHANNEL_TYPE_TASK_PLUGIN}
      confirm={() => Promise.resolve(true)}
    />
  )
  expect(screen.queryByRole('switch', BODY_SWITCH)).not.toBeInTheDocument()
  expect(screen.queryByRole('switch', HEADERS_SWITCH)).not.toBeInTheDocument()
  expect(
    screen.getByRole('switch', { name: 'Auto-disable channel' })
  ).toBeInTheDocument()
})

describe('responses websocket quick option', () => {
  const WEBSOCKET_SWITCH = { name: 'Responses WebSocket' }

  test.each([
    1,
    57,
    CHANNEL_TYPE_ADVANCED_CUSTOM,
    CHANNEL_TYPE_SUB2API,
    CHANNEL_TYPE_NEW_API,
  ])('is offered for channel type %s', (channelType) => {
    render(
      <QuickOptionsHarness
        channelType={channelType}
        confirm={() => Promise.resolve(true)}
      />
    )
    expect(screen.getByRole('switch', WEBSOCKET_SWITCH)).toBeInTheDocument()
  })

  test.each([14, CHANNEL_TYPE_TASK_PLUGIN])(
    'is hidden for channel type %s',
    (channelType) => {
      render(
        <QuickOptionsHarness
          channelType={channelType}
          confirm={() => Promise.resolve(true)}
        />
      )
      expect(
        screen.queryByRole('switch', WEBSOCKET_SWITCH)
      ).not.toBeInTheDocument()
    }
  )
})
