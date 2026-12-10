import { useEffect, useState } from 'react'
import { Choice } from '@/components/choice'
import { ModelName, ModelRef } from '@/components/model-name'
import { Pager, PAGE_SIZE } from '@/components/pager'
import { Badge } from '@/components/ui/badge'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { usePeriod } from '@/layout/range-picker'
import { formatCost, formatDateTime, formatDuration, formatExact } from '@/lib/format'
import { rangeQuery } from '@/lib/range'
import type { RequestPage } from '@/lib/types'
import { useApi } from '@/lib/use-api'
import { usePage } from '@/lib/use-page'
import { REFRESH_MS } from '@/pages/overview'
import { RequestDialog } from './request-dialog'
import { SERIES } from './series'
import { Failed, Loading } from './status'

/** Requests, newest first, a page at a time: one session's, or all. `refresh` counts the viewer's refreshes. */
export function RequestList({ sessionId, now, refresh }: { sessionId?: string; now: number; refresh: number }) {
  const [opened, setOpened] = useState<number | null>(null)
  const period = usePeriod()
  const [status, setStatus] = useState('all')
  const [page, setPage] = usePage(JSON.stringify([sessionId, period, status]))

  const query = new URLSearchParams(rangeQuery(period, now))
  query.set('limit', String(PAGE_SIZE))
  query.set('offset', String(page * PAGE_SIZE))
  if (status !== 'all') query.set('status', status)
  const { data, error, stale, reload } = useApi<RequestPage>(
    `${sessionId ? `/api/usage/sessions/${encodeURIComponent(sessionId)}/requests` : '/api/requests'}?${query}`,
    // Later pages stay still while they are being read.
    page === 0 ? REFRESH_MS : undefined,
  )
  useEffect(() => {
    if (refresh > 0) reload()
  }, [refresh, reload])

  const codes = data?.statuses ?? []
  const options = [
    { value: 'all', label: 'All statuses' },
    { value: 'ok', label: 'Succeeded' },
    { value: 'failed', label: 'Failed' },
    ...codes.map((c) => ({ value: String(c.status), label: `${c.status} (${formatExact(c.count)})` })),
  ]
  // A chosen code stays listed even if the new time range has none of it.
  if (!options.some((o) => o.value === status)) options.push({ value: status, label: `${status} (0)` })

  return (
    <Card>
      <CardHeader>
        <CardTitle>Requests</CardTitle>
        <CardAction>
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
                  <TableHead>Asked for</TableHead>
                  <TableHead>Answered by</TableHead>
                  <TableHead>Status</TableHead>
                  {SERIES.map((s) => (
                    <TableHead key={s.key} className="text-right">
                      {s.label}
                    </TableHead>
                  ))}
                  <TableHead className="text-right">Est. cost</TableHead>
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
                    <TableCell>
                      <ModelRef reference={r.requestedModel} />
                    </TableCell>
                    <TableCell>
                      <ModelName model={r.model} provider={r.provider} />
                    </TableCell>
                    <TableCell>
                      <Badge variant={r.status < 400 ? 'secondary' : 'destructive'}>
                        {r.status < 400 ? 'OK' : `Failed ${r.status}`}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatExact(r.inputTokens)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatExact(r.outputTokens)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatExact(r.cacheReadTokens)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatExact(r.cacheWriteTokens)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCost(r.costUsd)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatDuration(r.durationMs)}</TableCell>
                  </TableRow>
                ))}
                {data.requests.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={10} className="py-6 text-center text-muted-foreground">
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
