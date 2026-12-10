import { DEFAULT_POLICIES } from './policies'
import type { Chain, ConfigModel, ConfigProvider, ConfigResponse, Price } from './types'

export const SUBSCRIPTION = 'claude-subscription'

export type Draft = Pick<ConfigResponse, 'revision' | 'providers' | 'routers'>

export const toDraft = ({ revision, providers, routers }: ConfigResponse): Draft =>
  structuredClone({ revision, providers, routers })

const orNull = (value: string | null | undefined) => value?.trim() || null

/** The header rows with something in them, trimmed. */
export const filledHeaders = (headers: ConfigProvider['headers']) =>
  headers.map((h) => ({ name: h.name.trim(), value: h.value.trim() })).filter((h) => h.name || h.value)

/** What `PUT /api/config` accepts: no read-only fields, and a key only if one was typed. */
export function toDocument({ revision, providers, routers }: Draft) {
  return {
    revision,
    providers: providers.map((p) => ({
      id: p.id,
      type: p.type,
      name: orNull(p.name),
      baseUrl: orNull(p.baseUrl),
      auth: orNull(p.auth),
      forwardClientHeaders: p.forwardClientHeaders,
      marketPricing: p.marketPricing,
      policies: p.policies,
      headers: filledHeaders(p.headers),
      ...(p.apiKey?.trim() && { apiKey: p.apiKey.trim() }),
      models: p.models.map((m) => ({
        name: m.name.trim(),
        upstreamName: orNull(m.upstreamName),
        maxOutputTokens: m.maxOutputTokens,
        reasoningEffort: orNull(m.reasoningEffort),
        contextWindow: m.contextWindow,
        price: m.price,
        listed: m.listed,
        policies: m.policies,
      })),
    })),
    routers: routers.map((r) => ({ name: r.name.trim(), targets: r.targets })),
  }
}

/**
 * A short name such as `claude-opus-4.5`, from the catalog's name for the model if it has one,
 * else from the provider's ID. One already taken stays as the full ID.
 */
export function shortName(id: string, listed: string | null | undefined, taken: ReadonlySet<string>): string {
  const last = id.trim().split('/').at(-1)!
  const [base, variant] = last.split(':')
  const slug = (text: string) =>
    text
      .replace(/\(.*?\)/g, '')
      .replace(/^[^:]*:/, '')
      .toLowerCase()
      .replace(/[^a-z0-9.]+/g, '-')
      .replace(/^-+|-+$/g, '')
  // A trailing release date says nothing a person would type.
  const undated = base.replace(/-(\d{8}|\d{4}-\d{2}-\d{2})$/, '')
  const short = [(listed && slug(listed)) || slug(undated), variant && slug(variant)].filter(Boolean).join('-')
  return short && !taken.has(short) ? short : id.trim()
}

/** What is known about fetched models, by provider ID. */
export type Known = Record<string, { name?: string | null; contextWindow?: number | null }>

/** Adds fetched models to a provider's list, replacing rows that were never filled in. */
export function addModels(models: ConfigModel[], ids: string[], known: Known = {}): ConfigModel[] {
  const kept = models.filter((m) => m.name.trim())
  const present = new Set(kept.map((m) => m.upstreamName?.trim() || m.name.trim()))
  const taken = new Set(kept.map((m) => m.name.trim()))
  const added = ids
    .filter((id) => !present.has(id))
    .map((id) => {
      const name = shortName(id, known[id]?.name, taken)
      taken.add(name)
      const upstreamName = name === id ? null : id
      return {
        ...newModel(),
        name,
        upstreamName,
        contextWindow: known[id]?.contextWindow ?? null,
      }
    })
  return [...kept, ...added]
}

/** What a chain calls a provider. */
export const referenceOf = (provider: ConfigProvider) => provider.name?.trim() || provider.type

/**
 * Keeps fallback chains valid after providers or models change: renamed models are
 * followed, removed ones are dropped, and a chain left with none is removed.
 */
export function reconcileChains(
  chains: Chain[],
  providers: ConfigProvider[],
  renames = new Map<string, string>(),
  before: ConfigProvider[] = [],
) {
  const available = new Set(targetOptions(providers))
  const configured = new Set(targetOptions(before))
  // A subscription's models can be named without an entry, unless this one had one that is now gone.
  const exists = (ref: string) => available.has(ref) || (ref.startsWith(`${SUBSCRIPTION}:`) && !configured.has(ref))
  return chains.flatMap((chain) => {
    const targets = chain.targets.flatMap((ref) => {
      // Several keys of one provider share a reference, so the old one may still stand.
      if (exists(ref)) return [ref]
      const renamed = renames.get(ref)
      return renamed && exists(renamed) ? [renamed] : []
    })
    return targets.length > 0 ? [{ ...chain, targets: [...new Set(targets)] }] : []
  })
}

export function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list
  const next = [...list]
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}

/** Every `provider:model` a fallback chain may use. Several keys of one provider share a reference. */
export function targetOptions(providers: ConfigProvider[]): string[] {
  return [
    ...new Set(
      providers.flatMap((p) =>
        p.models.filter((m) => m.name.trim()).map((m) => `${p.name?.trim() || p.type}:${m.name.trim()}`),
      ),
    ),
  ]
}

export const newChain = (): Chain => ({ name: '', targets: [] })

export const newProvider = (): ConfigProvider => ({
  type: 'openai',
  name: null,
  baseUrl: null,
  auth: null,
  forwardClientHeaders: false,
  marketPricing: false,
  policies: DEFAULT_POLICIES,
  headers: [],
  apiKey: '',
  models: [],
})

export function newModel() {
  return {
    name: '',
    upstreamName: null as string | null,
    maxOutputTokens: null,
    reasoningEffort: null,
    contextWindow: null,
    price: null as Price | null,
    listed: false,
    policies: [] as ConfigModel['policies'],
  }
}

/** The models with a missing context window filled in from the catalog. */
export function fillDetails(models: ConfigModel[], known: Known): ConfigModel[] {
  return models.map((m) => {
    const found = known[m.upstreamName?.trim() || m.name.trim()]
    return {
      ...m,
      contextWindow: m.contextWindow ?? found?.contextWindow ?? null,
    }
  })
}
