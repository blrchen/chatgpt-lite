import type { NextRequest } from 'next/server'
import { getTextFromParts } from '@/lib/chat-message-part-utils'
import { AppError } from '@/lib/errors'
import type { ChatMessagePart } from '@/lib/types'
import { requireAuth } from '@/server/auth/require-auth'
import {
  appendMessage,
  getChatById,
  getNextAssistantMessage,
  type ServerChat
} from '@/server/db/chat-db'
import { getAllowedPersonaById, type AllowedPersona } from '@/server/personas/allowlist'
import { createUIMessageStream, createUIMessageStreamResponse } from 'ai'

import { chatRequestSchema, type ChatRequest } from './schema'

export const runtime = 'nodejs'

const GENERIC_INTERNAL_ERROR_MESSAGE = 'Something went wrong'

async function parseRequest(req: NextRequest): Promise<ChatRequest | Response> {
  let payload: unknown

  try {
    payload = await req.json()
  } catch {
    return new AppError('invalid_json', 'Invalid JSON in request body').toResponse()
  }

  const parsed = chatRequestSchema.safeParse(payload)
  if (!parsed.success) {
    return new AppError('invalid_request', 'Invalid request body').toResponse()
  }

  return parsed.data
}

function buildCheckpoint2ReplyText(persona: AllowedPersona, chat: ServerChat): string {
  return [
    `ההודעה נשמרה במסד הנתונים (SQLite) תחת הסוכן "${persona.name}" (מזהה סשן: \`${chat.sessionId}\`).`,
    '',
    'חיבור חי אל n8n אינו פעיל בנקודת בקרה 2 ויחובר בשלב בקרה 3.'
  ].join('\n')
}

function createStaticReplyStreamResponse(messageId: string, replyText: string): Response {
  const textPartId = `text-${messageId}`
  const stream = createUIMessageStream({
    execute: ({ writer }) => {
      writer.write({ type: 'start', messageId })
      writer.write({ type: 'text-start', id: textPartId })
      writer.write({ type: 'text-delta', id: textPartId, delta: replyText })
      writer.write({ type: 'text-end', id: textPartId })
      writer.write({ type: 'finish', finishReason: 'stop' })
    }
  })

  return createUIMessageStreamResponse({
    stream,
    headers: {
      'Cache-Control': 'no-store'
    }
  })
}

export async function POST(req: NextRequest): Promise<Response> {
  const authError = requireAuth(req)
  if (authError) return authError

  const parsed = await parseRequest(req)
  if (parsed instanceof Response) return parsed

  try {
    const chat = getChatById(parsed.chatId)
    if (!chat) {
      return new AppError('not_found', 'Chat not found').toResponse()
    }

    const persona = getAllowedPersonaById(chat.personaId)
    if (!persona) {
      return new AppError('invalid_persona', 'Chat persona is not allowed').toResponse()
    }

    if (parsed.personaId && parsed.personaId !== chat.personaId) {
      return new AppError('conflict', 'Persona mismatch for chat').toResponse()
    }

    const parts = parsed.message.parts as ChatMessagePart[]
    const textContent = parsed.message.text.trim() || getTextFromParts(parts)

    const userAppend = appendMessage(chat.id, {
      role: 'user',
      parts,
      textContent,
      clientRequestId: parsed.clientRequestId,
      status: 'completed',
      deriveTitleIfFirst: true
    })

    if (!userAppend) {
      return new AppError('not_found', 'Chat not found').toResponse()
    }

    if (userAppend.deduplicated) {
      const existingReply = getNextAssistantMessage(chat.id, userAppend.message.seq)
      if (existingReply) {
        return createStaticReplyStreamResponse(existingReply.id, existingReply.textContent)
      }
    }

    const replyText = buildCheckpoint2ReplyText(persona, userAppend.chat)
    const assistantAppend = appendMessage(chat.id, {
      role: 'assistant',
      parts: [{ type: 'text', text: replyText }],
      textContent: replyText,
      status: 'completed'
    })

    if (!assistantAppend) {
      return new AppError('not_found', 'Chat not found').toResponse()
    }

    return createStaticReplyStreamResponse(assistantAppend.message.id, replyText)
  } catch (error) {
    console.error('[Chat API] Error:', error instanceof Error ? error.message : 'unknown error')
    return new AppError('internal_error', GENERIC_INTERNAL_ERROR_MESSAGE).toResponse()
  }
}
