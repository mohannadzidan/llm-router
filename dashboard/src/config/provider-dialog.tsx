import { useState } from 'react'
import { Choice } from '@/components/choice'
import { FormDialog, type Outcome } from '@/components/form-dialog'
import { Label } from '@/components/ui/label'
import { needsKeyAgain } from '@/lib/destination'
import { referenceOf } from '@/lib/draft'
import type { ConfigProvider, SubscriptionInfo } from '@/lib/types'
import { Field } from './field'
import { HeaderFields } from './header-fields'
import { PolicyEditor } from './policy-editor'

const BASE_URL_TYPES = new Set(['openai', 'anthropic-compatible'])
/** Their requests are passed on as they are, rather than rebuilt. */
const PASSTHROUGH_TYPES = new Set(['anthropic', 'anthropic-compatible'])

export function ProviderDialog({
  initial,
  types,
  subscriptions,
  onSave,
  onClose,
}: {
  initial: ConfigProvider
  types: string[]
  subscriptions: SubscriptionInfo[]
  onSave: (provider: ConfigProvider) => Promise<Outcome>
  onClose: () => void
}) {
  const [provider, setProvider] = useState(initial)
  const set = (changes: Partial<ConfigProvider>) => setProvider({ ...provider, ...changes })
  const existing = initial.id !== undefined
  const subscription = subscriptions.find((s) => s.type === provider.type)
  const rekey = existing && !subscription && needsKeyAgain(initial, provider)
  const labelOf = (type: string) => {
    const known = subscriptions.find((s) => s.type === type)
    return known ? `${known.label} (${known.client})` : type
  }

  return (
    <FormDialog
      title={existing ? `Edit ${subscription?.label ?? referenceOf(initial)}` : 'Add provider'}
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
          options={types.map((t) => ({ value: t, label: labelOf(t) }))}
          onChange={(type) =>
            set({
              type,
              baseUrl: BASE_URL_TYPES.has(type) ? provider.baseUrl : null,
              auth: type === 'anthropic-compatible' ? provider.auth : null,
              forwardClientHeaders: PASSTHROUGH_TYPES.has(type) && provider.forwardClientHeaders,
              models:
                type === 'openai' ? provider.models : provider.models.map((m) => ({ ...m, reasoningEffort: null })),
            })
          }
        />
      </div>
      {subscription ? (
        <p className="text-sm text-muted-foreground">
          Uses the login you already have in {subscription.client}: it travels with each request, and the router stores
          nothing. Use these models only from {subscription.client}, with your own login.
        </p>
      ) : (
        <Field
          label="Name (optional)"
          value={provider.name ?? ''}
          placeholder={provider.type}
          onChange={(e) => set({ name: e.target.value })}
        />
      )}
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
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          className="mt-0.5 accent-primary"
          checked={provider.marketPricing}
          onChange={(e) => set({ marketPricing: e.target.checked })}
        />
        <span className="flex flex-col gap-0.5">
          <span className="font-medium">{subscription ? 'Estimate at API prices' : 'Price at market rates'}</span>
          <span className="text-xs text-muted-foreground">
            {subscription
              ? 'Your plan covers this use, so it counts as $0. Tick to see what it would have cost on the API.'
              : "For free tiers such as NVIDIA's: estimate costs at what the model's maker charges, or other hosts if the maker lists nothing. A price set on a model still wins."}
          </span>
        </span>
      </label>
      {PASSTHROUGH_TYPES.has(provider.type) && (
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-0.5 accent-primary"
            checked={provider.forwardClientHeaders}
            onChange={(e) => set({ forwardClientHeaders: e.target.checked })}
          />
          <span className="flex flex-col gap-0.5">
            <span className="font-medium">Forward client headers</span>
            <span className="text-xs text-muted-foreground">
              Tells this provider which app is calling, such as Claude Code and its session ID. Logins and your gateway
              key are never sent.
            </span>
          </span>
        </label>
      )}
      {!subscription && (
        <>
          {rekey && <p className="text-sm text-destructive">This sends requests to another host, so enter its key.</p>}
          <Field
            label={existing ? 'Replace key' : 'API key'}
            type="password"
            autoComplete="off"
            value={provider.apiKey ?? ''}
            placeholder={existing && !rekey ? 'Leave empty to keep' : 'Key or ${NAME_API_KEY}'}
            onChange={(e) => set({ apiKey: e.target.value })}
          />
          <HeaderFields headers={provider.headers} onChange={(headers) => set({ headers })} />
        </>
      )}
      <PolicyEditor value={provider.policies} onChange={(policies) => set({ policies })} />
    </FormDialog>
  )
}
