import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import type { ModelRegistry } from '../registry/model-registry'
import type { ChatRequest } from '../adapter/request'
import type { Timeouts } from '../router/deadline'
import { route } from '../router/model-router'
import { disconnectSignal } from './disconnect'
import logger from '../logger'
import { recordingFor, sessionIdOf, type UsageRecorder } from '../usage/recorder'

export function registerChatRoute(
  app: FastifyInstance,
  registry: ModelRegistry,
  timeouts: Timeouts,
  usage: UsageRecorder,
) {
  app.post('/v1/chat/completions', async (request: FastifyRequest, reply: FastifyReply) => {
    const body = request.body as ChatRequest | undefined

    if (!body || typeof body !== 'object' || typeof body.model !== 'string' || !Array.isArray(body.messages)) {
      return reply.code(400).send({
        error: {
          message: 'Request body must include model (string) and messages (array)',
          type: 'invalid_request_error',
        },
      })
    }

    logger.info({ routerName: body.model, stream: body.stream === true }, 'Request received')

    const outcome = await route(registry, body.model, body, {
      signal: disconnectSignal(reply),
      timeouts,
      usage: recordingFor(usage, request.caller),
      sessionId: sessionIdOf(request.headers),
    })

    if (outcome.type === 'error') {
      if (outcome.retryAfterSecs) reply.header('retry-after', outcome.retryAfterSecs)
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
      logger.error({ error: (err as Error).name }, 'Stream error')
      raw.write(`data: ${JSON.stringify({ error: { message: 'Stream failed', type: 'router_error', code: 500 } })}\n\n`)
    }

    raw.write('data: [DONE]\n\n')
    raw.end()
  })
}
