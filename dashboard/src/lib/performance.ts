import { fillBuckets } from './range'
import type { Outcomes, Performance, PerformanceReport } from './types'

/** The kinds a reader tells apart, in the order they stack. */
export const OUTCOME_SERIES = [
  { key: 'ok', label: 'Succeeded', color: 'var(--outcome-ok)' },
  { key: 'rateLimited', label: 'Rate limited', color: 'var(--outcome-rate-limited)' },
  { key: 'timedOut', label: 'Timed out', color: 'var(--outcome-timed-out)' },
  { key: 'errors', label: 'Other errors', color: 'var(--outcome-error)' },
  { key: 'cancelled', label: 'Cancelled', color: 'var(--outcome-cancelled)' },
] as const

export type OutcomeKey = (typeof OUTCOME_SERIES)[number]['key']

export const outcomeCounts = (o: Outcomes): Record<OutcomeKey, number> => ({
  ok: o.ok,
  rateLimited: o.rateLimited,
  timedOut: o.timedOut,
  errors: o.serverError + o.rejected + o.badRequest,
  cancelled: o.cancelled,
})

/** What went wrong, most frequent first, said in full. */
export function failureReasons(o: Outcomes): Array<{ label: string; count: number }> {
  return [
    { label: 'rate limited', count: o.rateLimited },
    { label: 'timed out', count: o.timedOut },
    { label: 'provider errors', count: o.serverError },
    { label: 'refused (key, access or model name)', count: o.rejected },
    { label: 'bad requests', count: o.badRequest },
  ]
    .filter((r) => r.count > 0)
    .toSorted((a, b) => b.count - a.count)
}

export const failures = ({ attempts, outcomes }: Pick<Performance, 'attempts' | 'outcomes'>) =>
  attempts - outcomes.ok - outcomes.cancelled

/** Share of requests that failed, not counting those the caller gave up on. Null if there is none. */
export function errorRate(performance: Pick<Performance, 'attempts' | 'outcomes'>): number | null {
  const counted = performance.attempts - performance.outcomes.cancelled
  return counted === 0 ? null : failures(performance) / counted
}

/** Outcomes per period, of every provider or of one. */
export function outcomePoints(
  timeline: PerformanceReport['timeline'],
  size: number,
  from: number | undefined,
  to: number,
  provider?: string,
) {
  const empty = (start: number) => ({ start, ok: 0, rateLimited: 0, timedOut: 0, errors: 0, cancelled: 0 })
  const byStart = new Map<number, ReturnType<typeof empty>>()
  for (const entry of timeline) {
    // Every period of the report stays on the axis, so that providers line up.
    let point = byStart.get(entry.start)
    if (!point) byStart.set(entry.start, (point = empty(entry.start)))
    if (provider !== undefined && entry.provider !== provider) continue
    const counts = outcomeCounts(entry.outcomes)
    for (const { key } of OUTCOME_SERIES) point[key] += counts[key]
  }
  return fillBuckets([...byStart.values()], size, from, to, empty)
}
