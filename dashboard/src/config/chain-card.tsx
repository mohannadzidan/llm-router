import { TrashIcon, PencilSimpleIcon } from '@phosphor-icons/react'
import { ModelRef } from '@/components/model-name'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { Chain } from '@/lib/types'
import { PausedBadge, type Breakers } from './paused-badge'

export function ChainCard({
  chain,
  breakers,
  onEdit,
  onRemove,
}: {
  chain: Chain
  breakers: Breakers
  onEdit: () => void
  onRemove: () => void
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="font-mono break-all">{chain.name}</CardTitle>
        <CardAction className="flex gap-1">
          <Button variant="ghost" size="icon-sm" aria-label={`Edit chain ${chain.name}`} onClick={onEdit}>
            <PencilSimpleIcon />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={`Remove chain ${chain.name}`} onClick={onRemove}>
            <TrashIcon />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        <ol className="flex flex-col gap-1.5">
          {chain.targets.map((target, i) => (
            <li key={target} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="w-12 shrink-0 text-xs text-muted-foreground">{i === 0 ? 'First' : 'Then'}</span>
              <ModelRef reference={target} />
              <PausedBadge
                breakers={breakers}
                provider={target.slice(0, target.indexOf(':'))}
                model={target.slice(target.indexOf(':') + 1)}
              />
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  )
}
