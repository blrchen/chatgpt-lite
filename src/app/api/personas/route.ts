import { NextResponse, type NextRequest } from 'next/server'
import { requireAuth } from '@/server/auth/require-auth'
import { getAllowedPersonas } from '@/server/personas/allowlist'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export function GET(req: NextRequest): Response {
  const authError = requireAuth(req)
  if (authError) return authError

  return NextResponse.json(
    { personas: getAllowedPersonas() },
    {
      status: 200,
      headers: { 'Cache-Control': 'no-store' }
    }
  )
}
