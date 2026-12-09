import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, it, expect, afterEach } from 'vitest'
import { resolveGatewayKey } from './gateway-key'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'router-key-'))
  dirs.push(dir)
  return path.join(dir, 'data')
}

describe('resolveGatewayKey', () => {
  it('generates a private key once and keeps it', () => {
    const dir = tempDir()
    const first = resolveGatewayKey(dir)
    expect(first.created).toBe(true)
    expect(first.key).toHaveLength(64)
    expect(fs.statSync(first.file).mode & 0o077).toBe(0)
    expect(resolveGatewayKey(dir)).toMatchObject({ key: first.key, created: false })
  })

  it('prefers a configured key and records it for the launcher', () => {
    const dir = tempDir()
    resolveGatewayKey(dir)
    const { key, file } = resolveGatewayKey(dir, 'mine')
    expect(key).toBe('mine')
    expect(fs.readFileSync(file, 'utf8')).toBe('mine\n')
  })
})
