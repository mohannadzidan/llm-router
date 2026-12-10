import { and, eq, gte, lt } from 'drizzle-orm'
import type { Db } from '../db'
import { usage } from '../db/schema'
import { MIN_TIMED_MS } from './recorder'
import type { Range } from './queries'

/** How an attempt ended. `cancelled` is the caller leaving, which is nobody's failure. */
export const OUTCOMES = ['ok', 'rateLimited', 'timedOut', 'serverError', 'rejected', 'badRequest', 'cancelled'] as const
export type Outcome = (typeof OUTCOMES)[number]
export type Outcomes = Record<Outcome, number>

export function outcomeOf(status: number): Outcome {
  if (status < 400) return 'ok'
  if (status === 429) return 'rateLimited'
  if (status === 408 || status === 504) return 'timedOut'
  if (status === 499) return 'cancelled'
  if (status >= 500) return 'serverError'
  // The key, the account or the model name: the setup needs fixing.
  if (status >= 401 && status <= 404) return 'rejected'
  return 'badRequest'
}

const noOutcomes = () => Object.fromEntries(OUTCOMES.map((o) => [o, 0])) as Outcomes

/** The value that `share` of the sorted values are at or below. */
const percentile = (sorted: number[], share: number) => {
  if (sorted.length === 0) return null
  const at = (sorted.length - 1) * share
  const low = Math.floor(at)
  return sorted[low] + (sorted[Math.ceil(at)] - sorted[low]) * (at - low)
}

function collector() {
  const outcomes = noOutcomes()
  const firstTokens: number[] = []
  const speeds: number[] = []
  const durations: number[] = []
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, unpriced: 0 }
  let attempts = 0
  return {
    add(row: typeof usage.$inferSelect) {
      attempts++
      outcomes[outcomeOf(row.status)]++
      tokens.input += row.inputTokens
      tokens.output += row.outputTokens
      tokens.cacheRead += row.cacheReadTokens
      tokens.cacheWrite += row.cacheWriteTokens
      tokens.cost += row.costUsd ?? 0
      const used = row.inputTokens + row.outputTokens + row.cacheReadTokens + row.cacheWriteTokens
      if (row.costUsd === null && used > 0) tokens.unpriced++
      // Timings describe answers: a quick refusal would make a broken model look fast.
      if (row.status >= 400) return
      durations.push(row.durationMs)
      if (row.firstTokenMs === null) return
      firstTokens.push(row.firstTokenMs)
      const generating = row.durationMs - row.firstTokenMs
      if (row.outputTokens > 0 && generating >= MIN_TIMED_MS) speeds.push(row.outputTokens / (generating / 1000))
    },
    stats() {
      const ascending = (values: number[]) => values.toSorted((a, b) => a - b)
      const first = ascending(firstTokens)
      return {
        attempts,
        outcomes,
        firstTokenMs: percentile(first, 0.5),
        slowFirstTokenMs: percentile(first, 0.95),
        tokensPerSecond: percentile(ascending(speeds), 0.5),
        durationMs: percentile(ascending(durations), 0.5),
        ...tokens,
      }
    },
  }
}

function grouped<K>(key: (row: typeof usage.$inferSelect) => string, about: (row: typeof usage.$inferSelect) => K) {
  const groups = new Map<string, { about: K; all: ReturnType<typeof collector> }>()
  return {
    add(row: typeof usage.$inferSelect) {
      const id = key(row)
      let group = groups.get(id)
      if (!group) groups.set(id, (group = { about: about(row), all: collector() }))
      group.all.add(row)
    },
    list: () => [...groups.values()].map(({ about: of, all }) => ({ ...of, ...all.stats() })),
  }
}

/**
 * Reliability and speed over a period: overall, per provider, per model, over time, and
 * which models answered each name that was asked for. `provider` narrows all but the
 * list of providers.
 */
export function performance(db: Db, range: Range, bucket: 'hour' | 'day', offsetMinutes: number, provider?: string) {
  const size = bucket === 'hour' ? 3_600_000 : 86_400_000
  const offset = offsetMinutes * 60_000
  const period = and(
    range.from === undefined ? undefined : gte(usage.createdAt, range.from),
    range.to === undefined ? undefined : lt(usage.createdAt, range.to),
  )

  const totals = collector()
  const providers = grouped(
    (r) => r.provider,
    (r) => ({ provider: r.provider }),
  )
  const models = grouped(
    (r) => `${r.provider}\n${r.model}`,
    (r) => ({ provider: r.provider, model: r.model }),
  )
  const timeline = new Map<string, { start: number; provider: string; outcomes: Outcomes }>()
  const asked = new Map<string, { requested: string; provider: string; model: string; attempts: number; ok: number }>()

  const rows = db
    .select()
    .from(usage)
    .where(and(period, provider === undefined ? undefined : eq(usage.provider, provider)))
    .all()
  for (const row of rows) {
    totals.add(row)
    providers.add(row)
    models.add(row)

    // Buckets start on the viewer's hours and days, not on UTC ones.
    const start = Math.floor((row.createdAt + offset) / size) * size - offset
    const slot = `${start}\n${row.provider}`
    let point = timeline.get(slot)
    if (!point) timeline.set(slot, (point = { start, provider: row.provider, outcomes: noOutcomes() }))
    point.outcomes[outcomeOf(row.status)]++

    const route = `${row.requestedModel}\n${row.provider}\n${row.model}`
    let target = asked.get(route)
    if (!target) {
      const { requestedModel: requested, model } = row
      asked.set(route, (target = { requested, provider: row.provider, model, attempts: 0, ok: 0 }))
    }
    target.attempts++
    if (row.status < 400) target.ok++
  }

  return {
    totals: totals.stats(),
    providers: providers.list(),
    models: models.list(),
    timeline: [...timeline.values()].toSorted((a, b) => a.start - b.start),
    routes: [...asked.values()],
    providerNames: db
      .selectDistinct({ provider: usage.provider })
      .from(usage)
      .where(period)
      .all()
      .map((r) => r.provider)
      .toSorted(),
  }
}
