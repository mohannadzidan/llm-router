import type { Failure } from './failure'

export interface Timeouts {
  /** Streaming: longest wait for the first output, and between later chunks. */
  firstOutputMs: number
  /** Non-streaming: longest wait for the whole response. */
  requestMs: number
}

export const DEFAULT_TIMEOUTS: Timeouts = { firstOutputMs: 60_000, requestMs: 600_000 }

/** One signal for an upstream call: fires when the caller leaves or the provider is too slow. */
export function deadline(caller: AbortSignal | undefined, ms: number) {
  const controller = new AbortController()
  let timedOut = false
  let timer: NodeJS.Timeout | undefined
  const onCallerAbort = () => controller.abort()

  const reset = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, ms)
  }
  reset()
  if (caller?.aborted) controller.abort()
  caller?.addEventListener('abort', onCallerAbort, { once: true })

  return {
    signal: controller.signal,
    reset,
    clear() {
      clearTimeout(timer)
      caller?.removeEventListener('abort', onCallerAbort)
    },
    /** Why the signal fired, if it did. */
    failure(): Failure | undefined {
      if (caller?.aborted) return { kind: 'aborted', status: 499, message: 'Client disconnected' }
      if (timedOut) return { kind: 'transient', status: 504, message: 'Provider timed out' }
      return undefined
    },
  }
}
