import { RiArrowLeftSLine, RiArrowRightSLine } from '@remixicon/react'
import { Button } from '@/components/ui/button'
import { formatExact } from '@/lib/format'

export const PAGE_SIZE = 10

export function Pager({ page, total, onChange }: { page: number; total: number; onChange: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const first = total === 0 ? 0 : page * PAGE_SIZE + 1
  return (
    <nav aria-label="Pages" className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
      <p className="text-muted-foreground tabular-nums">
        {formatExact(first)}–{formatExact(Math.min((page + 1) * PAGE_SIZE, total))} of {formatExact(total)}
      </p>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" disabled={page === 0} onClick={() => onChange(Math.min(page, pages) - 1)}>
          <RiArrowLeftSLine /> Previous
        </Button>
        <span className="tabular-nums">
          Page {formatExact(page + 1)} of {formatExact(pages)}
        </span>
        <Button variant="outline" size="sm" disabled={page + 1 >= pages} onClick={() => onChange(page + 1)}>
          Next <RiArrowRightSLine />
        </Button>
      </div>
    </nav>
  )
}
