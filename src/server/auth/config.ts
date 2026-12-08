if (typeof window !== 'undefined') {
  throw new Error('src/server/auth/config.ts must only run on the server')
}

export interface LocalAuthConfig {
  mode: 'local'
  passwordHash: string
  sessionSecret: string
  sessionTtlSeconds: number
  cookieSecure: boolean
}

export type AuthConfigResult =
  | { ok: true; config: LocalAuthConfig }
  | { ok: false; reason: string }

const DEFAULT_SESSION_TTL_SECONDS = 604800 // 7 days
const MIN_SESSION_TTL_SECONDS = 300
const MAX_SESSION_TTL_SECONDS = 2592000 // 30 days
const SCRYPT_HASH_PATTERN = /^scrypt([:$])([0-9a-f]{32,})\1([0-9a-f]{128})$/i

function parseSessionTtlSeconds(rawValue: string | undefined): number {
  if (!rawValue) return DEFAULT_SESSION_TTL_SECONDS
  const parsed = Number.parseInt(rawValue.trim(), 10)
  if (!Number.isFinite(parsed)) return DEFAULT_SESSION_TTL_SECONDS
  if (parsed < MIN_SESSION_TTL_SECONDS) return MIN_SESSION_TTL_SECONDS
  if (parsed > MAX_SESSION_TTL_SECONDS) return MAX_SESSION_TTL_SECONDS
  return parsed
}

export function isValidScryptHashFormat(value: string): boolean {
  const match = SCRYPT_HASH_PATTERN.exec(value.trim())
  if (!match) return false
  return match[2].length % 2 === 0 && match[3].length === 128
}

export function getAuthConfig(): AuthConfigResult {
  const rawMode = process.env.AUTH_MODE?.trim()
  if (rawMode !== 'local') {
    return {
      ok: false,
      reason: 'AUTH_MODE must be set to "local"'
    }
  }

  const passwordHash = process.env.APP_AUTH_PASSWORD_HASH?.trim() ?? ''
  if (!isValidScryptHashFormat(passwordHash)) {
    return {
      ok: false,
      reason: 'APP_AUTH_PASSWORD_HASH is missing or invalid'
    }
  }

  const sessionSecret = process.env.APP_SESSION_SECRET?.trim() ?? ''
  if (sessionSecret.length < 32) {
    return {
      ok: false,
      reason: 'APP_SESSION_SECRET must be at least 32 characters'
    }
  }

  const sessionTtlSeconds = parseSessionTtlSeconds(process.env.APP_SESSION_TTL_SECONDS)
  const cookieSecure = process.env.APP_COOKIE_SECURE?.trim().toLowerCase() !== 'false'

  return {
    ok: true,
    config: {
      mode: 'local',
      passwordHash,
      sessionSecret,
      sessionTtlSeconds,
      cookieSecure
    }
  }
}
