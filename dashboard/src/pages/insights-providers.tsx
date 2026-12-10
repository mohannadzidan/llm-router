import { Link } from '@tanstack/react-router'
import { providerName } from '@/components/model-name'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { PageHeader } from '@/layout/page-header'
import { RangePicker } from '@/layout/range-picker'
import { formatDuration, formatExact, formatPercent, formatTotalCost } from '@/lib/format'
import { errorRate, failureReasons, OUTCOME_SERIES, outcomePoints } from '@/lib/performance'
import type { ProviderPerformance } from '@/lib/types'
import { PerformanceTiles } from '@/usage/performance-tiles'
import { StackedChart } from '@/usage/stacked-chart'
import { Empty, Failed, Loading } from '@/usage/status'
import { usePerformance } from './use-performance'

function Figures({ provider }: { provider: ProviderPerformance }) {
  const rate = errorRate(provider)
  const duration = (ms: number | null) => (ms === null ? '—' : formatDuration(Math.round(ms)))
  const figures = [
    ['Requests', formatExact(provider.attempts)],
    ['Error rate', rate === null ? '—' : formatPercent(rate)],
    ['First token', duration(provider.firstTokenMs)],
    ['95% within', duration(provider.slowFirstTokenMs)],
    ['Tokens/s', provider.tokensPerSecond?.toFixed(1) ?? '—'],
    ['Est. cost', formatTotalCost(provider)],
  ]
  return (
    <dl className="grid grid-cols-3 gap-3 md:grid-cols-6">
      {figures.map(([label, value]) => (
        <div key={label}>
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="font-heading text-xl font-semibold tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

export function ProviderInsights() {
  const report = usePerformance()
  const { data } = report

  return (
    <>
      <PageHeader title="Providers" description="How each provider holds up across all its models.">
        <RangePicker onRefresh={report.refresh} />
      </PageHeader>
      {report.error && <Failed message={report.error} retry={report.reload} />}
      {!data && !report.error && <Loading />}
      {data && data.totals.attempts === 0 && <Empty title="Nothing in this period">Try a longer time range.</Empty>}
      {data && data.totals.attempts > 0 && (
        <div className={`flex flex-col gap-4 transition-opacity ${report.stale ? 'opacity-60' : ''}`}>
          <PerformanceTiles totals={data.totals} />
          {data.providers
            .toSorted((a, b) => b.attempts - a.attempts)
            .map((provider) => {
              const models = data.models.filter((m) => m.provider === provider.provider).length
              const reasons = failureReasons(provider.outcomes)
              return (
                <Card key={provider.provider} role="region" aria-label={providerName(provider.provider)}>
                  <CardHeader>
                    <CardTitle>{providerName(provider.provider)}</CardTitle>
                    <CardDescription>
                      {models === 1 ? '1 model' : `${models} models`}.{' '}
                      {reasons.length === 0
                        ? 'No failures.'
                        : `Failures: ${reasons.map((r) => `${formatExact(r.count)} ${r.label}`).join(', ')}.`}
                    </CardDescription>
                    <CardAction className="flex gap-3 text-sm font-medium">
                      <Link
                        to="/insights/models"
                        search={(previous) => ({ ...previous, provider: provider.provider })}
                        className="underline-offset-4 hover:underline"
                      >
                        Its models
                      </Link>
                      <Link
                        to="/requests"
                        search={(previous) => ({ ...previous, provider: provider.provider })}
                        className="underline-offset-4 hover:underline"
                      >
                        Its requests
                      </Link>
                    </CardAction>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-4">
                    <Figures provider={provider} />
                    <StackedChart
                      series={OUTCOME_SERIES}
                      points={outcomePoints(data.timeline, report.size, report.from, report.until, provider.provider)}
                      unit={report.bucket}
                      className="h-40"
                    />
                  </CardContent>
                </Card>
              )
            })}
        </div>
      )}
    </>
  )
}
