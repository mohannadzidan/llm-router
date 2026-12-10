import fs from 'fs'
import path from 'path'
import yaml from 'js-yaml'
import { z } from 'zod'
import { providerSchema, routerSchema } from './schema'
import { subscriptionOf } from '../subscriptions'
import logger from '../logger'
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
  minModels = 1,
): Config {
  const providers = parseList(providerSchema(env, minModels), rawProviders, 'providers', errors)
  const routers = parseList(routerSchema, rawRouters, 'routers', errors)

  const names = new Set<string>()
  for (const router of routers) {
    if (names.has(router.name)) errors.push(`routers: duplicate router name "${router.name}"`)
    names.add(router.name)

    for (const ref of router.models) {
      const [prefix, ...rest] = ref.split(':')
      const model = rest.join(':')
      const found =
        providers.some((p) => (p.name ?? p.provider) === prefix && p.models.includes(model)) ||
        // A subscription's own models need no entry.
        Boolean(subscriptionOf(prefix)?.claims(model))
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

const RETIRED_MARKER = '# NO LONGER SUPPORTED'
const RETIRED_NOTICE = `${RETIRED_MARKER}: editing this file has no effect.
# The router imported its settings into its database and does not read it again.
# To configure providers, models, keys or fallbacks, use the dashboard
# (http://127.0.0.1:28799 by default).
# You can delete this file once you have checked the settings there.

`

/** Says at the top of each imported file that it is no longer read. */
export function retireConfigFiles(rootDir: string): void {
  for (const file of ['providers.yaml', 'routers.yaml']) {
    const filePath = path.join(rootDir, file)
    try {
      if (!fs.existsSync(filePath)) continue
      const content = fs.readFileSync(filePath, 'utf8')
      if (!content.startsWith(RETIRED_MARKER)) fs.writeFileSync(filePath, RETIRED_NOTICE + content)
    } catch (e) {
      // A read-only file is no reason to stop: the notice is only a courtesy.
      logger.warn({ file, code: (e as NodeJS.ErrnoException).code }, 'Could not mark the file as imported')
    }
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
