import type { Policy, PolicyType } from './types'

export interface PolicyKind {
  label: string
  help: string
  /** The numbers to set, in the order they are shown. */
  fields: Array<{ key: string; label: string }>
  initial: Policy
  describe: (policy: Policy) => string
}

const kind = <T extends PolicyType>(
  initial: Extract<Policy, { type: T }>,
  label: string,
  help: string,
  fields: Array<{ key: Exclude<keyof Extract<Policy, { type: T }>, 'type' | 'enabled'> & string; label: string }>,
  describe: (policy: Extract<Policy, { type: T }>) => string,
): PolicyKind => ({ initial, label, help, fields, describe: describe as PolicyKind['describe'] })

export const POLICY_KINDS: Record<PolicyType, PolicyKind> = {
  consecutive_failures: kind<'consecutive_failures'>(
    { type: 'consecutive_failures', enabled: true, count: 3 },
    'Failures in a row',
    'Pauses after this many temporary failures with no success between them.',
    [{ key: 'count', label: 'Failures' }],
    (p) => `after ${p.count} in a row`,
  ),
  failures_in_window: kind<'failures_in_window'>(
    { type: 'failures_in_window', enabled: true, count: 3, seconds: 300 },
    'Failures in a time window',
    'Pauses after this many temporary failures in the window, even with successes between them.',
    [
      { key: 'count', label: 'Failures' },
      { key: 'seconds', label: 'Within (seconds)' },
    ],
    (p) => `${p.count} in ${p.seconds}s`,
  ),
  failure_rate: kind<'failure_rate'>(
    { type: 'failure_rate', enabled: true, percent: 50, seconds: 300, minRequests: 5 },
    'Failure rate',
    'Pauses when this share of the requests in the window failed.',
    [
      { key: 'percent', label: 'Failed (%)' },
      { key: 'seconds', label: 'Within (seconds)' },
      { key: 'minRequests', label: 'At least (requests)' },
    ],
    (p) => `${p.percent}% of ${p.minRequests}+ requests in ${p.seconds}s`,
  ),
  first_token: kind<'first_token'>(
    { type: 'first_token', enabled: true, seconds: 30 },
    'Time to first token',
    'For streamed requests: if nothing has started by then, the next model is tried and this counts as a failure. Not applied to the last model left. A model that sends nothing while thinking needs a higher limit.',
    [{ key: 'seconds', label: 'Seconds' }],
    (p) => `within ${p.seconds}s`,
  ),
  output_rate: kind<'output_rate'>(
    { type: 'output_rate', enabled: true, tokensPerSecond: 10, minTokens: 200 },
    'Output speed',
    'For streamed requests: a slower answer is still delivered, then counts as a failure. Short answers are not judged.',
    [
      { key: 'tokensPerSecond', label: 'At least (tokens/s)' },
      { key: 'minTokens', label: 'Judge answers from (tokens)' },
    ],
    (p) => `at least ${p.tokensPerSecond} tokens/s`,
  ),
  pause_duration: kind<'pause_duration'>(
    { type: 'pause_duration', enabled: true, firstSeconds: 10, maxSeconds: 3600 },
    'Pause length',
    'How long a pause lasts. It doubles each time in a row, up to the maximum (an hour at most).',
    [
      { key: 'firstSeconds', label: 'First (seconds)' },
      { key: 'maxSeconds', label: 'Maximum (seconds)' },
    ],
    (p) => `${p.firstSeconds}s, doubling to ${p.maxSeconds}s`,
  ),
  context_limit: kind<'context_limit'>(
    { type: 'context_limit', enabled: true, percent: 80 },
    'Context limit',
    "Leaves the model out of a request whose input would fill more than this share of its context window. The model is not paused. The input's size is an estimate, and a model with no context window set is never left out.",
    [{ key: 'percent', label: 'Of the context window (%)' }],
    (p) => `skip above ${p.percent}% of the window`,
  ),
}

export const DEFAULT_POLICIES: Policy[] = [POLICY_KINDS.consecutive_failures.initial]

/** Output tokens per second once the answer had started, if that was seen. */
export function outputSpeed(r: { outputTokens: number; durationMs: number; firstTokenMs: number | null }) {
  // Less than this is one burst, as the router also judges it.
  if (r.firstTokenMs === null || r.outputTokens === 0 || r.durationMs - r.firstTokenMs < 200) return null
  return r.outputTokens / ((r.durationMs - r.firstTokenMs) / 1000)
}
