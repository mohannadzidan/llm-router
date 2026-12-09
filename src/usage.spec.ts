import { describe, it, expect, afterEach } from 'vitest'
import { buildApp } from './app'
import { openDatabase } from './db'
import { usage } from './db/schema'
import { ModelRegistry } from './registry/model-registry'
import { databaseRecorder } from './usage/recorder'
import * as queries from './usage/queries'
import { KEY } from './testing/app'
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
    expect(queries.requests(db, 'b', {}, page, 'ok')).toMatchObject({ total: 0, requests: [] })
    expect(queries.requests(db, 'b', {}, page, 'failed').total).toBe(1)
    expect(queries.requests(db, 'b', {}, page, 500).total).toBe(1)
    // The codes on offer do not depend on the one chosen.
    expect(queries.requests(db, 'b', {}, page, 'ok').statuses).toEqual([{ status: 500, count: 1 }])
  })

  it('filters by date range and starts days at the viewer midnight', () => {
    const db = seeded()
    expect(queries.summary(db, { from: START + 2 * HOUR, to: START + 31 * HOUR }, 'day', 0).totals.input).toBe(60)
    expect(queries.summary(db, {}, 'day', -120).timeline[0].start - START).toBe(-22 * HOUR)
  })
})
