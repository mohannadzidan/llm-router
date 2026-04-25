import pino from 'pino'

const format = process.env.LOG_FORMAT ?? 'pretty'
const level = process.env.LOG_LEVEL ?? 'info'

const logger = pino(
  { level },
  format === 'pretty'
    ? pino.transport({ target: 'pino-pretty', options: { colorize: true } })
    : undefined,
)

export default logger
