import { NextResponse, type NextRequest } from 'next/server'
import { AppError } from '@/lib/errors'
import { requireAuth } from '@/server/auth/require-auth'
import { deleteChat, getChatById, updateChat } from '@/server/db/chat-db'
import { abortInFlightForChat } from '@/server/n8n/in-flight'
import { z } from 'zod'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type RouteContext = {
  params: Promise<{ chatId: string }>
}

const patchChatSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    pinned: z.boolean().optional()
  })
  .refine((data) => data.title !== undefined || data.pinned !== undefined, {
    message: 'At least one field (title or pinned) must be provided'
  })

export async function GET(req: NextRequest, context: RouteContext): Promise<Response> {
  const authError = requireAuth(req)
  if (authError) return authError

  const { chatId } = await context.params
  const chat = getChatById(chatId)
  if (!chat) {
    return new AppError('not_found', 'Chat not found').toResponse()
  }

  return NextResponse.json(
    { chat },
    {
      status: 200,
      headers: { 'Cache-Control': 'no-store' }
    }
  )
}

export async function PATCH(req: NextRequest, context: RouteContext): Promise<Response> {
  const authError = requireAuth(req)
  if (authError) return authError

  const { chatId } = await context.params

  let payload: unknown
  try {
    payload = await req.json()
  } catch {
    return new AppError('invalid_json', 'Invalid JSON in request body').toResponse()
  }

  const parsed = patchChatSchema.safeParse(payload)
  if (!parsed.success) {
    return new AppError('invalid_request', 'Invalid chat update payload').toResponse()
  }

  const updated = updateChat(chatId, parsed.data)
  if (!updated) {
    return new AppError('not_found', 'Chat not found').toResponse()
  }

  return NextResponse.json(
    { chat: updated },
    {
      status: 200,
      headers: { 'Cache-Control': 'no-store' }
    }
  )
}

export async function DELETE(req: NextRequest, context: RouteContext): Promise<Response> {
  const authError = requireAuth(req)
  if (authError) return authError

  const { chatId } = await context.params
  const deleted = deleteChat(chatId)
  if (!deleted) {
    return new AppError('not_found', 'Chat not found').toResponse()
  }

  abortInFlightForChat(chatId)

  return NextResponse.json(
    { ok: true },
    {
      status: 200,
      headers: { 'Cache-Control': 'no-store' }
    }
  )
}
