export type ProviderName = 'openai' | 'anthropic' | 'groq' | 'together' | 'google'

export interface ProviderEntry {
  provider: ProviderName
  api_key: string
  models: string[]
  base_url?: string
}

export interface RouterEntry {
  name: string
  models: string[]
}

export interface Config {
  providers: ProviderEntry[]
  routers: RouterEntry[]
}
