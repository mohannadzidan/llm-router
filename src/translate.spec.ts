import { describe, it, expect, afterEach } from 'vitest'
import { KEY, makeApp } from './testing/app'
import {
  chatCompletion,
  chatStream,
  chatToolStream,
  failure,
  slowReasoningStream,
  startFakeProvider,
  type Behavior,
  type FakeProvider,
} from './testing/fake-provider'
import type { ProviderEntry, RouterEntry } from './config/types'

const fakes: FakeProvider[] = []
afterEach(async () => {
  await Promise.all(fakes.splice(0).map((f) => f.close()))
})

async function start(behavior: Behavior) {
  const fake = await startFakeProvider(() => behavior)
  fakes.push(fake)
  return fake
}

const nvidia = (url: string, extra: Partial<ProviderEntry> = {}): ProviderEntry => ({
  provider: 'openai',
  name: 'nvidia',
  api_key: 'nv-key',
  base_url: `${url}/v1`,
  models: ['kimi'],
  ...extra,
})

async function setup(behavior: Behavior, extra: Partial<ProviderEntry> = {}) {
  const fake = await start(behavior)
  const { app } = makeApp([nvidia(fake.url, extra)], [{ name: 'kimi', models: ['nvidia:kimi'] }])
  return { app, fake }
}

const send = (
  app: ReturnType<typeof makeApp>['app'],
  payload: Record<string, unknown> = {},
  url = '/v1/messages?beta=true',
) =>
  app.inject({
    method: 'POST',
    url,
    headers: { 'x-gateway-key': KEY, authorization: 'Bearer sk-ant-oat-login', 'anthropic-version': '2023-06-01' },
    payload: { model: 'kimi', max_tokens: 100, messages: [{ role: 'user', content: 'hi' }], ...payload },
  })

const events = (payload: string) =>
  payload
    .split('\n\n')
    .filter(Boolean)
    .map((e) => JSON.parse(e.split('\ndata: ')[1]))
const types = (payload: string) =>
  events(payload)
    .map((e) => e.type)
    .filter((t) => t !== 'ping')

const tools = [
  {
    name: 'Read',
    description: 'read a file',
    input_schema: { type: 'object', properties: { path: { type: 'string' } } },
  },
  { type: 'web_search_20250305', name: 'web_search' },
]

describe('translated /v1/messages', () => {
  it('translates system, images, tool calls and results, dropping Claude-only fields', async () => {
    const { app, fake } = await setup(chatCompletion('done'))
    const res = await send(app, {
      system: [{ type: 'text', text: 'be brief', cache_control: { type: 'ephemeral' } }],
      thinking: { type: 'adaptive' },
      tools,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'look' },
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'aGk=' } },
          ],
        },
        {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 'SECRET-THOUGHT', signature: 's' },
            { type: 'tool_use', id: 'functions.Read:0', name: 'Read', input: { path: 'a' } },
          ],
        },
        {
          role: 'user',
          content: [
            { type: 'tool_result', tool_use_id: 'functions.Read:0', content: [{ type: 'text', text: 'contents' }] },
            { type: 'text', text: 'next' },
          ],
        },
        { role: 'system', content: 'reminder' },
      ],
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({
      type: 'message',
      model: 'kimi',
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: 'done' }],
    })

    const sent = fake.seen[0].body
    expect(sent.messages.map((m: any) => m.role)).toEqual(['system', 'user', 'assistant', 'tool', 'user', 'user'])
    expect(JSON.stringify(sent.messages[1])).toContain('data:image/png;base64,aGk=')
    expect(sent.messages[2].tool_calls[0].id).toBe('functions_Read_0')
    expect(sent.messages[3]).toMatchObject({ tool_call_id: 'functions_Read_0', content: 'contents' })
    expect(sent.tools.map((t: any) => t.function.name)).toEqual(['Read'])
    expect(JSON.stringify(sent)).not.toMatch(/SECRET-THOUGHT|cache_control|thinking/)
    expect(fake.seen[0].headers.authorization).toBe('Bearer nv-key')
    expect(JSON.stringify(fake.seen[0].headers)).not.toContain('sk-ant')
  })

  it('does not count a web page as an answer', async () => {
    const page: Behavior = { kind: 'json', body: '<!doctype html>', headers: { 'content-type': 'text/html' } }
    for (const stream of [true, false]) {
      const { app } = await setup(page)
      const res = await send(app, { stream })
      expect(res.statusCode).toBe(502)
    }
  })

  it('lowers max_tokens to the provider limit', async () => {
    const { app, fake } = await setup(chatCompletion('ok'), { max_output_tokens: 50 })
    await send(app, { max_tokens: 32000 })
    expect(fake.seen[0].body.max_tokens).toBe(50)
  })

  it('sends the configured reasoning effort', async () => {
    const { app, fake } = await setup(chatCompletion('ok'), { reasoning_effort: 'high' })
    await send(app)
    expect(fake.seen[0].body).toMatchObject({ reasoning_effort: 'high', max_tokens: 100 })
  })

  it('does not time out while the model is still reasoning', async () => {
    const fake = await start(slowReasoningStream('answer', 50, 12))
    const { app } = makeApp([nvidia(fake.url)], [{ name: 'kimi', models: ['nvidia:kimi'] }], {
      timeouts: { firstOutputMs: 250 },
    })
    const res = await send(app, { stream: true })
    expect(res.statusCode).toBe(200)
    expect(res.payload).toContain('answer')
  })

  it('streams text as Anthropic events', async () => {
    const { app } = await setup(chatStream('hello'))
    const res = await send(app, { stream: true })
    expect(res.headers['content-type']).toBe('text/event-stream')
    expect(types(res.payload)).toEqual([
      'message_start',
      'content_block_start',
      'content_block_delta',
      'content_block_stop',
      'message_delta',
      'message_stop',
    ])
    expect(events(res.payload).find((e) => e.type === 'message_delta').delta.stop_reason).toBe('end_turn')
  })

  it('streams tool calls as Anthropic events', async () => {
    const { app } = await setup(chatToolStream('Read', '{"path":"a"}'))
    const res = await send(app, { stream: true, tools })
    const all = events(res.payload)
    expect(all.find((e) => e.type === 'content_block_start').content_block).toMatchObject({
      type: 'tool_use',
      name: 'Read',
    })
    expect(JSON.parse(all.find((e) => e.type === 'content_block_delta').delta.partial_json)).toEqual({ path: 'a' })
    expect(all.find((e) => e.type === 'message_delta').delta.stop_reason).toBe('tool_use')
    expect(all.at(-1).type).toBe('message_stop')
  })

  it('ends a broken stream with an error event', async () => {
    const { app } = await setup(chatStream('partial', { cut: true }))
    const res = await send(app, { stream: true })
    expect(events(res.payload).at(-1).type).toBe('error')
  })

  it.each([[false], [true]])('reports a provider error in Anthropic shape (stream: %s)', async (stream) => {
    const { app } = await setup(failure(429))
    const res = await send(app, { stream })
    expect(res.statusCode).toBe(429)
    expect(res.json()).toMatchObject({ type: 'error', error: { type: 'rate_limit_error' } })
  })

  it('answers token counting with 404', async () => {
    const { app, fake } = await setup(chatCompletion('ok'))
    expect((await send(app, {}, '/v1/messages/count_tokens')).statusCode).toBe(404)
    expect(fake.seen).toHaveLength(0)
  })
})

describe('fallback from Claude to another model', () => {
  async function both(routers: RouterEntry[]) {
    const claude = await start(failure(429))
    const other = await start(chatCompletion('from nvidia'))
    const { app } = makeApp([nvidia(other.url)], routers, { anthropicUrl: claude.url })
    return { app, other }
  }

  it('does not happen unless the router lists another model', async () => {
    const { app, other } = await both([])
    expect((await send(app, { model: 'claude-sonnet-5-5' })).statusCode).toBe(429)
    expect(other.seen).toHaveLength(0)
  })

  it('answers with the listed model after a 429', async () => {
    const { app, other } = await both([
      { name: 'claude-sonnet-5-5', models: ['claude-subscription:claude-sonnet-5-5', 'nvidia:kimi'] },
    ])
    const res = await send(app, { model: 'claude-sonnet-5-5' })
    expect(res.json().content[0].text).toBe('from nvidia')
    expect(other.seen[0].body.model).toBe('kimi')
  })
})
