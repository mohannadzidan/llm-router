import { describe, it, expect, afterEach, vi } from 'vitest'
import logger from './logger'
import { KEY, makeApp } from './testing/app'
import { failure, startFakeProvider, type Behavior, type FakeProvider } from './testing/fake-provider'
import type { ProviderEntry, RouterEntry } from './config/types'

const MODEL = 'claude-sonnet-5-5'
const LOGIN = 'Bearer sk-ant-oat-login'

const sse = (type: string, data: object = {}) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
const okStream: Behavior = { kind: 'sse', events: [sse('message_start'), sse('ping'), sse('message_stop')] }
const okJson: Behavior = {
  kind: 'json',
  body: { type: 'message' },
  headers: { 'anthropic-ratelimit-unified-status': 'allowed', 'x-custom': '1' },
}

const fakes: FakeProvider[] = []
afterEach(async () => {
  await Promise.all(fakes.splice(0).map((f) => f.close()))
})

async function start(...behaviors: Behavior[]) {
  const fake = await startFakeProvider((_r, i) => behaviors[Math.min(i, behaviors.length - 1)])
  fakes.push(fake)
  return fake
}

async function withFallbackPlatform(anthropic: Behavior[], platform: Behavior[] = [okJson]) {
  const claude = await start(...anthropic)
  const other = await start(...platform)
  const providers: ProviderEntry[] = [
    {
      provider: 'anthropic-compatible',
      name: 'openrouter',
      api_key: 'or-key',
      base_url: `${other.url}/api`,
      models: [MODEL],
      model_map: { [MODEL]: 'anthropic/claude-sonnet-5.5' },
    },
  ]
  const routers: RouterEntry[] = [{ name: MODEL, models: [`claude-subscription:${MODEL}`, `openrouter:${MODEL}`] }]
  const { app } = makeApp(providers, routers, { anthropicUrl: claude.url })
  return { app, claude, other }
}

const raw = `{"model":"${MODEL}",  "messages":[{"role":"user","content":"héllo"}],"system":[{"type":"text","text":"x","cache_control":{"type":"ephemeral"}}]}`
const headers = {
  'content-type': 'application/json',
  'x-gateway-key': KEY,
  authorization: LOGIN,
  'anthropic-version': '2023-06-01',
  'anthropic-beta': 'oauth-2025-04-20,context-1m',
}
const send = (app: ReturnType<typeof makeApp>['app'], payload = raw, url = '/v1/messages?beta=true', extra = {}) =>
  app.inject({ method: 'POST', url, headers: { ...headers, ...extra }, payload })
const streaming = raw.replace('{', '{"stream":true,')

describe('subscription passthrough', () => {
  async function setup(...behaviors: Behavior[]) {
    const claude = await start(...behaviors)
    return { claude, app: makeApp([], [], { anthropicUrl: claude.url }).app }
  }

  it('forwards body and headers unchanged, minus the gateway key', async () => {
    const { app, claude } = await setup(okJson)
    await send(app)
    const seen = claude.seen[0]
    expect(seen.url).toBe('/v1/messages?beta=true')
    expect(seen.raw).toBe(raw)
    expect(seen.headers.authorization).toBe(LOGIN)
    expect(seen.headers['anthropic-beta']).toBe(headers['anthropic-beta'])
    expect(seen.headers['anthropic-version']).toBe('2023-06-01')
    expect(seen.headers['x-gateway-key']).toBeUndefined()
  })

  it('returns the response and rate limit headers', async () => {
    const { app } = await setup(okJson)
    const res = await send(app)
    expect(res.payload).toBe('{"type":"message"}')
    expect(res.headers['anthropic-ratelimit-unified-status']).toBe('allowed')
  })

  it('relays a stream unchanged', async () => {
    const { app } = await setup(okStream)
    const res = await send(app, streaming)
    expect(res.headers['content-type']).toBe('text/event-stream')
    expect(res.payload).toBe((okStream as { events: string[] }).events.join(''))
  })

  it.each([[401], [429], [529]])('returns a %i error unchanged, every time', async (status) => {
    const { app, claude } = await setup(failure(status, { 'retry-after': '9' }))
    for (let i = 0; i < 4; i++) {
      const res = await send(app)
      expect(res.statusCode).toBe(status)
      expect(res.headers['retry-after']).toBe('9')
      expect(res.json().error.message).toBe(`upstream ${status}`)
    }
    expect(claude.seen).toHaveLength(4)
  })

  it('logs why a request was refused, without the provider message', async () => {
    const { app } = await setup({
      kind: 'json',
      status: 429,
      headers: { 'retry-after': '9', 'anthropic-ratelimit-unified-status': 'rejected' },
      body: { type: 'error', error: { type: 'rate_limit_error', message: 'SECRET-PROMPT' } },
    })
    const warn = vi.spyOn(logger, 'warn')
    await send(app)
    expect(warn.mock.calls[0][0]).toMatchObject({
      errorType: 'rate_limit_error',
      limitStatus: 'rejected',
      retryAfterSecs: 9,
    })
    expect(JSON.stringify(warn.mock.calls)).not.toContain('SECRET-PROMPT')
    warn.mockRestore()
  })

  it('reports a broken stream as an error event', async () => {
    const { app } = await setup({ kind: 'sse', events: [sse('message_start')], cut: true })
    const res = await send(app, streaming)
    expect(res.payload).toContain('event: error')
  })

  it('forwards token counting', async () => {
    const { app, claude } = await setup(okJson)
    await send(app, raw, '/v1/messages/count_tokens?beta=true')
    expect(claude.seen[0].url).toBe('/v1/messages/count_tokens?beta=true')
  })

  it('needs both the gateway key and a login', async () => {
    const { app, claude } = await setup(okJson)
    expect(
      (await send(app, raw, '/v1/messages', { 'x-gateway-key': 'no', authorization: `Bearer ${KEY}` })).statusCode,
    ).toBe(401)
    expect((await send(app, raw, '/v1/messages', { authorization: '' })).statusCode).toBe(401)
    expect(claude.seen).toHaveLength(0)
  })

  it('rejects a model that is neither routed nor Claude', async () => {
    const { app, claude } = await setup(okJson)
    expect((await send(app, raw.replace(MODEL, 'gpt-x'))).statusCode).toBe(400)
    expect(claude.seen).toHaveLength(0)
  })
})

describe('fallback to an Anthropic-compatible platform', () => {
  it.each([
    ['a 429', failure(429), raw],
    ['a streaming 529', failure(529), streaming],
    [
      'an error as the first stream event',
      { kind: 'sse', events: [sse('error', { error: { type: 'overloaded_error' } })] } as Behavior,
      streaming,
    ],
  ])('takes over after %s', async (_name, first, payload) => {
    const { app, other } = await withFallbackPlatform([first], [payload === streaming ? okStream : okJson])
    const res = await send(app, payload)
    expect(res.statusCode).toBe(200)
    expect(other.seen).toHaveLength(1)
  })

  it('sends only the platform key, never the login', async () => {
    const { app, other } = await withFallbackPlatform([failure(429)])
    await send(app)
    const seen = other.seen[0]
    expect(seen.url).toBe('/api/v1/messages?beta=true')
    expect(seen.headers.authorization).toBe('Bearer or-key')
    expect(seen.headers['anthropic-beta']).toBe('context-1m')
    expect(seen.body.model).toBe('anthropic/claude-sonnet-5.5')
    expect(JSON.stringify(seen.headers) + seen.raw).not.toContain('sk-ant-oat')
    expect(JSON.stringify(seen.headers)).not.toContain(KEY)
  })

  it('skips the subscription while it is rate limited', async () => {
    const { app, claude, other } = await withFallbackPlatform([failure(429, { 'retry-after': '60' })])
    await send(app)
    await send(app)
    expect(claude.seen).toHaveLength(1)
    expect(other.seen).toHaveLength(2)
  })

  it('returns a rejected login to Claude Code instead of falling back', async () => {
    const { app, other } = await withFallbackPlatform([failure(401)])
    expect((await send(app)).statusCode).toBe(401)
    expect(other.seen).toHaveLength(0)
  })

  it('does not follow a redirect with the login', async () => {
    const elsewhere = await start(okJson)
    const { app } = await withFallbackPlatform([
      { kind: 'json', status: 307, body: {}, headers: { location: elsewhere.url } },
    ])
    await send(app)
    expect(elsewhere.seen).toHaveLength(0)
  })
})
