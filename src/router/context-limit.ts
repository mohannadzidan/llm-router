import { findPolicy, type Violation } from '../health/policies'
import type { Model } from '../registry/model-registry'
import type { Tokens } from '../usage/recorder'

/** A rough guess for text, until a session's own requests say better. */
const TOKENS_PER_CHARACTER = 0.25
const TOKENS_PER_IMAGE = 1600
const SESSIONS_KEPT = 1000
/** Inline files: their length says nothing about what they cost. */
const INLINE_DATA = /"(?:data|url)"\s*:\s*"(?:data:[^",]*,)?[A-Za-z0-9+/=]{1000,}"/g

export interface Size {
  characters: number
  images: number
}

export function sizeOf(body: string): Size {
  let images = 0
  const text = body.replace(INLINE_DATA, () => {
    images++
    return ''
  })
  return { characters: text.length, images }
}

/**
 * Guesses a request's input tokens before it is sent. Providers count differently and
 * only afterwards, so each session's reported counts correct the guess for its next one.
 */
export class InputSizes {
  private readonly ratios = new Map<string, number>()

  estimate(session: string | null, { characters, images }: Size): number {
    const ratio = (session && this.ratios.get(session)) || TOKENS_PER_CHARACTER
    return Math.round(characters * ratio + images * TOKENS_PER_IMAGE)
  }

  learn(session: string | null, { characters, images }: Size, tokens: Partial<Tokens>): void {
    const input = (tokens.input ?? 0) + (tokens.cacheRead ?? 0) + (tokens.cacheWrite ?? 0)
    // A short request is mostly overhead, which would skew the ratio for a long one.
    if (!session || input === 0 || characters < 4000) return
    const ratio = (input - images * TOKENS_PER_IMAGE) / characters
    this.ratios.delete(session)
    this.ratios.set(session, Math.min(0.6, Math.max(0.15, ratio)))
    if (this.ratios.size > SESSIONS_KEPT) this.ratios.delete(this.ratios.keys().next().value!)
  }
}

const limitOf = (model: Model) => {
  const policy = findPolicy(model.policies ?? [], 'context_limit')
  return policy && model.contextWindow ? { window: model.contextWindow, percent: policy.percent } : undefined
}

/** The targets with room for the request, and what to note about those left out. */
export function withRoom(targets: Model[], tokens: number): { targets: Model[]; skipped?: Violation } {
  const full = new Set(
    targets.filter((m) => {
      const limit = limitOf(m)
      return limit && tokens > (limit.window * limit.percent) / 100
    }),
  )
  if (full.size === 0) return { targets }

  let kept = targets.filter((m) => !full.has(m))
  // With room nowhere, the roomiest still gets it, so that the provider's own error comes back.
  if (kept.length === 0) {
    const largest = Math.max(...targets.map((m) => m.contextWindow ?? 0))
    kept = targets.filter((m) => m.contextWindow === largest)
  }
  const names = new Map(
    [...full]
      .filter((m) => !kept.includes(m))
      .map((m) => {
        const { window, percent } = limitOf(m)!
        return [m.model, `${m.model} (over ${percent}% of ${window.toLocaleString('en')})`]
      }),
  )
  if (names.size === 0) return { targets: kept }
  const message = `About ${tokens.toLocaleString('en')} input tokens, so skipped ${[...names.values()].join(', ')}.`
  return { targets: kept, skipped: { policy: 'context_limit', message } }
}
