import http from 'http'
import type { AddressInfo } from 'net'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { chat, KEY, makeApp, openaiAt, route } from './testing/app'
import {
  chatCompletion,
  chatStream,
  failure,
  startFakeProvider,
  type Behavior,
  type FakeProvider,
} from './testing/fake-provider'

let fake: FakeProvider
afterEach(async () => {
  await fake?.close()
})

async function setup(handler: (index: number) => Behavior, keys = ['key-one', 'key-two']) {
  fake = await startFakeProvider((_req, i) => handler(i))
  return makeApp(openaiAt(fake.url, ...keys), route, { timeouts: { firstOutputMs: 200, requestMs: 200 } })
}

describe('fallback rules', () => {
  it.each([[false], [true]])('returns a 400 without fallback (stream: %s)', async (stream) => {
    const { app } = await setup(() => failure(400))
    const res = await chat(app, { stream })
    expect(res.statusCode).toBe(400)
    expect(fake.seen).toHaveLength(1)
  })

  it.each([[false], [true]])('moves on from a hung provider (stream: %s)', async (stream) => {
    const { app } = await setup((i) => (i === 0 ? { kind: 'hang' } : stream ? chatStream('ok') : chatCompletion('ok')))
    const res = await chat(app, { stream })
    expect(res.payload).toContain('ok')
    expect(fake.seen).toHaveLength(2)
  })

  it.each([
    [500, 500],
    [401, 401],
    [429, 429],
  ])('reports %i when every target fails with it', async (upstream, expected) => {
    const { app } = await setup(() => failure(upstream))
    expect((await chat(app)).statusCode).toBe(expected)
  })

  it('reports 504 when every target hangs', async () => {
    const { app } = await setup(() => ({ kind: 'hang' }))
    expect((await chat(app)).statusCode).toBe(504)
  })

  it('stops calling a target that keeps failing and says when to retry', async () => {
    const { app } = await setup(() => failure(500), ['key-one'])
    for (let i = 0; i < 3; i++) await chat(app)
    const res = await chat(app)
    expect(res.statusCode).toBe(503)
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0)
    expect(fake.seen).toHaveLength(3)
  })

  it.each([[false], [true]])('aborts the provider call when the client leaves (stream: %s)', async (stream) => {
    fake = await startFakeProvider(() => ({ kind: 'hang' }))
    const { app, registry } = makeApp(openaiAt(fake.url, 'key-one', 'key-two'), route)
    await app.listen({ port: 0, host: '127.0.0.1' })
    const { port } = app.server.address() as AddressInfo

    const req = http.request({
      port,
      method: 'POST',
      path: '/v1/chat/completions',
      headers: { 'content-type': 'application/json', 'x-gateway-key': KEY },
    })
    req.on('error', () => {})
    req.end(JSON.stringify({ model: 'r', stream, messages: [{ role: 'user', content: 'hi' }] }))
    await vi.waitFor(() => expect(fake.seen).toHaveLength(1))
    req.destroy()

    await vi.waitFor(() => expect(fake.aborted()).toBe(1))
    expect(fake.seen).toHaveLength(1)
    expect(registry.health.remainingMs(registry.getModelsForRouter('r')[0])).toBe(0)
    await app.close()
  })
})
