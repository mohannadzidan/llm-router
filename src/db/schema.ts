import { integer, real, sqliteTable, text, uniqueIndex, index } from 'drizzle-orm/sqlite-core'
import type { Price } from '../config/types'
import { DEFAULT_POLICIES, type Policy, type Violation } from '../health/policies'

export const providers = sqliteTable('providers', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  position: integer('position').notNull(),
  type: text('type').notNull(),
  /** Prefix for router references; null means the type. Several entries may share it, one per key. */
  name: text('name'),
  baseUrl: text('base_url'),
  auth: text('auth'),
  /** Passthrough providers only: tell them which client is calling. */
  forwardClientHeaders: integer('forward_client_headers', { mode: 'boolean' }).notNull().default(false),
  /** Estimate costs at what a model costs where it is paid for, not at this provider's price. */
  marketPricing: integer('market_pricing', { mode: 'boolean' }).notNull().default(false),
  /** When to leave this provider's models alone. */
  policies: text('policies', { mode: 'json' }).$type<Policy[]>().notNull().default(DEFAULT_POLICIES),
  /** Encrypted key, or null when the key comes from `keyReference`. */
  keyEncrypted: text('key_encrypted'),
  /** A `${NAME}` environment reference, kept as written. */
  keyReference: text('key_reference'),
  /** Custom headers as encrypted JSON: some providers authenticate with one. */
  headersEncrypted: text('headers_encrypted'),
  /** The first characters of a stored key, to tell keys apart. */
  keyPreview: text('key_preview'),
})

export const models = sqliteTable(
  'models',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    providerId: integer('provider_id')
      .notNull()
      .references(() => providers.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    name: text('name').notNull(),
    upstreamName: text('upstream_name'),
    maxOutputTokens: integer('max_output_tokens'),
    reasoningEffort: text('reasoning_effort'),
    /** Tokens the model can hold. Only told to clients; the router does not enforce it. */
    contextWindow: integer('context_window'),
    /** US dollars per million tokens, for estimating what requests cost. */
    price: text('price', { mode: 'json' }).$type<Price>(),
    /** Offered to clients by itself in the gateway's model list. Fallback chains always are. */
    listed: integer('listed', { mode: 'boolean' }).notNull().default(false),
    /** What differs from the provider's policies. */
    policies: text('policies', { mode: 'json' }).$type<Policy[]>(),
  },
  (table) => [uniqueIndex('models_provider_name').on(table.providerId, table.name)],
)

export const routers = sqliteTable('routers', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  position: integer('position').notNull(),
  name: text('name').notNull().unique(),
})

/** One step of a fallback chain. */
export const routerTargets = sqliteTable('router_targets', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  routerId: integer('router_id')
    .notNull()
    .references(() => routers.id, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
  ref: text('ref').notNull(),
})

export const meta = sqliteTable('meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
})

/** One row per attempt on a target: counts only. Anything said is in `requestDetails`. */
export const usage = sqliteTable(
  'usage',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    createdAt: integer('created_at').notNull(),
    sessionId: text('session_id'),
    api: text('api').notNull(),
    requestedModel: text('requested_model').notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    inputTokens: integer('input_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    cacheReadTokens: integer('cache_read_tokens').notNull(),
    cacheWriteTokens: integer('cache_write_tokens').notNull(),
    status: integer('status').notNull(),
    durationMs: integer('duration_ms').notNull(),
    /** Until the answer started; null if it did not, or was not streamed. */
    firstTokenMs: integer('first_token_ms'),
    /** The policies this request broke, if any. */
    violations: text('violations', { mode: 'json' }).$type<Violation[]>(),
    /** Estimated at the model's price when it was recorded; null when it had none. */
    costUsd: real('cost_usd'),
    /** The app and key that made the request; null before apps existed. Kept when they are deleted. */
    appId: integer('app_id'),
    keyId: integer('key_id'),
  },
  (table) => [
    index('usage_created_at').on(table.createdAt),
    index('usage_session').on(table.sessionId),
    index('usage_app').on(table.appId, table.createdAt),
  ],
)

/** A program that calls the gateway, with what it may spend. */
export const apps = sqliteTable('apps', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull().unique(),
  /** US dollars per period. */
  quotaUsd: real('quota_usd').notNull(),
  /** Day of the month (1 to 28, UTC) on which spending starts again from zero. */
  resetDay: integer('reset_day').notNull().default(1),
  createdAt: integer('created_at').notNull(),
})

/** Only a hash of the key is kept: it is shown once, when made. */
export const apiKeys = sqliteTable('api_keys', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  appId: integer('app_id')
    .notNull()
    .references(() => apps.id, { onDelete: 'cascade' }),
  label: text('label').notNull(),
  hash: text('hash').notNull().unique(),
  /** The first characters, to tell keys apart. */
  prefix: text('prefix').notNull(),
  createdAt: integer('created_at').notNull(),
  revokedAt: integer('revoked_at'),
})

/**
 * What was exchanged with the provider, with secrets masked. Bodies, which hold prompts,
 * are kept for failed attempts only. Old rows are removed; their `usage` rows stay.
 */
export const requestDetails = sqliteTable('request_details', {
  usageId: integer('usage_id')
    .primaryKey()
    .references(() => usage.id, { onDelete: 'cascade' }),
  url: text('url').notNull(),
  method: text('method').notNull(),
  requestHeaders: text('request_headers', { mode: 'json' }).$type<Record<string, string>>().notNull(),
  requestBody: text('request_body'),
  responseStatus: integer('response_status'),
  responseHeaders: text('response_headers', { mode: 'json' }).$type<Record<string, string>>().notNull(),
  responseBody: text('response_body'),
  error: text('error'),
})
