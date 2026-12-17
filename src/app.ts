import fs from 'fs'
import Fastify from 'fastify'
import fastifyStatic from '@fastify/static'
import type { FastifyBaseLogger, FastifyInstance } from 'fastify'
import type { ModelRegistry } from './registry/model-registry'
import type { AppStore } from './apps'
import { requireGatewayKey } from './auth'
import { DEFAULT_TIMEOUTS, type Timeouts } from './router/deadline'
import { registerModelsRoute } from './routes/models'
import { registerChatRoute } from './routes/chat'
import { registerMessagesRoute } from './routes/messages'
import { ANTHROPIC_URL } from './adapter/passthrough'
import { registerAdminRoutes } from './routes/admin'
import { ModelCatalog } from './config/catalog'
import type { Db } from './db'
import type { ConfigStore } from './config/store'
import { NO_RECORDER, type UsageRecorder } from './usage/recorder'
import logger from './logger'

export interface AppOptions {
  gatewayKey: string
  /** When given, `/v1` needs an app's key and the gateway key is for the dashboard only. */
  apps?: AppStore
  timeouts?: Partial<Timeouts>
  /** For tests only. Deliberately not configurable: the Claude login is sent here. */
  anthropicUrl?: string
  usage?: UsageRecorder
  /** Serves the usage and configuration API. */
  admin?: { db: Db; store: ConfigStore }
  /** Where model sizes and prices are looked up, and where that copy is kept. */
  catalog?: ModelCatalog
  /** The built dashboard. */
  dashboardDir?: string
}

/** Long Claude Code sessions, with images, are far larger than Fastify's 1 MB default. */
const BODY_LIMIT = 50 * 1024 * 1024

export function buildApp(registry: ModelRegistry, options: AppOptions): FastifyInstance {
  const startupTime = Math.floor(Date.now() / 1000)
  const timeouts = { ...DEFAULT_TIMEOUTS, ...options.timeouts }
  const app: FastifyInstance = Fastify({ loggerInstance: logger as FastifyBaseLogger, bodyLimit: BODY_LIMIT })

  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (request, body, done) => {
    try {
      request.rawBody = body as Buffer
      done(null, JSON.parse(body.toString()))
    } catch {
      // The parser's own message quotes the body, which would end up in the log.
      done(Object.assign(new Error('Invalid JSON body'), { statusCode: 400 }))
    }
  })

  requireGatewayKey(app, options.gatewayKey, options.apps)
  registerModelsRoute(app, registry, startupTime)
  const usage = options.usage ?? NO_RECORDER
  registerChatRoute(app, registry, timeouts, usage)
  registerMessagesRoute(app, registry, usage, { timeouts, anthropicUrl: options.anthropicUrl ?? ANTHROPIC_URL })
  if (options.admin) {
    const catalog = options.catalog ?? new ModelCatalog()
    registry.catalog = catalog
    registerAdminRoutes(app, options.admin.db, options.admin.store, registry, catalog, options.apps)
  }
  if (options.dashboardDir && fs.existsSync(options.dashboardDir)) {
    app.register(fastifyStatic, { root: options.dashboardDir })
    // The dashboard routes in the browser, so its other URLs get the same page.
    app.setNotFoundHandler((request, reply) => {
      const wantsPage = request.method === 'GET' && !/^\/(api|v1)(\/|\?|$)/.test(request.url)
      if (wantsPage && request.headers.accept?.includes('text/html')) return reply.sendFile('index.html')
      return reply.code(404).send({ error: { message: 'Not found', type: 'not_found_error' } })
    })
  }

  return app
}

declare module 'fastify' {
  interface FastifyRequest {
    rawBody?: Buffer
  }
}
