import { TrashIcon, PencilSimpleIcon } from '@phosphor-icons/react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { InfoTip } from '@/components/info-tip'
import { formatCompact, formatDuration } from '@/lib/format'
import type { ConfigModel, ModelMetrics } from '@/lib/types'
import { PausedBadge, type Breakers } from './paused-badge'

const none = <span className="text-muted-foreground">—</span>

export function ModelTable({
  models,
  reference,
  covered,
  breakers,
  metrics,
  onEdit,
  onRemove,
}: {
  models: ConfigModel[]
  /** What chains call this provider. */
  reference: string
  /** Paid for by a plan, so prices say nothing. */
  covered: boolean
  breakers: Breakers
  metrics: ModelMetrics[]
  onEdit: (index: number) => void
  onRemove: (index: number) => void
}) {
  return (
    <div className="rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-3">Model</TableHead>
            <TableHead className="text-right">Context</TableHead>
            <TableHead>Price in / out</TableHead>
            <TableHead className="text-right">
              <span className="inline-flex items-center gap-1">
                Failed, 60s
                <InfoTip about="Failed, 60s">
                  Failures out of requests that ended in the last minute, counting answers that were too slow. Requests
                  that were themselves at fault are not failures.
                </InfoTip>
              </span>
            </TableHead>
            <TableHead className="text-right">
              <span className="inline-flex items-center gap-1">
                First token
                <InfoTip about="First token">The middle value of the last 20 streamed answers.</InfoTip>
              </span>
            </TableHead>
            <TableHead className="text-right">
              <span className="inline-flex items-center gap-1">
                Tokens/s
                <InfoTip about="Tokens/s">The middle value of the last 20 streamed answers.</InfoTip>
              </span>
            </TableHead>
            <TableHead>Options</TableHead>
            <TableHead>Policies</TableHead>
            <TableHead>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {models.map((model, i) => {
            const seen = metrics.find((m) => m.provider === reference && m.model === model.name)
            return (
              <TableRow key={model.name}>
                <TableCell className="pl-3 whitespace-normal">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-mono break-all">{model.name}</span>
                    <PausedBadge breakers={breakers} provider={reference} model={model.name} />
                  </div>
                  {model.upstreamName && (
                    <div className="text-xs break-all text-muted-foreground">{model.upstreamName}</div>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {model.contextWindow ? formatCompact(model.contextWindow) : none}
                </TableCell>
                <TableCell className="tabular-nums">
                  {covered ? (
                    <span className="text-muted-foreground">In your plan</span>
                  ) : model.price ? (
                    `$${model.price.input} / $${model.price.output}`
                  ) : (
                    <span className="text-muted-foreground">Automatic</span>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {seen?.requests ? (
                    <span className={seen.failed ? 'text-destructive' : undefined}>
                      {seen.failed} of {seen.requests}
                    </span>
                  ) : (
                    none
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {seen?.firstTokenMs == null ? none : formatDuration(Math.round(seen.firstTokenMs))}
                </TableCell>
                <TableCell className="text-right tabular-nums">{seen?.tokensPerSecond?.toFixed(1) ?? none}</TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    {model.listed && <Badge variant="secondary">listed</Badge>}
                    {model.reasoningEffort && <Badge variant="outline">reasoning: {model.reasoningEffort}</Badge>}
                    {model.maxOutputTokens && <Badge variant="outline">max {model.maxOutputTokens} tokens</Badge>}
                    {!model.listed && !model.reasoningEffort && !model.maxOutputTokens && none}
                  </div>
                </TableCell>
                <TableCell>
                  {model.policies.length === 0 ? (
                    <span className="text-muted-foreground">Provider&apos;s</span>
                  ) : (
                    <button
                      type="button"
                      className="rounded-full focus-visible:outline-2"
                      aria-label={`${model.name} has its own policies: open its settings`}
                      onClick={() => onEdit(i)}
                    >
                      <Badge variant="outline">Custom</Badge>
                    </button>
                  )}
                </TableCell>
                <TableCell className="text-right">
                  <Button variant="ghost" size="icon-sm" aria-label={`Edit ${model.name}`} onClick={() => onEdit(i)}>
                    <PencilSimpleIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove ${model.name}`}
                    onClick={() => onRemove(i)}
                  >
                    <TrashIcon />
                  </Button>
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}
