import type { Policy } from '../health/policies'
import { SUBSCRIPTION_TYPES } from '../subscriptions'

export const PROVIDERS = [
  'openai',
  'anthropic',
  'groq',
  'together',
  'google',
  'anthropic-compatible',
  ...SUBSCRIPTION_TYPES,
] as const

export type ProviderName = (typeof PROVIDERS)[number]

export interface ProviderEntry {
  provider: ProviderName
  /** Prefix for router references, to tell apart entries of the same provider type. */
  name?: string
  /** Left out for a subscription, whose login stays with its app. */
  api_key?: string
  models: string[]
  base_url?: string
  /** anthropic-compatible only: how the key is sent. */
  auth?: 'bearer' | 'x-api-key'
  /** anthropic and anthropic-compatible only: also send the headers that identify the client. */
  forward_client_headers?: boolean
  /** Estimate costs at market price rather than this provider's, such as for a free tier. */
  market_pricing?: boolean
  /** Sent with every request to this provider, over any header of the same name. */
  headers?: Record<string, string>
  /** Router model name to the provider's own name for it. */
  model_map?: Record<string, string>
  /** Translated providers only: lowers max_tokens for models that accept less than the client asks. */
  max_output_tokens?: number
  /** openai only: sent as reasoning_effort on every request. */
  reasoning_effort?: string
  /** When to pause this entry's models; the defaults if left out. */
  policies?: Policy[]
  /** Per-model values, which win over the entry's. */
  model_settings?: Record<string, ModelSettings>
}

/** US dollars per million tokens. */
export interface Price {
  input: number
  output: number
  cacheRead?: number | null
  cacheWrite?: number | null
}

export interface ModelSettings {
  policies?: Policy[]
  context_window?: number
  price?: Price
  /** Offered by itself in the model list, as `provider:model`. */
  listed?: boolean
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
