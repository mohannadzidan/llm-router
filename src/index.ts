import 'dotenv/config'
import path from 'path'
import { openDatabase } from './db'
import { loadSecretKey, secretBox } from './db/secrets'
import { ConfigStore } from './config/store'
import { databaseRecorder } from './usage/recorder'
import { ModelRegistry } from './registry/model-registry'
import { buildApp } from './app'
import logger from './logger'

function positiveNumber(value: string | undefined): number | undefined {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

async function main() {
  const gatewayKey = process.env.GATEWAY_KEY
  if (!gatewayKey) {
    logger.error('GATEWAY_KEY is not set. Choose any long random string; clients must send it as x-gateway-key.')
    process.exit(1)
  }

  const dataDir = path.resolve(process.env.DATA_DIR ?? 'data')
  let db, store, config
  try {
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
  const app = buildApp(registry, {
    gatewayKey,
    usage: databaseRecorder(db),
    admin: { db, store },
    dashboardDir: path.join(__dirname, '../dashboard/dist'),
    timeouts: { ...(firstOutputMs && { firstOutputMs }), ...(requestMs && { requestMs }) },
  })

  const port = parseInt(process.env.PORT ?? '3000', 10)
  const host = process.env.HOST ?? '127.0.0.1'
  try {
    await app.listen({ port, host })
    logger.info(`LLM Router listening on ${host}:${port}`)
  } catch (err) {
    logger.error(err, 'Failed to start server')
    process.exit(1)
  }
}

main()
