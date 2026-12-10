import { ModelName, ModelRef } from '@/components/model-name'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatExact, formatPercent } from '@/lib/format'
import type { PerformanceReport } from '@/lib/types'

/** For each name clients asked for, who answered it: how far down its fallback chain it went. */
export function RoutesTable({ routes }: { routes: PerformanceReport['routes'] }) {
  const byName = new Map<string, PerformanceReport['routes']>()
  for (const route of routes) byName.set(route.requested, [...(byName.get(route.requested) ?? []), route])
  const names = [...byName].map(([requested, targets]) => ({
    requested,
    targets: targets.toSorted((a, b) => b.ok - a.ok || b.attempts - a.attempts),
    answered: targets.reduce((n, t) => n + t.ok, 0),
    attempts: targets.reduce((n, t) => n + t.attempts, 0),
  }))
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Asked for</TableHead>
          <TableHead>Model tried</TableHead>
          <TableHead className="text-right">Tried</TableHead>
          <TableHead className="text-right">Answered</TableHead>
          <TableHead>Share of the answers</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {names
          .toSorted((a, b) => b.attempts - a.attempts)
          .flatMap(({ requested, targets, answered }) =>
            targets.map((target, i) => {
              const share = answered === 0 ? 0 : target.ok / answered
              return (
                <TableRow key={`${requested}\n${target.provider}\n${target.model}`}>
                  {i === 0 && (
                    <TableCell rowSpan={targets.length} className="align-top font-medium">
                      <ModelRef reference={requested} />
                    </TableCell>
                  )}
                  <TableCell>
                    <ModelName model={target.model} provider={target.provider} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatExact(target.attempts)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatExact(target.ok)}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <div aria-hidden className="h-2 w-32 rounded-full bg-muted">
                        <div className="h-full rounded-full bg-primary" style={{ width: `${share * 100}%` }} />
                      </div>
                      <span className="tabular-nums">{formatPercent(share)}</span>
                    </div>
                  </TableCell>
                </TableRow>
              )
            }),
          )}
      </TableBody>
    </Table>
  )
}
