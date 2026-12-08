import crypto from 'node:crypto'

import type { InFlightHandle } from './in-flight'
import type {
  N8nContextMessage,
  N8nNormalizedResponse,
  N8nSourceUrl,
  N8nWebhookRequestPayload,
  ServerAgentConfig
} from './types'

if (typeof window !== 'undefined') {
  throw new Error('src/server/n8n/client.ts must only run on the server')
}

const PRE_DISPATCH_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'CERT_HAS_EXPIRED'
])

type AbortCause = 'session_cleared' | 'client_abort' | 'timeout' | null

export type CallN8nWebhookInput = {
  agent: ServerAgentConfig
  authHeader: { headerName: string; headerValue: string }
  chatId: string
  sessionId: string
  clientRequestId: string
  messageText: string
  contextMessages: N8nContextMessage[]
  clientSignal: AbortSignal
  inFlight: InFlightHandle
}

export type CallN8nWebhookResult =
  | { kind: 'session_cleared' }
  | { kind: 'aborted' }
  | { kind: 'failed'; code: 'upstream_error'; httpStatus?: number }
  | {
      kind: 'unknown'
      code: 'upstream_timeout' | 'upstream_error' | 'upstream_invalid_response' | 'upstream_in_progress'
      httpStatus?: number
    }
  | { kind: 'success'; data: N8nNormalizedResponse; httpStatus: number }
  | {
      kind: 'stream'
      response: Response
      contentType: string
      serverRequestId: string
      startedAt: number
      release: () => void
    }

export type N8nStreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'sources'; sources: N8nSourceUrl[] }
  | { type: 'done' }

function getErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined
  const record = error as { code?: unknown; cause?: unknown }
  if (typeof record.code === 'string') return record.code
  if (record.cause && typeof record.cause === 'object') {
    const causeCode = (record.cause as { code?: unknown }).code
    if (typeof causeCode === 'string') return causeCode
  }
  return undefined
}

function isPreDispatchNetworkError(error: unknown): boolean {
  const code = getErrorCode(error)
  return code !== undefined && PRE_DISPATCH_ERROR_CODES.has(code)
}

function normalizeHttpUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') return null
  const trimmed = rawUrl.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString()
    }
    return null
  } catch {
    return null
  }
}

export function extractN8nSources(rawSources: unknown): N8nSourceUrl[] {
  if (!Array.isArray(rawSources)) return []

  const seen = new Set<string>()
  const result: N8nSourceUrl[] = []

  for (const item of rawSources) {
    if (!item || typeof item !== 'object') continue
    const record = item as { type?: unknown; url?: unknown; title?: unknown }
    if (record.type !== undefined && record.type !== 'url') continue

    const safeUrl = normalizeHttpUrl(record.url)
    if (!safeUrl || seen.has(safeUrl)) continue
    seen.add(safeUrl)

    const title =
      typeof record.title === 'string' && record.title.trim().length > 0
        ? record.title.trim().slice(0, 300)
        : undefined

    result.push({
      type: 'url',
      url: safeUrl,
      ...(title ? { title } : {})
    })
  }

  return result
}

function extractReplyString(record: Record<string, unknown>): string | null {
  for (const key of ['reply', 'output', 'text']) {
    const value = record[key]
    if (typeof value === 'string' && value.trim().length > 0) {
      return value
    }
  }
  return null
}

function extractExecutionId(record: Record<string, unknown>): string | undefined {
  if (record.metadata && typeof record.metadata === 'object') {
    const execId = (record.metadata as { executionId?: unknown }).executionId
    if (typeof execId === 'string' && execId.trim().length > 0) {
      return execId.trim()
    }
  }
  if (typeof record.executionId === 'string' && record.executionId.trim().length > 0) {
    return record.executionId.trim()
  }
  return undefined
}

export function normalizeN8nJsonResponse(payload: unknown): N8nNormalizedResponse | null {
  const target = Array.isArray(payload) ? payload[0] : payload
  if (!target || typeof target !== 'object' || Array.isArray(target)) {
    return null
  }

  const record = target as Record<string, unknown>
  const reply = extractReplyString(record)
  if (!reply) {
    return null
  }

  return {
    reply,
    sources: extractN8nSources(record.sources),
    executionId: extractExecutionId(record)
  }
}

export function logN8nEvent(input: {
  agentId: string
  chatId: string
  clientRequestId: string
  serverRequestId: string
  outcome: string
  code?: string
  httpStatus?: number
  durationMs: number
}): void {
  const fields = [
    `agentId=${input.agentId}`,
    `chatId=${input.chatId}`,
    `requestId=${input.clientRequestId}`,
    `serverRequestId=${input.serverRequestId}`,
    `outcome=${input.outcome}`,
    input.code ? `code=${input.code}` : null,
    typeof input.httpStatus === 'number' ? `httpStatus=${input.httpStatus}` : null,
    `durationMs=${input.durationMs}`
  ]
    .filter(Boolean)
    .join(' ')

  if (input.outcome === 'success' || input.outcome === 'stream_open' || input.outcome === 'replay_saved') {
    console.info(`[n8n] ${fields}`)
  } else {
    console.warn(`[n8n] ${fields}`)
  }
}

export async function callN8nWebhook(input: CallN8nWebhookInput): Promise<CallN8nWebhookResult> {
  const startedAt = Date.now()
  const serverRequestId = crypto.randomUUID()

  if (input.inFlight.getCancelReason() === 'session_cleared' || input.inFlight.signal.aborted) {
    logN8nEvent({
      agentId: input.agent.id,
      chatId: input.chatId,
      clientRequestId: input.clientRequestId,
      serverRequestId,
      outcome: 'session_cleared',
      durationMs: Date.now() - startedAt
    })
    return { kind: 'session_cleared' }
  }

  if (input.clientSignal.aborted) {
    logN8nEvent({
      agentId: input.agent.id,
      chatId: input.chatId,
      clientRequestId: input.clientRequestId,
      serverRequestId,
      outcome: 'aborted',
      durationMs: Date.now() - startedAt
    })
    return { kind: 'aborted' }
  }

  const controller = new AbortController()
  let abortCause: AbortCause = null

  const onTimeout = () => {
    if (!abortCause) abortCause = 'timeout'
    controller.abort()
  }
  const onInFlightAbort = () => {
    if (!abortCause) abortCause = input.inFlight.getCancelReason() ?? 'session_cleared'
    controller.abort()
  }
  const onClientAbort = () => {
    if (!abortCause) abortCause = 'client_abort'
    controller.abort()
  }

  const timeoutId = setTimeout(onTimeout, input.agent.timeoutMs)
  input.inFlight.signal.addEventListener('abort', onInFlightAbort, { once: true })
  input.clientSignal.addEventListener('abort', onClientAbort, { once: true })

  let released = false
  const release = () => {
    if (released) return
    released = true
    clearTimeout(timeoutId)
    input.inFlight.signal.removeEventListener('abort', onInFlightAbort)
    input.clientSignal.removeEventListener('abort', onClientAbort)
  }

  const payload: N8nWebhookRequestPayload = {
    version: 1,
    agentId: input.agent.id,
    chatId: input.chatId,
    sessionId: input.sessionId,
    requestId: input.clientRequestId,
    message: {
      text: input.messageText,
      attachments: []
    },
    timestamp: new Date().toISOString(),
    ...(input.contextMessages.length > 0
      ? { context: { messages: input.contextMessages } }
      : {})
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: input.agent.supportsStreaming
      ? 'text/event-stream, application/x-ndjson, application/json'
      : 'application/json',
    [input.authHeader.headerName]: input.authHeader.headerValue,
    'X-Idempotency-Key': input.clientRequestId,
    'X-Request-Id': serverRequestId
  }

  try {
    const response = await fetch(input.agent.webhookUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
      redirect: 'error'
    })

    if (input.inFlight.getCancelReason() === 'session_cleared' || abortCause === 'session_cleared') {
      await response.body?.cancel().catch(() => {})
      release()
      logN8nEvent({
        agentId: input.agent.id,
        chatId: input.chatId,
        clientRequestId: input.clientRequestId,
        serverRequestId,
        outcome: 'session_cleared',
        durationMs: Date.now() - startedAt
      })
      return { kind: 'session_cleared' }
    }

    if (
      response.status === 401 ||
      response.status === 403 ||
      response.status === 404 ||
      response.status === 405
    ) {
      await response.body?.cancel().catch(() => {})
      release()
      logN8nEvent({
        agentId: input.agent.id,
        chatId: input.chatId,
        clientRequestId: input.clientRequestId,
        serverRequestId,
        outcome: 'failed',
        code: 'upstream_error',
        httpStatus: response.status,
        durationMs: Date.now() - startedAt
      })
      return { kind: 'failed', code: 'upstream_error', httpStatus: response.status }
    }

    if (response.status === 409 || response.status === 202) {
      const rawText = await response.text()
      let parsedBody: unknown = null
      try {
        parsedBody = JSON.parse(rawText)
      } catch {
        parsedBody = null
      }

      if (
        parsedBody &&
        typeof parsedBody === 'object' &&
        !Array.isArray(parsedBody) &&
        (parsedBody as { status?: unknown }).status === 'in_progress'
      ) {
        release()
        logN8nEvent({
          agentId: input.agent.id,
          chatId: input.chatId,
          clientRequestId: input.clientRequestId,
          serverRequestId,
          outcome: 'unknown',
          code: 'upstream_in_progress',
          httpStatus: response.status,
          durationMs: Date.now() - startedAt
        })
        return { kind: 'unknown', code: 'upstream_in_progress', httpStatus: response.status }
      }

      if (response.status === 409) {
        release()
        logN8nEvent({
          agentId: input.agent.id,
          chatId: input.chatId,
          clientRequestId: input.clientRequestId,
          serverRequestId,
          outcome: 'unknown',
          code: 'upstream_error',
          httpStatus: response.status,
          durationMs: Date.now() - startedAt
        })
        return { kind: 'unknown', code: 'upstream_error', httpStatus: response.status }
      }

      const normalized = normalizeN8nJsonResponse(parsedBody)
      release()
      if (!normalized) {
        logN8nEvent({
          agentId: input.agent.id,
          chatId: input.chatId,
          clientRequestId: input.clientRequestId,
          serverRequestId,
          outcome: 'unknown',
          code: 'upstream_invalid_response',
          httpStatus: response.status,
          durationMs: Date.now() - startedAt
        })
        return { kind: 'unknown', code: 'upstream_invalid_response', httpStatus: response.status }
      }

      logN8nEvent({
        agentId: input.agent.id,
        chatId: input.chatId,
        clientRequestId: input.clientRequestId,
        serverRequestId,
        outcome: 'success',
        httpStatus: response.status,
        durationMs: Date.now() - startedAt
      })
      return { kind: 'success', data: normalized, httpStatus: response.status }
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      release()
      logN8nEvent({
        agentId: input.agent.id,
        chatId: input.chatId,
        clientRequestId: input.clientRequestId,
        serverRequestId,
        outcome: 'unknown',
        code: 'upstream_error',
        httpStatus: response.status,
        durationMs: Date.now() - startedAt
      })
      return { kind: 'unknown', code: 'upstream_error', httpStatus: response.status }
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase()
    if (
      input.agent.supportsStreaming &&
      (contentType.includes('text/event-stream') ||
        contentType.includes('application/x-ndjson') ||
        contentType.includes('application/ndjson'))
    ) {
      logN8nEvent({
        agentId: input.agent.id,
        chatId: input.chatId,
        clientRequestId: input.clientRequestId,
        serverRequestId,
        outcome: 'stream_open',
        httpStatus: response.status,
        durationMs: Date.now() - startedAt
      })
      return {
        kind: 'stream',
        response,
        contentType,
        serverRequestId,
        startedAt,
        release
      }
    }

    const rawText = await response.text()
    release()

    let parsedBody: unknown
    try {
      parsedBody = JSON.parse(rawText)
    } catch {
      logN8nEvent({
        agentId: input.agent.id,
        chatId: input.chatId,
        clientRequestId: input.clientRequestId,
        serverRequestId,
        outcome: 'unknown',
        code: 'upstream_invalid_response',
        httpStatus: response.status,
        durationMs: Date.now() - startedAt
      })
      return { kind: 'unknown', code: 'upstream_invalid_response', httpStatus: response.status }
    }

    const normalized = normalizeN8nJsonResponse(parsedBody)
    if (!normalized) {
      logN8nEvent({
        agentId: input.agent.id,
        chatId: input.chatId,
        clientRequestId: input.clientRequestId,
        serverRequestId,
        outcome: 'unknown',
        code: 'upstream_invalid_response',
        httpStatus: response.status,
        durationMs: Date.now() - startedAt
      })
      return { kind: 'unknown', code: 'upstream_invalid_response', httpStatus: response.status }
    }

    logN8nEvent({
      agentId: input.agent.id,
      chatId: input.chatId,
      clientRequestId: input.clientRequestId,
      serverRequestId,
      outcome: 'success',
      httpStatus: response.status,
      durationMs: Date.now() - startedAt
    })
    return { kind: 'success', data: normalized, httpStatus: response.status }
  } catch (error) {
    release()

    if (input.inFlight.getCancelReason() === 'session_cleared' || abortCause === 'session_cleared') {
      logN8nEvent({
        agentId: input.agent.id,
        chatId: input.chatId,
        clientRequestId: input.clientRequestId,
        serverRequestId,
        outcome: 'session_cleared',
        durationMs: Date.now() - startedAt
      })
      return { kind: 'session_cleared' }
    }

    if (abortCause === 'client_abort' || input.clientSignal.aborted) {
      logN8nEvent({
        agentId: input.agent.id,
        chatId: input.chatId,
        clientRequestId: input.clientRequestId,
        serverRequestId,
        outcome: 'aborted',
        durationMs: Date.now() - startedAt
      })
      return { kind: 'aborted' }
    }

    if (abortCause === 'timeout') {
      logN8nEvent({
        agentId: input.agent.id,
        chatId: input.chatId,
        clientRequestId: input.clientRequestId,
        serverRequestId,
        outcome: 'unknown',
        code: 'upstream_timeout',
        durationMs: Date.now() - startedAt
      })
      return { kind: 'unknown', code: 'upstream_timeout' }
    }

    if (isPreDispatchNetworkError(error)) {
      logN8nEvent({
        agentId: input.agent.id,
        chatId: input.chatId,
        clientRequestId: input.clientRequestId,
        serverRequestId,
        outcome: 'failed',
        code: 'upstream_error',
        durationMs: Date.now() - startedAt
      })
      return { kind: 'failed', code: 'upstream_error' }
    }

    logN8nEvent({
      agentId: input.agent.id,
      chatId: input.chatId,
      clientRequestId: input.clientRequestId,
      serverRequestId,
      outcome: 'unknown',
      code: 'upstream_error',
      durationMs: Date.now() - startedAt
    })
    return { kind: 'unknown', code: 'upstream_error' }
  }
}

function parseStreamPayloadLine(rawData: string): N8nStreamEvent[] {
  const trimmed = rawData.trim()
  if (!trimmed) return []
  if (trimmed === '[DONE]') {
    return [{ type: 'done' }]
  }

  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>
      const events: N8nStreamEvent[] = []
      const textChunk =
        typeof obj.delta === 'string'
          ? obj.delta
          : typeof obj.content === 'string'
            ? obj.content
            : typeof obj.text === 'string'
              ? obj.text
              : typeof obj.reply === 'string'
                ? obj.reply
                : typeof obj.output === 'string'
                  ? obj.output
                  : null

      if (textChunk !== null && textChunk.length > 0) {
        events.push({ type: 'delta', text: textChunk })
      }

      if (Array.isArray(obj.sources)) {
        const sources = extractN8nSources(obj.sources)
        if (sources.length > 0) {
          events.push({ type: 'sources', sources })
        }
      }

      if (obj.done === true) {
        events.push({ type: 'done' })
      }

      return events
    } catch {
      return []
    }
  }

  return [{ type: 'delta', text: trimmed }]
}

export async function* iterateN8nStreamEvents(
  response: Response,
  contentType: string
): AsyncGenerator<N8nStreamEvent> {
  if (!response.body) {
    throw new Error('Missing stream response body')
  }

  const isSse = contentType.includes('text/event-stream')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''

      for (const line of lines) {
        const trimmedLine = line.trim()
        if (!trimmedLine) continue

        if (isSse) {
          if (!trimmedLine.startsWith('data:')) continue
          const dataPayload = trimmedLine.slice(5)
          for (const ev of parseStreamPayloadLine(dataPayload)) {
            yield ev
          }
        } else {
          for (const ev of parseStreamPayloadLine(trimmedLine)) {
            yield ev
          }
        }
      }
    }

    const tail = (buffer + decoder.decode()).trim()
    if (tail) {
      if (isSse) {
        if (tail.startsWith('data:')) {
          for (const ev of parseStreamPayloadLine(tail.slice(5))) {
            yield ev
          }
        }
      } else {
        for (const ev of parseStreamPayloadLine(tail)) {
          yield ev
        }
      }
    }
  } finally {
    reader.releaseLock()
  }
}
