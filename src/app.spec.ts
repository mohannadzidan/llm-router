import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { KEY as GATEWAY, makeApp } from './testing/app'
import { buildApp } from './app'
import { ModelRegistry } from './registry/model-registry'
import type { Config } from './config/types'

const config: Config = {
  providers: [{ provider: 'openai', api_key: 'sk-test', models: ['gpt-4o'] }],
  routers: [{ name: 'fast', models: ['openai:gpt-4o'] }],
}

const registry = new ModelRegistry(config)
const app = buildApp(registry, { gatewayKey: 'k' })
const headers = { 'x-gateway-key': 'k' }

beforeAll(async () => {
  await app.ready()
})
afterAll(async () => {
  await app.close()
})

describe('GET /v1/models', () => {
  it('returns router list', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/models', headers })
    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.payload)
    expect(body.object).toBe('list')
    expect(body.data).toHaveLength(1)
    expect(body.data[0].id).toBe('fast')
    expect(body.data[0].owned_by).toBe('physar')
  })
})

describe('listed models', () => {
  it('adds the ones marked as listed to the chains', async () => {
    const { app: listing } = makeApp(
      [{ provider: 'openai', api_key: 'k', models: ['shown', 'hidden'], model_settings: { shown: { listed: true } } }],
      [{ name: 'chain', models: ['openai:hidden'] }],
    )
    const res = await listing.inject({ method: 'GET', url: '/v1/models', headers: { 'x-gateway-key': GATEWAY } })
    expect(res.json().data.map((m: { id: string }) => m.id)).toEqual(['chain', 'openai:shown'])
  })
})

describe('POST /v1/chat/completions', () => {
  it('returns 400 for unknown router', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers,
      payload: { model: 'nonexistent', messages: [{ role: 'user', content: 'hi' }] },
    })
    expect(res.statusCode).toBe(400)
    expect(JSON.parse(res.payload).error.type).toBe('invalid_request_error')
  })

  it('returns 400 for missing messages', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers,
      payload: { model: 'fast' },
    })
    expect(res.statusCode).toBe(400)
  })

  it('returns 429 when all models throttled', async () => {
    const model = registry.getModelsForRouter('fast')[0]
    // Force throttle
    registry.health.failure(model, 'rate_limit')

    const res = await app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers,
      payload: { model: 'fast', messages: [{ role: 'user', content: 'hi' }] },
    })
    expect(res.statusCode).toBe(429)

    registry.health.success(model)
  })
})

describe('GET /v1/models/metadata', () => {
  it('describes the same models, with what each can hold', async () => {
    const { app: described } = makeApp(
      [
        {
          provider: 'openai',
          name: 'nv',
          api_key: 'k',
          models: ['big', 'small', 'shown'],
          model_settings: {
            big: { context_window: 200_000 },
            small: { context_window: 100_000 },
            shown: { listed: true, context_window: 50_000 },
          },
        },
      ],
      [{ name: 'chain', models: ['nv:big', 'nv:small'] }],
    )
    const listed = JSON.parse(
      (await described.inject({ method: 'GET', url: '/v1/models', headers: { 'x-gateway-key': GATEWAY } })).payload,
    )
    const res = await described.inject({
      method: 'GET',
      url: '/v1/models/metadata',
      headers: { 'x-gateway-key': GATEWAY },
    })
    const { data } = JSON.parse(res.payload)
    expect(data.map((m: { id: string }) => m.id)).toEqual(listed.data.map((m: { id: string }) => m.id))
    expect(data).toEqual([
      { id: 'chain', display_name: 'chain', description: 'chain: nv:big → nv:small', context_window: 100_000 },
      { id: 'nv:shown', display_name: 'shown · nv', description: 'nv', context_window: 50_000 },
    ])
  })

  it('needs a key', async () => {
    expect((await app.inject({ method: 'GET', url: '/v1/models/metadata' })).statusCode).toBe(401)
  })
})
