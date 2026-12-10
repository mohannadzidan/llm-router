import { describe, it, expect, afterEach } from 'vitest'
import { openDatabase } from './db'
import { InputSizes, sizeOf } from './router/context-limit'
import { usage } from './db/schema'
import type { Policy } from './health/policies'
import { chat, KEY, makeApp, openaiAt, route } from './testing/app'
import {
  chatCompletion,
  chatStream,
  slowReasoningStream,
  startFakeProvider,
  type Behavior,
  type FakeProvider,
} from './testing/fake-provider'
import { modelMetrics } from './usage/queries'
import { databaseRecorder } from './usage/recorder'

let fake: FakeProvider
afterEach(async () => {
  await fake?.close()
})

async function setup(policies: Policy[], handler: (index: number) => Behavior, keys = ['key-one', 'key-two']) {
  fake = await startFakeProvider((_req, i) => handler(i))
  const db = openDatabase(':memory:')
  const providers = openaiAt(fake.url, ...keys).map((p) => ({ ...p, policies }))
  const made = makeApp(providers, route, { usage: databaseRecorder(db) })
  return { ...made, db, rows: () => db.select().from(usage).all() }
}

const firstToken: Policy = { type: 'first_token', enabled: true, seconds: 0.2 }
const silent: Behavior = { kind: 'sse', delayMs: 5_000, events: [] }

describe('first-token limit', () => {
  it('moves on to the next target before anything reached the client', async () => {
    const { app, rows } = await setup([firstToken], (i) => (i === 0 ? silent : chatStream('quick')))
    const res = await chat(app, { stream: true })
    expect(res.payload).toContain('quick')
    expect(rows().map((r) => r.status)).toEqual([504, 200])
    expect(rows()[0].violations).toEqual([{ policy: 'first_token', message: expect.stringContaining('after 0.2s') }])
    expect(rows()[1].violations).toBeNull()
    expect(rows()[1].firstTokenMs).toBeGreaterThanOrEqual(0)
  })

  it('counts thinking the SDK does not read as the start of the answer', async () => {
    const { app, rows } = await setup([firstToken], () => slowReasoningStream('thought it over', 100, 8))
    expect((await chat(app, { stream: true })).payload).toContain('thought it over')
    expect(rows().map((r) => r.status)).toEqual([200])
    expect(rows()[0].durationMs - rows()[0].firstTokenMs!).toBeGreaterThan(500)
  })

  it('does not cut off the last target there is', async () => {
    const { app } = await setup([firstToken], () => slowReasoningStream('slow but sure', 150, 3), ['only'])
    expect((await chat(app, { stream: true })).payload).toContain('slow but sure')
  })
})

describe('first-token limit on passthrough', () => {
  it('waits for a block to open, not just for the stream to start', async () => {
    const event = (type: string, extra = {}) => `event: ${type}\ndata: ${JSON.stringify({ type, ...extra })}\n\n`
    const started = event('message_start', { message: { usage: { input_tokens: 1 } } })
    fake = await startFakeProvider((_req, i) =>
      i === 0
        ? { kind: 'sse', delayMs: 150, events: [started, ...Array.from({ length: 30 }, () => event('ping'))] }
        : {
            kind: 'sse',
            events: [started, event('content_block_start', { index: 0 }), event('message_stop')],
          },
    )
    const providers = ['one', 'two'].map((api_key) => ({
      provider: 'anthropic-compatible' as const,
      api_key,
      base_url: fake.url,
      models: ['m'],
      policies: [firstToken],
    }))
    const { app } = makeApp(providers, [{ name: 'r', models: ['anthropic-compatible:m'] }])
    const res = await app.inject({
      method: 'POST',
      url: '/v1/messages',
      headers: { 'x-gateway-key': KEY, 'content-type': 'application/json' },
      payload: { model: 'r', stream: true, max_tokens: 10, messages: [{ role: 'user', content: 'hi' }] },
    })
    expect(res.payload).toContain('content_block_start')
    expect(res.payload).not.toContain('ping')
    expect(fake.seen).toHaveLength(2)
  })
})

describe('output speed', () => {
  const speed: Policy = { type: 'output_rate', enabled: true, tokensPerSecond: 1000, minTokens: 5 }
  const once: Policy = { type: 'consecutive_failures', enabled: true, count: 1 }
  const slow: Behavior = {
    kind: 'sse',
    delayMs: 100,
    events: [
      `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { content: 'a' }, finish_reason: null }] })}\n\n`,
      `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 20, total_tokens: 21 } })}\n\n`,
      'data: [DONE]\n\n',
    ],
  }

  it('pauses a target that answered too slowly, after delivering the answer', async () => {
    const { app, registry, rows, db } = await setup([once, speed], () => slow)
    const res = await chat(app, { stream: true })
    expect(res.payload).toContain('[DONE]')
    const [target] = registry.getModelsForRouter('r')
    expect(registry.health.remainingMs(target)).toBeGreaterThan(0)
    expect(registry.health.reason(target)).toMatch(/^failed: too slow at \d+(\.\d)? tokens\/s$/)
    // Both the limit it broke and the rule that paused it.
    expect(rows()[0].violations?.map((v) => v.policy)).toEqual(['output_rate', 'consecutive_failures'])
    expect(rows()[0].violations?.[1].message).toBe('1 failure in a row (the limit is 1). Paused for 10s.')
    const [measured] = modelMetrics(db)
    expect(measured).toMatchObject({ provider: 'openai', model: 'm', requests: 1, failed: 1 })
    expect(measured.tokensPerSecond).toBeLessThan(1000)
  })

  it('says nothing about answers too short to time', async () => {
    const { app, registry } = await setup([once, { ...speed, minTokens: 50 }], () => slow)
    await chat(app, { stream: true })
    expect(registry.health.remainingMs(registry.getModelsForRouter('r')[0])).toBe(0)
  })
})

describe('context limit', () => {
  const limit: Policy = { type: 'context_limit', enabled: true, percent: 80 }

  async function chain(windows: number[], content: string) {
    fake = await startFakeProvider(() => chatCompletion('ok'))
    const db = openDatabase(':memory:')
    const providers = windows.map((context_window, i) => ({
      provider: 'openai' as const,
      api_key: `key-${i}`,
      base_url: `${fake.url}/v1`,
      models: [`m${i}`],
      policies: [limit],
      model_settings: { [`m${i}`]: { context_window } },
    }))
    const routers = [{ name: 'r', models: windows.map((_, i) => `openai:m${i}`) }]
    const { app } = makeApp(providers, routers, { usage: databaseRecorder(db) })
    expect((await chat(app, { messages: [{ role: 'user', content }] })).statusCode).toBe(200)
    return db.select().from(usage).all()
  }

  it('leaves out a model the request would nearly fill, and says so', async () => {
    const [row] = await chain([1_000, 100_000], 'x'.repeat(4_000))
    expect(row.model).toBe('m1')
    expect(row.violations).toEqual([
      { policy: 'context_limit', message: expect.stringContaining('skipped m0 (over 80%') },
    ])
  })

  it('keeps a model with room', async () => {
    const [row] = await chain([1_000, 100_000], 'short')
    expect(row.model).toBe('m0')
    expect(row.violations).toBeNull()
  })

  it('tries the roomiest when none has room', async () => {
    const [row] = await chain([1_000, 2_000], 'x'.repeat(40_000))
    expect(row.model).toBe('m1')
  })

  it('corrects its guess from what a session was charged', () => {
    const sizes = new InputSizes()
    const size = sizeOf(JSON.stringify({ text: 'x'.repeat(10_000), data: 'A'.repeat(5_000) }))
    expect(size.images).toBe(1)
    const before = sizes.estimate('s', size)
    sizes.learn('s', size, { input: 100, cacheRead: size.characters / 2 + 1500 })
    expect(sizes.estimate('s', size)).toBeGreaterThan(before)
    expect(sizes.estimate('other', size)).toBe(before)
  })
})
