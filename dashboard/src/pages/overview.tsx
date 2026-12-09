import { useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { PageHeader } from '@/layout/page-header'
import { RangePicker, usePeriod } from '@/layout/range-picker'
import { BUCKET_MS, fillBuckets, rangeQuery, resolvePeriod } from '@/lib/range'
import type { Summary } from '@/lib/types'
import { useApi } from '@/lib/use-api'
import { ModelTable } from '@/usage/model-table'
import { StatTiles } from '@/usage/stat-tiles'
import { Empty, Failed, Loading } from '@/usage/status'
import { TokenChart } from '@/usage/token-chart'

export const REFRESH_MS = 10_000

export function Overview() {
  const period = usePeriod()
  const [now, setNow] = useState(() => Date.now())
  const { data, error, stale, reload } = useApi<Summary>(`/api/usage/summary?${rangeQuery(period, now)}`, REFRESH_MS)
  const refresh = () => {
    setNow(Date.now())
    reload()
  }

  const { from, to, bucket } = resolvePeriod(period, now)
  // A refresh may bring a period that started after `now`.
  const until = Math.max(Math.min(now, (to ?? Infinity) - 1), data?.timeline.at(-1)?.start ?? 0)

  return (
    <>
      <PageHeader title="Overview" description="Tokens across all models and sessions.">
        <RangePicker onRefresh={refresh} />
      </PageHeader>
      {error && <Failed message={error} retry={reload} />}
      {!data && !error && <Loading />}
      {data && data.totals.requests === 0 && (
        <Empty title="No requests yet">
          Send a request through the router and it appears here within a few seconds.
        </Empty>
      )}
      {data && data.totals.requests > 0 && (
        <div className={`flex flex-col gap-4 transition-opacity ${stale ? 'opacity-60' : ''}`}>
          <StatTiles totals={data.totals} />
          <Card>
            <CardHeader>
              <CardTitle>Tokens per {bucket}</CardTitle>
            </CardHeader>
            <CardContent>
              <TokenChart buckets={fillBuckets(data.timeline, BUCKET_MS[bucket], from, until)} unit={bucket} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>By model</CardTitle>
            </CardHeader>
            <CardContent>
              <ModelTable rows={data.byModel} />
            </CardContent>
          </Card>
        </div>
      )}
    </>
  )
}
