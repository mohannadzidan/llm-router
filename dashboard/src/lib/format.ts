const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
const exact = new Intl.NumberFormat('en')

export const formatCompact = (n: number) => compact.format(n)
export const formatExact = (n: number) => exact.format(n)

export const formatDateTime = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

export const formatDuration = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`)

const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 0 })
export const formatPercent = (ratio: number) => percent.format(ratio)

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })

export function formatAgo(ms: number, now = Date.now()) {
  const seconds = Math.round((ms - now) / 1000)
  if (seconds > -60) return 'just now'
  if (seconds > -3600) return relative.format(Math.round(seconds / 60), 'minute')
  if (seconds > -86_400) return relative.format(Math.round(seconds / 3600), 'hour')
  return relative.format(Math.round(seconds / 86_400), 'day')
}
