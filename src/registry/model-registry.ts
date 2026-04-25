import type { Config } from '../config/types'

export interface Model {
  provider: string
  model: string
  apiKey: string
  baseUrl?: string
  failureCount: number
  throttledUntil: number | null
}

export class ModelRegistry {
  private readonly routerMap: Map<string, Model[]> = new Map()

  constructor(config: Config) {
    const modelInstances: Map<string, Model[]> = new Map()

    for (const entry of config.providers) {
      for (const modelId of entry.models) {
        const key = `${entry.provider}:${modelId}`
        const instance: Model = {
          provider: entry.provider,
          model: modelId,
          apiKey: entry.api_key,
          baseUrl: entry.base_url,
          failureCount: 0,
          throttledUntil: null,
        }
        if (!modelInstances.has(key)) modelInstances.set(key, [])
        modelInstances.get(key)!.push(instance)
      }
    }

    for (const router of config.routers) {
      const models: Model[] = []
      for (const ref of router.models) {
        const instances = modelInstances.get(ref) ?? []
        models.push(...instances)
      }
      this.routerMap.set(router.name, models)
    }
  }

  getRouterNames(): string[] {
    return Array.from(this.routerMap.keys())
  }

  getModelsForRouter(routerName: string): Model[] {
    return this.routerMap.get(routerName) ?? []
  }

  recordSuccess(model: Model): void {
    model.failureCount = 0
    model.throttledUntil = null
  }

  recordFailure(model: Model): void {
    model.failureCount++
    const backoffSecs = Math.min(60 * Math.pow(2, model.failureCount - 1), 600)
    model.throttledUntil = Date.now() + backoffSecs * 1000
  }

  isThrottled(model: Model): boolean {
    if (model.throttledUntil === null) return false
    return Date.now() < model.throttledUntil
  }
}
