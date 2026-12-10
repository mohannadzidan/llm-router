import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts'
import { Button } from '@/components/ui/button'
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatCompact, formatDateTime, formatExact } from '@/lib/format'

export interface Series<K extends string> {
  key: K
  label: string
  color: string
}

type Point<K extends string> = { start: number } & Record<K, number>

/** Amounts per period, stacked by kind, with the same numbers as a table. */
export function StackedChart<K extends string>({
  series,
  points,
  unit,
  className = 'h-72',
}: {
  series: ReadonlyArray<Series<K>>
  points: Array<Point<K>>
  unit: 'hour' | 'day'
  className?: string
}) {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())
  const [asTable, setAsTable] = useState(false)
  const config: ChartConfig = Object.fromEntries(series.map((s) => [s.key, { label: s.label, color: s.color }]))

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
  const shown = series.filter((s) => !hidden.has(s.key))

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {/* The legend doubles as a filter: one kind can dwarf the rest. */}
        {series.map((s) => (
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
              {points.map((point) => (
                <TableRow key={point.start}>
                  <TableCell>{formatDateTime(point.start)}</TableCell>
                  {shown.map((s) => (
                    <TableCell key={s.key} className="text-right tabular-nums">
                      {formatExact(point[s.key])}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <ChartContainer config={config} className={`aspect-auto w-full ${className}`}>
          <BarChart data={points} margin={{ left: 0, right: 0 }}>
            <CartesianGrid vertical={false} />
            <XAxis
              dataKey="start"
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              minTickGap={24}
              tickFormatter={label}
            />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={48} tickFormatter={formatCompact} />
            <ChartTooltip
              content={<ChartTooltipContent labelFormatter={(_, items) => formatDateTime(items[0]?.payload.start)} />}
            />
            {shown.map((s, i) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                stackId="all"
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
