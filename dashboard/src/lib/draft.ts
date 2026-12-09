import type { Chain, ConfigModel, ConfigProvider, ConfigResponse } from './types'

export const SUBSCRIPTION = 'claude-subscription'

export type Draft = Pick<ConfigResponse, 'revision' | 'providers' | 'routers'>

export const toDraft = ({ revision, providers, routers }: ConfigResponse): Draft =>
  structuredClone({ revision, providers, routers })

const orNull = (value: string | null | undefined) => value?.trim() || null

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
      ...(p.apiKey?.trim() && { apiKey: p.apiKey.trim() }),
      models: p.models.map((m) => ({
        name: m.name.trim(),
        upstreamName: orNull(m.upstreamName),
        maxOutputTokens: m.maxOutputTokens,
        reasoningEffort: orNull(m.reasoningEffort),
        contextWindow: m.contextWindow,
      })),
    })),
    routers: routers.map((r) => ({ name: r.name.trim(), targets: r.targets })),
  }
}

/** Adds fetched models to a provider's list, replacing rows that were never filled in. */
export function addModels(models: ConfigModel[], names: string[]): ConfigModel[] {
  const kept = models.filter((m) => m.name.trim())
  const present = new Set(kept.map((m) => m.upstreamName?.trim() || m.name.trim()))
  return [...kept, ...names.filter((n) => !present.has(n)).map((name) => ({ ...newModel(), name }))]
}

/** What a chain calls a provider. */
export const referenceOf = (provider: ConfigProvider) => provider.name?.trim() || provider.type

/**
 * Keeps fallback chains valid after providers or models change: renamed models are
 * followed, removed ones are dropped, and a chain left with none is removed.
 */
export function reconcileChains(chains: Chain[], providers: ConfigProvider[], renames = new Map<string, string>()) {
  const available = new Set(targetOptions(providers))
  const exists = (ref: string) => available.has(ref) || ref.startsWith(`${SUBSCRIPTION}:`)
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
  apiKey: '',
  models: [],
})

export function newModel() {
  return { name: '', upstreamName: null, maxOutputTokens: null, reasoningEffort: null, contextWindow: null }
}
