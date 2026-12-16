import { useEffect, useState } from 'react'
import { ArrowCounterClockwiseIcon } from '@phosphor-icons/react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formatCountdown } from '@/lib/format'
import type { ConfigResponse } from '@/lib/types'

export type Paused = ConfigResponse['status'][number]

export interface Breakers {
  status: Paused[]
  reset: (provider: string, model: string) => void
}

/** Counts down on its own between the router's answers. Give it `key={retryInMs}` to restart it. */
function Countdown({
  model,
  retryInMs,
  reason,
  onReset,
}: {
  model: string
  retryInMs: number
  reason?: string
  onReset: () => void
}) {
  const [left, setLeft] = useState(retryInMs)
  useEffect(() => {
    const end = Date.now() + retryInMs
    const timer = setInterval(() => setLeft(Math.max(0, end - Date.now())), 1000)
    return () => clearInterval(timer)
  }, [retryInMs])

  if (left === 0) return null
  return (
    <span className="inline-flex items-center gap-1">
      <Badge variant="destructive" className="tabular-nums" title={reason}>
        Paused {formatCountdown(left)}
      </Badge>
      {reason && <span className="text-xs text-muted-foreground">{reason}</span>}
      <Button variant="ghost" size="xs" aria-label={`Reset the pause on ${model}`} onClick={onReset}>
        <ArrowCounterClockwiseIcon /> Reset
      </Button>
    </span>
  )
}

/** Shows that the router is leaving a model alone, if it is, and lets the viewer end that. */
export function PausedBadge({ breakers, provider, model }: { breakers: Breakers; provider: string; model: string }) {
  const paused = breakers.status.find((s) => s.provider === provider && s.model === model)
  if (!paused) return null
  return (
    <Countdown
      key={paused.retryInMs}
      model={model}
      retryInMs={paused.retryInMs}
      reason={paused.reason}
      onReset={() => breakers.reset(provider, model)}
    />
  )
}
