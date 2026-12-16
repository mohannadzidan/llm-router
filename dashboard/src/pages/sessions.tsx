import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Card, CardContent } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { PageHeader } from '@/layout/page-header'
import { RangePicker, usePeriod } from '@/layout/range-picker'
import { Pager, PAGE_SIZE } from '@/components/pager'
import { formatAgo, formatDateTime, formatExact, formatTotalCost } from '@/lib/format'
import { rangeQuery } from '@/lib/range'
import type { SessionTotals } from '@/lib/types'
import { useApi } from '@/lib/use-api'
import { usePage } from '@/lib/use-page'
import { SERIES } from '@/usage/series'
import { Empty, Failed, Loading } from '@/usage/status'
import { REFRESH_MS } from './use-performance'

export const sessionName = (id: string) => (id === 'none' ? 'No session' : id.slice(0, 8))

export function Sessions() {
  const period = usePeriod()
  const [page, setPage] = usePage(JSON.stringify(period))
  const [now, setNow] = useState(() => Date.now())
  const { data, error, stale, reload } = useApi<{ sessions: SessionTotals[]; total: number }>(
    `/api/usage/sessions?${rangeQuery(period, now)}&limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}`,
    // Later pages stay still while they are being read.
    page === 0 ? REFRESH_MS : undefined,
  )

  return (
    <>
      <PageHeader title="Sessions" description="One row per Claude Code session, newest first.">
        <RangePicker
          onRefresh={() => {
            setNow(Date.now())
            reload()
          }}
        />
      </PageHeader>
      {error && <Failed message={error} retry={reload} />}
      {!data && !error && <Loading />}
      {data?.total === 0 && <Empty title="No sessions">Nothing was recorded in this period.</Empty>}
      {data && data.total > 0 && (
        <Card className={`transition-opacity ${stale ? 'opacity-60' : ''}`}>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Session</TableHead>
                  <TableHead>Last active</TableHead>
                  <TableHead className="text-right">Requests</TableHead>
                  {SERIES.map((s) => (
                    <TableHead key={s.key} className="text-right">
                      {s.label}
                    </TableHead>
                  ))}
                  <TableHead className="text-right">Est. cost</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.sessions.map((session) => (
                  <TableRow key={session.sessionId}>
                    <TableCell>
                      <Link
                        to="/sessions/$sessionId"
                        params={{ sessionId: session.sessionId }}
                        search={(previous) => previous}
                        title={session.sessionId}
                        className="font-mono font-medium underline decoration-primary decoration-2 underline-offset-4"
                      >
                        {sessionName(session.sessionId)}
                      </Link>
                    </TableCell>
                    <TableCell className="text-muted-foreground" title={formatDateTime(session.lastAt)}>
                      {formatAgo(session.lastAt)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatExact(session.requests)}</TableCell>
                    {SERIES.map((s) => (
                      <TableCell key={s.key} className="text-right tabular-nums">
                        {formatExact(session[s.key])}
                      </TableCell>
                    ))}
                    <TableCell className="text-right tabular-nums">{formatTotalCost(session)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Pager page={page} total={data.total} onChange={setPage} />
          </CardContent>
        </Card>
      )}
    </>
  )
}
