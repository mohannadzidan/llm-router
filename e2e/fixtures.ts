import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { test as base, expect } from '@playwright/test'
import { buildApp } from '../src/app'
import { ModelCatalog } from '../src/config/catalog'
import { ConfigStore } from '../src/config/store'
import { openDatabase } from '../src/db'
import { secretBox } from '../src/db/secrets'
import { ModelRegistry } from '../src/registry/model-registry'
import { chatCompletion, chatStream, failure, startFakeProvider } from '../src/testing/fake-provider'
import { databaseRecorder } from '../src/usage/recorder'

export const KEY = 'e2e-gateway-key'
const DASHBOARD = path.join(__dirname, '../dashboard/dist')

export interface Router {
  url: string
  /** Sends one request through the router, as a client would. */
  ask: (model: string, options?: { stream?: boolean; session?: string }) => Promise<number>
}

/** How the fake providers behave, by the model asked for. */
function behavior(model: string, stream: boolean) {
  if (model === 'broken') return failure(500)
  if (model === 'limited') return failure(429)
  return stream ? chatStream('Hello') : chatCompletion('Hello')
}

/**
 * A real router on a throwaway database, in front of fake providers: `alpha` fails
 * (`broken`, `limited`), `beta` answers (`steady`), and the chain `smart` falls back
 * from one to the other. Each test gets its own, so no test sees another's requests.
 */
async function startRouter(dir: string) {
  const fake = await startFakeProvider((request) => behavior(request.body?.model, Boolean(request.body?.stream)))
  const provider = (name: string, models: string) =>
    `- provider: openai\n  name: ${name}\n  api_key: sk-e2e-${name}\n  base_url: ${fake.url}/v1\n  models: [${models}]\n`
  fs.writeFileSync(path.join(dir, 'providers.yaml'), provider('alpha', 'broken, limited') + provider('beta', 'steady'))
  fs.writeFileSync(path.join(dir, 'routers.yaml'), '- name: smart\n  models: [alpha:broken, beta:steady]\n')

  const db = openDatabase(path.join(dir, 'router.db'))
  const store = new ConfigStore(db, secretBox(Buffer.alloc(32, 1)))
  store.importOnce(dir)
  const app = buildApp(new ModelRegistry(store.toConfig()), {
    gatewayKey: KEY,
    usage: databaseRecorder(db),
    admin: { db, store },
    // Never the real catalog: tests must not depend on the network.
    catalog: new ModelCatalog(`${fake.url}/catalog`),
    dashboardDir: DASHBOARD,
  })
  await app.listen({ host: '127.0.0.1', port: 0 })
  const url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`

  const ask: Router['ask'] = async (model, { stream = false, session } = {}) => {
    const response = await fetch(`${url}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'x-gateway-key': KEY,
        'content-type': 'application/json',
        ...(session && { 'x-claude-code-session-id': session }),
      },
      body: JSON.stringify({ model, stream, messages: [{ role: 'user', content: 'hi' }] }),
    })
    await response.text()
    return response.status
  }

  const close = async () => {
    app.server.closeAllConnections()
    await app.close()
    await fake.close()
  }
  return { url, ask, close }
}

export const test = base.extend<{ router: Router }>({
  // Playwright reads what a fixture needs from this pattern, even when that is nothing.
  // oxlint-disable-next-line no-empty-pattern
  router: async ({}, use) => {
    if (!fs.existsSync(DASHBOARD)) throw new Error('Build the dashboard first: pnpm test:e2e does it')
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-router-e2e-'))
    const router = await startRouter(dir)
    await use(router)
    await router.close()
    fs.rmSync(dir, { recursive: true, force: true })
  },
  baseURL: async ({ router }, use) => use(router.url),
})

export { expect }

/** Opens the dashboard already signed in. */
export const signedIn = test.extend({
  page: async ({ page }, use) => {
    await page.addInitScript((key) => sessionStorage.setItem('gateway-key', key), KEY)
    await use(page)
  },
})

/**
 * Two requests to the chain (each failing on `alpha` and answered by `beta`), one streamed
 * straight to `beta`, and one rate limited: 6 calls to providers, 3 of them failed.
 */
export async function seedTraffic(router: Router) {
  expect(await router.ask('smart')).toBe(200)
  expect(await router.ask('smart')).toBe(200)
  expect(await router.ask('beta:steady', { stream: true })).toBe(200)
  expect(await router.ask('alpha:limited')).toBe(429)
}
