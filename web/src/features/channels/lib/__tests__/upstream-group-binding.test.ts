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
import { expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { updateChannel } from '../../api'
import { channelSchema } from '../../types'
import {
  buildSettingJSON,
  channelFormSchema,
  transformChannelToFormDefaults,
} from '../channel-form'

const binding = {
  upstream_group_id: 13,
  upstream_group_source: 'https://relay.example/api/v1/model-plaza',
  upstream_group_name: 'research',
  upstream_group_ratio: 0.07,
}

function savedChannel() {
  return transformChannelToFormDefaults(
    channelSchema.parse({
      id: 18,
      name: 'Relay',
      type: 1,
      key: '',
      base_url: 'https://relay.example/v1',
      status: 1,
      created_time: 1,
      test_time: 0,
      response_time: 0,
      balance_updated_time: 0,
      group: 'default',
      models: 'text',
      setting: JSON.stringify(binding),
    })
  )
}

test('saving a different channel field preserves a source-bound group through validation', () => {
  const form = channelFormSchema.parse({ ...savedChannel(), name: 'New name' })
  expect(JSON.parse(buildSettingJSON(form))).toMatchObject(binding)
})

test('a channel editor removing the name also detaches the previous ID and source', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  try {
    const setting = JSON.stringify({
      ...binding,
      upstream_group_name: undefined,
      upstream_group_ratio: 0.12,
      force_format: true,
    })
    await updateChannel(18, { setting })
    const payload = put.mock.calls[0][1] as { setting: string }
    expect(JSON.parse(payload.setting)).toEqual({
      upstream_group_ratio: 0.12,
      force_format: true,
    })
  } finally {
    put.mockRestore()
  }
})

test('entering a manual multiplier without a group removes the entire binding', () => {
  const form = savedChannel()
  form.upstream_group_name = ''
  form.upstream_group_ratio = '0.05'
  const setting = JSON.parse(buildSettingJSON(form))
  expect(setting.upstream_group_ratio).toBe(0.05)
  expect(setting).not.toHaveProperty('upstream_group_name')
  expect(setting).not.toHaveProperty('upstream_group_id')
  expect(setting).not.toHaveProperty('upstream_group_source')
})
