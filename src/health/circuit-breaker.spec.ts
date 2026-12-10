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
