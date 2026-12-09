import { describe, it, expect } from 'vitest'
import { CircuitBreaker } from './circuit-breaker'

function setup() {
  let now = 0
  const breaker = new CircuitBreaker<object>(() => now)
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

  it('stays open for an hour on a broken target', () => {
    const { breaker, target } = setup()
    breaker.failure(target, 'broken')
    expect(breaker.remainingMs(target)).toBe(3_600_000)
  })

  it('lets one trial through, then doubles the wait up to ten minutes', () => {
    const { breaker, target, advance } = setup()
    for (let i = 0; i < 3; i++) breaker.failure(target, 'transient')
    for (const wait of [30_000, 60_000, 120_000, 240_000, 480_000, 600_000, 600_000]) {
      expect(breaker.remainingMs(target)).toBe(wait)
      advance(wait)
      expect(breaker.tryAcquire(target)).toBe(true)
      expect(breaker.tryAcquire(target)).toBe(false)
      breaker.failure(target, 'transient')
    }
    advance(600_000)
    breaker.tryAcquire(target)
    breaker.success(target)
    expect(breaker.tryAcquire(target)).toBe(true)
    expect(breaker.tryAcquire(target)).toBe(true)
  })

  it('does not escalate for requests already in flight', () => {
    const { breaker, target } = setup()
    for (let i = 0; i < 10; i++) breaker.failure(target, 'rate_limit')
    expect(breaker.remainingMs(target)).toBe(30_000)
  })

  it('frees the trial slot when a request is released', () => {
    const { breaker, target, advance } = setup()
    breaker.failure(target, 'rate_limit')
    advance(30_000)
    breaker.tryAcquire(target)
    breaker.release(target)
    expect(breaker.tryAcquire(target)).toBe(true)
  })
})
