import { useNavigate, useSearch } from '@tanstack/react-router'
import { Choice } from '@/components/choice'
import { providerName } from '@/components/model-name'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { PageHeader } from '@/layout/page-header'
import { RangePicker } from '@/layout/range-picker'
import { failures, OUTCOME_SERIES, outcomePoints } from '@/lib/performance'
import { ModelTable } from '@/usage/model-table'
import { PerformanceTiles } from '@/usage/performance-tiles'
import { ReliabilityTable } from '@/usage/reliability-table'
import { StackedChart } from '@/usage/stacked-chart'
import { Empty, Failed, Loading } from '@/usage/status'
import { usePerformance } from './use-performance'

export function ModelInsights() {
  const { provider } = useSearch({ from: '__root__' })
  const navigate = useNavigate()
  const report = usePerformance(provider)
  const { data } = report

  const names = new Set(data?.providerNames)
  // A chosen provider stays listed even if the new time range has none of it.
  if (provider !== undefined) names.add(provider)
  const options = [
    { value: 'all', label: 'All providers' },
    ...[...names].map((name) => ({ value: name, label: providerName(name) })),
  ]

  return (
    <>
      <PageHeader title="Models" description="Reliability, speed and cost of each model.">
        <Choice
          label="Filter by provider"
          value={provider ?? 'all'}
          options={options}
          onChange={(next) =>
            navigate({
              to: '.',
              search: (previous) => ({ ...previous, provider: next === 'all' ? undefined : next }),
              replace: true,
            })
          }
        />
        <RangePicker onRefresh={report.refresh} />
      </PageHeader>
      {report.error && <Failed message={report.error} retry={report.reload} />}
      {!data && !report.error && <Loading />}
      {data && data.totals.attempts === 0 && <Empty title="Nothing in this period">Try a longer time range.</Empty>}
      {data && data.totals.attempts > 0 && (
        <div className={`flex flex-col gap-4 transition-opacity ${report.stale ? 'opacity-60' : ''}`}>
          <PerformanceTiles totals={data.totals} />
          <Card>
            <CardHeader>
              <CardTitle>Reliability and speed</CardTitle>
              <CardDescription>Timings are of successful requests. Choose a model to see its requests.</CardDescription>
            </CardHeader>
            <CardContent>
              <ReliabilityTable rows={data.models} />
            </CardContent>
          </Card>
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
              <CardTitle>Tokens and cost</CardTitle>
            </CardHeader>
            <CardContent>
              <ModelTable rows={data.models.map((m) => ({ ...m, requests: m.attempts, failed: failures(m) }))} />
            </CardContent>
          </Card>
        </div>
      )}
    </>
  )
}
