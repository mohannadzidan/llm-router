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

/** An estimate in dollars. Single requests are often fractions of a cent. */
export function formatCost(usd: number | null) {
  if (usd === null) return '—'
  if (usd === 0) return '$0'
  if (usd < 0.0001) return '<$0.0001'
  return `$${usd.toFixed(usd < 1 ? 4 : 2)}`
}

/** The cost of many requests: `+` means some had no price, so there is more. */
export function formatTotalCost({ cost, unpriced }: { cost: number; unpriced: number }) {
  if (unpriced === 0) return formatCost(cost)
  return cost === 0 ? '—' : `${formatCost(cost)}+`
}

/** Time left, to the second: `45s`, `2m 05s`, `1h 00m 00s`. */
export function formatCountdown(ms: number) {
  const total = Math.ceil(ms / 1000)
  const [hours, minutes, seconds] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60]
  const two = (n: number) => String(n).padStart(2, '0')
  if (hours > 0) return `${hours}h ${two(minutes)}m ${two(seconds)}s`
  return minutes > 0 ? `${minutes}m ${two(seconds)}s` : `${seconds}s`
}
