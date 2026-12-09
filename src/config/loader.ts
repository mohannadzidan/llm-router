import fs from 'fs'
import path from 'path'
import yaml from 'js-yaml'
import { PROVIDERS, type Config, type ProviderEntry, type RouterEntry } from './types'

const VALID_PROVIDERS = new Set<string>(PROVIDERS)
const BASE_URL_PROVIDERS = new Set(['openai', 'anthropic-compatible'])
const SUBSCRIPTION = 'claude-subscription'

/** A missing or empty file is an empty list: the Claude subscription needs neither. */
function loadYaml(filePath: string, label: string): unknown[] {
  if (!fs.existsSync(filePath)) return []
  const content = yaml.load(fs.readFileSync(filePath, 'utf8')) ?? []
  if (!Array.isArray(content)) {
    throw new Error(`${label} must be a YAML list`)
  }
  return content
}

export function loadConfig(rootDir: string = process.cwd()): Config {
  const providersPath = path.join(rootDir, 'providers.yaml')
  const routersPath = path.join(rootDir, 'routers.yaml')

  const errors: string[] = []

  let rawProviders: unknown[]
  let rawRouters: unknown[]

  try {
    rawProviders = loadYaml(providersPath, 'providers.yaml')
  } catch (e) {
    errors.push((e as Error).message)
    rawProviders = []
  }

  try {
    rawRouters = loadYaml(routersPath, 'routers.yaml')
  } catch (e) {
    errors.push((e as Error).message)
    rawRouters = []
  }

  const providers: ProviderEntry[] = []
  for (let i = 0; i < rawProviders.length; i++) {
    const entry = (rawProviders[i] ?? {}) as Record<string, unknown>
    const prefix = `providers.yaml[${i}]`

    if (!VALID_PROVIDERS.has(entry.provider as string)) {
      errors.push(`${prefix}: unknown provider "${entry.provider}"`)
    }
    if (typeof entry.api_key !== 'string' || !entry.api_key) {
      errors.push(`${prefix}: api_key must be a non-empty string`)
    }
    if (!Array.isArray(entry.models) || entry.models.length === 0) {
      errors.push(`${prefix}: models must be a non-empty list`)
    }
    if (entry.base_url !== undefined && !BASE_URL_PROVIDERS.has(entry.provider as string)) {
      errors.push(`${prefix}: base_url is only valid for openai and anthropic-compatible providers`)
    }
    if (entry.provider === 'anthropic-compatible' && typeof entry.base_url !== 'string') {
      errors.push(`${prefix}: anthropic-compatible needs a base_url`)
    }
    if (entry.auth !== undefined && entry.auth !== 'bearer' && entry.auth !== 'x-api-key') {
      errors.push(`${prefix}: auth must be "bearer" or "x-api-key"`)
    }
    if (entry.max_output_tokens !== undefined && !(Number.isInteger(entry.max_output_tokens) && (entry.max_output_tokens as number) > 0)) {
      errors.push(`${prefix}: max_output_tokens must be a positive whole number`)
    }
    if (entry.reasoning_effort !== undefined && (entry.provider !== 'openai' || typeof entry.reasoning_effort !== 'string')) {
      errors.push(`${prefix}: reasoning_effort is text, for the openai provider only`)
    }
    if (entry.name !== undefined && (typeof entry.name !== 'string' || entry.name.includes(':') || entry.name === SUBSCRIPTION)) {
      errors.push(`${prefix}: name must be text without ":" and not "${SUBSCRIPTION}"`)
    }

    if (errors.length === 0 || !errors.some(e => e.startsWith(prefix))) {
      providers.push({
        provider: entry.provider as ProviderEntry['provider'],
        api_key: entry.api_key as string,
        models: entry.models as string[],
        base_url: entry.base_url as string | undefined,
        name: entry.name as string | undefined,
        auth: entry.auth as ProviderEntry['auth'],
        model_map: entry.model_map as ProviderEntry['model_map'],
        max_output_tokens: entry.max_output_tokens as number | undefined,
        reasoning_effort: entry.reasoning_effort as string | undefined,
      })
    }
  }

  const routerNames = new Set<string>()
  const routers: RouterEntry[] = []

  for (let i = 0; i < rawRouters.length; i++) {
    const entry = (rawRouters[i] ?? {}) as Record<string, unknown>
    const prefix = `routers.yaml[${i}]`

    if (typeof entry.name !== 'string' || !entry.name) {
      errors.push(`${prefix}: name must be a non-empty string`)
      continue
    }
    if (routerNames.has(entry.name)) {
      errors.push(`${prefix}: duplicate router name "${entry.name}"`)
    }
    routerNames.add(entry.name)

    if (!Array.isArray(entry.models) || entry.models.length === 0) {
      errors.push(`${prefix} ("${entry.name}"): models must be a non-empty list`)
      continue
    }

    for (const ref of entry.models as string[]) {
      const colonIdx = typeof ref === 'string' ? ref.indexOf(':') : -1
      if (colonIdx === -1) {
        errors.push(`${prefix}: invalid model reference "${ref}" (expected "provider:model")`)
        continue
      }
      const refProvider = ref.slice(0, colonIdx)
      const refModel = ref.slice(colonIdx + 1)
      const found = refProvider === SUBSCRIPTION
        ? refModel.startsWith('claude-')
        : providers.some(p => (p.name ?? p.provider) === refProvider && p.models.includes(refModel))
      if (!found) {
        errors.push(
          `${prefix}: model reference "${ref}" not found in any providers.yaml entry`,
        )
      }
    }

    routers.push({ name: entry.name, models: entry.models as string[] })
  }

  if (errors.length > 0) {
    throw new Error(`Configuration errors:\n  - ${errors.join('\n  - ')}`)
  }

  return { providers, routers }
}
