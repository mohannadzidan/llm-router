/** What went to a provider and what came back, for looking into failures. */
export interface Exchange {
  url: string
  method: string
  requestHeaders: Record<string, string>
  requestBody: string
  responseStatus: number | null
  responseHeaders: Record<string, string>
  responseBody: string
}

export interface Hidden {
  /** Values that must not appear anywhere, such as the provider's key. */
  secrets: string[]
  /** Headers whose values are never kept, besides the usual ones that carry a login. */
  headers: string[]
}

export const BODY_LIMIT = 1000
const MASK = '[hidden]'
const SENSITIVE = /authorization|cookie|api[-_]?key|token|secret|password/i
/** Rate limit headers count tokens: their names look sensitive, and they are what one came to read. */
const HARMLESS = /ratelimit/i

export function redactor({ secrets, headers }: Hidden) {
  const named = new Set(headers.map((h) => h.toLowerCase()))
  // Short strings would blank out ordinary words.
  const values = secrets.filter((s) => s.length >= 6)
  const text = (value: string) => values.reduce((out, secret) => out.replaceAll(secret, MASK), value)
  return {
    text,
    /** Scrubbed before it is cut, so that no part of a secret survives at the edge. */
    body: (value: string) => text(value).slice(0, BODY_LIMIT),
    headers: (all: Record<string, string>) =>
      Object.fromEntries(
        Object.entries(all).map(([name, value]) => {
          const hide = named.has(name.toLowerCase()) || (SENSITIVE.test(name) && !HARMLESS.test(name))
          return [name, hide ? MASK : text(value)]
        }),
      ),
  }
}

/** Enough of a body to fill the limit after secrets are taken out. */
const KEEP = BODY_LIMIT * 4

/** A `fetch` that notes what it sent and the start of what came back. */
export function capturingFetch(exchange: Exchange): typeof fetch {
  return async (input, init) => {
    const body = init?.body
    Object.assign(exchange, {
      url: input instanceof Request ? input.url : String(input),
      method: init?.method ?? 'GET',
      requestHeaders: Object.fromEntries(new Headers(init?.headers)),
      requestBody:
        typeof body === 'string'
          ? body.slice(0, KEEP)
          : body instanceof Uint8Array
            ? Buffer.from(body.subarray(0, KEEP)).toString()
            : '',
      responseStatus: null,
      responseHeaders: {},
      responseBody: '',
    })

    const response = await fetch(input, init)
    exchange.responseStatus = response.status
    exchange.responseHeaders = Object.fromEntries(response.headers)
    if (!response.body) return response

    const decoder = new TextDecoder()
    const tap = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        if (exchange.responseBody.length < KEEP) {
          exchange.responseBody += decoder.decode(chunk.subarray(0, KEEP), { stream: true })
        }
        controller.enqueue(chunk)
      },
    })
    const { status, statusText, headers } = response
    return new Response(response.body.pipeThrough(tap), { status, statusText, headers })
  }
}
