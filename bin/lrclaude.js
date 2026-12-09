#!/usr/bin/env node
// Starts Claude Code through the router, on your Claude subscription, with the router's models in /model.
'use strict'

const fs = require('fs')
const path = require('path')
const { spawn } = require('child_process')

const dataDir = path.resolve(process.env.LR_DATA_DIR || path.join(__dirname, '..', 'data'))
const url = (process.env.LR_URL || 'http://127.0.0.1:28799').replace(/\/+$/, '')
const args = process.argv.slice(2)

function fail(message) {
  console.error(`lrclaude: ${message}`)
  process.exit(1)
}

function gatewayKey() {
  try {
    return fs.readFileSync(path.join(dataDir, 'gateway.key'), 'utf8').trim()
  } catch {
    return fail(`no gateway key in ${dataDir}. Start the router once with "pnpm dev" or "docker compose up -d".`)
  }
}

async function picker(key) {
  let response
  try {
    response = await fetch(`${url}/api/picker`, {
      headers: { 'x-gateway-key': key },
      signal: AbortSignal.timeout(3000),
    })
  } catch {
    return fail(`the router is not answering at ${url}. Start it, or set LR_URL.`)
  }
  if (response.status === 401) return fail(`the router at ${url} rejected the key in ${dataDir}.`)
  if (!response.ok) return fail(`the router at ${url} answered ${response.status}.`)
  return response.json()
}

async function main() {
  const key = gatewayKey()
  // For signing in to the dashboard.
  if (args[0] === '--gateway-key') return console.log(key)

  const { options, contextWindow } = await picker(key)
  const env = { ...process.env, ANTHROPIC_BASE_URL: url }
  // Any of these would replace the subscription login or the model choice.
  for (const name of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_MODEL']) delete env[name]
  env.ANTHROPIC_CUSTOM_HEADERS = [process.env.ANTHROPIC_CUSTOM_HEADERS, `x-gateway-key: ${key}`]
    .filter(Boolean)
    .join('\n')

  // Claude Code assumes 1M for a model it doesn't know. This leaves Claude models as they are.
  if (contextWindow && !env.CLAUDE_CODE_MAX_CONTEXT_TOKENS) env.CLAUDE_CODE_MAX_CONTEXT_TOKENS = String(contextWindow)

  const own = args.some((a) => a === '--settings' || a.startsWith('--settings='))
  if (own && options.length > 0)
    console.error('lrclaude: you passed --settings, so router models are not added to /model.')
  const settings = JSON.stringify({ modelPicker: { options, replaceBuiltInOptions: false } })
  const extra = own || options.length === 0 ? [] : ['--settings', settings]

  const child = spawn('claude', [...extra, ...args], { stdio: 'inherit', env })
  // Claude Code handles these itself; this process only waits for it.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => signal !== 'SIGINT' && child.kill(signal))
  }
  child.on('error', () => fail('could not run "claude". Is Claude Code installed and on your PATH?'))
  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
}

main()
