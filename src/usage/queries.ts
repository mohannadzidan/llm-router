import { and, desc, eq, gte, isNull, lt, sql, type SQL } from 'drizzle-orm'
import type { Db } from '../db'
import { usage } from '../db/schema'

export interface Range {
  from?: number
  to?: number
}

/** Stands for requests that came without a session id. */
export const NO_SESSION = 'none'

const totals = {
  requests: sql<number>`count(*)`,
  failed: sql<number>`coalesce(sum(${usage.status} >= 400), 0)`,
  input: sql<number>`coalesce(sum(${usage.inputTokens}), 0)`,
  output: sql<number>`coalesce(sum(${usage.outputTokens}), 0)`,
  cacheRead: sql<number>`coalesce(sum(${usage.cacheReadTokens}), 0)`,
  cacheWrite: sql<number>`coalesce(sum(${usage.cacheWriteTokens}), 0)`,
}

const modelColumns = { provider: usage.provider, model: usage.model }

const within = ({ from, to }: Range, ...more: SQL[]) =>
  and(
    from === undefined ? undefined : gte(usage.createdAt, from),
    to === undefined ? undefined : lt(usage.createdAt, to),
    ...more,
  )

const ofSession = (id: string) => (id === NO_SESSION ? isNull(usage.sessionId) : eq(usage.sessionId, id))

export function summary(db: Db, range: Range, bucket: 'hour' | 'day', offsetMinutes: number) {
  const size = bucket === 'hour' ? 3_600_000 : 86_400_000
  const offset = offsetMinutes * 60_000
  // Buckets start on the viewer's hours and days, not on UTC ones.
  const start = sql<number>`((${usage.createdAt} + ${sql.raw(String(offset))}) / ${sql.raw(String(size))}) * ${sql.raw(String(size))} - ${sql.raw(String(offset))}`

  return {
    totals: db.select(totals).from(usage).where(within(range)).get()!,
    byModel: db
      .select({ ...modelColumns, ...totals })
      .from(usage)
      .where(within(range))
      .groupBy(usage.provider, usage.model)
      .all(),
    timeline: db
      .select({ start, ...totals })
      .from(usage)
      .where(within(range))
      .groupBy(start)
      .orderBy(start)
      .all(),
  }
}

export function sessions(db: Db, range: Range, limit: number) {
  const lastAt = sql<number>`max(${usage.createdAt})`
  const list = db
    .select({ sessionId: usage.sessionId, firstAt: sql<number>`min(${usage.createdAt})`, lastAt, ...totals })
    .from(usage)
    .where(within(range))
    .groupBy(usage.sessionId)
    .orderBy(desc(lastAt))
    .limit(limit)
    .all()
  return list.map((row) => ({ ...row, sessionId: row.sessionId ?? NO_SESSION }))
}

export function session(db: Db, id: string, range: Range, limit: number) {
  const where = within(range, ofSession(id))
  return {
    totals: db.select(totals).from(usage).where(where).get()!,
    byModel: db
      .select({ ...modelColumns, ...totals })
      .from(usage)
      .where(where)
      .groupBy(usage.provider, usage.model)
      .all(),
    requests: db.select().from(usage).where(where).orderBy(desc(usage.createdAt), desc(usage.id)).limit(limit).all(),
  }
}
