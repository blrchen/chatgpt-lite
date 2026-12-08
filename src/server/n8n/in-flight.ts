if (typeof window !== 'undefined') {
  throw new Error('src/server/n8n/in-flight.ts must only run on the server')
}

export type InFlightCancelReason = 'session_cleared' | null

interface InFlightEntry {
  sessionId: string
  controller: AbortController
  cancelReason: InFlightCancelReason
}

const globalForInFlight = globalThis as typeof globalThis & {
  __n8nInFlightByChatId?: Map<string, Set<InFlightEntry>>
}

function getRegistry(): Map<string, Set<InFlightEntry>> {
  if (!globalForInFlight.__n8nInFlightByChatId) {
    globalForInFlight.__n8nInFlightByChatId = new Map<string, Set<InFlightEntry>>()
  }
  return globalForInFlight.__n8nInFlightByChatId
}

export interface InFlightHandle {
  signal: AbortSignal
  getCancelReason: () => InFlightCancelReason
  cleanup: () => void
}

export function registerInFlightRequest(chatId: string, sessionId: string): InFlightHandle {
  const registry = getRegistry()
  let set = registry.get(chatId)
  if (!set) {
    set = new Set<InFlightEntry>()
    registry.set(chatId, set)
  }

  const entry: InFlightEntry = {
    sessionId,
    controller: new AbortController(),
    cancelReason: null
  }
  set.add(entry)

  let cleaned = false
  return {
    signal: entry.controller.signal,
    getCancelReason: () => entry.cancelReason,
    cleanup: () => {
      if (cleaned) return
      cleaned = true
      const currentSet = registry.get(chatId)
      if (!currentSet) return
      currentSet.delete(entry)
      if (currentSet.size === 0) {
        registry.delete(chatId)
      }
    }
  }
}

export function abortInFlightForChat(chatId: string): number {
  const registry = getRegistry()
  const set = registry.get(chatId)
  if (!set || set.size === 0) {
    return 0
  }

  let abortedCount = 0
  for (const entry of set) {
    entry.cancelReason = 'session_cleared'
    if (!entry.controller.signal.aborted) {
      entry.controller.abort()
    }
    abortedCount += 1
  }
  return abortedCount
}
