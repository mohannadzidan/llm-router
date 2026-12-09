import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import type { Db } from '../db'
import { ConfigError } from '../config/loader'
import { discoverySchema, documentSchema, StaleRevisionError, type ConfigStore } from '../config/store'
import { DiscoveryError, fetchModels } from '../config/discover'
import { PROVIDERS } from '../config/types'
import type { ModelRegistry } from '../registry/model-registry'
import * as queries from '../usage/queries'
import logger from '../logger'

const time = z.coerce.number().int().nonnegative().optional()
const range = z.object({ from: time, to: time })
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
})

const invalid = (reply: FastifyReply, errors: string[]) =>
  reply.code(400).send({ error: { message: 'Invalid request', errors } })

/** Paths written as in the configuration errors: `providers[0].models[1].name`. */
const issues = (error: z.ZodError) =>
  error.issues.map((i) => {
    const path = i.path.map((part) => (typeof part === 'number' ? `[${part}]` : `.${String(part)}`)).join('')
    return `${path.replace(/^\./, '')}: ${i.message}`
  })

export function registerAdminRoutes(app: FastifyInstance, db: Db, store: ConfigStore, registry: ModelRegistry) {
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
    '/api/usage/sessions',
    query(listQuery, (q) => queries.sessions(db, q, q)),
  )
  app.get(
    '/api/usage/sessions/:id',
    query(range, (q, params) => queries.session(db, params.id, q)),
  )
  app.get(
    '/api/usage/sessions/:id/requests',
    query(requestsQuery, (q, params) => queries.requests(db, params.id, q, q, q.status)),
  )

  const current = () => ({
    ...store.read(),
    providerTypes: PROVIDERS,
    status: registry.getStatus(),
  })

  app.get('/api/config', async () => current())

  // What `lrclaude` adds to Claude Code's /model menu. Claude models are already there.
  app.get('/api/picker', async () => {
    const { providers, routers } = store.read()
    const models = providers.flatMap((p) =>
      p.models.map((m) => ({ ...m, provider: p.name ?? p.type, ref: `${p.name ?? p.type}:${m.name}` })),
    )
    const listed = routers.filter((r) => !r.name.startsWith('claude-'))
    const chains = listed.map((r) => ({ model: r.name, label: r.name, description: `chain: ${r.targets.join(' → ')}` }))
    // Every model, in a chain or not, so that one provider's copy can be picked over another's.
    const alone = models.map((m) => ({ model: m.ref, label: `${m.name} · ${m.provider}`, description: m.provider }))
    // Several keys of one provider list the same model.
    const options = new Map([...chains, ...alone].map((option) => [option.model, option]))
    // Claude Code takes one window for all of these, so the smallest is the safe one.
    const windows = models.flatMap((m) => (m.contextWindow ? [m.contextWindow] : []))
    return { options: [...options.values()], contextWindow: windows.length > 0 ? Math.min(...windows) : null }
  })

  app.post('/api/providers/models', async (request, reply) => {
    const parsed = discoverySchema.safeParse(request.body)
    if (!parsed.success) return invalid(reply, issues(parsed.error))
    try {
      return { models: await fetchModels(store.discoveryTarget(parsed.data)) }
    } catch (err) {
      if (err instanceof ConfigError) return invalid(reply, err.errors)
      if (err instanceof DiscoveryError) {
        return reply.code(502).send({ error: { message: err.message, errors: [err.message] } })
      }
      throw err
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
    logger.info('Configuration changed from the dashboard')
    return current()
  })
}
