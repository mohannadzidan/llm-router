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

export function loadConfig(rootDir: string = process.cwd(), env: NodeJS.ProcessEnv = process.env): Config {
  const errors: string[] = []

  const providers = parseList(
    providerSchema(env),
    loadYaml(rootDir, 'providers.yaml', errors),
    'providers.yaml',
    errors,
  )
  const routers = parseList(routerSchema, loadYaml(rootDir, 'routers.yaml', errors), 'routers.yaml', errors)

  const names = new Set<string>()
  for (const router of routers) {
    if (names.has(router.name)) errors.push(`routers.yaml: duplicate router name "${router.name}"`)
    names.add(router.name)

    for (const ref of router.models) {
      const [prefix, ...rest] = ref.split(':')
      const model = rest.join(':')
      const found =
        prefix === SUBSCRIPTION
          ? model.startsWith('claude-')
          : providers.some((p) => (p.name ?? p.provider) === prefix && p.models.includes(model))
      if (!found) errors.push(`routers.yaml: model reference "${ref}" not found in any providers.yaml entry`)
    }
  }

  if (errors.length > 0) {
    throw new Error(`Configuration errors:\n  - ${errors.join('\n  - ')}`)
  }

  return { providers, routers }
}
