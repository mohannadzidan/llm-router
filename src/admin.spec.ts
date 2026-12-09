import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, it, expect, afterEach } from 'vitest'
import { buildApp } from './app'
import { ConfigStore } from './config/store'
import { openDatabase } from './db'
import { keyPreview, loadSecretKey, secretBox } from './db/secrets'
import { ModelRegistry } from './registry/model-registry'
import { databaseRecorder } from './usage/recorder'
import { KEY } from './testing/app'
import { chatCompletion, failure, startFakeProvider, type Behavior, type FakeProvider } from './testing/fake-provider'

const API_KEY = 'nvapi-0123456789abcdefghijklmnop'

const cleanup: Array<() => unknown> = []
afterEach(async () => {
  // Last in, first out: servers close before their directories go.
  while (cleanup.length > 0) await cleanup.pop()!()
})

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'router-admin-'))
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

async function start(handler: (index: number) => Behavior = () => chatCompletion('ok')): Promise<FakeProvider> {
  const fake = await startFakeProvider((_r, i) => handler(i))
  cleanup.push(fake.close)
  return fake
}

const yamlFor = (url: string, key = API_KEY) => ({
  providers: `- {provider: openai, name: nv, api_key: "${key}", base_url: "${url}/v1", models: [m, n], max_output_tokens: 50}\n`,
  routers: `- {name: r, models: ["nv:m"]}\n`,
})

function setup(files: { providers: string; routers: string }, env: NodeJS.ProcessEnv = {}, dir = tempDir()) {
  fs.writeFileSync(path.join(dir, 'providers.yaml'), files.providers)
  fs.writeFileSync(path.join(dir, 'routers.yaml'), files.routers)
  const file = path.join(dir, 'data', 'router.db')
  const db = openDatabase(file)
  const store = new ConfigStore(db, secretBox(loadSecretKey(path.join(dir, 'data', 'secret.key'))), env)
  store.importOnce(dir)
  const registry = new ModelRegistry(store.toConfig())
  const app = buildApp(registry, { gatewayKey: KEY, usage: databaseRecorder(db), admin: { db, store } })
  cleanup.push(() => app.close())

  const call = (method: 'GET' | 'PUT' | 'POST', url: string, payload?: object) =>
    app.inject({ method, url, headers: { 'x-gateway-key': KEY }, ...(payload && { payload }) })
  const chat = (extra: object = {}) =>
    call('POST', '/v1/chat/completions', {
      model: 'r',
      messages: [{ role: 'user', content: 'hi' }],
      max_tokens: 900,
      ...extra,
    })
  /** The stored configuration in the shape the API accepts back. */
  const document = async () => {
    const { revision, providers, routers } = (await call('GET', '/api/config')).json()
    return {
      revision,
      routers,
      providers: providers.map(({ keyReference: _r, keyPreview: _p, keyReadable: _k, ...p }: any) => p),
    }
  }
  return { app, store, registry, db, dir, file, call, chat, document }
}

describe('secrets', () => {
  it('previews at most half of a short key', () => {
    expect(keyPreview(API_KEY)).toBe('nvapi-012345')
    expect(keyPreview('ollama')).toBe('oll')
  })

  it('keeps keys out of the database file and files private', async () => {
    const { file, dir } = setup(yamlFor('http://127.0.0.1:1'))
    const stored = Buffer.concat([file, `${file}-wal`].filter((f) => fs.existsSync(f)).map((f) => fs.readFileSync(f)))
    expect(stored.includes(API_KEY)).toBe(false)
    expect(stored.includes('nvapi-012345')).toBe(true)
    for (const f of [file, path.join(dir, 'data', 'secret.key')]) expect(fs.statSync(f).mode & 0o077).toBe(0)
  })
})

describe('configuration', () => {
  it('imports the files once and routes with them', async () => {
    const fake = await start()
    const first = setup(yamlFor(fake.url))
    expect((await first.chat()).statusCode).toBe(200)
    expect(fake.seen[0].headers.authorization).toBe(`Bearer ${API_KEY}`)
    expect(fake.seen[0].body.max_tokens).toBe(50)

    const again = setup(yamlFor('http://127.0.0.1:1', 'other-key'), {}, first.dir)
    expect((await again.chat()).statusCode).toBe(200)
  })

  it('keeps environment references as references', async () => {
    const { call, db, dir } = setup(yamlFor('http://127.0.0.1:1', '${NV_API_KEY}'), { NV_API_KEY: API_KEY })
    const [provider] = (await call('GET', '/api/config')).json().providers
    expect(provider).toMatchObject({ keyReference: '${NV_API_KEY}', keyPreview: 'nvapi-012345' })
    const rotated = new ConfigStore(db, secretBox(loadSecretKey(path.join(dir, 'data', 'secret.key'))), {
      NV_API_KEY: 'new-value',
    })
    expect(rotated.toConfig().providers[0].api_key).toBe('new-value')
  })

  it('never returns a key', async () => {
    const { call } = setup(yamlFor('http://127.0.0.1:1'))
    const res = await call('GET', '/api/config')
    expect(res.payload).not.toContain(API_KEY)
    expect(res.json().providers[0].keyPreview).toBe('nvapi-012345')
  })

  it('applies a change to the next request', async () => {
    const fake = await start()
    const { call, chat, document } = setup(yamlFor(fake.url))
    const next = await document()
    next.providers[0].models[1].maxOutputTokens = 7
    next.routers = [{ name: 'r', targets: ['nv:n'] }]
    expect((await call('PUT', '/api/config', next)).statusCode).toBe(200)
    await chat()
    expect(fake.seen[0].body).toMatchObject({ model: 'n', max_tokens: 7 })
    expect(fake.seen[0].headers.authorization).toBe(`Bearer ${API_KEY}`)
  })

  it.each([
    ['an unknown model in a chain', (d: any) => (d.routers[0].targets = ['nv:missing'])],
    ['an empty chain', (d: any) => (d.routers[0].targets = [])],
    ['a new address without the key', (d: any) => (d.providers[0].baseUrl = 'http://evil.example/v1')],
    ['a reference to the gateway key', (d: any) => (d.providers[0].apiKey = '${GATEWAY_KEY}')],
  ])('rejects %s and changes nothing', async (_name, change) => {
    const { call, document } = setup(yamlFor('http://127.0.0.1:1'))
    const before = await document()
    const next = structuredClone(before)
    change(next)
    expect((await call('PUT', '/api/config', next)).statusCode).toBe(400)
    expect(await document()).toEqual(before)
  })

  it('rejects a change based on an old revision', async () => {
    const { call, document } = setup(yamlFor('http://127.0.0.1:1'))
    const stale = await document()
    await call('PUT', '/api/config', stale)
    expect((await call('PUT', '/api/config', stale)).statusCode).toBe(409)
  })

  it('keeps breaker state for unchanged targets', async () => {
    const fake = await start(() => failure(429))
    const { call, chat, document, registry } = setup(yamlFor(fake.url))
    await chat()
    await call('PUT', '/api/config', await document())
    expect(registry.getStatus()).toHaveLength(1)
  })
})

describe('access to the API', () => {
  it.each(['/api/config', '/%61pi/config', '/api/usage/summary'])('needs the gateway key for %s', async (url) => {
    const { app } = setup(yamlFor('http://127.0.0.1:1'))
    const res = await app.inject({ method: 'GET', url })
    expect(res.statusCode).toBe(401)
  })
})
