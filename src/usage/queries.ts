import { and, desc, eq, gte, isNull, lt, sql, type SQL } from 'drizzle-orm'
import type { Db } from '../db'
import { requestDetails, usage } from '../db/schema'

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
  cost: sql<number>`coalesce(sum(${usage.costUsd}), 0)`,
  /** Requests that used tokens but have no price, so are missing from `cost`. */
  unpriced: sql<number>`coalesce(sum(${usage.costUsd} is null and ${usage.inputTokens} + ${usage.outputTokens} + ${usage.cacheReadTokens} + ${usage.cacheWriteTokens} > 0), 0)`,
}

const modelColumns = { provider: usage.provider, model: usage.model }

const within = ({ from, to }: Range, ...more: SQL[]) =>
  and(
    from === undefined ? undefined : gte(usage.createdAt, from),
    to === undefined ? undefined : lt(usage.createdAt, to),
    ...more,
  )

export interface Page {
  limit: number
  offset: number
}

/** `ok`, `failed`, or one HTTP status code. */
export type StatusFilter = 'ok' | 'failed' | number

const withStatus = (status: StatusFilter) =>
  status === 'ok' ? lt(usage.status, 400) : status === 'failed' ? gte(usage.status, 400) : eq(usage.status, status)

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

export function sessions(db: Db, range: Range, { limit, offset }: Page) {
  const lastAt = sql<number>`max(${usage.createdAt})`
  const list = db
    .select({ sessionId: usage.sessionId, firstAt: sql<number>`min(${usage.createdAt})`, lastAt, ...totals })
    .from(usage)
    .where(within(range))
    .groupBy(usage.sessionId)
    .orderBy(desc(lastAt))
    .limit(limit)
    .offset(offset)
    .all()
  // The `group by` keeps requests without a session as one group, so count that group too.
  const { total } = db
    .select({
      total: sql<number>`count(distinct ${usage.sessionId}) + coalesce(max(${usage.sessionId} is null), 0)`,
    })
    .from(usage)
    .where(within(range))
    .get()!
  return { sessions: list.map((row) => ({ ...row, sessionId: row.sessionId ?? NO_SESSION })), total }
}

export function session(db: Db, id: string, range: Range) {
  const where = within(range, ofSession(id))
  return {
    totals: db.select(totals).from(usage).where(where).get()!,
    byModel: db
      .select({ ...modelColumns, ...totals })
      .from(usage)
      .where(where)
      .groupBy(usage.provider, usage.model)
      .all(),
  }
}

/** One page of requests, of one session or of all, with the status codes that can be filtered on. */
export function requests(db: Db, id: string | undefined, range: Range, { limit, offset }: Page, status?: StatusFilter) {
  const all = id === undefined ? within(range) : within(range, ofSession(id))
  const where = status === undefined ? all : and(all, withStatus(status))
  return {
    requests: db
      .select()
      .from(usage)
      .where(where)
      .orderBy(desc(usage.createdAt), desc(usage.id))
      .limit(limit)
      .offset(offset)
      .all(),
    total: db.select({ total: totals.requests }).from(usage).where(where).get()!.total,
    statuses: db
      .select({ status: usage.status, count: totals.requests })
      .from(usage)
      .where(all)
      .groupBy(usage.status)
      .orderBy(usage.status)
      .all(),
  }
}

/** One request and what was exchanged for it, which old requests no longer have. */
export function request(db: Db, id: number) {
  const row = db.select().from(usage).where(eq(usage.id, id)).get()
  if (!row) return undefined
  const details = db.select().from(requestDetails).where(eq(requestDetails.usageId, id)).get()
  return { request: row, details: details ?? null }
}
