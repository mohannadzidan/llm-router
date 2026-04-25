import fs from 'fs'
import path from 'path'
import yaml from 'js-yaml'
import type { Config, ProviderEntry, RouterEntry } from './types'

const VALID_PROVIDERS = new Set(['openai', 'anthropic', 'groq', 'together', 'google'])

function loadYaml(filePath: string, label: string): unknown[] {
  if (!fs.existsSync(filePath)) {
    throw new Error(`${label} not found at ${filePath}`)
  }
  const content = yaml.load(fs.readFileSync(filePath, 'utf8'))
  if (!Array.isArray(content) || content.length === 0) {
    throw new Error(`${label} must be a non-empty YAML list`)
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
    const entry = rawProviders[i] as Record<string, unknown>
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
    if (entry.base_url !== undefined && entry.provider !== 'openai') {
      errors.push(`${prefix}: base_url is only valid for openai provider`)
    }

    if (errors.length === 0 || !errors.some(e => e.startsWith(prefix))) {
      providers.push({
        provider: entry.provider as ProviderEntry['provider'],
        api_key: entry.api_key as string,
        models: entry.models as string[],
        base_url: entry.base_url as string | undefined,
      })
    }
  }

  const routerNames = new Set<string>()
  const routers: RouterEntry[] = []

  for (let i = 0; i < rawRouters.length; i++) {
    const entry = rawRouters[i] as Record<string, unknown>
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
      const colonIdx = ref.indexOf(':')
      if (colonIdx === -1) {
        errors.push(`${prefix}: invalid model reference "${ref}" (expected "provider:model")`)
        continue
      }
      const refProvider = ref.slice(0, colonIdx)
      const refModel = ref.slice(colonIdx + 1)
      const found = providers.some(
        p => p.provider === refProvider && p.models.includes(refModel),
      )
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
