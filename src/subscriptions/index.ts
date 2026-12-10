import type { SubscriptionAdapter } from './adapter'
import { claudeSubscription } from './claude'

export type { SubscriptionAdapter }

export const SUBSCRIPTION_TYPES = [claudeSubscription.type] as const
export type SubscriptionType = (typeof SUBSCRIPTION_TYPES)[number]

export const SUBSCRIPTIONS: SubscriptionAdapter[] = [claudeSubscription]

export const subscriptionOf = (type: string) => SUBSCRIPTIONS.find((s) => s.type === type)

/** The subscription a model ID belongs to, if any. */
export const claimedBy = (model: string) => SUBSCRIPTIONS.find((s) => s.claims(model))
