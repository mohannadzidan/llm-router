import type { Totals } from '@/lib/types'

/** Fixed order, so each kind keeps its color everywhere. */
export const SERIES = [
  { key: 'input', label: 'Input', color: 'var(--series-input)' },
  { key: 'output', label: 'Output', color: 'var(--series-output)' },
  { key: 'cacheRead', label: 'Cache read', color: 'var(--series-cache-read)' },
  { key: 'cacheWrite', label: 'Cache write', color: 'var(--series-cache-write)' },
] as const satisfies ReadonlyArray<{ key: keyof Totals; label: string; color: string }>
