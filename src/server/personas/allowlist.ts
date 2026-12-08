import { loadServerAgentsConfig } from '@/server/n8n/agents-config'
import type { ServerAgentConfig } from '@/server/n8n/types'

if (typeof window !== 'undefined') {
  throw new Error('src/server/personas/allowlist.ts must only run on the server')
}

export interface AllowedPersona {
  id: string
  name: string
  description: string
  isDefault: boolean
  capabilities: {
    streaming: boolean
    attachments: boolean
  }
}

export type AllowedPersonasResult =
  | { ok: true; personas: AllowedPersona[] }
  | { ok: false; reason: 'not_configured' | 'invalid_config' }

function toAllowedPersona(agent: ServerAgentConfig): AllowedPersona {
  return {
    id: agent.id,
    name: agent.name,
    description: agent.description,
    isDefault: agent.isDefault,
    capabilities: {
      streaming: agent.supportsStreaming,
      attachments: agent.supportsAttachments
    }
  }
}

export function getAllowedPersonasResult(): AllowedPersonasResult {
  const loaded = loadServerAgentsConfig()
  if (!loaded.ok) {
    return loaded
  }
  return {
    ok: true,
    personas: loaded.agents.map(toAllowedPersona)
  }
}

export function getAllowedPersonas(): AllowedPersona[] {
  const result = getAllowedPersonasResult()
  return result.ok ? result.personas : []
}

export function getAllowedPersonaById(id: string | null | undefined): AllowedPersona | undefined {
  if (!id) return undefined
  const result = getAllowedPersonasResult()
  if (!result.ok) return undefined
  return result.personas.find((persona) => persona.id === id)
}

export function getDefaultPersona(): AllowedPersona | undefined {
  const result = getAllowedPersonasResult()
  if (!result.ok) return undefined
  return result.personas.find((persona) => persona.isDefault) ?? result.personas[0]
}

export function isAllowedPersonaId(id: string | null | undefined): boolean {
  return getAllowedPersonaById(id) !== undefined
}
