/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { isCancelledError } from '@tanstack/react-query'
import { isCancel } from 'axios'
import i18next from 'i18next'

export const safeServerErrorMessage = Symbol('safeServerErrorMessage')

const serverErrorMessageKeys = {
  TELEGRAM_OAUTH_NOT_CONFIGURED:
    'Telegram OAuth is not configured or enabled. Please contact your administrator.',
  TELEGRAM_OAUTH_CONFLICT:
    'The telegram OAuth provider name is reserved. Ask your administrator to rename the conflicting custom provider.',
  TELEGRAM_OAUTH_FAILED: 'Telegram authorization failed. Please try again.',
  TELEGRAM_ACCOUNT_NOT_BOUND:
    'This Telegram account is not linked. Sign in using another method and link it first.',
  TELEGRAM_LEGACY_AUTH_REMOVED:
    'Telegram login has changed. Reload the page and start Telegram OAuth again.',
  AUTH_INTERNAL_ERROR: 'Please try again later.',
  SECURITY_VERIFICATION_FAILED: 'Verification failed. Please try again.',
  PASSKEY_RP_ID_UNAVAILABLE:
    'This Passkey domain is not available on this website. Use its original website or another verification method.',
  PASSKEY_RP_ID_INVALID:
    'Invalid Passkey domain. Enter a domain without a scheme, port, path or wildcard.',
  SECURITY_VERIFICATION_FLOW_REQUIRED:
    'This verification method requires its dedicated verification flow.',
  SECURITY_VERIFICATION_LOCKED:
    'Two-factor authentication is temporarily locked.',
  OAUTH_ACCOUNT_MISMATCH:
    'The OAuth account does not match the account linked to your profile.',
  TWOFA_CODE_INVALID: 'The authenticator code is incorrect.',
  TWOFA_ALREADY_ENABLED: 'Two-factor authentication is already enabled.',
  TWOFA_NOT_ENABLED: 'Two-factor authentication is not enabled.',
  PASSKEY_NOT_FOUND: 'No Passkey is registered.',
  AUTH_FLOW_INVALID: 'Verification flow expired',
  SECURITY_PROOF_REQUIRED: 'Additional verification required',
  SECURITY_PROOF_EXPIRED:
    'Security verification has expired. Please verify again.',
  SECURITY_PROOF_INVALID:
    'Security verification is no longer valid. Please verify again.',
  SECURITY_PROOF_SCOPE_MISMATCH: 'Verification does not match this action.',
  SECURITY_PROOF_CONSUMED:
    'This verification has already been used. Please verify again.',
  SECURITY_PROOF_CONTEXT_MISMATCH:
    "Verification does not match this action's details. Please verify again.",
  SECURITY_CONTEXT_INVALID: 'The action details are invalid.',
  SECURITY_ACTION_FORBIDDEN:
    'You do not have permission to perform this action.',
  SECURITY_PROOF_METHOD_MISMATCH:
    'This verification method is not allowed for this action.',
  SECURITY_METHOD_UNAVAILABLE:
    'This verification method is currently unavailable.',
  TWOFA_SETUP_INVALID:
    'The two-factor setup has expired or changed. Start setup again.',

  AUTH_SESSION_LIMIT:
    'Too many active login sessions. On a device where you are already signed in, open Login sessions and use “Sign out other sessions” to revoke them. If you cannot access a signed-in device, reset your password to sign out all sessions.',
  AUTH_SESSION_ISSUANCE_LIMIT:
    'Too many login sessions were created recently. Please wait for the rolling window to pass, then try again.',
  TELEGRAM_BIND_DISABLED: 'Telegram binding is disabled.',
  TELEGRAM_BIND_INVALID_REQUEST:
    'The Telegram authorization request is invalid or expired.',
  TELEGRAM_BIND_FLOW_INVALID:
    'This Telegram binding request has expired or has already been used.',
  TELEGRAM_BIND_SESSION_INVALID:
    'The login session that started this Telegram binding is no longer valid.',
  TELEGRAM_BIND_ALREADY_BOUND: 'This Telegram account is already bound.',
  TELEGRAM_BIND_USER_DELETED: 'This user account no longer exists.',
  TELEGRAM_BIND_USER_DISABLED: 'This user account is disabled.',
  TELEGRAM_BIND_INTERNAL_ERROR: 'Telegram binding failed. Please try again.',
} as const

// BEGIN shared media HTTP policy (sync-canvas-contract.mjs). Keep browser-only dependencies out.
function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object'
}

/** Walk only error origins, never request configs or arbitrary response data. */
export function getServerErrorSources(
  value: unknown
): Record<string | symbol, unknown>[] {
  const sources: Record<string | symbol, unknown>[] = []
  const pending = [value]
  const seen = new Set<object>()
  for (let index = 0; index < pending.length; index++) {
    const source = pending[index]
    if (!isRecord(source) || seen.has(source)) continue
    seen.add(source)
    sources.push(source)
    if (isRecord(source.response)) pending.push(source.response.data)
    pending.push(source.cause, source.error)
  }
  return sources
}

export interface MediaHttpStatus {
  status?: number
  kind?: 'storage' | 'traffic' | 'rate'
  code?: string
  scope?: string
  limit?: number
  windowSeconds?: number
  retryAfterSeconds?: number
}

function responseHeader(headers: unknown, name: string) {
  if (!isRecord(headers)) return
  const value =
    typeof headers.get === 'function'
      ? headers.get(name)
      : (headers[name.toLowerCase()] ?? headers[name])
  if (typeof value === 'string' || typeof value === 'number') {
    return String(value).trim()
  }
}

function positiveSeconds(raw?: string) {
  if (!raw || !/^\d+$/.test(raw)) return
  const n = Number(raw)
  if (Number.isSafeInteger(n) && n > 0) return n
}

export function getServerErrorStatus(value: unknown): number | undefined
export function getServerErrorStatus(
  value: unknown,
  detail: 'media'
): MediaHttpStatus
export function getServerErrorStatus(
  value: unknown,
  detail?: 'media'
): number | undefined | MediaHttpStatus {
  const sources = getServerErrorSources(value)
  const info: MediaHttpStatus = {}
  for (const source of sources) {
    const response = isRecord(source.response) ? source.response : source
    const status = response.status ?? source.status
    if (typeof status !== 'number') continue
    if (!detail) return status
    info.status = status
    if (status !== 429) return info
    const scope = responseHeader(response.headers, 'X-RateLimit-Scope')
    if (scope && /^[\w:-]{1,64}$/.test(scope)) info.scope = scope
    info.limit = positiveSeconds(
      responseHeader(response.headers, 'X-RateLimit-Limit')
    )
    info.windowSeconds = positiveSeconds(
      responseHeader(response.headers, 'X-RateLimit-Window')
    )
    info.kind = 'rate'
    break
  }
  if (!detail) return
  if (info.status !== 429) return info
  for (const source of sources) {
    for (const raw of [source.code, source.type]) {
      if (typeof raw !== 'string') continue
      const code = raw.toUpperCase()
      if (
        code === 'MEDIA_STORAGE_EXCEEDED' ||
        code === 'ASSET_STORAGE_EXCEEDED'
      ) {
        return { ...info, code: raw, kind: 'storage' }
      }
      if (
        code === 'MEDIA_DAILY_DOWNLOAD_EXCEEDED' ||
        code === 'MEDIA_DAILY_TRAFFIC_EXCEEDED'
      ) {
        return { ...info, code: raw, kind: 'traffic' }
      }
    }
  }
  info.retryAfterSeconds = getRetryAfterSeconds(value)
  return info
}

/** With an attempt index, return a bounded confirmation delay or stop. Never shorten Retry-After. */
export function getRetryAfterSeconds(
  value: unknown,
  attempt?: number
): number | undefined {
  if (attempt !== undefined) {
    if (!Number.isInteger(attempt) || attempt < 0 || attempt >= 2) return
    const detail = getServerErrorStatus(value, 'media')
    if (detail.kind !== 'rate' || (detail.retryAfterSeconds ?? 0) > 60) return
    return Math.max(2 ** attempt, detail.retryAfterSeconds ?? 0)
  }
  for (const source of getServerErrorSources(value)) {
    const response = isRecord(source.response) ? source.response : source
    if (response.status !== 429) continue
    const raw = responseHeader(response.headers, 'Retry-After')
    if (!raw) continue
    const seconds = /^\d+$/.test(raw)
      ? positiveSeconds(raw)
      : Math.ceil((Date.parse(raw) - Date.now()) / 1000)
    if (seconds && Number.isSafeInteger(seconds) && seconds > 0) return seconds
  }
  return undefined
}

export function sleepAbortable(
  ms: number,
  signal?: AbortSignal
): Promise<void> {
  if (signal?.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** Inspect a copy so the caller can still handle a terminal quota response. */
export async function mediaRetryDelay(response: Response, attempt: number) {
  const data: unknown = await response
    .clone()
    .json()
    .catch(() => undefined)
  return getRetryAfterSeconds(
    { response: { status: response.status, headers: response.headers, data } },
    attempt
  )
}

/** Only the idempotent confirmation of an already uploaded object belongs here. */
export async function confirmMediaUpload<T>(
  confirm: () => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted()
    let delay: number | undefined
    try {
      const result = await confirm()
      if (!(result instanceof Response) || result.status !== 429) return result
      delay = await mediaRetryDelay(result, attempt)
      if (delay === undefined) return result
      await result.body?.cancel()
    } catch (error) {
      delay = getRetryAfterSeconds(error, attempt)
      if (delay === undefined) throw error
    }
    await sleepAbortable(delay * 1000, signal)
  }
}
// END shared media HTTP policy

export function getServerErrorMessageKey(value: unknown): string | null {
  for (const source of getServerErrorSources(value)) {
    if (typeof source.code === 'string') {
      const key =
        serverErrorMessageKeys[
          source.code as keyof typeof serverErrorMessageKeys
        ]
      if (key) return key
    }
    if (source[safeServerErrorMessage]) break
  }
  return null
}

export function isServerErrorCancelled(value: unknown): boolean {
  return getServerErrorSources(value).some(
    (source) =>
      isCancel(source) ||
      isCancelledError(source) ||
      source.name === 'AbortError'
  )
}

function messageText(value: unknown): string | undefined {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.trim() === 'success'
  ) {
    return undefined
  }
  // A proxy's HTML error document is not an actionable API error message.
  if (/^\s*(?:<!doctype|<html[\s>])/i.test(value)) return undefined
  return value
}

/**
 * The backend sends web console messages as English source text in
 * `message_key` (a key of the locale files) plus `message_params`, and keeps
 * the rendered English text in `message` for other API callers.
 */
export function getServerMessage(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined
  if (typeof value.message_key === 'string' && value.message_key) {
    return i18next.t(
      value.message_key,
      isRecord(value.message_params) ? value.message_params : undefined
    )
  }
  return messageText(value.message)
}

/**
 * Translate text the backend stores or sends as an English source key without
 * params (task fail reasons, built-in group descriptions). The same fields also
 * carry upstream errors and administrator text; those have no locale entry and
 * are shown exactly as written, so interpolation and nesting stay off.
 */
export function translateServerText(
  t: (key: string, options?: Record<string, unknown>) => string,
  text: string
): string {
  return t(text, { skipInterpolation: true })
}

export function getServerErrorMessage(
  value: unknown,
  fallback?: string
): string {
  const sources = getServerErrorSources(value)
  // AuthOperationError deliberately hides internal server details. Never unwrap
  // its cause for presentation, even when a caller wraps it in another Error.
  const safe = sources.find((source) => source[safeServerErrorMessage])
  if (safe) {
    return i18next.t(
      getServerErrorMessageKey(safe) ||
        messageText(safe.message) ||
        fallback ||
        'Something went wrong!'
    )
  }
  const key = getServerErrorMessageKey(value)
  if (key) return i18next.t(key)
  for (const source of sources) {
    if (
      source instanceof Error ||
      source.isAxiosError ||
      isRecord(source.response)
    ) {
      continue
    }
    const detail = isRecord(source.error)
      ? messageText(source.error.message)
      : messageText(source.error)
    const message =
      getServerMessage(source) || detail || messageText(source.title)
    if (message) return message
  }
  const status = getServerErrorStatus(value)
  if (status === 429) {
    return i18next.t('Too many attempts. Please wait a moment and try again.')
  }
  if (status === 304) return i18next.t('Content not modified!')
  if (status === 204) return i18next.t('Content not found.')
  for (const source of sources) {
    const message = messageText(source.message)
    if (message) return message
  }
  return messageText(value) || (fallback ?? i18next.t('Something went wrong!'))
}

/** Preserve the payload/cause so every layer can recognize the same failure. */
export function createServerError(value: unknown, fallback?: string): Error {
  return new Error(getServerErrorMessage(value, fallback ?? ''), {
    cause: value,
  })
}

/** Queries reject failed business responses without changing the raw API contract. */
export function requireServerSuccess<T>(response: T): T {
  if (isRecord(response) && response.success === false) {
    throw createServerError(response)
  }
  return response
}
