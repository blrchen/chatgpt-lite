import { NextResponse, type NextRequest } from 'next/server'
import { AppError } from '@/lib/errors'
import { requireAuth } from '@/server/auth/require-auth'
import { createChat, listChatsPage } from '@/server/db/chat-db'
import {
  getAllowedPersonaById,
  getAllowedPersonasResult,
  getDefaultPersona
} from '@/server/personas/allowlist'
import { z } from 'zod'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const createChatSchema = z.object({
  personaId: z.string().trim().min(1).max(128).optional(),
  title: z.string().trim().min(1).max(200).optional()
})

export function GET(req: NextRequest): Response {
  const authError = requireAuth(req)
  if (authError) return authError

  const cursor = req.nextUrl.searchParams.get('cursor') ?? undefined
  const limitRaw = req.nextUrl.searchParams.get('limit')
  const parsedLimit = limitRaw ? Number.parseInt(limitRaw, 10) : undefined

  const page = listChatsPage({
    cursor,
    limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined
  })

  return NextResponse.json(page, {
    status: 200,
    headers: { 'Cache-Control': 'no-store' }
  })
}

export async function POST(req: NextRequest): Promise<Response> {
  const authError = requireAuth(req)
  if (authError) return authError

  let payload: unknown = {}
  const rawText = await req.text()
  if (rawText.trim().length > 0) {
    try {
      payload = JSON.parse(rawText)
    } catch {
      return new AppError('invalid_json', 'Invalid JSON in request body').toResponse()
    }
  }

  const parsed = createChatSchema.safeParse(payload)
  if (!parsed.success) {
    return new AppError('invalid_request', 'Invalid create chat request').toResponse()
  }

  const allowlistResult = getAllowedPersonasResult()
  if (!allowlistResult.ok) {
    return new AppError(
      'n8n_not_configured',
      'Server agents configuration is not ready'
    ).toResponse()
  }

  const requestedPersonaId = parsed.data.personaId
  const persona = requestedPersonaId
    ? getAllowedPersonaById(requestedPersonaId)
    : getDefaultPersona()

  if (!persona) {
    return new AppError('invalid_persona', 'Requested persona is not allowed').toResponse()
  }

  const chat = createChat({
    personaId: persona.id,
    title: parsed.data.title
  })

  return NextResponse.json(
    { chat },
    {
      status: 201,
      headers: { 'Cache-Control': 'no-store' }
    }
  )
}
