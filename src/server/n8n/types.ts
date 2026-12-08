if (typeof window !== 'undefined') {
  throw new Error('src/server/n8n/types.ts must only run on the server')
}

export type AgentContextPolicy =
  | { mode: 'none' }
  | { mode: 'recent_turns'; maxTurns: number; maxChars: number }

export interface ServerAgentConfig {
  id: string
  name: string
  description: string
  isDefault: boolean
  webhookUrl: string
  authHeaderName: string
  authHeaderPrefix: string
  authTokenEnv: string
  timeoutMs: number
  supportsStreaming: boolean
  supportsAttachments: boolean
  idempotencyVerified: boolean
  mayMutateState: boolean
  contextPolicy: AgentContextPolicy
}

export interface N8nContextMessage {
  role: 'user' | 'assistant'
  text: string
}

export interface N8nWebhookRequestPayload {
  version: 1
  agentId: string
  chatId: string
  sessionId: string
  requestId: string
  message: {
    text: string
    attachments: []
  }
  timestamp: string
  context?: {
    messages: N8nContextMessage[]
  }
}

export interface N8nSourceUrl {
  type: 'url'
  url: string
  title?: string
}

export interface N8nNormalizedResponse {
  reply: string
  sources: N8nSourceUrl[]
  executionId?: string
}
