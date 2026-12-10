import { Card, CardContent } from '@/components/ui/card'
import { formatDuration, formatExact, formatPercent, formatTotalCost } from '@/lib/format'
import { errorRate, failureReasons, failures } from '@/lib/performance'
import type { Performance } from '@/lib/types'

export function PerformanceTiles({ totals }: { totals: Performance }) {
  const rate = errorRate(totals)
  const [worst] = failureReasons(totals.outcomes)
  const tiles = [
    {
      label: 'Requests',
      value: formatExact(totals.attempts),
      note: totals.outcomes.cancelled
        ? `${formatExact(totals.outcomes.cancelled)} cancelled by the caller`
        : 'to providers',
    },
    {
      label: 'Error rate',
      value: rate === null ? '—' : formatPercent(rate),
      note: worst ? `${formatExact(failures(totals))} failed, mostly ${worst.label}` : 'none failed',
    },
    {
      label: 'First token',
      value: totals.firstTokenMs === null ? '—' : formatDuration(Math.round(totals.firstTokenMs)),
      note:
        totals.slowFirstTokenMs === null
          ? 'typical'
          : `typical; 95% within ${formatDuration(Math.round(totals.slowFirstTokenMs))}`,
    },
    {
      label: 'Output speed',
      value: totals.tokensPerSecond === null ? '—' : `${totals.tokensPerSecond.toFixed(1)}`,
      note: 'typical tokens per second',
    },
    {
      label: 'Estimated cost',
      value: formatTotalCost(totals),
      note: totals.unpriced ? `${formatExact(totals.unpriced)} requests have no price` : 'at list prices',
    },
  ]
  return (
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">
      {tiles.map((tile) => (
        <Card key={tile.label} role="group" aria-label={tile.label}>
          <CardContent>
            <p className="text-sm text-muted-foreground">{tile.label}</p>
            <p className="mt-1 font-heading text-3xl font-semibold tracking-tight tabular-nums">{tile.value}</p>
            <p className="mt-1 text-xs text-muted-foreground">{tile.note}</p>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}
