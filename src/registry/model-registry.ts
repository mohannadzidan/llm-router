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
  private readonly routerMap: Map<string, Model[]> = new Map()
  private readonly subscriptionModels: Map<string, Model> = new Map()

  constructor(
    config: Config,
    readonly health: CircuitBreaker<Model> = new CircuitBreaker<Model>(),
  ) {
    const modelInstances: Map<string, Model[]> = new Map()

    for (const entry of config.providers) {
      const name = entry.name ?? entry.provider
      for (const modelId of entry.models) {
        const key = `${name}:${modelId}`
        const instance: Model = {
          name,
          provider: entry.provider,
          model: modelId,
          upstreamModel: entry.model_map?.[modelId] ?? modelId,
          apiKey: entry.api_key,
          baseUrl: entry.base_url,
          auth: entry.auth,
          maxOutputTokens: entry.max_output_tokens,
          reasoningEffort: entry.reasoning_effort,
        }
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
      this.routerMap.set(router.name, models)
    }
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

  getRouterNames(): string[] {
    return Array.from(this.routerMap.keys())
  }

  getModelsForRouter(routerName: string): Model[] {
    return this.routerMap.get(routerName) ?? []
  }
}
