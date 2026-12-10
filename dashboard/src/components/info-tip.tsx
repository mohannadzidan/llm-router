import { Tooltip } from '@base-ui/react/tooltip'
import { RiInformationLine } from '@remixicon/react'

/** An ⓘ that explains the field beside it, on hover or keyboard focus. */
export function InfoTip({ about, children }: { about: string; children: string }) {
  return (
    <Tooltip.Provider delay={100}>
      <Tooltip.Root>
        <Tooltip.Trigger
          type="button"
          aria-label={`About ${about}: ${children}`}
          className="rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-2"
        >
          <RiInformationLine className="size-3.5" />
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Positioner sideOffset={6} className="z-[60]">
            <Tooltip.Popup className="max-w-64 rounded-lg bg-foreground px-3 py-2 text-xs text-background shadow-md">
              {children}
            </Tooltip.Popup>
          </Tooltip.Positioner>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  )
}
