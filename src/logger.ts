import pino from 'pino'

const format = process.env.LOG_FORMAT ?? 'pretty'
const level = process.env.LOG_LEVEL ?? 'info'

const logger =
  format === 'pretty'
    ? pino({ level, transport: { target: 'pino-pretty', options: { colorize: true } } })
    : pino({ level })

export default logger
