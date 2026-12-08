import crypto from 'node:crypto'
import type { NextRequest } from 'next/server'
import { getTextFromParts } from '@/lib/chat-message-part-utils'
import { AppError } from '@/lib/errors'
import type { ChatMessagePart } from '@/lib/types'
import { requireAuth } from '@/server/auth/require-auth'
import {
  beginChatTurn,
  completeChatTurnIfSessionMatches,
  getChatById,
  updateUserMessageStatusIfSessionMatches
} from '@/server/db/chat-db'
import {
  getServerAgentById,
  loadServerAgentsConfig,
  resolveAgentAuthHeader
} from '@/server/n8n/agents-config'
import { callN8nWebhook, iterateN8nStreamEvents, logN8nEvent } from '@/server/n8n/client'
import { registerInFlightRequest } from '@/server/n8n/in-flight'
import type { N8nSourceUrl } from '@/server/n8n/types'
import { createUIMessageStream, createUIMessageStreamResponse } from 'ai'

import { chatRequestSchema, type ChatRequest } from './schema'

export const runtime = 'nodejs'

const GENERIC_INTERNAL_ERROR_MESSAGE = 'Something went wrong'

const UNKNOWN_OUTCOME_RETRY_BLOCKED_MESSAGE =
  'תוצאת הבקשה הקודמת אינה ידועה (או שהופסקה באמצע), ולכן לא בוצע ניסיון חוזר אוטומטי כדי למנוע הרצה כפולה ב-n8n. אם ברצונך לנסות שוב לאחר בדיקה, שלח הודעה חדשה.'

const UPSTREAM_TIMEOUT_MESSAGE =
  'הבקשה אל סוכן n8n עברה את מגבלת הזמן. תוצאת הפעולה אינה ידועה וייתכן שהבקשה עדיין רצה או כבר הושלמה ב-n8n — לא בוצע ניסיון חוזר אוטומטי.'

const UPSTREAM_UNKNOWN_MESSAGE =
  'תוצאת הבקשה מול סוכן n8n אינה ידועה (שגיאת חיבור או תשובה לא תקינה). ייתכן שהבקשה כבר רצה או הושלמה ב-n8n — לא בוצע ניסיון חוזר אוטומטי.'

const UPSTREAM_IN_PROGRESS_MESSAGE =
  'הבקשה עדיין מעובדת בסוכן n8n. לא הופעלה ריצה נוספת כדי למנוע כפילות.'

const UPSTREAM_FAILED_PRE_EXECUTION_MESSAGE =
  'השליחה אל סוכן n8n נכשלה לפני עיבוד הבקשה. ניתן לנסות שוב.'

const SESSION_CHANGED_MESSAGE =
  'השיחה אופסה או נמחקה בזמן ההמתנה לתשובה, ולכן התשובה מהסשן הקודם נדחתה ולא נשמרה.'

const ALREADY_COMPLETED_MESSAGE = 'בקשה זו כבר הושלמה ולא נשמרה תשובה כפולה.'

const NOT_PENDING_MESSAGE = 'סטטוס הבקשה השתנה ולא ניתן להשלימה.'

const REQUEST_ABORTED_MESSAGE =
  'ההמתנה לתשובה הופסקה לבקשתך. ייתכן שהריצה שכבר החלה ב-n8n עדיין נמשכת בצד השרת.'

function hasForbiddenWebhookKey(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return false
  }
  return 'webhookUrl' in payload || 'webhook_url' in payload
}

async function parseRequest(req: NextRequest): Promise<ChatRequest | Response> {
  let payload: unknown

  try {
    payload = await req.json()
  } catch {
    return new AppError('invalid_json', 'Invalid JSON in request body').toResponse()
  }

  if (hasForbiddenWebhookKey(payload)) {
    return new AppError('invalid_request', 'webhookUrl is not permitted from client').toResponse()
  }

  const parsed = chatRequestSchema.safeParse(payload)
  if (!parsed.success) {
    return new AppError('invalid_request', 'Invalid request body').toResponse()
  }

  return parsed.data
}

function hasAttachmentParts(parts: ChatMessagePart[]): boolean {
  return parts.some((part) => part.type === 'file' || part.type === 'data-document')
}

function buildAssistantParts(replyText: string, sources: N8nSourceUrl[]): ChatMessagePart[] {
  const parts: ChatMessagePart[] = [{ type: 'text', text: replyText }]
  sources.forEach((source, index) => {
    parts.push({
      type: 'source-url',
      sourceId: `src-${index + 1}`,
      url: source.url,
      ...(source.title ? { title: source.title } : {})
    })
  })
  return parts
}

function createAssistantReplyStreamResponse(messageId: string, parts: ChatMessagePart[]): Response {
  const textPartId = `text-${messageId}`
  const textContent = getTextFromParts(parts)

  const stream = createUIMessageStream({
    execute: ({ writer }) => {
      writer.write({ type: 'start', messageId })
      writer.write({ type: 'text-start', id: textPartId })
      if (textContent.length > 0) {
        writer.write({ type: 'text-delta', id: textPartId, delta: textContent })
      }
      writer.write({ type: 'text-end', id: textPartId })

      for (const part of parts) {
        if (part.type === 'source-url') {
          writer.write({
            type: 'source-url',
            sourceId: part.sourceId,
            url: part.url,
            ...(part.title ? { title: part.title } : {})
          })
        }
      }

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
    const configResult = loadServerAgentsConfig()
    if (!configResult.ok) {
      return new AppError(
        'n8n_not_configured',
        'Server agents configuration is not ready'
      ).toResponse()
    }

    const chat = getChatById(parsed.chatId)
    if (!chat) {
      return new AppError('not_found', 'Chat not found').toResponse()
    }

    const agent = getServerAgentById(chat.personaId)
    if (!agent) {
      return new AppError('invalid_persona', 'Chat persona is not allowed').toResponse()
    }

    if (parsed.personaId && parsed.personaId !== chat.personaId) {
      return new AppError('conflict', 'Persona mismatch for chat').toResponse()
    }

    const authHeader = resolveAgentAuthHeader(agent)
    if (!authHeader.ok) {
      return new AppError(
        'n8n_not_configured',
        'Agent webhook credentials are not configured'
      ).toResponse()
    }

    const parts = parsed.message.parts as ChatMessagePart[]
    if (hasAttachmentParts(parts) && !agent.supportsAttachments) {
      return new AppError(
        'attachments_not_supported',
        'Attachments are not supported for this agent'
      ).toResponse()
    }

    const textContent = (parsed.message.text.trim() || getTextFromParts(parts).trim()).trim()
    if (!textContent) {
      return new AppError('invalid_request', 'Message text cannot be empty').toResponse()
    }

    const turn = beginChatTurn({
      chatId: chat.id,
      expectedPersonaId: parsed.personaId,
      clientRequestId: parsed.clientRequestId,
      parts,
      textContent,
      idempotencyVerified: agent.idempotencyVerified,
      contextPolicy: agent.contextPolicy
    })

    if (turn.kind === 'not_found') {
      return new AppError('not_found', 'Chat not found').toResponse()
    }

    if (turn.kind === 'persona_mismatch') {
      return new AppError('conflict', 'Persona mismatch for chat').toResponse()
    }

    if (turn.kind === 'in_progress') {
      return new AppError(
        'request_in_progress',
        'הודעה זו כבר נשלחה וממתינה לתשובה מהסוכן.'
      ).toResponse()
    }

    if (turn.kind === 'blocked_unknown') {
      return new AppError(
        'outcome_unknown_retry_blocked',
        UNKNOWN_OUTCOME_RETRY_BLOCKED_MESSAGE
      ).toResponse()
    }

    if (turn.kind === 'replay_saved') {
      logN8nEvent({
        agentId: agent.id,
        chatId: chat.id,
        clientRequestId: parsed.clientRequestId,
        serverRequestId: 'replay',
        outcome: 'replay_saved',
        durationMs: 0
      })
      return createAssistantReplyStreamResponse(
        turn.assistantMessage.id,
        turn.assistantMessage.parts
      )
    }

    const expectedSessionId = turn.chat.sessionId
    const inFlight = registerInFlightRequest(chat.id, expectedSessionId)
    let handoffCleanupToStream = false

    try {
      const result = await callN8nWebhook({
        agent,
        authHeader,
        chatId: chat.id,
        sessionId: expectedSessionId,
        clientRequestId: parsed.clientRequestId,
        messageText: textContent,
        contextMessages: turn.contextMessages,
        clientSignal: req.signal,
        inFlight
      })

      if (result.kind === 'session_cleared') {
        return new AppError('session_changed', SESSION_CHANGED_MESSAGE).toResponse()
      }

      if (result.kind === 'aborted') {
        updateUserMessageStatusIfSessionMatches({
          chatId: chat.id,
          expectedSessionId,
          userMessageId: turn.userMessage.id,
          status: 'aborted'
        })
        return new AppError('request_aborted', REQUEST_ABORTED_MESSAGE).toResponse()
      }

      if (result.kind === 'failed') {
        updateUserMessageStatusIfSessionMatches({
          chatId: chat.id,
          expectedSessionId,
          userMessageId: turn.userMessage.id,
          status: 'failed'
        })
        return new AppError('upstream_error', UPSTREAM_FAILED_PRE_EXECUTION_MESSAGE).toResponse()
      }

      if (result.kind === 'unknown') {
        updateUserMessageStatusIfSessionMatches({
          chatId: chat.id,
          expectedSessionId,
          userMessageId: turn.userMessage.id,
          status: 'unknown'
        })

        if (result.code === 'upstream_timeout') {
          return new AppError('upstream_timeout', UPSTREAM_TIMEOUT_MESSAGE).toResponse()
        }
        if (result.code === 'upstream_in_progress') {
          return new AppError('upstream_in_progress', UPSTREAM_IN_PROGRESS_MESSAGE).toResponse()
        }
        if (result.code === 'upstream_invalid_response') {
          return new AppError('upstream_invalid_response', UPSTREAM_UNKNOWN_MESSAGE).toResponse()
        }
        return new AppError('upstream_error', UPSTREAM_UNKNOWN_MESSAGE).toResponse()
      }

      if (result.kind === 'success') {
        const assistantParts = buildAssistantParts(result.data.reply, result.data.sources)
        const committed = completeChatTurnIfSessionMatches({
          chatId: chat.id,
          expectedSessionId,
          userMessageId: turn.userMessage.id,
          assistantParts,
          assistantTextContent: result.data.reply
        })

        if (!committed.committed) {
          if (committed.reason === 'session_changed') {
            return new AppError('session_changed', SESSION_CHANGED_MESSAGE).toResponse()
          }
          if (committed.reason === 'already_completed') {
            return new AppError('conflict', ALREADY_COMPLETED_MESSAGE).toResponse()
          }
          return new AppError('conflict', NOT_PENDING_MESSAGE).toResponse()
        }

        return createAssistantReplyStreamResponse(
          committed.assistantMessage.id,
          committed.assistantMessage.parts
        )
      }

      // Streaming response mode (supportsStreaming: true)
      handoffCleanupToStream = true
      const streamResult = result
      const messageId = crypto.randomUUID()
      const textPartId = `text-${messageId}`

      const stream = createUIMessageStream({
        execute: async ({ writer }) => {
          let fullText = ''
          const collectedSources: N8nSourceUrl[] = []
          const seenSourceUrls = new Set<string>()
          let textStarted = false

          try {
            writer.write({ type: 'start', messageId })

            for await (const ev of iterateN8nStreamEvents(
              streamResult.response,
              streamResult.contentType
            )) {
              if (inFlight.getCancelReason() === 'session_cleared') {
                throw new Error('session_changed')
              }

              if (ev.type === 'delta') {
                if (!textStarted) {
                  writer.write({ type: 'text-start', id: textPartId })
                  textStarted = true
                }
                fullText += ev.text
                writer.write({ type: 'text-delta', id: textPartId, delta: ev.text })
              } else if (ev.type === 'sources') {
                for (const src of ev.sources) {
                  if (seenSourceUrls.has(src.url)) continue
                  seenSourceUrls.add(src.url)
                  collectedSources.push(src)
                }
              } else if (ev.type === 'done') {
                break
              }
            }

            if (inFlight.getCancelReason() === 'session_cleared') {
              throw new Error('session_changed')
            }

            if (textStarted) {
              writer.write({ type: 'text-end', id: textPartId })
            }

            if (!fullText.trim()) {
              throw new Error('upstream_invalid_response')
            }

            const assistantParts = buildAssistantParts(fullText, collectedSources)
            const committed = completeChatTurnIfSessionMatches({
              chatId: chat.id,
              expectedSessionId,
              userMessageId: turn.userMessage.id,
              assistantParts,
              assistantTextContent: fullText
            })

            if (!committed.committed) {
              throw new Error(committed.reason)
            }

            for (const part of assistantParts) {
              if (part.type === 'source-url') {
                writer.write({
                  type: 'source-url',
                  sourceId: part.sourceId,
                  url: part.url,
                  ...(part.title ? { title: part.title } : {})
                })
              }
            }

            writer.write({ type: 'finish', finishReason: 'stop' })
          } catch (streamError) {
            if (
              inFlight.getCancelReason() === 'session_cleared' ||
              (streamError instanceof Error && streamError.message === 'session_changed')
            ) {
              logN8nEvent({
                agentId: agent.id,
                chatId: chat.id,
                clientRequestId: parsed.clientRequestId,
                serverRequestId: streamResult.serverRequestId,
                outcome: 'session_cleared',
                durationMs: Date.now() - streamResult.startedAt
              })
              throw new Error(SESSION_CHANGED_MESSAGE)
            }

            if (streamError instanceof Error && streamError.message === 'already_completed') {
              logN8nEvent({
                agentId: agent.id,
                chatId: chat.id,
                clientRequestId: parsed.clientRequestId,
                serverRequestId: streamResult.serverRequestId,
                outcome: 'conflict',
                code: 'already_completed',
                durationMs: Date.now() - streamResult.startedAt
              })
              throw new Error(ALREADY_COMPLETED_MESSAGE)
            }

            if (streamError instanceof Error && streamError.message === 'not_pending') {
              logN8nEvent({
                agentId: agent.id,
                chatId: chat.id,
                clientRequestId: parsed.clientRequestId,
                serverRequestId: streamResult.serverRequestId,
                outcome: 'conflict',
                code: 'not_pending',
                durationMs: Date.now() - streamResult.startedAt
              })
              throw new Error(NOT_PENDING_MESSAGE)
            }

            if (req.signal.aborted) {
              updateUserMessageStatusIfSessionMatches({
                chatId: chat.id,
                expectedSessionId,
                userMessageId: turn.userMessage.id,
                status: 'aborted'
              })
              logN8nEvent({
                agentId: agent.id,
                chatId: chat.id,
                clientRequestId: parsed.clientRequestId,
                serverRequestId: streamResult.serverRequestId,
                outcome: 'aborted',
                durationMs: Date.now() - streamResult.startedAt
              })
              throw new Error(REQUEST_ABORTED_MESSAGE)
            }

            updateUserMessageStatusIfSessionMatches({
              chatId: chat.id,
              expectedSessionId,
              userMessageId: turn.userMessage.id,
              status: 'unknown'
            })
            logN8nEvent({
              agentId: agent.id,
              chatId: chat.id,
              clientRequestId: parsed.clientRequestId,
              serverRequestId: streamResult.serverRequestId,
              outcome: 'unknown',
              code:
                streamError instanceof Error && streamError.message === 'upstream_invalid_response'
                  ? 'upstream_invalid_response'
                  : 'upstream_error',
              durationMs: Date.now() - streamResult.startedAt
            })
            throw new Error(UPSTREAM_UNKNOWN_MESSAGE)
          } finally {
            streamResult.release()
            inFlight.cleanup()
          }
        },
        onError: (err) => {
          return err instanceof Error && err.message ? err.message : UPSTREAM_UNKNOWN_MESSAGE
        }
      })

      return createUIMessageStreamResponse({
        stream,
        headers: {
          'Cache-Control': 'no-store'
        }
      })
    } finally {
      if (!handoffCleanupToStream) {
        inFlight.cleanup()
      }
    }
  } catch (error) {
    console.error('[Chat API] Error:', error instanceof Error ? error.message : 'unknown error')
    return new AppError('internal_error', GENERIC_INTERNAL_ERROR_MESSAGE).toResponse()
  }
}
