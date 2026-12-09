import { useState } from 'react'
import { PageHeader } from '@/layout/page-header'
import { RangePicker } from '@/layout/range-picker'
import { RequestList } from '@/usage/request-list'

export function Requests() {
  const [now, setNow] = useState(() => Date.now())
  const [refresh, setRefresh] = useState(0)
  return (
    <>
      <PageHeader title="Requests" description="Every call to a provider, newest first. Open one to see what was sent.">
        <RangePicker
          onRefresh={() => {
            setNow(Date.now())
            setRefresh((n) => n + 1)
          }}
        />
      </PageHeader>
      <RequestList now={now} refresh={refresh} />
    </>
  )
}
