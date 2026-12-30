import { expect, test, vi } from 'vitest'

import { api, getUserGroups } from '../api'

test('isolates a signed-in supplier scope from the site and other models', async () => {
  const site = vi.spyOn(api, 'get').mockRejectedValue(new Error('site auth'))
  const model = 'muse-video-2.0'
  const offer = { desc: 'HOLO', ratio: '1', models: [model] }
  const readGroups = vi.fn(async () => ({
    success: true,
    data: {
      HOLO: offer,
      auto: offer,
      inactive: { ...offer, has_active_channels: false },
      unknown: { desc: 'no model evidence', ratio: 1 },
      other: { ...offer, models: ['muse-video-2.0-v'] },
    },
  }))
  try {
    const result = await getUserGroups({ model, readGroups })
    expect(result.data).toEqual({ HOLO: offer })
    expect(readGroups).toHaveBeenCalledOnce()
    expect(site).not.toHaveBeenCalled()
    const empty = await getUserGroups({ model: 'unsupported', readGroups })
    expect(empty.data).toEqual({})
    await expect(getUserGroups()).rejects.toThrow('site auth')
    expect(site).toHaveBeenCalledWith('/api/user/self/groups')
  } finally {
    site.mockRestore()
  }
})
