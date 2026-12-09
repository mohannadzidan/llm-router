import { streamText, generateText, APICallError, type LanguageModel } from 'ai'
import { createOpenAI } from '@ai-sdk/openai'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createGroq } from '@ai-sdk/groq'
import { createTogetherAI } from '@ai-sdk/togetherai'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import type { Model } from '../registry/model-registry'
import { deadline, type Timeouts } from '../router/deadline'
import { classifyStatus, parseRetryAfter, type Failure } from '../router/failure'
import type { Attempt } from '../router/fallback'
import type { SdkOptions } from './request'
import { toCompletion } from './response'
import { chunkConverter } from './stream'

export type AdapterValue =
  | { stream: false; body: object }
  | { stream: true; chunks: AsyncGenerator<unknown> }

export interface CallContext {
  signal?: AbortSignal
  timeouts: Timeouts
  /** Called once when a successful stream ends: with the failure if it broke off. */
  onStreamEnd: (failure?: Failure) => void
}

/** Parts after which the client has, or is about to have, output we cannot take back. */
const OUTPUT_PARTS = new Set(['text-delta', 'reasoning-delta', 'tool-input-start', 'tool-call', 'finish'])

function createSdkModel(model: Model): LanguageModel {
  const apiKey = model.apiKey
  switch (model.provider) {
    case 'openai':
      // Compatible servers (Ollama, vLLM, ...) implement Chat Completions, not the Responses API.
      return model.baseUrl
        ? createOpenAI({ apiKey, baseURL: model.baseUrl }).chat(model.upstreamModel)
        : createOpenAI({ apiKey })(model.upstreamModel)
    case 'anthropic':
      return createAnthropic({ apiKey })(model.upstreamModel)
    case 'groq':
      return createGroq({ apiKey })(model.upstreamModel)
    case 'together':
      return createTogetherAI({ apiKey })(model.upstreamModel)
    case 'google':
      return createGoogleGenerativeAI({ apiKey })(model.upstreamModel)
    default:
      throw new Error(`Unsupported provider: ${model.provider}`)
  }
}

function toFailure(err: unknown): Failure {
  const message = err instanceof Error ? err.message : String(err)
  if (APICallError.isInstance(err) && err.statusCode != null) {
    return {
      kind: classifyStatus(err.statusCode),
      status: err.statusCode,
      message,
      retryAfterMs: parseRetryAfter(err.responseHeaders?.['retry-after']),
    }
  }
  return { kind: 'transient', status: 502, message }
}

export async function callAdapter(
  model: Model,
  routerName: string,
  options: SdkOptions,
  stream: boolean,
  context: CallContext,
): Promise<Attempt<AdapterValue>> {
  const sdkModel = createSdkModel(model)
  const limit = deadline(context.signal, stream ? context.timeouts.firstOutputMs : context.timeouts.requestMs)

  if (!stream) {
    try {
      const result = await generateText({ model: sdkModel, ...options, abortSignal: limit.signal })
      return { ok: true, value: { stream: false, body: toCompletion(routerName, result as never) } }
    } catch (err) {
      return { ok: false, failure: limit.failure() ?? toFailure(err) }
    } finally {
      limit.clear()
    }
  }

  const parts = streamText({
    model: sdkModel,
    ...options,
    abortSignal: limit.signal,
    // The default handler prints the whole error, request body included.
    onError: () => {},
  }).fullStream[Symbol.asyncIterator]()

  const next = async (): Promise<{ part?: Record<string, any>; failure?: Failure }> => {
    try {
      const { done, value } = await parts.next()
      const aborted = limit.failure()
      if (aborted) return { failure: aborted }
      if (done) return {}
      if (value.type === 'error') return { failure: toFailure(value.error) }
      return { part: value as Record<string, any> }
    } catch (err) {
      return { failure: limit.failure() ?? toFailure(err) }
    }
  }

  // Read ahead to the first output, so that a failure before it can still fall back.
  let first: Record<string, any> | undefined
  while (!first) {
    const { part, failure } = await next()
    if (failure || !part) {
      limit.clear()
      return { ok: false, failure: failure ?? { kind: 'transient', status: 502, message: 'Provider returned an empty stream' } }
    }
    if (OUTPUT_PARTS.has(part.type)) first = part
  }

  async function* chunks(): AsyncGenerator<unknown> {
    const convert = chunkConverter(routerName)
    let failure: Failure | undefined
    let finished = false
    try {
      let part: Record<string, any> | undefined = first
      while (part) {
        const chunk = convert(part)
        if (chunk) yield chunk
        limit.reset()
        ;({ part, failure } = await next())
      }
      finished = true
      if (failure) yield { error: { message: failure.message, type: 'router_error', code: failure.status } }
    } finally {
      limit.clear()
      context.onStreamEnd(finished ? failure : { kind: 'aborted', status: 499, message: 'Stream abandoned' })
    }
  }

  return { ok: true, value: { stream: true, chunks: chunks() } }
}
