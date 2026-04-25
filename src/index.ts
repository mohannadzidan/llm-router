import 'dotenv/config'
import { loadConfig } from './config/loader'
import { ModelRegistry } from './registry/model-registry'
import { buildApp } from './app'
import logger from './logger'

async function main() {
  let config
  try {
    config = loadConfig()
  } catch (err) {
    logger.error((err as Error).message)
    process.exit(1)
  }

  const registry = new ModelRegistry(config)
  const app = buildApp(registry)

  const port = parseInt(process.env.PORT ?? '3000', 10)
  try {
    await app.listen({ port, host: '0.0.0.0' })
    logger.info(`LLM Router listening on port ${port}`)
  } catch (err) {
    logger.error(err, 'Failed to start server')
    process.exit(1)
  }
}

main()
