import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import type { Db } from '../db'
import { ConfigError } from '../config/loader'
import { documentSchema, StaleRevisionError, type ConfigStore } from '../config/store'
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
const listQuery = range.extend({ limit: z.coerce.number().int().min(1).max(1000).default(200) })

const invalid = (reply: FastifyReply, errors: string[]) =>
  reply.code(400).send({ error: { message: 'Invalid request', errors } })

const issues = (error: z.ZodError) => error.issues.map((i) => `${i.path.join('.')}: ${i.message}`)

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
    query(listQuery, (q) => ({ sessions: queries.sessions(db, q, q.limit) })),
  )
  app.get(
    '/api/usage/sessions/:id',
    query(listQuery, (q, params) => queries.session(db, params.id, q, q.limit)),
  )

  const current = () => ({
    ...store.read(),
    providerTypes: PROVIDERS,
    status: registry.getStatus(),
  })

  app.get('/api/config', async () => current())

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
