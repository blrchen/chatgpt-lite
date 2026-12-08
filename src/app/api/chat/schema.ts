import { chatMessagePartSchema } from '@/lib/chat-message-contract'
import { z } from 'zod'

// --- Request schema ---

export const chatRequestSchema = z.object({
  chatId: z.string().trim().min(1).max(128),
  personaId: z.string().trim().min(1).max(128).optional(),
  clientRequestId: z.string().trim().min(1).max(128),
  message: z.object({
    text: z.string(),
    parts: z.array(chatMessagePartSchema).min(1)
  })
})

export type ChatRequest = z.infer<typeof chatRequestSchema>
