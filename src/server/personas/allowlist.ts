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

const ALLOWED_PERSONAS: readonly AllowedPersona[] = [
  {
    id: 'agent-general',
    name: 'סוכן כללי',
    description: 'עוזר כללי לשאלות, סיכומים וכתיבה בעברית ובאנגלית',
    isDefault: true,
    capabilities: {
      streaming: false,
      attachments: false
    }
  },
  {
    id: 'agent-research',
    name: 'סוכן מחקר וסיכום',
    description: 'עוזר לניתוח מסמכים, השוואות טכניות וסיכום מקורות',
    isDefault: false,
    capabilities: {
      streaming: false,
      attachments: false
    }
  }
]

const ALLOWED_PERSONA_MAP = new Map<string, AllowedPersona>(
  ALLOWED_PERSONAS.map((persona) => [persona.id, persona])
)

export function getAllowedPersonas(): AllowedPersona[] {
  return ALLOWED_PERSONAS.map((persona) => ({
    ...persona,
    capabilities: { ...persona.capabilities }
  }))
}

export function getAllowedPersonaById(id: string | null | undefined): AllowedPersona | undefined {
  if (!id) return undefined
  const match = ALLOWED_PERSONA_MAP.get(id)
  if (!match) return undefined
  return {
    ...match,
    capabilities: { ...match.capabilities }
  }
}

export function getDefaultPersona(): AllowedPersona {
  const defaultPersona = ALLOWED_PERSONAS.find((persona) => persona.isDefault) ?? ALLOWED_PERSONAS[0]
  return {
    ...defaultPersona,
    capabilities: { ...defaultPersona.capabilities }
  }
}

export function isAllowedPersonaId(id: string | null | undefined): boolean {
  return typeof id === 'string' && ALLOWED_PERSONA_MAP.has(id)
}
