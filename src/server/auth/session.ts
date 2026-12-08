import crypto from 'node:crypto'

if (typeof window !== 'undefined') {
  throw new Error('src/server/auth/session.ts must only run on the server')
}

export const SESSION_COOKIE_NAME = 'n8n_chat_session'

interface SessionPayload {
  v: 1
  sub: 'owner'
  iat: number
  exp: number
  jti: string
}

function signPayload(encodedPayload: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(encodedPayload).digest('base64url')
}

export function createSessionToken(secret: string, ttlSeconds: number): string {
  const nowSeconds = Math.floor(Date.now() / 1000)
  const payload: SessionPayload = {
    v: 1,
    sub: 'owner',
    iat: nowSeconds,
    exp: nowSeconds + ttlSeconds,
    jti: crypto.randomUUID()
  }

  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const signature = signPayload(encodedPayload, secret)
  return `${encodedPayload}.${signature}`
}

export function verifySessionToken(token: string | undefined, secret: string): boolean {
  if (!token || !secret) {
    return false
  }

  const dotIndex = token.indexOf('.')
  if (dotIndex <= 0 || dotIndex >= token.length - 1) {
    return false
  }

  const encodedPayload = token.slice(0, dotIndex)
  const providedSig = token.slice(dotIndex + 1)
  if (!encodedPayload || !providedSig || providedSig.includes('.')) {
    return false
  }

  const expectedSig = signPayload(encodedPayload, secret)
  const providedBuf = Buffer.from(providedSig, 'utf8')
  const expectedBuf = Buffer.from(expectedSig, 'utf8')
  if (providedBuf.length !== expectedBuf.length) {
    return false
  }

  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return false
  }

  try {
    const rawJson = Buffer.from(encodedPayload, 'base64url').toString('utf8')
    const parsed: unknown = JSON.parse(rawJson)
    if (typeof parsed !== 'object' || parsed === null) {
      return false
    }

    const candidate = parsed as Partial<SessionPayload>
    if (candidate.v !== 1 || candidate.sub !== 'owner') {
      return false
    }

    if (typeof candidate.exp !== 'number' || !Number.isFinite(candidate.exp)) {
      return false
    }

    const nowSeconds = Math.floor(Date.now() / 1000)
    return candidate.exp > nowSeconds
  } catch {
    return false
  }
}

export function buildSessionCookieOptions(ttlSeconds: number, secure: boolean) {
  return {
    httpOnly: true,
    secure,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: ttlSeconds
  }
}
