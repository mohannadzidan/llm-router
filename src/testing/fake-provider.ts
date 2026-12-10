import http from 'http'
import type { AddressInfo } from 'net'

export interface SeenRequest {
  url: string
  headers: http.IncomingHttpHeaders
  raw: string
  body: any
}

export type Behavior =
  | { kind: 'json'; status?: number; body: unknown; headers?: Record<string, string> }
  | { kind: 'sse'; events: string[]; cut?: boolean; delayMs?: number; headers?: Record<string, string> }
  | { kind: 'hang' }

export interface FakeProvider {
  url: string
  seen: SeenRequest[]
  /** Number of requests whose connection closed before a response finished. */
  aborted: () => number
  close: () => Promise<void>
}

export async function startFakeProvider(handler: (req: SeenRequest, index: number) => Behavior): Promise<FakeProvider> {
  const seen: SeenRequest[] = []
  let aborted = 0

  const server = http.createServer((req, res) => {
    let raw = ''
    req.setEncoding('utf8')
    req.on('data', (chunk) => (raw += chunk))
    req.on('end', () => {
      const entry = { url: req.url!, headers: req.headers, raw, body: raw ? JSON.parse(raw) : undefined }
      seen.push(entry)
      res.on('close', () => {
        if (!res.writableFinished) aborted++
      })

      const behavior = handler(entry, seen.length - 1)
      if (behavior.kind === 'hang') return
      if (behavior.kind === 'json') {
        res.writeHead(behavior.status ?? 200, { 'content-type': 'application/json', ...behavior.headers })
        res.end(JSON.stringify(behavior.body))
        return
      }
      res.writeHead(200, { 'content-type': 'text/event-stream', ...behavior.headers })
      if (behavior.delayMs) {
        const pending = [...behavior.events]
        const timer = setInterval(() => {
          if (pending.length > 0) return res.write(pending.shift())
          clearInterval(timer)
          res.end()
        }, behavior.delayMs)
        res.on('close', () => clearInterval(timer))
        return
      }
      if (!behavior.cut) {
        res.end(behavior.events.join(''))
        return
      }
      res.write(behavior.events.join(''), () => setTimeout(() => res.destroy(), 20))
    })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo

  return {
    url: `http://127.0.0.1:${port}`,
    seen,
    aborted: () => aborted,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

const data = (payload: unknown) => `data: ${JSON.stringify(payload)}\n\n`

// OpenAI Chat Completions shapes, as served by `base_url` providers.
export function chatCompletion(text: string): Behavior {
  return {
    kind: 'json',
    body: {
      id: 'c1',
      object: 'chat.completion',
      created: 1,
      model: 'm',
      choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    },
  }
}

const chunk = (delta: unknown, finish_reason: string | null = null) =>
  data({
    id: 'c1',
    object: 'chat.completion.chunk',
    created: 1,
    model: 'm',
    choices: [{ index: 0, delta, finish_reason }],
  })

export function chatStream(text: string, options: { cut?: boolean } = {}): Behavior {
  const events = [chunk({ role: 'assistant', content: text })]
  if (!options.cut) events.push(chunk({}, 'stop'), 'data: [DONE]\n\n')
  return { kind: 'sse', events, cut: options.cut }
}

/** A model that reasons for a while, in chunks the SDK does not understand, before answering. */
export function slowReasoningStream(text: string, delayMs: number, steps: number): Behavior {
  const reasoning = Array.from({ length: steps }, () => chunk({ reasoning_content: 'hmm' }))
  return {
    kind: 'sse',
    delayMs,
    events: [...reasoning, chunk({ content: text }), chunk({}, 'stop'), 'data: [DONE]\n\n'],
  }
}

export function chatToolStream(name: string, args: string): Behavior {
  return {
    kind: 'sse',
    events: [
      chunk({
        role: 'assistant',
        tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name, arguments: '' } }],
      }),
      chunk({ tool_calls: [{ index: 0, function: { arguments: args } }] }),
      chunk({}, 'tool_calls'),
      'data: [DONE]\n\n',
    ],
  }
}

export function failure(status: number, headers: Record<string, string> = {}): Behavior {
  return { kind: 'json', status, headers, body: { error: { type: 'error', message: `upstream ${status}` } } }
}
