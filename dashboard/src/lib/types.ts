export interface Totals {
  requests: number
  failed: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  cost: number
  unpriced: number
}

export type ModelTotals = Totals & { provider: string; model: string }
export type Bucket = Totals & { start: number }
export type SessionTotals = Totals & { sessionId: string; firstAt: number; lastAt: number }

export interface Summary {
  totals: Totals
  byModel: ModelTotals[]
  timeline: Bucket[]
}

export interface RequestRow {
  id: number
  createdAt: number
  requestedModel: string
  provider: string
  model: string
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  status: number
  durationMs: number
  costUsd: number | null
}

export interface SessionDetail {
  totals: Totals
  byModel: ModelTotals[]
}

export interface RequestPage {
  requests: RequestRow[]
  /** How many match the filter, across all pages. */
  total: number
  statuses: Array<{ status: number; count: number }>
}

export interface RequestDetail {
  request: RequestRow & { sessionId: string | null }
  /** null once the request is too old to keep them. */
  details: {
    url: string
    method: string
    requestHeaders: Record<string, string>
    requestBody: string | null
    responseStatus: number | null
    responseHeaders: Record<string, string>
    responseBody: string | null
    error: string | null
  } | null
}

/** US dollars per million tokens. */
export interface Price {
  input: number
  output: number
  cacheRead?: number | null
  cacheWrite?: number | null
}

export interface ModelInfo {
  price: Price | null
  market: { price: Price; source: string } | null
  name: string | null
  contextWindow: number | null
  maxOutputTokens: number | null
  efforts: string[]
  source: string
  exact: boolean
}

export interface ConfigModel {
  name: string
  upstreamName: string | null
  maxOutputTokens: number | null
  reasoningEffort: string | null
  contextWindow: number | null
  listed: boolean
  price: Price | null
}

export interface ConfigProvider {
  id?: number
  type: string
  name: string | null
  baseUrl: string | null
  auth: string | null
  forwardClientHeaders: boolean
  marketPricing: boolean
  headers: Array<{ name: string; value: string }>
  models: ConfigModel[]
  keyReference?: string | null
  keyPreview?: string | null
  keyReadable?: boolean
  /** Set only when entering a new key. */
  apiKey?: string | null
}

/** A provider type signed in to by its own app, so with no key or address to set. */
export interface SubscriptionInfo {
  type: string
  label: string
  client: string
}

export interface Chain {
  name: string
  targets: string[]
}

export interface ConfigResponse {
  revision: number
  providers: ConfigProvider[]
  routers: Chain[]
  providerTypes: string[]
  subscriptions: SubscriptionInfo[]
  status: Array<{ provider: string; model: string; retryInMs: number }>
}
