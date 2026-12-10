import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFile } from 'child_process'
import type { AddressInfo } from 'net'
import { describe, it, expect, afterEach } from 'vitest'
import { buildApp } from './app'
import { ConfigStore } from './config/store'
import { openDatabase } from './db'
import { secretBox } from './db/secrets'
import { resolveGatewayKey } from './gateway-key'
import { ModelRegistry } from './registry/model-registry'

const cleanup: Array<() => unknown> = []
afterEach(async () => {
  while (cleanup.length > 0) await cleanup.pop()!()
})

const SCRIPT = path.join(__dirname, '../bin/lrclaude.js')

async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lrclaude-'))
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const dataDir = path.join(dir, 'data')
  const { key } = resolveGatewayKey(dataDir)

  fs.writeFileSync(
    path.join(dir, 'providers.yaml'),
    '- {provider: openai, name: nv, api_key: k, base_url: "http://127.0.0.1:1/v1", models: [chained, alone]}\n',
  )
  fs.writeFileSync(
    path.join(dir, 'routers.yaml'),
    '- {name: inkling, models: ["nv:chained"]}\n- {name: claude-x, models: ["claude-subscription:claude-x"]}\n',
  )
  const db = openDatabase(':memory:')
  const store = new ConfigStore(db, secretBox(Buffer.alloc(32)), {})
  store.importOnce(dir)
  const app = buildApp(new ModelRegistry(store.toConfig()), { gatewayKey: key, admin: { db, store } })
  await app.listen({ port: 0, host: '127.0.0.1' })
  cleanup.push(() => app.close())

  // A stand-in for Claude Code that reports what it was started with.
  fs.writeFileSync(
    path.join(dir, 'claude'),
    '#!/usr/bin/env node\nconsole.log(JSON.stringify({ args: process.argv.slice(2), env: process.env }))\n',
    { mode: 0o755 },
  )
  const url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  const run = (args: string[], extra: NodeJS.ProcessEnv = {}) =>
    new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
      const env = { PATH: `${dir}:${process.env.PATH}`, LR_URL: url, LR_DATA_DIR: dataDir, ...extra }
      execFile(process.execPath, [SCRIPT, ...args], { env }, (error, stdout, stderr) =>
        resolve({ code: error ? Number(error.code) : 0, stdout, stderr }),
      )
    })
  return { run, key, url }
}

describe('lrclaude', () => {
  it('starts Claude Code with the router, its key and its models', async () => {
    const { run, key, url } = await setup()
    const { stdout } = await run(['--resume'], { ANTHROPIC_API_KEY: 'would-replace-the-login' })
    const { args, env } = JSON.parse(stdout)

    expect(env.ANTHROPIC_BASE_URL).toBe(url)
    expect(env.ANTHROPIC_CUSTOM_HEADERS).toBe(`x-gateway-key: ${key}`)
    expect(env.ANTHROPIC_API_KEY).toBeUndefined()
    expect(args[0]).toBe('--settings')
    expect(JSON.parse(args[1]).modelPicker.options.map((o: { model: string }) => o.model)).toEqual(['inkling'])
    // No window was set, so Claude Code is left to its own.
    expect(env.CLAUDE_CODE_MAX_CONTEXT_TOKENS).toBeUndefined()
    expect(args[1]).not.toContain(key)
    // The Agent tool takes no custom model, so there is a subagent type for each.
    expect(args[2]).toBe('--agents')
    expect(JSON.parse(args[3])).toMatchObject({ 'inkling-worker': { model: 'inkling' } })
    expect(args[3]).not.toContain(key)
    expect(args.slice(4)).toEqual(['--resume'])

    const own = JSON.parse((await run(['--agents', '{}'])).stdout)
    expect(own.args.filter((a: string) => a === '--agents')).toHaveLength(1)
  })

  it('tells Claude Code the smallest context window set on a model', async () => {
    const { run, url, key } = await setup()
    const headers = { 'x-gateway-key': key, 'content-type': 'application/json' }
    const document = (await (await fetch(`${url}/api/config`, { headers })).json()) as any
    const { revision, routers } = document
    const providers = document.providers.map((p: any) => ({
      id: p.id,
      type: p.type,
      name: p.name,
      baseUrl: p.baseUrl,
      models: [
        { name: 'chained', contextWindow: 200_000 },
        { name: 'alone', contextWindow: 128_000, listed: true },
        // Neither in a chain nor shown, so its window does not matter.
        { name: 'hidden', contextWindow: 1_000 },
      ],
    }))
    await fetch(`${url}/api/config`, { method: 'PUT', headers, body: JSON.stringify({ revision, providers, routers }) })

    const started = JSON.parse((await run([])).stdout)
    expect(started.env.CLAUDE_CODE_MAX_CONTEXT_TOKENS).toBe('128000')
    expect(JSON.parse(started.args[1]).modelPicker.options.map((o: { model: string }) => o.model)).toEqual([
      'inkling',
      'nv:alone',
    ])
    // The viewer's own setting wins.
    const own = JSON.parse((await run([], { CLAUDE_CODE_MAX_CONTEXT_TOKENS: '5' })).stdout)
    expect(own.env.CLAUDE_CODE_MAX_CONTEXT_TOKENS).toBe('5')
  })

  it('prints the key for signing in to the dashboard', async () => {
    const { run, key } = await setup()
    expect((await run(['--gateway-key'])).stdout.trim()).toBe(key)
  })

  it('says when the router is not running', async () => {
    const { run } = await setup()
    const { code, stderr } = await run([], { LR_URL: 'http://127.0.0.1:1' })
    expect(code).toBe(1)
    expect(stderr).toContain('not answering')
  })
})
