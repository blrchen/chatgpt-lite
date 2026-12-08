import crypto from 'node:crypto'

import { isValidScryptHashFormat } from './config'

if (typeof window !== 'undefined') {
  throw new Error('src/server/auth/password.ts must only run on the server')
}

const SCRYPT_OPTIONS: crypto.ScryptOptions = {
  N: 16384,
  r: 8,
  p: 1
}
const KEY_LENGTH_BYTES = 64

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16)
  const derived = crypto.scryptSync(password, salt, KEY_LENGTH_BYTES, SCRYPT_OPTIONS)
  return `scrypt:${salt.toString('hex')}:${derived.toString('hex')}`
}

function scryptAsync(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, KEY_LENGTH_BYTES, SCRYPT_OPTIONS, (err, derivedKey) => {
      if (err) {
        reject(err)
        return
      }
      resolve(derivedKey)
    })
  })
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (!password || !isValidScryptHashFormat(storedHash)) {
    return false
  }

  const trimmed = storedHash.trim()
  const separator = trimmed[6]
  if (separator !== ':' && separator !== '$') {
    return false
  }

  const parts = trimmed.split(separator)
  if (parts.length !== 3) {
    return false
  }

  const salt = Buffer.from(parts[1], 'hex')
  const expectedKey = Buffer.from(parts[2], 'hex')
  if (salt.length < 16 || expectedKey.length !== KEY_LENGTH_BYTES) {
    return false
  }

  try {
    const derivedKey = await scryptAsync(password, salt)
    if (derivedKey.length !== expectedKey.length) {
      return false
    }
    return crypto.timingSafeEqual(derivedKey, expectedKey)
  } catch {
    return false
  }
}
