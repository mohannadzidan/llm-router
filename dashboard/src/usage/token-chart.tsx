import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts'
import { Button } from '@/components/ui/button'
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatCompact, formatDateTime, formatExact } from '@/lib/format'
import type { Bucket } from '@/lib/types'
import { SERIES } from './series'

const config: ChartConfig = Object.fromEntries(SERIES.map((s) => [s.key, { label: s.label, color: s.color }]))

export function TokenChart({ buckets, unit }: { buckets: Bucket[]; unit: 'hour' | 'day' }) {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())
  const [asTable, setAsTable] = useState(false)

  const label = (start: number) =>
    new Date(start).toLocaleString(
      undefined,
      unit === 'hour' ? { hour: '2-digit', minute: '2-digit' } : { month: 'short', day: 'numeric' },
    )
  const toggle = (key: string) => {
    const next = new Set(hidden)
    if (!next.delete(key)) next.add(key)
    setHidden(next)
  }
  const shown = SERIES.filter((s) => !hidden.has(s.key))

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {/* The legend doubles as a filter: cache reads can dwarf the rest. */}
        {SERIES.map((s) => (
          <Button
            key={s.key}
            variant="outline"
            size="sm"
            aria-pressed={!hidden.has(s.key)}
            className={hidden.has(s.key) ? 'opacity-40' : undefined}
            onClick={() => toggle(s.key)}
          >
            <span className="size-2 rounded-full" style={{ background: s.color }} />
            {s.label}
          </Button>
        ))}
        <Button variant="ghost" size="sm" className="ml-auto" onClick={() => setAsTable(!asTable)}>
          {asTable ? 'Show chart' : 'Show table'}
        </Button>
      </div>

      {asTable ? (
        <div className="max-h-72 overflow-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Period</TableHead>
                {shown.map((s) => (
                  <TableHead key={s.key} className="text-right">
                    {s.label}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {buckets.map((bucket) => (
                <TableRow key={bucket.start}>
                  <TableCell>{formatDateTime(bucket.start)}</TableCell>
                  {shown.map((s) => (
                    <TableCell key={s.key} className="text-right tabular-nums">
                      {formatExact(bucket[s.key])}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <ChartContainer config={config} className="aspect-auto h-72 w-full">
          <BarChart data={buckets} margin={{ left: 0, right: 0 }}>
            <CartesianGrid vertical={false} />
            <XAxis
              dataKey="start"
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              minTickGap={24}
              tickFormatter={label}
            />
            <YAxis tickLine={false} axisLine={false} width={48} tickFormatter={formatCompact} />
            <ChartTooltip
              content={<ChartTooltipContent labelFormatter={(_, items) => formatDateTime(items[0]?.payload.start)} />}
            />
            {shown.map((s, i) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                stackId="tokens"
                fill={s.color}
                maxBarSize={32}
                radius={i === shown.length - 1 ? [4, 4, 0, 0] : 0}
                // A surface-colored edge separates stacked segments.
                stroke="var(--card)"
                strokeWidth={1}
                animationDuration={350}
              />
            ))}
          </BarChart>
        </ChartContainer>
      )}
    </div>
  )
}
