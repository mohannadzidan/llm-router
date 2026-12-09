import fs from 'fs'
import path from 'path'
import { createCipheriv, createDecipheriv, randomBytes } from 'crypto'

const PREVIEW_LENGTH = 12

/** The first characters of a key, but never more than half, so a short key stays secret. */
export const keyPreview = (key: string) => key.slice(0, Math.min(PREVIEW_LENGTH, Math.floor(key.length / 2)))

export interface SecretBox {
  seal: (plain: string) => string
  /** undefined if it was sealed with a different key. */
  open: (sealed: string) => string | undefined
}

export function secretBox(key: Buffer): SecretBox {
  return {
    seal(plain) {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
      return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64')
    },
    open(sealed) {
      try {
        const buffer = Buffer.from(sealed, 'base64')
        const decipher = createDecipheriv('aes-256-gcm', key, buffer.subarray(0, 12))
        decipher.setAuthTag(buffer.subarray(12, 28))
        return Buffer.concat([decipher.update(buffer.subarray(28)), decipher.final()]).toString('utf8')
      } catch {
        return undefined
      }
    },
  }
}

/** Reads the encryption key, creating it on first use, readable by the owner only. */
export function loadSecretKey(file: string): Buffer {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  try {
    fs.writeFileSync(file, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
  }
  const key = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'hex')
  if (key.length !== 32) throw new Error(`${file} is not a valid secret key`)
  return key
}
