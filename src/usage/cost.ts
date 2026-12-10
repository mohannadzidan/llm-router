import { and, eq, isNull, or, sql } from 'drizzle-orm'
import type { Db } from '../db'
import { usage } from '../db/schema'
import type { Price } from '../config/types'
import type { ModelRegistry } from '../registry/model-registry'
import type { Tokens } from './recorder'

const MILLION = 1_000_000

/** Estimated cost in US dollars. Cached tokens without their own price count as input. */
export function costOf(price: Price, tokens: Tokens): number {
  return (
    (tokens.input * price.input +
      tokens.output * price.output +
      tokens.cacheRead * (price.cacheRead ?? price.input) +
      tokens.cacheWrite * (price.cacheWrite ?? price.input)) /
    MILLION
  )
}

/**
 * Prices requests made before their model had a price. Those already priced keep theirs;
 * zero counts as none, so that a real price can replace a free or unknown one.
 */
export function fillCosts(db: Db, provider: string, model: string, price: Price): void {
  db.update(usage)
    .set({
      costUsd: sql`(${usage.inputTokens} * ${price.input} + ${usage.outputTokens} * ${price.output} + ${usage.cacheReadTokens} * ${price.cacheRead ?? price.input} + ${usage.cacheWriteTokens} * ${price.cacheWrite ?? price.input}) / 1000000.0`,
    })
    .where(and(or(isNull(usage.costUsd), eq(usage.costUsd, 0)), eq(usage.provider, provider), eq(usage.model, model)))
    .run()
}

/** Prices what was recorded without a price. Waits for the catalog, if there is one. */
export async function priceHistory(db: Db, registry: ModelRegistry): Promise<void> {
  const tokens = sql`${usage.inputTokens} + ${usage.outputTokens} + ${usage.cacheReadTokens} + ${usage.cacheWriteTokens}`
  // Nothing was used, so nothing was spent, whatever the price.
  db.update(usage)
    .set({ costUsd: 0 })
    .where(and(isNull(usage.costUsd), sql`${tokens} = 0`))
    .run()

  await registry.catalog?.read().catch(() => {})
  const unpriced = db
    .selectDistinct({ provider: usage.provider, model: usage.model })
    .from(usage)
    .where(and(or(isNull(usage.costUsd), eq(usage.costUsd, 0)), sql`${tokens} > 0`))
    .all()
  for (const { provider, model } of unpriced) {
    const price = registry.priceForRecorded(provider, model)
    if (price) fillCosts(db, provider, model, price)
  }
}
