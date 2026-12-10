import { lte } from 'drizzle-orm'
import type { Db } from '../db'
import { requestDetails, usage } from '../db/schema'
import { capturingFetch, redactor, type Exchange, type Hidden } from './exchange'
import logger from '../logger'
import type { Price } from '../config/types'
import { costOf } from './cost'

export interface Tokens {
  /** Input that was neither read from nor written to a prompt cache. */
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

export interface AttemptInfo {
  api: 'openai' | 'anthropic'
  sessionId: string | null
  requestedModel: string
  provider: string
  model: string
  /** The model's price, if it has one. */
  price?: Price
}

/** Collects what one attempt used; `end` writes it, once. */
export interface Tracker {
  tokens: (tokens: Partial<Tokens>) => void
  /** What to call the provider with, so that the exchange is on record. */
  fetch: typeof fetch
  end: (status: number, error?: string) => void
}

export interface UsageRecorder {
  start: (info: AttemptInfo, hidden?: Hidden) => Tracker
}

/** How many requests keep their headers and bodies. */
export const DETAILS_KEPT = 5000

export const NO_TRACKING: Tracker = { tokens: () => {}, fetch: (input, init) => fetch(input, init), end: () => {} }
export const NO_RECORDER: UsageRecorder = { start: () => NO_TRACKING }

export function sessionIdOf(headers: Record<string, unknown>): string | null {
  const value = headers['x-claude-code-session-id']
  return typeof value === 'string' && value ? value.slice(0, 200) : null
}

/** From the AI SDK's usage, whose input total includes cached tokens. */
export function tokensFromSdk(reported: any): Tokens {
  const cacheRead = reported?.inputTokenDetails?.cacheReadTokens ?? 0
  const cacheWrite = reported?.inputTokenDetails?.cacheWriteTokens ?? 0
  return {
    input: Math.max(0, (reported?.inputTokens ?? 0) - cacheRead - cacheWrite),
    output: reported?.outputTokens ?? 0,
    cacheRead,
    cacheWrite,
  }
}

export function databaseRecorder(db: Db, now: () => number = Date.now): UsageRecorder {
  return {
    start(info, hidden = { secrets: [], headers: [] }) {
      const exchange: Exchange = {
        url: '',
        method: '',
        requestHeaders: {},
        requestBody: '',
        responseStatus: null,
        responseHeaders: {},
        responseBody: '',
      }
      const startedAt = now()
      const total: Tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
      let ended = false
      return {
        tokens: (tokens) => Object.assign(total, tokens),
        fetch: capturingFetch(exchange),
        end(status, error) {
          if (ended) return
          ended = true
          try {
            const { price, ...row } = info
            const { id } = db
              .insert(usage)
              .values({
                ...row,
                costUsd: price ? costOf(price, total) : null,
                createdAt: startedAt,
                inputTokens: total.input,
                outputTokens: total.output,
                cacheReadTokens: total.cacheRead,
                cacheWriteTokens: total.cacheWrite,
                status,
                durationMs: now() - startedAt,
              })
              .returning({ id: usage.id })
              .get()
            if (exchange.url) saveDetails(db, id, exchange, hidden, status >= 400, error)
          } catch (err) {
            // Bookkeeping must never fail a request.
            logger.error({ error: (err as Error).name }, 'Could not record usage')
          }
        },
      }
    },
  }
}

function saveDetails(db: Db, usageId: number, exchange: Exchange, hidden: Hidden, failed: boolean, error?: string) {
  const redact = redactor(hidden)
  db.insert(requestDetails)
    .values({
      usageId,
      url: redact.text(exchange.url),
      method: exchange.method,
      requestHeaders: redact.headers(exchange.requestHeaders),
      requestBody: failed ? redact.body(exchange.requestBody) : null,
      responseStatus: exchange.responseStatus,
      responseHeaders: redact.headers(exchange.responseHeaders),
      responseBody: failed ? redact.body(exchange.responseBody) : null,
      error: failed && error ? redact.body(error) : null,
    })
    .run()
  // Now and then is enough.
  if (usageId % 100 === 0)
    db.delete(requestDetails)
      .where(lte(requestDetails.usageId, usageId - DETAILS_KEPT))
      .run()
}
