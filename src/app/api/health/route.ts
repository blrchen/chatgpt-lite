import { NextResponse } from 'next/server'
import { checkDbHealth } from '@/server/db/sqlite'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export function GET(): Response {
  const isHealthy = checkDbHealth()

  if (!isHealthy) {
    return NextResponse.json(
      { status: 'error' },
      {
        status: 503,
        headers: { 'Cache-Control': 'no-store' }
      }
    )
  }

  return NextResponse.json(
    { status: 'ok' },
    {
      status: 200,
      headers: { 'Cache-Control': 'no-store' }
    }
  )
}
