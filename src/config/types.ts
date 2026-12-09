export const PROVIDERS = ['openai', 'anthropic', 'groq', 'together', 'google', 'anthropic-compatible'] as const

export type ProviderName = (typeof PROVIDERS)[number]

export interface ProviderEntry {
  provider: ProviderName
  /** Prefix for router references, to tell apart entries of the same provider type. */
  name?: string
  api_key: string
  models: string[]
  base_url?: string
  /** anthropic-compatible only: how the key is sent. */
  auth?: 'bearer' | 'x-api-key'
  /** Router model name to the provider's own name for it. */
  model_map?: Record<string, string>
  /** Translated providers only: lowers max_tokens for models that accept less than the client asks. */
  max_output_tokens?: number
  /** openai only: sent as reasoning_effort on every request. */
  reasoning_effort?: string
  /** Per-model values, which win over the entry's. */
  model_settings?: Record<string, ModelSettings>
}

export interface ModelSettings {
  max_output_tokens?: number
  reasoning_effort?: string
}

export interface RouterEntry {
  name: string
  models: string[]
}

export interface Config {
  providers: ProviderEntry[]
  routers: RouterEntry[]
}
