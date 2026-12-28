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
let events: EventSource | undefined

function onVersion(event: MessageEvent<string>): void {
  const version = event.data.trim()
  if (!version) return
  for (const client of subscribers.keys()) {
    const previous = versions.get(client)
    versions.set(client, version)
    // 首条只记录版本。重连或页面再次挂载时仍能识别离线期间的变化。
    if (!previous || version === previous) continue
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
      else subscribers.delete(client)
      if (!subscribers.size) {
        events?.close()
        window.removeEventListener('storage', onKeyChange)
        events = undefined
      }
    }
  }, [client, enabled])
}
