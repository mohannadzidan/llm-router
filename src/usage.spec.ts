import { describe, it, expect, afterEach } from 'vitest'
import { buildApp } from './app'
import { openDatabase } from './db'
import { usage } from './db/schema'
import { ModelRegistry } from './registry/model-registry'
import { databaseRecorder } from './usage/recorder'
import { fillCosts, priceHistory } from './usage/cost'
import * as queries from './usage/queries'
import { performance } from './usage/performance'
import { KEY, makeApp } from './testing/app'
import { failure, startFakeProvider, type Behavior, type FakeProvider } from './testing/fake-provider'
import type { Config } from './config/types'

const fakes: FakeProvider[] = []
afterEach(async () => {
  await Promise.all(fakes.splice(0).map((f) => f.close()))
})

async function start(...behaviors: Behavior[]) {
  const fake = await startFakeProvider((_r, i) => behaviors[Math.min(i, behaviors.length - 1)])
  fakes.push(fake)
  return fake
}

const sse = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
const claudeUsage = { input_tokens: 3, cache_creation_input_tokens: 20, cache_read_input_tokens: 100, output_tokens: 1 }
const claudeJson: Behavior = { kind: 'json', body: { type: 'message', usage: { ...claudeUsage, output_tokens: 9 } } }
const claudeEvents = [
  sse('message_start', { message: { usage: claudeUsage } }),
  sse('content_block_delta', { delta: { type: 'text_delta', text: 'héllo "usage"' } }),
  sse('message_delta', { usage: { output_tokens: 9 } }),
  sse('message_stop', {}),
]
const openAiUsage = {
  prompt_tokens: 10,
  completion_tokens: 4,
  total_tokens: 14,
  prompt_tokens_details: { cached_tokens: 6 },
}
const openAiJson: Behavior = {
  kind: 'json',
  body: {
    id: 'c',
    object: 'chat.completion',
    created: 1,
    model: 'm',
    choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
    usage: openAiUsage,
  },
}
const openAiEvents: Behavior = {
  kind: 'sse',
  events: [
    `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }] })}\n\n`,
    `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [], usage: openAiUsage })}\n\n`,
    'data: [DONE]\n\n',
  ],
}

function setup(config: Config, anthropicUrl?: string) {
  const db = openDatabase(':memory:')
  const app = buildApp(new ModelRegistry(config), { gatewayKey: KEY, anthropicUrl, usage: databaseRecorder(db) })
  const send = (url: string, model: string, extra: object = {}, headers: object = {}) =>
    app.inject({
      method: 'POST',
      url,
      headers: { 'x-gateway-key': KEY, authorization: 'Bearer login', ...headers },
      payload: { model, max_tokens: 10, messages: [{ role: 'user', content: 'hi' }], ...extra },
    })
  return { db, send, rows: () => db.select().from(usage).all() }
}

const other = (url: string): Config => ({
  providers: [{ provider: 'openai', name: 'nv', api_key: 'k', base_url: `${url}/v1`, models: ['m'] }],
  routers: [
    { name: 'r', models: ['nv:m'] },
    { name: 'claude-x', models: ['claude-subscription:claude-x', 'nv:m'] },
  ],
})

const claudeCounts = { inputTokens: 3, outputTokens: 9, cacheReadTokens: 100, cacheWriteTokens: 20 }
const openAiCounts = { inputTokens: 4, outputTokens: 4, cacheReadTokens: 6, cacheWriteTokens: 0 }

describe('recorded usage', () => {
  it.each([[false], [true]])('counts a passthrough and leaves it unchanged (stream: %s)', async (stream) => {
    const claude = await start(stream ? { kind: 'sse', events: claudeEvents } : claudeJson)
    const { send, rows } = setup({ providers: [], routers: [] }, claude.url)
    const res = await send('/v1/messages', 'claude-x', { stream }, { 'x-claude-code-session-id': 's1' })
    expect(res.payload).toBe(stream ? claudeEvents.join('') : JSON.stringify((claudeJson as { body: unknown }).body))
    expect(rows()).toMatchObject([
      {
        api: 'anthropic',
        sessionId: 's1',
        provider: 'claude-subscription',
        model: 'claude-x',
        status: 200,
        ...claudeCounts,
      },
    ])
  })

  it.each([
    ['/v1/messages', false],
    ['/v1/messages', true],
    ['/v1/chat/completions', false],
    ['/v1/chat/completions', true],
  ])('counts %s on another provider (stream: %s)', async (url, stream) => {
    const fake = await start(stream ? openAiEvents : openAiJson)
    const { send, rows } = setup(other(fake.url))
    await send(url, 'r', { stream })
    expect(rows()).toMatchObject([
      { sessionId: null, requestedModel: 'r', provider: 'nv', model: 'm', status: 200, ...openAiCounts },
    ])
  })

  it('counts a fallback against the model that answered', async () => {
    const claude = await start(failure(429))
    const fake = await start(openAiJson)
    const { send, rows } = setup(other(fake.url), claude.url)
    await send('/v1/messages', 'claude-x')
    expect(rows()).toMatchObject([
      { provider: 'claude-subscription', status: 429, inputTokens: 0 },
      { provider: 'nv', status: 200, ...openAiCounts },
    ])
  })

  it('keeps what was reported when a stream breaks off', async () => {
    const claude = await start({ kind: 'sse', events: claudeEvents.slice(0, 2), cut: true })
    const { send, rows } = setup({ providers: [], routers: [] }, claude.url)
    await send('/v1/messages', 'claude-x', { stream: true })
    expect(rows()).toMatchObject([{ status: 502, inputTokens: 3, cacheReadTokens: 100 }])
  })

  it('does not count token counting', async () => {
    const claude = await start({ kind: 'json', body: { input_tokens: 5 } })
    const { send, rows } = setup({ providers: [], routers: [] }, claude.url)
    await send('/v1/messages/count_tokens', 'claude-x')
    expect(rows()).toEqual([])
  })
})

describe('request details', () => {
  const KEY_VALUE = 'sk-provider-key-value'

  async function record(behavior: Behavior) {
    const fake = await startFakeProvider(() => behavior)
    fakes.push(fake)
    const db = openDatabase(':memory:')
    const { app } = makeApp(
      [
        {
          provider: 'anthropic-compatible',
          name: 'other',
          api_key: KEY_VALUE,
          base_url: fake.url,
          models: ['m'],
          headers: { 'X-Team': 'team-secret-value', 'X-Title': 'router' },
        },
      ],
      [{ name: 'm', models: ['other:m'] }],
      { usage: databaseRecorder(db) },
    )
    await app.inject({
      method: 'POST',
      url: '/v1/messages',
      headers: { 'x-gateway-key': KEY, 'content-type': 'application/json' },
      payload: { model: 'm', messages: [{ role: 'user', content: 'x'.repeat(3000) }] },
    })
    const [row] = queries.requests(db, undefined, {}, { limit: 1, offset: 0 }).requests
    return { ...queries.request(db, row.id)!, stored: JSON.stringify(queries.request(db, row.id)) }
  }

  it('keeps a failure with its bodies cut short and secrets masked', async () => {
    const { details, stored } = await record({
      kind: 'json',
      status: 404,
      body: { error: { message: `no such model for ${KEY_VALUE} ${'y'.repeat(3000)}` } },
      headers: { 'set-cookie': 'session=abcdef123456', 'x-ratelimit-remaining-tokens': '10' },
    })
    expect(details).toMatchObject({ method: 'POST', responseStatus: 404 })
    expect(details!.url).toContain('/v1/messages')
    expect(details!.requestHeaders).toMatchObject({ authorization: '[hidden]', 'x-team': '[hidden]' })
    expect(details!.responseHeaders).toMatchObject({ 'set-cookie': '[hidden]', 'x-ratelimit-remaining-tokens': '10' })
    expect(details!.requestBody).toHaveLength(1000)
    expect(details!.responseBody).toHaveLength(1000)
    expect(details!.responseBody).toContain('no such model for [hidden]')
    expect(stored).not.toMatch(/sk-provider|team-secret|abcdef123456/)
  })

  it('keeps no body of a request that worked', async () => {
    const { details } = await record({ kind: 'json', body: { type: 'message', content: 'private answer' } })
    expect(details!.requestHeaders.authorization).toBe('[hidden]')
    expect(details).toMatchObject({ responseStatus: 200, requestBody: null, responseBody: null, error: null })
  })
})

describe('usage queries', () => {
  const HOUR = 3_600_000
  const START = 20_000 * 24 * HOUR
  function seeded() {
    const db = openDatabase(':memory:')
    let now = 0
    const recorder = databaseRecorder(db, () => now)
    const add = (at: number, sessionId: string | null, model: string, input: number, status = 200) => {
      now = START + at
      const track = recorder.start({ api: 'anthropic', sessionId, requestedModel: model, provider: 'p', model })
      track.tokens({ input, output: 1, cacheRead: 2 })
      track.end(status)
    }
    add(1 * HOUR, 'a', 'x', 10)
    add(2 * HOUR, 'a', 'y', 20)
    add(30 * HOUR, 'b', 'x', 40, 500)
    add(31 * HOUR, null, 'x', 80)
    return db
  }

  it('adds up across models, sessions and time', () => {
    const db = seeded()
    const { totals, byModel, timeline } = queries.summary(db, {}, 'day', 0)
    expect(totals).toMatchObject({ requests: 4, failed: 1, input: 150, output: 4, cacheRead: 8 })
    const sum = (list: Array<{ input: number }>) => list.reduce((n, r) => n + r.input, 0)
    expect(sum(byModel)).toBe(150)
    expect(sum(timeline)).toBe(150)
    expect(timeline.map((t) => t.start - START)).toEqual([0, 24 * HOUR])
    expect(sum(queries.sessions(db, {}, { limit: 10, offset: 0 }).sessions)).toBe(150)
    expect(queries.sessions(db, {}, { limit: 10, offset: 0 }).sessions.map((s) => s.sessionId)).toEqual([
      'none',
      'b',
      'a',
    ])
    expect(queries.session(db, 'a', {}).byModel.map((m) => m.model)).toEqual(['x', 'y'])
    expect(queries.session(db, 'none', {}).totals.input).toBe(80)
  })

  it('pages sessions and requests, and filters requests by status', () => {
    const db = seeded()
    const last = queries.sessions(db, {}, { limit: 2, offset: 2 })
    expect(last.total).toBe(3)
    expect(last.sessions.map((s) => s.sessionId)).toEqual(['a'])

    const second = queries.requests(db, 'a', {}, { limit: 1, offset: 1 })
    expect(second.total).toBe(2)
    expect(second.requests.map((r) => r.model)).toEqual(['x'])

    const page = { limit: 10, offset: 0 }
    expect(queries.requests(db, 'b', {}, page, { status: 'ok' })).toMatchObject({ total: 0, requests: [] })
    expect(queries.requests(db, 'b', {}, page, { status: 'failed' }).total).toBe(1)
    expect(queries.requests(db, 'b', {}, page, { status: 500 }).total).toBe(1)
    // The codes on offer do not depend on the one chosen.
    expect(queries.requests(db, 'b', {}, page, { status: 'ok' }).statuses).toEqual([{ status: 500, count: 1 }])
  })

  it('filters requests by provider and model, and offers those that answered', () => {
    const db = seeded()
    const page = { limit: 10, offset: 0 }
    const found = queries.requests(db, undefined, {}, page, { provider: 'p', model: 'y' })
    expect(found.total).toBe(1)
    expect(found.statuses).toEqual([{ status: 200, count: 1 }])
    // So that another one can be chosen.
    expect(found.models.map((m) => m.model)).toEqual(['x', 'y'])
    expect(queries.requests(db, undefined, {}, page, { provider: 'other' }).total).toBe(0)
  })

  it('reports outcomes and speed per provider, model and name asked for', () => {
    const db = openDatabase(':memory:')
    let now = START
    const recorder = databaseRecorder(db, () => now)
    const add = (provider: string, status: number, firstTokenMs?: number) => {
      const track = recorder.start({ api: 'openai', sessionId: null, requestedModel: 'chain', provider, model: 'm' })
      const startedAt = now
      if (firstTokenMs !== undefined) {
        now += firstTokenMs
        track.firstToken()
        track.tokens({ output: 100 })
        now += 2000
      }
      track.end(status)
      now = startedAt
    }
    add('a', 429)
    add('a', 504)
    add('a', 499)
    add('a', 200, 100)
    add('b', 200, 300)

    const report = performance(db, {}, 'day', 0)
    expect(report.totals).toMatchObject({
      attempts: 5,
      outcomes: { ok: 2, rateLimited: 1, timedOut: 1, cancelled: 1 },
      firstTokenMs: 200,
      slowFirstTokenMs: 290,
      tokensPerSecond: 50,
    })
    expect(report.providers.map((p) => [p.provider, p.attempts])).toEqual([
      ['a', 4],
      ['b', 1],
    ])
    expect(report.routes.map((r) => [r.requested, r.provider, r.attempts, r.ok])).toEqual([
      ['chain', 'a', 4, 1],
      ['chain', 'b', 1, 1],
    ])

    const narrowed = performance(db, {}, 'day', 0, 'b')
    expect(narrowed.totals.attempts).toBe(1)
    // The others stay on offer.
    expect(narrowed.providerNames).toEqual(['a', 'b'])
  })

  it('filters by date range and starts days at the viewer midnight', () => {
    const db = seeded()
    expect(queries.summary(db, { from: START + 2 * HOUR, to: START + 31 * HOUR }, 'day', 0).totals.input).toBe(60)
    expect(queries.summary(db, {}, 'day', -120).timeline[0].start - START).toBe(-22 * HOUR)
  })
})

describe('priceHistory', () => {
  it('prices requests recorded under an ID or a name since removed, and zeroes empty ones', async () => {
    const db = openDatabase(':memory:')
    const record = (model: string, input: number) => {
      const tracker = databaseRecorder(db).start({
        api: 'openai',
        sessionId: 's',
        requestedModel: 'r',
        provider: 'p',
        model,
      })
      tracker.tokens({ input })
      tracker.end(200)
    }
    record('org/long-id', 1_000_000)
    record('removed', 0)
    const registry = new ModelRegistry({
      providers: [
        {
          provider: 'openai',
          name: 'p',
          api_key: 'k',
          models: ['short'],
          model_map: { short: 'org/long-id' },
          model_settings: { short: { price: { input: 3, output: 1 } } },
        },
      ],
      routers: [],
    })
    await priceHistory(db, registry)
    expect(queries.session(db, 's', {}).totals).toMatchObject({ cost: 3, unpriced: 0 })
    expect(
      db
        .select()
        .from(usage)
        .all()
        .map((r) => r.costUsd),
    ).toEqual([3, 0])
  })
})

describe('cost', () => {
  const price = { input: 2, output: 10, cacheRead: 0.5 }
  const record = (db: ReturnType<typeof openDatabase>, withPrice: boolean) => {
    const tracker = databaseRecorder(db).start({
      api: 'openai',
      sessionId: 's',
      requestedModel: 'r',
      provider: 'p',
      model: 'm',
      ...(withPrice && { price }),
    })
    // Cache writes have no price of their own here, so count as input.
    tracker.tokens({ input: 1000, output: 100, cacheRead: 4000, cacheWrite: 500 })
    tracker.end(200)
  }

  it('estimates each request, and says how many have no price', () => {
    const db = openDatabase(':memory:')
    record(db, true)
    record(db, false)
    expect(queries.session(db, 's', {}).totals).toMatchObject({ cost: 0.006, unpriced: 1 })
  })

  it('prices earlier requests once, never repricing them', () => {
    const db = openDatabase(':memory:')
    record(db, false)
    fillCosts(db, 'p', 'm', price)
    fillCosts(db, 'p', 'm', { input: 100, output: 100 })
    expect(queries.session(db, 's', {}).totals).toMatchObject({ cost: 0.006, unpriced: 0 })
  })
})
