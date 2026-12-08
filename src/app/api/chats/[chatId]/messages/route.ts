import { NextResponse, type NextRequest } from 'next/server'
import { chatMessagePartSchema } from '@/lib/chat-message-contract'
import { getTextFromParts } from '@/lib/chat-message-part-utils'
import { AppError } from '@/lib/errors'
import type { ChatMessagePart } from '@/lib/types'
import { requireAuth } from '@/server/auth/require-auth'
import { appendMessage, getChatById, listMessagesPage } from '@/server/db/chat-db'
import { z } from 'zod'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type RouteContext = {
  params: Promise<{ chatId: string }>
}

const appendMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  parts: z.array(chatMessagePartSchema).min(1),
  clientRequestId: z.string().trim().min(1).max(128).optional(),
  status: z.enum(['pending', 'completed', 'failed', 'unknown', 'aborted']).optional(),
  deriveTitleIfFirst: z.boolean().optional()
})

export async function GET(req: NextRequest, context: RouteContext): Promise<Response> {
  const authError = requireAuth(req)
  if (authError) return authError

  const { chatId } = await context.params
  const existingChat = getChatById(chatId)
  if (!existingChat) {
    return new AppError('not_found', 'Chat not found').toResponse()
  }

  const beforeSeqRaw = req.nextUrl.searchParams.get('beforeSeq')
  const limitRaw = req.nextUrl.searchParams.get('limit')
  const parsedBeforeSeq = beforeSeqRaw ? Number.parseInt(beforeSeqRaw, 10) : undefined
  const parsedLimit = limitRaw ? Number.parseInt(limitRaw, 10) : undefined

  const page = listMessagesPage(chatId, {
    beforeSeq: Number.isFinite(parsedBeforeSeq) ? parsedBeforeSeq : undefined,
    limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined
  })

  return NextResponse.json(page, {
    status: 200,
    headers: { 'Cache-Control': 'no-store' }
  })
}

export async function POST(req: NextRequest, context: RouteContext): Promise<Response> {
  const authError = requireAuth(req)
  if (authError) return authError

  const { chatId } = await context.params

  let payload: unknown
  try {
    payload = await req.json()
  } catch {
    return new AppError('invalid_json', 'Invalid JSON in request body').toResponse()
  }

  const parsed = appendMessageSchema.safeParse(payload)
  if (!parsed.success) {
    return new AppError('invalid_request', 'Invalid message payload').toResponse()
  }

  const parts = parsed.data.parts as ChatMessagePart[]
  const textContent = getTextFromParts(parts)

  const result = appendMessage(chatId, {
    role: parsed.data.role,
    parts,
    textContent,
    clientRequestId: parsed.data.clientRequestId,
    status: parsed.data.status,
    deriveTitleIfFirst: parsed.data.deriveTitleIfFirst
  })

  if (!result) {
    return new AppError('not_found', 'Chat not found').toResponse()
  }

  return NextResponse.json(result, {
    status: result.deduplicated ? 200 : 201,
    headers: { 'Cache-Control': 'no-store' }
  })
}
