import { buildApp, type AppOptions } from '../app'
import { ModelRegistry } from '../registry/model-registry'
import type { ProviderEntry, RouterEntry } from '../config/types'

export const KEY = 'test-gateway-key'

export function makeApp(
  providers: ProviderEntry[],
  routers: RouterEntry[] = [],
  options: Partial<AppOptions> = {},
) {
  const registry = new ModelRegistry({ providers, routers })
  return { registry, app: buildApp(registry, { gatewayKey: KEY, ...options }) }
}

export const openaiAt = (url: string, ...keys: string[]): ProviderEntry[] =>
  keys.map(api_key => ({ provider: 'openai', api_key, base_url: `${url}/v1`, models: ['m'] }))

export const route = [{ name: 'r', models: ['openai:m'] }]

export const chat = (app: ReturnType<typeof makeApp>['app'], payload: Record<string, unknown> = {}) =>
  app.inject({
    method: 'POST',
    url: '/v1/chat/completions',
    headers: { 'x-gateway-key': KEY },
    payload: { model: 'r', messages: [{ role: 'user', content: 'hi' }], ...payload },
  })
