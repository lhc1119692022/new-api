import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import type { UsageLog } from '../../data/schema'
import type { LogOtherData } from '../../types'
import { DetailsDialog } from '../dialogs/details-dialog'
import { StreamTpsCell } from '../timing-metrics-cell'

const queryClients: QueryClient[] = []

function makeNonStreamLog(other: LogOtherData): UsageLog {
  return {
    id: 12289,
    user_id: 6,
    created_at: 1796030212,
    type: 2,
    content: 'Size 2752x1536, Quality high, Image count 1',
    username: 'tester',
    token_name: 'image',
    model_name: 'gpt-image-2.5-sunburst',
    quota: 50000,
    prompt_tokens: 1,
    completion_tokens: 0,
    use_time: 125,
    is_stream: false,
    channel: 83,
    channel_name: 'Adobe',
    token_id: 1646,
    group: 'image-line',
    ip: '',
    other: JSON.stringify(other),
    request_id: 'req-499',
    upstream_request_id: 'up-499',
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  for (const queryClient of queryClients) {
    queryClient.clear()
  }
  queryClients.length = 0
})

describe('non-streaming client disconnect markers', () => {
  test('shows Delivery Status and client disconnect policy event in DetailsDialog', () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData(['status'], {}, { updatedAt: Date.now() + 60_000 })
    queryClients.push(queryClient)

    render(
      <QueryClientProvider client={queryClient}>
        <DetailsDialog
          log={makeNonStreamLog({
            client_disconnected: true,
            client_disconnect_error: 'context canceled',
            admin_info: {
              request_policy: [
                {
                  attempt: 1,
                  channel_id: 83,
                  group: 'image-line',
                  elapsed_ms: 16,
                  decision: {
                    action: 'attempt',
                    reason: 'channel_selected',
                    source: 'routing',
                  },
                },
                {
                  attempt: 1,
                  channel_id: 83,
                  group: 'image-line',
                  elapsed_ms: 125357,
                  decision: {
                    action: 'stop',
                    reason: 'client_disconnected',
                    source: 'client',
                  },
                },
              ],
            },
          })}
          isAdmin
          isRoot={false}
          open
          onOpenChange={() => undefined}
        />
      </QueryClientProvider>
    )

    expect(screen.getByText('Delivery Status')).toBeInTheDocument()
    expect(screen.getByText('Client disconnected')).toBeInTheDocument()
    expect(screen.getByText('context canceled')).toBeInTheDocument()
    expect(
      screen.getByText('Client disconnected before response delivery · #83')
    ).toBeInTheDocument()
    expect(screen.getByText('Source: Client')).toBeInTheDocument()
  })

  test('links a log to its image task and keeps the upstream ID to administrators', () => {
    const log = makeNonStreamLog({
      image_task_id: 'img_req-499',
      upstream_async: true,
      admin_info: { upstream_task_id: 'up-9' },
    })
    const dialog = (isAdmin: boolean) => {
      const queryClient = new QueryClient()
      queryClient.setQueryData(
        ['status'],
        {},
        { updatedAt: Date.now() + 60_000 }
      )
      queryClients.push(queryClient)
      return render(
        <QueryClientProvider client={queryClient}>
          <DetailsDialog
            log={log}
            isAdmin={isAdmin}
            isRoot={false}
            open
            onOpenChange={() => undefined}
          />
        </QueryClientProvider>
      )
    }

    const view = dialog(true)
    expect(screen.getByText('Image generation task')).toBeInTheDocument()
    expect(screen.getByText('img_req-499')).toBeInTheDocument()
    expect(screen.getByText('up-9')).toBeInTheDocument()
    view.unmount()

    dialog(false)
    expect(screen.getByText('img_req-499')).toBeInTheDocument()
    expect(screen.queryByText('up-9')).not.toBeInTheDocument()

    render(<StreamTpsCell isStream={false} isUpstreamAsync />)
    expect(screen.getByText('Upstream async')).toBeInTheDocument()
  })

  test('renders alert indicator on non-stream StreamTpsCell when client disconnected', () => {
    const { container } = render(
      <StreamTpsCell
        isStream={false}
        clientDisconnected
        clientDisconnectError='context canceled'
      />
    )

    expect(screen.getByText('Non-stream')).toBeInTheDocument()
    expect(container.querySelector('svg.text-destructive')).not.toBeNull()
  })

  test('loads and displays recovered image artifacts in DetailsDialog when recovered_task_id is present', async () => {
    const token = 'a'.repeat(43)
    const contentUrl = `https://magirouter.com/v1/tasks/img_req499/artifacts/image-1/content?access=${token}`
    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === '/api/task/img_req499/artifacts') {
        return {
          data: {
            success: true,
            data: {
              task_id: 'img_req499',
              artifacts: [
                {
                  key: 'image-1',
                  type: 'image',
                  mime_type: 'image/png',
                  content_url: contentUrl,
                },
              ],
            },
          },
        }
      }
      return { data: { success: true, data: {} } }
    })

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData(['status'], {}, { updatedAt: Date.now() + 60_000 })
    queryClients.push(queryClient)

    render(
      <QueryClientProvider client={queryClient}>
        <DetailsDialog
          log={makeNonStreamLog({
            client_disconnected: true,
            client_disconnect_error: 'context canceled',
            recovered_task_id: 'img_req499',
          })}
          isAdmin={false}
          isRoot={false}
          open
          onOpenChange={() => undefined}
        />
      </QueryClientProvider>
    )

    expect(screen.getByText('Recovered Output')).toBeInTheDocument()
    expect(screen.getByText('img_req499')).toBeInTheDocument()
    const downloadLink = await screen.findByRole('button', {
      name: /Download/i,
    })
    expect(downloadLink).toHaveAttribute('href', contentUrl)
    expect(screen.getByAltText('image-1')).toHaveAttribute('src', contentUrl)
  })
})
