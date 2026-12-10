import type { Bucket } from '@/lib/types'
import { SERIES } from './series'
import { StackedChart } from './stacked-chart'

export function TokenChart({ buckets, unit }: { buckets: Bucket[]; unit: 'hour' | 'day' }) {
  return <StackedChart series={SERIES} points={buckets} unit={unit} />
}
