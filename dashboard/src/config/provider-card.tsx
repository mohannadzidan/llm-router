import { RiAddLine, RiDeleteBinLine, RiPencilLine } from '@remixicon/react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { referenceOf } from '@/lib/draft'
import { formatCompact } from '@/lib/format'
import type { ConfigProvider, ConfigResponse } from '@/lib/types'
import { ModelImport } from './model-import'
import type { Outcome } from '@/components/form-dialog'

export function ProviderCard({
  provider,
  status,
  onEdit,
  onRemove,
  onAddModel,
  onEditModel,
  onRemoveModel,
  onImport,
}: {
  provider: ConfigProvider
  status: ConfigResponse['status']
  onEdit: () => void
  onRemove: () => void
  onAddModel: () => void
  onEditModel: (index: number) => void
  onRemoveModel: (index: number) => void
  onImport: (names: string[]) => Promise<Outcome>
}) {
  const reference = referenceOf(provider)
  const paused = (model: string) => status.find((s) => s.provider === reference && s.model === model)
  const key = provider.keyReference ?? (provider.keyPreview ? `${provider.keyPreview}…` : 'not set')

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {reference}
          <Badge variant="secondary">{provider.type}</Badge>
        </CardTitle>
        <CardDescription className="break-all">
          {provider.baseUrl && <>{provider.baseUrl} · </>}
          Key <span className="font-mono">{key}</span>
          {provider.keyReadable === false && (
            <span className="text-destructive"> · This key can't be read. Enter it again.</span>
          )}
        </CardDescription>
        <CardAction className="flex gap-1">
          <Button variant="ghost" size="icon-sm" aria-label={`Edit provider ${reference}`} onClick={onEdit}>
            <RiPencilLine />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={`Remove provider ${reference}`} onClick={onRemove}>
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
                  {model.contextWindow && <Badge variant="outline">{formatCompact(model.contextWindow)} context</Badge>}
                  {model.maxOutputTokens && <Badge variant="outline">max {model.maxOutputTokens} tokens</Badge>}
                  {paused(model.name) && (
                    <Badge variant="destructive">Paused {Math.ceil(paused(model.name)!.retryInMs / 1000)} s</Badge>
                  )}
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
        </div>
      </CardContent>
    </Card>
  )
}
