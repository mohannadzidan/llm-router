import { useEffect, useState } from 'react'
import { Choice } from '@/components/choice'
import { FormDialog, type Outcome } from '@/components/form-dialog'
import { InfoTip } from '@/components/info-tip'
import { Button } from '@/components/ui/button'
import { shortName } from '@/lib/draft'
import { formatExact } from '@/lib/format'
import type { ConfigModel, ConfigProvider, ModelInfo, Price, SubscriptionInfo } from '@/lib/types'
import { Field } from './field'
import { fetchModelInfo } from './model-info'
import { PolicyEditor } from './policy-editor'

/** What the router's OpenAI client will send. */
const EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh']

const PRICES = [
  { key: 'input', label: 'Input' },
  { key: 'output', label: 'Output' },
  { key: 'cacheRead', label: 'Cache read' },
  { key: 'cacheWrite', label: 'Cache write' },
] as const

const NO_PRICE: Price = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

export function ModelDialog({
  initial,
  provider,
  subscription,
  onSave,
  onClose,
}: {
  initial: ConfigModel
  provider: ConfigProvider
  subscription?: SubscriptionInfo
  onSave: (model: ConfigModel) => Promise<Outcome>
  onClose: () => void
}) {
  const [model, setModel] = useState(initial)
  const taken = new Set(provider.models.map((m) => m.name.trim()).filter((n) => n !== initial.name.trim()))
  const set = (changes: Partial<ConfigModel>) => setModel((current) => ({ ...current, ...changes }))

  // The ID is what gets typed. A new model's name follows it until one is typed.
  const [modelId, setModelId] = useState(initial.upstreamName ?? initial.name)
  const [named, setNamed] = useState(initial.name !== '')
  const [customizing, setCustomizing] = useState(false)
  // Likewise the context window, so that it never belongs to an ID typed earlier.
  const [sized, setSized] = useState(initial.contextWindow !== null)
  const [pricing, setPricing] = useState(initial.price !== null)
  const id = modelId.trim()
  const [looked, setLooked] = useState<{ id: string; ok: boolean; info?: ModelInfo }>()
  const { type, baseUrl } = provider
  useEffect(() => {
    if (!id) return
    let stale = false
    // Wait for the typing to stop.
    const timer = setTimeout(async () => {
      // A catalog that cannot be read is not the same as one that does not know the model.
      const found = await fetchModelInfo({ type, baseUrl }, [id]).catch(() => undefined)
      if (stale) return
      setLooked({ id, ok: found !== undefined, info: found?.[id] })
    }, 400)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [id, type, baseUrl])

  const info = looked?.id === id ? looked?.info : undefined
  const suggested = id ? shortName(id, info?.name, taken) : ''
  const name = named ? model.name : suggested
  const finalName = (named && model.name.trim()) || suggested
  // The catalog has no name for it, so offer the guess for correction.
  const unrecognised = looked?.id === id && !info?.name
  const showName = customizing || (unrecognised && !initial.name)
  const contextWindow = sized ? model.contextWindow : (info?.contextWindow ?? null)
  // A price is only stored when set here; otherwise it follows the catalog.
  const market = provider.marketPricing ? (info?.market ?? null) : null
  const listedPrice = market?.price ?? info?.price ?? null
  const unknown = looked?.id === id && looked.ok && !listedPrice
  // A plan has paid for its use, so prices only matter if estimates were asked for.
  const covered = Boolean(subscription) && !provider.marketPricing
  const showPrices = !covered && (pricing || unknown)
  const price = showPrices ? (model.price ?? listedPrice ?? NO_PRICE) : null
  const setPrice = (key: keyof Price, value: string) => {
    setPricing(true)
    set({ price: { ...(price ?? NO_PRICE), [key]: Number(value) || 0 } })
  }
  const save = () =>
    onSave({ ...model, contextWindow, price, name: finalName, upstreamName: finalName === id ? null : id })
  const listed = info?.efforts.filter((e) => EFFORTS.includes(e)) ?? []
  const unsendable = info?.efforts.filter((e) => !EFFORTS.includes(e)) ?? []
  const effort = model.reasoningEffort ?? ''
  const efforts = [...new Set([...(listed.length > 0 ? listed : EFFORTS), ...(effort ? [effort] : [])])]

  return (
    <FormDialog
      title={initial.name ? 'Edit model' : 'Add model'}
      disabled={!id || !finalName}
      onSubmit={save}
      onClose={onClose}
    >
      <div className="flex flex-col gap-1">
        <Field
          label="Provider's model ID"
          help="The exact ID sent to the provider, such as z-ai/glm-5.3-flash."
          autoFocus
          value={modelId}
          onChange={(e) => setModelId(e.target.value)}
        />
        {id && (
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <span>
              Shown as <span className="font-mono break-all text-foreground">{finalName}</span>
            </span>
            {!showName && (
              <Button
                type="button"
                variant="link"
                size="sm"
                className="h-auto p-0 text-xs"
                onClick={() => setCustomizing(true)}
              >
                Customize
              </Button>
            )}
          </p>
        )}
      </div>
      {showName && (
        <Field
          label="Name in the router"
          help="What you call it here: in fallback chains, as provider:name, and in usage."
          value={name}
          placeholder="Filled in from the ID"
          onChange={(e) => {
            setNamed(true)
            // Stays put even if a later lookup succeeds.
            setCustomizing(true)
            set({ name: e.target.value })
          }}
        />
      )}
      <div className="flex flex-col gap-1">
        <Field
          label="Context window (tokens)"
          type="number"
          min={1}
          value={contextWindow ?? ''}
          placeholder="Unknown"
          onChange={(e) => {
            setSized(true)
            set({ contextWindow: e.target.value ? Number(e.target.value) : null })
          }}
        />
        <p className="text-xs text-muted-foreground">
          Offered to clients in the model metadata, and used by the Context limit policy.
        </p>
        {info?.contextWindow && (
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <span>
              models.dev lists {formatExact(info.contextWindow)} for {info.source}
              {info.exact ? '' : ', not for this provider'}.
            </span>
            {contextWindow !== info.contextWindow && (
              <Button
                type="button"
                variant="link"
                size="sm"
                className="h-auto p-0 text-xs"
                onClick={() => {
                  setSized(true)
                  set({ contextWindow: info.contextWindow })
                }}
              >
                Use it
              </Button>
            )}
          </p>
        )}
      </div>
      {covered ? (
        <p className="text-xs text-muted-foreground">Covered by your plan, so it counts as $0.</p>
      ) : showPrices ? (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 flex items-center gap-1.5 text-sm font-medium">
            Price per million tokens (USD)
            <InfoTip about="Price">Used to estimate what requests cost. Put what you really pay.</InfoTip>
          </legend>
          <div className="grid grid-cols-2 gap-2">
            {PRICES.map(({ key, label }) => (
              <Field
                key={key}
                label={label}
                type="number"
                min={0}
                step="any"
                value={price?.[key] ?? 0}
                onChange={(e) => setPrice(key, e.target.value)}
              />
            ))}
          </div>
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            {unknown && <span>models.dev has no price for this model.</span>}
            {listedPrice && (
              <Button
                type="button"
                variant="link"
                size="sm"
                className="h-auto p-0 text-xs"
                onClick={() => {
                  setPricing(false)
                  set({ price: null })
                }}
              >
                Use the models.dev price
              </Button>
            )}
          </p>
        </fieldset>
      ) : (
        listedPrice && (
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <span>
              Price: ${listedPrice.input} in, ${listedPrice.output} out per million tokens,{' '}
              {market
                ? `the market rate (${market.source})`
                : `from models.dev (${info!.source}${info!.exact ? '' : ', not this provider'})`}
              .
            </span>
            <Button
              type="button"
              variant="link"
              size="sm"
              className="h-auto p-0 text-xs"
              onClick={() => setPricing(true)}
            >
              Customize
            </Button>
          </p>
        )
      )}
      {/* A subscription's requests pass through as the app wrote them, and its app lists its models. */}
      {!subscription && (
        <>
          <Field
            label="Max output tokens"
            type="number"
            min={1}
            value={model.maxOutputTokens ?? ''}
            placeholder="No limit"
            onChange={(e) => set({ maxOutputTokens: e.target.value ? Number(e.target.value) : null })}
          />
          {type === 'openai' && (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-medium">Reasoning effort</span>
                <InfoTip about="Reasoning effort">
                  How hard the model thinks before answering. Default sends nothing and lets the provider decide.
                </InfoTip>
              </div>
              <Choice
                label="Reasoning effort"
                className="w-full"
                value={effort || 'default'}
                options={[{ value: 'default', label: 'Default' }, ...efforts.map((e) => ({ value: e, label: e }))]}
                onChange={(next) => set({ reasoningEffort: next === 'default' ? null : next })}
              />
              <p className="text-xs text-muted-foreground">
                {listed.length > 0
                  ? `Levels models.dev lists for ${info!.source}.`
                  : 'The catalog lists no levels for this model, so all are shown.'}
                {unsendable.length > 0 && ` It also has ${unsendable.join(', ')}, which the router cannot send yet.`}
              </p>
            </div>
          )}
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5 accent-primary"
              checked={model.listed}
              onChange={(e) => set({ listed: e.target.checked })}
            />
            <span className="flex flex-col gap-0.5">
              <span className="font-medium">List in the gateway&apos;s models</span>
              <span className="text-xs text-muted-foreground">
                Offers this model by itself to clients that ask for the model list. Fallback chains always are.
              </span>
            </span>
          </label>
        </>
      )}
      <PolicyEditor value={model.policies} inherited={provider.policies} onChange={(policies) => set({ policies })} />
    </FormDialog>
  )
}
