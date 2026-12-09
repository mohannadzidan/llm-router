import { useState } from 'react'
import { useBlocker } from '@tanstack/react-router'
import { RiAddLine } from '@remixicon/react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toast } from 'sonner'
import { PageHeader } from '@/layout/page-header'
import { api, ApiError } from '@/lib/api'
import { newChain, newProvider, targetOptions, toDocument, toDraft, type Draft } from '@/lib/draft'
import type { ConfigResponse } from '@/lib/types'
import { handleAuthError, useApi } from '@/lib/use-api'
import { Failed, Loading } from '@/usage/status'
import { ChainCard } from './chain-card'
import { ProviderCard } from './provider-card'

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

/** Stable keys for list items that have no id of their own yet. */
let nextKey = 0
const keyed = <T,>(items: T[]) => items.map((value) => ({ key: nextKey++, value }))

function Editor({ initial }: { initial: ConfigResponse }) {
  const [saved, setSaved] = useState(initial)
  const [providers, setProviders] = useState(() => keyed(toDraft(initial).providers))
  const [chains, setChains] = useState(() => keyed(toDraft(initial).routers))
  const [errors, setErrors] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  const draft: Draft = {
    revision: saved.revision,
    providers: providers.map((p) => p.value),
    routers: chains.map((c) => c.value),
  }
  const dirty = JSON.stringify(toDocument(draft)) !== JSON.stringify(toDocument(toDraft(saved)))

  useBlocker({
    shouldBlockFn: () => dirty && !window.confirm('Leave without saving your changes?'),
    enableBeforeUnload: () => dirty,
  })

  function reset(config: ConfigResponse) {
    setSaved(config)
    setProviders(keyed(toDraft(config).providers))
    setChains(keyed(toDraft(config).routers))
    setErrors([])
  }

  async function run(action: () => Promise<ConfigResponse>, done: string) {
    setSaving(true)
    try {
      reset(await action())
      if (done) toast.success(done)
    } catch (e) {
      if (!handleAuthError(e)) setErrors(e instanceof ApiError ? e.errors : [(e as Error).message])
    } finally {
      setSaving(false)
    }
  }

  const save = () =>
    run(
      () => api('/api/config', { method: 'PUT', body: toDocument(draft) }),
      'Saved. The next request uses these settings.',
    )
  const discard = () => run(() => api('/api/config'), '')
  const options = targetOptions(draft.providers)

  return (
    <Tabs defaultValue="providers" className="gap-4 pb-24">
      <TabsList>
        <TabsTrigger value="providers">Providers and models</TabsTrigger>
        <TabsTrigger value="chains">Fallback chains</TabsTrigger>
      </TabsList>
      <TabsContent value="providers" className="page-in flex flex-col gap-4">
        {providers.map(({ key, value }) => (
          <ProviderCard
            key={key}
            provider={value}
            types={saved.providerTypes}
            status={saved.status}
            onChange={(next) => setProviders((all) => all.map((p) => (p.key === key ? { key, value: next } : p)))}
            onRemove={() => setProviders((all) => all.filter((p) => p.key !== key))}
          />
        ))}
        <Button
          variant="outline"
          className="self-start"
          onClick={() => setProviders((all) => [...all, ...keyed([newProvider()])])}
        >
          <RiAddLine /> Add provider
        </Button>
      </TabsContent>

      <TabsContent value="chains" className="page-in flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">
          Models are tried from first to last. A Claude model without a chain goes to your subscription.
        </p>
        {chains.map(({ key, value }) => (
          <ChainCard
            key={key}
            chain={value}
            options={options}
            onChange={(next) => setChains((all) => all.map((c) => (c.key === key ? { key, value: next } : c)))}
            onRemove={() => setChains((all) => all.filter((c) => c.key !== key))}
          />
        ))}
        <Button
          variant="outline"
          className="self-start"
          onClick={() => setChains((all) => [...all, ...keyed([newChain()])])}
        >
          <RiAddLine /> Add chain
        </Button>
      </TabsContent>

      <div
        className={`fixed right-4 bottom-4 left-4 z-30 mx-auto max-w-2xl rounded-xl border bg-card/90 p-3 shadow-lg backdrop-blur transition-all duration-200 md:left-64 ${
          dirty || errors.length > 0 ? '' : 'pointer-events-none invisible translate-y-4 opacity-0'
        }`}
      >
        <div className="flex flex-col gap-2">
          {errors.length > 0 && (
            <Alert variant="destructive" className="max-h-40 overflow-auto">
              <AlertTitle>Not saved</AlertTitle>
              <AlertDescription>
                {errors.map((message) => (
                  <p key={message}>{message}</p>
                ))}
              </AlertDescription>
            </Alert>
          )}
          <div className="flex items-center justify-end gap-3">
            <p role="status" className="mr-auto text-sm font-medium">
              Unsaved changes
            </p>
            <Button variant="outline" disabled={saving || (!dirty && errors.length === 0)} onClick={discard}>
              Discard
            </Button>
            <Button disabled={saving || !dirty} onClick={save}>
              Save changes
            </Button>
          </div>
        </div>
      </div>
    </Tabs>
  )
}
