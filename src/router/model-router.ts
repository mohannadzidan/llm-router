import { hiddenFor, type Model, type ModelRegistry } from '../registry/model-registry'
import { callAdapter, type AdapterValue } from '../adapter/provider-adapter'
import { effortFor } from '../adapter/effort'
import { buildSdkOptions, type ChatRequest, type SdkOptions } from '../adapter/request'
import type { Timeouts } from './deadline'
import { openAiFormat } from '../adapter/stream'
import { unavailable, withFallback, type Attempt } from './fallback'
import { sizeOf, withRoom } from './context-limit'
import { settleStream, firstTokenMs } from './attempt'
import logger from '../logger'
import { subscriptionOf } from '../subscriptions'
import { NO_TRACKING, type UsageRecorder, type Tokens, type Tracker } from '../usage/recorder'

interface RouterError {
  type: 'error'
  statusCode: number
  message: string
  errorType: string
  retryAfterSecs?: number
}

export type RouteOutcome =
  | { type: 'non-streaming'; body: object }
  | { type: 'streaming'; chunks: AsyncGenerator<unknown> }
  | RouterError

const error = (statusCode: number, message: string, errorType = 'router_error'): RouterError => ({
  type: 'error',
  statusCode,
  message,
  errorType,
})

export async function route(
  registry: ModelRegistry,
  routerName: string,
  request: ChatRequest,
  context: { signal?: AbortSignal; timeouts: Timeouts; usage: UsageRecorder; sessionId: string | null },
): Promise<RouteOutcome> {
  const all = registry.getModelsForRouter(routerName)
  if (all.length === 0) return error(400, `Unknown model: ${routerName}`, 'invalid_request_error')

  // Passthrough targets only speak the Anthropic format.
  const usable = all.filter((m) => !subscriptionOf(m.provider) && m.provider !== 'anthropic-compatible')
  if (usable.length === 0) {
    return error(400, `Router '${routerName}' can only be used through /v1/messages`, 'invalid_request_error')
  }

  let options: SdkOptions
  try {
    options = buildSdkOptions(request)
  } catch (err) {
    return error(400, (err as Error).message, 'invalid_request_error')
  }

  const { health } = registry
  const stream = request.stream === true

  const size = sizeOf(JSON.stringify(request))
  const room = withRoom(usable, registry.inputSizes.estimate(context.sessionId, size))
  const { targets } = room
  let skipped = room.skipped

  let tracker: Tracker = NO_TRACKING
  const ask = async (model: Model, last: boolean, reasoningEffort?: string): Promise<Attempt<AdapterValue>> => {
    const track = context.usage.start(
      {
        api: 'openai',
        sessionId: context.sessionId,
        requestedModel: routerName,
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
    const attempt = await callAdapter(
      model,
      { ...options, reasoningEffort },
      stream,
      {
        signal: context.signal,
        timeouts: context.timeouts,
        fetch: track.fetch,
        onUsage: (tokens) => {
          track.tokens(tokens)
          registry.inputSizes.learn(context.sessionId, size, Object.assign(usageSeen, tokens))
        },
        onStreamEnd: (failure) => settleStream(health, model, track, failure),
        onFirstToken: track.firstToken,
        firstTokenMs: firstTokenMs(model, last),
      },
      openAiFormat(routerName),
    )
    if (attempt.ok) return attempt
    track.end(attempt.failure.status, attempt.failure.message)
    return { ...attempt, violated: track.violated }
  }

  const result = await withFallback<AdapterValue>(targets, health, async (model, last) => {
    const attempt = await ask(model, last, options.reasoningEffort)
    // Not every model takes an effort, and a refusal would end the chain: ask as if none was requested.
    const refused = !attempt.ok && attempt.failure.kind === 'client' && [400, 422].includes(attempt.failure.status)
    if (!refused || effortFor(model, options.reasoningEffort) === effortFor(model)) return attempt
    logger.warn({ provider: model.name, model: model.upstreamModel }, 'Request refused, retrying without its effort')
    return ask(model, last)
  })

  if (result.ok) {
    logger.info({ provider: result.model.name, model: result.model.upstreamModel }, 'Model answered')
    if (result.value.stream) return { type: 'streaming', chunks: result.value.chunks }
    health.success(result.model)
    tracker.end(200)
    return { type: 'non-streaming', body: result.value.body }
  }

  if (!result.failure) {
    const { status, message, retryAfterSecs } = unavailable(targets, health)
    return { ...error(status, message), retryAfterSecs }
  }

  const { kind, status, message } = result.failure
  return error(status, message, kind === 'client' ? 'invalid_request_error' : 'router_error')
}
