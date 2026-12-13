import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { SetupWizard } from '../setup-wizard'

test('the initial setup step has no floating language switcher', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { status: false, database_type: 'sqlite' } },
  })
  const router = createRouter({
    routeTree: createRootRoute({ component: SetupWizard }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  const client = new QueryClient()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await screen.findByText('Persist your data file')
  expect(screen.queryByRole('button', { name: /Change language/ })).toBeNull()
})
