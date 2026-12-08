import { getTextFromParts } from '@/lib/chat-utils'
import { generateId } from '@/lib/id'
import type { ChatMessage } from '@/lib/types'
import { DefaultChatTransport } from 'ai'

export function createChatTransport(chatId: string) {
  return new DefaultChatTransport<ChatMessage>({
    api: '/api/chat',
    credentials: 'same-origin',
    prepareSendMessagesRequest: ({ messages, body, headers }) => {
      const lastMessage = messages.at(-1)
      const parts = lastMessage?.parts ?? []
      const text = getTextFromParts(parts)
      const personaId = typeof body?.personaId === 'string' ? body.personaId : undefined
      const clientRequestId =
        typeof body?.clientRequestId === 'string' && body.clientRequestId.length > 0
          ? body.clientRequestId
          : generateId()

      return {
        headers: {
          ...headers,
          Accept: 'text/event-stream'
        },
        body: {
          chatId,
          ...(personaId ? { personaId } : {}),
          clientRequestId,
          message: {
            text,
            parts
          }
        }
      }
    }
  })
}
