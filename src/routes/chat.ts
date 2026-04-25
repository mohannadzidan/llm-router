import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import type { ModelRegistry } from '../registry/model-registry'
import { route } from '../router/model-router'
import logger from '../logger'

interface ChatBody {
  model: string
  messages: unknown[]
  stream?: boolean
  [key: string]: unknown
}

export function registerChatRoute(app: FastifyInstance, registry: ModelRegistry) {
  app.post('/v1/chat/completions', async (request: FastifyRequest, reply: FastifyReply) => {
    const body = request.body as Record<string, unknown>

    if (!body || typeof body !== 'object' || typeof body.model !== 'string' || !Array.isArray(body.messages)) {
      return reply.code(400).send({
        error: { message: 'Request body must include model (string) and messages (array)', type: 'invalid_request_error' },
      })
    }

    const { model: routerName } = body as ChatBody
    const isStream = body.stream === true

    logger.info({ routerName, stream: isStream }, 'Request received')

    const outcome = await route(registry, routerName, body)

    if (outcome.type === 'error') {
      return reply.code(outcome.statusCode).send({
        error: { message: outcome.message, type: outcome.errorType },
      })
    }

    if (outcome.type === 'non-streaming') {
      return reply.send(outcome.body)
    }

    // SSE streaming
    reply.hijack()
    const raw = reply.raw
    raw.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
    raw.setHeader('Cache-Control', 'no-cache')
    raw.setHeader('Connection', 'keep-alive')
    raw.setHeader('X-Accel-Buffering', 'no')
    raw.writeHead(200)

    try {
      for await (const chunk of outcome.chunks) {
        raw.write(`data: ${JSON.stringify(chunk)}\n\n`)
      }
    } catch (err) {
      logger.error({ err }, 'Stream error')
      const errMsg = err instanceof Error ? err.message : String(err)
      raw.write(`data: ${JSON.stringify({ error: { message: errMsg, type: 'router_error', code: 500 } })}\n\n`)
    }

    raw.write('data: [DONE]\n\n')
    raw.end()
  })
}
