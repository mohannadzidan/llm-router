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
import { effortOptions } from './effort'
import type { SdkOptions } from './request'
import type { Format } from './format'
import { tokensFromSdk, type Tokens } from '../usage/recorder'

export type AdapterValue = { stream: false; body: object } | { stream: true; chunks: AsyncGenerator<unknown> }

export interface CallContext {
  signal?: AbortSignal
  timeouts: Timeouts
  fetch?: typeof fetch
  /** Give up if a streamed answer has not started by then. */
  firstTokenMs?: number
  /** The answer has started. */
  onFirstToken?: () => void
  /** Called once when a successful stream ends: with the failure if it broke off. */
  onStreamEnd: (failure?: Failure) => void
  /** Token counts, as soon as the provider reports them. */
  onUsage: (tokens: Partial<Tokens>) => void
}

export const NO_ANSWER = 'Provider sent no answer. Check that its base URL is the API address, often ending in /v1.'

/** Parts after which the client has, or is about to have, output we cannot take back. */
const OUTPUT_PARTS = new Set(['text-delta', 'reasoning-delta', 'tool-input-start', 'tool-call', 'finish'])

/** OpenAI-compatible servers put thinking in one of two fields, neither of which the OpenAI SDK reads. */
function reasoningIn(message: any): string | undefined {
  const text = message?.reasoning_content || message?.reasoning
  return typeof text === 'string' && text ? text : undefined
}

function createSdkModel(model: Model, fetch?: typeof globalThis.fetch): LanguageModel {
  const { apiKey, headers } = model
  switch (model.provider) {
    case 'openai':
      // Compatible servers (Ollama, vLLM, ...) implement Chat Completions, not the Responses API.
      return model.baseUrl
        ? createOpenAI({ apiKey, headers, fetch, baseURL: model.baseUrl }).chat(model.upstreamModel)
        : createOpenAI({ apiKey, headers, fetch })(model.upstreamModel)
    case 'anthropic':
      return createAnthropic({ apiKey, headers, fetch })(model.upstreamModel)
    case 'groq':
      return createGroq({ apiKey, headers, fetch })(model.upstreamModel)
    case 'together':
      return createTogetherAI({ apiKey, headers, fetch })(model.upstreamModel)
    case 'google':
      return createGoogleGenerativeAI({ apiKey, headers, fetch })(model.upstreamModel)
    default:
      throw new Error(`Unsupported provider: ${model.provider}`)
  }
}

function toFailure(err: unknown): Failure {
  const message = err instanceof Error ? err.message : String(err)
  // A "successful" status on a failed call means the body was not an answer.
  if (APICallError.isInstance(err) && err.statusCode != null && err.statusCode < 400) {
    return { kind: 'transient', status: 502, message: NO_ANSWER }
  }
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
  { reasoningEffort, ...options }: SdkOptions,
  stream: boolean,
  context: CallContext,
  format: Format,
): Promise<Attempt<AdapterValue>> {
  const cap = model.maxOutputTokens
  if (cap !== undefined) {
    options = { ...options, maxOutputTokens: Math.min(options.maxOutputTokens ?? cap, cap) }
  }
  const providerOptions = effortOptions(model, reasoningEffort)
  const sdkModel = createSdkModel(model, context.fetch)
  const limit = deadline(
    context.signal,
    stream ? context.timeouts.firstOutputMs : context.timeouts.requestMs,
    stream ? context.firstTokenMs : undefined,
  )

  if (!stream) {
    try {
      const result = await generateText({ model: sdkModel, ...options, providerOptions, abortSignal: limit.signal })
      context.onUsage(tokensFromSdk(result.usage))
      const reasoning =
        result.reasoningText ||
        (model.provider === 'openai' ? reasoningIn((result.response.body as any)?.choices?.[0]?.message) : undefined)
      return { ok: true, value: { stream: false, body: format.response(result, reasoning) } }
    } catch (err) {
      return { ok: false, failure: limit.failure() ?? toFailure(err) }
    } finally {
      limit.clear()
    }
  }

  const parts = streamText({
    model: sdkModel,
    ...options,
    providerOptions,
    abortSignal: limit.signal,
    // Raw chunks show the provider is alive while it sends things the SDK skips, such as reasoning.
    includeRawChunks: true,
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
      // Only for this SDK: the others read these fields themselves, and it would be sent twice.
      if (value.type === 'raw' && model.provider === 'openai') {
        const text = reasoningIn((value.rawValue as any)?.choices?.[0]?.delta)
        if (text) return { part: { type: 'reasoning-delta', text } }
      }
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
      return {
        ok: false,
        failure: failure ?? { kind: 'transient', status: 502, message: 'Provider returned an empty stream' },
      }
    }
    limit.reset()
    // A model that hides its thinking still says when it starts.
    if (part.type === 'reasoning-start' || (OUTPUT_PARTS.has(part.type) && part.type !== 'finish')) {
      limit.started()
      context.onFirstToken?.()
    }
    if (OUTPUT_PARTS.has(part.type)) first = part
  }

  // The SDK "finishes" even when what came back was no answer at all, such as a website's page.
  if (first.type === 'finish' && !first.totalUsage?.inputTokens && !first.totalUsage?.outputTokens) {
    limit.clear()
    return { ok: false, failure: { kind: 'transient', status: 502, message: NO_ANSWER } }
  }

  async function* chunks(): AsyncGenerator<unknown> {
    const output = format.stream()
    let failure: Failure | undefined
    let finished = false
    try {
      yield* output.start()
      let part: Record<string, any> | undefined = first
      while (part) {
        if (part.type === 'finish') context.onUsage(tokensFromSdk(part.totalUsage))
        yield* output.part(part)
        limit.reset()
        ;({ part, failure } = await next())
      }
      finished = true
      if (failure) yield* output.error(failure)
    } finally {
      limit.clear()
      context.onStreamEnd(finished ? failure : { kind: 'aborted', status: 499, message: 'Stream abandoned' })
    }
  }

  return { ok: true, value: { stream: true, chunks: chunks() } }
}
