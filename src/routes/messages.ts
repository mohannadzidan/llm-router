import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Model, ModelRegistry } from '../registry/model-registry'
import { callPassthrough, type IncomingRequest, type PassthroughValue } from '../adapter/passthrough'
import type { Timeouts } from '../router/deadline'
import { unavailable, withFallback } from '../router/fallback'
import { disconnectSignal } from './disconnect'
import logger from '../logger'

const PASSTHROUGH = new Set(['claude-subscription', 'anthropic', 'anthropic-compatible'])

const apiError = (reply: FastifyReply, status: number, type: string, message: string) =>
  reply.code(status).send({ type: 'error', error: { type, message } })

/** A configured router wins; any other Claude model goes to the caller's own subscription. */
function targetsFor(registry: ModelRegistry, model: string): Model[] {
  const routed = registry.getModelsForRouter(model)
  if (routed.length > 0) return routed.filter(m => PASSTHROUGH.has(m.provider))
  return model.startsWith('claude-') ? [registry.subscription(model)] : []
}

async function sendUpstream(reply: FastifyReply, { status, headers, body }: PassthroughValue) {
  if (Buffer.isBuffer(body)) return reply.code(status).headers(headers).send(body)

  reply.hijack()
  const raw = reply.raw
  raw.writeHead(status, headers)
  try {
    for await (const chunk of body) raw.write(chunk)
  } finally {
    raw.end()
  }
}

export function registerMessagesRoute(
  app: FastifyInstance,
  registry: ModelRegistry,
  options: { timeouts: Timeouts; anthropicUrl: string },
) {
  const handle = async (request: FastifyRequest, reply: FastifyReply) => {
    const body = request.body as IncomingRequest['body'] | undefined
    if (!body || typeof body !== 'object' || typeof body.model !== 'string') {
      return apiError(reply, 400, 'invalid_request_error', 'Request body must include model (string)')
    }

    let targets = targetsFor(registry, body.model)
    if (targets.length === 0) {
      return apiError(reply, 400, 'invalid_request_error', `No Anthropic-format target for model: ${body.model}`)
    }
    if (!request.headers.authorization) {
      targets = targets.filter(m => m.provider !== 'claude-subscription')
      if (targets.length === 0) {
        return apiError(reply, 401, 'authentication_error', 'No Claude login on the request')
      }
    }

    const incoming: IncomingRequest = { url: request.url, headers: request.headers, raw: request.rawBody!, body }
    const { health } = registry
    // Token counting is a side request: it neither trips breakers nor is blocked by them.
    const counting = request.url.startsWith('/v1/messages/count_tokens')
    const signal = disconnectSignal(reply)

    logger.info({ routerName: body.model, stream: body.stream === true }, 'Request received')

    const result = await withFallback<PassthroughValue>(
      targets,
      health,
      model => callPassthrough(model, incoming, {
        ...options,
        signal,
        onStreamEnd: failure => {
          if (!failure) health.success(model)
          else if (failure.kind === 'aborted' || failure.kind === 'client') health.release(model)
          else health.failure(model, failure.kind, failure.retryAfterMs)
        },
      }),
      // With nothing to fall back to, let the provider answer for itself.
      { ignoreBreaker: counting || targets.length === 1 },
    )

    if (result.ok) {
      logger.info({ provider: result.model.name, model: result.model.upstreamModel }, 'Model answered')
      if (Buffer.isBuffer(result.value.body) && !counting) health.success(result.model)
      return sendUpstream(reply, result.value)
    }

    if (result.value) return sendUpstream(reply, result.value)

    if (!result.failure) {
      const { status, message, retryAfterSecs } = unavailable(targets, health)
      reply.header('retry-after', retryAfterSecs)
      return apiError(reply, status, status === 429 ? 'rate_limit_error' : 'overloaded_error', message)
    }
    return apiError(reply, result.failure.status, 'api_error', result.failure.message)
  }

  app.post('/v1/messages', handle)
  app.post('/v1/messages/count_tokens', handle)
}
