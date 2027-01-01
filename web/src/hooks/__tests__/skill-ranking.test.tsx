import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { useSkillRankingSnapshot } from '../use-skill-ranking'

const headers = async () => ({ 'Content-Type': 'application/json' })
const stats = (id: string) =>
  new Response(JSON.stringify({ mine: { [id]: 1 }, hot: {} }))

afterEach(() => vi.unstubAllGlobals())

it('ignores a previous account response and clears its ranking before loading the next account', async () => {
  let finish!: (value: Response) => void
  const first = new Promise<Response>((resolve) => {
    finish = resolve
  })
  const request = vi
    .fn()
    .mockReturnValueOnce(first)
    .mockResolvedValueOnce(stats('second'))
  vi.stubGlobal('fetch', request)
  const hook = renderHook(
    (account) => useSkillRankingSnapshot(true, { account, headers }),
    { initialProps: 1 }
  )
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1))
  hook.rerender(2)
  await waitFor(() =>
    expect(hook.result.current.stats.mine).toEqual({ second: 1 })
  )
  await act(async () => finish(stats('first')))
  expect(hook.result.current.stats.mine).toEqual({ second: 1 })
  hook.rerender(3)
  expect(hook.result.current.stats.mine).toEqual({})
  hook.unmount()
})

it('keeps an open list stable, records one pick without a prompt or account and refreshes when reopened', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(stats('initial'))
    .mockResolvedValueOnce(new Response('{}'))
    .mockResolvedValueOnce(stats('later'))
  vi.stubGlobal('fetch', request)
  const hook = renderHook(
    (open) => useSkillRankingSnapshot(open, { account: 1, headers }),
    { initialProps: true }
  )
  await waitFor(() =>
    expect(hook.result.current.stats.mine).toEqual({ initial: 1 })
  )
  hook.result.current.record('car-photo-prompt')
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2))
  const [url, options] = request.mock.calls[1]
  expect(url).toBe('/api/agent/skill-picks')
  expect(options.method).toBe('POST')
  expect(JSON.parse(options.body)).toEqual({
    skillId: 'car-photo-prompt',
    eventId: expect.any(String),
  })
  expect(hook.result.current.stats.mine).toEqual({ initial: 1 })
  hook.rerender(false)
  hook.rerender(true)
  await waitFor(() =>
    expect(hook.result.current.stats.mine).toEqual({ later: 1 })
  )
  hook.unmount()
})
