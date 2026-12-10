import fs from 'fs'
import logger from '../logger'
import { subscriptionOf, type SubscriptionAdapter } from '../subscriptions'
import { DEFAULT_URLS } from './discover'
import type { Price, ProviderName } from './types'

export const CATALOG_URL = 'https://models.dev/api.json'

export interface ModelInfo {
  /** What the catalog calls it, such as `GLM-5.3-Flash`. */
  name: string | null
  contextWindow: number | null
  maxOutputTokens: number | null
  /** List price; some providers' free tiers are listed as zero. */
  price: Price | null
  /** What it costs where it is paid for, whoever hosts it. */
  market: { price: Price; source: string } | null
  /** Reasoning efforts the model is listed as accepting. */
  efforts: string[]
  /** Whose listing this is: the provider's own, or another that serves a model of this name. */
  source: string
  exact: boolean
}

interface Listed {
  name?: string
  limit?: { context?: number; output?: number }
  cost?: { input?: number; output?: number; cache_read?: number; cache_write?: number }
  reasoning_options?: { type: string; values?: unknown[] }[]
}
export type Catalog = Record<string, { name?: string; api?: string; models?: Record<string, Listed> }>

/** Hosts of the providers whose catalog entries give no address. */
const HOSTS: Record<string, string> = {
  'api.openai.com': 'openai',
  'api.anthropic.com': 'anthropic',
  'generativelanguage.googleapis.com': 'google',
  'api.groq.com': 'groq',
  'api.together.xyz': 'togetherai',
}
/** The makers of models, believed over resellers for a model asked about by a proxy. */
const MAKERS = ['openai', 'anthropic', 'google', 'mistral', 'deepseek', 'xai', 'zhipuai', 'moonshotai', 'alibaba']

const hostOf = (url?: string) => (url && URL.canParse(url) ? new URL(url).hostname : undefined)

/** The models a subscription's catalog entry lists, which is the nearest to asking it. */
export const subscriptionModels = (catalog: Catalog, { catalogProvider, claims }: SubscriptionAdapter) =>
  Object.keys(catalog[catalogProvider]?.models ?? {})
    .filter(claims)
    .toSorted()

function priceIn({ cost }: Listed): Price | null {
  if (cost?.input === undefined || cost.output === undefined) return null
  return {
    input: cost.input,
    output: cost.output,
    cacheRead: cost.cache_read ?? null,
    cacheWrite: cost.cache_write ?? null,
  }
}

/** The part of an ID that is the model, without who hosts it. */
const bare = (id: string) => id.slice(id.lastIndexOf('/') + 1)

/** Every listing of a model of this name, by whichever provider. */
const listingsOf = (catalog: Catalog, model: string) =>
  Object.keys(catalog).flatMap((id) =>
    Object.entries(catalog[id].models ?? {})
      .filter(([key]) => key === model || bare(key) === bare(model))
      .map(([, listed]) => ({ id, listed })),
  )

/**
 * What the model costs where it is paid for: its maker's price, else the one most other
 * hosts ask, the lower on a tie. Free listings are not counted.
 */
export function marketPrice(catalog: Catalog, model: string): { price: Price; source: string } | null {
  const paid = listingsOf(catalog, model).flatMap(({ id, listed }) => {
    const price = priceIn(listed)
    return price && price.input + price.output > 0 ? [{ id, price }] : []
  })
  const votes = new Map<string, number>()
  const key = ({ price }: { price: Price }) => `${price.input}/${price.output}`
  for (const p of paid) votes.set(key(p), (votes.get(key(p)) ?? 0) + 1)
  const best =
    paid.find((p) => MAKERS.includes(p.id)) ??
    paid.toSorted((a, b) => votes.get(key(b))! - votes.get(key(a))! || a.price.input - b.price.input)[0]
  return best ? { price: best.price, source: catalog[best.id].name ?? best.id } : null
}

export function lookUp(
  catalog: Catalog,
  provider: { type: ProviderName; baseUrl?: string | null },
  model: string,
): ModelInfo | null {
  const subscription = subscriptionOf(provider.type)
  const host = hostOf(provider.baseUrl ?? DEFAULT_URLS[provider.type])
  const own =
    subscription?.catalogProvider ||
    (host && HOSTS[host]) ||
    Object.keys(catalog).find((id) => host !== undefined && hostOf(catalog[id].api) === host)

  const info = (id: string, listed: Listed, exact: boolean): ModelInfo => ({
    name: listed.name ?? null,
    contextWindow: listed.limit?.context || null,
    maxOutputTokens: listed.limit?.output || null,
    price: priceIn(listed),
    market: marketPrice(catalog, model),
    efforts: (listed.reasoning_options?.find((o) => o.type === 'effort')?.values ?? []).filter(
      (v): v is string => typeof v === 'string',
    ),
    source: catalog[id].name ?? id,
    exact,
  })

  const listedByOwn = own ? catalog[own]?.models?.[model] : undefined
  if (listedByOwn) return info(own!, listedByOwn, true)

  const maker = MAKERS.find((id) => catalog[id]?.models?.[model])
  if (maker) return info(maker, catalog[maker].models![model], false)

  // Resellers disagree, often by cutting a limit down. Take what most of them say, then the smaller.
  const found = listingsOf(catalog, model)
  const votes = new Map<number, number>()
  for (const { listed } of found) {
    const size = listed.limit?.context
    if (size) votes.set(size, (votes.get(size) ?? 0) + 1)
  }
  const [common] = [...votes].toSorted((a, b) => b[1] - a[1] || a[0] - b[0])
  const best = found.find((f) => f.listed.limit?.context === common?.[0])
  return best ? info(best.id, best.listed, false) : null
}

const FRESH_MS = 24 * 3_600_000
/** After a failed download, how long the old copy is used before trying again. */
const RETRY_MS = 5 * 60_000

export class CatalogError extends Error {}

/**
 * The public catalog. Downloaded when first needed and again once a day old, kept on disk
 * across restarts, and the old copy is used while a download fails. Nothing about this
 * router is sent.
 */
export class ModelCatalog {
  private data?: Catalog
  private at = 0
  private failedAt = 0
  private pending?: Promise<Catalog>
  private loaded = false

  constructor(
    private readonly url: string = CATALOG_URL,
    private readonly file?: string,
  ) {}

  /** What is at hand now, for callers that cannot wait. Fetches in the background when old. */
  peek(): Catalog | undefined {
    this.load()
    if (!this.isFresh()) void this.read().catch(() => {})
    return this.data
  }

  async read(): Promise<Catalog> {
    this.load()
    if (this.data && (this.isFresh() || Date.now() - this.failedAt < RETRY_MS)) return this.data
    this.pending ??= this.download().finally(() => (this.pending = undefined))
    return this.pending
  }

  private isFresh() {
    return Date.now() - this.at < FRESH_MS
  }

  private load() {
    if (this.loaded || !this.file) return
    this.loaded = true
    try {
      const at = fs.statSync(this.file).mtimeMs
      this.data = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Catalog
      this.at = at
    } catch {
      // No copy yet, or an unreadable one: it is downloaded again.
    }
  }

  private async download(): Promise<Catalog> {
    try {
      const response = await fetch(this.url, { signal: AbortSignal.timeout(20_000) })
      if (!response.ok) throw new Error(String(response.status))
      this.data = (await response.json()) as Catalog
      this.at = Date.now()
    } catch {
      this.failedAt = Date.now()
      if (this.data) return this.data
      throw new CatalogError(`Could not read the model catalog at ${new URL(this.url).host}`)
    }
    this.store()
    return this.data
  }

  private store() {
    if (!this.file) return
    try {
      // Renamed into place, so that a half-written copy is never read.
      fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.data))
      fs.renameSync(`${this.file}.tmp`, this.file)
    } catch (err) {
      logger.warn({ error: (err as Error).message }, 'Could not cache the model catalog')
    }
  }
}
