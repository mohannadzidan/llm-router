import { describe, it, expect, afterEach, vi } from 'vitest'
import logger from './logger'
import { chat, KEY, makeApp, openaiAt, route } from './testing/app'
import {
  chatCompletion,
  chatStream,
  chatToolStream,
  failure,
  startFakeProvider,
  type Behavior,
  type FakeProvider,
  type SeenRequest,
} from './testing/fake-provider'

let fake: FakeProvider
afterEach(async () => {
  await fake?.close()
  vi.restoreAllMocks()
})

async function setup(handler: (req: SeenRequest, index: number) => Behavior) {
  fake = await startFakeProvider(handler)
  return makeApp(openaiAt(fake.url, 'key-one', 'key-two'), route)
}

const usedKeys = () => fake.seen.map((s) => s.headers.authorization)
const events = (payload: string) =>
  payload
    .split('\n\n')
    .filter((l) => l.startsWith('data: ') && l !== 'data: [DONE]')
    .map((l) => JSON.parse(l.slice(6)))

describe('chat completions', () => {
  it('answers a non-streaming request', async () => {
    const { app } = await setup(() => chatCompletion('hello'))
    const res = await chat(app)
    expect(res.statusCode).toBe(200)
    expect(res.json().choices[0].message.content).toBe('hello')
  })

  it('streams text', async () => {
    const { app } = await setup(() => chatStream('hello'))
    const res = await chat(app, { stream: true })
    expect(
      events(res.payload)
        .map((e) => e.choices[0].delta.content ?? '')
        .join(''),
    ).toBe('hello')
    expect(res.payload.endsWith('data: [DONE]\n\n')).toBe(true)
  })

  it('streams tool calls', async () => {
    const { app } = await setup(() => chatToolStream('read', '{"path":"a"}'))
    const res = await chat(app, {
      stream: true,
      tools: [{ type: 'function', function: { name: 'read', parameters: { type: 'object' } } }],
    })
    const calls = events(res.payload).flatMap((e) => e.choices[0].delta.tool_calls ?? [])
    expect(calls[0].function.name).toBe('read')
    expect(calls.map((c) => c.function.arguments).join('')).toBe('{"path":"a"}')
  })

  it('falls back to the second key on 429', async () => {
    const { app } = await setup((_r, i) => (i === 0 ? failure(429) : chatCompletion('second')))
    const res = await chat(app)
    expect(res.json().choices[0].message.content).toBe('second')
    expect(usedKeys()).toEqual(['Bearer key-one', 'Bearer key-two'])
  })

  it('falls back on a streaming 429 and cools the first key down', async () => {
    const { app } = await setup((_r, i) => (i === 0 ? failure(429) : chatStream('second')))
    const first = await chat(app, { stream: true })
    expect(events(first.payload)[0].choices[0].delta.content).toBe('second')
    await chat(app, { stream: true })
    expect(usedKeys()).toEqual(['Bearer key-one', 'Bearer key-two', 'Bearer key-two'])
  })

  it('does not retry once output has started', async () => {
    const { app } = await setup(() => chatStream('partial', { cut: true }))
    const res = await chat(app, { stream: true })
    const all = events(res.payload)
    expect(all[0].choices[0].delta.content).toBe('partial')
    expect(all.at(-1).error).toBeDefined()
    expect(fake.seen).toHaveLength(1)
  })

  it('sends max_tokens to chat/completions', async () => {
    const { app } = await setup(() => chatCompletion('ok'))
    await chat(app, { max_tokens: 7 })
    expect(fake.seen[0].url).toBe('/v1/chat/completions')
    expect(fake.seen[0].body.max_tokens).toBe(7)
  })

  it('converts array content in system and assistant messages', async () => {
    const { app } = await setup(() => chatCompletion('ok'))
    const text = (t: string) => [{ type: 'text', text: t }]
    const res = await chat(app, {
      messages: [
        { role: 'system', content: text('be brief') },
        { role: 'user', content: 'a' },
        { role: 'assistant', content: text('b') },
        { role: 'user', content: 'c' },
      ],
    })
    expect(res.statusCode).toBe(200)
    const sent = JSON.stringify(fake.seen[0].body.messages)
    expect(sent).toContain('be brief')
    expect(fake.seen[0].body.messages[2].content).toBe('b')
  })

  it('returns 400 for invalid tool arguments', async () => {
    const { app } = await setup(() => chatCompletion('ok'))
    const res = await chat(app, {
      messages: [
        { role: 'assistant', tool_calls: [{ id: 'x', type: 'function', function: { name: 'f', arguments: '{oops' } }] },
      ],
    })
    expect(res.statusCode).toBe(400)
    expect(fake.seen).toHaveLength(0)
  })
})

describe('access control', () => {
  it.each([[undefined], ['wrong']])('rejects gateway key %s', async (key) => {
    const { app } = await setup(() => chatCompletion('ok'))
    const res = await app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: key ? { 'x-gateway-key': key } : {},
      payload: { model: 'r', messages: [] },
    })
    expect(res.statusCode).toBe(401)
    expect(fake.seen).toHaveLength(0)
  })

  it('accepts the key as a bearer token on OpenAI routes', async () => {
    const { app } = await setup(() => chatCompletion('ok'))
    const res = await app.inject({ method: 'GET', url: '/v1/models', headers: { authorization: `Bearer ${KEY}` } })
    expect(res.statusCode).toBe(200)
  })

  it('accepts a 10 MB body', async () => {
    const { app } = await setup(() => chatCompletion('ok'))
    const res = await chat(app, { messages: [{ role: 'user', content: 'x'.repeat(10 * 1024 * 1024) }] })
    expect(res.statusCode).toBe(200)
  })
})

describe('logging', () => {
  function capture() {
    const lines: string[] = []
    for (const level of ['info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(logger, level).mockImplementation(((...args: unknown[]) => {
        lines.push(
          JSON.stringify(args, (_k, v) => (v instanceof Error ? { ...v, message: v.message, stack: v.stack } : v)),
        )
      }) as never)
    }
    for (const method of ['log', 'warn', 'error'] as const) {
      vi.spyOn(console, method).mockImplementation((...args) => {
        lines.push(String(args.map((a) => JSON.stringify(a))))
      })
    }
    return lines
  }

  it.each([[false], [true]])('keeps prompts and keys out of logs (stream: %s)', async (stream) => {
    const { app } = await setup(() => ({
      kind: 'json',
      status: 500,
      body: { error: { message: 'echo SECRET-PROMPT key-one' } },
    }))
    const lines = capture()
    await chat(app, { stream, messages: [{ role: 'user', content: 'SECRET-PROMPT' }] })
    expect(lines.length).toBeGreaterThan(0)
    expect(lines.join('\n')).not.toContain('SECRET-PROMPT')
    expect(lines.join('\n')).not.toContain('key-one')
  })
})
