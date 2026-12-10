import { z } from 'zod'

const seconds = z.number('must be a number').positive('must be more than 0').max(86_400, 'must be at most a day')
const count = z.int('must be a whole number').min(1, 'must be at least 1').max(1000, 'must be at most 1000')
const enabled = z.boolean()

/**
 * When a target is left alone for a while. Some say what a failure is (too slow), the rest
 * when failures are enough to pause. A rate limit or a broken setup pauses at once regardless.
 */
export const policySchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('consecutive_failures'), enabled, count }),
  z.strictObject({ type: z.literal('failures_in_window'), enabled, count, seconds }),
  z.strictObject({
    type: z.literal('failure_rate'),
    enabled,
    percent: z.number().min(1, 'must be at least 1').max(100, 'must be at most 100'),
    seconds,
    minRequests: count,
  }),
  /** Streaming only: give up and try the next model if nothing has started by then. */
  z.strictObject({ type: z.literal('first_token'), enabled, seconds }),
  /** Streaming only: an answer slower than this counts as a failure. */
  z.strictObject({
    type: z.literal('output_rate'),
    enabled,
    tokensPerSecond: z.number().positive('must be more than 0'),
    minTokens: z.int().min(1, 'must be at least 1'),
  }),
  z.strictObject({ type: z.literal('pause_duration'), enabled, firstSeconds: seconds, maxSeconds: seconds }),
  /** Leaves the model out of a request too large for it. Does not pause it. */
  z.strictObject({
    type: z.literal('context_limit'),
    enabled,
    percent: z.number().min(1, 'must be at least 1').max(100, 'must be at most 100'),
  }),
])

export type Policy = z.infer<typeof policySchema>
export type PolicyType = Policy['type']

export const policyList = z
  .array(policySchema)
  .refine((list) => new Set(list.map((p) => p.type)).size === list.length, {
    message: 'each kind of policy may appear once',
  })

/** A policy a request broke, said in words at the time: the settings may change afterwards. */
export interface Violation {
  policy: PolicyType
  message: string
}

/** What a provider starts with. */
export const DEFAULT_POLICIES: Policy[] = [{ type: 'consecutive_failures', enabled: true, count: 3 }]

/** A model's policy replaces its provider's of the same type, also to switch it off. */
export function effectivePolicies(provider: Policy[], model: Policy[] = []): Policy[] {
  const byType = new Map(provider.map((p) => [p.type, p]))
  for (const policy of model) byType.set(policy.type, policy)
  return [...byType.values()].filter((p) => p.enabled)
}

export const findPolicy = <T extends PolicyType>(policies: Policy[], type: T) =>
  policies.find((p): p is Extract<Policy, { type: T }> => p.type === type && p.enabled)
