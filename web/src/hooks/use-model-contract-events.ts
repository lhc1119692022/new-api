import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'

const contractQueries = new Set([
  'pricing',
  'docs-config',
  'playground-key-models',
  'playground-billing-keys',
  'playground-authoring-models',
  'playground-models',
  'playground-groups',
  'creation-user-models',
  'creation-preset-editor-models',
])

const subscribers = new Map<QueryClient, number>()
const versions = new WeakMap<QueryClient, string>()
const pending = new WeakMap<QueryClient, { again: boolean }>()
const retries = new WeakMap<QueryClient, ReturnType<typeof setTimeout>>()
let events: EventSource | undefined

function behind(client: QueryClient, target: string): boolean {
  return client.getQueryCache().findAll({ type: 'active' }).some((query) => {
    if (!contractQueries.has(String(query.queryKey[0]))) return false
    const data = query.state.data as { catalog_version?: string } | undefined
    return !!data?.catalog_version && data.catalog_version !== target
  })
}

// 通知是刷新目标，不是读回的版本。跨节点同步慢时只保留一次延迟重验。
function recheck(client: QueryClient): void {
  clearTimeout(retries.get(client))
  retries.delete(client)
  const target = versions.get(client)
  if (!target || !subscribers.has(client) || !behind(client, target)) return
  retries.set(client, setTimeout(() => {
    if (subscribers.has(client) && behind(client, target)) void refreshContracts(client)
  }, 60_000))
}

function onVersion(event: MessageEvent<string>): void {
  const version = event.data.trim()
  if (!version) return
  for (const client of subscribers.keys()) {
    const previous = versions.get(client)
    versions.set(client, version)
    if (!previous || version === previous) {
      if (pending.has(client)) continue
      if (!behind(client, version)) {
        // 首次响应可能在首次事件之后才到达。无版本旧接口无需额外请求。
        const reads = client.getQueryCache().findAll({
          fetchStatus: 'fetching',
          predicate: (query) => contractQueries.has(String(query.queryKey[0])),
        })
        if (reads.length) {
          void Promise.allSettled(reads.map((query) => query.promise)).then(() => {
            if (subscribers.has(client) && versions.get(client) === version &&
              !pending.has(client) && behind(client, version)) void refreshContracts(client)
          })
        }
        continue
      }
    }
    void refreshContracts(client)
  }
}

function onKeyChange(event: StorageEvent) {
  if (event.key !== 'magirouter:key-scope:v1' || !event.newValue) return
  for (const client of subscribers.keys()) {
    void refreshContracts(client)
  }
}

// 在途请求可能属于旧版本。合并其间的事件，等旧请求结束后再刷新当前观察中的权限。
async function refreshContracts(client: QueryClient): Promise<void> {
  const running = pending.get(client)
  if (running) {
    running.again = true
    return
  }
  const state = { again: false }
  pending.set(client, state)
  clearTimeout(retries.get(client))
  try {
    do {
      state.again = false
      const fetching = client.getQueryCache().findAll({
        fetchStatus: 'fetching',
        predicate: (query) => contractQueries.has(String(query.queryKey[0])),
      })
      if (fetching.length) {
        await Promise.allSettled(fetching.map((query) => query.promise))
        // 等待期间密钥可能已切换，重新获取快照再刷新，避免与新密钥的首查合并。
        state.again = true
        continue
      }
      await client.invalidateQueries(
        {
          predicate: (query) => contractQueries.has(String(query.queryKey[0])),
        },
        { cancelRefetch: false }
      )
    } while (state.again)
  } finally {
    pending.delete(client)
    recheck(client)
  }
}

/** 同一页的目录、文档和创作面板共享连接与刷新，原生 EventSource 负责重连。 */
export function useModelContractEvents(enabled = true): void {
  const client = useQueryClient()
  useEffect(() => {
    if (!enabled || typeof EventSource === 'undefined') return
    if (!events) {
      events = new EventSource('/api/model-contract/events')
      events.addEventListener('message', onVersion)
      window.addEventListener('storage', onKeyChange)
    }
    subscribers.set(client, (subscribers.get(client) ?? 0) + 1)
    return () => {
      const remaining = (subscribers.get(client) ?? 1) - 1
      if (remaining) subscribers.set(client, remaining)
      else {
        subscribers.delete(client)
        clearTimeout(retries.get(client))
        retries.delete(client)
      }
      if (!subscribers.size) {
        events?.close()
        window.removeEventListener('storage', onKeyChange)
        events = undefined
      }
    }
  }, [client, enabled])
}
