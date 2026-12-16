import { useState } from 'react'
import { Link, useParams } from '@tanstack/react-router'
import { ArrowLeftIcon } from '@phosphor-icons/react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { PageHeader } from '@/layout/page-header'
import { RangePicker, usePeriod } from '@/layout/range-picker'
import { rangeQuery } from '@/lib/range'
import type { SessionDetail } from '@/lib/types'
import { useApi } from '@/lib/use-api'
import { ModelTable } from '@/usage/model-table'
import { RequestList } from '@/usage/request-list'
import { StatTiles } from '@/usage/stat-tiles'
import { Empty, Failed, Loading } from '@/usage/status'
import { REFRESH_MS } from './use-performance'
import { sessionName } from './sessions'

export function SessionDetailPage() {
  const { sessionId } = useParams({ from: '/sessions/$sessionId' })
  const period = usePeriod()
  const [now, setNow] = useState(() => Date.now())
  const path = `/api/usage/sessions/${encodeURIComponent(sessionId)}?${rangeQuery(period, now)}`
  const { data, error, stale, reload } = useApi<SessionDetail>(path, REFRESH_MS)
  const [refresh, setRefresh] = useState(0)

  return (
    <>
      <Link
        to="/sessions"
        search={(previous) => previous}
        className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeftIcon className="size-4" /> All sessions
      </Link>
      <PageHeader
        title={sessionName(sessionId)}
        description={
          sessionId === 'none' ? (
            'Requests from clients that send no session ID.'
          ) : (
            <span className="font-mono break-all">{sessionId}</span>
          )
        }
      >
        <RangePicker
          onRefresh={() => {
            setNow(Date.now())
            setRefresh((n) => n + 1)
            reload()
          }}
        />
      </PageHeader>
      {error && <Failed message={error} retry={reload} />}
      {!data && !error && <Loading />}
      {data?.totals.requests === 0 && <Empty title="Nothing in this period">Try a longer time range.</Empty>}
      {data && data.totals.requests > 0 && (
        <div className={`flex flex-col gap-4 transition-opacity ${stale ? 'opacity-60' : ''}`}>
          <StatTiles totals={data.totals} />
          <Card>
            <CardHeader>
              <CardTitle>By model</CardTitle>
            </CardHeader>
            <CardContent>
              <ModelTable rows={data.byModel} />
            </CardContent>
          </Card>
          <RequestList sessionId={sessionId} now={now} refresh={refresh} />
        </div>
      )}
    </>
  )
}
