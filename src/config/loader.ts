import fs from 'fs'
import path from 'path'
import yaml from 'js-yaml'
import { z } from 'zod'
import { providerSchema, routerSchema, SUBSCRIPTION } from './schema'
import type { Config } from './types'

/** A missing or empty file is an empty list: the Claude subscription needs neither. */
function loadYaml(rootDir: string, file: string, errors: string[]): unknown[] {
  const filePath = path.join(rootDir, file)
  if (!fs.existsSync(filePath)) return []
  try {
    const content = yaml.load(fs.readFileSync(filePath, 'utf8')) ?? []
    if (Array.isArray(content)) return content
    errors.push(`${file} must be a YAML list`)
  } catch (e) {
    // The parser's message quotes the surrounding lines, which may hold API keys.
    const line = (e as { mark?: { line: number } }).mark?.line
    errors.push(`${file}: invalid YAML${line === undefined ? '' : ` at line ${line + 1}`}`)
  }
  return []
}

function parseList<T>(schema: z.ZodType<T>, items: unknown[], file: string, errors: string[]): T[] {
  return items.flatMap((item, i) => {
    const result = schema.safeParse(item)
    if (result.success) return [result.data]
    for (const issue of result.error.issues) {
      const field = issue.path.length > 0 ? `.${issue.path.join('.')}` : ''
      errors.push(`${file}[${i}]${field}: ${issue.message}`)
    }
    return []
  })
}

/** Validates entries as written, resolving `${NAME}` references against `env`. */
export function validateConfig(
  rawProviders: unknown[],
  rawRouters: unknown[],
  env: NodeJS.ProcessEnv,
  errors: string[] = [],
): Config {
  const providers = parseList(providerSchema(env), rawProviders, 'providers', errors)
  const routers = parseList(routerSchema, rawRouters, 'routers', errors)

  const names = new Set<string>()
  for (const router of routers) {
    if (names.has(router.name)) errors.push(`routers: duplicate router name "${router.name}"`)
    names.add(router.name)

    for (const ref of router.models) {
      const [prefix, ...rest] = ref.split(':')
      const model = rest.join(':')
      const found =
        prefix === SUBSCRIPTION
          ? model.startsWith('claude-')
          : providers.some((p) => (p.name ?? p.provider) === prefix && p.models.includes(model))
      if (!found) errors.push(`routers: model reference "${ref}" not found in any provider`)
    }
  }

  if (errors.length > 0) {
    throw new ConfigError(errors)
  }

  return { providers, routers }
}

export class ConfigError extends Error {
  constructor(readonly errors: string[]) {
    super(`Configuration errors:\n  - ${errors.join('\n  - ')}`)
  }
}

/** The YAML files as written, with any problem reading them added to `errors`. */
export function readConfigFiles(rootDir: string, errors: string[]) {
  return {
    providers: loadYaml(rootDir, 'providers.yaml', errors),
    routers: loadYaml(rootDir, 'routers.yaml', errors),
  }
}

export function loadConfig(rootDir: string = process.cwd(), env: NodeJS.ProcessEnv = process.env): Config {
  const errors: string[] = []
  const raw = readConfigFiles(rootDir, errors)
  return validateConfig(raw.providers, raw.routers, env, errors)
}
