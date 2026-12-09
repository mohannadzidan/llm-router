import { Badge } from '@/components/ui/badge'
import { SUBSCRIPTION } from '@/lib/draft'

export const providerName = (provider: string) => (provider === SUBSCRIPTION ? 'Claude subscription' : provider)

/** A model with whoever serves it: two providers may offer the same one. */
export function ModelName({ model, provider }: { model: string; provider: string }) {
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
      <span className="break-all">{model}</span>
      <Badge variant="outline">{providerName(provider)}</Badge>
    </span>
  )
}

/** The same for `provider:model`. A name without a provider, such as a chain's, is shown as it is. */
export function ModelRef({ reference }: { reference: string }) {
  const colon = reference.indexOf(':')
  if (colon < 0) return <span className="break-all">{reference}</span>
  return <ModelName provider={reference.slice(0, colon)} model={reference.slice(colon + 1)} />
}
