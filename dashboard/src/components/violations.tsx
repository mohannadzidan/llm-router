import { Tooltip } from '@base-ui/react/tooltip'
import { Badge } from '@/components/ui/badge'
import { POLICY_KINDS } from '@/lib/policies'
import type { RequestRow } from '@/lib/types'

/** A badge for each policy a request broke, saying on hover or focus what happened. */
export function Violations({ violations }: { violations: RequestRow['violations'] }) {
  if (!violations) return null
  return (
    <Tooltip.Provider delay={100}>
      {violations.map(({ policy, message }) => (
        <Tooltip.Root key={policy}>
          <Tooltip.Trigger
            type="button"
            aria-label={`${POLICY_KINDS[policy].label}: ${message}`}
            className="rounded-full focus-visible:outline-2"
          >
            <Badge variant="outline" className="border-destructive/50 text-destructive">
              {POLICY_KINDS[policy].label}
            </Badge>
          </Tooltip.Trigger>
          <Tooltip.Portal>
            <Tooltip.Positioner sideOffset={6} className="z-[60]">
              <Tooltip.Popup className="max-w-72 rounded-lg bg-foreground px-3 py-2 text-xs text-background shadow-md">
                {message}
              </Tooltip.Popup>
            </Tooltip.Positioner>
          </Tooltip.Portal>
        </Tooltip.Root>
      ))}
    </Tooltip.Provider>
  )
}
