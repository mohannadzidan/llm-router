import { useState } from 'react'
import { PlusIcon } from '@phosphor-icons/react'
import { toast } from 'sonner'
import { FormDialog, type Outcome } from '@/components/form-dialog'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { PageHeader } from '@/layout/page-header'
import { api, ApiError } from '@/lib/api'
import {
  addModels,
  SUBSCRIPTION,
  fillDetails,
  newChain,
  newModel,
  newProvider,
  reconcileChains,
  referenceOf,
  targetOptions,
  toDocument,
} from '@/lib/draft'
import type { Chain, ConfigModel, ConfigProvider, ConfigResponse, ModelMetrics } from '@/lib/types'
import { handleAuthError, useApi } from '@/lib/use-api'
import { Failed, Loading } from '@/usage/status'
import { ChainCard } from './chain-card'
import { ChainDialog } from './chain-dialog'
import { ModelDialog } from './model-dialog'
import { ProviderCard } from './provider-card'
import { ProviderDialog } from './provider-dialog'

export function ConfigPage() {
  const { data, error, reload } = useApi<ConfigResponse>('/api/config')
  return (
    <>
      <PageHeader title="Configuration" description="Changes apply to the next request, without a restart." />
      {error && <Failed message={error} retry={reload} />}
      {!data && !error && <Loading />}
      {data && <Editor initial={data} />}
    </>
  )
}

/** The modal in front, if any. Positions count into the saved configuration. */
type Open =
  | { kind: 'provider'; provider?: number }
  | { kind: 'model'; provider: number; model?: number }
  | { kind: 'chain'; chain?: number }
  | { kind: 'remove-provider'; provider: number }
  | { kind: 'remove-model'; provider: number; model: number }
  | { kind: 'remove-chain'; chain: number }

/** Puts `item` at `index`, or at the end for a new one. */
const put = <T,>(list: T[], index: number | undefined, item: T) =>
  index === undefined ? [...list, item] : list.map((other, i) => (i === index ? item : other))
const without = <T,>(list: T[], index: number) => list.filter((_, i) => i !== index)

/** Which chains a removal would change, in words. */
function effect(chains: Chain[], next: Chain[]) {
  const changed = chains.filter((chain) => {
    const kept = next.find((c) => c.name === chain.name)
    return !kept || kept.targets.length !== chain.targets.length
  })
  if (changed.length === 0) return 'No fallback chain uses it.'
  return changed
    .map((c) =>
      next.some((n) => n.name === c.name)
        ? `It is also removed from the chain “${c.name}”.`
        : `The chain “${c.name}” has no other model, so it is removed too.`,
    )
    .join(' ')
}

function Editor({ initial }: { initial: ConfigResponse }) {
  const [config, setConfig] = useState(initial)
  const [open, setOpen] = useState<Open | null>(null)
  const { providers, routers: chains } = config
  const close = () => setOpen(null)
  const subscriptionOf = (type: string) => config.subscriptions.find((s) => s.type === type)

  // Pauses come and go while the page is open, so they are asked for again and again.
  const paused = useApi<{ status: ConfigResponse['status'] }>('/api/breakers', 5000)
  const measured = useApi<{ models: ModelMetrics[] }>('/api/models/metrics', 5000)
  const breakers = {
    status: paused.data?.status ?? config.status,
    reset: async (provider: string, model: string) => {
      try {
        await api('/api/breakers/reset', { method: 'POST', body: { provider, model } })
        paused.reload()
        toast.success(`${model} will be tried on the next request.`)
      } catch (e) {
        if (!handleAuthError(e)) toast.error((e as Error).message)
      }
    },
  }

  async function save(nextProviders: ConfigProvider[], nextChains: Chain[]): Promise<Outcome> {
    try {
      const body = toDocument({ revision: config.revision, providers: nextProviders, routers: nextChains })
      setConfig(await api<ConfigResponse>('/api/config', { method: 'PUT', body }))
      toast.success('Saved. The next request uses these settings.')
      return null
    } catch (e) {
      if (handleAuthError(e)) return []
      return e instanceof ApiError ? e.errors : [(e as Error).message]
    }
  }

  const saveProviders = (next: ConfigProvider[], renames?: Map<string, string>) =>
    save(next, reconcileChains(chains, next, renames, providers))

  const saveProvider = (index: number | undefined, provider: ConfigProvider) => {
    const before = index === undefined ? undefined : providers[index]
    // Chains follow a provider that changes its name.
    const renames = new Map(
      before?.models.map((m) => [`${referenceOf(before)}:${m.name}`, `${referenceOf(provider)}:${m.name}`]),
    )
    return saveProviders(put(providers, index, provider), renames)
  }

  const saveModel = (at: number, index: number | undefined, model: ConfigModel) => {
    const provider = providers[at]
    const before = index === undefined ? undefined : provider.models[index]
    const reference = referenceOf(provider)
    const renames = new Map(before && [[`${reference}:${before.name}`, `${reference}:${model.name.trim()}`]])
    return saveProviders(put(providers, at, { ...provider, models: put(provider.models, index, model) }), renames)
  }

  const withoutModel = (at: number, index: number) =>
    put(providers, at, { ...providers[at], models: without(providers[at].models, index) })

  const removeProviders = (title: string, next: ConfigProvider[]) => (
    <FormDialog
      title={title}
      description={effect(chains, reconcileChains(chains, next, new Map(), providers))}
      submitLabel="Remove"
      destructive
      onSubmit={() => saveProviders(next)}
      onClose={close}
    />
  )

  function dialog() {
    if (!open) return null
    switch (open.kind) {
      case 'provider':
        return (
          <ProviderDialog
            initial={open.provider === undefined ? newProvider() : providers[open.provider]}
            // There is one login per app, so one already added is not offered again.
            types={config.providerTypes.filter(
              (type) => !subscriptionOf(type) || !providers.some((p, at) => p.type === type && at !== open.provider),
            )}
            subscriptions={config.subscriptions}
            onSave={(provider) => saveProvider(open.provider, provider)}
            onClose={close}
          />
        )
      case 'model':
        return (
          <ModelDialog
            initial={open.model === undefined ? newModel() : providers[open.provider].models[open.model]}
            provider={providers[open.provider]}
            subscription={subscriptionOf(providers[open.provider].type)}
            onSave={(model) => saveModel(open.provider, open.model, model)}
            onClose={close}
          />
        )
      case 'chain':
        return (
          <ChainDialog
            initial={open.chain === undefined ? newChain() : chains[open.chain]}
            options={targetOptions(providers)}
            // Typing an ID is only needed while the subscription has no models of its own to pick.
            canTypeClaude={!providers.some((p) => p.type === SUBSCRIPTION && p.models.length > 0)}
            onSave={(chain) => save(providers, put(chains, open.chain, chain))}
            onClose={close}
          />
        )
      case 'remove-provider':
        return removeProviders(
          subscriptionOf(providers[open.provider].type)
            ? `Remove ${subscriptionOf(providers[open.provider].type)!.label}?`
            : `Remove ${referenceOf(providers[open.provider])} and its key?`,
          without(providers, open.provider),
        )
      case 'remove-model':
        return removeProviders(
          `Remove ${providers[open.provider].models[open.model].name}?`,
          withoutModel(open.provider, open.model),
        )
      case 'remove-chain':
        return (
          <FormDialog
            title={`Remove the chain “${chains[open.chain].name}”?`}
            description="Its models stay configured."
            submitLabel="Remove"
            destructive
            onSubmit={() => save(providers, without(chains, open.chain))}
            onClose={close}
          />
        )
    }
  }

  return (
    <Tabs defaultValue="providers" className="gap-4">
      <TabsList>
        <TabsTrigger value="providers">Providers and models</TabsTrigger>
        <TabsTrigger value="chains">Fallback chains</TabsTrigger>
      </TabsList>
      <TabsContent value="providers" className="page-in flex flex-col gap-4">
        {providers.map((provider, at) => (
          <ProviderCard
            key={provider.id}
            provider={provider}
            subscription={subscriptionOf(provider.type)}
            breakers={breakers}
            metrics={measured.data?.models ?? []}
            onEdit={() => setOpen({ kind: 'provider', provider: at })}
            onRemove={() => setOpen({ kind: 'remove-provider', provider: at })}
            onAddModel={() => setOpen({ kind: 'model', provider: at })}
            onEditModel={(model) => setOpen({ kind: 'model', provider: at, model })}
            onRemoveModel={(model) => setOpen({ kind: 'remove-model', provider: at, model })}
            onImport={(names, known) =>
              saveProviders(put(providers, at, { ...provider, models: addModels(provider.models, names, known) }))
            }
            onFill={(known) =>
              saveProviders(put(providers, at, { ...provider, models: fillDetails(provider.models, known) }))
            }
          />
        ))}
        <Button variant="outline" className="self-start" onClick={() => setOpen({ kind: 'provider' })}>
          <PlusIcon /> Add provider
        </Button>
      </TabsContent>

      <TabsContent value="chains" className="page-in flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">
          Models are tried from first to last. A Claude model without a chain goes to your subscription.
        </p>
        {chains.map((chain, at) => (
          <ChainCard
            key={chain.name}
            chain={chain}
            breakers={breakers}
            onEdit={() => setOpen({ kind: 'chain', chain: at })}
            onRemove={() => setOpen({ kind: 'remove-chain', chain: at })}
          />
        ))}
        <Button variant="outline" className="self-start" onClick={() => setOpen({ kind: 'chain' })}>
          <PlusIcon /> Add chain
        </Button>
      </TabsContent>
      {dialog()}
    </Tabs>
  )
}
