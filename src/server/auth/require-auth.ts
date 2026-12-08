import type { NextRequest } from 'next/server'

import { getAuthConfig } from './config'
import { SESSION_COOKIE_NAME, verifySessionToken } from './session'

if (typeof window !== 'undefined') {
  throw new Error('src/server/auth/require-auth.ts must only run on the server')
}

const MUTATING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE'])

function jsonAuthError(status: number, code: string, message: string): Response {
  return Response.json(
    { code, message },
    {
      status,
      headers: {
        'Cache-Control': 'no-store'
      }
    }
  )
}

export function verifySameOrigin(req: NextRequest): Response | null {
  if (!MUTATING_METHODS.has(req.method.toUpperCase())) {
    return null
  }

  const originHeader = req.headers.get('origin')
  const refererHeader = req.headers.get('referer')
  const sourceHeader = originHeader ?? refererHeader
  if (!sourceHeader) {
    return null
  }

  const expectedHost = (req.headers.get('x-forwarded-host') || req.headers.get('host') || '')
    .split(',')[0]
    .trim()

  if (!expectedHost) {
    return jsonAuthError(403, 'forbidden_origin', 'Invalid request origin')
  }

  try {
    const parsedSource = new URL(sourceHeader)
    if (parsedSource.host !== expectedHost) {
      return jsonAuthError(403, 'forbidden_origin', 'Invalid request origin')
    }
    return null
  } catch {
    return jsonAuthError(403, 'forbidden_origin', 'Invalid request origin')
  }
}

export function requireAuth(req: NextRequest): Response | null {
  const authConfig = getAuthConfig()
  if (!authConfig.ok) {
    return jsonAuthError(503, 'auth_not_configured', 'Authentication is not configured')
  }

  const originError = verifySameOrigin(req)
  if (originError) {
    return originError
  }

  const sessionCookie = req.cookies.get(SESSION_COOKIE_NAME)?.value
  const isAuthenticated = verifySessionToken(sessionCookie, authConfig.config.sessionSecret)
  if (!isAuthenticated) {
    return jsonAuthError(401, 'unauthorized', 'Authentication required')
  }

  return null
}

export function sanitizeNextPath(nextPath: string | null | undefined): string {
  if (!nextPath) return '/chat'
  const trimmed = nextPath.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return '/chat'
  }
  if (trimmed === '/login' || trimmed.startsWith('/login?')) {
    return '/chat'
  }
  return trimmed
}
