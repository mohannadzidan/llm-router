import type { FailureKind } from '../health/circuit-breaker'
import type { Violation } from '../health/policies'

/**
 * `client`: the request itself is bad, so another target would reject it too.
 * `aborted`: our caller went away.
 */
export interface Failure {
  kind: FailureKind | 'client' | 'aborted'
  status: number
  message: string
  retryAfterMs?: number
  /** Set when one of our own limits is what failed the request. */
  violation?: Violation
  /** Short identifiers from the provider, safe to log (unlike its message). */
  detail?: { errorType?: string; limitStatus?: string; limitClaim?: string }
}

/** Keeps only short identifiers, so that nothing quoting a prompt or key gets logged. */
export const identifier = (value: unknown) =>
  typeof value === 'string' && /^[a-z0-9_]{1,40}$/.test(value) ? value : undefined

export function classifyStatus(status: number): Failure['kind'] {
  if (status === 429) return 'rate_limit'
  if ([401, 402, 403, 404].includes(status)) return 'broken'
  if (status === 408 || status >= 500) return 'transient'
  return 'client'
}

export function parseRetryAfter(value: string | null | undefined): number | undefined {
  if (!value) return undefined
  const seconds = Number(value)
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000)
  const date = Date.parse(value)
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now())
}
