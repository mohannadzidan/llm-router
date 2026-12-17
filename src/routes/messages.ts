import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { hiddenFor, type Model, type ModelRegistry } from '../registry/model-registry'
import {
  callPassthrough,
  type IncomingRequest,
  type PassthroughContext,
  type PassthroughValue,
} from '../adapter/passthrough'
import { buildAnthropicOptions, type AnthropicRequest } from '../adapter/anthropic-request'
import { anthropicFormat, encodeEvent } from '../adapter/anthropic-response'
import { callAdapter } from '../adapter/provider-adapter'
import type { SdkOptions } from '../adapter/request'
import type { Attempt } from '../router/fallback'
import type { Timeouts } from '../router/deadline'
import { unavailable, withFallback } from '../router/fallback'
import { disconnectSignal } from './disconnect'
import { sizeOf, withRoom } from '../router/context-limit'
import { settleStream, firstTokenMs } from '../router/attempt'
import logger from '../logger'
import { claimedBy, subscriptionOf, SUBSCRIPTION_TYPES } from '../subscriptions'
import {
  NO_TRACKING,
  recordingFor,
  sessionIdOf,
  type Tokens,
  type Tracker,
  type UsageRecorder,
} from '../usage/recorder'

const PASSTHROUGH = new Set(['anthropic', 'anthropic-compatible', ...SUBSCRIPTION_TYPES])

const apiError = (reply: FastifyReply, status: number, type: string, message: string) =>
  reply.code(status).send({ type: 'error', error: { type, message } })

/** A configured router wins; a model a subscription claims goes to the caller's own. */
function targetsFor(registry: ModelRegistry, model: string): Model[] {
  const routed = registry.getModelsForRouter(model)
  if (routed.length > 0) return routed
  const subscription = claimedBy(model)
  return subscription ? [registry.subscription(subscription.type, model)] : []
}

/** For providers with their own API format: translate the request, then the answer back. */
async function callTranslated(
  model: Model,
  request: IncomingRequest['body'],
  options: SdkOptions,
  stream: boolean,
  context: PassthroughContext,
): Promise<Attempt<PassthroughValue>> {
  const thinking = request.thinking as { type?: string } | undefined
  const result = await callAdapter(
    model,
    options,
    stream,
    context,
    anthropicFormat(request.model, thinking?.type !== 'disabled'),
  )
  if (!result.ok) return { ok: false, failure: result.failure }

  const { value } = result
  if (!value.stream) {
    const body = Buffer.from(JSON.stringify(value.body))
    return { ok: true, value: { status: 200, headers: { 'content-type': 'application/json' }, body } }
  }

  const { chunks } = value
  async function* events() {
    for await (const event of chunks) yield encodeEvent(event)
  }
  return {
    ok: true,
    value: {
      status: 200,
      headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
      body: events(),
    },
  }
}

const ERROR_TYPES: Record<number, string> = {
  400: 'invalid_request_error',
  401: 'authentication_error',
  403: 'permission_error',
  404: 'not_found_error',
  413: 'request_too_large',
  429: 'rate_limit_error',
  529: 'overloaded_error',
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
  usage: UsageRecorder,
  settings: { timeouts: Timeouts; anthropicUrl: string },
) {
  const handle = async (request: FastifyRequest, reply: FastifyReply) => {
    const body = request.body as IncomingRequest['body'] | undefined
    if (!body || typeof body !== 'object' || typeof body.model !== 'string') {
      return apiError(reply, 400, 'invalid_request_error', 'Request body must include model (string)')
    }

    let targets = targetsFor(registry, body.model)
    if (targets.length === 0) {
      return apiError(reply, 400, 'invalid_request_error', `Unknown model: ${body.model}`)
    }
    // A subscription can only answer the app that brought its login.
    const signedOut = targets.find((m) => subscriptionOf(m.provider)?.hasLogin(request.headers) === false)
    if (signedOut) {
      targets = targets.filter((m) => subscriptionOf(m.provider)?.hasLogin(request.headers) !== false)
      if (targets.length === 0) {
        const { label, client } = subscriptionOf(signedOut.provider)!
        return apiError(reply, 401, 'authentication_error', `No ${label} login on the request: sign in to ${client}`)
      }
    }

    // Token counting is a side request: it neither trips breakers nor is blocked by them.
    const counting = request.url.startsWith('/v1/messages/count_tokens')
    if (counting) {
      targets = targets.filter((m) => PASSTHROUGH.has(m.provider))
      // Optional in the API: clients fall back to their own estimate.
      if (targets.length === 0)
        return apiError(reply, 404, 'not_found_error', 'Token counting is not supported for this model')
    }

    let options: SdkOptions | undefined
    if (targets.some((m) => !PASSTHROUGH.has(m.provider))) {
      try {
        options = buildAnthropicOptions(body as unknown as AnthropicRequest)
      } catch (err) {
        return apiError(reply, 400, 'invalid_request_error', (err as Error).message)
      }
    }

    const incoming: IncomingRequest = { url: request.url, headers: request.headers, raw: request.rawBody!, body }
    const { health } = registry
    const signal = disconnectSignal(reply)

    logger.info({ routerName: body.model, stream: body.stream === true }, 'Request received')

    const session = sessionIdOf(request.headers)
    const size = sizeOf(request.rawBody!.toString())
    const room = counting ? { targets } : withRoom(targets, registry.inputSizes.estimate(session, size))
    let skipped = room.skipped
    targets = room.targets

    let tracker: Tracker = NO_TRACKING
    const result = await withFallback<PassthroughValue>(
      targets,
      health,
      async (model, last) => {
        // Counting tokens uses none, so it is not a request worth listing.
        const track = counting
          ? NO_TRACKING
          : recordingFor(usage, request.caller).start(
              {
                api: 'anthropic',
                sessionId: sessionIdOf(request.headers),
                requestedModel: body.model,
                provider: model.name,
                model: model.model,
                price: registry.priceOf(model),
              },
              hiddenFor(model),
            )
        tracker = track
        // Said once, on the first model that was tried instead.
        track.violated(skipped)
        skipped = undefined
        const usageSeen: Partial<Tokens> = {}
        const context: PassthroughContext = {
          ...settings,
          signal,
          fetch: track.fetch,
          onUsage: (tokens) => {
            track.tokens(tokens)
            registry.inputSizes.learn(session, size, Object.assign(usageSeen, tokens))
          },
          onStreamEnd: (failure) => settleStream(health, model, track, failure),
          onFirstToken: track.firstToken,
          firstTokenMs: firstTokenMs(model, last),
        }
        const attempt = await (PASSTHROUGH.has(model.provider)
          ? callPassthrough(model, incoming, context)
          : callTranslated(model, body, options!, body.stream === true, context))
        if (attempt.ok) return attempt
        track.end(attempt.failure.status, attempt.failure.message)
        return { ...attempt, violated: track.violated }
      },
      // With nothing to fall back to, let the provider answer for itself.
      { ignoreBreaker: counting || targets.length === 1 },
    )

    if (result.ok) {
      logger.info({ provider: result.model.name, model: result.model.upstreamModel }, 'Model answered')
      if (Buffer.isBuffer(result.value.body)) {
        tracker.end(result.value.status)
        if (!counting) health.success(result.model)
      }
      return sendUpstream(reply, result.value)
    }

    if (result.value) return sendUpstream(reply, result.value)

    if (!result.failure) {
      const { status, message, retryAfterSecs } = unavailable(targets, health)
      reply.header('retry-after', retryAfterSecs)
      return apiError(reply, status, status === 429 ? 'rate_limit_error' : 'overloaded_error', message)
    }
    const { status, message } = result.failure
    return apiError(reply, status, ERROR_TYPES[status] ?? 'api_error', message)
  }

  app.post('/v1/messages', handle)
  app.post('/v1/messages/count_tokens', handle)
}
