import { useState } from 'react'
import { RiAddLine, RiDeleteBinLine, RiMagicLine, RiPencilLine } from '@remixicon/react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { referenceOf, type Known } from '@/lib/draft'
import { formatCompact } from '@/lib/format'
import type { ConfigProvider, SubscriptionInfo } from '@/lib/types'
import { handleAuthError } from '@/lib/use-api'
import { ModelImport } from './model-import'
import { fetchModelInfo } from './model-info'
import { PausedBadge, type Breakers } from './paused-badge'
import type { Outcome } from '@/components/form-dialog'

export function ProviderCard({
  provider,
  subscription,
  breakers,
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
        <CardTitle className="flex items-center gap-2">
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
            <RiPencilLine />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Remove provider ${subscription?.label ?? reference}`}
            onClick={onRemove}
          >
            <RiDeleteBinLine />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {provider.models.length === 0 ? (
          <p className="text-sm text-muted-foreground">No models yet.</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {provider.models.map((model, i) => (
              <li key={model.name} className="flex items-center gap-2 py-1.5 pr-1.5 pl-3">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-mono text-sm break-all">{model.name}</span>
                  {model.upstreamName && (
                    <span className="text-xs break-all text-muted-foreground">→ {model.upstreamName}</span>
                  )}
                  {model.reasoningEffort && <Badge variant="outline">reasoning: {model.reasoningEffort}</Badge>}
                  {model.listed && <Badge variant="secondary">listed</Badge>}
                  {model.contextWindow && <Badge variant="outline">{formatCompact(model.contextWindow)} context</Badge>}
                  {model.price && (
                    <Badge variant="outline">
                      custom price ${model.price.input} / ${model.price.output}
                    </Badge>
                  )}
                  {model.maxOutputTokens && <Badge variant="outline">max {model.maxOutputTokens} tokens</Badge>}
                  <PausedBadge breakers={breakers} provider={reference} model={model.name} />
                </div>
                <Button variant="ghost" size="icon-sm" aria-label={`Edit ${model.name}`} onClick={() => onEditModel(i)}>
                  <RiPencilLine />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove ${model.name}`}
                  onClick={() => onRemoveModel(i)}
                >
                  <RiDeleteBinLine />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={onAddModel}>
            <RiAddLine /> Add model
          </Button>
          <ModelImport provider={provider} onImport={onImport} />
          {incomplete.length > 0 && (
            <Button variant="outline" size="sm" disabled={filling} onClick={fill}>
              <RiMagicLine /> {filling ? 'Looking up…' : 'Fill in context windows'}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
