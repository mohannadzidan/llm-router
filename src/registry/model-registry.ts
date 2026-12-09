import type { Config, ProviderName } from '../config/types'
import { CircuitBreaker } from '../health/circuit-breaker'

export interface Model {
  /** Prefix used by router references; the provider name unless overridden. */
  name: string
  provider: ProviderName | 'claude-subscription'
  /** Name used in router references. */
  model: string
  /** Name sent to the provider. */
  upstreamModel: string
  apiKey: string
  baseUrl?: string
  auth?: 'bearer' | 'x-api-key'
  maxOutputTokens?: number
  reasoningEffort?: string
}

export class ModelRegistry {
  private routerMap: Map<string, Model[]> = new Map()
  private instances: Map<string, Model> = new Map()
  private byReference: Map<string, Model[]> = new Map()
  private readonly subscriptionModels: Map<string, Model> = new Map()

  constructor(
    config: Config,
    readonly health: CircuitBreaker<Model> = new CircuitBreaker<Model>(),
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
          apiKey: entry.api_key,
          baseUrl: entry.base_url,
          auth: entry.auth,
          maxOutputTokens: settings?.max_output_tokens ?? entry.max_output_tokens,
          reasoningEffort: settings?.reasoning_effort ?? entry.reasoning_effort,
        }
        const identity = JSON.stringify(built)
        const instance = previous.get(identity) ?? built
        next.set(identity, instance)
        if (!modelInstances.has(key)) modelInstances.set(key, [])
        modelInstances.get(key)!.push(instance)
      }
    }

    for (const router of config.routers) {
      const models = router.models.flatMap((ref) => {
        const [prefix, ...rest] = ref.split(':')
        if (prefix === 'claude-subscription') return [this.subscription(rest.join(':'))]
        return modelInstances.get(ref) ?? []
      })
      routerMap.set(router.name, models)
    }

    this.byReference = modelInstances

    this.instances = next
    this.routerMap = routerMap
  }

  /** The built-in target that uses the caller's own Claude login. */
  subscription(model: string): Model {
    let instance = this.subscriptionModels.get(model)
    if (!instance) {
      instance = {
        name: 'claude-subscription',
        provider: 'claude-subscription',
        model,
        upstreamModel: model,
        apiKey: '',
      }
      this.subscriptionModels.set(model, instance)
    }
    return instance
  }

  /** Targets whose breaker is currently open. */
  getStatus() {
    return [...this.instances.values()]
      .map((m) => ({ provider: m.name, model: m.model, retryInMs: this.health.remainingMs(m) }))
      .filter((m) => m.retryInMs > 0)
  }

  getRouterNames(): string[] {
    return Array.from(this.routerMap.keys())
  }

  /** A router's chain, or the keys of one model asked for as `provider:model`. */
  getModelsForRouter(routerName: string): Model[] {
    return this.routerMap.get(routerName) ?? this.byReference.get(routerName) ?? []
  }
}
