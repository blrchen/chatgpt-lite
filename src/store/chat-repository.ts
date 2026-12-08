import { coercePersonaId, ensureMessageIds } from '@/lib/chat-utils'
import { AppError } from '@/lib/errors'
import type { Chat, ChatMessage } from '@/lib/types'
import type { JsonValue } from '@/types/json'

import { coerceStoredMessage } from './chat-coerce'
import { normalizeChatList } from './chat-helpers'

const messagesMap = new Map<string, ChatMessage[]>()

export interface ServerChatDto {
  id: string
  personaId: string
  sessionId: string
  title: string
  pinned: boolean
  createdAt: string
  updatedAt: string
}

export interface ServerChatsPageDto {
  chats: Chat[]
  nextCursor: string | null
  hasMore: boolean
}

export interface ServerMessagesPageDto {
  messages: ChatMessage[]
  hasMore: boolean
  oldestSeq: number | null
}

function redirectToLoginOnUnauthorized(): void {
  if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
    const next = `${window.location.pathname}${window.location.search}`
    const target =
      next === '/' || next === '/chat' ? '/login' : `/login?next=${encodeURIComponent(next)}`
    window.location.assign(target)
  }
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers
    }
  })

  if (res.status === 401) {
    redirectToLoginOnUnauthorized()
    throw new AppError('unauthorized', 'Authentication required', 'store')
  }

  if (!res.ok) {
    let message = `Request failed (${res.status})`
    try {
      const errBody = (await res.json()) as { message?: string }
      if (typeof errBody.message === 'string' && errBody.message.trim().length > 0) {
        message = errBody.message
      }
    } catch {
      // Ignore invalid JSON error payload.
    }
    throw new AppError('storage_error', message, 'store')
  }

  return (await res.json()) as T
}

function mapServerChat(dto: ServerChatDto): Chat {
  return {
    id: dto.id,
    sessionId: dto.sessionId,
    title: dto.title,
    pinned: Boolean(dto.pinned),
    personaId: coercePersonaId(dto.personaId),
    createdAt: dto.createdAt,
    updatedAt: dto.updatedAt
  }
}

function mapServerMessages(rawMessages: unknown[]): ChatMessage[] {
  const result: ChatMessage[] = []
  for (const raw of rawMessages) {
    const parsed = coerceStoredMessage(raw as JsonValue)
    if (!parsed) continue

    const record = raw as Record<string, unknown>
    if (typeof record.seq === 'number') {
      parsed.seq = record.seq
    }
    if (typeof record.status === 'string') {
      parsed.status = record.status as ChatMessage['status']
    }
    result.push(parsed)
  }
  return ensureMessageIds(result)
}

// --- Messages (in-memory cache only) ---

function getMessages(chatId: string): ChatMessage[] | undefined {
  return messagesMap.get(chatId)
}

function setMessages(chatId: string, messages: ChatMessage[]): void {
  messagesMap.set(chatId, messages)
}

function deleteMessages(chatId: string): void {
  messagesMap.delete(chatId)
}

function clearMessages(): void {
  messagesMap.clear()
}

function allMessageKeys(): string[] {
  return Array.from(messagesMap.keys())
}

export type CommitConversationOptions = {
  persist?: boolean
}

function commitConversation(
  chatId: string,
  messages: ChatMessage[],
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _options: CommitConversationOptions = {}
): { normalized: ChatMessage[]; previousCount: number } {
  const previousCount = messagesMap.get(chatId)?.length ?? 0

  if (messages.length > 0) {
    const normalized = ensureMessageIds(messages)
    setMessages(chatId, normalized)
    return { normalized, previousCount }
  }

  deleteMessages(chatId)
  return { normalized: [], previousCount }
}

// --- Server API ---

async function fetchChatsPage(cursor?: string, limit = 30): Promise<ServerChatsPageDto> {
  const params = new URLSearchParams({ limit: String(limit) })
  if (cursor) {
    params.set('cursor', cursor)
  }

  const data = await apiJson<{
    chats?: ServerChatDto[]
    nextCursor?: string | null
    hasMore?: boolean
  }>(`/api/chats?${params.toString()}`, { method: 'GET' })

  const mapped = Array.isArray(data.chats) ? data.chats.map(mapServerChat) : []
  const normalized = normalizeChatList(mapped as unknown as JsonValue).map((chat, idx) => ({
    ...chat,
    sessionId: mapped[idx]?.sessionId
  }))

  return {
    chats: normalized,
    nextCursor: data.nextCursor ?? null,
    hasMore: Boolean(data.hasMore)
  }
}

async function fetchChat(chatId: string): Promise<Chat> {
  const data = await apiJson<{ chat: ServerChatDto }>(`/api/chats/${encodeURIComponent(chatId)}`, {
    method: 'GET'
  })
  return mapServerChat(data.chat)
}

async function createServerChat(input: { personaId?: string; title?: string }): Promise<Chat> {
  const data = await apiJson<{ chat: ServerChatDto }>('/api/chats', {
    method: 'POST',
    body: JSON.stringify(input)
  })
  return mapServerChat(data.chat)
}

async function patchServerChat(
  chatId: string,
  updates: { title?: string; pinned?: boolean }
): Promise<Chat> {
  const data = await apiJson<{ chat: ServerChatDto }>(`/api/chats/${encodeURIComponent(chatId)}`, {
    method: 'PATCH',
    body: JSON.stringify(updates)
  })
  return mapServerChat(data.chat)
}

async function deleteServerChat(chatId: string): Promise<void> {
  await apiJson<{ ok: boolean }>(`/api/chats/${encodeURIComponent(chatId)}`, {
    method: 'DELETE'
  })
}

async function clearServerChat(chatId: string): Promise<Chat> {
  const data = await apiJson<{ chat: ServerChatDto }>(
    `/api/chats/${encodeURIComponent(chatId)}/clear`,
    {
      method: 'POST'
    }
  )
  return mapServerChat(data.chat)
}

async function fetchMessagesPage(
  chatId: string,
  beforeSeq?: number,
  limit = 50
): Promise<ServerMessagesPageDto> {
  const params = new URLSearchParams({ limit: String(limit) })
  if (typeof beforeSeq === 'number' && Number.isFinite(beforeSeq)) {
    params.set('beforeSeq', String(beforeSeq))
  }

  const data = await apiJson<{
    messages?: unknown[]
    hasMore?: boolean
    oldestSeq?: number | null
  }>(`/api/chats/${encodeURIComponent(chatId)}/messages?${params.toString()}`, {
    method: 'GET'
  })

  return {
    messages: Array.isArray(data.messages) ? mapServerMessages(data.messages) : [],
    hasMore: Boolean(data.hasMore),
    oldestSeq: typeof data.oldestSeq === 'number' ? data.oldestSeq : null
  }
}

export const chatRepo = {
  getMessages,
  setMessages,
  deleteMessages,
  clearMessages,
  allMessageKeys,
  commitConversation,
  fetchChatsPage,
  fetchChat,
  createServerChat,
  patchServerChat,
  deleteServerChat,
  clearServerChat,
  fetchMessagesPage
}
