import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { buildApp } from './app'
import { ModelRegistry } from './registry/model-registry'
import type { Config } from './config/types'

const config: Config = {
  providers: [
    { provider: 'openai', api_key: 'sk-test', models: ['gpt-4o'] },
  ],
  routers: [
    { name: 'fast', models: ['openai:gpt-4o'] },
  ],
}

const registry = new ModelRegistry(config)
const app = buildApp(registry)

beforeAll(async () => { await app.ready() })
afterAll(async () => { await app.close() })

describe('GET /v1/models', () => {
  it('returns router list', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/models' })
    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.payload)
    expect(body.object).toBe('list')
    expect(body.data).toHaveLength(1)
    expect(body.data[0].id).toBe('fast')
    expect(body.data[0].owned_by).toBe('llm-router')
  })
})

describe('POST /v1/chat/completions', () => {
  it('returns 400 for unknown router', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      payload: { model: 'nonexistent', messages: [{ role: 'user', content: 'hi' }] },
    })
    expect(res.statusCode).toBe(400)
    expect(JSON.parse(res.payload).error.type).toBe('invalid_request_error')
  })

  it('returns 400 for missing messages', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      payload: { model: 'fast' },
    })
    expect(res.statusCode).toBe(400)
  })

  it('returns 429 when all models throttled', async () => {
    const model = registry.getModelsForRouter('fast')[0]
    // Force throttle
    model.failureCount = 5
    model.throttledUntil = Date.now() + 600_000

    const res = await app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      payload: { model: 'fast', messages: [{ role: 'user', content: 'hi' }] },
    })
    expect(res.statusCode).toBe(429)

    // Reset
    model.failureCount = 0
    model.throttledUntil = null
  })
})
