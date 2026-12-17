import fs from 'fs'
import path from 'path'
import { randomBytes } from 'crypto'

export const KEY_FILE = 'gateway.key'

/**
 * The password clients send. `configured` wins; otherwise one is generated on first start.
 * Either way it is written to the data folder, so that it can be read from there.
 */
export function resolveGatewayKey(
  dataDir: string,
  configured?: string,
): { key: string; created: boolean; file: string } {
  const file = path.join(dataDir, KEY_FILE)
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const stored = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : ''
  const key = configured || stored || randomBytes(32).toString('hex')
  if (key !== stored) {
    fs.writeFileSync(file, `${key}\n`, { mode: 0o600 })
    fs.chmodSync(file, 0o600)
  }
  return { key, created: !configured && !stored, file }
}
