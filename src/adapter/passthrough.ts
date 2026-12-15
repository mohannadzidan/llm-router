import type { IncomingHttpHeaders } from 'http'
import { withoutRouterThinking } from './anthropic-request'
import type { Model } from '../registry/model-registry'
import { subscriptionOf } from '../subscriptions'
import { deadline, type Timeouts } from '../router/deadline'
import { classifyStatus, identifier, parseRetryAfter, type Failure } from '../router/failure'
import type { Attempt } from '../router/fallback'
import type { Tokens } from '../usage/recorder'
import { tokensFromAnthropic, usageScanner } from '../usage/anthropic-usage'

export const ANTHROPIC_URL = 'https://api.anthropic.com'

export interface IncomingRequest {
  /** Path and query as the client sent them. */
  url: string
  headers: IncomingHttpHeaders
  raw: Buffer
  body: { model: string; stream?: boolean; [key: string]: unknown }
}

export interface PassthroughValue {
  status: number
  headers: Record<string, string>
  body: Buffer | AsyncGenerator<Uint8Array>
}

export interface PassthroughContext {
  fetch?: typeof fetch
  anthropicUrl: string
  signal?: AbortSignal
  timeouts: Timeouts
  /** Called once when a successful stream ends: with the failure if it broke off. */
  onStreamEnd: (failure?: Failure) => void
  /** Give up if a streamed answer has not started by then. */
  firstTokenMs?: number
  /** The answer has started. */
  onFirstToken?: () => void
  /** Token counts, as soon as the provider reports them. */
  onUsage: (tokens: Partial<Tokens>) => void
}

const NOT_RETURNED = new Set([
  'connection',
  'keep-alive',
  'content-length',
  'content-encoding',
  'transfer-encoding',
  'set-cookie',
])

const SSE_ERROR_STATUS: Record<string, number> = {
  invalid_request_error: 400,
  authentication_error: 401,
  permission_error: 403,
  rate_limit_error: 429,
  overloaded_error: 529,
}

/**
 * What says who is calling. An allow list, so that nothing which carries a login or the
 * router's key can slip through to another platform.
 */
const IDENTIFYING =
  /^(user-agent|x-app|x-stainless-[a-z-]+|x-claude-code-session-id|anthropic-dangerous-direct-browser-access)$/

/** The request path brings its own `/v1`, so one typed at the end of the address is dropped. */
export const anthropicRoot = (baseUrl: string) => baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '')

function outgoingHeaders(model: Model, incoming: IncomingHttpHeaders): Record<string, string> {
  const subscription = subscriptionOf(model.provider)
  const headers: Record<string, string> = subscription ? subscription.forward(incoming) : {}

  if (!subscription) {
    // Built from nothing: the caller's Claude login must never reach another platform.
    for (const name of ['content-type', 'accept', 'anthropic-version']) {
      if (incoming[name] !== undefined) headers[name] = String(incoming[name])
    }
    // Only what the client itself sent: nothing is made up or changed.
    if (model.forwardClientHeaders) {
      for (const [name, value] of Object.entries(incoming)) {
        if (value !== undefined && IDENTIFYING.test(name)) headers[name] = String(value)
      }
    }
    const betas = String(incoming['anthropic-beta'] ?? '')
      .split(',')
      .map((b) => b.trim())
      .filter((b) => b && !b.startsWith('oauth-'))
    if (betas.length > 0) headers['anthropic-beta'] = betas.join(',')

    const auth = model.auth ?? (model.provider === 'anthropic' ? 'x-api-key' : 'bearer')
    if (auth === 'x-api-key') headers['x-api-key'] = model.apiKey
    else headers.authorization = `Bearer ${model.apiKey}`
  }

  // The provider's configured headers have the last word.
  for (const [name, value] of Object.entries(model.headers ?? {})) headers[name.toLowerCase()] = value

  headers['accept-encoding'] = 'identity'
  return headers
}

function errorTypeOf(body: Buffer): string | undefined {
  try {
    return identifier(JSON.parse(body.toString()).error.type)
  } catch {
    return undefined
  }
}

function failureFor(model: Model, status: number, retryAfter?: string | null): Failure {
  // A rejected login is the caller's to refresh, not a fault in the target.
  const ownLogin = subscriptionOf(model.provider)?.refusedLogin(status) === true
  const kind = status < 400 ? 'broken' : ownLogin ? 'client' : classifyStatus(status)
  return { kind, status, message: `Provider returned ${status}`, retryAfterMs: parseRetryAfter(retryAfter) }
}

/** The first event other than a ping, once it has fully arrived. */
function firstEvent(text: string): string | undefined {
  const complete = text.replace(/\r/g, '').split('\n\n').slice(0, -1)
  return complete.find((event) => !/^event: ?ping/m.test(event) && /^(event|data):/m.test(event))
}

function eventErrorStatus(event: string): number | undefined {
  if (!/^event: ?error/m.test(event)) return undefined
  const type = /"error"\s*:\s*\{[^}]*"type"\s*:\s*"([a-z_]+)"/.exec(event)?.[1]
  return SSE_ERROR_STATUS[type ?? ''] ?? 500
}

export async function callPassthrough(
  model: Model,
  request: IncomingRequest,
  context: PassthroughContext,
): Promise<Attempt<PassthroughValue>> {
  const stream = request.body.stream === true
  const limit = deadline(
    context.signal,
    stream ? context.timeouts.firstOutputMs : context.timeouts.requestMs,
    stream ? context.firstTokenMs : undefined,
  )
  const base = model.provider === 'anthropic-compatible' ? anthropicRoot(model.baseUrl!) : context.anthropicUrl
  // Untouched unless the name differs: Anthropic's prompt cache depends on identical bytes.
  const messages = withoutRouterThinking(request.body.messages)
  const body =
    model.upstreamModel === request.body.model && !messages
      ? request.raw
      : Buffer.from(JSON.stringify({ ...request.body, ...(messages && { messages }), model: model.upstreamModel }))

  let streaming = false
  try {
    const response = await (context.fetch ?? fetch)(base.replace(/\/+$/, '') + request.url, {
      method: 'POST',
      headers: outgoingHeaders(model, request.headers),
      body: new Uint8Array(body),
      redirect: 'manual',
      signal: limit.signal,
    })
    const status = response.status
    const headers = Object.fromEntries([...response.headers].filter(([name]) => !NOT_RETURNED.has(name)))

    // A mistyped base URL often reaches the provider's website, which says 200 to anything.
    if (response.ok && response.headers.get('content-type')?.startsWith('text/html')) {
      // Read, not discarded: the start of the page is worth having on record.
      await response.arrayBuffer()
      const message = 'Provider sent a web page, not an answer. Check its base URL.'
      return { ok: false, failure: { kind: 'transient', status: 502, message } }
    }

    if (!response.ok || !stream || !response.body) {
      const value = { status, headers, body: Buffer.from(await response.arrayBuffer()) }
      if (response.ok) {
        try {
          context.onUsage(tokensFromAnthropic(JSON.parse(value.body.toString()).usage))
        } catch {
          // Not JSON: nothing to count.
        }
        return { ok: true, value }
      }
      const failure = failureFor(model, status, response.headers.get('retry-after'))
      failure.detail = {
        errorType: errorTypeOf(value.body),
        limitStatus: identifier(headers['anthropic-ratelimit-unified-status']),
        limitClaim: identifier(headers['anthropic-ratelimit-unified-representative-claim']),
      }
      return { ok: false, failure, value }
    }

    // Hold the stream back until its first event shows it did not fail outright.
    const reader = response.body.getReader()
    const buffered: Uint8Array[] = []
    let event: string | undefined
    while (!event) {
      const { done, value } = await reader.read()
      if (done) break
      buffered.push(value)
      event = firstEvent(Buffer.concat(buffered).toString())
    }
    if (!event) {
      return { ok: false, failure: { kind: 'transient', status: 502, message: 'Provider returned an empty stream' } }
    }
    const errorStatus = eventErrorStatus(event)
    if (errorStatus !== undefined) {
      await reader.cancel()
      const value = { status, headers, body: Buffer.concat(buffered) }
      return { ok: false, failure: failureFor(model, errorStatus), value }
    }

    const scan = usageScanner(context.onUsage, () => {
      limit.started()
      context.onFirstToken?.()
    })
    let scanned = 0
    // With a first-token limit, nothing is relayed until the answer starts, so that it can still fall back.
    if (context.firstTokenMs !== undefined) {
      let seen = Buffer.concat(buffered).toString()
      while (!/"type"\s*:\s*"(content_block_start|message_delta|error)"/.test(seen)) {
        limit.reset()
        const { done, value } = await reader.read()
        if (done) break
        buffered.push(value)
        seen += Buffer.from(value).toString()
      }
      for (const bytes of buffered) scan(bytes)
      scanned = buffered.length
    }
    async function* relay(): AsyncGenerator<Uint8Array> {
      let failure: Failure | undefined
      let finished = false
      try {
        for (const [i, bytes] of buffered.entries()) {
          if (i >= scanned) scan(bytes)
          yield bytes
        }
        try {
          while (true) {
            limit.reset()
            const { done, value } = await reader.read()
            if (done) break
            scan(value)
            yield value
          }
        } catch {
          failure = limit.failure() ?? { kind: 'transient', status: 502, message: 'Provider stream broke off' }
          const error = { type: 'error', error: { type: 'api_error', message: failure.message } }
          yield Buffer.from(`\n\nevent: error\ndata: ${JSON.stringify(error)}\n\n`)
        }
        finished = true
      } finally {
        limit.clear()
        if (!finished) reader.cancel().catch(() => {})
        context.onStreamEnd(finished ? failure : { kind: 'aborted', status: 499, message: 'Stream abandoned' })
      }
    }

    streaming = true
    return { ok: true, value: { status, headers, body: relay() } }
  } catch {
    const failure: Failure = limit.failure() ?? { kind: 'transient', status: 502, message: 'Could not reach provider' }
    return { ok: false, failure }
  } finally {
    // A relayed stream keeps its deadline until it ends.
    if (!streaming) limit.clear()
  }
}
