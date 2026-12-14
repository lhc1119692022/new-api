import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { ChannelPriceSync } from '../channel-price-sync'

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    search,
    children,
  }: {
    to: string
    search: { channel_id: number }
    children: string
  }) => <a href={`${to}?channel_id=${search.channel_id}`}>{children}</a>,
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('syncs enabled channels once and links to the channels needing manual pricing', async () => {
  const user = userEvent.setup()
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        synced_models: 32,
        missing_models: 1,
        synced_channels: 2,
        total_channels: 2,
        failed_channels: 0,
        channels: [
          {
            channel_id: 8,
            channel_name: 'Complete',
            status: 'synced',
            synced: 30,
            missing: [],
          },
          {
            channel_id: 18,
            channel_name: 'Partial',
            status: 'partial',
            synced: 2,
            missing: ['special-video'],
          },
        ],
      },
    },
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChannelPriceSync />
    </QueryClientProvider>
  )
  await user.click(screen.getByRole('button', { name: 'Sync upstream prices' }))
  expect(post).toHaveBeenCalledTimes(1)
  expect(post.mock.calls[0][0]).toBe('/api/option/profit_analytics/sync_prices')
  const panel = within(await screen.findByRole('dialog'))
  expect(panel.getByText(/special-video/)).toBeVisible()
  expect(panel.getByRole('link', { name: /Partial/ })).toHaveAttribute(
    'href',
    '/channels?channel_id=18'
  )
  expect(panel.queryByText('Complete')).not.toBeInTheDocument()
})
