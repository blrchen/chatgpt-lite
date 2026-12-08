import { NextResponse, type NextRequest } from 'next/server'
import { getAuthConfig } from '@/server/auth/config'
import { verifySameOrigin } from '@/server/auth/require-auth'
import { buildSessionCookieOptions, SESSION_COOKIE_NAME } from '@/server/auth/session'

export const runtime = 'nodejs'

export function POST(req: NextRequest): Response {
  const originError = verifySameOrigin(req)
  if (originError) return originError

  const authConfig = getAuthConfig()
  const cookieSecure = authConfig.ok ? authConfig.config.cookieSecure : true

  const response = NextResponse.json(
    { ok: true },
    {
      status: 200,
      headers: { 'Cache-Control': 'no-store' }
    }
  )

  response.cookies.set(SESSION_COOKIE_NAME, '', {
    ...buildSessionCookieOptions(0, cookieSecure),
    maxAge: 0
  })

  return response
}
