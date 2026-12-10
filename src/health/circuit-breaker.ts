export type FailureKind = 'rate_limit' | 'transient' | 'broken'

const FAILURES_TO_OPEN = 3
const BASE_COOLDOWN_MS = 10_000
/** No wait is longer than this, not even one the provider asks for. */
const MAX_COOLDOWN_MS = 3_600_000

interface State {
  failures: number
  trips: number
  /** null while closed. A time in the past means half-open. */
  openUntil: number | null
  probing: boolean
  lastKind?: FailureKind
}

export class CircuitBreaker<T extends object> {
  private readonly states = new WeakMap<T, State>()

  constructor(private readonly now: () => number = Date.now) {}

  private state(target: T): State {
    let state = this.states.get(target)
    if (!state) {
      state = { failures: 0, trips: 0, openUntil: null, probing: false }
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
    this.states.delete(target)
  }

  /** Forgets what is known about a target, so that the next request tries it. */
  reset(target: T): void {
    this.states.delete(target)
  }

  /** The request ended without telling us anything about the target's health. */
  release(target: T): void {
    this.state(target).probing = false
  }

  failure(target: T, kind: FailureKind, retryAfterMs?: number): void {
    const state = this.state(target)
    const now = this.now()
    const alreadyOpen = state.openUntil !== null && now < state.openUntil
    const wasOpen = state.openUntil !== null
    state.probing = false
    state.lastKind = kind
    state.failures++

    if (kind === 'transient' && !wasOpen && state.failures < FAILURES_TO_OPEN) return

    // Requests already in flight when the breaker opened must not double the cooldown.
    if (!alreadyOpen) state.trips++

    // What a provider asks for beats the doubling schedule.
    const asked = kind === 'rate_limit' ? retryAfterMs : undefined
    const cooldown = Math.min(asked ?? BASE_COOLDOWN_MS * 2 ** (state.trips - 1), MAX_COOLDOWN_MS)
    state.openUntil = Math.max(state.openUntil ?? 0, now + cooldown)
  }

  /** Milliseconds until a request may be tried again; 0 if it may be now. */
  remainingMs(target: T): number {
    const { openUntil } = this.state(target)
    return openUntil === null ? 0 : Math.max(0, openUntil - this.now())
  }

  lastKind(target: T): FailureKind | undefined {
    return this.state(target).lastKind
  }
}
