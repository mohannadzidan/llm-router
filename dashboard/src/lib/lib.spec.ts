import { describe, expect, it } from 'vitest'
import { formatCountdown } from './format'
import { addModels, move, newProvider, reconcileChains, shortName, targetOptions, toDocument } from './draft'
import { cacheHitRate, fillBuckets, noTotals, parsePeriod, rangeQuery, resolvePeriod } from './range'

const model = {
  name: ' m ',
  upstreamName: '',
  maxOutputTokens: null,
  reasoningEffort: null,
  contextWindow: null,
  price: null,
  listed: false,
  policies: [],
}
const provider = {
  id: 1,
  type: 'openai',
  name: 'nv',
  baseUrl: '',
  auth: null,
  forwardClientHeaders: false,
  marketPricing: false,
  policies: [],
  headers: [],
  models: [model],
  keyPreview: 'abc',
  apiKey: '  ',
}

describe('toDocument', () => {
  it('drops read-only fields and an untouched key', () => {
    const [sent] = toDocument({ revision: 1, providers: [provider], routers: [] }).providers
    expect(sent).toEqual({
      id: 1,
      type: 'openai',
      name: 'nv',
      baseUrl: null,
      auth: null,
      forwardClientHeaders: false,
      marketPricing: false,
      policies: [],
      headers: [],
      models: [
        {
          name: 'm',
          upstreamName: null,
          maxOutputTokens: null,
          reasoningEffort: null,
          contextWindow: null,
          price: null,
          listed: false,
          policies: [],
        },
      ],
    })
  })

  it('sends a newly typed key', () => {
    const [sent] = toDocument({ revision: 1, providers: [{ ...provider, apiKey: 'new' }], routers: [] }).providers
    expect(sent).toHaveProperty('apiKey', 'new')
  })
})

describe('reconcileChains', () => {
  const entry = (name: string) => ({
    name,
    upstreamName: null,
    maxOutputTokens: null,
    reasoningEffort: null,
    contextWindow: null,
    price: null,
    listed: false,
    policies: [],
  })
  const providers = [{ ...newProvider(), name: 'new', models: [entry('a')] }]
  const chains = [
    { name: 'one', targets: ['old:a', 'old:gone', 'claude-subscription:claude-x'] },
    { name: 'two', targets: ['old:gone'] },
  ]

  it('follows renames, drops what is gone and removes emptied chains', () => {
    expect(reconcileChains(chains, providers, new Map([['old:a', 'new:a']]))).toEqual([
      { name: 'one', targets: ['new:a', 'claude-subscription:claude-x'] },
    ])
  })
})

describe('addModels', () => {
  it('drops empty rows and skips what is already there', () => {
    const empty = {
      name: '',
      upstreamName: null,
      maxOutputTokens: null,
      reasoningEffort: null,
      contextWindow: null,
      price: null,
      listed: false,
      policies: [],
    }
    const alias = { ...empty, name: 'short', upstreamName: 'org/long' }
    expect(addModels([empty, alias], ['org/long', 'new']).map((m) => m.name)).toEqual(['short', 'new'])
  })
})

describe('shortName', () => {
  const none = new Set<string>()

  it("prefers the catalog's name, written as an ID", () => {
    expect(shortName('claude-opus-4-5-20251101', 'Claude Opus 4.5 (latest)', none)).toBe('claude-opus-4.5')
    expect(shortName('z-ai/glm-5.3-flash', 'Z.ai: GLM-5.3-Flash', none)).toBe('glm-5.3-flash')
  })

  it('otherwise shortens the ID, keeping a variant', () => {
    expect(shortName('org/Some_Model-2.1-2026-01-31:free', null, none)).toBe('some-model-2.1-free')
  })

  it('keeps the full ID when the short name is taken', () => {
    expect(shortName('b/llama', null, new Set(['llama']))).toBe('b/llama')
    expect(addModels([], ['a/llama', 'b/llama']).map((m) => [m.name, m.upstreamName])).toEqual([
      ['llama', 'a/llama'],
      ['b/llama', null],
    ])
  })
})

describe('subscription chains', () => {
  const sub = { ...newProvider(), type: 'claude-subscription', models: [{ ...model, name: 'opus' }] }
  const chains = [{ name: 'r', targets: ['claude-subscription:opus', 'claude-subscription:claude-x'] }]

  it('drops or follows a configured model, and keeps one named directly', () => {
    expect(reconcileChains(chains, [{ ...sub, models: [] }], new Map(), [sub])[0].targets).toEqual([
      'claude-subscription:claude-x',
    ])
    const renamed = { ...sub, models: [{ ...model, name: 'big' }] }
    const renames = new Map([['claude-subscription:opus', 'claude-subscription:big']])
    expect(reconcileChains(chains, [renamed], renames, [sub])[0].targets).toEqual([
      'claude-subscription:big',
      'claude-subscription:claude-x',
    ])
  })
})

describe('chains', () => {
  it('lists each reference once', () => {
    expect(targetOptions([provider, provider, { ...provider, name: null }])).toEqual(['nv:m', 'openai:m'])
  })

  it('reorders within bounds', () => {
    expect(move(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b'])
    expect(move(['a', 'b'], 0, -1)).toEqual(['a', 'b'])
  })
})

describe('formatCountdown', () => {
  it('counts down to the second', () => {
    expect([900, 45_000, 125_000, 3_600_000].map(formatCountdown)).toEqual(['1s', '45s', '2m 05s', '1h 00m 00s'])
  })
})

describe('time ranges', () => {
  const zero = { requests: 0, failed: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, unpriced: 0 }

  it('fills quiet periods up to now', () => {
    const filled = fillBuckets([{ ...zero, start: 30, input: 1 }], 10, 5, 55, noTotals)
    expect(filled.map((b) => [b.start, b.input])).toEqual([
      [10, 0],
      [20, 0],
      [30, 1],
      [40, 0],
      [50, 0],
    ])
  })

  it('has no start for all time', () => {
    expect(rangeQuery({ range: 'all' }, 1_000)).not.toContain('from=')
    expect(rangeQuery({ range: '24h' }, 100_000_000)).toContain('from=13560000')
    expect(rangeQuery({ range: '24h' }, 100_010_000)).toBe(rangeQuery({ range: '24h' }, 100_000_000))
  })

  it('covers both ends of a custom range, in either order', () => {
    const days = { from: new Date(2026, 0, 1).getTime(), to: new Date(2026, 0, 11).getTime(), bucket: 'day' }
    expect(resolvePeriod({ range: 'custom', from: '2026-01-01', to: '2026-01-10' }, 0)).toEqual(days)
    expect(resolvePeriod({ range: 'custom', from: '2026-01-10', to: '2026-01-01' }, 0)).toEqual(days)
    expect(resolvePeriod({ range: 'custom', from: '2026-01-01', to: '2026-01-01' }, 0).bucket).toBe('hour')
  })

  it('does not skip the first period of a range that starts on it', () => {
    const filled = fillBuckets([{ ...zero, start: 30 }], 10, 10, 39, noTotals)
    expect(filled.map((b) => b.start)).toEqual([10, 20, 30])
  })

  it('falls back to a week and measures cache use', () => {
    expect(parsePeriod({ range: 'nope' })).toEqual({ range: '7d' })
    expect(parsePeriod({ range: 'custom', from: '2026-01-01' })).toEqual({ range: '7d' })
    expect(cacheHitRate({ ...zero, input: 1, cacheRead: 3 })).toBe(0.75)
    expect(cacheHitRate(zero)).toBe(0)
  })
})
