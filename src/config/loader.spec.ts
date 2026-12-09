import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, it, expect, afterEach } from 'vitest'
import { loadConfig } from './loader'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

function load(providers?: string, routers?: string, env: NodeJS.ProcessEnv = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'router-config-'))
  dirs.push(dir)
  if (providers !== undefined) fs.writeFileSync(path.join(dir, 'providers.yaml'), providers)
  if (routers !== undefined) fs.writeFileSync(path.join(dir, 'routers.yaml'), routers)
  return loadConfig(dir, env)
}

describe('loadConfig', () => {
  it('needs no files for subscription use', () => {
    expect(load()).toEqual({ providers: [], routers: [] })
  })

  it('accepts a named compatible provider and a subscription reference', () => {
    const config = load(
      `- {provider: anthropic-compatible, name: openrouter, api_key: k, base_url: "https://x/api", models: [claude-a]}`,
      `- {name: claude-a, models: ["claude-subscription:claude-a", "openrouter:claude-a"]}`,
    )
    expect(config.providers[0].name).toBe('openrouter')
    expect(config.routers[0].models).toHaveLength(2)
  })

  it('requires a base_url for compatible providers', () => {
    expect(() => load(`- {provider: anthropic-compatible, api_key: k, models: [m]}`)).toThrow('needs a base_url')
  })

  const entry = (apiKey: string) => `- {provider: openai, api_key: "${apiKey}", models: [m]}`

  it('reads a key from the environment', () => {
    expect(load(entry('${NV_KEY}'), undefined, { NV_KEY: 'secret' }).providers[0].api_key).toBe('secret')
  })

  it('names a missing environment variable', () => {
    expect(() => load(entry('${NV_KEY}'))).toThrow('environment variable NV_KEY is not set')
  })

  it('does not echo file contents on a YAML syntax error', () => {
    const broken = '- provider: openai\n  api_key: sk-SECRET\n  models: [m\n'
    expect(() => load(broken)).toThrow(/invalid YAML at line/)
    expect(() => load(broken)).not.toThrow(/SECRET/)
  })

  it('rejects unknown settings', () => {
    expect(() => load('- {provider: openai, api_key: k, models: [m], base_ulr: x}')).toThrow('base_ulr')
  })

  it('reports empty entries instead of crashing', () => {
    expect(() => load('- \n', '- {name: r, models: [3]}')).toThrow('Configuration errors')
  })
})
