import { RiDeleteBinLine, RiPencilLine } from '@remixicon/react'
import { ModelRef } from '@/components/model-name'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { Chain } from '@/lib/types'

export function ChainCard({ chain, onEdit, onRemove }: { chain: Chain; onEdit: () => void; onRemove: () => void }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="font-mono break-all">{chain.name}</CardTitle>
        <CardAction className="flex gap-1">
          <Button variant="ghost" size="icon-sm" aria-label={`Edit chain ${chain.name}`} onClick={onEdit}>
            <RiPencilLine />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={`Remove chain ${chain.name}`} onClick={onRemove}>
            <RiDeleteBinLine />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        <ol className="flex flex-col gap-1.5">
          {chain.targets.map((target, i) => (
            <li key={target} className="flex items-baseline gap-2 text-sm">
              <span className="w-12 shrink-0 text-xs text-muted-foreground">{i === 0 ? 'First' : 'Then'}</span>
              <ModelRef reference={target} />
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  )
}
