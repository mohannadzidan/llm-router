import { and, desc, eq, gte, isNull, lt, sql, type SQL } from 'drizzle-orm'
import type { Db } from '../db'
import { requestDetails, usage } from '../db/schema'
import { MIN_TIMED_MS } from './recorder'

export interface Range {
  from?: number
  to?: number
  /** Only this app's requests. */
  app?: number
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

const within = ({ from, to, app }: Range, ...more: SQL[]) =>
  and(
    app === undefined ? undefined : eq(usage.appId, app),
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

/** How long a failure counts as recent. */
const RECENT_MS = 60_000
/** Answers a model's typical timing is taken from. */
const TIMED = 20

const median = (values: number[]) => {
  if (values.length === 0) return null
  const sorted = values.toSorted((a, b) => a - b)
  const half = sorted.length / 2
  return (sorted[Math.floor(half)] + sorted[Math.ceil(half) - 1]) / 2
}

/**
 * How each model is doing now: requests and failures of the last minute, and the typical
 * time to first token and output speed of its latest streamed answers.
 */
export function modelMetrics(db: Db, now = Date.now()) {
  const ended = sql`${usage.createdAt} + ${usage.durationMs}`
  // What counts against a model: not a request that was itself at fault, or one its caller left.
  const failed = sql<number>`coalesce(sum(${usage.status} in (401, 402, 403, 404, 408, 429) or ${usage.status} >= 500 or coalesce(${usage.violations}, '') like '%"output_rate"%'), 0)`
  const recent = db
    .select({ ...modelColumns, requests: totals.requests, failed })
    .from(usage)
    .where(and(gte(usage.createdAt, now - 3_600_000), sql`${ended} >= ${now - RECENT_MS}`))
    .groupBy(usage.provider, usage.model)
    .all()
  const answers = db
    .select()
    .from(usage)
    .where(and(sql`${usage.firstTokenMs} is not null`, lt(usage.status, 400)))
    .orderBy(desc(usage.id))
    .limit(2000)
    .all()

  const byModel = new Map<
    string,
    { provider: string; model: string; requests: number; failed: number; rows: typeof answers }
  >()
  const entry = ({ provider, model }: { provider: string; model: string }) => {
    const key = `${provider}:${model}`
    let found = byModel.get(key)
    if (!found) byModel.set(key, (found = { provider, model, requests: 0, failed: 0, rows: [] }))
    return found
  }
  for (const row of recent) Object.assign(entry(row), { requests: row.requests, failed: row.failed })
  for (const row of answers) {
    const { rows } = entry(row)
    if (rows.length < TIMED) rows.push(row)
  }

  return [...byModel.values()].map(({ rows, ...model }) => ({
    ...model,
    firstTokenMs: median(rows.map((r) => r.firstTokenMs!)),
    tokensPerSecond: median(
      rows
        .filter((r) => r.outputTokens > 0 && r.durationMs - r.firstTokenMs! >= MIN_TIMED_MS)
        .map((r) => r.outputTokens / ((r.durationMs - r.firstTokenMs!) / 1000)),
    ),
  }))
}

export interface Served {
  provider?: string
  model?: string
}

const served = ({ provider, model }: Served) => [
  ...(provider === undefined ? [] : [eq(usage.provider, provider)]),
  ...(model === undefined ? [] : [eq(usage.model, model)]),
]

/** One page of requests, of one session or of all, with what they can be filtered on. */
export function requests(
  db: Db,
  id: string | undefined,
  range: Range,
  { limit, offset }: Page,
  { status, ...by }: Served & { status?: StatusFilter } = {},
) {
  const all = id === undefined ? within(range) : within(range, ofSession(id))
  const ofModel = and(all, ...served(by))
  const where = status === undefined ? ofModel : and(ofModel, withStatus(status))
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
      .where(ofModel)
      .groupBy(usage.status)
      .orderBy(usage.status)
      .all(),
    // Not narrowed by the choice of model, so that another one can be chosen.
    models: db.select(modelColumns).from(usage).where(all).groupBy(usage.provider, usage.model).all(),
  }
}

/** One request and what was exchanged for it, which old requests no longer have. */
export function request(db: Db, id: number) {
  const row = db.select().from(usage).where(eq(usage.id, id)).get()
  if (!row) return undefined
  const details = db.select().from(requestDetails).where(eq(requestDetails.usageId, id)).get()
  return { request: row, details: details ?? null }
}
