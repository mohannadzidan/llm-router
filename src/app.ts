import Fastify from 'fastify'
import type { FastifyInstance } from 'fastify'
import type { ModelRegistry } from './registry/model-registry'
import { registerModelsRoute } from './routes/models'
import { registerChatRoute } from './routes/chat'

function buildLoggerConfig() {
  const level = process.env.LOG_LEVEL ?? 'info'
  const format = process.env.LOG_FORMAT ?? 'pretty'
  if (format === 'pretty') {
    return { level, transport: { target: 'pino-pretty', options: { colorize: true } } }
  }
  return { level }
}

export function buildApp(registry: ModelRegistry): FastifyInstance {
  const startupTime = Math.floor(Date.now() / 1000)
  const app = Fastify({ logger: buildLoggerConfig() })

  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    try {
      done(null, JSON.parse(body as string))
    } catch (e) {
      done(e as Error)
    }
  })

  registerModelsRoute(app, registry, startupTime)
  registerChatRoute(app, registry)

  return app
}
