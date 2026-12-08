import { cacheKeysWithPrefix, cacheRemove } from '@/lib/cache'
import { EMPTY_MESSAGES, getChatFallbackTitle } from '@/lib/chat-utils'
import { AppError } from '@/lib/errors'
import type { Chat, ChatMessage, Persona } from '@/lib/types'
import { usePersonaStore } from '@/store/persona-store'
import { toast } from 'sonner'
import { create } from 'zustand'
import { subscribeWithSelector } from 'zustand/middleware'

import {
  deriveTitleFromMessages,
  resolveCurrentId,
  sortChatsByPinnedThenRecent,
  truncateToWords
} from './chat-helpers'
import {
  chatRepo,
  type CommitConversationOptions as RepoCommitConversationOptions
} from './chat-repository'

// --- Legacy Checkpoint 1 localStorage cleanup ---

const LEGACY_STORAGE_KEYS = ['chatList', 'chatCurrentID', 'persona-store']
const LEGACY_MESSAGE_PREFIX = 'ms_'

function clearLegacyChatStorage(): void {
  if (typeof window === 'undefined') return
  for (const key of LEGACY_STORAGE_KEYS) {
    cacheRemove(key)
  }
  for (const key of cacheKeysWithPrefix(LEGACY_MESSAGE_PREFIX)) {
    cacheRemove(key)
  }
}

// --- Utility functions ---

export interface MessagePaginationState {
  hasMore: boolean
  oldestSeq: number | null
  loaded: boolean
}

type ChatStateUpdater = (updater: (state: ChatState) => ChatState | Partial<ChatState>) => void

function updateChatField(set: ChatStateUpdater, chatId: string, updates: Partial<Chat>): void {
  set((state) => {
    const nextList = state.chatList.map((chat) =>
      chat.id === chatId ? { ...chat, ...updates } : chat
    )
    if (nextList.every((chat, index) => chat === state.chatList[index])) {
      return state
    }
    const chatList = sortChatsByPinnedThenRecent(nextList)
    const currentChatId = resolveCurrentId(chatList, state.currentChatId)
    return { chatList, currentChatId }
  })
}

function mergeUniqueChats(existing: Chat[], incoming: Chat[]): Chat[] {
  const byId = new Map<string, Chat>()
  for (const chat of existing) {
    byId.set(chat.id, chat)
  }
  for (const chat of incoming) {
    byId.set(chat.id, chat)
  }
  return sortChatsByPinnedThenRecent(Array.from(byId.values()))
}

type ConversationMetaInput = {
  existingChat: Chat
  normalizedMessages: ChatMessage[]
  previousCount: number
  updateMeta: boolean
  resetTitle: boolean
  personaName?: string
}

function getActivityTimestamp(normalizedMessages: ChatMessage[], previousCount: number): string {
  const now = new Date().toISOString()
  const latestTimestamp = normalizedMessages.at(-1)?.createdAt?.toISOString() ?? now
  return normalizedMessages.length > previousCount ? now : latestTimestamp
}

function deriveConversationTitleIfNeeded(
  existingChat: Chat,
  normalizedMessages: ChatMessage[],
  previousCount: number
): string | undefined {
  const isFirstMessage = previousCount === 0 && normalizedMessages.length > 0
  if (!isFirstMessage) {
    return undefined
  }

  const fallbackTitle = existingChat.title || 'New Chat'
  return deriveTitleFromMessages(normalizedMessages, fallbackTitle)
}

function deriveConversationMetaUpdates({
  existingChat,
  normalizedMessages,
  previousCount,
  updateMeta,
  resetTitle,
  personaName
}: ConversationMetaInput): Partial<Chat> {
  const updates: Partial<Chat> = {}

  if (updateMeta) {
    updates.updatedAt = getActivityTimestamp(normalizedMessages, previousCount)

    const derivedTitle = deriveConversationTitleIfNeeded(
      existingChat,
      normalizedMessages,
      previousCount
    )
    if (derivedTitle) {
      updates.title = derivedTitle
    }
  }

  if (resetTitle) {
    updates.title = getChatFallbackTitle(existingChat.personaId, personaName)
  }

  return updates
}

// --- Store ---

interface ChatState {
  chatList: Chat[]
  currentChatId: string | undefined
  isChatHydrated: boolean
  hasMoreChats: boolean
  nextChatsCursor: string | null
  isLoadingMoreChats: boolean
  messagePaginationByChatId: Record<string, MessagePaginationState>
  isLoadingOlderMessagesByChatId: Record<string, boolean>
  messagesRevisionByChatId: Record<string, number>

  hydrate: () => Promise<void>
  loadMoreChats: () => Promise<void>
  ensureMessagesLoaded: (chatId: string) => Promise<ChatMessage[]>
  syncMessagesFromServer: (chatId: string) => Promise<ChatMessage[]>
  loadOlderMessages: (chatId: string) => Promise<ChatMessage[]>
  getChatById: (id?: string | null) => Chat | undefined
  getMessagesForChat: (id?: string | null) => ChatMessage[]
  commitConversation: (
    chatId: string,
    messages: ChatMessage[],
    options?: CommitConversationOptions
  ) => { normalized: ChatMessage[]; previousCount: number }
  onChangeChat: (chat: Chat) => Promise<void>
  onCreateChat: (persona: Persona, firstMessage?: string) => Promise<Chat | undefined>
  onCreateDefaultChat: (firstMessage?: string) => Promise<Chat | undefined>
  onDeleteChat: (chat: Chat) => Promise<void>
  updateChatTitle: (chatId: string, title: string) => Promise<void>
  updateChatPinned: (chatId: string, pinned: boolean) => Promise<void>
  clearChatHistory: (chatId: string) => Promise<Chat | undefined>
}

type CommitConversationOptions = RepoCommitConversationOptions & {
  updateMeta?: boolean
  resetTitle?: boolean
  personaName?: string
}

// --- Selectors ---
export const selectCurrentChatId = (s: ChatState) => s.currentChatId
export const selectChatList = (s: ChatState) => s.chatList
export const selectIsChatHydrated = (s: ChatState) => s.isChatHydrated
export const selectHasMoreChats = (s: ChatState) => s.hasMoreChats
export const selectIsLoadingMoreChats = (s: ChatState) => s.isLoadingMoreChats
export const selectLoadMoreChats = (s: ChatState) => s.loadMoreChats
export const selectHydrate = (s: ChatState) => s.hydrate
export const selectGetChatById = (s: ChatState) => s.getChatById
export const selectGetMessagesForChat = (s: ChatState) => s.getMessagesForChat
export const selectCommitConversation = (s: ChatState) => s.commitConversation
export const selectOnChangeChat = (s: ChatState) => s.onChangeChat
export const selectOnCreateChat = (s: ChatState) => s.onCreateChat
export const selectOnCreateDefaultChat = (s: ChatState) => s.onCreateDefaultChat
export const selectOnDeleteChat = (s: ChatState) => s.onDeleteChat
export const selectUpdateChatTitle = (s: ChatState) => s.updateChatTitle
export const selectUpdateChatPinned = (s: ChatState) => s.updateChatPinned
export const selectClearChatHistory = (s: ChatState) => s.clearChatHistory
export const selectLoadOlderMessages = (s: ChatState) => s.loadOlderMessages
export const selectMessagePaginationByChatId = (s: ChatState) => s.messagePaginationByChatId
export const selectIsLoadingOlderMessagesByChatId = (s: ChatState) =>
  s.isLoadingOlderMessagesByChatId
export const selectMessagesRevisionByChatId = (s: ChatState) => s.messagesRevisionByChatId

let hydrationPromise: Promise<void> | null = null
const pendingMessagesLoadByChatId = new Map<string, Promise<ChatMessage[]>>()

export const useChatStore = create<ChatState>()(
  subscribeWithSelector((set, get) => ({
    chatList: [],
    currentChatId: undefined,
    isChatHydrated: false,
    hasMoreChats: false,
    nextChatsCursor: null,
    isLoadingMoreChats: false,
    messagePaginationByChatId: {},
    isLoadingOlderMessagesByChatId: {},
    messagesRevisionByChatId: {},

    hydrate: async () => {
      if (get().isChatHydrated) return
      if (hydrationPromise) return hydrationPromise

      if (typeof window === 'undefined') {
        set({ isChatHydrated: true })
        return
      }

      hydrationPromise = (async () => {
        try {
          clearLegacyChatStorage()

          const [, page] = await Promise.all([
            usePersonaStore.getState().hydratePersonas(),
            chatRepo.fetchChatsPage(undefined, 30)
          ])

          const chatList = sortChatsByPinnedThenRecent(page.chats)
          const firstChatId = chatList[0]?.id

          if (firstChatId) {
            const msgPage = await chatRepo.fetchMessagesPage(firstChatId, undefined, 50)
            chatRepo.setMessages(firstChatId, msgPage.messages)
            set((state) => ({
              chatList,
              currentChatId: firstChatId,
              hasMoreChats: page.hasMore,
              nextChatsCursor: page.nextCursor,
              isChatHydrated: true,
              messagePaginationByChatId: {
                ...state.messagePaginationByChatId,
                [firstChatId]: {
                  hasMore: msgPage.hasMore,
                  oldestSeq: msgPage.oldestSeq,
                  loaded: true
                }
              },
              messagesRevisionByChatId: {
                ...state.messagesRevisionByChatId,
                [firstChatId]: (state.messagesRevisionByChatId[firstChatId] ?? 0) + 1
              }
            }))
          } else {
            set({
              chatList: [],
              currentChatId: undefined,
              hasMoreChats: false,
              nextChatsCursor: null,
              isChatHydrated: true
            })
          }
        } catch (error) {
          AppError.warn('store', 'storage_error', 'Failed to hydrate chats from server', error)
          toast.error('Failed to load saved chats. Please refresh or sign in again.')
          chatRepo.clearMessages()
          set({
            chatList: [],
            currentChatId: undefined,
            hasMoreChats: false,
            nextChatsCursor: null,
            isChatHydrated: true
          })
        } finally {
          hydrationPromise = null
        }
      })()

      return hydrationPromise
    },

    loadMoreChats: async () => {
      const { hasMoreChats, nextChatsCursor, isLoadingMoreChats } = get()
      if (!hasMoreChats || !nextChatsCursor || isLoadingMoreChats) return

      set({ isLoadingMoreChats: true })
      try {
        const page = await chatRepo.fetchChatsPage(nextChatsCursor, 30)
        set((state) => ({
          chatList: mergeUniqueChats(state.chatList, page.chats),
          hasMoreChats: page.hasMore,
          nextChatsCursor: page.nextCursor,
          isLoadingMoreChats: false
        }))
      } catch (error) {
        AppError.warn('store', 'storage_error', 'Failed to load more chats', error)
        toast.error('Failed to load more conversations.')
        set({ isLoadingMoreChats: false })
      }
    },

    ensureMessagesLoaded: async (chatId) => {
      const pagination = get().messagePaginationByChatId[chatId]
      if (pagination?.loaded) {
        return chatRepo.getMessages(chatId) ?? EMPTY_MESSAGES
      }

      const existingPromise = pendingMessagesLoadByChatId.get(chatId)
      if (existingPromise) {
        return existingPromise
      }

      const promise = (async () => {
        try {
          const msgPage = await chatRepo.fetchMessagesPage(chatId, undefined, 50)
          chatRepo.setMessages(chatId, msgPage.messages)
          set((state) => ({
            messagePaginationByChatId: {
              ...state.messagePaginationByChatId,
              [chatId]: {
                hasMore: msgPage.hasMore,
                oldestSeq: msgPage.oldestSeq,
                loaded: true
              }
            },
            messagesRevisionByChatId: {
              ...state.messagesRevisionByChatId,
              [chatId]: (state.messagesRevisionByChatId[chatId] ?? 0) + 1
            }
          }))
          return msgPage.messages
        } catch (error) {
          AppError.warn('store', 'storage_error', 'Failed to load chat messages', error)
          toast.error('Failed to load messages for this conversation.')
          return chatRepo.getMessages(chatId) ?? EMPTY_MESSAGES
        } finally {
          pendingMessagesLoadByChatId.delete(chatId)
        }
      })()

      pendingMessagesLoadByChatId.set(chatId, promise)
      return promise
    },

    syncMessagesFromServer: async (chatId) => {
      try {
        const prevSessionId = get().chatList.find((c) => c.id === chatId)?.sessionId
        const [updatedChat, msgPage] = await Promise.all([
          chatRepo.fetchChat(chatId),
          chatRepo.fetchMessagesPage(chatId, undefined, 50)
        ])

        const sessionMatches =
          prevSessionId !== undefined && prevSessionId === updatedChat.sessionId
        const cachedMessages = sessionMatches
          ? (chatRepo.getMessages(chatId) ?? EMPTY_MESSAGES)
          : EMPTY_MESSAGES
        const latestFirstSeq = msgPage.messages[0]?.seq
        const preservedOlder =
          sessionMatches && typeof latestFirstSeq === 'number'
            ? cachedMessages.filter(
                (msg) => typeof msg.seq === 'number' && msg.seq < latestFirstSeq
              )
            : []

        const combined = [...preservedOlder, ...msgPage.messages]
        chatRepo.setMessages(chatId, combined)

        const oldestSeq = combined.find((m) => typeof m.seq === 'number')?.seq ?? msgPage.oldestSeq
        const hasMore = preservedOlder.length > 0 ? (get().messagePaginationByChatId[chatId]?.hasMore ?? msgPage.hasMore) : msgPage.hasMore

        set((state) => ({
          chatList: mergeUniqueChats(state.chatList, [updatedChat]),
          messagePaginationByChatId: {
            ...state.messagePaginationByChatId,
            [chatId]: {
              hasMore,
              oldestSeq,
              loaded: true
            }
          },
          messagesRevisionByChatId: {
            ...state.messagesRevisionByChatId,
            [chatId]: (state.messagesRevisionByChatId[chatId] ?? 0) + 1
          }
        }))
        return combined
      } catch (error) {
        AppError.warn('store', 'storage_error', 'Failed to sync messages from server', error)
        return chatRepo.getMessages(chatId) ?? EMPTY_MESSAGES
      }
    },

    loadOlderMessages: async (chatId) => {
      const pagination = get().messagePaginationByChatId[chatId]
      const isLoading = get().isLoadingOlderMessagesByChatId[chatId]
      if (!pagination?.hasMore || pagination.oldestSeq === null || isLoading) {
        return chatRepo.getMessages(chatId) ?? EMPTY_MESSAGES
      }

      set((state) => ({
        isLoadingOlderMessagesByChatId: {
          ...state.isLoadingOlderMessagesByChatId,
          [chatId]: true
        }
      }))

      try {
        const olderPage = await chatRepo.fetchMessagesPage(chatId, pagination.oldestSeq, 50)
        const currentMessages = chatRepo.getMessages(chatId) ?? EMPTY_MESSAGES
        const existingIds = new Set(currentMessages.map((m) => m.id))
        const uniqueOlder = olderPage.messages.filter((m) => !existingIds.has(m.id))
        const merged = [...uniqueOlder, ...currentMessages]
        chatRepo.setMessages(chatId, merged)

        set((state) => ({
          isLoadingOlderMessagesByChatId: {
            ...state.isLoadingOlderMessagesByChatId,
            [chatId]: false
          },
          messagePaginationByChatId: {
            ...state.messagePaginationByChatId,
            [chatId]: {
              hasMore: olderPage.hasMore,
              oldestSeq: olderPage.oldestSeq ?? pagination.oldestSeq,
              loaded: true
            }
          },
          messagesRevisionByChatId: {
            ...state.messagesRevisionByChatId,
            [chatId]: (state.messagesRevisionByChatId[chatId] ?? 0) + 1
          }
        }))
        return merged
      } catch (error) {
        AppError.warn('store', 'storage_error', 'Failed to load older messages', error)
        toast.error('Failed to load earlier messages.')
        set((state) => ({
          isLoadingOlderMessagesByChatId: {
            ...state.isLoadingOlderMessagesByChatId,
            [chatId]: false
          }
        }))
        return chatRepo.getMessages(chatId) ?? EMPTY_MESSAGES
      }
    },

    getChatById: (id) => {
      const state = get()
      const targetId = id ?? state.currentChatId
      if (!targetId) return undefined
      return state.chatList.find((chat) => chat.id === targetId)
    },

    getMessagesForChat: (id) => {
      const targetId = id ?? get().currentChatId
      if (!targetId) return EMPTY_MESSAGES
      return chatRepo.getMessages(targetId) ?? EMPTY_MESSAGES
    },

    commitConversation: (chatId, messages, options = {}) => {
      const { persist = false, updateMeta = false, resetTitle = false, personaName } = options
      const { normalized, previousCount } = chatRepo.commitConversation(chatId, messages, {
        persist
      })

      if (updateMeta || resetTitle) {
        const existingChat = get().chatList.find((chat) => chat.id === chatId)
        if (existingChat) {
          const updates = deriveConversationMetaUpdates({
            existingChat,
            normalizedMessages: normalized,
            previousCount,
            updateMeta,
            resetTitle,
            personaName
          })

          if (updates.updatedAt != null || updates.title != null) {
            updateChatField(set, chatId, updates)
          }
        }
      }

      return { normalized, previousCount }
    },

    onChangeChat: async (chat) => {
      set((state) => {
        if (state.chatList.some((c) => c.id === chat.id)) {
          if (state.currentChatId === chat.id) {
            return state
          }
          return { currentChatId: chat.id }
        }

        return {
          chatList: sortChatsByPinnedThenRecent([chat, ...state.chatList]),
          currentChatId: chat.id
        }
      })

      await get().ensureMessagesLoaded(chat.id)
    },

    onCreateChat: async (persona, firstMessage) => {
      try {
        const quickTitle = firstMessage?.trim() ? truncateToWords(firstMessage.trim(), 4) : undefined
        const createdChat = await chatRepo.createServerChat({
          personaId: persona.id,
          title: quickTitle
        })

        chatRepo.setMessages(createdChat.id, [])
        set((state) => ({
          chatList: sortChatsByPinnedThenRecent([createdChat, ...state.chatList]),
          currentChatId: createdChat.id,
          messagePaginationByChatId: {
            ...state.messagePaginationByChatId,
            [createdChat.id]: {
              hasMore: false,
              oldestSeq: null,
              loaded: true
            }
          },
          messagesRevisionByChatId: {
            ...state.messagesRevisionByChatId,
            [createdChat.id]: (state.messagesRevisionByChatId[createdChat.id] ?? 0) + 1
          }
        }))
        return createdChat
      } catch (error) {
        AppError.warn('store', 'storage_error', 'Failed to create chat', error)
        toast.error('Failed to create conversation.')
        return undefined
      }
    },

    onCreateDefaultChat: async (firstMessage) => {
      const defaultPersona = usePersonaStore.getState().getDefaultPersona()
      return get().onCreateChat(defaultPersona, firstMessage)
    },

    onDeleteChat: async (chat) => {
      try {
        await chatRepo.deleteServerChat(chat.id)
      } catch (error) {
        AppError.warn('store', 'storage_error', 'Failed to delete chat', error)
        toast.error('Failed to delete conversation.')
        return
      }

      chatRepo.deleteMessages(chat.id)

      let nextSelectedChatId: string | undefined
      set((state) => {
        const filtered = state.chatList.filter((c) => c.id !== chat.id)
        const chatList = sortChatsByPinnedThenRecent(filtered)
        const requestedCurrentId = state.currentChatId === chat.id ? undefined : state.currentChatId
        const currentChatId = resolveCurrentId(chatList, requestedCurrentId)
        nextSelectedChatId = currentChatId

        const nextPagination = { ...state.messagePaginationByChatId }
        delete nextPagination[chat.id]

        return {
          chatList,
          currentChatId,
          messagePaginationByChatId: nextPagination
        }
      })

      if (nextSelectedChatId) {
        await get().ensureMessagesLoaded(nextSelectedChatId)
      }
    },

    updateChatTitle: async (chatId, title) => {
      const trimmed = title.trim()
      if (!trimmed) return

      try {
        const updated = await chatRepo.patchServerChat(chatId, { title: trimmed })
        updateChatField(set, chatId, {
          title: updated.title,
          updatedAt: updated.updatedAt
        })
      } catch (error) {
        AppError.warn('store', 'storage_error', 'Failed to rename chat', error)
        toast.error('Failed to rename conversation.')
      }
    },

    updateChatPinned: async (chatId, pinned) => {
      try {
        const updated = await chatRepo.patchServerChat(chatId, { pinned })
        updateChatField(set, chatId, {
          pinned: updated.pinned,
          updatedAt: updated.updatedAt
        })
      } catch (error) {
        AppError.warn('store', 'storage_error', 'Failed to update pin state', error)
        toast.error('Failed to update pin state.')
      }
    },

    clearChatHistory: async (chatId) => {
      try {
        const updatedChat = await chatRepo.clearServerChat(chatId)
        chatRepo.deleteMessages(chatId)

        set((state) => ({
          chatList: mergeUniqueChats(state.chatList, [updatedChat]),
          messagePaginationByChatId: {
            ...state.messagePaginationByChatId,
            [chatId]: {
              hasMore: false,
              oldestSeq: null,
              loaded: true
            }
          },
          messagesRevisionByChatId: {
            ...state.messagesRevisionByChatId,
            [chatId]: (state.messagesRevisionByChatId[chatId] ?? 0) + 1
          }
        }))

        return updatedChat
      } catch (error) {
        AppError.warn('store', 'storage_error', 'Failed to clear chat history', error)
        toast.error('Failed to clear conversation history.')
        return undefined
      }
    }
  }))
)
