import type { SubscriptionAdapter } from './adapter'

/** About the connection or the router itself. The rest is the app's, and is passed on. */
const OWN_HEADERS = new Set([
  'host',
  'connection',
  'keep-alive',
  'content-length',
  'transfer-encoding',
  'accept-encoding',
  'expect',
  'upgrade',
  'te',
  'cookie',
  'proxy-authorization',
  'x-gateway-key',
])

/** A Claude Pro, Max, Team or Enterprise plan, as signed in to Claude Code. */
export const claudeSubscription = {
  type: 'claude-subscription' as const,
  label: 'Claude subscription',
  client: 'Claude Code',
  catalogProvider: 'anthropic',
  claims: (model) => model.startsWith('claude-'),
  hasLogin: (headers) => Boolean(headers.authorization),
  forward: (headers) =>
    Object.fromEntries(
      Object.entries(headers).flatMap(([name, value]) =>
        value === undefined || OWN_HEADERS.has(name) ? [] : [[name, String(value)]],
      ),
    ),
  refusedLogin: (status) => status === 401 || status === 403,
} satisfies SubscriptionAdapter
