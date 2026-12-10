import { useState } from 'react'
import { RiArrowDownLine, RiArrowUpLine, RiCloseLine } from '@remixicon/react'
import { Choice } from '@/components/choice'
import { FormDialog, type Outcome } from '@/components/form-dialog'
import { ModelRef } from '@/components/model-name'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { move, SUBSCRIPTION } from '@/lib/draft'
import type { Chain } from '@/lib/types'
import { Field } from './field'

export function ChainDialog({
  initial,
  options,
  canTypeClaude,
  onSave,
  onClose,
}: {
  initial: Chain
  options: string[]
  canTypeClaude: boolean
  onSave: (chain: Chain) => Promise<Outcome>
  onClose: () => void
}) {
  const [chain, setChain] = useState(initial)
  const [claude, setClaude] = useState('')
  const set = (targets: string[]) => setChain({ ...chain, targets })
  const add = (ref: string) => {
    if (!chain.targets.includes(ref)) set([...chain.targets, ref])
  }
  const addClaude = () => {
    if (claude.trim()) add(`${SUBSCRIPTION}:${claude.trim()}`)
    setClaude('')
  }
  const unused = options.filter((o) => !chain.targets.includes(o))

  return (
    <FormDialog
      title={initial.name ? 'Edit fallback chain' : 'Add fallback chain'}
      description="Models are tried from first to last."
      disabled={!chain.name.trim() || chain.targets.length === 0}
      onSubmit={() => onSave(chain)}
      onClose={onClose}
    >
      <Field
        label="Model name clients ask for"
        value={chain.name}
        placeholder="claude-sonnet-5-5"
        onChange={(e) => setChain({ ...chain, name: e.target.value })}
      />

      {chain.targets.length > 0 && (
        <ol className="divide-y rounded-lg border">
          {chain.targets.map((target, i) => (
            <li key={target} className="flex items-center gap-1 py-1 pr-1 pl-3">
              <span className="w-12 shrink-0 text-xs text-muted-foreground">{i === 0 ? 'First' : 'Then'}</span>
              <span className="min-w-0 flex-1 text-sm">
                <ModelRef reference={target} />
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Move ${target} up`}
                disabled={i === 0}
                onClick={() => set(move(chain.targets, i, i - 1))}
              >
                <RiArrowUpLine />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Move ${target} down`}
                disabled={i === chain.targets.length - 1}
                onClick={() => set(move(chain.targets, i, i + 1))}
              >
                <RiArrowDownLine />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${target}`}
                onClick={() => set(chain.targets.filter((t) => t !== target))}
              >
                <RiCloseLine />
              </Button>
            </li>
          ))}
        </ol>
      )}

      {unused.length > 0 ? (
        <Choice
          label="Add a model to the chain"
          placeholder="Add a model…"
          className="w-full"
          value=""
          options={unused.map((o) => ({ value: o, label: <ModelRef reference={o} /> }))}
          onChange={add}
        />
      ) : (
        <p className="text-sm text-muted-foreground">Every configured model is in this chain.</p>
      )}
      {canTypeClaude && (
        <div className="flex gap-2">
          <Input
            aria-label="Claude model on your subscription"
            placeholder="claude-… on your subscription"
            value={claude}
            onChange={(e) => setClaude(e.target.value)}
            // Enter adds the model rather than saving the chain.
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              e.preventDefault()
              addClaude()
            }}
          />
          <Button type="button" variant="outline" onClick={addClaude}>
            Add
          </Button>
        </div>
      )}
    </FormDialog>
  )
}
