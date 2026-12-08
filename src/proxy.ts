import { NextResponse, type NextRequest } from 'next/server'
import { getAuthConfig } from '@/server/auth/config'
import { sanitizeNextPath } from '@/server/auth/require-auth'
import { SESSION_COOKIE_NAME, verifySessionToken } from '@/server/auth/session'

const PUBLIC_API_PATHS = new Set(['/api/health', '/api/auth/login', '/api/auth/logout'])

function isApiPath(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/')
}

function buildApiErrorResponse(status: number, code: string, message: string): NextResponse {
  return NextResponse.json(
    { code, message },
    {
      status,
      headers: {
        'Cache-Control': 'no-store'
      }
    }
  )
}

function redirectTo(request: NextRequest, pathname: string, searchParams?: Record<string, string>): NextResponse {
  const url = request.nextUrl.clone()
  url.pathname = pathname
  url.search = ''
  if (searchParams) {
    for (const [key, value] of Object.entries(searchParams)) {
      url.searchParams.set(key, value)
    }
  }
  return NextResponse.redirect(url)
}

export function proxy(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl

  if (PUBLIC_API_PATHS.has(pathname)) {
    return NextResponse.next()
  }

  const authConfig = getAuthConfig()
  if (!authConfig.ok) {
    if (isApiPath(pathname)) {
      return buildApiErrorResponse(503, 'auth_not_configured', 'Authentication is not configured')
    }
    if (pathname === '/login') {
      return NextResponse.next()
    }
    return redirectTo(request, '/login', { error: 'auth_not_configured' })
  }

  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value
  const isAuthenticated = verifySessionToken(token, authConfig.config.sessionSecret)

  if (pathname === '/login') {
    if (isAuthenticated) {
      const target = sanitizeNextPath(request.nextUrl.searchParams.get('next'))
      const parsedTarget = new URL(target, 'http://localhost')
      const url = request.nextUrl.clone()
      url.pathname = parsedTarget.pathname
      url.search = parsedTarget.search
      return NextResponse.redirect(url)
    }
    return NextResponse.next()
  }

  if (!isAuthenticated) {
    if (isApiPath(pathname)) {
      return buildApiErrorResponse(401, 'unauthorized', 'Authentication required')
    }

    if (pathname === '/' || pathname === '/chat') {
      return redirectTo(request, '/login')
    }

    return redirectTo(request, '/login', { next: `${pathname}${search}` })
  }

  return NextResponse.next()
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon\\.ico|favicon-16x16\\.png|apple-touch-icon\\.png).*)'
  ]
}
