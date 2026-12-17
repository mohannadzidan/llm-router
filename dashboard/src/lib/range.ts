import type { Bucket, Totals } from './types'

export const RANGES = {
  '24h': { label: '24h', ms: 86_400_000 },
  '7d': { label: '7 days', ms: 7 * 86_400_000 },
  '30d': { label: '30 days', ms: 30 * 86_400_000 },
  all: { label: 'All', ms: undefined },
  custom: { label: 'Custom', ms: undefined },
} as const

export type RangeKey = keyof typeof RANGES

/** What the viewer picked. `from` and `to` are days (`2026-12-31`), used by the custom range. */
export interface Period {
  range: RangeKey
  from?: string
  to?: string
  /** Only this app's requests: its id. */
  app?: string
}

export const isDay = (value: unknown): value is string =>
  typeof value === 'string' && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value))

export const toDay = (time: number) => {
  const date = new Date(time)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function parsePeriod(search: Record<string, unknown>): Period {
  const { range, from, to } = search
  if (range === 'custom') {
    return isDay(from) && isDay(to) ? { range, from, to } : { range: '7d' }
  }
  return { range: typeof range === 'string' && range in RANGES ? (range as RangeKey) : '7d' }
}

export const BUCKET_MS = { hour: 3_600_000, day: 86_400_000 }

/** Local midnight at the start of a day, or of one `later` days after it. */
const midnight = (day: string, later = 0) => {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(year, month - 1, date + later).getTime()
}

/** The times a period stands for: `from` included, `to` not. */
export function resolvePeriod(period: Period, now: number): { from?: number; to?: number; bucket: 'hour' | 'day' } {
  if (period.range === 'custom') {
    // Days picked the wrong way round still mean the days between them.
    const [first, last] = [period.from!, period.to!].toSorted()
    const from = midnight(first)
    const to = midnight(last, 1)
    return { from, to, bucket: to - from <= 2 * BUCKET_MS.day ? 'hour' : 'day' }
  }
  const { ms } = RANGES[period.range]
  // Whole minutes, so that a refresh asks the same question and nothing dims.
  const from = ms === undefined ? undefined : Math.floor(now / 60_000) * 60_000 - ms
  return { from, bucket: period.range === '24h' ? 'hour' : 'day' }
}

export function rangeQuery(period: Period, now: number) {
  const { from, to, bucket } = resolvePeriod(period, now)
  const params = new URLSearchParams({ bucket, offsetMinutes: String(-new Date(now).getTimezoneOffset()) })
  if (from !== undefined) params.set('from', String(from))
  if (to !== undefined) params.set('to', String(to))
  if (period.app) params.set('app', period.app)
  return params.toString()
}

/** Share of all input that came from the prompt cache. */
export function cacheHitRate({ input, cacheRead, cacheWrite }: Totals): number {
  const all = input + cacheRead + cacheWrite
  return all === 0 ? 0 : cacheRead / all
}

/** Adds the empty periods the API leaves out, so that quiet time shows as quiet. */
export function fillBuckets<T extends { start: number }>(
  buckets: T[],
  size: number,
  from: number | undefined,
  to: number,
  empty: (start: number) => T,
): T[] {
  if (buckets.length === 0) return []
  const first = buckets[0].start
  const begin = from === undefined ? first : first - Math.floor(Math.max(0, first - from) / size) * size
  const byStart = new Map(buckets.map((b) => [b.start, b]))
  const filled: T[] = []
  for (let start = begin; start <= to; start += size) filled.push(byStart.get(start) ?? empty(start))
  return filled
}

export const noTotals = (start: number): Bucket => ({
  start,
  requests: 0,
  failed: 0,
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  cost: 0,
  unpriced: 0,
})
