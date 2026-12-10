import { Card, CardContent } from '@/components/ui/card'
import { formatCompact, formatExact, formatPercent, formatTotalCost } from '@/lib/format'
import { cacheHitRate } from '@/lib/range'
import type { Totals } from '@/lib/types'
import { SERIES } from './series'

/** `tokensOnly` leaves out requests and cost, where those are already shown. */
export function StatTiles({ totals, tokensOnly = false }: { totals: Totals; tokensOnly?: boolean }) {
  const notes = {
    input: 'not from cache',
    output: 'generated',
    cacheRead: `${formatPercent(cacheHitRate(totals))} of all input`,
    cacheWrite: 'saved for reuse',
  }
  const tiles = SERIES.map((s) => ({
    label: s.label,
    value: totals[s.key],
    color: s.color as string,
    note: notes[s.key],
  }))
  const others = [
    {
      label: 'Requests',
      value: totals.requests,
      color: 'var(--muted-foreground)',
      note: totals.failed ? `${formatExact(totals.failed)} failed` : 'none failed',
    },
    {
      label: 'Estimated cost',
      value: totals.cost,
      text: formatTotalCost(totals),
      color: 'var(--primary)',
      note: totals.unpriced ? `${formatExact(totals.unpriced)} requests have no price` : 'at list prices',
    },
  ]
  const shown = tokensOnly ? tiles : [...tiles, ...others]
  return (
    <div className={`grid grid-cols-2 gap-3 ${tokensOnly ? 'xl:grid-cols-4' : 'xl:grid-cols-6'}`}>
      {shown.map((tile) => (
        <Card key={tile.label} className="relative overflow-hidden transition-shadow hover:shadow-md">
          <span aria-hidden className="absolute inset-x-0 top-0 h-0.5" style={{ background: tile.color }} />
          <CardContent>
            <p className="text-sm text-muted-foreground">{tile.label}</p>
            <p
              className="mt-1 font-heading text-3xl font-semibold tracking-tight tabular-nums"
              title={'text' in tile ? tile.text : formatExact(tile.value)}
            >
              {'text' in tile ? tile.text : formatCompact(tile.value)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{tile.note}</p>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}
