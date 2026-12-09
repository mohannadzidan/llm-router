import { useState } from 'react'
import { FormDialog, type Outcome } from '@/components/form-dialog'
import type { ConfigModel } from '@/lib/types'
import { Field } from './field'

export function ModelDialog({
  initial,
  providerType,
  onSave,
  onClose,
}: {
  initial: ConfigModel
  providerType: string
  onSave: (model: ConfigModel) => Promise<Outcome>
  onClose: () => void
}) {
  const [model, setModel] = useState(initial)
  const set = (changes: Partial<ConfigModel>) => setModel({ ...model, ...changes })

  return (
    <FormDialog
      title={initial.name ? 'Edit model' : 'Add model'}
      disabled={!model.name.trim()}
      onSubmit={() => onSave(model)}
      onClose={onClose}
    >
      <Field label="Model" autoFocus value={model.name} onChange={(e) => set({ name: e.target.value })} />
      <Field
        label="Provider's model ID"
        value={model.upstreamName ?? ''}
        placeholder="Same as model"
        onChange={(e) => set({ upstreamName: e.target.value })}
      />
      <div className="flex flex-col gap-1">
        <Field
          label="Context window (tokens)"
          type="number"
          min={1}
          value={model.contextWindow ?? ''}
          placeholder="Unknown"
          onChange={(e) => set({ contextWindow: e.target.value ? Number(e.target.value) : null })}
        />
        <p className="text-xs text-muted-foreground">
          From the model's own documentation. lrclaude tells Claude Code the smallest one you set.
        </p>
      </div>
      <Field
        label="Max output tokens"
        type="number"
        min={1}
        value={model.maxOutputTokens ?? ''}
        placeholder="No limit"
        onChange={(e) => set({ maxOutputTokens: e.target.value ? Number(e.target.value) : null })}
      />
      {providerType === 'openai' && (
        <Field
          label="Reasoning effort"
          value={model.reasoningEffort ?? ''}
          placeholder="Default"
          onChange={(e) => set({ reasoningEffort: e.target.value })}
        />
      )}
    </FormDialog>
  )
}
