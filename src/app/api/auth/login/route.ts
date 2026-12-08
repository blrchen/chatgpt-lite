import { NextResponse, type NextRequest } from 'next/server'
import { AppError } from '@/lib/errors'
import { getAuthConfig } from '@/server/auth/config'
import { verifyPassword } from '@/server/auth/password'
import {
  checkLoginRateLimit,
  extractClientRateKey,
  recordLoginFailure,
  resetLoginRateLimit
} from '@/server/auth/rate-limit'
import { verifySameOrigin } from '@/server/auth/require-auth'
import {
  buildSessionCookieOptions,
  createSessionToken,
  SESSION_COOKIE_NAME
} from '@/server/auth/session'
import { z } from 'zod'

export const runtime = 'nodejs'

const loginBodySchema = z.object({
  password: z.string().min(1).max(512)
})

function noStoreJson(body: unknown, status: number, extraHeaders?: Record<string, string>): Response {
  return NextResponse.json(body, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      ...extraHeaders
    }
  })
}

export async function POST(req: NextRequest): Promise<Response> {
  const originError = verifySameOrigin(req)
  if (originError) return originError

  const authConfig = getAuthConfig()
  if (!authConfig.ok) {
    return noStoreJson(
      { code: 'auth_not_configured', message: 'Authentication is not configured' },
      503
    )
  }

  const rateKey = extractClientRateKey(req)
  const limitStatus = checkLoginRateLimit(rateKey)
  if (!limitStatus.allowed) {
    return noStoreJson(
      {
        code: 'rate_limited',
        message: 'Too many login attempts. Please try again later.',
        retryAfterSeconds: limitStatus.retryAfterSeconds
      },
      429,
      { 'Retry-After': String(limitStatus.retryAfterSeconds) }
    )
  }

  let payload: unknown
  try {
    payload = await req.json()
  } catch {
    return new AppError('invalid_json', 'Invalid JSON in request body').toResponse()
  }

  const parsed = loginBodySchema.safeParse(payload)
  if (!parsed.success) {
    return new AppError('invalid_request', 'Password is required').toResponse()
  }

  const isValid = await verifyPassword(parsed.data.password, authConfig.config.passwordHash)
  if (!isValid) {
    recordLoginFailure(rateKey)
    return noStoreJson({ code: 'unauthorized', message: 'Invalid password' }, 401)
  }

  resetLoginRateLimit(rateKey)

  const token = createSessionToken(
    authConfig.config.sessionSecret,
    authConfig.config.sessionTtlSeconds
  )

  const response = NextResponse.json(
    { ok: true },
    {
      status: 200,
      headers: { 'Cache-Control': 'no-store' }
    }
  )
  response.cookies.set(
    SESSION_COOKIE_NAME,
    token,
    buildSessionCookieOptions(authConfig.config.sessionTtlSeconds, authConfig.config.cookieSecure)
  )
  return response
}
