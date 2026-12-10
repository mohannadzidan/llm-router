import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { PageHeader } from '@/layout/page-header'
import { RangePicker, usePeriod } from '@/layout/range-picker'
import { OUTCOME_SERIES, outcomePoints } from '@/lib/performance'
import { fillBuckets, noTotals, rangeQuery } from '@/lib/range'
import type { Summary } from '@/lib/types'
import { useApi } from '@/lib/use-api'
import { PerformanceTiles } from '@/usage/performance-tiles'
import { RoutesTable } from '@/usage/routes-table'
import { StackedChart } from '@/usage/stacked-chart'
import { StatTiles } from '@/usage/stat-tiles'
import { Empty, Failed, Loading } from '@/usage/status'
import { TokenChart } from '@/usage/token-chart'
import { REFRESH_MS, usePerformance } from './use-performance'

export function Insights() {
  const period = usePeriod()
  const report = usePerformance()
  const summary = useApi<Summary>(`/api/usage/summary?${rangeQuery(period, report.now)}`, REFRESH_MS)
  const { data } = report
  const error = report.error ?? summary.error
  const retry = () => {
    report.reload()
    summary.reload()
  }

  return (
    <>
      <PageHeader title="Insights" description="How the router is doing across all providers and sessions.">
        <RangePicker
          onRefresh={() => {
            report.refresh()
            summary.reload()
          }}
        />
      </PageHeader>
      {error && <Failed message={error} retry={retry} />}
      {(!data || !summary.data) && !error && <Loading />}
      {data && data.totals.attempts === 0 && (
        <Empty title="No requests yet">
          Send a request through the router and it appears here within a few seconds.
        </Empty>
      )}
      {data && summary.data && data.totals.attempts > 0 && (
        <div className={`flex flex-col gap-4 transition-opacity ${report.stale ? 'opacity-60' : ''}`}>
          <PerformanceTiles totals={data.totals} />
          <Card>
            <CardHeader>
              <CardTitle>Outcomes per {report.bucket}</CardTitle>
            </CardHeader>
            <CardContent>
              <StackedChart
                series={OUTCOME_SERIES}
                points={outcomePoints(data.timeline, report.size, report.from, report.until)}
                unit={report.bucket}
              />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Who answered</CardTitle>
              <CardDescription>
                What clients asked for, and which models were tried and answered. Fallbacks show as extra rows.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <RoutesTable routes={data.routes} />
            </CardContent>
          </Card>
          <StatTiles totals={summary.data.totals} tokensOnly />
          <Card>
            <CardHeader>
              <CardTitle>Tokens per {report.bucket}</CardTitle>
            </CardHeader>
            <CardContent>
              <TokenChart
                buckets={fillBuckets(summary.data.timeline, report.size, report.from, report.until, noTotals)}
                unit={report.bucket}
              />
            </CardContent>
          </Card>
        </div>
      )}
    </>
  )
}
