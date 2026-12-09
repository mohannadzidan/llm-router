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

  it('marks imported files as no longer supported, once', async () => {
    const files = yamlFor('http://127.0.0.1:1')
    const { dir } = setup(files)
    const read = (name: string) => fs.readFileSync(path.join(dir, name), 'utf8')
    for (const name of ['providers.yaml', 'routers.yaml']) {
      expect(read(name)).toMatch(/^# NO LONGER SUPPORTED/)
      expect(read(name)).toContain('use the dashboard')
    }
    const once = read('providers.yaml')
    expect(once.endsWith(files.providers)).toBe(true)
    new ConfigStore(
      openDatabase(path.join(dir, 'data', 'router.db')),
      secretBox(loadSecretKey(path.join(dir, 'data', 'secret.key'))),
    ).importOnce(dir)
    expect(read('providers.yaml')).toBe(once)
  })

  it('imports files that appear after an empty first start', async () => {
    const dir = tempDir()
    const db = openDatabase(path.join(dir, 'data', 'router.db'))
    const store = new ConfigStore(db, secretBox(loadSecretKey(path.join(dir, 'data', 'secret.key'))), {})
    store.importOnce(dir)
    const files = yamlFor('http://127.0.0.1:1')
    fs.writeFileSync(path.join(dir, 'providers.yaml'), files.providers)
    fs.writeFileSync(path.join(dir, 'routers.yaml'), files.routers)
    store.importOnce(dir)
    expect(store.toConfig().providers).toHaveLength(1)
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

  it('saves a provider before it has any models', async () => {
    const { call, document } = setup(yamlFor('http://127.0.0.1:1'))
    const next = await document()
    next.providers.push({ type: 'openai', name: 'later', apiKey: 'typed', models: [] })
    const res = await call('PUT', '/api/config', next)
    expect(res.statusCode).toBe(200)
    expect(res.json().providers.at(-1).models).toEqual([])
  })

  it('rejects two different providers under one name', async () => {
    const { call, document } = setup(yamlFor('http://127.0.0.1:1'))
    const next = await document()
    const name = next.providers[0].name ?? next.providers[0].type
    next.providers.push({ type: 'openai', name, baseUrl: 'http://elsewhere/v1', apiKey: 'typed', models: [] })
    const res = await call('PUT', '/api/config', next)
    expect(res.statusCode).toBe(400)
    expect(res.json().error.errors[0]).toContain('Two different providers')
  })

  it('keeps the key when only the path on the same host changes', async () => {
    const { call, document } = setup(yamlFor('http://127.0.0.1:1'))
    const next = await document()
    next.providers[0].baseUrl = 'http://127.0.0.1:1/another/v1'
    expect((await call('PUT', '/api/config', next)).statusCode).toBe(200)
  })

  it('sends configured headers to the provider and keeps them encrypted', async () => {
    const fake = await start(() => chatCompletion('ok'))
    const { chat, call, document, dir } = setup(yamlFor(fake.url))
    const next = await document()
    next.providers[0].headers = [{ name: 'X-Team-Token', value: 'secret-header-value' }]
    expect((await call('PUT', '/api/config', next)).statusCode).toBe(200)

    await chat()
    expect(fake.seen.at(-1)!.headers['x-team-token']).toBe('secret-header-value')
    expect((await document()).providers[0].headers).toEqual(next.providers[0].headers)
    const files = fs.readdirSync(path.join(dir, 'data'))
    const stored = files.map((f) => fs.readFileSync(path.join(dir, 'data', f), 'latin1')).join('')
    expect(stored).not.toContain('secret-header-value')
  })

  it('rejects a header the router owns, or a value on two lines, without quoting it', async () => {
    const { call, document } = setup(yamlFor('http://127.0.0.1:1'))
    for (const header of [
      { name: 'Host', value: 'secret-value' },
      { name: 'X-A', value: 'secret-value\nX-B: 1' },
    ]) {
      const next = await document()
      next.providers[0].headers = [header]
      const res = await call('PUT', '/api/config', next)
      expect(res.statusCode).toBe(400)
      expect(res.body).not.toContain('secret-value')
    }
  })

  it('says which field is wrong', async () => {
    const { call, document } = setup(yamlFor('http://127.0.0.1:1'))
    const next = await document()
    next.providers[0].models[0].name = ''
    const res = await call('PUT', '/api/config', next)
    expect(res.json().error.errors).toEqual(['providers[0].models[0].name: enter a model name'])
  })

  it('rejects a change based on an old revision', async () => {
    const { call, document } = setup(yamlFor('http://127.0.0.1:1'))
    const stale = await document()
    await call('PUT', '/api/config', stale)
    expect((await call('PUT', '/api/config', stale)).statusCode).toBe(409)
  })

  it('lists paused models and resumes one on request', async () => {
    const fake = await start(() => failure(404))
    const { chat, call } = setup(yamlFor(fake.url))
    const paused = async () => (await call('GET', '/api/breakers')).json().status

    await chat()
    const [first] = await paused()
    expect(first.retryInMs).toBeGreaterThan(0)

    const res = await call('POST', '/api/breakers/reset', { provider: first.provider, model: first.model })
    expect(res.statusCode).toBe(200)
    expect(await paused()).toEqual([])
  })

  it('keeps breaker state for unchanged targets', async () => {
    const fake = await start(() => failure(429))
    const { call, chat, document, registry } = setup(yamlFor(fake.url))
    await chat()
    await call('PUT', '/api/config', await document())
    expect(registry.getStatus()).toHaveLength(1)
  })
})

describe('model discovery', () => {
  const modelList: Behavior = { kind: 'json', body: { object: 'list', data: [{ id: 'zeta' }, { id: 'org/alpha' }] } }

  async function discover(change: (provider: any) => void = () => {}) {
    const fake = await start(() => modelList)
    const { call, document } = setup(yamlFor(fake.url))
    const [{ id, type, baseUrl }] = (await document()).providers
    const body = { id, type, baseUrl }
    change(body)
    return { fake, res: await call('POST', '/api/providers/models', body) }
  }

  it('lists what the provider serves, using the stored key', async () => {
    const { fake, res } = await discover()
    expect(res.json()).toEqual({ models: ['org/alpha', 'zeta'] })
    expect(fake.seen[0].url).toBe('/v1/models')
    expect(fake.seen[0].headers.authorization).toBe(`Bearer ${API_KEY}`)
  })

  it('will not send the stored key to another address', async () => {
    const other = await start(() => modelList)
    const { res } = await discover((body) => (body.baseUrl = `${other.url}/v1`))
    expect(res.statusCode).toBe(400)
    expect(other.seen).toHaveLength(0)
  })

  it('reports a provider that has no list', async () => {
    const fake = await start(() => failure(404))
    const { call } = setup(yamlFor(fake.url))
    const res = await call('POST', '/api/providers/models', {
      type: 'openai',
      baseUrl: `${fake.url}/v1`,
      apiKey: 'typed',
    })
    expect(res.statusCode).toBe(502)
    expect(res.json().error.errors).toEqual(['The provider answered 404'])
  })
})

describe('dashboard files', () => {
  async function dashboard() {
    const dir = tempDir()
    fs.writeFileSync(path.join(dir, 'index.html'), '<title>dash</title>')
    const app = buildApp(new ModelRegistry({ providers: [], routers: [] }), { gatewayKey: KEY, dashboardDir: dir })
    cleanup.push(() => app.close())
    return (url: string) => app.inject({ method: 'GET', url, headers: { accept: 'text/html' } })
  }

  it.each(['/', '/sessions/abc?range=7d'])('serves %s without a key', async (url) => {
    const get = await dashboard()
    expect((await get(url)).payload).toContain('dash')
  })

  it.each(['/api/nothing', '/v1/nothing'])('does not serve the page for %s', async (url) => {
    const get = await dashboard()
    expect((await get(url)).payload).not.toContain('dash')
  })
})

describe('access to the API', () => {
  it.each(['/api/config', '/%61pi/config', '/api/usage/summary'])('needs the gateway key for %s', async (url) => {
    const { app } = setup(yamlFor('http://127.0.0.1:1'))
    const res = await app.inject({ method: 'GET', url })
    expect(res.statusCode).toBe(401)
  })
})
