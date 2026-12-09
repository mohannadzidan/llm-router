import { asc, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../db'
import { meta, models, providers, routers, routerTargets } from '../db/schema'
import { keyPreview, type SecretBox } from '../db/secrets'
import logger from '../logger'
import { ConfigError, readConfigFiles, validateConfig } from './loader'
import type { Config, ProviderEntry, ProviderName } from './types'

/** Environment variables the dashboard may point a provider at. */
const KEY_VARIABLE = /^\$\{(?!GATEWAY_KEY\})[A-Za-z_]\w*_(KEY|TOKEN)(_\d+)?\}$/

const optionalText = z.string().min(1).nullish()

/** What the dashboard sends: the whole configuration, replacing the stored one. */
export const documentSchema = z.strictObject({
  revision: z.number().int(),
  providers: z.array(
    z.strictObject({
      id: z.number().int().nullish(),
      type: z.string(),
      name: optionalText,
      baseUrl: optionalText,
      auth: optionalText,
      /** A new key or `${NAME}` reference; leave out to keep the stored one. */
      apiKey: optionalText,
      models: z.array(
        z.strictObject({
          name: z.string().min(1),
          upstreamName: optionalText,
          maxOutputTokens: z.number().int().positive().nullish(),
          reasoningEffort: optionalText,
        }),
      ),
    }),
  ),
  routers: z.array(z.strictObject({ name: z.string(), targets: z.array(z.string()) })),
})

export type ConfigDocument = z.infer<typeof documentSchema>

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
  /** The key as it would be written in YAML: literal or reference. */
  key: string
  models: Array<{
    name: string
    upstreamName: string | null
    maxOutputTokens: number | null
    reasoningEffort: string | null
  }>
}

const UNREADABLE_KEY = 'unreadable-key'
const isReference = (value: string) => value.startsWith('${')

/** The shape `providers.yaml` uses, so that both are validated by one schema. */
function toRaw(entry: Stored) {
  const modelMap = Object.fromEntries(entry.models.filter((m) => m.upstreamName).map((m) => [m.name, m.upstreamName]))
  return {
    provider: entry.type,
    api_key: entry.key,
    models: entry.models.map((m) => m.name),
    ...(entry.name && { name: entry.name }),
    ...(entry.baseUrl && { base_url: entry.baseUrl }),
    ...(entry.auth && { auth: entry.auth }),
    ...(Object.keys(modelMap).length > 0 && { model_map: modelMap }),
  }
}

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
      .map((row) => ({ ...row, models: modelRows.filter((m) => m.providerId === row.id) }))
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

  private storedKey(row: { keyReference: string | null; keyEncrypted: string | null }): string | undefined {
    return row.keyReference ?? (row.keyEncrypted === null ? undefined : this.secrets.open(row.keyEncrypted))
  }

  /** Imports the YAML files the first time the database is used. */
  importOnce(rootDir: string): void {
    if (this.metaValue('imported')) return
    const errors: string[] = []
    const raw = readConfigFiles(rootDir, errors)
    // Validate before storing anything; this also rejects unknown settings.
    validateConfig(raw.providers, raw.routers, this.env, errors)

    const entries = (raw.providers as Array<Record<string, any>>).map((p): Stored => ({
      type: p.provider,
      name: p.name ?? null,
      baseUrl: p.base_url ?? null,
      auth: p.auth ?? null,
      key: p.api_key,
      models: (p.models as string[]).map((name) => ({
        name,
        upstreamName: p.model_map?.[name] ?? null,
        maxOutputTokens: p.max_output_tokens ?? null,
        reasoningEffort: p.reasoning_effort ?? null,
      })),
    }))
    const chains = (raw.routers as Array<{ name: string; models: string[] }>).map((r) => ({
      name: r.name,
      targets: r.models,
    }))

    this.db.transaction(() => {
      this.write(entries, chains)
      this.db.insert(meta).values({ key: 'imported', value: new Date().toISOString() }).run()
    })
    if (entries.length > 0) {
      logger.info('Imported providers.yaml and routers.yaml into the database. The files are no longer read.')
    }
  }

  /** The configuration to route with. */
  toConfig(): Config {
    const rows = this.rows()
    const raw = rows.map((row) => {
      const key = this.storedKey(row)
      if (key === undefined) {
        logger.warn({ provider: row.name ?? row.type }, 'Stored key cannot be decrypted: enter it again')
      }
      return toRaw({ ...row, key: key ?? UNREADABLE_KEY })
    })
    const config = validateConfig(
      raw,
      this.chains().map((c) => ({ name: c.name, models: c.targets })),
      this.env,
    )
    config.providers.forEach((entry: ProviderEntry, i) => {
      entry.model_settings = Object.fromEntries(
        rows[i].models.map((m) => [
          m.name,
          {
            ...(m.maxOutputTokens !== null && { max_output_tokens: m.maxOutputTokens }),
            ...(m.reasoningEffort !== null && { reasoning_effort: m.reasoningEffort }),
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
        keyReference: row.keyReference,
        keyPreview: row.keyReference ? keyPreview(this.env[row.keyReference.slice(2, -1)] ?? '') : row.keyPreview,
        keyReadable: this.storedKey(row) !== undefined,
        models: row.models.map((m) => ({
          name: m.name,
          upstreamName: m.upstreamName,
          maxOutputTokens: m.maxOutputTokens,
          reasoningEffort: m.reasoningEffort,
        })),
      })),
      routers: this.chains(),
    }
  }

  /** Replaces the configuration, or throws and leaves it as it was. */
  save(document: ConfigDocument): void {
    if (document.revision !== this.revision()) throw new StaleRevisionError()

    const current = new Map(this.rows().map((row) => [row.id, row]))
    const errors: string[] = []

    const entries = document.providers.map((p, i): Stored => {
      const existing = p.id ? current.get(p.id) : undefined
      const label = `providers[${i}]`
      let key = p.apiKey ?? undefined

      if (key !== undefined) {
        if (isReference(key) && !KEY_VARIABLE.test(key)) {
          errors.push(`${label}: a reference must name a variable ending in _KEY or _TOKEN`)
        }
      } else if (existing) {
        // Otherwise a changed address would receive a key its owner meant for another.
        if ((p.baseUrl ?? null) !== existing.baseUrl || p.type !== existing.type) {
          errors.push(`${label}: enter the key again to change the type or base URL`)
        }
        key = this.storedKey(existing)
      }
      if (key === undefined) errors.push(`${label}: a key is required`)
      if (p.baseUrl && isReference(p.baseUrl) && p.baseUrl !== existing?.baseUrl) {
        errors.push(`${label}: enter the base URL itself, not a reference`)
      }

      if (p.type !== 'openai' && p.models.some((m) => m.reasoningEffort)) {
        errors.push(`${label}: reasoning effort is only valid for the openai provider`)
      }
      const names = p.models.map((m) => m.name)
      if (new Set(names).size !== names.length) errors.push(`${label}: a model is listed twice`)

      return {
        type: p.type,
        name: p.name ?? null,
        baseUrl: p.baseUrl ?? null,
        auth: p.auth ?? null,
        key: key ?? '',
        models: p.models.map((m) => ({
          name: m.name,
          upstreamName: m.upstreamName ?? null,
          maxOutputTokens: m.maxOutputTokens ?? null,
          reasoningEffort: m.reasoningEffort ?? null,
        })),
      }
    })

    document.routers.forEach((r, i) => {
      if (r.targets.length === 0) errors.push(`routers[${i}]: add at least one model`)
    })
    if (errors.length > 0) throw new ConfigError(errors)

    validateConfig(
      entries.map(toRaw),
      document.routers.map((r) => ({ name: r.name, models: r.targets })),
      this.env,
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
          keyEncrypted: reference ? null : this.secrets.seal(entry.key),
          keyReference: reference ? entry.key : null,
          keyPreview: reference ? null : keyPreview(entry.key),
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
