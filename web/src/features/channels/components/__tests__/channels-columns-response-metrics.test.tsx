import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test } from 'vitest'

import { channelSchema, type Channel } from '../../types'
import { useChannelsColumns } from '../channels-columns'
import { ChannelsProvider } from '../channels-provider'

afterEach(() => {
  cleanup()
})

function ChannelColumnCell(props: { channel: Channel; columnId: string }) {
  const table = useReactTable({
    data: [props.channel],
    columns: useChannelsColumns({ enableSelection: false }),
    getCoreRowModel: getCoreRowModel(),
  })
  const cell = table
    .getRowModel()
    .rows[0]?.getAllCells()
    .find((item) => item.column.id === props.columnId)

  return cell ? flexRender(cell.column.columnDef.cell, cell.getContext()) : null
}

test('prefers windowed trimmed mean response metrics over stale test response_time', async () => {
  const channelItem = channelSchema.parse({
    id: 10,
    type: 1,
    key: 'sk-test',
    name: 'Trimmed-Channel',
    status: 1,
    created_time: 1,
    test_time: 1795900000,
    response_time: 14490,
    balance_updated_time: 0,
    response_metrics: {
      trimmed_mean_ms: 5340,
      p50_ms: 2990,
      p95_ms: 26760,
      sample_count: 35,
      window_hours: 6,
      last_active_at: 1795960000,
    },
    runtime_metrics: {
      channel_id: 10,
      ewma_ttft_ms: 0,
      ewma_latency_ms: 5000,
      p50_ttft_ms: 0,
      p95_ttft_ms: 0,
      in_flight: 0,
      sample_count: 35,
      error_rate: 0.4,
      soft_demoted: true,
      soft_demoted_models: ['gpt-image-2.5'],
    },
  })
  const queryClient = new QueryClient()
  const user = userEvent.setup()

  render(
    <QueryClientProvider client={queryClient}>
      <ChannelsProvider>
        <ChannelColumnCell channel={channelItem} columnId='response_time' />
      </ChannelsProvider>
    </QueryClientProvider>
  )

  const badge = screen.getByText('5.34s · Demoted')
  await user.hover(badge)

  expect(await screen.findByText(/Trimmed mean \(6h\)/)).toBeInTheDocument()
  expect(screen.getByText(/2\.99s \/ 26\.76s/)).toBeInTheDocument()
  expect(screen.getByText(/14\.49s/)).toBeInTheDocument()
  expect(screen.getByText('Affected models: gpt-image-2.5')).toBeInTheDocument()
})
