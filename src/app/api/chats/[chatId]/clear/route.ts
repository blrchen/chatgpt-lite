import { NextResponse, type NextRequest } from 'next/server'
import { AppError } from '@/lib/errors'
import { requireAuth } from '@/server/auth/require-auth'
import { clearChatMessages, getChatById } from '@/server/db/chat-db'
import { abortInFlightForChat } from '@/server/n8n/in-flight'
import { getAllowedPersonaById } from '@/server/personas/allowlist'

export const runtime = 'nodejs'

type RouteContext = {
  params: Promise<{ chatId: string }>
}

export async function POST(req: NextRequest, context: RouteContext): Promise<Response> {
  const authError = requireAuth(req)
  if (authError) return authError

  const { chatId } = await context.params
  const existingChat = getChatById(chatId)
  if (!existingChat) {
    return new AppError('not_found', 'Chat not found').toResponse()
  }

  const persona = getAllowedPersonaById(existingChat.personaId)
  const resetTitle = persona && !persona.isDefault ? persona.name : 'New Chat'
  const updatedChat = clearChatMessages(chatId, resetTitle)

  if (!updatedChat) {
    return new AppError('not_found', 'Chat not found').toResponse()
  }

  abortInFlightForChat(chatId)

  return NextResponse.json(
    { chat: updatedChat },
    {
      status: 200,
      headers: { 'Cache-Control': 'no-store' }
    }
  )
}
