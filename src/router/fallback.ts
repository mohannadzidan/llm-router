import type { CircuitBreaker } from '../health/circuit-breaker'
import type { Violation } from '../health/policies'
import type { Model } from '../registry/model-registry'
import logger from '../logger'
import type { Failure } from './failure'

export type Attempt<T> =
  | { ok: true; value: T }
  /** `violated` notes against the attempt's record any policy it broke. */
  | { ok: false; failure: Failure; value?: T; violated?: (violation: Violation | undefined) => void }

export type FallbackResult<T> =
  | { ok: true; value: T; model: Model }
  /** `failure` is undefined when every target was skipped because its breaker is open. */
  | { ok: false; failure?: Failure; value?: T }

/**
 * Tries targets in order. On success the caller owns the breaker: it must report
 * success, failure or release once the response (possibly a stream) has ended.
 */
export async function withFallback<T>(
  targets: Model[],
  health: CircuitBreaker<Model>,
  /** `last` is true when no other target could take over. */
  attempt: (model: Model, last: boolean) => Promise<Attempt<T>>,
  options: { ignoreBreaker?: boolean } = {},
): Promise<FallbackResult<T>> {
  let last: { failure: Failure; value?: T } | undefined

  for (const [i, model] of targets.entries()) {
    if (!options.ignoreBreaker && !health.tryAcquire(model)) continue

    const where = { provider: model.name, model: model.upstreamModel, keyHint: model.apiKey.slice(-4) }
    logger.info(where, 'Attempting model')

    let result: Attempt<T>
    try {
      const isLast = !targets.slice(i + 1).some((m) => health.remainingMs(m) === 0)
      result = await attempt(model, isLast)
    } catch (err) {
      health.release(model)
      throw err
    }

    if (result.ok) return { ok: true, value: result.value, model }

    const { failure } = result
    // Status and kind only: provider messages can quote the prompt or the key.
    const retryAfterSecs = failure.retryAfterMs === undefined ? undefined : failure.retryAfterMs / 1000
    logger.warn(
      { ...where, status: failure.status, kind: failure.kind, retryAfterSecs, ...failure.detail },
      'Model failed',
    )

    if (failure.kind === 'client' || failure.kind === 'aborted') {
      health.release(model)
      return { ok: false, failure, value: result.value }
    }
    result.violated?.(failure.violation)
    result.violated?.(health.failure(model, failure.kind, failure.retryAfterMs))
    last = { failure, value: result.value }
  }

  return { ok: false, ...last }
}

/** What to tell the client when every breaker is open. */
export function unavailable(targets: Model[], health: CircuitBreaker<Model>) {
  const rateLimited = targets.every((m) => health.lastKind(m) === 'rate_limit')
  return {
    status: rateLimited ? 429 : 503,
    retryAfterSecs: Math.max(1, Math.ceil(Math.min(...targets.map((m) => health.remainingMs(m))) / 1000)),
    message: rateLimited
      ? 'All models are currently rate limited.'
      : 'All models are temporarily unavailable after repeated failures.',
  }
}
