// Shared by the dashboard, Studio and Canvas via sync-canvas-contract.mjs.
// A receipt is not a credential. Never persist the prompt, headers or a URL.
import { mediaBillingReceipt, type MediaBilling } from './media-receipt'
import { mediaRetryDelay } from './server-error-message'

const speechPath = '/v1/audio/speech'
const speechHeader = 'X-MagiRouter-Speech-Id'
const validId = /^tts_[0-9a-f]{32}$/
const digestPattern = /^[0-9a-f]{64}$/
const memory = new Map<string, string>()

export interface SpeechReceipt {
  taskId: string
  issuedAt: number
  request: string
  binding: string
  voice: string
  format: string
  speed: number
  delivered?: boolean
}

// The workspace sends only these two values to its connected Canvas. The
// receiving end independently binds them to the selected channel and key.
export interface SpeechOrder {
  taskId: string
  queryOnly: boolean
}

interface SpeechRequest {
  endpoint: string
  headers: Record<string, string>
  model: string
  scope: string
  mainSite: boolean
  signal?: AbortSignal
  bridgeOrder?: unknown
  channelId?: string
  current: () => boolean
  wait: (ms: number, signal?: AbortSignal) => Promise<void>
  onSubmitting?: () => void
  onReceipt?: (id: string) => void
  onRecover?: (id: string) => void
}

export class SpeechRecoveryError extends Error {
  readonly reason: 'pending' | 'failed' | 'expired' | 'invalid'
  readonly taskId?: string
  readonly status?: number

  constructor(
    reason: SpeechRecoveryError['reason'],
    taskId?: string,
    status?: number
  ) {
    super(reason)
    this.name = 'SpeechRecoveryError'
    this.reason = reason
    this.taskId = taskId
    this.status = status
  }
}

export function speechScope(
  surface: 'playground' | 'studio' | 'canvas',
  owner: number | undefined,
  channel: string | number,
  model: string
): string {
  return `magi.speech.v1:${JSON.stringify([surface, owner ?? null, channel, model])}:`
}

function storage(): Storage | undefined {
  try {
    return globalThis.sessionStorage
  } catch {
    return undefined
  }
}

function read(key: string): string | null {
  try {
    return memory.get(key) ?? storage()?.getItem(key) ?? null
  } catch {
    return memory.get(key) ?? null
  }
}

function load(key: string): SpeechReceipt | undefined {
  const raw = read(key)
  if (!raw) return
  try {
    const item = JSON.parse(raw) as SpeechReceipt
    if (
      typeof item.taskId !== 'string' ||
      !validId.test(item.taskId) ||
      typeof item.request !== 'string' ||
      !digestPattern.test(item.request) ||
      !key.endsWith(`:${item.request}`) ||
      typeof item.binding !== 'string' ||
      !digestPattern.test(item.binding) ||
      !Number.isSafeInteger(item.issuedAt) ||
      item.issuedAt > Date.now() ||
      typeof item.format !== 'string' ||
      !/^[a-z0-9]{1,12}$/i.test(item.format) ||
      typeof item.voice !== 'string' ||
      !Number.isFinite(item.speed) ||
      (item.delivered !== undefined && item.delivered !== true)
    ) {
      return
    }
    return item
  } catch {
    return undefined
  }
}

function save(key: string, receipt: SpeechReceipt): void {
  const raw = JSON.stringify(receipt)
  try {
    const session = storage()
    if (session) {
      session.setItem(key, raw)
      memory.delete(key)
      return
    }
  } catch {
    // Private browsing may disable storage. Keep the handle in this runtime.
  }
  memory.set(key, raw)
}

export function pendingSpeech(scope: string): SpeechReceipt[] {
  const keys = new Set(memory.keys())
  try {
    const session = storage()
    for (let i = 0; session && i < session.length; i++) {
      const key = session.key(i)
      if (key?.startsWith(scope)) keys.add(key)
    }
  } catch {
    // The in-memory fallback is still usable.
  }
  const items: SpeechReceipt[] = []
  for (const key of keys) {
    if (!key.startsWith(scope)) continue
    const item = load(key)
    if (item && key === scope + item.request) items.push(item)
  }
  return items.sort((a, b) => b.issuedAt - a.issuedAt)
}

// A stale response must not erase a newer order for the same input.
export function clearSpeechReceipt(scope: string, item: SpeechReceipt): void {
  const key = scope + item.request
  if (load(key)?.taskId !== item.taskId) return
  memory.delete(key)
  try {
    storage()?.removeItem(key)
  } catch {
    // An unreadable/stale receipt can only lead to a GET, not a resubmission.
  }
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('')
}

async function digest(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value)
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
}

// Only the application-selected gateway may be used. Do not resolve a URL,
// origin, authorization value or redirect supplied in a receipt/response.
function canRecover(options: SpeechIdentity): boolean {
  if (!options.mainSite) return false
  const endpoint = options.endpoint
  return (
    endpoint === speechPath ||
    endpoint === `/magirouter-api${speechPath}` ||
    endpoint === `/snapshot-api${speechPath}` ||
    endpoint === `https://magirouter.com${speechPath}` ||
    endpoint === `https://api.magirouter.com${speechPath}` ||
    endpoint === `https://hk.magirouter.com${speechPath}` ||
    endpoint === `https://us.magirouter.com${speechPath}`
  )
}

function ensureActive(options: SpeechIdentity, id?: string): void {
  options.signal?.throwIfAborted()
  if (!options.current()) throw new SpeechRecoveryError('pending', id)
}

// Bound the complete body read, not only the wait for HTTP headers. Cancelling
// the view stops local waiting without invalidating the saved order.
async function timed<T>(
  signal: AbortSignal | undefined,
  timeout: number,
  run: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  signal?.throwIfAborted()
  const controller = new AbortController()
  const stop = () => controller.abort()
  signal?.addEventListener('abort', stop, { once: true })
  const timer = setTimeout(stop, timeout)
  try {
    const stopped = new Promise<never>((_, reject) => {
      controller.signal.addEventListener(
        'abort',
        () => reject(controller.signal.reason),
        { once: true }
      )
    })
    return await Promise.race([run(controller.signal), stopped])
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
  }
}

async function audio(response: Response, expected?: number): Promise<Blob> {
  const type = response.headers
    .get('Content-Type')
    ?.split(';')[0]
    .trim()
    .toLowerCase()
  if (
    response.status !== 200 ||
    response.redirected ||
    (!type?.startsWith('audio/') && type !== 'application/octet-stream')
  ) {
    throw new SpeechRecoveryError('invalid')
  }
  const blob = await response.blob()
  if (!blob.size || (expected !== undefined && blob.size !== expected)) {
    throw new SpeechRecoveryError('invalid')
  }
  return blob
}

interface SpeechDelivery {
  blob: Blob
  receipt?: SpeechReceipt
  billing?: MediaBilling
}

async function retrieve(
  options: SpeechRequest,
  item: SpeechReceipt
): Promise<SpeechDelivery> {
  const id = item.taskId
  const path = `${options.endpoint}/tasks/${id}`
  const readOptions = {
    method: 'GET',
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
    headers: { Authorization: options.headers.Authorization },
  } as const
  options.onRecover?.(id)
  const deadline = Date.now() + 20 * 60 * 1000
  // Only retry reads on the pinned task. A quota denial, long backoff or
  // changed account leaves the saved receipt intact for a later query.
  async function readTask<T>(
    url: string,
    timeout: number,
    consume: (response: Response) => Promise<T>
  ): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      ensureActive(options, id)
      if (Date.now() >= deadline) throw new SpeechRecoveryError('pending', id)
      const result = await timed(options.signal, timeout, async (signal) => {
        const response = await fetch(url, { ...readOptions, signal })
        if (response.status === 410) {
          throw new SpeechRecoveryError('expired', id, 410)
        }
        if (response.status === 200 && !response.redirected) {
          return { value: await consume(response) } as const
        }
        if (response.status === 429 && !response.redirected) {
          const delay = await mediaRetryDelay(response, attempt)
          if (delay !== undefined && Date.now() + delay * 1000 < deadline) {
            await response.body?.cancel()
            return { delay } as const
          }
        }
        throw new SpeechRecoveryError('pending', id, response.status)
      })
      if (result.delay === undefined) return result.value
      await options.wait(result.delay * 1000, options.signal)
    }
  }
  try {
    while (Date.now() < deadline) {
      ensureActive(options, id)
      const { status, headers } = await readTask(
        path,
        30_000,
        async (response) => ({
          status: (await response.json()) as Record<string, unknown>,
          headers: response.headers,
        })
      )
      ensureActive(options, id)
      if (
        (status.task_id ?? status.id) !== id ||
        (status.id !== undefined && status.id !== id) ||
        status.model !== options.model
      ) {
        break
      }
      if (status.status === 'failed') {
        if (
          !['not_sent', 'failed', 'completed'].includes(
            String(status.upstream_status)
          )
        ) {
          break
        }
        clearSpeechReceipt(options.scope, item)
        throw new SpeechRecoveryError('failed', id)
      }
      if (status.status === 'completed' && status.recoverable === true) {
        const size = status.bytes
        if (
          typeof size !== 'number' ||
          !Number.isSafeInteger(size) ||
          size <= 0 ||
          size > 32 * 1024 * 1024
        ) {
          break
        }
        const delivery = await readTask(
          `${path}/content`,
          60_000,
          async (response) => {
            // Settlement can finish between the status GET and the content GET.
            const billing =
              mediaBillingReceipt(
                response.headers,
                'Speech',
                id,
                options.model
              ) ?? mediaBillingReceipt(headers, 'Speech', id, options.model)
            return { blob: await audio(response, size), receipt: item, billing }
          }
        )
        ensureActive(options, id)
        return delivery
      }
      if (status.status !== 'queued' && status.status !== 'in_progress') break
      const interval =
        typeof status.poll_interval_ms === 'number'
          ? status.poll_interval_ms
          : 2000
      await options.wait(
        Math.min(10_000, Math.max(2000, interval)),
        options.signal
      )
    }
  } catch (error) {
    ensureActive(options, id)
    if (error instanceof SpeechRecoveryError && error.taskId) {
      if (error.reason === 'expired') clearSpeechReceipt(options.scope, item)
      throw error
    }
  }
  throw new SpeechRecoveryError('pending', id)
}

type SpeechIdentity = Pick<
  SpeechRequest,
  | 'scope'
  | 'endpoint'
  | 'mainSite'
  | 'headers'
  | 'current'
  | 'signal'
  | 'bridgeOrder'
  | 'channelId'
>

// The port can close after Canvas accepts a result but before Studio receives
// the Blob. Keep a second, credential-free receipt on the requesting side.
export async function prepareSpeechOrder(
  options: SpeechIdentity,
  body: Record<string, unknown>
): Promise<{ receipt: SpeechReceipt; order: SpeechOrder } | undefined> {
  const incoming = options.bridgeOrder as SpeechOrder | undefined
  if (
    incoming !== undefined &&
    (!incoming ||
      typeof incoming.taskId !== 'string' ||
      !validId.test(incoming.taskId) ||
      typeof incoming.queryOnly !== 'boolean')
  ) {
    throw new SpeechRecoveryError('invalid')
  }
  if (
    ('store' in body && body.store !== true) ||
    body.stream === true ||
    body.stream_format === 'sse'
  ) {
    if (incoming) throw new SpeechRecoveryError('pending', incoming.taskId)
    return
  }
  const recover = canRecover(options)
  if (!recover && !incoming && !pendingSpeech(options.scope).length) return
  const ordered = Object.keys(body)
    .sort()
    .map((key) => [key, body[key]])
  const [binding, request] = await Promise.all([
    digest(
      JSON.stringify([
        options.scope,
        options.endpoint,
        options.headers.Authorization,
        options.channelId,
      ])
    ),
    digest(JSON.stringify([options.scope, ordered])),
  ])
  ensureActive(options, incoming?.taskId)
  const key = options.scope + request
  const existing = load(key)
  if (!recover) {
    if (incoming || existing) {
      throw new SpeechRecoveryError(
        'pending',
        existing?.taskId ?? incoming?.taskId
      )
    }
    return
  }
  if (
    existing &&
    !(
      existing.delivered &&
      incoming &&
      !incoming.queryOnly &&
      incoming.taskId !== existing.taskId
    )
  ) {
    if (
      existing.binding !== binding ||
      (incoming && incoming.taskId !== existing.taskId)
    ) {
      throw new SpeechRecoveryError('pending', existing.taskId)
    }
    return {
      receipt: existing,
      order: { taskId: existing.taskId, queryOnly: true },
    }
  }
  if (incoming?.queryOnly || (!existing && read(key) !== null)) {
    throw new SpeechRecoveryError('pending', incoming?.taskId)
  }
  const taskId =
    incoming?.taskId ?? `tts_${hex(crypto.getRandomValues(new Uint8Array(16)))}`
  const receipt: SpeechReceipt = {
    taskId,
    request,
    binding,
    issuedAt: Date.now(),
    voice: String(body.voice),
    format: String(body.response_format),
    speed: Number(body.speed),
  }
  save(key, receipt)
  return { receipt, order: { taskId, queryOnly: false } }
}

export function finishSpeechBridge(
  scope: string,
  receipt: SpeechReceipt
): void {
  const key = scope + receipt.request
  if (load(key)?.taskId === receipt.taskId) {
    save(key, { ...receipt, delivered: true })
  }
}

// Bind unresolved orders to the original key, site, owner, channel and exact
// request. The version can change while polling; GETs need only the same key.
export async function requestSpeech(
  options: SpeechRequest,
  input: { body: Record<string, unknown> } | { resume: SpeechReceipt }
): Promise<SpeechDelivery> {
  ensureActive(options)
  if ('resume' in input) {
    if (!canRecover(options)) throw new SpeechRecoveryError('invalid')
    const binding = await digest(
      JSON.stringify([
        options.scope,
        options.endpoint,
        options.headers.Authorization,
        options.channelId,
      ])
    )
    const item = load(options.scope + input.resume.request)
    if (
      !item ||
      item.taskId !== input.resume.taskId ||
      item.binding !== binding
    ) {
      throw new SpeechRecoveryError('pending')
    }
    return retrieve(options, item)
  }
  const serialized = JSON.stringify(input.body)
  const prepared = await prepareSpeechOrder(options, input.body)
  const item = prepared?.receipt
  ensureActive(options, item?.taskId)
  if (prepared?.order.queryOnly && item) {
    return retrieve(options, item)
  }
  if (item) options.onReceipt?.(item.taskId)
  options.onSubmitting?.()
  const headers = { ...options.headers }
  if (item) headers[speechHeader] = item.taskId
  try {
    const submit = async (signal?: AbortSignal) => {
      const response = await fetch(options.endpoint, {
        method: 'POST',
        credentials: 'omit',
        redirect: 'error',
        signal,
        headers,
        body: serialized,
      })
      signal?.throwIfAborted()
      ensureActive(options, item?.taskId)
      if (
        response.status >= 400 &&
        response.status < 500 &&
        ![408, 409, 499].includes(response.status)
      ) {
        if (item) clearSpeechReceipt(options.scope, item)
        throw new SpeechRecoveryError('failed', item?.taskId, response.status)
      }
      if (response.ok && response.status !== 206) return audio(response)
      throw new SpeechRecoveryError('pending', item?.taskId, response.status)
    }
    const blob = item
      ? await timed(options.signal, 120_000, submit)
      : await submit(options.signal)
    ensureActive(options, item?.taskId)
    return { blob, receipt: item }
  } catch (error) {
    ensureActive(options, item?.taskId)
    if (
      !item ||
      (error instanceof SpeechRecoveryError && error.reason === 'failed')
    ) {
      throw error
    }
    if (error instanceof SpeechRecoveryError && error.reason === 'invalid') {
      // A malformed synchronous JSON reply is not a trusted task reference.
      throw new SpeechRecoveryError('pending', item.taskId)
    }
    return retrieve(options, item)
  }
}
