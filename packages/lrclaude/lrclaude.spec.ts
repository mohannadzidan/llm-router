import fs from 'fs'
import os from 'os'
import path from 'path'
import http from 'http'
import { execFile } from 'child_process'
import type { AddressInfo } from 'net'
import { describe, it, expect, afterEach } from 'vitest'

const cleanup: Array<() => unknown> = []
afterEach(async () => {
  while (cleanup.length > 0) await cleanup.pop()!()
})

const SCRIPT = path.join(__dirname, 'index.js')
const KEY = 'phk_test'

type Model = { id: string; display_name: string; description: string; context_window: number | null }
const MODELS: Model[] = [
  { id: 'inkling', display_name: 'inkling', description: 'chain: nv:chained', context_window: 200_000 },
  {
    id: 'claude-x',
    display_name: 'claude-x',
    description: 'chain: claude-subscription:claude-x',
    context_window: null,
  },
  { id: 'nv:alone', display_name: 'alone · nv', description: 'nv', context_window: 128_000 },
]

/** Stands in for the gateway: the launcher knows it only by its HTTP API. */
async function setup(models = MODELS, status = 200) {
  const seen: Array<Record<string, unknown>> = []
  const server = http.createServer((req, res) => {
    seen.push({ url: req.url, key: req.headers['x-gateway-key'] })
    const ok = req.url === '/v1/models/metadata' && req.headers['x-gateway-key'] === KEY
    res.writeHead(ok ? status : 401, { 'content-type': 'application/json' })
    res.end(JSON.stringify(ok ? { data: models } : { error: { message: 'no' } }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanup.push(() => new Promise((resolve) => server.close(resolve)))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lrclaude-'))
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  // A stand-in for Claude Code that reports what it was started with.
  fs.writeFileSync(
    path.join(dir, 'claude'),
    '#!/usr/bin/env node\nconsole.log(JSON.stringify({ args: process.argv.slice(2), env: process.env }))\n',
    { mode: 0o755 },
  )
  const run = (args: string[], extra: NodeJS.ProcessEnv = {}) =>
    new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
      const env = { PATH: `${dir}:${process.env.PATH}`, LR_URL: url, LR_API_KEY: KEY, ...extra }
      execFile(process.execPath, [SCRIPT, ...args], { env }, (error, stdout, stderr) =>
        resolve({ code: error ? Number(error.code) : 0, stdout, stderr }),
      )
    })
  return { run, url, seen }
}

describe('lrclaude', () => {
  it('starts Claude Code with the gateway, its key and its models', async () => {
    const { run, url } = await setup()
    const { stdout } = await run(['--resume'], { ANTHROPIC_API_KEY: 'would-replace-the-login' })
    const { args, env } = JSON.parse(stdout)

    expect(env.ANTHROPIC_BASE_URL).toBe(url)
    expect(env.ANTHROPIC_CUSTOM_HEADERS).toBe(`x-gateway-key: ${KEY}`)
    expect(env.ANTHROPIC_API_KEY).toBeUndefined()
    expect(args[0]).toBe('--settings')
    // Claude's own models are in the menu already.
    expect(JSON.parse(args[1]).modelPicker.options).toEqual([
      { model: 'inkling', label: 'inkling', description: 'chain: nv:chained' },
      { model: 'nv:alone', label: 'alone · nv', description: 'nv' },
    ])
    // Claude Code takes one window, so the smallest.
    expect(env.CLAUDE_CODE_MAX_CONTEXT_TOKENS).toBe('128000')
    expect(args[1]).not.toContain(KEY)
    expect(args[2]).toBe('--agents')
    expect(JSON.parse(args[3])).toMatchObject({ 'inkling-worker': { model: 'inkling' } })
    expect(args.slice(4)).toEqual(['--resume'])

    const own = JSON.parse((await run(['--agents', '{}'])).stdout)
    expect(own.args.filter((a: string) => a === '--agents')).toHaveLength(1)
  })

  it('leaves the context window to Claude Code when no model sets one', async () => {
    const { run } = await setup(MODELS.map((m) => ({ ...m, context_window: null })))
    expect(JSON.parse((await run([])).stdout).env.CLAUDE_CODE_MAX_CONTEXT_TOKENS).toBeUndefined()
  })

  it('lets the viewer’s own context window win', async () => {
    const { run } = await setup()
    const started = JSON.parse((await run([], { CLAUDE_CODE_MAX_CONTEXT_TOKENS: '5' })).stdout)
    expect(started.env.CLAUDE_CODE_MAX_CONTEXT_TOKENS).toBe('5')
  })

  it('asks for a key, and says when it is refused', async () => {
    const { run } = await setup()
    const none = await run([], { LR_API_KEY: '' })
    expect(none.code).toBe(1)
    expect(none.stderr).toContain('LR_API_KEY')
    const wrong = await run([], { LR_API_KEY: 'phk_wrong' })
    expect(wrong.code).toBe(1)
    expect(wrong.stderr).toContain('rejected')
  })

  it('says when the gateway is not running', async () => {
    const { run } = await setup()
    const { code, stderr } = await run([], { LR_URL: 'http://127.0.0.1:1' })
    expect(code).toBe(1)
    expect(stderr).toContain('not answering')
  })
})
