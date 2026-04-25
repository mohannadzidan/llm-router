import type { ModelRegistry } from '../registry/model-registry'
import { callAdapter } from '../adapter/provider-adapter'
import logger from '../logger'

interface RouterResult {
  type: 'non-streaming'
  body: object
}

interface RouterStreamResult {
  type: 'streaming'
  chunks: AsyncGenerator<unknown>
}

interface RouterError {
  type: 'error'
  statusCode: number
  message: string
  errorType: string
}

export type RouteOutcome = RouterResult | RouterStreamResult | RouterError

export async function route(
  registry: ModelRegistry,
  routerName: string,
  request: Record<string, unknown>,
): Promise<RouteOutcome> {
  const allModels = registry.getModelsForRouter(routerName)

  if (allModels.length === 0) {
    return {
      type: 'error',
      statusCode: 400,
      message: `Unknown model: ${routerName}`,
      errorType: 'invalid_request_error',
    }
  }

  const available = allModels.filter(m => !registry.isThrottled(m))

  if (available.length === 0) {
    return {
      type: 'error',
      statusCode: 429,
      message: `All models for router '${routerName}' are currently throttled.`,
      errorType: 'router_error',
    }
  }

  for (const model of available) {
    const keyHint = model.apiKey.slice(-4)
    logger.info({ provider: model.provider, model: model.model, keyHint }, 'Attempting model')

    const result = await callAdapter(model, routerName, request as never)

    if (result.success) {
      registry.recordSuccess(model)
      logger.info({ provider: model.provider, model: model.model, keyHint }, 'Model succeeded')
      if (result.stream) {
        return { type: 'streaming', chunks: result.chunks }
      }
      return { type: 'non-streaming', body: result.body }
    }

    logger.warn(
      { provider: model.provider, model: model.model, keyHint, status: result.statusCode, message: result.message },
      'Model failed',
    )

    if (result.statusCode === 429) {
      registry.recordFailure(model)
      const backoff = model.throttledUntil ? Math.round((model.throttledUntil - Date.now()) / 1000) : 0
      logger.warn(
        { provider: model.provider, model: model.model, keyHint, backoffSecs: backoff },
        'Model throttled',
      )
      continue
    }

    // Non-429 errors: skip without updating throttle state
    continue
  }

  return {
    type: 'error',
    statusCode: 429,
    message: `All models for router '${routerName}' are currently throttled.`,
    errorType: 'router_error',
  }
}
