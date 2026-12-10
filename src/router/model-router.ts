import { hiddenFor, type ModelRegistry } from '../registry/model-registry'
import { callAdapter, type AdapterValue } from '../adapter/provider-adapter'
import { buildSdkOptions, type ChatRequest, type SdkOptions } from '../adapter/request'
import type { Timeouts } from './deadline'
import { openAiFormat } from '../adapter/stream'
import { unavailable, withFallback } from './fallback'
import logger from '../logger'
import { subscriptionOf } from '../subscriptions'
import { NO_TRACKING, type UsageRecorder, type Tracker } from '../usage/recorder'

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
  const targets = all.filter((m) => !subscriptionOf(m.provider) && m.provider !== 'anthropic-compatible')
  if (targets.length === 0) {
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

  let tracker: Tracker = NO_TRACKING
  const result = await withFallback<AdapterValue>(targets, health, async (model) => {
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
    const attempt = await callAdapter(
      model,
      options,
      stream,
      {
        signal: context.signal,
        timeouts: context.timeouts,
        fetch: track.fetch,
        onUsage: track.tokens,
        onStreamEnd: (failure) => {
          track.end(failure?.status ?? 200, failure?.message)
          if (!failure) health.success(model)
          else if (failure.kind === 'aborted' || failure.kind === 'client') health.release(model)
          else health.failure(model, failure.kind, failure.retryAfterMs)
        },
      },
      openAiFormat(routerName),
    )
    if (!attempt.ok) track.end(attempt.failure.status, attempt.failure.message)
    return attempt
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
