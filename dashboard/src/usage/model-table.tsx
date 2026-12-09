import { providerName } from '@/components/model-name'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatExact, formatTotalCost } from '@/lib/format'
import type { ModelTotals } from '@/lib/types'
import { SERIES } from './series'

export function ModelTable({ rows }: { rows: ModelTotals[] }) {
  const sorted = rows.toSorted((a, b) => b.input + b.output + b.cacheRead - (a.input + a.output + a.cacheRead))
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Model</TableHead>
          <TableHead>Provider</TableHead>
          <TableHead className="text-right">Requests</TableHead>
          <TableHead className="text-right">Failed</TableHead>
          {SERIES.map((s) => (
            <TableHead key={s.key} className="text-right">
              {s.label}
            </TableHead>
          ))}
          <TableHead className="text-right">Est. cost</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {sorted.map((row) => (
          <TableRow key={`${row.provider}:${row.model}`}>
            <TableCell className="font-medium">{row.model}</TableCell>
            <TableCell className="text-muted-foreground">{providerName(row.provider)}</TableCell>
            <TableCell className="text-right tabular-nums">{formatExact(row.requests)}</TableCell>
            <TableCell className="text-right tabular-nums">{formatExact(row.failed)}</TableCell>
            {SERIES.map((s) => (
              <TableCell key={s.key} className="text-right tabular-nums">
                {formatExact(row[s.key])}
              </TableCell>
            ))}
            <TableCell className="text-right tabular-nums">{formatTotalCost(row)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
