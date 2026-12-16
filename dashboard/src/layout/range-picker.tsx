import { useNavigate, useSearch } from '@tanstack/react-router'
import { ArrowsClockwiseIcon } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { isDay, RANGES, toDay, type Period, type RangeKey } from '@/lib/range'

export function usePeriod(): Period {
  const { range = '7d', from, to } = useSearch({ from: '__root__' })
  return { range, from, to }
}

export function RangePicker({ onRefresh }: { onRefresh: () => void }) {
  const period = usePeriod()
  const navigate = useNavigate()
  const show = (search: Period) => navigate({ to: '.', search, replace: true })

  const pick = (range: RangeKey) => {
    if (range !== 'custom') return show({ range })
    const now = Date.now()
    show({ range, from: period.from ?? toDay(now - RANGES['7d'].ms), to: period.to ?? toDay(now) })
  }

  // Uncontrolled: a date is applied once all of it is typed, without disturbing the typing.
  const dayInput = (name: 'from' | 'to', label: string) => (
    <Input
      type="date"
      aria-label={label}
      className="w-40"
      defaultValue={period[name]}
      onChange={(e) => isDay(e.target.value) && show({ ...period, [name]: e.target.value })}
    />
  )

  return (
    <>
      <div role="group" aria-label="Time range" className="flex rounded-lg border bg-card p-0.5">
        {(Object.keys(RANGES) as RangeKey[]).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={period.range === key}
            onClick={() => pick(key)}
            className="rounded-md px-3 py-1 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-accent aria-pressed:text-accent-foreground"
          >
            {RANGES[key].label}
          </button>
        ))}
      </div>
      {period.range === 'custom' && (
        <div className="flex items-center gap-2">
          {dayInput('from', 'From date')}
          <span className="text-sm text-muted-foreground">to</span>
          {dayInput('to', 'To date')}
        </div>
      )}
      <Button variant="outline" size="icon" aria-label="Refresh" onClick={onRefresh}>
        <ArrowsClockwiseIcon />
      </Button>
    </>
  )
}
