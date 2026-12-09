import { integer, sqliteTable, text, uniqueIndex, index } from 'drizzle-orm/sqlite-core'

export const providers = sqliteTable('providers', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  position: integer('position').notNull(),
  type: text('type').notNull(),
  /** Prefix for router references; null means the type. Several entries may share it, one per key. */
  name: text('name'),
  baseUrl: text('base_url'),
  auth: text('auth'),
  /** Encrypted key, or null when the key comes from `keyReference`. */
  keyEncrypted: text('key_encrypted'),
  /** A `${NAME}` environment reference, kept as written. */
  keyReference: text('key_reference'),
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

/** One row per attempt on a target. Never holds prompts or responses. */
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
  },
  (table) => [index('usage_created_at').on(table.createdAt), index('usage_session').on(table.sessionId)],
)
