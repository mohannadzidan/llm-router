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

/** The key of the lrclaude app, which the router meters. Older routers take the gateway key. */
function appKey(fallback) {
  try {
    return fs.readFileSync(path.join(dataDir, 'lrclaude.key'), 'utf8').trim() || fallback
  } catch {
    return fallback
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

/**
 * The Agent tool only takes Claude's own aliases as a model. So each router model gets a
 * subagent defined to run on it, which is asked for by type instead.
 */
function workers(options) {
  return Object.fromEntries(
    options.map(({ model, label }) => [
      `${model
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')}-worker`,
      {
        description: `General-purpose worker that runs on the model "${model}" (${label}). Use it when work should run on ${model}; do not also pass a model.`,
        prompt: 'You are a subagent. Do the task you are given with the tools you have, then report the result.',
        model,
      },
    ]),
  )
}

async function main() {
  const key = gatewayKey()
  // For signing in to the dashboard.
  if (args[0] === '--gateway-key') return console.log(key)

  const { options, contextWindow } = await picker(key)
  const env = { ...process.env, ANTHROPIC_BASE_URL: url }
  // Any of these would replace the subscription login or the model choice.
  for (const name of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_MODEL']) delete env[name]
  env.ANTHROPIC_CUSTOM_HEADERS = [process.env.ANTHROPIC_CUSTOM_HEADERS, `x-gateway-key: ${appKey(key)}`]
    .filter(Boolean)
    .join('\n')

  // Claude Code assumes 1M for a model it doesn't know. This leaves Claude models as they are.
  if (contextWindow && !env.CLAUDE_CODE_MAX_CONTEXT_TOKENS) env.CLAUDE_CODE_MAX_CONTEXT_TOKENS = String(contextWindow)

  const own = args.some((a) => a === '--settings' || a.startsWith('--settings='))
  if (own && options.length > 0)
    console.error('lrclaude: you passed --settings, so router models are not added to /model.')
  const settings = JSON.stringify({ modelPicker: { options, replaceBuiltInOptions: false } })
  const extra = own || options.length === 0 ? [] : ['--settings', settings]
  const ownAgents = args.some((a) => a === '--agents' || a.startsWith('--agents='))
  if (!ownAgents && options.length > 0) extra.push('--agents', JSON.stringify(workers(options)))

  const child = spawn('claude', [...extra, ...args], { stdio: 'inherit', env })
  // Claude Code handles these itself; this process only waits for it.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => signal !== 'SIGINT' && child.kill(signal))
  }
  child.on('error', () => fail('could not run "claude". Is Claude Code installed and on your PATH?'))
  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
}

main()
