import { z } from 'zod'
import { subscriptionOf } from '../subscriptions'
import { PROVIDERS } from './types'

export const SUBSCRIPTION = 'claude-subscription'

/** A subscription's connection is its app's, so none of these can be set for one. */
const ONLY_WITH_A_KEY = [
  'name',
  'api_key',
  'base_url',
  'auth',
  'forward_client_headers',
  'headers',
  'max_output_tokens',
  'reasoning_effort',
] as const

const text = z.string('must be text').min(1, 'must not be empty')

/** Accepts a literal, or `${NAME}` to read an environment variable. */
const fromEnv = (env: NodeJS.ProcessEnv) =>
  text.transform((value, context) => {
    if (!value.includes('${')) return value
    const name = /^\$\{([A-Za-z_]\w*)\}$/.exec(value)?.[1]
    const found = name ? env[name] : undefined
    if (found) return found
    // Never quote the value itself: it may be most of a key.
    context.addIssue({
      code: 'custom',
      message: name ? `environment variable ${name} is not set` : 'write ${NAME} alone, with nothing around it',
    })
    return z.NEVER
  })

/** `minModels` is 0 for stored providers: the dashboard adds a provider first and its models after. */
/** These describe the connection or the body, which the router sets itself. */
const RESERVED_HEADERS = new Set([
  'accept-encoding',
  'connection',
  'content-length',
  'content-type',
  'host',
  'transfer-encoding',
])

/** Messages name the header and never quote its value, which may be a secret. */
const headersSchema = z.record(z.string(), z.string('must be text')).superRefine((headers, context) => {
  const fail = (message: string) => context.addIssue({ code: 'custom', message })
  const seen = new Set<string>()
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase()
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) fail(`"${name}" is not a valid header name`)
    else if (RESERVED_HEADERS.has(lower)) fail(`"${name}" is set by the router and cannot be changed`)
    else if (!/^[\t\x20-\x7e]+$/.test(value)) fail(`the value of "${name}" must be one line of plain characters`)
    if (seen.has(lower)) fail(`"${name}" is listed twice`)
    seen.add(lower)
  }
})

export const providerSchema = (env: NodeJS.ProcessEnv, minModels = 1) =>
  z
    .strictObject({
      provider: z.enum(PROVIDERS, `must be one of: ${PROVIDERS.join(', ')}`),
      name: text
        .refine((name) => !name.includes(':') && name !== SUBSCRIPTION, `must not contain ":" or be "${SUBSCRIPTION}"`)
        .optional(),
      api_key: fromEnv(env).optional(),
      models: z.array(text, 'must be a list').min(minModels, 'must not be empty'),
      base_url: fromEnv(env).optional(),
      auth: z.enum(['bearer', 'x-api-key'], 'must be "bearer" or "x-api-key"').optional(),
      forward_client_headers: z.boolean('must be true or false').optional(),
      market_pricing: z.boolean('must be true or false').optional(),
      headers: headersSchema.optional(),
      model_map: z.record(z.string(), text).optional(),
      max_output_tokens: z.int('must be a whole number').positive('must be positive').optional(),
      reasoning_effort: text.optional(),
    })
    .superRefine((entry, context) => {
      const fail = (message: string) => context.addIssue({ code: 'custom', message })
      const subscription = subscriptionOf(entry.provider)
      if (subscription) {
        for (const field of ONLY_WITH_A_KEY) {
          if (entry[field] !== undefined) fail(`${field} does not apply to ${entry.provider}`)
        }
        return
      }
      if (entry.api_key === undefined) fail('api_key is required')
      const compatible = entry.provider === 'anthropic-compatible'
      if (entry.base_url !== undefined && !compatible && entry.provider !== 'openai') {
        fail('base_url is only valid for openai and anthropic-compatible providers')
      }
      if (entry.forward_client_headers && !compatible && entry.provider !== 'anthropic') {
        fail('forward_client_headers is only valid for anthropic and anthropic-compatible providers')
      }
      if (compatible && entry.base_url === undefined) fail('anthropic-compatible needs a base_url')
      if (entry.reasoning_effort !== undefined && entry.provider !== 'openai') {
        fail('reasoning_effort is only valid for the openai provider')
      }
    })

export const routerSchema = z.strictObject({
  name: text,
  models: z
    .array(z.string('must be "provider:model"').regex(/^[^:]+:.+$/, 'must be "provider:model"'), 'must be a list')
    .min(1, 'must not be empty'),
})
