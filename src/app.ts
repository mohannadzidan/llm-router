import fs from 'fs'
import Fastify from 'fastify'
import fastifyStatic from '@fastify/static'
import type { FastifyBaseLogger, FastifyInstance } from 'fastify'
import type { ModelRegistry } from './registry/model-registry'
import { requireGatewayKey } from './auth'
import { DEFAULT_TIMEOUTS, type Timeouts } from './router/deadline'
import { registerModelsRoute } from './routes/models'
import { registerChatRoute } from './routes/chat'
import { registerMessagesRoute } from './routes/messages'
import { ANTHROPIC_URL } from './adapter/passthrough'
import { registerAdminRoutes } from './routes/admin'
import type { Db } from './db'
import type { ConfigStore } from './config/store'
import { NO_RECORDER, type UsageRecorder } from './usage/recorder'
import logger from './logger'

export interface AppOptions {
  gatewayKey: string
  timeouts?: Partial<Timeouts>
  /** For tests only. Deliberately not configurable: the Claude login is sent here. */
  anthropicUrl?: string
  usage?: UsageRecorder
  /** Serves the usage and configuration API. */
  admin?: { db: Db; store: ConfigStore }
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

  requireGatewayKey(app, options.gatewayKey)
  registerModelsRoute(app, registry, startupTime)
  const usage = options.usage ?? NO_RECORDER
  registerChatRoute(app, registry, timeouts, usage)
  registerMessagesRoute(app, registry, usage, { timeouts, anthropicUrl: options.anthropicUrl ?? ANTHROPIC_URL })
  if (options.admin) registerAdminRoutes(app, options.admin.db, options.admin.store, registry)
  if (options.dashboardDir && fs.existsSync(options.dashboardDir)) {
    app.register(fastifyStatic, { root: options.dashboardDir })
  }

  return app
}

declare module 'fastify' {
  interface FastifyRequest {
    rawBody?: Buffer
  }
}
