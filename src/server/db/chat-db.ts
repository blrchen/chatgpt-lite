import crypto from 'node:crypto'
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite'
import type { ChatMessagePart } from '@/lib/types'
import type { AgentContextPolicy, N8nContextMessage } from '@/server/n8n/types'

import { getAllowedPersonaById } from '../personas/allowlist'
import { getDb, withTransaction } from './sqlite'

if (typeof window !== 'undefined') {
  throw new Error('src/server/db/chat-db.ts must only run on the server')
}

export type MessageStatus = 'pending' | 'completed' | 'failed' | 'unknown' | 'aborted'
export type MessageRole = 'user' | 'assistant'

export interface ServerChat {
  id: string
  personaId: string
  sessionId: string
  title: string
  pinned: boolean
  createdAt: string
  updatedAt: string
}

export interface ServerMessage {
  id: string
  chatId: string
  seq: number
  role: MessageRole
  parts: ChatMessagePart[]
  textContent: string
  clientRequestId: string | null
  replyToMessageId: string | null
  status: MessageStatus
  createdAt: string
}

export interface ChatsPage {
  chats: ServerChat[]
  nextCursor: string | null
  hasMore: boolean
}

export interface MessagesPage {
  messages: ServerMessage[]
  hasMore: boolean
  oldestSeq: number | null
}

const DEFAULT_CHATS_LIMIT = 30
const DEFAULT_MESSAGES_LIMIT = 50
const MAX_PAGE_LIMIT = 100
const BR_TAG_REGEX = /<br\s*\/?>/gi
const HTML_TAG_REGEX = /<[^>]*>/g
const WORD_SPLIT_REGEX = /\s+/

function clampLimit(limit: number | undefined, fallback: number): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) return fallback
  const intVal = Math.trunc(limit)
  if (intVal < 1) return 1
  if (intVal > MAX_PAGE_LIMIT) return MAX_PAGE_LIMIT
  return intVal
}

function asString(value: SQLOutputValue | undefined, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function mapChatRow(row: Record<string, SQLOutputValue>): ServerChat {
  return {
    id: asString(row.id),
    personaId: asString(row.persona_id),
    sessionId: asString(row.session_id),
    title: asString(row.title),
    pinned: Number(row.pinned) === 1,
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at)
  }
}

function parsePartsJson(partsJson: string): ChatMessagePart[] {
  try {
    const parsed: unknown = JSON.parse(partsJson)
    return Array.isArray(parsed) ? (parsed as ChatMessagePart[]) : []
  } catch {
    return []
  }
}

function mapMessageRow(row: Record<string, SQLOutputValue>): ServerMessage {
  const rawRole = asString(row.role)
  const role: MessageRole = rawRole === 'assistant' ? 'assistant' : 'user'
  const rawStatus = asString(row.status)
  const status: MessageStatus =
    rawStatus === 'pending' ||
    rawStatus === 'completed' ||
    rawStatus === 'failed' ||
    rawStatus === 'unknown' ||
    rawStatus === 'aborted'
      ? rawStatus
      : 'completed'

  return {
    id: asString(row.id),
    chatId: asString(row.chat_id),
    seq: Number(row.seq),
    role,
    parts: parsePartsJson(asString(row.parts_json, '[]')),
    textContent: asString(row.text_content),
    clientRequestId: typeof row.client_request_id === 'string' ? row.client_request_id : null,
    replyToMessageId: typeof row.reply_to_message_id === 'string' ? row.reply_to_message_id : null,
    status,
    createdAt: asString(row.created_at)
  }
}

function encodeCursor(updatedAt: string, id: string): string {
  return Buffer.from(`${updatedAt}|${id}`, 'utf8').toString('base64url')
}

function decodeCursor(cursor: string): { updatedAt: string; id: string } | null {
  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf8')
    const sepIndex = raw.indexOf('|')
    if (sepIndex <= 0 || sepIndex >= raw.length - 1) return null
    const updatedAt = raw.slice(0, sepIndex)
    const id = raw.slice(sepIndex + 1)
    if (!updatedAt || !id) return null
    return { updatedAt, id }
  } catch {
    return null
  }
}

function getChatDefaultTitle(personaId: string): string {
  const persona = getAllowedPersonaById(personaId)
  if (!persona || persona.isDefault) {
    return 'New Chat'
  }
  return persona.name
}

function deriveTitleFromText(text: string): string | null {
  const stripped = text.replace(BR_TAG_REGEX, ' ').replace(HTML_TAG_REGEX, '').trim()
  if (!stripped) return null
  return stripped.split(WORD_SPLIT_REGEX).slice(0, 4).join(' ').slice(0, 120)
}

export function listChatsPage(options: { cursor?: string; limit?: number } = {}): ChatsPage {
  const db = getDb()
  const limit = clampLimit(options.limit, DEFAULT_CHATS_LIMIT)
  const parsedCursor = options.cursor ? decodeCursor(options.cursor) : null

  if (!parsedCursor) {
    const pinnedRows = db
      .prepare(
        `SELECT id, persona_id, session_id, title, pinned, created_at, updated_at
         FROM chats
         WHERE pinned = 1
         ORDER BY updated_at DESC, id DESC`
      )
      .all()

    const recentRows = db
      .prepare(
        `SELECT id, persona_id, session_id, title, pinned, created_at, updated_at
         FROM chats
         WHERE pinned = 0
         ORDER BY updated_at DESC, id DESC
         LIMIT ?`
      )
      .all(limit + 1)

    const hasMore = recentRows.length > limit
    const recentSlice = hasMore ? recentRows.slice(0, limit) : recentRows
    const lastRecent = recentSlice.at(-1)
    const nextCursor =
      hasMore && lastRecent
        ? encodeCursor(asString(lastRecent.updated_at), asString(lastRecent.id))
        : null

    return {
      chats: [...pinnedRows.map(mapChatRow), ...recentSlice.map(mapChatRow)],
      nextCursor,
      hasMore
    }
  }

  const recentRows = db
    .prepare(
      `SELECT id, persona_id, session_id, title, pinned, created_at, updated_at
       FROM chats
       WHERE pinned = 0
         AND (updated_at < ? OR (updated_at = ? AND id < ?))
       ORDER BY updated_at DESC, id DESC
       LIMIT ?`
    )
    .all(parsedCursor.updatedAt, parsedCursor.updatedAt, parsedCursor.id, limit + 1)

  const hasMore = recentRows.length > limit
  const recentSlice = hasMore ? recentRows.slice(0, limit) : recentRows
  const lastRecent = recentSlice.at(-1)
  const nextCursor =
    hasMore && lastRecent
      ? encodeCursor(asString(lastRecent.updated_at), asString(lastRecent.id))
      : null

  return {
    chats: recentSlice.map(mapChatRow),
    nextCursor,
    hasMore
  }
}

export function getChatById(chatId: string): ServerChat | undefined {
  const db = getDb()
  const row = db
    .prepare(
      `SELECT id, persona_id, session_id, title, pinned, created_at, updated_at
       FROM chats
       WHERE id = ?`
    )
    .get(chatId)

  return row ? mapChatRow(row) : undefined
}

export function createChat(input: { personaId: string; title?: string }): ServerChat {
  const db = getDb()
  const now = new Date().toISOString()
  const id = crypto.randomUUID()
  const sessionId = crypto.randomUUID()
  const trimmedTitle = input.title?.trim()
  const title =
    trimmedTitle && trimmedTitle.length > 0
      ? trimmedTitle.slice(0, 200)
      : getChatDefaultTitle(input.personaId)

  db.prepare(
    `INSERT INTO chats (id, persona_id, session_id, title, pinned, created_at, updated_at)
     VALUES (?, ?, ?, ?, 0, ?, ?)`
  ).run(id, input.personaId, sessionId, title, now, now)

  return {
    id,
    personaId: input.personaId,
    sessionId,
    title,
    pinned: false,
    createdAt: now,
    updatedAt: now
  }
}

export function updateChat(
  chatId: string,
  updates: { title?: string; pinned?: boolean }
): ServerChat | undefined {
  return withTransaction((db) => {
    const existingRow = db
      .prepare(
        `SELECT id, persona_id, session_id, title, pinned, created_at, updated_at
         FROM chats
         WHERE id = ?`
      )
      .get(chatId)

    if (!existingRow) {
      return undefined
    }

    const existing = mapChatRow(existingRow)
    const nextTitle =
      updates.title !== undefined && updates.title.trim().length > 0
        ? updates.title.trim().slice(0, 200)
        : existing.title
    const nextPinned = updates.pinned !== undefined ? updates.pinned : existing.pinned
    const now = new Date().toISOString()

    db.prepare(
      `UPDATE chats
       SET title = ?, pinned = ?, updated_at = ?
       WHERE id = ?`
    ).run(nextTitle, nextPinned ? 1 : 0, now, chatId)

    return {
      ...existing,
      title: nextTitle,
      pinned: nextPinned,
      updatedAt: now
    }
  })
}

export function deleteChat(chatId: string): boolean {
  const db = getDb()
  const result = db.prepare('DELETE FROM chats WHERE id = ?').run(chatId)
  return Number(result.changes) > 0
}

export function clearChatMessages(chatId: string, resetTitle?: string): ServerChat | undefined {
  return withTransaction((db) => {
    const existingRow = db
      .prepare(
        `SELECT id, persona_id, session_id, title, pinned, created_at, updated_at
         FROM chats
         WHERE id = ?`
      )
      .get(chatId)

    if (!existingRow) {
      return undefined
    }

    const existing = mapChatRow(existingRow)
    const nextSessionId = crypto.randomUUID()
    const nextTitle =
      resetTitle && resetTitle.trim().length > 0
        ? resetTitle.trim().slice(0, 200)
        : getChatDefaultTitle(existing.personaId)
    const now = new Date().toISOString()

    db.prepare('DELETE FROM messages WHERE chat_id = ?').run(chatId)
    db.prepare(
      `UPDATE chats
       SET session_id = ?, title = ?, updated_at = ?
       WHERE id = ?`
    ).run(nextSessionId, nextTitle, now, chatId)

    return {
      ...existing,
      sessionId: nextSessionId,
      title: nextTitle,
      updatedAt: now
    }
  })
}

export function listMessagesPage(
  chatId: string,
  options: { beforeSeq?: number; limit?: number } = {}
): MessagesPage {
  const db = getDb()
  const limit = clampLimit(options.limit, DEFAULT_MESSAGES_LIMIT)
  const beforeSeq =
    typeof options.beforeSeq === 'number' && Number.isFinite(options.beforeSeq)
      ? Math.trunc(options.beforeSeq)
      : undefined

  const rows =
    beforeSeq !== undefined
      ? db
          .prepare(
            `SELECT id, chat_id, seq, role, parts_json, text_content, client_request_id, reply_to_message_id, status, created_at
             FROM messages
             WHERE chat_id = ? AND seq < ?
             ORDER BY seq DESC
             LIMIT ?`
          )
          .all(chatId, beforeSeq, limit + 1)
      : db
          .prepare(
            `SELECT id, chat_id, seq, role, parts_json, text_content, client_request_id, reply_to_message_id, status, created_at
             FROM messages
             WHERE chat_id = ?
             ORDER BY seq DESC
             LIMIT ?`
          )
          .all(chatId, limit + 1)

  const hasMore = rows.length > limit
  const slice = hasMore ? rows.slice(0, limit) : rows
  const ascending = slice.reverse().map(mapMessageRow)
  const oldestSeq = ascending.length > 0 ? ascending[0].seq : null

  return {
    messages: ascending,
    hasMore,
    oldestSeq
  }
}

export function getAssistantReplyForUserMessage(
  chatId: string,
  userMessageId: string
): ServerMessage | undefined {
  const db = getDb()
  const row = db
    .prepare(
      `SELECT id, chat_id, seq, role, parts_json, text_content, client_request_id, reply_to_message_id, status, created_at
       FROM messages
       WHERE chat_id = ? AND reply_to_message_id = ? AND role = 'assistant'
       LIMIT 1`
    )
    .get(chatId, userMessageId)

  return row ? mapMessageRow(row) : undefined
}

export function appendMessage(
  chatId: string,
  input: {
    role: MessageRole
    parts: ChatMessagePart[]
    textContent: string
    clientRequestId?: string
    status?: MessageStatus
    deriveTitleIfFirst?: boolean
  }
): { message: ServerMessage; chat: ServerChat; deduplicated: boolean } | undefined {
  return withTransaction((db) => {
    const chatRow = db
      .prepare(
        `SELECT id, persona_id, session_id, title, pinned, created_at, updated_at
         FROM chats
         WHERE id = ?`
      )
      .get(chatId)

    if (!chatRow) {
      return undefined
    }

    const chat = mapChatRow(chatRow)
    const clientRequestId = input.clientRequestId?.trim() || null

    if (clientRequestId) {
      const existingRow = db
        .prepare(
          `SELECT id, chat_id, seq, role, parts_json, text_content, client_request_id, reply_to_message_id, status, created_at
           FROM messages
           WHERE chat_id = ? AND client_request_id = ?`
        )
        .get(chatId, clientRequestId)

      if (existingRow) {
        return {
          message: mapMessageRow(existingRow),
          chat,
          deduplicated: true
        }
      }
    }

    const maxSeqRow = db
      .prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM messages WHERE chat_id = ?')
      .get(chatId)
    const currentMaxSeq = Number(maxSeqRow?.max_seq ?? 0)
    const nextSeq = currentMaxSeq + 1
    const messageId = crypto.randomUUID()
    const now = new Date().toISOString()
    const status: MessageStatus = input.status ?? 'completed'
    const partsJson = JSON.stringify(input.parts)

    db.prepare(
      `INSERT INTO messages (id, chat_id, seq, role, parts_json, text_content, client_request_id, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      messageId,
      chatId,
      nextSeq,
      input.role,
      partsJson,
      input.textContent,
      clientRequestId,
      status,
      now
    )

    let nextTitle = chat.title
    if (input.deriveTitleIfFirst && currentMaxSeq === 0 && input.role === 'user') {
      const derived = deriveTitleFromText(input.textContent)
      if (derived) {
        nextTitle = derived
      }
    }

    db.prepare(
      `UPDATE chats
       SET title = ?, updated_at = ?
       WHERE id = ?`
    ).run(nextTitle, now, chatId)

    return {
      message: {
        id: messageId,
        chatId,
        seq: nextSeq,
        role: input.role,
        parts: input.parts,
        textContent: input.textContent,
        clientRequestId,
        replyToMessageId: null,
        status,
        createdAt: now
      },
      chat: {
        ...chat,
        title: nextTitle,
        updatedAt: now
      },
      deduplicated: false
    }
  })
}

function loadContextMessagesInTx(
  db: DatabaseSync,
  chatId: string,
  policy: AgentContextPolicy,
  beforeSeq?: number
): N8nContextMessage[] {
  if (policy.mode !== 'recent_turns') {
    return []
  }

  const maxMessages = policy.maxTurns * 2
  const rows =
    typeof beforeSeq === 'number'
      ? db
          .prepare(
            `SELECT role, text_content
             FROM messages
             WHERE chat_id = ? AND seq < ? AND status = 'completed'
             ORDER BY seq DESC
             LIMIT ?`
          )
          .all(chatId, beforeSeq, maxMessages)
      : db
          .prepare(
            `SELECT role, text_content
             FROM messages
             WHERE chat_id = ? AND status = 'completed'
             ORDER BY seq DESC
             LIMIT ?`
          )
          .all(chatId, maxMessages)

  const selected: N8nContextMessage[] = []
  let totalChars = 0

  for (const row of rows) {
    const rawRole = asString(row.role)
    const role: 'user' | 'assistant' = rawRole === 'assistant' ? 'assistant' : 'user'
    const text = asString(row.text_content).trim()
    if (!text) continue

    if (totalChars + text.length > policy.maxChars) {
      break
    }

    selected.unshift({ role, text })
    totalChars += text.length
  }

  return selected
}

export type BeginChatTurnResult =
  | { kind: 'not_found' }
  | { kind: 'persona_mismatch' }
  | { kind: 'in_progress' }
  | { kind: 'blocked_unknown'; status: 'unknown' | 'aborted' }
  | {
      kind: 'replay_saved'
      chat: ServerChat
      userMessage: ServerMessage
      assistantMessage: ServerMessage
    }
  | {
      kind: 'proceed'
      chat: ServerChat
      userMessage: ServerMessage
      contextMessages: N8nContextMessage[]
      reusedUserMessage: boolean
    }

export function beginChatTurn(input: {
  chatId: string
  expectedPersonaId?: string
  clientRequestId: string
  parts: ChatMessagePart[]
  textContent: string
  idempotencyVerified: boolean
  contextPolicy: AgentContextPolicy
}): BeginChatTurnResult {
  return withTransaction((db) => {
    const chatRow = db
      .prepare(
        `SELECT id, persona_id, session_id, title, pinned, created_at, updated_at
         FROM chats
         WHERE id = ?`
      )
      .get(input.chatId)

    if (!chatRow) {
      return { kind: 'not_found' }
    }

    const chat = mapChatRow(chatRow)
    if (input.expectedPersonaId && input.expectedPersonaId !== chat.personaId) {
      return { kind: 'persona_mismatch' }
    }

    const clientRequestId = input.clientRequestId.trim()
    const existingRow = db
      .prepare(
        `SELECT id, chat_id, seq, role, parts_json, text_content, client_request_id, reply_to_message_id, status, created_at
         FROM messages
         WHERE chat_id = ? AND client_request_id = ?`
      )
      .get(input.chatId, clientRequestId)

    if (existingRow) {
      const existing = mapMessageRow(existingRow)
      if (existing.role !== 'user') {
        return { kind: 'blocked_unknown', status: 'unknown' }
      }

      if (existing.status === 'completed') {
        const assistantRow = db
          .prepare(
            `SELECT id, chat_id, seq, role, parts_json, text_content, client_request_id, reply_to_message_id, status, created_at
             FROM messages
             WHERE chat_id = ? AND reply_to_message_id = ? AND role = 'assistant'
             LIMIT 1`
          )
          .get(input.chatId, existing.id)

        if (assistantRow) {
          return {
            kind: 'replay_saved',
            chat,
            userMessage: existing,
            assistantMessage: mapMessageRow(assistantRow)
          }
        }

        return { kind: 'blocked_unknown', status: 'unknown' }
      }

      if (existing.status === 'pending') {
        return { kind: 'in_progress' }
      }

      if (existing.status === 'unknown' || existing.status === 'aborted') {
        if (!input.idempotencyVerified) {
          return { kind: 'blocked_unknown', status: existing.status }
        }
      }

      const existingLinkedAssistant = db
        .prepare(
          `SELECT id
           FROM messages
           WHERE chat_id = ? AND reply_to_message_id = ? AND role = 'assistant'
           LIMIT 1`
        )
        .get(input.chatId, existing.id)

      if (existingLinkedAssistant) {
        return { kind: 'blocked_unknown', status: 'unknown' }
      }

      // Either 'failed' (confirmed pre-execution failure) or 'unknown'/'aborted' with idempotencyVerified === true
      const now = new Date().toISOString()
      db.prepare(
        `UPDATE messages SET status = 'pending' WHERE id = ? AND chat_id = ? AND role = 'user'`
      ).run(existing.id, input.chatId)
      db.prepare(`UPDATE chats SET updated_at = ? WHERE id = ?`).run(now, input.chatId)

      const contextMessages = loadContextMessagesInTx(
        db,
        input.chatId,
        input.contextPolicy,
        existing.seq
      )

      return {
        kind: 'proceed',
        chat: { ...chat, updatedAt: now },
        userMessage: { ...existing, status: 'pending' },
        contextMessages,
        reusedUserMessage: true
      }
    }

    const contextMessages = loadContextMessagesInTx(db, input.chatId, input.contextPolicy)

    const maxSeqRow = db
      .prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM messages WHERE chat_id = ?')
      .get(input.chatId)
    const currentMaxSeq = Number(maxSeqRow?.max_seq ?? 0)
    const nextSeq = currentMaxSeq + 1
    const messageId = crypto.randomUUID()
    const now = new Date().toISOString()
    const partsJson = JSON.stringify(input.parts)

    db.prepare(
      `INSERT INTO messages (id, chat_id, seq, role, parts_json, text_content, client_request_id, status, created_at)
       VALUES (?, ?, ?, 'user', ?, ?, ?, 'pending', ?)`
    ).run(messageId, input.chatId, nextSeq, partsJson, input.textContent, clientRequestId, now)

    let nextTitle = chat.title
    if (currentMaxSeq === 0) {
      const derived = deriveTitleFromText(input.textContent)
      if (derived) {
        nextTitle = derived
      }
    }

    db.prepare(
      `UPDATE chats
       SET title = ?, updated_at = ?
       WHERE id = ?`
    ).run(nextTitle, now, input.chatId)

    return {
      kind: 'proceed',
      chat: {
        ...chat,
        title: nextTitle,
        updatedAt: now
      },
      userMessage: {
        id: messageId,
        chatId: input.chatId,
        seq: nextSeq,
        role: 'user',
        parts: input.parts,
        textContent: input.textContent,
        clientRequestId,
        replyToMessageId: null,
        status: 'pending',
        createdAt: now
      },
      contextMessages,
      reusedUserMessage: false
    }
  })
}

export type CompleteChatTurnResult =
  | { committed: false; reason: 'session_changed' }
  | { committed: false; reason: 'already_completed'; assistantMessage?: ServerMessage }
  | { committed: false; reason: 'not_pending' }
  | { committed: true; assistantMessage: ServerMessage; chat: ServerChat }

export function completeChatTurnIfSessionMatches(input: {
  chatId: string
  expectedSessionId: string
  userMessageId: string
  assistantParts: ChatMessagePart[]
  assistantTextContent: string
}): CompleteChatTurnResult {
  return withTransaction((db) => {
    const chatRow = db
      .prepare(
        `SELECT id, persona_id, session_id, title, pinned, created_at, updated_at
         FROM chats
         WHERE id = ?`
      )
      .get(input.chatId)

    if (!chatRow) {
      return { committed: false, reason: 'session_changed' }
    }

    const chat = mapChatRow(chatRow)
    if (chat.sessionId !== input.expectedSessionId) {
      return { committed: false, reason: 'session_changed' }
    }

    const userRow = db
      .prepare('SELECT id, role, status FROM messages WHERE id = ? AND chat_id = ?')
      .get(input.userMessageId, input.chatId)

    if (!userRow || asString(userRow.role) !== 'user') {
      return { committed: false, reason: 'session_changed' }
    }

    const existingAssistantRow = db
      .prepare(
        `SELECT id, chat_id, seq, role, parts_json, text_content, client_request_id, reply_to_message_id, status, created_at
         FROM messages
         WHERE chat_id = ? AND reply_to_message_id = ? AND role = 'assistant'
         LIMIT 1`
      )
      .get(input.chatId, input.userMessageId)

    const userStatus = asString(userRow.status)
    if (existingAssistantRow || userStatus === 'completed') {
      return {
        committed: false,
        reason: 'already_completed',
        ...(existingAssistantRow ? { assistantMessage: mapMessageRow(existingAssistantRow) } : {})
      }
    }

    if (userStatus !== 'pending') {
      return { committed: false, reason: 'not_pending' }
    }

    const now = new Date().toISOString()
    const updateResult = db
      .prepare(
        `UPDATE messages
         SET status = 'completed'
         WHERE id = ? AND chat_id = ? AND role = 'user' AND status = 'pending'`
      )
      .run(input.userMessageId, input.chatId)

    if (Number(updateResult.changes) !== 1) {
      return { committed: false, reason: 'not_pending' }
    }

    const maxSeqRow = db
      .prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM messages WHERE chat_id = ?')
      .get(input.chatId)
    const nextSeq = Number(maxSeqRow?.max_seq ?? 0) + 1
    const assistantId = crypto.randomUUID()
    const partsJson = JSON.stringify(input.assistantParts)

    db.prepare(
      `INSERT INTO messages (
         id, chat_id, seq, role, parts_json, text_content,
         client_request_id, reply_to_message_id, status, created_at
       )
       VALUES (?, ?, ?, 'assistant', ?, ?, NULL, ?, 'completed', ?)`
    ).run(
      assistantId,
      input.chatId,
      nextSeq,
      partsJson,
      input.assistantTextContent,
      input.userMessageId,
      now
    )

    db.prepare(`UPDATE chats SET updated_at = ? WHERE id = ?`).run(now, input.chatId)

    return {
      committed: true,
      assistantMessage: {
        id: assistantId,
        chatId: input.chatId,
        seq: nextSeq,
        role: 'assistant',
        parts: input.assistantParts,
        textContent: input.assistantTextContent,
        clientRequestId: null,
        replyToMessageId: input.userMessageId,
        status: 'completed',
        createdAt: now
      },
      chat: {
        ...chat,
        updatedAt: now
      }
    }
  })
}

export function updateUserMessageStatusIfSessionMatches(input: {
  chatId: string
  expectedSessionId: string
  userMessageId: string
  status: 'failed' | 'unknown' | 'aborted'
}): boolean {
  return withTransaction((db) => {
    const chatRow = db
      .prepare('SELECT session_id FROM chats WHERE id = ?')
      .get(input.chatId)

    if (!chatRow || asString(chatRow.session_id) !== input.expectedSessionId) {
      return false
    }

    const result = db
      .prepare(
        `UPDATE messages
         SET status = ?
         WHERE id = ? AND chat_id = ? AND role = 'user' AND status = 'pending'`
      )
      .run(input.status, input.userMessageId, input.chatId)

    return Number(result.changes) > 0
  })
}
