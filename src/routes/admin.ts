import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import type { Db } from '../db'
import { ConfigError } from '../config/loader'
import { discoverySchema, documentSchema, modelInfoSchema, StaleRevisionError, type ConfigStore } from '../config/store'
import { CatalogError, lookUp, subscriptionModels, type ModelCatalog } from '../config/catalog'
import { DiscoveryError, fetchModels } from '../config/discover'
import { PROVIDERS } from '../config/types'
import type { ModelRegistry } from '../registry/model-registry'
import * as queries from '../usage/queries'
import { performance } from '../usage/performance'
import { subscriptionOf, SUBSCRIPTIONS } from '../subscriptions'
import { priceHistory } from '../usage/cost'
import type { AppStore } from '../apps'
import logger from '../logger'

const time = z.coerce.number().int().nonnegative().optional()
const range = z.object({ from: time, to: time, app: z.coerce.number().int().optional() })
const summaryQuery = range.extend({
  bucket: z.enum(['hour', 'day']).default('day'),
  offsetMinutes: z.coerce.number().int().min(-840).max(840).default(0),
})
const listQuery = range.extend({
  limit: z.coerce.number().int().min(1).max(100).default(10),
  offset: z.coerce.number().int().nonnegative().default(0),
})
const requestsQuery = listQuery.extend({
  status: z.union([z.enum(['ok', 'failed']), z.coerce.number().int().min(100).max(599)]).optional(),
  provider: z.string().optional(),
  model: z.string().optional(),
})
const performanceQuery = summaryQuery.extend({ provider: z.string().optional() })

const breakerSchema = z.strictObject({ provider: z.string(), model: z.string() })

const invalid = (reply: FastifyReply, errors: string[]) =>
  reply.code(400).send({ error: { message: 'Invalid request', errors } })

/** Paths written as in the configuration errors: `providers[0].models[1].name`. */
const issues = (error: z.ZodError) =>
  error.issues.map((i) => {
    const path = i.path.map((part) => (typeof part === 'number' ? `[${part}]` : `.${String(part)}`)).join('')
    return `${path.replace(/^\./, '')}: ${i.message}`
  })

export function registerAdminRoutes(
  app: FastifyInstance,
  db: Db,
  store: ConfigStore,
  registry: ModelRegistry,
  catalog: ModelCatalog,
  apps?: AppStore,
) {
  const query =
    <T>(schema: z.ZodType<T>, handler: (value: T, params: any) => object) =>
    async (request: { query: unknown; params: unknown }, reply: FastifyReply) => {
      const parsed = schema.safeParse(request.query)
      if (!parsed.success) return invalid(reply, issues(parsed.error))
      return handler(parsed.data, request.params)
    }

  app.get(
    '/api/usage/summary',
    query(summaryQuery, (q) => queries.summary(db, q, q.bucket, q.offsetMinutes)),
  )
  app.get(
    '/api/usage/performance',
    query(performanceQuery, (q) => performance(db, q, q.bucket, q.offsetMinutes, q.provider)),
  )
  app.get(
    '/api/usage/sessions',
    query(listQuery, (q) => queries.sessions(db, q, q)),
  )
  app.get(
    '/api/usage/sessions/:id',
    query(range, (q, params) => queries.session(db, params.id, q)),
  )
  app.get(
    '/api/usage/sessions/:id/requests',
    query(requestsQuery, (q, params) => queries.requests(db, params.id, q, q, q)),
  )

  const current = () => ({
    ...store.read(),
    providerTypes: PROVIDERS,
    subscriptions: SUBSCRIPTIONS.map(({ type, label, client }) => ({ type, label, client })),
    status: registry.getStatus(),
  })

  app.get(
    '/api/requests',
    query(requestsQuery, (q) => queries.requests(db, undefined, q, q, q)),
  )
  app.get('/api/requests/:id', async (request, reply) => {
    const found = queries.request(db, Number((request.params as { id: string }).id))
    if (!found) return reply.code(404).send({ error: { message: 'No such request', errors: [] } })
    return found
  })

  app.get('/api/models/metrics', async () => ({ models: queries.modelMetrics(db) }))

  app.get('/api/breakers', async () => ({ status: registry.getStatus() }))
  app.post('/api/breakers/reset', async (request, reply) => {
    const parsed = breakerSchema.safeParse(request.body)
    if (!parsed.success) return invalid(reply, issues(parsed.error))
    registry.resetBreaker(parsed.data.provider, parsed.data.model)
    return { status: registry.getStatus() }
  })

  app.get('/api/config', async () => current())

  if (apps) {
    const appBody = z.strictObject({
      name: z.string().trim().min(1).max(60),
      quotaUsd: z.number().positive().finite(),
      resetDay: z.number().int().min(1).max(28).default(1),
    })
    const idOf = (params: unknown, name = 'id') => Number((params as Record<string, string>)[name])
    const missing = (reply: FastifyReply) => reply.code(404).send({ error: { message: 'No such app', errors: [] } })
    const taken = (err: unknown) => err instanceof Error && /UNIQUE/.test(err.message)

    app.get('/api/apps', async () => ({ apps: apps.list() }))
    app.post('/api/apps', async (request, reply) => {
      const parsed = appBody.safeParse(request.body)
      if (!parsed.success) return invalid(reply, issues(parsed.error))
      try {
        return reply.code(201).send(apps.create(parsed.data))
      } catch (err) {
        if (taken(err)) return invalid(reply, ['name: already used by another app'])
        throw err
      }
    })
    app.patch('/api/apps/:id', async (request, reply) => {
      const parsed = appBody.partial().safeParse(request.body)
      if (!parsed.success) return invalid(reply, issues(parsed.error))
      try {
        return apps.update(idOf(request.params), parsed.data) ?? missing(reply)
      } catch (err) {
        if (taken(err)) return invalid(reply, ['name: already used by another app'])
        throw err
      }
    })
    app.delete('/api/apps/:id', async (request, reply) =>
      apps.remove(idOf(request.params)) ? reply.code(204).send() : missing(reply),
    )
    app.post('/api/apps/:id/keys', async (request, reply) => {
      const parsed = z.strictObject({ label: z.string().trim().min(1).max(60) }).safeParse(request.body)
      if (!parsed.success) return invalid(reply, issues(parsed.error))
      const id = idOf(request.params)
      if (!apps.get(id)) return missing(reply)
      return reply.code(201).send(apps.createKey(id, parsed.data.label))
    })
    app.delete('/api/apps/:id/keys/:keyId', async (request, reply) =>
      apps.revokeKey(idOf(request.params), idOf(request.params, 'keyId'))
        ? reply.code(204).send()
        : reply.code(404).send({ error: { message: 'No such key', errors: [] } }),
    )
  }

  // What `lrclaude` adds to Claude Code's /model menu. Claude models are already there.
  app.get('/api/picker', async () => {
    const { providers, routers } = store.read()
    const models = providers.flatMap((p) =>
      p.models.map((m) => ({ ...m, provider: p.name ?? p.type, ref: `${p.name ?? p.type}:${m.name}` })),
    )
    const own = routers.filter((r) => !r.name.startsWith('claude-'))
    const chains = own.map((r) => ({ model: r.name, label: r.name, description: `chain: ${r.targets.join(' → ')}` }))
    // Single models only when asked for: a long menu is hard to pick from.
    const shown = models.filter((m) => m.listed)
    const alone = shown.map((m) => ({ model: m.ref, label: `${m.name} · ${m.provider}`, description: m.provider }))
    // Several keys of one provider list the same model.
    const options = new Map([...chains, ...alone].map((option) => [option.model, option]))
    // Claude Code takes one window for all of these, so the smallest is the safe one.
    // Only what the menu can reach counts.
    const chained = new Set(own.flatMap((r) => r.targets))
    const windows = models.flatMap((m) =>
      m.contextWindow && (m.listed || chained.has(m.ref)) ? [m.contextWindow] : [],
    )
    return { options: [...options.values()], contextWindow: windows.length > 0 ? Math.min(...windows) : null }
  })

  app.post('/api/providers/models', async (request, reply) => {
    const parsed = discoverySchema.safeParse(request.body)
    if (!parsed.success) return invalid(reply, issues(parsed.error))
    try {
      const subscription = subscriptionOf(parsed.data.type)
      if (subscription) return { models: subscriptionModels(await catalog.read(), subscription) }
      return { models: await fetchModels(store.discoveryTarget(parsed.data)) }
    } catch (err) {
      if (err instanceof ConfigError) return invalid(reply, err.errors)
      if (err instanceof DiscoveryError || err instanceof CatalogError) {
        return reply.code(502).send({ error: { message: err.message, errors: [err.message] } })
      }
      throw err
    }
  })

  app.post('/api/models/info', async (request, reply) => {
    const parsed = modelInfoSchema.safeParse(request.body)
    if (!parsed.success) return invalid(reply, issues(parsed.error))
    try {
      const listed = await catalog.read()
      const found = parsed.data.names.flatMap((name) => {
        const info = lookUp(listed, parsed.data, name)
        return info ? [[name, info] as const] : []
      })
      return { info: Object.fromEntries(found) }
    } catch (err) {
      if (!(err instanceof CatalogError)) throw err
      return reply.code(502).send({ error: { message: err.message, errors: [err.message] } })
    }
  })

  app.put('/api/config', async (request, reply) => {
    const parsed = documentSchema.safeParse(request.body)
    if (!parsed.success) return invalid(reply, issues(parsed.error))
    try {
      store.save(parsed.data)
    } catch (err) {
      if (err instanceof StaleRevisionError) {
        return reply.code(409).send({ error: { message: err.message, errors: [err.message] } })
      }
      if (err instanceof ConfigError) return invalid(reply, err.errors)
      throw err
    }
    registry.load(store.toConfig())
    void priceHistory(db, registry).catch((err) => logger.warn({ error: err.message }, 'Could not price past requests'))
    logger.info('Configuration changed from the dashboard')
    return current()
  })
}
