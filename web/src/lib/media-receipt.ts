// Shared via sync-canvas-contract.mjs. Never infer charges from provider JSON,
// current prices or a user-management group.
export interface MediaBillingReceipt {
  id: string
  model: string
  quota: number
}

export interface MediaBilling {
  group?: string
  receipt?: MediaBillingReceipt
}

export function imageResultGroup(headers: Headers): string | undefined {
  const encoded = headers.get('X-MagiRouter-Group')
  if (!encoded) return
  try {
    const group = decodeURIComponent(encoded).trim()
    if (
      group &&
      group !== 'auto' &&
      group.length <= 100 &&
      !/[\r\n]/.test(group)
    ) {
      return group
    }
  } catch {
    return undefined
  }
}

/** A charge is valid only for the original task returned by the gateway. */
export function mediaBillingReceipt(
  headers: Headers,
  kind: 'Image' | 'Speech',
  id: string,
  expectedModel?: string,
  originalGroup?: string
): MediaBilling | undefined {
  if (headers.get(`X-MagiRouter-${kind}-Id`) !== id) return
  const group = headers.has('X-MagiRouter-Group')
    ? imageResultGroup(headers)
    : originalGroup
  const raw = headers.get('X-MagiRouter-Quota')
  if (
    !group ||
    !raw ||
    !/^\d+$/.test(raw) ||
    !Number.isSafeInteger(Number(raw))
  ) {
    return
  }
  try {
    const model = decodeURIComponent(headers.get('X-MagiRouter-Model') || '')
    if (
      !model.trim() ||
      model.length > 255 ||
      /[\r\n]/.test(model) ||
      (expectedModel !== undefined && model !== expectedModel)
    ) {
      return
    }
    return { group, receipt: { id, model, quota: Number(raw) } }
  } catch {
    return undefined
  }
}

/** A keepalive can commit the ID before settlement. Read metadata only, never
 * a provider URL, and never fail an already delivered image on a missing HEAD. */
export async function imageBillingReceipt(
  origin: string,
  response: Response,
  authorization?: string,
  signal?: AbortSignal,
  expectedId?: string
): Promise<MediaBilling> {
  if (response.redirected || !response.ok) return {}
  const id = response.headers.get('X-MagiRouter-Image-Id')
  if (expectedId && id && id !== expectedId) return {}
  const initial = { group: imageResultGroup(response.headers) }
  if (!id || !/^(?:img_[a-zA-Z0-9_-]{1,96}|task_[a-zA-Z0-9]{32})$/.test(id)) {
    return initial
  }
  if (response.headers.has('X-MagiRouter-Quota')) {
    return mediaBillingReceipt(response.headers, 'Image', id) ?? initial
  }
  if (
    !authorization ||
    (origin !== '' &&
      !/^https:\/\/(?:magirouter\.com|(?:api|hk|us)\.magirouter\.com)$/.test(
        origin
      ))
  ) {
    return initial
  }
  try {
    const deadline = AbortSignal.timeout(3500)
    const options = {
      method: 'HEAD',
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      headers: { Authorization: authorization },
    } as const
    // One optional read per submitted task. A 202 or 429 is not a polling loop.
    const res = await fetch(`${origin}/v1/images/tasks/${id}`, options)
    if (res.status !== 200 || res.redirected) return initial
    return (
      mediaBillingReceipt(res.headers, 'Image', id, undefined, initial.group) ??
      initial
    )
  } catch {
    return initial
  }
}
