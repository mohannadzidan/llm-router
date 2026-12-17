import { describe, it, expect, afterEach } from 'vitest'
import { buildApp } from './app'
import { AppStore, nextReset, periodStart } from './apps'
import { openDatabase } from './db'
import { usage } from './db/schema'
import { ConfigStore } from './config/store'
import { secretBox } from './db/secrets'
import { ModelRegistry } from './registry/model-registry'
import { databaseRecorder, sessionIdOf } from './usage/recorder'
import { KEY, openaiAt, route } from './testing/app'
import { chatCompletion, startFakeProvider, type FakeProvider } from './testing/fake-provider'

let fake: FakeProvider
afterEach(async () => fake?.close())

async function setup(now = () => Date.now()) {
  fake = await startFakeProvider(() => chatCompletion('ok'))
  const db = openDatabase(':memory:')
  const apps = new AppStore(db, now)
  const store = new ConfigStore(db, secretBox(Buffer.alloc(32)), {})
  const registry = new ModelRegistry({ providers: openaiAt(fake.url, 'k'), routers: route })
  const app = buildApp(registry, { gatewayKey: KEY, apps, usage: databaseRecorder(db), admin: { db, store } })
  const admin = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, headers: { 'x-gateway-key': KEY }, ...(payload && { payload }) })
  const ask = (key: string | undefined, headers: Record<string, string> = {}) =>
    app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: { ...(key && { 'x-gateway-key': key }), ...headers },
      payload: { model: 'r', messages: [{ role: 'user', content: 'hi' }] },
    })
  const spend = (appId: number, keyId: number, costUsd: number, createdAt = Date.now()) =>
    db
      .insert(usage)
      .values({
        createdAt,
        api: 'openai',
        requestedModel: 'r',
        provider: 'openai',
        model: 'm',
        inputTokens: 1,
        outputTokens: 1,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        status: 200,
        durationMs: 1,
        costUsd,
        appId,
        keyId,
      })
      .run()
  const makeApp = async (quotaUsd = 5, resetDay = 1) => {
    const created = (await admin('POST', '/api/apps', { name: `app${Math.random()}`, quotaUsd, resetDay })).json()
    const key = (await admin('POST', `/api/apps/${created.id}/keys`, { label: 'main' })).json()
    return { appId: created.id as number, keyId: key.id as number, key: key.key as string }
  }
  return { app, db, admin, ask, spend, makeApp, rows: () => db.select().from(usage).all() }
}

describe('session id header', () => {
  it('reads x-session-id, ahead of Claude Code’s', () => {
    expect(sessionIdOf({ 'x-session-id': 'mine' })).toBe('mine')
    expect(sessionIdOf({ 'x-session-id': 'mine', 'x-claude-code-session-id': 'cc' })).toBe('mine')
    expect(sessionIdOf({ 'x-claude-code-session-id': 'cc' })).toBe('cc')
    expect(sessionIdOf({})).toBeNull()
  })
})

describe('reset periods', () => {
  it('starts on the latest reset day', () => {
    const at = (d: string) => Date.parse(d)
    expect(periodStart(at('2026-12-18T10:00:00Z'), 5)).toBe(at('2026-12-05T00:00:00Z'))
    expect(periodStart(at('2026-12-02T10:00:00Z'), 5)).toBe(at('2026-11-05T00:00:00Z'))
    expect(periodStart(at('2026-01-02T10:00:00Z'), 5)).toBe(at('2025-12-05T00:00:00Z'))
    expect(nextReset(at('2026-12-18T10:00:00Z'), 5)).toBe(at('2027-01-05T00:00:00Z'))
  })
})

describe('where an app key may be sent', () => {
  it('takes a bearer token or x-api-key on any /v1 route, and never passes it on', async () => {
    const { app, makeApp } = await setup()
    const { key } = await makeApp()
    const post = (headers: Record<string, string>, url = '/v1/chat/completions') =>
      app.inject({ method: 'POST', url, headers, payload: { model: 'r', messages: [{ role: 'user', content: 'hi' }] } })
    expect((await post({ authorization: `Bearer ${key}` })).statusCode).toBe(200)
    expect((await post({ 'x-api-key': key })).statusCode).toBe(200)
    // Not ours: a Claude login is not an app key.
    expect((await post({ authorization: 'Bearer sk-ant-oat-login' })).statusCode).toBe(401)
    expect((await post({ authorization: 'Bearer phk_unknown' })).statusCode).toBe(401)
    // The app key in Authorization is not a login, and is not forwarded.
    expect(fake.seen.every((s) => !JSON.stringify(s.headers).includes(key))).toBe(true)
    // A login beside the app key stays a login.
    const both = await post({ 'x-gateway-key': key, authorization: 'Bearer sk-ant-oat-login' })
    expect(both.statusCode).toBe(200)
  })
})

describe('apps and keys', () => {
  it('takes app keys on /v1 and the gateway key only for the dashboard', async () => {
    const { ask, admin, makeApp, app } = await setup()
    const { key } = await makeApp()
    expect((await ask(key)).statusCode).toBe(200)
    expect((await ask(KEY)).statusCode).toBe(401)
    expect((await ask(undefined)).statusCode).toBe(401)
    expect((await ask(undefined, { authorization: `Bearer ${key}` })).statusCode).toBe(200)
    expect((await admin('GET', '/api/apps')).statusCode).toBe(200)
    const asApp = await app.inject({ method: 'GET', url: '/api/apps', headers: { 'x-gateway-key': key } })
    expect(asApp.statusCode).toBe(401)
  })

  it('records the app, key and session of each request', async () => {
    const { ask, makeApp, rows } = await setup()
    const { key, appId, keyId } = await makeApp()
    await ask(key, { 'x-session-id': 'sess-1' })
    expect(rows()).toMatchObject([{ appId, keyId, sessionId: 'sess-1' }])
  })

  it('stops a revoked key, and shows a key only once', async () => {
    const { ask, admin, makeApp } = await setup()
    const { key, appId, keyId } = await makeApp()
    const listed = (await admin('GET', '/api/apps')).json().apps[0]
    expect(JSON.stringify(listed)).not.toContain(key)
    expect(listed.keys[0]).toMatchObject({ id: keyId, label: 'main', prefix: key.slice(0, 8) })
    expect((await admin('DELETE', `/api/apps/${appId}/keys/${keyId}`)).statusCode).toBe(204)
    expect((await ask(key)).statusCode).toBe(401)
  })

  it('answers 429 once the quota is spent, then again after the reset day', async () => {
    let now = Date.parse('2026-12-18T00:00:00Z')
    const { ask, spend, makeApp, admin } = await setup(() => now)
    const { key, appId, keyId } = await makeApp(5, 10)
    spend(appId, keyId, 4.99, now)
    expect((await ask(key)).statusCode).toBe(200)
    spend(appId, keyId, 0.01, now)
    const refused = await ask(key)
    expect(refused.statusCode).toBe(429)
    expect(refused.json().error.type).toBe('insufficient_quota')
    // A bigger quota lets it through.
    await admin('PATCH', `/api/apps/${appId}`, { quotaUsd: 10 })
    expect((await ask(key)).statusCode).toBe(200)
    await admin('PATCH', `/api/apps/${appId}`, { quotaUsd: 5 })
    expect((await ask(key)).statusCode).toBe(429)
    // The next reset day starts from zero.
    now = Date.parse('2027-01-10T00:00:00Z')
    expect((await ask(key)).statusCode).toBe(200)
  })

  it('meters apps apart', async () => {
    const { ask, spend, makeApp, admin } = await setup()
    const a = await makeApp(1)
    const b = await makeApp(1)
    spend(a.appId, a.keyId, 2)
    expect((await ask(a.key)).statusCode).toBe(429)
    expect((await ask(b.key)).statusCode).toBe(200)
    const apps = (await admin('GET', '/api/apps')).json().apps
    expect(apps.find((x: any) => x.id === a.appId)).toMatchObject({ spent: 2, keys: [{ spent: 2 }] })
    const filtered = (await admin('GET', `/api/requests?app=${b.appId}`)).json()
    expect(filtered.total).toBe(1)
  })

  it('rejects bad input and duplicate names', async () => {
    const { admin } = await setup()
    expect((await admin('POST', '/api/apps', { name: 'x', quotaUsd: 0 })).statusCode).toBe(400)
    expect((await admin('POST', '/api/apps', { name: 'x', quotaUsd: 1, resetDay: 31 })).statusCode).toBe(400)
    expect((await admin('POST', '/api/apps', { name: 'x', quotaUsd: 1 })).statusCode).toBe(201)
    expect((await admin('POST', '/api/apps', { name: 'x', quotaUsd: 1 })).statusCode).toBe(400)
  })

  it('makes the launcher key once and replaces one that no longer works', async () => {
    const db = openDatabase(':memory:')
    const apps = new AppStore(db)
    const first = apps.ensureLauncherKey(undefined)!
    expect(apps.ensureLauncherKey(first)).toBeUndefined()
    const second = apps.ensureLauncherKey('gone')!
    expect(second).not.toBe(first)
    expect(apps.list()).toHaveLength(1)
  })
})
