import { subscriptionOf } from '../subscriptions'
import { lookUp, marketPrice, type ModelCatalog } from '../config/catalog'
import type { Price, Config, ProviderName } from '../config/types'
import { CircuitBreaker } from '../health/circuit-breaker'
import { InputSizes } from '../router/context-limit'
import { DEFAULT_POLICIES, effectivePolicies, type Policy } from '../health/policies'

export interface Model {
  /** Prefix used by router references; the provider name unless overridden. */
  name: string
  provider: ProviderName
  /** Name used in router references. */
  model: string
  /** Name sent to the provider. */
  upstreamModel: string
  apiKey: string
  baseUrl?: string
  auth?: 'bearer' | 'x-api-key'
  forwardClientHeaders?: boolean
  marketPricing?: boolean
  headers?: Record<string, string>
  maxOutputTokens?: number
  reasoningEffort?: string
  /** What pauses this target. Not part of what it is: changing it keeps what is known about it. */
  policies?: Policy[]
  /** Tokens it can hold, for the context limit policy. Not part of what it is either. */
  contextWindow?: number
}

export interface ModelMetadata {
  id: string
  display_name: string
  description: string
  /** Tokens it can hold, if set; for a chain, its smallest model's. */
  context_window: number | null
}

/** What must not be recorded from an exchange with this target. */
export const hiddenFor = ({ apiKey, headers = {} }: Model) => ({
  secrets: [apiKey, ...Object.values(headers)],
  headers: Object.keys(headers),
})

const COVERED: Price = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

export class ModelRegistry {
  private routerMap: Map<string, Model[]> = new Map()
  private instances: Map<string, Model> = new Map()
  private byReference: Map<string, Model[]> = new Map()
  readonly inputSizes = new InputSizes()
  /** Where unset prices come from. */
  catalog?: ModelCatalog
  private listed: string[] = []
  private prices = new Map<string, Price>()
  /** Subscriptions whose use is to be priced as if it were paid for. */
  private estimated = new Set<string>()
  private readonly subscriptionModels: Map<string, Model> = new Map()
  /** For a subscription's models that have no entry of their own. */
  private providerPolicies = new Map<string, Policy[]>()

  constructor(
    config: Config,
    readonly health: CircuitBreaker<Model> = new CircuitBreaker<Model>(
      Date.now,
      (model) => model.policies ?? DEFAULT_POLICIES,
    ),
  ) {
    this.load(config)
  }

  /**
   * Replaces the configuration. Unchanged targets keep their identity, and so their
   * breaker state; requests already running keep the targets they started with.
   */
  load(config: Config): void {
    const previous = this.instances
    const next: Map<string, Model> = new Map()
    const routerMap: Map<string, Model[]> = new Map()
    const modelInstances: Map<string, Model[]> = new Map()

    this.providerPolicies = new Map(
      config.providers.map((p) => [p.provider, effectivePolicies(p.policies ?? DEFAULT_POLICIES)]),
    )
    for (const [key, model] of this.subscriptionModels) {
      model.policies = this.providerPolicies.get(key.split(':')[0])
    }

    for (const entry of config.providers) {
      const name = entry.name ?? entry.provider
      for (const modelId of entry.models) {
        const key = `${name}:${modelId}`
        const settings = entry.model_settings?.[modelId]
        const built: Model = {
          name,
          provider: entry.provider,
          model: modelId,
          upstreamModel: entry.model_map?.[modelId] ?? modelId,
          apiKey: entry.api_key ?? '',
          baseUrl: entry.base_url,
          auth: entry.auth,
          forwardClientHeaders: entry.forward_client_headers,
          marketPricing: entry.market_pricing,
          headers: entry.headers,
          maxOutputTokens: settings?.max_output_tokens ?? entry.max_output_tokens,
          reasoningEffort: settings?.reasoning_effort ?? entry.reasoning_effort,
        }
        const identity = JSON.stringify(built)
        const instance = previous.get(identity) ?? built
        next.set(identity, instance)
        instance.contextWindow = settings?.context_window
        instance.policies = effectivePolicies(entry.policies ?? DEFAULT_POLICIES, settings?.policies)
        if (!modelInstances.has(key)) modelInstances.set(key, [])
        modelInstances.get(key)!.push(instance)
      }
    }

    for (const router of config.routers) {
      const models = router.models.flatMap((ref) => {
        const [prefix, ...rest] = ref.split(':')
        const configured = modelInstances.get(ref)
        if (configured) return configured
        return subscriptionOf(prefix) ? [this.unconfigured(prefix, rest.join(':'))] : []
      })
      routerMap.set(router.name, models)
    }

    this.byReference = modelInstances
    this.estimated = new Set(config.providers.filter((p) => p.market_pricing).map((p) => p.provider))
    this.prices = new Map(
      config.providers.flatMap((entry) =>
        entry.models.flatMap((id) => {
          const price = entry.model_settings?.[id]?.price
          return price ? [[`${entry.name ?? entry.provider}:${id}`, price] as const] : []
        }),
      ),
    )
    this.listed = config.providers.flatMap((entry) =>
      entry.models
        .filter((id) => entry.model_settings?.[id]?.listed)
        .map((id) => `${entry.name ?? entry.provider}:${id}`),
    )

    this.instances = next
    this.routerMap = routerMap
  }

  /** The target using the caller's own login: the configured one for this model, if any. */
  subscription(type: string, model: string): Model {
    const configured = [...this.byReference.values()]
      .map((keys) => keys[0])
      .find((m) => m.provider === type && (m.upstreamModel === model || m.model === model))
    return configured ?? this.unconfigured(type, model)
  }

  private unconfigured(type: string, model: string): Model {
    const key = `${type}:${model}`
    let instance = this.subscriptionModels.get(key)
    if (!instance) {
      const provider = type as ProviderName
      instance = { name: type, provider, model, upstreamModel: model, apiKey: '' }
      instance.policies = this.providerPolicies.get(type)
      this.subscriptionModels.set(key, instance)
    }
    return instance
  }

  /** Targets whose breaker is currently open. */
  getStatus() {
    return this.targets()
      .map((m) => ({
        provider: m.name,
        model: m.model,
        retryInMs: this.health.remainingMs(m),
        reason: this.health.reason(m),
      }))
      .filter((m) => m.retryInMs > 0)
  }

  /** Closes the breakers of a model, for every key it has. */
  resetBreaker(provider: string, model: string): void {
    for (const target of this.targets()) {
      if (target.name === provider && target.model === model) this.health.reset(target)
    }
  }

  private targets(): Model[] {
    return [...this.instances.values(), ...this.subscriptionModels.values()]
  }

  getRouterNames(): string[] {
    return Array.from(this.routerMap.keys())
  }

  /** The price set on the model, else the catalog's: the market's, if the provider asks for that. */
  priceOf({ name, model, provider, baseUrl, upstreamModel, marketPricing }: Model): Price | undefined {
    // A subscription's use costs nothing extra, unless asked what it would have.
    if (subscriptionOf(provider) && !this.estimated.has(provider)) return COVERED
    const set = this.prices.get(`${name}:${model}`)
    if (set) return set
    const catalog = this.catalog?.peek()
    if (!catalog) return undefined
    const market = marketPricing ? marketPrice(catalog, upstreamModel)?.price : undefined
    return market ?? lookUp(catalog, { type: provider, baseUrl }, upstreamModel)?.price ?? undefined
  }

  /**
   * The price for a past request, whose model may since have been renamed or removed. It was
   * recorded under a name or, before short names, under the provider's ID.
   */
  priceForRecorded(provider: string, model: string): Price | undefined {
    const known = [...this.byReference.values()].map((keys) => keys[0]).filter((m) => m.name === provider)
    if (subscriptionOf(provider)) return this.priceOf(this.subscription(provider, model))
    const target =
      known.find((m) => m.model === model) ??
      known.find((m) => m.upstreamModel === model) ??
      // Gone from the configuration: ask the catalog about the recorded name itself.
      (known[0] && { ...known[0], model, upstreamModel: model })
    return target && this.priceOf(target)
  }

  /** What clients are offered: every chain, and the single models marked as listed. */
  getListedModels(): string[] {
    return [...new Set([...this.getRouterNames(), ...this.listed])]
  }

  /** What clients may show about each model they are offered: a name, a note, and how much it can hold. */
  getModelMetadata(): ModelMetadata[] {
    const known = (models: Model[]) => models.flatMap((m) => (m.contextWindow ? [m.contextWindow] : []))
    return this.getListedModels().map((id) => {
      const models = this.getModelsForRouter(id)
      const chain = this.routerMap.has(id)
      // A chain can only hold what its smallest model can.
      const windows = known(models)
      const first = models[0]
      return {
        id,
        display_name: chain || !first ? id : `${first.model} · ${first.name}`,
        description: chain
          ? `chain: ${[...new Set(models.map((m) => `${m.name}:${m.model}`))].join(' → ')}`
          : (first?.name ?? ''),
        context_window: windows.length > 0 ? Math.min(...windows) : null,
      }
    })
  }

  /** A router's chain, or the keys of one model asked for as `provider:model`. */
  getModelsForRouter(routerName: string): Model[] {
    return this.routerMap.get(routerName) ?? this.byReference.get(routerName) ?? []
  }
}
