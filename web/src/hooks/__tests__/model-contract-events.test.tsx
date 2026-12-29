import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query'
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { useModelContractEvents } from '../use-model-contract-events'

class TestStream extends EventTarget {
  static opened: TestStream[] = []
  close = vi.fn()
  constructor(public url: string) {
    super()
    TestStream.opened.push(this)
  }
  publish(version: string) {
    this.dispatchEvent(new MessageEvent('message', { data: version }))
  }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  TestStream.opened = []
})

it('revalidates an older response even when the first event or a replay has the same target', async () => {
  vi.stubGlobal('EventSource', TestStream)
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
  const read = vi.fn(async () => ({ catalog_version: 'B' }))
    .mockResolvedValueOnce({ catalog_version: 'A' })
    .mockResolvedValueOnce({ catalog_version: 'A' })
  function Directory() {
    useModelContractEvents()
    const { data } = useQuery({ queryKey: ['pricing'], queryFn: read })
    return <span>{data?.catalog_version}</span>
  }
  const view = render(<QueryClientProvider client={client}><Directory /></QueryClientProvider>)
  await view.findByText('A')
  const stream = TestStream.opened[0]
  stream.publish('B')
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2))
  await waitFor(() => expect(client.isFetching()).toBe(0))
  stream.publish('B')
  await view.findByText('B')
  stream.publish('B')
  expect(read).toHaveBeenCalledTimes(3)
  view.unmount()
  client.clear()
})

it('checks the actual version when the first event arrives before the first scoped response', async () => {
  vi.stubGlobal('EventSource', TestStream)
  const client = new QueryClient()
  let done!: () => void
  const delayed = new Promise<void>((resolve) => { done = resolve })
  const read = vi.fn(async () => ({ catalog_version: 'B' }))
    .mockImplementationOnce(async () => { await delayed; return { catalog_version: 'A' } })
  function Directory() {
    useModelContractEvents()
    const { data } = useQuery({ queryKey: ['playground-key-models', 1], queryFn: read })
    return <span>{data?.catalog_version}</span>
  }
  const view = render(<QueryClientProvider client={client}><Directory /></QueryClientProvider>)
  TestStream.opened[0].publish('B')
  done()
  await view.findByText('B')
  expect(read).toHaveBeenCalledTimes(2)
  view.unmount()
  client.clear()
})

it('refreshes the latest key once when its event arrives while the old key is fetching', async () => {
  vi.stubGlobal('EventSource', TestStream)
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity } },
  })
  let finishOld!: () => void
  const old = vi.fn(() =>
    new Promise<void>((resolve) => {
      finishOld = resolve
    }).then(() => ['old'])
  )
  let finishNew!: () => void
  const next = vi
    .fn(async () => ['updated'])
    .mockImplementationOnce(() =>
      new Promise<void>((resolve) => {
        finishNew = resolve
      }).then(() => ['stale'])
    )
  function Workspace({ id }: { id: number }) {
    useModelContractEvents()
    const result = useQuery({
      queryKey: ['playground-key-models', 1, id],
      queryFn: id === 1 ? old : next,
    })
    return <span>{result.data?.[0]}</span>
  }
  const tree = (id: number) => (
    <QueryClientProvider client={client}>
      <Workspace id={id} />
    </QueryClientProvider>
  )
  const view = render(tree(1))
  const stream = TestStream.opened[0]
  stream.publish('v1')
  stream.publish('v2')
  view.rerender(tree(2))
  stream.publish('v3')
  window.dispatchEvent(
    new StorageEvent('storage', {
      key: 'magirouter:key-scope:v1',
      newValue: 'new-key',
    })
  )
  finishOld()
  await waitFor(() => expect(client.isFetching()).toBe(1))
  expect(next).toHaveBeenCalledTimes(1)
  finishNew()
  await view.findByText('updated')
  expect(next).toHaveBeenCalledTimes(2)
  expect(old).toHaveBeenCalledTimes(1)
  view.unmount()
  client.clear()
})

it('shares a connection, refreshes active scopes only on version changes and closes after the last observer', async () => {
  vi.stubGlobal('EventSource', TestStream)
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity } },
  })
  const pricing = vi.fn(async () => ['shared'])
  const docs = vi.fn(async () => ({}))
  const selected = vi.fn(async () => ['current'])
  client.setQueryData(['playground-key-models', 1, 2], ['inactive'])
  client.setQueryData(['unrelated'], 'unrelated')
  function Directory() {
    useModelContractEvents()
    useQuery({ queryKey: ['pricing'], queryFn: pricing })
    return null
  }
  function Workspace() {
    useModelContractEvents()
    useQuery({ queryKey: ['docs-config'], queryFn: docs })
    useQuery({ queryKey: ['playground-key-models', 1, 3], queryFn: selected })
    return null
  }
  const tree = (open: boolean) => (
    <QueryClientProvider client={client}>
      <Directory />
      {open && <Workspace />}
    </QueryClientProvider>
  )
  const view = render(tree(true))
  await waitFor(() => expect(client.isFetching()).toBe(0))
  expect(TestStream.opened).toHaveLength(1)
  const stream = TestStream.opened[0]
  expect(stream.url).toBe('/api/model-contract/events')
  stream.publish('v1')
  stream.publish('v1')
  expect(pricing).toHaveBeenCalledTimes(1)
  stream.publish('v2')
  stream.publish('v2')
  await waitFor(() => expect(client.isFetching()).toBe(0))
  for (const fetch of [pricing, docs, selected]) {
    expect(fetch).toHaveBeenCalledTimes(2)
  }
  expect(client.getQueryState(['unrelated'])?.isInvalidated).toBe(false)
  expect(
    client.getQueryState(['playground-key-models', 1, 2])?.isInvalidated
  ).toBe(true)
  let finish: () => void = () => undefined
  const inFlight = new Promise<void>((resolve) => {
    finish = resolve
  })
  pricing.mockImplementationOnce(async () => {
    await inFlight
    return ['older']
  })
  const refresh = client.refetchQueries({ queryKey: ['pricing'] })
  stream.publish('v3')
  stream.publish('v4')
  expect(pricing).toHaveBeenCalledTimes(3)
  finish()
  await refresh
  await waitFor(() => expect(pricing).toHaveBeenCalledTimes(4))
  expect(docs).toHaveBeenCalledTimes(3)
  expect(selected).toHaveBeenCalledTimes(3)
  window.dispatchEvent(
    new StorageEvent('storage', {
      key: 'magirouter:key-scope:v1',
      newValue: 'changed',
    })
  )
  await waitFor(() => expect(selected).toHaveBeenCalledTimes(4))
  view.rerender(tree(false))
  expect(stream.close).not.toHaveBeenCalled()
  view.unmount()
  expect(stream.close).toHaveBeenCalledTimes(1)
  client.clear()
})
