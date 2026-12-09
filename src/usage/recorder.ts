import type { Db } from '../db'
import { usage } from '../db/schema'
import logger from '../logger'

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
}

/** Collects what one attempt used; `end` writes it, once. */
export interface Tracker {
  tokens: (tokens: Partial<Tokens>) => void
  end: (status: number) => void
}

export interface UsageRecorder {
  start: (info: AttemptInfo) => Tracker
}

export const NO_TRACKING: Tracker = { tokens: () => {}, end: () => {} }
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
    start(info) {
      const startedAt = now()
      const total: Tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
      let ended = false
      return {
        tokens: (tokens) => Object.assign(total, tokens),
        end(status) {
          if (ended) return
          ended = true
          try {
            db.insert(usage)
              .values({
                ...info,
                createdAt: startedAt,
                inputTokens: total.input,
                outputTokens: total.output,
                cacheReadTokens: total.cacheRead,
                cacheWriteTokens: total.cacheWrite,
                status,
                durationMs: now() - startedAt,
              })
              .run()
          } catch (err) {
            // Bookkeeping must never fail a request.
            logger.error({ error: (err as Error).name }, 'Could not record usage')
          }
        },
      }
    },
  }
}
