import { QueryClient } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { createAppQueryClient } from '@/lib/query-client'
import { statusQueryOptions } from '@/lib/status-query'

import { getSetupStatus, isSetupComplete } from './api'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  sessionStorage.clear()
  localStorage.clear()
})

it('shares the branding status request on each of 41 reloads without an extra setup request', async () => {
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValue({ data: { success: true, data: { setup: true } } })
  for (let page = 0; page < 41; page++) {
    const client = new QueryClient()
    const [, complete] = await Promise.all([
      client.ensureQueryData(statusQueryOptions),
      isSetupComplete(client),
    ])
    expect(complete).toBe(true)
    client.clear()
  }
  expect(get.mock.calls.map(([url]) => url)).toEqual(
    Array(41).fill('/api/status')
  )
})

it('rechecks an incomplete setup and ignores a persisted status snapshot', async () => {
  localStorage.setItem('status', JSON.stringify({ setup: true }))
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValueOnce({ data: { success: true, data: { setup: false } } })
    .mockResolvedValueOnce({ data: { success: true, data: { setup: true } } })
  const client = new QueryClient()
  expect(await isSetupComplete(client)).toBe(false)
  expect(await isSetupComplete(client)).toBe(true)
  expect(get).toHaveBeenCalledTimes(2)
  client.clear()
})

it('uses only a short-lived confirmed setup fallback and always checks the explicit setup page', async () => {
  let now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data: url === '/api/status' ? {} : { status: true },
    },
  }))
  const check = () => isSetupComplete(new QueryClient())
  const setupCalls = () =>
    get.mock.calls.filter(([url]) => url === '/api/setup').length
  expect(await check()).toBe(true)
  expect(await check()).toBe(true)
  expect(setupCalls()).toBe(1)
  now += 61_000
  expect(await check()).toBe(true)
  expect(setupCalls()).toBe(2)
  get.mockResolvedValueOnce({
    data: { success: true, data: { status: false } },
  })
  expect((await getSetupStatus()).data?.status).toBe(false)
  expect(await check()).toBe(true)
  expect(setupCalls()).toBe(4)
})

it('leaves setup undecided on malformed or failed responses and retries on the next navigation', async () => {
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValueOnce({ data: { success: true, data: {} } })
    .mockResolvedValueOnce({ data: { success: false, data: { status: true } } })
    .mockResolvedValueOnce({
      data: { success: true, data: { status: 'false' } },
    })
    .mockResolvedValueOnce({ data: { success: true, data: { status: false } } })
    .mockResolvedValueOnce({ data: { success: true, data: { status: true } } })
  const client = new QueryClient()
  expect(await isSetupComplete(client)).toBeUndefined()
  expect(await isSetupComplete(client)).toBeUndefined()
  expect(await isSetupComplete(client)).toBe(false)
  expect(await isSetupComplete(client)).toBe(true)
  expect(get).toHaveBeenCalledTimes(5)
  client.clear()
})

it('does not automatically retry a production 429 or issue an extra setup request', async () => {
  vi.stubEnv('DEV', false)
  const client = createAppQueryClient()
  const error = { response: { status: 429 } }
  const retry = client.getDefaultOptions().queries?.retry
  expect(
    typeof retry === 'function' && retry(0, new Error('busy', { cause: error }))
  ).toBe(false)
  client.setQueryDefaults(['status'], { meta: { errorToast: false } })
  const get = vi
    .spyOn(api, 'get')
    .mockRejectedValueOnce(error)
    .mockResolvedValueOnce({ data: { success: true, data: { setup: true } } })
  await expect(isSetupComplete(client)).rejects.toBe(error)
  expect(get).toHaveBeenCalledTimes(1)
  expect(await isSetupComplete(client)).toBe(true)
  expect(get).toHaveBeenCalledTimes(2)
  client.clear()
})

it('does not persist a fallback after a failed status request', async () => {
  const get = vi
    .spyOn(api, 'get')
    .mockRejectedValueOnce({ response: { status: 503 } })
    .mockResolvedValueOnce({ data: { success: true, data: { status: true } } })
    .mockResolvedValueOnce({ data: { success: true, data: {} } })
    .mockResolvedValueOnce({ data: { success: true, data: { status: false } } })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  expect(await isSetupComplete(client)).toBe(true)
  expect(await isSetupComplete(client)).toBe(false)
  expect(get.mock.calls.map(([url]) => url)).toEqual([
    '/api/status',
    '/api/setup',
    '/api/status',
    '/api/setup',
  ])
  client.clear()
})
