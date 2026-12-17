import { createHash, randomBytes } from 'crypto'
import { and, eq, gte, isNull, sql } from 'drizzle-orm'
import type { Db } from './db'
import { apiKeys, apps, usage } from './db/schema'

export const KEY_PREFIX = 'phk_'
/** The app `lrclaude` calls the router as. */
export const LRCLAUDE_APP = 'lrclaude'
/** Enough that the launcher never stops a person working; edit it in the dashboard. */
export const LRCLAUDE_QUOTA_USD = 1000

const hashOf = (key: string) => createHash('sha256').update(key).digest('hex')

/** When the period containing `now` began: the latest `resetDay` at midnight UTC that is not in the future. */
export function periodStart(now: number, resetDay: number): number {
  const date = new Date(now)
  const thisMonth = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), resetDay)
  return thisMonth <= now ? thisMonth : Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, resetDay)
}

export function nextReset(now: number, resetDay: number): number {
  const start = new Date(periodStart(now, resetDay))
  return Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, resetDay)
}

export interface Caller {
  appId: number
  keyId: number
}

export interface AppInput {
  name: string
  quotaUsd: number
  resetDay: number
}

export class AppStore {
  constructor(
    private db: Db,
    private now: () => number = Date.now,
  ) {}

  /** Who a key belongs to, or undefined if it is unknown or revoked. */
  find(key: string): Caller | undefined {
    const row = this.db
      .select({ appId: apiKeys.appId, keyId: apiKeys.id })
      .from(apiKeys)
      .where(and(eq(apiKeys.hash, hashOf(key)), isNull(apiKeys.revokedAt)))
      .get()
    return row
  }

  /** What an app has spent in its current period, and what it may. */
  standing(appId: number): { spent: number; quotaUsd: number; since: number } | undefined {
    const app = this.db.select().from(apps).where(eq(apps.id, appId)).get()
    if (!app) return undefined
    const since = periodStart(this.now(), app.resetDay)
    return { quotaUsd: app.quotaUsd, since, spent: this.spent(appId, since) }
  }

  private spent(appId: number, since: number, keyId?: number): number {
    return this.db
      .select({ spent: sql<number>`coalesce(sum(${usage.costUsd}), 0)` })
      .from(usage)
      .where(
        and(
          eq(usage.appId, appId),
          gte(usage.createdAt, since),
          keyId === undefined ? undefined : eq(usage.keyId, keyId),
        ),
      )
      .get()!.spent
  }

  list() {
    const now = this.now()
    return this.db
      .select()
      .from(apps)
      .orderBy(apps.name)
      .all()
      .map((app) => {
        const since = periodStart(now, app.resetDay)
        const keys = this.db
          .select()
          .from(apiKeys)
          .where(eq(apiKeys.appId, app.id))
          .orderBy(apiKeys.id)
          .all()
          .map(({ hash: _hash, ...key }) => ({ ...key, spent: this.spent(app.id, since, key.id) }))
        return { ...app, since, resetsAt: nextReset(now, app.resetDay), spent: this.spent(app.id, since), keys }
      })
  }

  get(id: number) {
    return this.db.select().from(apps).where(eq(apps.id, id)).get()
  }

  create(input: AppInput) {
    return this.db
      .insert(apps)
      .values({ ...input, createdAt: this.now() })
      .returning()
      .get()
  }

  update(id: number, input: Partial<AppInput>) {
    return this.db.update(apps).set(input).where(eq(apps.id, id)).returning().get()
  }

  remove(id: number): boolean {
    return this.db.delete(apps).where(eq(apps.id, id)).run().changes > 0
  }

  /** Makes a key. The only time it can be read. */
  createKey(appId: number, label: string) {
    const key = `${KEY_PREFIX}${randomBytes(24).toString('hex')}`
    const row = this.db
      .insert(apiKeys)
      .values({ appId, label, hash: hashOf(key), prefix: key.slice(0, KEY_PREFIX.length + 4), createdAt: this.now() })
      .returning({ id: apiKeys.id, label: apiKeys.label, prefix: apiKeys.prefix, createdAt: apiKeys.createdAt })
      .get()
    return { ...row, key }
  }

  revokeKey(appId: number, keyId: number): boolean {
    return (
      this.db
        .update(apiKeys)
        .set({ revokedAt: this.now() })
        .where(and(eq(apiKeys.id, keyId), eq(apiKeys.appId, appId), isNull(apiKeys.revokedAt)))
        .run().changes > 0
    )
  }

  /** The key `lrclaude` uses, made once. Returns undefined if `existing` still works. */
  ensureLauncherKey(existing: string | undefined): string | undefined {
    if (existing && this.find(existing)) return undefined
    const app =
      this.db.select().from(apps).where(eq(apps.name, LRCLAUDE_APP)).get() ??
      this.create({ name: LRCLAUDE_APP, quotaUsd: LRCLAUDE_QUOTA_USD, resetDay: 1 })
    return this.createKey(app.id, 'lrclaude').key
  }
}
