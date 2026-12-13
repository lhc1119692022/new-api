import type { RefreshOutcome } from '@/lib/auth-session'
import {
  getRetryAfterSeconds,
  getServerErrorStatus,
} from '@/lib/server-error-message'

// Route context carries only presentation state, never an authentication
// bundle, raw HTTP error or its request configuration.
export class SessionCheckError extends Error {
  readonly rateLimited: boolean
  readonly retryAt: number

  constructor(error: unknown) {
    super('Session check temporarily unavailable')
    this.name = 'SessionCheckError'
    this.rateLimited = getServerErrorStatus(error) === 429
    this.retryAt = Date.now() + (getRetryAfterSeconds(error) ?? 0) * 1000
  }
}

export function sessionCheckError(outcome: RefreshOutcome) {
  return outcome.kind === 'transient_error'
    ? new SessionCheckError(outcome.error)
    : null
}
