import { useEffect, useState } from 'react'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { Choice } from '@/components/choice'
import { ModelName, ModelRef, providerName } from '@/components/model-name'
import { Pager, PAGE_SIZE } from '@/components/pager'
import { Violations } from '@/components/violations'
import { Badge } from '@/components/ui/badge'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { usePeriod } from '@/layout/range-picker'
import { formatCost, formatDateTime, formatDuration, formatExact } from '@/lib/format'
import { outputSpeed } from '@/lib/policies'
import { rangeQuery } from '@/lib/range'
import type { GatewayApp, RequestPage } from '@/lib/types'
import { useApi } from '@/lib/use-api'
import { usePage } from '@/lib/use-page'
import { REFRESH_MS } from '@/pages/use-performance'
import { RequestDialog } from './request-dialog'
import { SERIES } from './series'
import { Failed, Loading } from './status'

/** Requests, newest first, a page at a time: one session's, or all. `refresh` counts the viewer's refreshes. */
export function RequestList({ sessionId, now, refresh }: { sessionId?: string; now: number; refresh: number }) {
  const [opened, setOpened] = useState<number | null>(null)
  const period = usePeriod()
  const [status, setStatus] = useState('all')
  const { provider, model } = useSearch({ from: '__root__' })
  const navigate = useNavigate()
  const filter = (chosen: { provider?: string; model?: string }) =>
    navigate({ to: '.', search: (previous) => ({ ...previous, ...chosen }), replace: true })
  const [page, setPage] = usePage(JSON.stringify([sessionId, period, status, provider, model]))

  const query = new URLSearchParams(rangeQuery(period, now))
  query.set('limit', String(PAGE_SIZE))
  query.set('offset', String(page * PAGE_SIZE))
  if (status !== 'all') query.set('status', status)
  if (provider !== undefined) query.set('provider', provider)
  if (model !== undefined) query.set('model', model)
  const { data, error, stale, reload } = useApi<RequestPage>(
    `${sessionId ? `/api/usage/sessions/${encodeURIComponent(sessionId)}/requests` : '/api/requests'}?${query}`,
    // Later pages stay still while they are being read.
    page === 0 ? REFRESH_MS : undefined,
  )
  useEffect(() => {
    if (refresh > 0) reload()
  }, [refresh, reload])

  const apps = useApi<{ apps: GatewayApp[] }>('/api/apps').data?.apps ?? []
  const appName = (id: number | null) => (id === null ? '—' : (apps.find((a) => a.id === id)?.name ?? `#${id}`))
  const codes = data?.statuses ?? []
  const options = [
    { value: 'all', label: 'All statuses' },
    { value: 'ok', label: 'Succeeded' },
    { value: 'failed', label: 'Failed' },
    ...codes.map((c) => ({ value: String(c.status), label: `${c.status} (${formatExact(c.count)})` })),
  ]
  // A chosen code stays listed even if the new time range has none of it.
  if (!options.some((o) => o.value === status)) options.push({ value: status, label: `${status} (0)` })

  const served = data?.models ?? []
  const providers = new Set(served.map((m) => m.provider))
  const models = new Set(served.filter((m) => provider === undefined || m.provider === provider).map((m) => m.model))
  if (provider !== undefined) providers.add(provider)
  if (model !== undefined) models.add(model)
  const providerOptions = [
    { value: 'all', label: 'All providers' },
    ...[...providers].toSorted().map((value) => ({ value, label: providerName(value) })),
  ]
  const modelOptions = [
    { value: 'all', label: 'All models' },
    ...[...models].toSorted().map((value) => ({ value, label: value })),
  ]

  return (
    <Card>
      <CardHeader>
        <CardTitle>Requests</CardTitle>
        <CardAction className="flex flex-wrap justify-end gap-2">
          <Choice
            label="Filter by provider"
            value={provider ?? 'all'}
            options={providerOptions}
            // The model chosen may be one the new provider does not have.
            onChange={(next) => filter({ provider: next === 'all' ? undefined : next, model: undefined })}
          />
          <Choice
            label="Filter by model"
            value={model ?? 'all'}
            options={modelOptions}
            onChange={(next) => filter({ model: next === 'all' ? undefined : next })}
          />
          <Choice label="Filter by status" value={status} options={options} onChange={setStatus} />
        </CardAction>
      </CardHeader>
      <CardContent>
        {error && <Failed message={error} retry={reload} />}
        {!data && !error && <Loading />}
        {data && (
          <div className={`transition-opacity ${stale ? 'opacity-60' : ''}`}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Time</TableHead>
                  <TableHead>App</TableHead>
                  <TableHead>Asked for</TableHead>
                  <TableHead>Answered by</TableHead>
                  <TableHead>Status</TableHead>
                  {SERIES.map((s) => (
                    <TableHead key={s.key} className="text-right">
                      {s.label}
                    </TableHead>
                  ))}
                  <TableHead className="text-right">Est. cost</TableHead>
                  <TableHead className="text-right">First token</TableHead>
                  <TableHead className="text-right">Tokens/s</TableHead>
                  <TableHead className="text-right">Took</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.requests.map((r) => (
                  <TableRow key={r.id} className="cursor-pointer" onClick={() => setOpened(r.id)}>
                    <TableCell>
                      {/* The row is the pointer's target; this is the keyboard's. */}
                      <button
                        type="button"
                        className="text-muted-foreground underline-offset-4 hover:underline"
                        aria-label={`Open the request of ${formatDateTime(r.createdAt)}`}
                      >
                        {formatDateTime(r.createdAt)}
                      </button>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{appName(r.appId)}</TableCell>
                    <TableCell>
                      <ModelRef reference={r.requestedModel} />
                    </TableCell>
                    <TableCell>
                      <ModelName model={r.model} provider={r.provider} />
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1">
                        <Badge variant={r.status < 400 ? 'secondary' : 'destructive'}>
                          {r.status < 400 ? 'OK' : `Failed ${r.status}`}
                        </Badge>
                        <Violations violations={r.violations} />
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatExact(r.inputTokens)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatExact(r.outputTokens)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatExact(r.cacheReadTokens)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatExact(r.cacheWriteTokens)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCost(r.costUsd)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {r.firstTokenMs === null ? '—' : formatDuration(r.firstTokenMs)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{outputSpeed(r)?.toFixed(1) ?? '—'}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatDuration(r.durationMs)}</TableCell>
                  </TableRow>
                ))}
                {data.requests.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={12} className="py-6 text-center text-muted-foreground">
                      No requests match.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
            <Pager page={page} total={data.total} onChange={setPage} />
          </div>
        )}
      </CardContent>
      {opened !== null && <RequestDialog id={opened} onClose={() => setOpened(null)} />}
    </Card>
  )
}
