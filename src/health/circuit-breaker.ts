import { DEFAULT_POLICIES, findPolicy, type Policy, type Violation } from './policies'

export type FailureKind = 'rate_limit' | 'transient' | 'broken'

const BASE_COOLDOWN_MS = 10_000
/** No wait is longer than this, not even one the provider asks for. */
const MAX_COOLDOWN_MS = 3_600_000
/** Outcomes remembered for the policies that look back over a window. */
const HISTORY_KEPT = 1000

interface State {
  /** In a row. */
  failures: number
  trips: number
  /** null while closed. A time in the past means half-open. */
  openUntil: number | null
  probing: boolean
  lastKind?: FailureKind
  history: Array<{ at: number; failed: boolean }>
  /** Why it was last opened, for people. */
  reason?: string
  /** Opened by a share or number of failures, which one late success does not disprove. */
  byWindow: boolean
}

export class CircuitBreaker<T extends object> {
  private readonly states = new WeakMap<T, State>()

  constructor(
    private readonly now: () => number = Date.now,
    private readonly policiesOf: (target: T) => Policy[] = () => DEFAULT_POLICIES,
  ) {}

  private state(target: T): State {
    let state = this.states.get(target)
    if (!state) {
      state = { failures: 0, trips: 0, openUntil: null, probing: false, history: [], byWindow: false }
      this.states.set(target, state)
    }
    return state
  }

  /** Whether a request may be sent. A half-open breaker lets exactly one through. */
  tryAcquire(target: T): boolean {
    const state = this.state(target)
    if (state.openUntil === null) return true
    if (this.now() < state.openUntil || state.probing) return false
    state.probing = true
    return true
  }

  success(target: T): void {
    const state = this.state(target)
    // A request sent before the pause says nothing new about a target that fails often.
    const late = state.byWindow && state.openUntil !== null && this.now() < state.openUntil
    // A trial that succeeds starts the target over.
    if (state.openUntil !== null && !late) return void this.states.delete(target)
    this.remember(state, false)
    state.failures = 0
    state.probing = false
  }

  /** Forgets what is known about a target, so that the next request tries it. */
  reset(target: T): void {
    this.states.delete(target)
  }

  /** The request ended without telling us anything about the target's health. */
  release(target: T): void {
    this.state(target).probing = false
  }

  /** Returns the policy that this failure made pause the target, if one did. */
  failure(target: T, kind: FailureKind, retryAfterMs?: number, why?: string): Violation | undefined {
    const policies = this.policiesOf(target)
    const state = this.state(target)
    const now = this.now()
    const alreadyOpen = state.openUntil !== null && now < state.openUntil
    const wasOpen = state.openUntil !== null
    state.probing = false
    state.lastKind = kind
    state.failures++
    this.remember(state, true)

    let reason: string | undefined
    let violated: Violation | undefined
    let byWindow = false
    if (kind === 'rate_limit') reason = 'rate limited'
    else if (kind === 'broken') reason = 'rejected by the provider'
    else if (wasOpen) reason = 'failed again'
    else {
      const consecutive = findPolicy(policies, 'consecutive_failures')
      if (consecutive && state.failures >= consecutive.count) {
        reason = state.failures === 1 ? 'failed' : `${state.failures} failures in a row`
        violated = {
          policy: consecutive.type,
          message: `${state.failures} ${state.failures === 1 ? 'failure' : 'failures'} in a row (the limit is ${consecutive.count}).`,
        }
      }
      const within = findPolicy(policies, 'failures_in_window')
      if (!reason && within) {
        const failed = this.since(state, within.seconds).filter((h) => h.failed).length
        if (failed >= within.count) {
          reason = `${failed} failures in ${within.seconds}s`
          violated = {
            policy: within.type,
            message: `${failed} failures in the last ${within.seconds}s (the limit is ${within.count}).`,
          }
          byWindow = true
        }
      }
      const rate = findPolicy(policies, 'failure_rate')
      if (!reason && rate) {
        const recent = this.since(state, rate.seconds)
        const failed = recent.filter((h) => h.failed).length
        const percent = (100 * failed) / recent.length
        if (recent.length >= rate.minRequests && percent >= rate.percent) {
          reason = `${Math.round(percent)}% failed in ${rate.seconds}s`
          violated = {
            policy: rate.type,
            message: `${Math.round(percent)}% of requests failed in the last ${rate.seconds}s (${failed} of ${recent.length}; the limit is ${rate.percent}%).`,
          }
          byWindow = true
        }
      }
    }
    if (!reason) return undefined

    // Requests already in flight when the breaker opened must not double the cooldown.
    if (!alreadyOpen) {
      state.trips++
      state.reason = why ? `${reason}: ${why}` : reason
      state.byWindow = byWindow
    }

    const duration = findPolicy(policies, 'pause_duration')
    const first = duration ? duration.firstSeconds * 1000 : BASE_COOLDOWN_MS
    const max = Math.min(duration ? duration.maxSeconds * 1000 : MAX_COOLDOWN_MS, MAX_COOLDOWN_MS)
    // What a provider asks for beats the doubling schedule.
    const asked = kind === 'rate_limit' ? retryAfterMs : undefined
    const cooldown = Math.min(asked ?? first * 2 ** (state.trips - 1), asked === undefined ? max : MAX_COOLDOWN_MS)
    state.openUntil = Math.max(state.openUntil ?? 0, now + cooldown)
    // Said once, on the failure that caused the pause.
    if (!violated || alreadyOpen) return undefined
    return { ...violated, message: `${violated.message} Paused for ${Math.round(cooldown / 1000)}s.` }
  }

  /** Milliseconds until a request may be tried again; 0 if it may be now. */
  remainingMs(target: T): number {
    const { openUntil } = this.state(target)
    return openUntil === null ? 0 : Math.max(0, openUntil - this.now())
  }

  lastKind(target: T): FailureKind | undefined {
    return this.state(target).lastKind
  }

  reason(target: T): string | undefined {
    return this.state(target).reason
  }

  private remember(state: State, failed: boolean): void {
    state.history.push({ at: this.now(), failed })
    if (state.history.length > HISTORY_KEPT) state.history.shift()
  }

  private since(state: State, seconds: number) {
    const from = this.now() - seconds * 1000
    return state.history.filter((h) => h.at >= from)
  }
}
