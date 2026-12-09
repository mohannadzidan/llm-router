import { useState } from 'react'
import { Choice } from '@/components/choice'
import { FormDialog, type Outcome } from '@/components/form-dialog'
import { Label } from '@/components/ui/label'
import { needsKeyAgain } from '@/lib/destination'
import { referenceOf } from '@/lib/draft'
import type { ConfigProvider } from '@/lib/types'
import { Field } from './field'

const BASE_URL_TYPES = new Set(['openai', 'anthropic-compatible'])

export function ProviderDialog({
  initial,
  types,
  onSave,
  onClose,
}: {
  initial: ConfigProvider
  types: string[]
  onSave: (provider: ConfigProvider) => Promise<Outcome>
  onClose: () => void
}) {
  const [provider, setProvider] = useState(initial)
  const set = (changes: Partial<ConfigProvider>) => setProvider({ ...provider, ...changes })
  const existing = initial.id !== undefined
  const rekey = existing && needsKeyAgain(initial, provider)

  return (
    <FormDialog
      title={existing ? `Edit ${referenceOf(initial)}` : 'Add provider'}
      description={existing ? undefined : 'Save it, then add or fetch its models.'}
      disabled={rekey && !provider.apiKey?.trim()}
      onSubmit={() => onSave(provider)}
      onClose={onClose}
    >
      <div className="flex flex-col gap-1.5">
        <Label>Type</Label>
        <Choice
          label="Provider type"
          className="w-full"
          value={provider.type}
          options={types.map((t) => ({ value: t, label: t }))}
          onChange={(type) =>
            set({
              type,
              baseUrl: BASE_URL_TYPES.has(type) ? provider.baseUrl : null,
              auth: type === 'anthropic-compatible' ? provider.auth : null,
              models:
                type === 'openai' ? provider.models : provider.models.map((m) => ({ ...m, reasoningEffort: null })),
            })
          }
        />
      </div>
      <Field
        label="Name (optional)"
        value={provider.name ?? ''}
        placeholder={provider.type}
        onChange={(e) => set({ name: e.target.value })}
      />
      {BASE_URL_TYPES.has(provider.type) && (
        <Field
          label="Base URL"
          value={provider.baseUrl ?? ''}
          placeholder="https://…"
          onChange={(e) => set({ baseUrl: e.target.value })}
        />
      )}
      {provider.type === 'anthropic-compatible' && (
        <div className="flex flex-col gap-1.5">
          <Label>Key header</Label>
          <Choice
            label="Key header"
            className="w-full"
            value={provider.auth ?? 'bearer'}
            options={[
              { value: 'bearer', label: 'Authorization: Bearer' },
              { value: 'x-api-key', label: 'x-api-key' },
            ]}
            onChange={(auth) => set({ auth })}
          />
        </div>
      )}
      {rekey && <p className="text-sm text-destructive">This sends requests to another host, so enter its key.</p>}
      <Field
        label={existing ? 'Replace key' : 'API key'}
        type="password"
        autoComplete="off"
        value={provider.apiKey ?? ''}
        placeholder={existing && !rekey ? 'Leave empty to keep' : 'Key or ${NAME_API_KEY}'}
        onChange={(e) => set({ apiKey: e.target.value })}
      />
    </FormDialog>
  )
}
