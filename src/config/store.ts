import { asc, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../db'
import { meta, models, providers, routers, routerTargets } from '../db/schema'
import { keyPreview, type SecretBox } from '../db/secrets'
import logger from '../logger'
import { DEFAULT_POLICIES, policyList, type Policy } from '../health/policies'
import { ConfigError, readConfigFiles, retireConfigFiles, validateConfig } from './loader'
import { type Price, PROVIDERS, type Config, type ProviderEntry, type ProviderName } from './types'
import { sameDestination, type DiscoveryTarget } from './discover'
import { subscriptionOf, SUBSCRIPTIONS } from '../subscriptions'

/** Environment variables the dashboard may point a provider at. */
const KEY_VARIABLE = /^\$\{(?!GATEWAY_KEY\})[A-Za-z_]\w*_(KEY|TOKEN)(_\d+)?\}$/

const optionalText = z.string().min(1).nullish()

/** What the dashboard sends: the whole configuration, replacing the stored one. */
const headerList = z.array(z.strictObject({ name: z.string(), value: z.string() }))

type Header = z.infer<typeof headerList>[number]

const toRecord = (headers: Header[]) => Object.fromEntries(headers.map((h) => [h.name, h.value]))

/** A record cannot hold a name twice, so this has to be seen in the list. */
const repeatsAName = (headers: Header[]) => new Set(headers.map((h) => h.name.toLowerCase())).size !== headers.length

export const documentSchema = z.strictObject({
  revision: z.number().int(),
  providers: z.array(
    z.strictObject({
      id: z.number().int().nullish(),
      type: z.string(),
      name: optionalText,
      baseUrl: optionalText,
      auth: optionalText,
      forwardClientHeaders: z.boolean().nullish(),
      marketPricing: z.boolean().nullish(),
      /** Left out keeps the defaults; an empty list pauses only for rate limits and broken setups. */
      policies: policyList.nullish(),
      headers: headerList.nullish(),
      /** A new key or `${NAME}` reference; leave out to keep the stored one. */
      apiKey: optionalText,
      models: z.array(
        z.strictObject({
          name: z.string().min(1, 'enter a model name'),
          upstreamName: optionalText,
          maxOutputTokens: z.number().int().positive().nullish(),
          reasoningEffort: optionalText,
          contextWindow: z.number().int().positive().nullish(),
          price: z
            .strictObject({
              input: z.number().nonnegative(),
              output: z.number().nonnegative(),
              cacheRead: z.number().nonnegative().nullish(),
              cacheWrite: z.number().nonnegative().nullish(),
            })
            .nullish(),
          listed: z.boolean().nullish(),
          policies: policyList.nullish(),
        }),
      ),
    }),
  ),
  routers: z.array(z.strictObject({ name: z.string(), targets: z.array(z.string()) })),
})

export type ConfigDocument = z.infer<typeof documentSchema>

/** The provider being edited, saved or not, whose models are to be listed. */
export const discoverySchema = z.strictObject({
  id: z.number().int().nullish(),
  type: z.enum(PROVIDERS),
  baseUrl: optionalText,
  auth: optionalText,
  apiKey: optionalText,
  headers: headerList.nullish(),
})

export const modelInfoSchema = z.strictObject({
  type: z.enum(PROVIDERS),
  baseUrl: optionalText,
  names: z.array(z.string().min(1).max(200)).min(1).max(2000),
})

export class StaleRevisionError extends Error {
  constructor() {
    super('The configuration changed since you loaded it. Reload and try again.')
  }
}

/** A stored provider before its key and URL references are resolved. */
interface Stored {
  type: string
  name: string | null
  baseUrl: string | null
  auth: string | null
  forwardClientHeaders: boolean
  marketPricing: boolean
  policies: Policy[]
  headers: Header[]
  /** The key as it would be written in YAML: literal or reference. */
  key: string
  models: Array<{
    name: string
    upstreamName: string | null
    maxOutputTokens: number | null
    reasoningEffort: string | null
    contextWindow: number | null
    price: Price | null
    listed: boolean
    policies: Policy[] | null
  }>
}

const UNREADABLE_KEY = 'unreadable-key'
const isReference = (value: string) => value.startsWith('${')

/** The shape `providers.yaml` uses, so that both are validated by one schema. */
function toRaw(entry: Stored) {
  const modelMap = Object.fromEntries(entry.models.filter((m) => m.upstreamName).map((m) => [m.name, m.upstreamName]))
  return {
    provider: entry.type,
    ...(entry.key && { api_key: entry.key }),
    models: entry.models.map((m) => m.name),
    ...(entry.name && { name: entry.name }),
    ...(entry.baseUrl && { base_url: entry.baseUrl }),
    ...(entry.auth && { auth: entry.auth }),
    ...(entry.forwardClientHeaders && { forward_client_headers: true }),
    ...(entry.marketPricing && { market_pricing: true }),
    ...(entry.headers.length > 0 && { headers: toRecord(entry.headers) }),
    ...(Object.keys(modelMap).length > 0 && { model_map: modelMap }),
  }
}

/** A subscription has no connection of its own to configure, whatever was sent for one. */
const withoutConnection = (entry: Stored): Stored => ({
  ...entry,
  name: null,
  baseUrl: null,
  auth: null,
  forwardClientHeaders: false,
  headers: [],
  key: '',
  models: entry.models.map((m) => ({ ...m, maxOutputTokens: null, reasoningEffort: null, listed: false })),
})

export class ConfigStore {
  constructor(
    private readonly db: Db,
    private readonly secrets: SecretBox,
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {}

  private metaValue(key: string) {
    return this.db.select().from(meta).where(eq(meta.key, key)).get()?.value
  }

  private revision() {
    return Number(this.metaValue('revision') ?? 0)
  }

  private rows() {
    const modelRows = this.db.select().from(models).orderBy(asc(models.position)).all()
    return this.db
      .select()
      .from(providers)
      .orderBy(asc(providers.position))
      .all()
      .map((row) => ({
        ...row,
        headers: this.storedHeaders(row.headersEncrypted),
        models: modelRows.filter((m) => m.providerId === row.id),
      }))
  }

  private chains() {
    const targets = this.db.select().from(routerTargets).orderBy(asc(routerTargets.position)).all()
    return this.db
      .select()
      .from(routers)
      .orderBy(asc(routers.position))
      .all()
      .map((r) => ({ name: r.name, targets: targets.filter((t) => t.routerId === r.id).map((t) => t.ref) }))
  }

  private storedHeaders(sealed: string | null): Header[] {
    if (sealed === null) return []
    const plain = this.secrets.open(sealed)
    if (plain !== undefined) return headerList.parse(JSON.parse(plain))
    logger.warn('Stored headers cannot be decrypted: enter them again')
    return []
  }

  private storedKey(row: { keyReference: string | null; keyEncrypted: string | null }): string | undefined {
    return row.keyReference ?? (row.keyEncrypted === null ? undefined : this.secrets.open(row.keyEncrypted))
  }

  /**
   * Imports the YAML files the first time they are found, unless the dashboard has
   * already been used. Imported files are marked as no longer read.
   */
  importOnce(rootDir: string): void {
    if (this.metaValue('imported')) return retireConfigFiles(rootDir)
    if (this.revision() > 0) return
    const errors: string[] = []
    const raw = readConfigFiles(rootDir, errors)
    // Validate before storing anything; this also rejects unknown settings.
    validateConfig(raw.providers, raw.routers, this.env, errors)

    const entries = (raw.providers as Array<Record<string, any>>).map((p): Stored => ({
      type: p.provider,
      name: p.name ?? null,
      baseUrl: p.base_url ?? null,
      auth: p.auth ?? null,
      forwardClientHeaders: p.forward_client_headers ?? false,
      marketPricing: p.market_pricing ?? false,
      policies: DEFAULT_POLICIES,
      headers: Object.entries<string>(p.headers ?? {}).map(([name, value]) => ({ name, value })),
      key: p.api_key ?? '',
      models: (p.models as string[]).map((name) => ({
        name,
        upstreamName: p.model_map?.[name] ?? null,
        maxOutputTokens: p.max_output_tokens ?? null,
        reasoningEffort: p.reasoning_effort ?? null,
        contextWindow: null,
        price: null,
        listed: false,
        policies: null,
      })),
    }))
    const chains = (raw.routers as Array<{ name: string; models: string[] }>).map((r) => ({
      name: r.name,
      targets: r.models,
    }))

    if (entries.length === 0 && chains.length === 0) return

    this.db.transaction(() => {
      this.write(entries, chains)
      this.db.insert(meta).values({ key: 'imported', value: new Date().toISOString() }).run()
    })
    logger.info('Imported providers.yaml and routers.yaml into the database. The files are no longer read.')
    retireConfigFiles(rootDir)
  }

  /** The configuration to route with. */
  toConfig(): Config {
    const rows = this.rows()
    const raw = rows.map((row) => {
      const key = this.storedKey(row)
      if (key === undefined && !subscriptionOf(row.type)) {
        logger.warn({ provider: row.name ?? row.type }, 'Stored key cannot be decrypted: enter it again')
      }
      return toRaw({ ...row, key: subscriptionOf(row.type) ? '' : (key ?? UNREADABLE_KEY) })
    })
    const config = validateConfig(
      raw,
      this.chains().map((c) => ({ name: c.name, models: c.targets })),
      this.env,
      [],
      0,
    )
    config.providers.forEach((entry: ProviderEntry, i) => {
      entry.policies = rows[i].policies
      entry.model_settings = Object.fromEntries(
        rows[i].models.map((m) => [
          m.name,
          {
            ...(m.maxOutputTokens !== null && { max_output_tokens: m.maxOutputTokens }),
            ...(m.reasoningEffort !== null && { reasoning_effort: m.reasoningEffort }),
            ...(m.listed && { listed: true }),
            ...(m.price && { price: m.price }),
            ...(m.policies && { policies: m.policies }),
            ...(m.contextWindow !== null && { context_window: m.contextWindow }),
          },
        ]),
      )
    })
    return config
  }

  /** The configuration as the dashboard may see it: no keys. */
  read() {
    return {
      revision: this.revision(),
      providers: this.rows().map((row) => ({
        id: row.id,
        type: row.type as ProviderName,
        name: row.name,
        baseUrl: row.baseUrl,
        auth: row.auth,
        forwardClientHeaders: row.forwardClientHeaders,
        marketPricing: row.marketPricing,
        policies: row.policies,
        headers: row.headers,
        keyReference: row.keyReference,
        keyPreview: row.keyReference ? keyPreview(this.env[row.keyReference.slice(2, -1)] ?? '') : row.keyPreview,
        keyReadable: Boolean(subscriptionOf(row.type)) || this.storedKey(row) !== undefined,
        models: row.models.map((m) => ({
          name: m.name,
          upstreamName: m.upstreamName,
          maxOutputTokens: m.maxOutputTokens,
          reasoningEffort: m.reasoningEffort,
          contextWindow: m.contextWindow,
          price: m.price,
          listed: m.listed,
          policies: m.policies ?? [],
        })),
      })),
      routers: this.chains(),
    }
  }

  /** What to call to list a provider's models. A stored key only goes to the address it was saved for. */
  discoveryTarget(input: z.infer<typeof discoverySchema>): DiscoveryTarget {
    const existing = input.id ? this.rows().find((row) => row.id === input.id) : undefined
    const fail = (message: string): never => {
      throw new ConfigError([message])
    }

    let key = input.apiKey ?? undefined
    if (key !== undefined && isReference(key)) {
      if (!KEY_VARIABLE.test(key)) fail('A reference must name a variable ending in _KEY or _TOKEN')
    } else if (key === undefined) {
      if (!existing) fail('Enter the key first')
      if (!sameDestination(existing!, input)) fail('Enter the key again to fetch from a different host')
      key = this.storedKey(existing!)
    }
    if (key && isReference(key)) key = this.env[key.slice(2, -1)]
    if (!key) fail('The key is not available')

    if (input.type === 'anthropic-compatible' && !input.baseUrl) fail('Enter the base URL first')
    if (input.baseUrl && !/^https?:\/\//.test(input.baseUrl)) fail('The base URL must start with http:// or https://')

    const headers = toRecord(input.headers ?? existing?.headers ?? [])
    return { type: input.type, baseUrl: input.baseUrl ?? undefined, auth: input.auth ?? undefined, key: key!, headers }
  }

  /** Replaces the configuration, or throws and leaves it as it was. */
  save(document: ConfigDocument): void {
    if (document.revision !== this.revision()) throw new StaleRevisionError()

    const current = new Map(this.rows().map((row) => [row.id, row]))
    const errors: string[] = []

    const entries = document.providers.map((p, i): Stored => {
      const existing = p.id ? current.get(p.id) : undefined
      const label = `providers[${i}]`
      const subscription = subscriptionOf(p.type)
      let key = subscription ? undefined : (p.apiKey ?? undefined)

      if (key !== undefined) {
        if (isReference(key) && !KEY_VARIABLE.test(key)) {
          errors.push(`${label}: a reference must name a variable ending in _KEY or _TOKEN`)
        }
      } else if (existing && !subscription) {
        // Otherwise a different server would receive a key its owner meant for another.
        if (!sameDestination(existing, p)) errors.push(`${label}: enter the key again to send it to a different host`)
        key = this.storedKey(existing)
      }
      if (key === undefined && !subscription) errors.push(`${label}: a key is required`)
      if (p.baseUrl && isReference(p.baseUrl) && p.baseUrl !== existing?.baseUrl) {
        errors.push(`${label}: enter the base URL itself, not a reference`)
      }

      if (repeatsAName(p.headers ?? [])) errors.push(`${label}: a header is listed twice`)

      if (p.type !== 'openai' && p.models.some((m) => m.reasoningEffort)) {
        errors.push(`${label}: reasoning effort is only valid for the openai provider`)
      }
      const names = p.models.map((m) => m.name)
      if (new Set(names).size !== names.length) errors.push(`${label}: a model is listed twice`)

      const entry: Stored = {
        type: p.type,
        name: p.name ?? null,
        baseUrl: p.baseUrl ?? null,
        auth: p.auth ?? null,
        forwardClientHeaders: p.forwardClientHeaders ?? false,
        marketPricing: p.marketPricing ?? false,
        policies: p.policies ?? DEFAULT_POLICIES,
        headers: p.headers ?? [],
        key: key ?? '',
        models: p.models.map((m) => ({
          name: m.name,
          upstreamName: m.upstreamName ?? null,
          maxOutputTokens: m.maxOutputTokens ?? null,
          reasoningEffort: m.reasoningEffort ?? null,
          contextWindow: m.contextWindow ?? null,
          price: m.price ?? null,
          listed: m.listed ?? false,
          policies: m.policies?.length ? m.policies : null,
        })),
      }
      return subscription ? withoutConnection(entry) : entry
    })

    for (const { type, label } of SUBSCRIPTIONS) {
      // There is one login per app, so a second entry would be the same one again.
      if (entries.filter((e) => e.type === type).length > 1) errors.push(`${label} is already added`)
    }

    // Chains name a provider by this, so two different services must not share it.
    const addresses = new Map<string, string>()
    for (const entry of entries) {
      const reference = entry.name ?? entry.type
      const address = `${entry.type} ${entry.baseUrl ?? ''}`
      if ((addresses.get(reference) ?? address) !== address) {
        errors.push(`Two different providers are called "${reference}". Give one of them another name.`)
      }
      addresses.set(reference, address)
    }

    document.routers.forEach((r, i) => {
      if (r.targets.length === 0) errors.push(`routers[${i}]: add at least one model`)
    })
    if (errors.length > 0) throw new ConfigError(errors)

    validateConfig(
      entries.map(toRaw),
      document.routers.map((r) => ({ name: r.name, models: r.targets })),
      this.env,
      [],
      0,
    )

    this.db.transaction(() => this.write(entries, document.routers))
  }

  private write(entries: Stored[], chains: Array<{ name: string; targets: string[] }>): void {
    const next = this.revision() + 1
    this.db.delete(providers).run()
    this.db.delete(routers).run()

    entries.forEach((entry, position) => {
      const reference = isReference(entry.key)
      const { id } = this.db
        .insert(providers)
        .values({
          position,
          type: entry.type,
          name: entry.name,
          baseUrl: entry.baseUrl,
          auth: entry.auth,
          forwardClientHeaders: entry.forwardClientHeaders,
          marketPricing: entry.marketPricing,
          policies: entry.policies,
          headersEncrypted: entry.headers.length > 0 ? this.secrets.seal(JSON.stringify(entry.headers)) : null,
          keyEncrypted: reference || !entry.key ? null : this.secrets.seal(entry.key),
          keyReference: reference ? entry.key : null,
          keyPreview: reference || !entry.key ? null : keyPreview(entry.key),
        })
        .returning({ id: providers.id })
        .get()
      entry.models.forEach((model, i) => {
        this.db
          .insert(models)
          .values({ providerId: id, position: i, ...model })
          .run()
      })
    })

    chains.forEach((chain, position) => {
      const { id } = this.db.insert(routers).values({ position, name: chain.name }).returning({ id: routers.id }).get()
      chain.targets.forEach((ref, i) => {
        this.db.insert(routerTargets).values({ routerId: id, position: i, ref }).run()
      })
    })

    this.db
      .insert(meta)
      .values({ key: 'revision', value: String(next) })
      .onConflictDoUpdate({ target: meta.key, set: { value: String(next) } })
      .run()
  }
}
