import type { ProviderName } from '../config/types'
import type { Model } from '../registry/model-registry'

const EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh']

/** The levels each provider's SDK takes. The others have no equivalent, or only for some models. */
const ACCEPTED: Partial<Record<ProviderName, string[]>> = {
  openai: EFFORTS,
  groq: ['none', 'low', 'medium', 'high'],
  anthropic: ['low', 'medium', 'high', 'xhigh'],
}

/** The effort a request asks for, if any. Checked here: the SDK would blame the provider for a bad one. */
export function parseEffort(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'string' && EFFORTS.includes(value)) return value
  throw new Error(`reasoning_effort must be one of: ${EFFORTS.join(', ')}`)
}

/** What a model is sent: the request's effort if its provider takes it, else the configured one. */
export const effortFor = (model: Model, requested?: string): string | undefined =>
  requested && ACCEPTED[model.provider]?.includes(requested) ? requested : model.reasoningEffort

export function effortOptions(model: Model, requested?: string) {
  const effort = effortFor(model, requested)
  if (!effort) return undefined
  return model.provider === 'anthropic' ? { anthropic: { effort } } : { [model.provider]: { reasoningEffort: effort } }
}
