import fs from 'node:fs'
import { z } from 'zod'

import type { AgentContextPolicy, ServerAgentConfig } from './types'

if (typeof window !== 'undefined') {
  throw new Error('src/server/n8n/agents-config.ts must only run on the server')
}

const AGENT_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/
const HTTP_HEADER_NAME_REGEX = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
const ENV_VAR_NAME_REGEX = /^[A-Z_][A-Z0-9_]*$/
const PLACEHOLDER_PREFIX = 'replace-with-'

const contextPolicySchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('none')
  }),
  z.object({
    mode: z.literal('recent_turns'),
    maxTurns: z.number().int().min(1).max(50),
    maxChars: z.number().int().min(200).max(100000)
  })
])

const rawAgentSchema = z.object({
  id: z.string().trim().regex(AGENT_ID_REGEX, 'Invalid agent id'),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional().default(''),
  isDefault: z.boolean().optional().default(false),
  webhookUrl: z.string().trim().min(1).max(2048),
  authHeaderName: z.string().trim().regex(HTTP_HEADER_NAME_REGEX, 'Invalid header name'),
  authHeaderPrefix: z.string().max(64).optional().default(''),
  authTokenEnv: z.string().trim().regex(ENV_VAR_NAME_REGEX, 'Invalid authTokenEnv name'),
  timeoutMs: z.number().int().min(1000).max(300000).optional().default(60000),
  supportsStreaming: z.boolean().optional().default(false),
  supportsAttachments: z.boolean().optional().default(false),
  idempotencyVerified: z.boolean().optional().default(false),
  mayMutateState: z.boolean().optional().default(true),
  contextPolicy: contextPolicySchema
    .optional()
    .default({ mode: 'none' } satisfies AgentContextPolicy)
})

const rawAgentsArraySchema = z.array(rawAgentSchema).min(1)

export type AgentsConfigLoadResult =
  | { ok: true; agents: ServerAgentConfig[] }
  | { ok: false; reason: 'not_configured' | 'invalid_config' }

type ConfigCache =
  | {
      source: 'file'
      configPath: string
      mtimeMs: number
      allowHttp: boolean
      result: AgentsConfigLoadResult
    }
  | {
      source: 'env'
      rawJson: string
      allowHttp: boolean
      result: AgentsConfigLoadResult
    }

const globalForAgentsConfig = globalThis as typeof globalThis & {
  __n8nAgentsConfigCache?: ConfigCache
}

function isInsecureHttpAllowed(): boolean {
  return process.env.N8N_ALLOW_INSECURE_HTTP_WEBHOOKS?.trim() === 'true'
}

function validateWebhookUrl(rawUrl: string, allowHttp: boolean): string | null {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.username || parsed.password) {
      return null
    }
    if (parsed.protocol === 'https:') {
      return parsed.toString()
    }
    if (allowHttp && parsed.protocol === 'http:') {
      return parsed.toString()
    }
    return null
  } catch {
    return null
  }
}

function parseAndValidateAgentsJson(rawText: string, allowHttp: boolean): AgentsConfigLoadResult {
  let jsonValue: unknown
  try {
    jsonValue = JSON.parse(rawText)
  } catch {
    return { ok: false, reason: 'invalid_config' }
  }

  const parsed = rawAgentsArraySchema.safeParse(jsonValue)
  if (!parsed.success) {
    return { ok: false, reason: 'invalid_config' }
  }

  const seenIds = new Set<string>()
  const validated: ServerAgentConfig[] = []

  for (const item of parsed.data) {
    if (seenIds.has(item.id)) {
      return { ok: false, reason: 'invalid_config' }
    }
    seenIds.add(item.id)

    const validatedUrl = validateWebhookUrl(item.webhookUrl, allowHttp)
    if (!validatedUrl) {
      return { ok: false, reason: 'invalid_config' }
    }

    validated.push({
      id: item.id,
      name: item.name,
      description: item.description,
      isDefault: item.isDefault,
      webhookUrl: validatedUrl,
      authHeaderName: item.authHeaderName,
      authHeaderPrefix: item.authHeaderPrefix,
      authTokenEnv: item.authTokenEnv,
      timeoutMs: item.timeoutMs,
      supportsStreaming: item.supportsStreaming,
      supportsAttachments: item.supportsAttachments,
      idempotencyVerified: item.idempotencyVerified,
      mayMutateState: item.mayMutateState,
      contextPolicy: item.contextPolicy
    })
  }

  let foundDefault = false
  for (const agent of validated) {
    if (agent.isDefault) {
      if (!foundDefault) {
        foundDefault = true
      } else {
        agent.isDefault = false
      }
    }
  }
  if (!foundDefault && validated.length > 0) {
    validated[0].isDefault = true
  }

  return { ok: true, agents: validated }
}

export function loadServerAgentsConfig(): AgentsConfigLoadResult {
  const allowHttp = isInsecureHttpAllowed()
  const configPath = process.env.N8N_AGENTS_CONFIG_PATH?.trim()

  if (configPath) {
    try {
      const stat = fs.statSync(configPath)
      const cached = globalForAgentsConfig.__n8nAgentsConfigCache
      if (
        cached &&
        cached.source === 'file' &&
        cached.configPath === configPath &&
        cached.mtimeMs === stat.mtimeMs &&
        cached.allowHttp === allowHttp
      ) {
        return cached.result
      }

      const rawText = fs.readFileSync(configPath, 'utf8')
      const result = parseAndValidateAgentsJson(rawText, allowHttp)
      globalForAgentsConfig.__n8nAgentsConfigCache = {
        source: 'file',
        configPath,
        mtimeMs: stat.mtimeMs,
        allowHttp,
        result
      }
      return result
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code
      return {
        ok: false,
        reason: code === 'ENOENT' ? 'not_configured' : 'invalid_config'
      }
    }
  }

  const rawJson = process.env.N8N_AGENTS_JSON?.trim()
  if (rawJson) {
    const cached = globalForAgentsConfig.__n8nAgentsConfigCache
    if (
      cached &&
      cached.source === 'env' &&
      cached.rawJson === rawJson &&
      cached.allowHttp === allowHttp
    ) {
      return cached.result
    }

    const result = parseAndValidateAgentsJson(rawJson, allowHttp)
    globalForAgentsConfig.__n8nAgentsConfigCache = {
      source: 'env',
      rawJson,
      allowHttp,
      result
    }
    return result
  }

  return { ok: false, reason: 'not_configured' }
}

export function getServerAgentById(id: string | null | undefined): ServerAgentConfig | undefined {
  if (!id) return undefined
  const loaded = loadServerAgentsConfig()
  if (!loaded.ok) return undefined
  return loaded.agents.find((agent) => agent.id === id)
}

export function getDefaultServerAgent(): ServerAgentConfig | undefined {
  const loaded = loadServerAgentsConfig()
  if (!loaded.ok) return undefined
  return loaded.agents.find((agent) => agent.isDefault) ?? loaded.agents[0]
}

export function resolveAgentAuthHeader(
  agent: ServerAgentConfig
): { ok: true; headerName: string; headerValue: string } | { ok: false } {
  const rawToken = process.env[agent.authTokenEnv]?.trim()
  if (!rawToken || rawToken.startsWith(PLACEHOLDER_PREFIX)) {
    return { ok: false }
  }

  const headerValue = agent.authHeaderPrefix
    ? `${agent.authHeaderPrefix}${rawToken}`
    : rawToken

  return {
    ok: true,
    headerName: agent.authHeaderName,
    headerValue
  }
}
