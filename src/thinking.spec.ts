import { describe, it, expect, afterEach } from 'vitest'
import { chat, KEY, makeApp, openaiAt, route } from './testing/app'
import { startFakeProvider, type Behavior, type FakeProvider } from './testing/fake-provider'

const fakes: FakeProvider[] = []
afterEach(async () => {
  await Promise.all(fakes.splice(0).map((f) => f.close()))
})

async function setup(behavior: Behavior) {
  const fake = await startFakeProvider(() => behavior)
  fakes.push(fake)
  return makeApp(openaiAt(fake.url, 'key'), route).app
}

const data = (delta: object, finish_reason: string | null = null) =>
  `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta, finish_reason }] })}\n\n`

const stream = (field: string): Behavior => ({
  kind: 'sse',
  events: [
    data({ role: 'assistant', [field]: 'let me ' }),
    data({ [field]: 'think' }),
    data({ content: 'answer' }),
    data({}, 'stop'),
    'data: [DONE]\n\n',
  ],
})

const completion = (field: string): Behavior => ({
  kind: 'json',
  body: {
    id: 'c',
    object: 'chat.completion',
    created: 1,
    model: 'm',
    choices: [
      { index: 0, message: { role: 'assistant', content: 'answer', [field]: 'let me think' }, finish_reason: 'stop' },
    ],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  },
})

const events = (payload: string) =>
  payload
    .split('\n\n')
    .filter((e) => e && e !== 'data: [DONE]')
    .map((e) => JSON.parse(e.slice(e.indexOf('data: ') + 6)))

const messages = (app: Awaited<ReturnType<typeof setup>>, payload: object) =>
  app.inject({
    method: 'POST',
    url: '/v1/messages',
    headers: { 'x-gateway-key': KEY },
    payload: { model: 'r', max_tokens: 100, messages: [{ role: 'user', content: 'hi' }], ...payload },
  })

describe.each(['reasoning_content', 'reasoning'])('thinking sent as %s', (field) => {
  it('streams to chat completions clients, piece by piece and before the answer', async () => {
    const res = await chat(await setup(stream(field)), { stream: true })
    const deltas = events(res.payload).map((e) => e.choices[0].delta)
    expect(deltas.slice(0, 3)).toEqual([
      { reasoning_content: 'let me ' },
      { reasoning_content: 'think' },
      { content: 'answer' },
    ])
  })

  it('streams to messages clients as a thinking block', async () => {
    const res = await messages(await setup(stream(field)), { stream: true })
    const all = events(res.payload).filter((e) => e.type !== 'ping')
    expect(all.slice(1, -2)).toEqual([
      { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'let me ' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'think' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'llm-router' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'answer' } },
      { type: 'content_block_stop', index: 1 },
    ])
  })

  it('is included in a whole chat completion', async () => {
    const res = await chat(await setup(completion(field)))
    expect(res.json().choices[0].message).toMatchObject({ content: 'answer', reasoning_content: 'let me think' })
  })

  it('is included in a whole message', async () => {
    const res = await messages(await setup(completion(field)), {})
    expect(res.json().content).toEqual([
      { type: 'thinking', thinking: 'let me think', signature: 'llm-router' },
      { type: 'text', text: 'answer' },
    ])
  })
})

describe('thinking on messages', () => {
  it('is left out when the client turned it off', async () => {
    const off = { thinking: { type: 'disabled' } }
    const streamed = await messages(await setup(stream('reasoning')), { ...off, stream: true })
    expect(streamed.payload).not.toContain('thinking')
    expect(streamed.payload).toContain('answer')
    const whole = await messages(await setup(completion('reasoning')), off)
    expect(whole.json().content).toEqual([{ type: 'text', text: 'answer' }])
  })
})

describe('passthrough', () => {
  const signed = { type: 'thinking', thinking: 'real', signature: 'from-claude' }
  const ours = { type: 'thinking', thinking: 'kimi thought', signature: 'llm-router' }

  async function sentFor(history: object[]) {
    const fake = await startFakeProvider(() => ({ kind: 'json', body: { type: 'message' } }))
    fakes.push(fake)
    const { app } = makeApp(
      [{ provider: 'anthropic-compatible', name: 'a', api_key: 'k', base_url: fake.url, models: ['m'] }],
      [{ name: 'm', models: ['a:m'] }],
    )
    const res = await messages(app, { model: 'm', messages: history })
    expect(res.statusCode).toBe(200)
    return fake.seen[0].body.messages
  }

  it('removes thinking the router made up, and keeps what Claude signed', async () => {
    const user = { role: 'user', content: 'hi' }
    const text = { type: 'text', text: 'answer' }
    expect(
      await sentFor([
        user,
        { role: 'assistant', content: [ours, text] },
        { role: 'assistant', content: [signed, text] },
      ]),
    ).toEqual([user, { role: 'assistant', content: [text] }, { role: 'assistant', content: [signed, text] }])
  })

  it('drops a turn that held nothing else', async () => {
    const user = { role: 'user', content: 'hi' }
    expect(await sentFor([user, { role: 'assistant', content: [ours] }, user])).toEqual([user, user])
  })
})
