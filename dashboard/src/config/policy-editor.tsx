import { useState } from 'react'
import { RiDeleteBinLine } from '@remixicon/react'
import { Choice } from '@/components/choice'
import { InfoTip } from '@/components/info-tip'
import { Button } from '@/components/ui/button'
import { POLICY_KINDS } from '@/lib/policies'
import type { Policy, PolicyType } from '@/lib/types'
import { Field } from './field'

/** Keeps what is being typed, such as `0.`, which a number alone cannot hold. */
function NumberField({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  const [text, setText] = useState(String(value))
  return (
    <Field
      label={label}
      type="number"
      min={0}
      step="any"
      value={text}
      onChange={(e) => {
        setText(e.target.value)
        onChange(Number(e.target.value))
      }}
    />
  )
}

/**
 * Edits a list of circuit breaker policies. With `inherited`, the provider's, the list
 * holds only what a model changes or adds.
 */
export function PolicyEditor({
  value,
  inherited,
  onChange,
}: {
  value: Policy[]
  inherited?: Policy[]
  onChange: (next: Policy[]) => void
}) {
  const own = new Map(value.map((p) => [p.type, p]))
  const base = new Map(inherited?.map((p) => [p.type, p]))
  const types = [...new Set([...base.keys(), ...own.keys()])]
  const missing = (Object.keys(POLICY_KINDS) as PolicyType[]).filter((t) => !types.includes(t))

  const put = (policy: Policy) =>
    onChange(own.has(policy.type) ? value.map((p) => (p.type === policy.type ? policy : p)) : [...value, { ...policy }])
  const drop = (type: PolicyType) => onChange(value.filter((p) => p.type !== type))

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 flex items-center gap-1.5 text-sm font-medium">
        Policies
        <InfoTip about="Policies">
          When to pause a model or leave it out of a request, so that fallback chains use the next one. A rate limit or
          a rejected key always pauses it at once.
        </InfoTip>
      </legend>
      {types.map((type) => {
        const kind = POLICY_KINDS[type]
        const policy = (own.get(type) ?? base.get(type))!
        const fromProvider = !own.has(type)
        return (
          <div key={type} className="flex flex-col gap-2 rounded-lg border p-2.5">
            <div className="flex items-center gap-2">
              <label className="flex flex-1 items-center gap-2">
                <input
                  type="checkbox"
                  className="accent-primary"
                  checked={policy.enabled}
                  onChange={(e) => put({ ...policy, enabled: e.target.checked })}
                />
                <span className={`text-sm font-medium ${policy.enabled ? '' : 'text-muted-foreground'}`}>
                  {kind.label}
                </span>
              </label>
              <InfoTip about={kind.label}>{kind.help}</InfoTip>
              {fromProvider ? (
                <Button type="button" variant="outline" size="xs" onClick={() => put(policy)}>
                  Change
                </Button>
              ) : base.has(type) ? (
                <Button type="button" variant="outline" size="xs" onClick={() => drop(type)}>
                  Use provider&apos;s
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove the policy ${kind.label}`}
                  onClick={() => drop(type)}
                >
                  <RiDeleteBinLine />
                </Button>
              )}
            </div>
            {fromProvider ? (
              <p className="text-xs text-muted-foreground">
                From the provider: {kind.describe(policy)}
                {policy.enabled ? '' : ' (off)'}
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {kind.fields.map(({ key, label }) => (
                  <NumberField
                    key={key}
                    label={label}
                    value={(policy as unknown as Record<string, number>)[key]}
                    onChange={(next) => put({ ...policy, [key]: next })}
                  />
                ))}
              </div>
            )}
          </div>
        )
      })}
      {types.length === 0 && (
        <p className="text-xs text-muted-foreground">Only rate limits and rejected keys pause a model.</p>
      )}
      {missing.length > 0 && (
        <Choice
          label="Add a policy"
          placeholder="Add a policy…"
          className="w-full"
          value=""
          options={missing.map((t) => ({ value: t, label: POLICY_KINDS[t].label }))}
          onChange={(type) => put(POLICY_KINDS[type as PolicyType].initial)}
        />
      )}
    </fieldset>
  )
}
