import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { FlowCharts } from '../flow-charts'

vi.mock('@visactor/react-vchart', () => ({
  VChart: () => <canvas aria-label='Sankey' />,
}))
vi.mock('@visactor/vchart', () => ({
  ThemeManager: { setCurrentTheme: vi.fn() },
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
})

it('scrolls only the diagram on narrow screens and resizes it for fewer columns and nodes', async () => {
  const user = userEvent.setup()
  const rows = Array.from({ length: 48 }, (_, index) => ({
    username: 'reader',
    node_name: 'east',
    token_id: 1,
    use_group: 'main',
    channel_id: 1,
    model_name: `long-context-model-${index}`,
    quota: 100,
    count: 1,
    token_used: 100,
  }))
  useAuthStore.getState().auth.setUser({
    id: 1,
    username: 'owner',
    role: ROLE.SUPER_ADMIN,
  })
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: rows },
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <FlowCharts />
    </QueryClientProvider>
  )
  const viewport = await screen.findByRole('region', { name: 'Flow' })
  expect(viewport).toHaveClass('overflow-x-auto')
  expect(viewport).toHaveAttribute('tabindex', '0')
  const plot = () => screen.getByLabelText('Sankey').parentElement
  const width = Number.parseFloat(plot()?.style.minWidth ?? '')
  expect(width).toBeGreaterThanOrEqual(800)
  expect(Number.parseFloat(plot()?.style.minHeight ?? '')).toBeGreaterThan(800)
  await user.click(screen.getByRole('button', { name: 'Node' }))
  expect(Number.parseFloat(plot()?.style.minWidth ?? '')).toBeLessThan(width)
  await user.click(screen.getByRole('tab', { name: 'Top 10' }))
  expect(Number.parseFloat(plot()?.style.minHeight ?? '0')).toBeLessThan(560)
  client.clear()
})
