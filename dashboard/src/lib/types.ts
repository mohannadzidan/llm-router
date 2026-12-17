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
  /** Until the answer started; null if that was not seen. */
  firstTokenMs: number | null
  /** The policies this request broke. */
  violations: Array<{ policy: PolicyType; message: string }> | null
  costUsd: number | null
  appId: number | null
}

export interface SessionDetail {
  totals: Totals
  byModel: ModelTotals[]
}

export interface AppKey {
  id: number
  label: string
  prefix: string
  createdAt: number
  revokedAt: number | null
  /** Spent this period. */
  spent: number
}

export interface GatewayApp {
  id: number
  name: string
  quotaUsd: number
  resetDay: number
  /** When this period began and when it ends. */
  since: number
  resetsAt: number
  spent: number
  keys: AppKey[]
}

export interface RequestPage {
  requests: RequestRow[]
  /** How many match the filter, across all pages. */
  total: number
  statuses: Array<{ status: number; count: number }>
  /** Everything that answered in this period, whatever is filtered. */
  models: Array<{ provider: string; model: string }>
}

export type Outcome = 'ok' | 'rateLimited' | 'timedOut' | 'serverError' | 'rejected' | 'badRequest' | 'cancelled'
export type Outcomes = Record<Outcome, number>

/** How requests went: all of them, or those of one provider or model. */
export interface Performance {
  attempts: number
  outcomes: Outcomes
  /** Timings are of successful requests, and null if there is none to take them from. */
  firstTokenMs: number | null
  /** 95 in 100 started sooner than this. */
  slowFirstTokenMs: number | null
  tokensPerSecond: number | null
  durationMs: number | null
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  cost: number
  unpriced: number
}

export type ProviderPerformance = Performance & { provider: string }
export type ModelPerformance = ProviderPerformance & { model: string }

export interface PerformanceReport {
  totals: Performance
  providers: ProviderPerformance[]
  models: ModelPerformance[]
  timeline: Array<{ start: number; provider: string; outcomes: Outcomes }>
  /** How often each model was tried for a name that was asked for, and answered. */
  routes: Array<{ requested: string; provider: string; model: string; attempts: number; ok: number }>
  providerNames: string[]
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

/** When a model is left alone for a while. */
export type Policy = { enabled: boolean } & (
  | { type: 'consecutive_failures'; count: number }
  | { type: 'failures_in_window'; count: number; seconds: number }
  | { type: 'failure_rate'; percent: number; seconds: number; minRequests: number }
  | { type: 'first_token'; seconds: number }
  | { type: 'output_rate'; tokensPerSecond: number; minTokens: number }
  | { type: 'pause_duration'; firstSeconds: number; maxSeconds: number }
  | { type: 'context_limit'; percent: number }
)

export type PolicyType = Policy['type']

/** How a model is doing now. */
export interface ModelMetrics {
  provider: string
  model: string
  /** In the last minute. */
  requests: number
  failed: number
  /** Typical of its latest streamed answers; null if there is none. */
  firstTokenMs: number | null
  tokensPerSecond: number | null
}

export interface ConfigModel {
  /** What differs from the provider's. */
  policies: Policy[]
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
  policies: Policy[]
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
  status: Array<{ provider: string; model: string; retryInMs: number; reason?: string }>
}
