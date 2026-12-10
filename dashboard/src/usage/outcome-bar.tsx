import { formatExact } from '@/lib/format'
import { OUTCOME_SERIES, outcomeCounts } from '@/lib/performance'
import type { Outcomes } from '@/lib/types'

/** How requests ended, as one bar. Hover or focus it for the numbers. */
export function OutcomeBar({ outcomes, className = 'w-32' }: { outcomes: Outcomes; className?: string }) {
  const counts = outcomeCounts(outcomes)
  const parts = OUTCOME_SERIES.filter((s) => counts[s.key] > 0)
  const said = parts.map((s) => `${s.label}: ${formatExact(counts[s.key])}`).join(', ')
  return (
    <div
      role="img"
      aria-label={said}
      title={said}
      className={`flex h-2 gap-0.5 overflow-hidden rounded-full ${className}`}
    >
      {parts.map((s) => (
        <span
          key={s.key}
          className="min-w-0.5"
          style={{ background: s.color, flexGrow: counts[s.key], flexBasis: 0 }}
        />
      ))}
    </div>
  )
}
