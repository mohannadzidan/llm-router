import { anthropicRoot } from '../adapter/passthrough'
import type { ProviderName } from './types'

export interface DiscoveryTarget {
  type: ProviderName
  baseUrl?: string
  auth?: string
  key: string
  headers?: Record<string, string>
}

export class DiscoveryError extends Error {}

export const DEFAULT_URLS: Partial<Record<ProviderName, string>> = {
  openai: 'https://api.openai.com/v1',
  groq: 'https://api.groq.com/openai/v1',
  together: 'https://api.together.xyz/v1',
  anthropic: 'https://api.anthropic.com/v1',
  google: 'https://generativelanguage.googleapis.com/v1beta',
}

const MAX_PAGES = 10

type Destination = { type: string; baseUrl?: string | null }

/**
 * Whether a key saved for `saved` may go to `next`: only to the same host. A different
 * path or API type there is fine; another host would be handed a key it was never given.
 */
export function sameDestination(saved: Destination, next: Destination): boolean {
  const originOf = ({ type, baseUrl }: Destination) => {
    const url = baseUrl ?? DEFAULT_URLS[type as ProviderName]
    return url && URL.canParse(url) ? new URL(url).origin : url
  }
  return originOf(saved) === originOf(next)
}

function request({ type, baseUrl, auth, key, headers: custom }: DiscoveryTarget, page?: string) {
  const base = (baseUrl ?? DEFAULT_URLS[type] ?? '').replace(/\/+$/, '')
  // An Anthropic-compatible base URL stops before `/v1`; the others include it.
  const url = new URL(type === 'anthropic-compatible' ? `${anthropicRoot(base)}/v1/models` : `${base}/models`)
  const headers: Record<string, string> = {}

  if (type === 'google') {
    headers['x-goog-api-key'] = key
    url.searchParams.set('pageSize', '1000')
    if (page) url.searchParams.set('pageToken', page)
  } else if (type === 'anthropic' || (type === 'anthropic-compatible' && auth === 'x-api-key')) {
    headers['x-api-key'] = key
    headers['anthropic-version'] = '2023-06-01'
    url.searchParams.set('limit', '1000')
    if (page) url.searchParams.set('after_id', page)
  } else {
    headers.authorization = `Bearer ${key}`
  }
  for (const [name, value] of Object.entries(custom ?? {})) headers[name.toLowerCase()] = value
  return { url, headers }
}

/** The ids a provider says it serves, sorted. */
export async function fetchModels(target: DiscoveryTarget): Promise<string[]> {
  const ids = new Set<string>()
  let page: string | undefined

  for (let i = 0; i < MAX_PAGES; i++) {
    const { url, headers } = request(target, page)
    let payload: any
    try {
      const response = await fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(10_000) })
      if (!response.ok) throw new DiscoveryError(`The provider answered ${response.status}`)
      payload = await response.json()
    } catch (e) {
      if (e instanceof DiscoveryError) throw e
      throw new DiscoveryError(`Could not read a model list from ${url.origin}${url.pathname}`)
    }

    // Together answers with a bare array, Google with `models`, the rest with `data`.
    const list: any[] = Array.isArray(payload) ? payload : (payload?.data ?? payload?.models ?? [])
    for (const item of list) {
      const id = item?.id ?? item?.name
      if (typeof id === 'string' && id) ids.add(target.type === 'google' ? id.replace(/^models\//, '') : id)
    }

    page = payload?.nextPageToken ?? (payload?.has_more ? payload.last_id : undefined)
    if (!page) break
  }

  return [...ids].toSorted()
}
