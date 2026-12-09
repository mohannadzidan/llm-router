import { z } from 'zod'
import { PROVIDERS } from './types'

export const SUBSCRIPTION = 'claude-subscription'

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
export const providerSchema = (env: NodeJS.ProcessEnv, minModels = 1) =>
  z
    .strictObject({
      provider: z.enum(PROVIDERS, `must be one of: ${PROVIDERS.join(', ')}`),
      name: text
        .refine((name) => !name.includes(':') && name !== SUBSCRIPTION, `must not contain ":" or be "${SUBSCRIPTION}"`)
        .optional(),
      api_key: fromEnv(env),
      models: z.array(text, 'must be a list').min(minModels, 'must not be empty'),
      base_url: fromEnv(env).optional(),
      auth: z.enum(['bearer', 'x-api-key'], 'must be "bearer" or "x-api-key"').optional(),
      model_map: z.record(z.string(), text).optional(),
      max_output_tokens: z.int('must be a whole number').positive('must be positive').optional(),
      reasoning_effort: text.optional(),
    })
    .superRefine((entry, context) => {
      const fail = (message: string) => context.addIssue({ code: 'custom', message })
      const compatible = entry.provider === 'anthropic-compatible'
      if (entry.base_url !== undefined && !compatible && entry.provider !== 'openai') {
        fail('base_url is only valid for openai and anthropic-compatible providers')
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
