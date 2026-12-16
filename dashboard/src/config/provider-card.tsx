import { useState } from 'react'
import { PlusIcon, TrashIcon, MagicWandIcon, PencilSimpleIcon } from '@phosphor-icons/react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { referenceOf, type Known } from '@/lib/draft'
import type { ConfigProvider, ModelMetrics, SubscriptionInfo } from '@/lib/types'
import { handleAuthError } from '@/lib/use-api'
import { ModelImport } from './model-import'
import { fetchModelInfo } from './model-info'
import { ModelTable } from './model-table'
import type { Breakers } from './paused-badge'
import type { Outcome } from '@/components/form-dialog'

export function ProviderCard({
  provider,
  subscription,
  breakers,
  metrics,
  onEdit,
  onRemove,
  onAddModel,
  onEditModel,
  onRemoveModel,
  onImport,
  onFill,
}: {
  provider: ConfigProvider
  subscription?: SubscriptionInfo
  breakers: Breakers
  metrics: ModelMetrics[]
  onEdit: () => void
  onRemove: () => void
  onAddModel: () => void
  onEditModel: (index: number) => void
  onRemoveModel: (index: number) => void
  onImport: (names: string[], known: Known) => Promise<Outcome>
  /** Saves what the catalog knows into models that lack it. */
  onFill: (known: Known) => Promise<Outcome>
}) {
  const [filling, setFilling] = useState(false)
  const incomplete = provider.models.filter((m) => m.contextWindow === null)

  async function fill() {
    setFilling(true)
    try {
      const ids = incomplete.map((m) => m.upstreamName?.trim() || m.name.trim())
      const failed = await onFill(await fetchModelInfo(provider, ids))
      if (failed) toast.error(failed.join('. '))
    } catch (e) {
      if (!handleAuthError(e)) toast.error((e as Error).message)
    } finally {
      setFilling(false)
    }
  }

  const reference = referenceOf(provider)
  const key = provider.keyReference ?? (provider.keyPreview ? `${provider.keyPreview}…` : 'not set')

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          {subscription?.label ?? reference}
          <Badge variant="secondary">{subscription ? 'subscription' : provider.type}</Badge>
          {provider.headers.length > 0 && (
            <Badge variant="outline">
              {provider.headers.length} custom {provider.headers.length === 1 ? 'header' : 'headers'}
            </Badge>
          )}
          {provider.forwardClientHeaders && <Badge variant="outline">forwards client headers</Badge>}
          {provider.marketPricing && (
            <Badge variant="outline">{subscription ? 'estimated at API prices' : 'market prices'}</Badge>
          )}
        </CardTitle>
        <CardDescription className="break-all">
          {subscription ? (
            `Uses your ${subscription.client} login. The router stores no credential.`
          ) : (
            <>
              {provider.baseUrl && <>{provider.baseUrl} · </>}
              Key <span className="font-mono">{key}</span>
              {provider.keyReadable === false && (
                <span className="text-destructive"> · This key can't be read. Enter it again.</span>
              )}
            </>
          )}
        </CardDescription>
        <CardAction className="flex gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Edit provider ${subscription?.label ?? reference}`}
            onClick={onEdit}
          >
            <PencilSimpleIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Remove provider ${subscription?.label ?? reference}`}
            onClick={onRemove}
          >
            <TrashIcon />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {provider.models.length === 0 ? (
          <p className="text-sm text-muted-foreground">No models yet.</p>
        ) : (
          <ModelTable
            models={provider.models}
            reference={reference}
            covered={Boolean(subscription) && !provider.marketPricing}
            breakers={breakers}
            metrics={metrics}
            onEdit={onEditModel}
            onRemove={onRemoveModel}
          />
        )}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={onAddModel}>
            <PlusIcon /> Add model
          </Button>
          <ModelImport provider={provider} onImport={onImport} />
          {incomplete.length > 0 && (
            <Button variant="outline" size="sm" disabled={filling} onClick={fill}>
              <MagicWandIcon /> {filling ? 'Looking up…' : 'Fill in context windows'}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
