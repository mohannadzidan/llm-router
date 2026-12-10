import { useState } from 'react'
import { usePeriod } from '@/layout/range-picker'
import { BUCKET_MS, rangeQuery, resolvePeriod } from '@/lib/range'
import type { PerformanceReport } from '@/lib/types'
import { useApi } from '@/lib/use-api'

export const REFRESH_MS = 10_000

/** The report of the chosen period, and what is needed to draw it over time. */
export function usePerformance(provider?: string) {
  const period = usePeriod()
  const [now, setNow] = useState(() => Date.now())
  const query = new URLSearchParams(rangeQuery(period, now))
  if (provider !== undefined) query.set('provider', provider)
  const { data, error, stale, reload } = useApi<PerformanceReport>(`/api/usage/performance?${query}`, REFRESH_MS)

  const { from, to, bucket } = resolvePeriod(period, now)
  return {
    data,
    error,
    stale,
    reload,
    refresh: () => {
      setNow(Date.now())
      reload()
    },
    from,
    // A refresh may bring a period that started after `now`.
    until: Math.max(Math.min(now, (to ?? Infinity) - 1), data?.timeline.at(-1)?.start ?? 0),
    bucket,
    size: BUCKET_MS[bucket],
    now,
  }
}
