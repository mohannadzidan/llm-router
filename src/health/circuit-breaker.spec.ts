import { describe, it, expect } from 'vitest'
import { CircuitBreaker } from './circuit-breaker'
import { effectivePolicies, type Policy } from './policies'

function setup(policies?: Policy[]) {
  let now = 0
  const breaker = new CircuitBreaker<object>(() => now, policies && (() => policies))
  return { breaker, target: {}, advance: (ms: number) => (now += ms) }
}

describe('CircuitBreaker', () => {
  it('opens at once on a rate limit and honours retry-after', () => {
    const { breaker, target, advance } = setup()
    breaker.failure(target, 'rate_limit', 120_000)
    advance(119_000)
    expect(breaker.tryAcquire(target)).toBe(false)
    advance(1_000)
    expect(breaker.tryAcquire(target)).toBe(true)
  })

  it('opens after three consecutive transient failures', () => {
    const { breaker, target } = setup()
    breaker.failure(target, 'transient')
    breaker.failure(target, 'transient')
    expect(breaker.tryAcquire(target)).toBe(true)
    breaker.failure(target, 'transient')
    expect(breaker.tryAcquire(target)).toBe(false)
  })

  it('resets the count on success', () => {
    const { breaker, target } = setup()
    breaker.failure(target, 'transient')
    breaker.failure(target, 'transient')
    breaker.success(target)
    breaker.failure(target, 'transient')
    expect(breaker.tryAcquire(target)).toBe(true)
  })

  it('opens at once on a broken target', () => {
    const { breaker, target } = setup()
    breaker.failure(target, 'broken')
    expect(breaker.remainingMs(target)).toBe(10_000)
  })

  it('lets one trial through, then doubles the wait from ten seconds up to an hour', () => {
    const { breaker, target, advance } = setup()
    for (let i = 0; i < 3; i++) breaker.failure(target, 'transient')
    for (const seconds of [10, 20, 40, 80, 160, 320, 640, 1280, 2560, 3600, 3600]) {
      expect(breaker.remainingMs(target)).toBe(seconds * 1000)
      advance(seconds * 1000)
      expect(breaker.tryAcquire(target)).toBe(true)
      expect(breaker.tryAcquire(target)).toBe(false)
      breaker.failure(target, 'transient')
    }
    advance(3_600_000)
    breaker.tryAcquire(target)
    breaker.success(target)
    expect(breaker.tryAcquire(target)).toBe(true)
    expect(breaker.tryAcquire(target)).toBe(true)
  })

  it('waits no longer than an hour, whatever the provider asks', () => {
    const { breaker, target } = setup()
    breaker.failure(target, 'rate_limit', 86_400_000)
    expect(breaker.remainingMs(target)).toBe(3_600_000)
  })

  it('starts over after a reset', () => {
    const { breaker, target, advance } = setup()
    breaker.failure(target, 'broken')
    advance(10_000)
    breaker.tryAcquire(target)
    breaker.failure(target, 'broken')
    breaker.reset(target)
    expect(breaker.tryAcquire(target)).toBe(true)
    breaker.failure(target, 'broken')
    expect(breaker.remainingMs(target)).toBe(10_000)
  })

  it('does not escalate for requests already in flight', () => {
    const { breaker, target } = setup()
    for (let i = 0; i < 10; i++) breaker.failure(target, 'rate_limit')
    expect(breaker.remainingMs(target)).toBe(10_000)
  })

  it('frees the trial slot when a request is released', () => {
    const { breaker, target, advance } = setup()
    breaker.failure(target, 'rate_limit')
    advance(10_000)
    breaker.tryAcquire(target)
    breaker.release(target)
    expect(breaker.tryAcquire(target)).toBe(true)
  })
})

describe('CircuitBreaker policies', () => {
  const window: Policy = { type: 'failures_in_window', enabled: true, count: 3, seconds: 300 }

  it('counts failures in a window despite successes between them', () => {
    const { breaker, target, advance } = setup([window])
    for (let i = 0; i < 2; i++) {
      breaker.failure(target, 'transient')
      breaker.success(target)
      advance(1_000)
    }
    expect(breaker.tryAcquire(target)).toBe(true)
    breaker.failure(target, 'transient')
    expect(breaker.remainingMs(target)).toBe(10_000)
    expect(breaker.reason(target)).toBe('3 failures in 300s')
    // One sent before the pause does not lift it; a trial after it does.
    breaker.success(target)
    expect(breaker.tryAcquire(target)).toBe(false)
    advance(10_000)
    expect(breaker.tryAcquire(target)).toBe(true)
    breaker.success(target)
    breaker.failure(target, 'transient')
    expect(breaker.tryAcquire(target)).toBe(true)
  })

  it('forgets failures older than the window', () => {
    const { breaker, target, advance } = setup([window])
    breaker.failure(target, 'transient')
    breaker.failure(target, 'transient')
    advance(301_000)
    breaker.failure(target, 'transient')
    expect(breaker.tryAcquire(target)).toBe(true)
  })

  it('opens on a share of failures once there are enough requests', () => {
    const { breaker, target } = setup([
      { type: 'failure_rate', enabled: true, percent: 50, seconds: 60, minRequests: 4 },
    ])
    breaker.failure(target, 'transient')
    breaker.success(target)
    breaker.failure(target, 'transient')
    expect(breaker.tryAcquire(target)).toBe(true)
    breaker.failure(target, 'transient')
    expect(breaker.reason(target)).toBe('75% failed in 60s')
    expect(breaker.tryAcquire(target)).toBe(false)
  })

  it('pauses for as long as told', () => {
    const { breaker, target, advance } = setup([
      { type: 'pause_duration', enabled: true, firstSeconds: 60, maxSeconds: 90 },
    ])
    breaker.failure(target, 'broken')
    expect(breaker.remainingMs(target)).toBe(60_000)
    advance(60_000)
    breaker.tryAcquire(target)
    breaker.failure(target, 'broken')
    expect(breaker.remainingMs(target)).toBe(90_000)
  })

  it('pauses only for rate limits and broken setups without a rule', () => {
    const { breaker, target } = setup([])
    for (let i = 0; i < 20; i++) breaker.failure(target, 'transient')
    expect(breaker.tryAcquire(target)).toBe(true)
    breaker.failure(target, 'rate_limit')
    expect(breaker.tryAcquire(target)).toBe(false)
  })

  it('lets a model change, switch off and add to its provider', () => {
    const provider: Policy[] = [
      { type: 'consecutive_failures', enabled: true, count: 3 },
      { type: 'first_token', enabled: true, seconds: 10 },
    ]
    const model: Policy[] = [
      { type: 'consecutive_failures', enabled: true, count: 1 },
      { type: 'first_token', enabled: false, seconds: 10 },
      window,
    ]
    expect(effectivePolicies(provider, model)).toEqual([model[0], window])
  })
})
