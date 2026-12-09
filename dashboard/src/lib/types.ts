export interface Totals {
  requests: number
  failed: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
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

export interface ConfigModel {
  name: string
  upstreamName: string | null
  maxOutputTokens: number | null
  reasoningEffort: string | null
  contextWindow: number | null
}

export interface ConfigProvider {
  id?: number
  type: string
  name: string | null
  baseUrl: string | null
  auth: string | null
  models: ConfigModel[]
  keyReference?: string | null
  keyPreview?: string | null
  keyReadable?: boolean
  /** Set only when entering a new key. */
  apiKey?: string | null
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
  status: Array<{ provider: string; model: string; retryInMs: number }>
}
