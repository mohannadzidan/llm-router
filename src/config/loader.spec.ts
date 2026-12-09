import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, it, expect, afterEach } from 'vitest'
import { loadConfig } from './loader'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })

function load(providers?: string, routers?: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'router-config-'))
  dirs.push(dir)
  if (providers !== undefined) fs.writeFileSync(path.join(dir, 'providers.yaml'), providers)
  if (routers !== undefined) fs.writeFileSync(path.join(dir, 'routers.yaml'), routers)
  return loadConfig(dir)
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

  it('reports empty entries instead of crashing', () => {
    expect(() => load('- \n', '- {name: r, models: [3]}')).toThrow('Configuration errors')
  })
})
