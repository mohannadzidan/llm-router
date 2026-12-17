import 'dotenv/config'
import fs from 'fs'
import path from 'path'
import { openDatabase } from './db'
import { loadSecretKey, secretBox } from './db/secrets'
import { ConfigStore } from './config/store'
import { databaseRecorder } from './usage/recorder'
import { ModelRegistry } from './registry/model-registry'
import { buildApp } from './app'
import { CATALOG_URL, ModelCatalog } from './config/catalog'
import { priceHistory } from './usage/cost'
import { resolveGatewayKey } from './gateway-key'
import { AppStore } from './apps'
import logger from './logger'

function positiveNumber(value: string | undefined): number | undefined {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

async function main() {
  const dataDir = path.resolve(process.env.DATA_DIR ?? 'data')
  let db, store, config, gatewayKey
  try {
    const resolved = resolveGatewayKey(dataDir, process.env.GATEWAY_KEY)
    gatewayKey = resolved.key
    // The path only: logs are kept and shared more freely than the key file.
    if (resolved.created) logger.info(`Generated a gateway key in ${resolved.file}`)
    db = openDatabase(path.join(dataDir, 'router.db'))
    store = new ConfigStore(db, secretBox(loadSecretKey(path.join(dataDir, 'secret.key'))))
    store.importOnce(process.cwd())
    config = store.toConfig()
  } catch (err) {
    logger.error((err as Error).message)
    process.exit(1)
  }

  const firstOutputMs = positiveNumber(process.env.FIRST_OUTPUT_TIMEOUT_MS)
  const requestMs = positiveNumber(process.env.REQUEST_TIMEOUT_MS)
  const registry = new ModelRegistry(config)
  const apps = new AppStore(db)
  const launcherKey = path.join(dataDir, 'lrclaude.key')
  const stored = fs.existsSync(launcherKey) ? fs.readFileSync(launcherKey, 'utf8').trim() : undefined
  const made = apps.ensureLauncherKey(stored)
  if (made) fs.writeFileSync(launcherKey, `${made}\n`, { mode: 0o600 })
  const catalog = new ModelCatalog(CATALOG_URL, path.join(dataDir, 'models-catalog.json'))
  const app = buildApp(registry, {
    catalog,
    gatewayKey,
    apps,
    usage: databaseRecorder(db),
    admin: { db, store },
    dashboardDir: path.join(__dirname, '../dashboard/dist'),
    timeouts: { ...(firstOutputMs && { firstOutputMs }), ...(requestMs && { requestMs }) },
  })

  const port = parseInt(process.env.PORT ?? '28799', 10)
  const host = process.env.HOST ?? '127.0.0.1'
  try {
    await app.listen({ port, host })
    logger.info(`Physar listening on ${host}:${port}`)
    // Not awaited: the catalog may be slow, and nothing depends on it to serve.
    priceHistory(db, registry).catch((err) => logger.warn({ error: err.message }, 'Could not price past requests'))
  } catch (err) {
    logger.error(err, 'Failed to start server')
    process.exit(1)
  }
}

main()
