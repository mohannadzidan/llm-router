import type { CircuitBreaker } from '../health/circuit-breaker'
import { findPolicy } from '../health/policies'
import logger from '../logger'
import type { Model } from '../registry/model-registry'
import type { Tracker } from '../usage/recorder'
import type { Failure } from './failure'

/** The first-token limit to apply. With nothing left to fall back to, a slow answer beats none. */
export function firstTokenMs(model: Model, last: boolean): number | undefined {
  const policy = last ? undefined : findPolicy(model.policies ?? [], 'first_token')
  return policy && policy.seconds * 1000
}

/** Records how a streamed answer ended, and what that says about the target. */
export function settleStream(health: CircuitBreaker<Model>, model: Model, track: Tracker, failure?: Failure) {
  const speed = track.speed()
  track.end(failure?.status ?? 200, failure?.message)
  if (failure) {
    if (failure.kind === 'aborted' || failure.kind === 'client') return health.release(model)
    track.violated(failure.violation)
    return track.violated(health.failure(model, failure.kind, failure.retryAfterMs))
  }
  const minimum = findPolicy(model.policies ?? [], 'output_rate')
  // A short answer's rate says nothing.
  if (minimum && speed && speed.tokens >= minimum.minTokens) {
    const rate = speed.tokens / speed.seconds
    if (rate < minimum.tokensPerSecond) {
      const why = `too slow at ${rate.toFixed(1)} tokens/s`
      logger.warn({ provider: model.name, model: model.upstreamModel, rate: why }, 'Slow answer counted as a failure')
      track.violated({
        policy: minimum.type,
        message: `Answered at ${rate.toFixed(1)} tokens/s, below the minimum of ${minimum.tokensPerSecond}. The answer was delivered, and counted as a failure.`,
      })
      return track.violated(health.failure(model, 'transient', undefined, why))
    }
  }
  health.success(model)
}
