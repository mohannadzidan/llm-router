import type { IncomingHttpHeaders } from 'http'

/**
 * A subscription paid to the maker of an app, used through that app's own sign-in.
 *
 * The login stays with the app and travels on each request: the router never signs in,
 * stores a credential, or lends one to another client. So a subscription only answers
 * the app that owns it, and what it offers cannot be asked for in the background.
 */
export interface SubscriptionAdapter {
  type: string
  label: string
  /** The app whose requests carry the login. */
  client: string
  /** Whose catalog entry lists its models, their sizes and what they would cost paid for. */
  catalogProvider: string
  /** Whether a model ID belongs to it, so that it needs no configuration to be asked for. */
  claims: (model: string) => boolean
  hasLogin: (headers: IncomingHttpHeaders) => boolean
  /** What to send on, from what the app sent. */
  forward: (headers: IncomingHttpHeaders) => Record<string, string>
  /** Whether a status means the caller's login was refused: theirs to renew, not a fault here. */
  refusedLogin: (status: number) => boolean
}
