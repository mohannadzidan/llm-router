import { Link } from '@tanstack/react-router'
import { ModelName } from '@/components/model-name'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatDuration, formatExact, formatPercent } from '@/lib/format'
import { errorRate, failureReasons } from '@/lib/performance'
import type { ModelPerformance } from '@/lib/types'
import { OutcomeBar } from './outcome-bar'

const duration = (ms: number | null) => (ms === null ? '—' : formatDuration(Math.round(ms)))

export function ReliabilityTable({ rows }: { rows: ModelPerformance[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Model</TableHead>
          <TableHead className="text-right">Requests</TableHead>
          <TableHead className="text-right">Error rate</TableHead>
          <TableHead>Outcomes</TableHead>
          <TableHead>Mostly</TableHead>
          <TableHead className="text-right">First token</TableHead>
          <TableHead className="text-right">95% within</TableHead>
          <TableHead className="text-right">Tokens/s</TableHead>
          <TableHead className="text-right">Took</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows
          .toSorted((a, b) => b.attempts - a.attempts)
          .map((row) => {
            const rate = errorRate(row)
            return (
              <TableRow key={`${row.provider}:${row.model}`}>
                <TableCell className="font-medium">
                  <Link
                    to="/requests"
                    search={(previous) => ({ ...previous, provider: row.provider, model: row.model })}
                    className="underline-offset-4 hover:underline"
                    title="See these requests"
                  >
                    <ModelName model={row.model} provider={row.provider} />
                  </Link>
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatExact(row.attempts)}</TableCell>
                <TableCell className="text-right tabular-nums">{rate === null ? '—' : formatPercent(rate)}</TableCell>
                <TableCell>
                  <OutcomeBar outcomes={row.outcomes} />
                </TableCell>
                <TableCell className="text-muted-foreground">{failureReasons(row.outcomes)[0]?.label ?? '—'}</TableCell>
                <TableCell className="text-right tabular-nums">{duration(row.firstTokenMs)}</TableCell>
                <TableCell className="text-right tabular-nums">{duration(row.slowFirstTokenMs)}</TableCell>
                <TableCell className="text-right tabular-nums">{row.tokensPerSecond?.toFixed(1) ?? '—'}</TableCell>
                <TableCell className="text-right tabular-nums">{duration(row.durationMs)}</TableCell>
              </TableRow>
            )
          })}
      </TableBody>
    </Table>
  )
}
