import { useState } from 'react'
import { RiArrowDownLine, RiArrowUpLine, RiDeleteBinLine } from '@remixicon/react'
import { Choice } from '@/components/choice'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { move, SUBSCRIPTION } from '@/lib/draft'
import type { Chain } from '@/lib/types'
import { Field } from './field'

export function ChainCard({
  chain,
  options,
  onChange,
  onRemove,
}: {
  chain: Chain
  options: string[]
  onChange: (chain: Chain) => void
  onRemove: () => void
}) {
  const [claude, setClaude] = useState('')
  const set = (targets: string[]) => onChange({ ...chain, targets })
  const add = (ref: string) => {
    if (!chain.targets.includes(ref)) set([...chain.targets, ref])
  }
  const unused = options.filter((o) => !chain.targets.includes(o))

  return (
    <Card>
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <Field
              label="Model name clients ask for"
              value={chain.name}
              placeholder="claude-sonnet-5-5"
              onChange={(e) => onChange({ ...chain, name: e.target.value })}
            />
          </div>
          <Button variant="ghost" size="icon" aria-label={`Remove chain ${chain.name}`} onClick={onRemove}>
            <RiDeleteBinLine />
          </Button>
        </div>

        <ol className="flex flex-col gap-1">
          {chain.targets.map((target, i) => (
            <li key={target} className="flex items-center gap-2 border-t pt-1">
              <span className="w-16 shrink-0 text-xs text-muted-foreground">{i === 0 ? 'First' : 'Then'}</span>
              <span className="min-w-0 flex-1 truncate text-sm">{target}</span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Move ${target} up`}
                disabled={i === 0}
                onClick={() => set(move(chain.targets, i, i - 1))}
              >
                <RiArrowUpLine />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Move ${target} down`}
                disabled={i === chain.targets.length - 1}
                onClick={() => set(move(chain.targets, i, i + 1))}
              >
                <RiArrowDownLine />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${target}`}
                onClick={() => set(chain.targets.filter((t) => t !== target))}
              >
                <RiDeleteBinLine />
              </Button>
            </li>
          ))}
        </ol>

        <div className="flex flex-wrap gap-2">
          {unused.length > 0 ? (
            <Choice
              label="Add a model to the chain"
              placeholder="Add a model…"
              value=""
              options={unused.map((o) => ({ value: o, label: o }))}
              onChange={add}
            />
          ) : (
            <p className="w-full text-sm text-muted-foreground">
              Every configured model is in this chain. Add more under Providers and models.
            </p>
          )}
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (claude.trim()) add(`${SUBSCRIPTION}:${claude.trim()}`)
              setClaude('')
            }}
          >
            <Input
              aria-label="Claude model on your subscription"
              placeholder="claude-… model"
              className="w-52"
              value={claude}
              onChange={(e) => setClaude(e.target.value)}
            />
            <Button type="submit" variant="outline">
              Add from subscription
            </Button>
          </form>
        </div>
      </CardContent>
    </Card>
  )
}
