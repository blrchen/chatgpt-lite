import { NextResponse, type NextRequest } from 'next/server'
import { AppError } from '@/lib/errors'
import { requireAuth } from '@/server/auth/require-auth'
import { getAllowedPersonasResult } from '@/server/personas/allowlist'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export function GET(req: NextRequest): Response {
  const authError = requireAuth(req)
  if (authError) return authError

  const result = getAllowedPersonasResult()
  if (!result.ok) {
    return new AppError(
      'n8n_not_configured',
      'Server agents configuration is not ready'
    ).toResponse()
  }

  return NextResponse.json(
    { personas: result.personas },
    {
      status: 200,
      headers: { 'Cache-Control': 'no-store' }
    }
  )
}
