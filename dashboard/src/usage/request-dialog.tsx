import { Link } from '@tanstack/react-router'
import { ModelName, ModelRef } from '@/components/model-name'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { outputSpeed, POLICY_KINDS } from '@/lib/policies'
import { formatCost, formatDateTime, formatDuration } from '@/lib/format'
import type { RequestDetail } from '@/lib/types'
import { useApi } from '@/lib/use-api'
import { Failed, Loading } from './status'

function Headers({ headers }: { headers: Record<string, string> }) {
  const entries = Object.entries(headers)
  if (entries.length === 0) return <p className="text-muted-foreground">None.</p>
  return (
    <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-3 gap-y-1 rounded-lg border p-3 font-mono text-xs">
      {entries.map(([name, value]) => (
        <div key={name} className="contents">
          <dt className="break-all text-muted-foreground">{name}</dt>
          <dd className="break-all">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Body({ text }: { text: string | null }) {
  if (!text) return null
  return (
    <pre className="max-h-48 overflow-auto rounded-lg border bg-muted/50 p-3 text-xs break-all whitespace-pre-wrap">
      {text}
    </pre>
  )
}

function Details({ data: { request, details } }: { data: RequestDetail }) {
  const failed = request.status >= 400
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Badge variant={failed ? 'destructive' : 'secondary'}>{failed ? `Failed ${request.status}` : 'OK'}</Badge>
        <ModelName model={request.model} provider={request.provider} />
        <span className="text-muted-foreground">
          asked for <ModelRef reference={request.requestedModel} /> · {formatDuration(request.durationMs)}
          {request.firstTokenMs !== null && ` · first token after ${formatDuration(request.firstTokenMs)}`}
          {outputSpeed(request) !== null && ` · ${outputSpeed(request)!.toFixed(1)} tokens/s`}
          {request.costUsd !== null && ` · ${formatCost(request.costUsd)} estimated`}
        </span>
        {request.sessionId && (
          <Link
            to="/sessions/$sessionId"
            params={{ sessionId: request.sessionId }}
            search={(previous) => previous}
            className="underline decoration-primary decoration-2 underline-offset-4"
          >
            Open session
          </Link>
        )}
      </div>

      {request.violations?.map(({ policy, message }) => (
        <p key={policy} className="rounded-lg border border-destructive/40 p-3">
          <span className="font-medium">{POLICY_KINDS[policy].label}:</span> {message}
        </p>
      ))}

      {!details && (
        <p className="text-muted-foreground">
          No headers or bodies are stored for this request. Only recent requests keep them.
        </p>
      )}
      {details?.error && (
        <p role="alert" className="rounded-lg border border-destructive/40 p-3 break-all text-destructive">
          {details.error}
        </p>
      )}
      {details && (
        <>
          <section className="flex min-w-0 flex-col gap-2">
            <h3 className="font-heading font-medium">Request</h3>
            <p className="font-mono text-xs break-all">
              {details.method} {details.url}
            </p>
            <Headers headers={details.requestHeaders} />
            <Body text={details.requestBody} />
          </section>
          <section className="flex min-w-0 flex-col gap-2">
            <h3 className="font-heading font-medium">
              Response {details.responseStatus ?? '— the provider did not answer'}
            </h3>
            {details.responseStatus !== null && <Headers headers={details.responseHeaders} />}
            <Body text={details.responseBody} />
          </section>
          {!failed && <p className="text-xs text-muted-foreground">Bodies are not stored for successful requests.</p>}
        </>
      )}
    </div>
  )
}

export function RequestDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const { data, error, reload } = useApi<RequestDetail>(`/api/requests/${id}`)
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Request</DialogTitle>
          <DialogDescription>{data ? formatDateTime(data.request.createdAt) : 'Loading…'}</DialogDescription>
        </DialogHeader>
        {error && <Failed message={error} retry={reload} />}
        {!data && !error && <Loading />}
        {data && <Details data={data} />}
      </DialogContent>
    </Dialog>
  )
}
