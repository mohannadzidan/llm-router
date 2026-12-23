import { describe, it, expect, afterEach, vi } from 'vitest'
import { chat, makeApp } from './testing/app'
import {
  chatCompletion,
  chatStream,
  failure,
  startFakeProvider,
  type Behavior,
  type FakeProvider,
  type SeenRequest,
} from './testing/fake-provider'
import type { ProviderEntry } from './config/types'

let fake: FakeProvider | undefined
afterEach(async () => {
  await fake?.close()
  fake = undefined
  vi.unstubAllGlobals()
})

const chain = [{ name: 'r', models: ['first:m', 'second:m'] }]

async function setup(
  handler: (req: SeenRequest, index: number) => Behavior,
  first: Partial<ProviderEntry> = {},
  routers = [{ name: 'r', models: ['first:m'] }],
) {
  fake = await startFakeProvider(handler)
  const at = (name: string, extra: Partial<ProviderEntry> = {}): ProviderEntry => ({
    provider: 'openai',
    name,
    api_key: `${name}-key`,
    base_url: `${fake!.url}/v1`,
    models: ['m'],
    ...extra,
  })
  return makeApp([at('first', first), at('second')], routers)
}

const sent = () => fake!.seen.map((s) => [s.headers.authorization, s.body.reasoning_effort])
const answer = (stream: boolean) => (stream ? chatStream('ok') : chatCompletion('ok'))

/** Refuses the field, as some models do. */
const refusing = (stream: boolean) => (req: SeenRequest) =>
  'reasoning_effort' in req.body ? failure(400) : answer(stream)

describe('reasoning_effort on /v1/chat/completions', () => {
  it.each([[false], [true]])('is sent to the model (stream: %s)', async (stream) => {
    const { app } = await setup(() => answer(stream))
    const res = await chat(app, { stream, reasoning_effort: 'low' })
    expect(res.payload).toContain('ok')
    expect(sent()).toEqual([['Bearer first-key', 'low']])
  })

  it('wins over the configured effort', async () => {
    const { app } = await setup(() => answer(false), { reasoning_effort: 'high' })
    await chat(app, { reasoning_effort: 'low' })
    expect(sent()).toEqual([['Bearer first-key', 'low']])
  })

  it.each([[{}], [{ reasoning_effort: null }]])(
    'leaves the configured effort alone when not set: %j',
    async (extra) => {
      const { app } = await setup(() => answer(false), { reasoning_effort: 'high' })
      await chat(app, extra)
      expect(sent()).toEqual([['Bearer first-key', 'high']])
    },
  )

  it('sends no effort when neither the request nor the model has one', async () => {
    const { app } = await setup(() => answer(false))
    await chat(app)
    expect(fake!.seen[0].body).not.toHaveProperty('reasoning_effort')
  })

  it.each([['lots'], [''], [3], [{}]])('refuses %j without calling a provider', async (reasoning_effort) => {
    const { app } = await setup(() => answer(false))
    const res = await chat(app, { reasoning_effort })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toMatchObject({ type: 'invalid_request_error' })
    expect(res.json().error.message).toContain('reasoning_effort')
    expect(fake!.seen).toHaveLength(0)
  })

  it('is sent to every target tried', async () => {
    const { app } = await setup((_r, i) => (i === 0 ? failure(500) : answer(false)), {}, chain)
    expect((await chat(app, { reasoning_effort: 'medium' })).statusCode).toBe(200)
    expect(sent()).toEqual([
      ['Bearer first-key', 'medium'],
      ['Bearer second-key', 'medium'],
    ])
  })

  it.each([[false], [true]])('asks a model that refuses it again without it (stream: %s)', async (stream) => {
    const { app, registry } = await setup(refusing(stream), {}, chain)
    const res = await chat(app, { stream, reasoning_effort: 'low' })
    expect(res.statusCode).toBe(200)
    expect(res.payload).toContain('ok')
    expect(sent()).toEqual([
      ['Bearer first-key', 'low'],
      ['Bearer first-key', undefined],
    ])
    expect(registry.getStatus()).toEqual([])
  })

  it('goes back to the configured effort when the requested one is refused', async () => {
    const { app } = await setup((req) => (req.body.reasoning_effort === 'low' ? failure(422) : answer(false)), {
      reasoning_effort: 'high',
    })
    expect((await chat(app, { reasoning_effort: 'low' })).statusCode).toBe(200)
    expect(sent().map(([, effort]) => effort)).toEqual(['low', 'high'])
  })

  it('still falls back when the model asked again fails', async () => {
    const { app } = await setup((_r, i) => [failure(400), failure(500), answer(false)][i], {}, chain)
    expect((await chat(app, { reasoning_effort: 'low' })).statusCode).toBe(200)
    expect(sent()).toEqual([
      ['Bearer first-key', 'low'],
      ['Bearer first-key', undefined],
      ['Bearer second-key', 'low'],
    ])
  })

  it('reports a request that is bad either way, asking only twice', async () => {
    const { app } = await setup(() => failure(400), {}, chain)
    expect((await chat(app, { reasoning_effort: 'low' })).statusCode).toBe(400)
    expect(sent()).toHaveLength(2)
  })

  it('does not ask again when the model would be sent the same effort', async () => {
    const { app } = await setup(() => failure(400), { reasoning_effort: 'low' })
    expect((await chat(app, { reasoning_effort: 'low' })).statusCode).toBe(400)
    expect(sent()).toHaveLength(1)
  })
})

describe('reasoning_effort and other providers', () => {
  /** Every provider fails, so that the whole chain is tried. */
  async function bodies(reasoning_effort?: string) {
    const seen: Record<string, any> = {}
    vi.stubGlobal('fetch', async (url: unknown, init: RequestInit) => {
      seen[new URL(String(url)).hostname] = JSON.parse(String(init.body))
      return new Response('{}', { status: 500 })
    })
    const providers = ['google', 'together', 'groq', 'anthropic'] as const
    const { app } = makeApp(
      providers.map((provider) => ({ provider, api_key: 'k', models: ['m'] })),
      [{ name: 'r', models: providers.map((p) => `${p}:m`) }],
    )
    await chat(app, { max_tokens: 10, ...(reasoning_effort && { reasoning_effort }) })
    const of = (name: string) => Object.entries(seen).find(([host]) => host.includes(name))![1]
    return { google: of('google'), together: of('together'), groq: of('groq'), anthropic: of('anthropic') }
  }

  it('sends the equivalent where there is one, and leaves it out elsewhere', async () => {
    const plain = await bodies()
    const { google, together, groq, anthropic } = await bodies('low')
    expect(groq).toEqual({ ...plain.groq, reasoning_effort: 'low' })
    expect(anthropic).toEqual({ ...plain.anthropic, output_config: { effort: 'low' } })
    expect(google).toEqual(plain.google)
    expect(together).toEqual(plain.together)
  })

  it('leaves out a level the provider does not have', async () => {
    expect(await bodies('minimal')).toEqual(await bodies())
  })
})
