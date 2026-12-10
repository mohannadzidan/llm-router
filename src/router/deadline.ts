import type { Failure } from './failure'

export interface Timeouts {
  /** Streaming: longest wait for the first output, and between later chunks. */
  firstOutputMs: number
  /** Non-streaming: longest wait for the whole response. */
  requestMs: number
}

export const DEFAULT_TIMEOUTS: Timeouts = { firstOutputMs: 60_000, requestMs: 600_000 }

/** One signal for an upstream call: fires when the caller leaves or the provider is too slow. */
export function deadline(caller: AbortSignal | undefined, ms: number, firstTokenMs?: number) {
  const controller = new AbortController()
  let timedOut = false
  let timer: NodeJS.Timeout | undefined
  let late = false
  const firstToken =
    firstTokenMs === undefined
      ? undefined
      : setTimeout(() => {
          late = true
          controller.abort()
        }, firstTokenMs)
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
    /** The answer has started, so the first-token limit is met. */
    started() {
      clearTimeout(firstToken)
    },
    clear() {
      clearTimeout(timer)
      clearTimeout(firstToken)
      caller?.removeEventListener('abort', onCallerAbort)
    },
    /** Why the signal fired, if it did. */
    failure(): Failure | undefined {
      if (caller?.aborted) return { kind: 'aborted', status: 499, message: 'Client disconnected' }
      if (late) {
        const message = `No first token within ${firstTokenMs! / 1000}s`
        const violation = {
          policy: 'first_token' as const,
          message: `Nothing had started after ${firstTokenMs! / 1000}s, so the next model was tried.`,
        }
        return { kind: 'transient', status: 504, message, violation }
      }
      if (timedOut) return { kind: 'transient', status: 504, message: 'Provider timed out' }
      return undefined
    },
  }
}
