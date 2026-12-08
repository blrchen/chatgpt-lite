import { coercePersonaId, DefaultPersona, findDefaultPersonaById } from '@/lib/chat-utils'
import { AppError } from '@/lib/errors'
import type { Persona } from '@/lib/types'
import { create } from 'zustand'

interface ApiPersonaDto {
  id: string
  name: string
  description: string
  isDefault?: boolean
  capabilities?: {
    streaming?: boolean
    attachments?: boolean
  }
}

interface PersonaState {
  personas: Persona[]
  isPersonasHydrated: boolean
  hydratePersonas: () => Promise<void>
  getPersonaById: (id: string) => Persona | undefined
  getDefaultPersona: () => Persona
}

// --- Selectors ---
export const selectPersonas = (s: PersonaState) => s.personas
export const selectIsPersonasHydrated = (s: PersonaState) => s.isPersonasHydrated
export const selectHydratePersonas = (s: PersonaState) => s.hydratePersonas
export const selectGetPersonaById = (s: PersonaState) => s.getPersonaById
export const selectGetDefaultPersona = (s: PersonaState) => s.getDefaultPersona

function mapApiPersona(dto: ApiPersonaDto): Persona | undefined {
  const id = coercePersonaId(dto.id)
  if (!id) return undefined

  return {
    id,
    role: 'system',
    name: dto.name,
    description: dto.description,
    prompt: dto.description,
    isDefault: Boolean(dto.isDefault),
    supportsAttachments: Boolean(dto.capabilities?.attachments),
    supportsStreaming: Boolean(dto.capabilities?.streaming)
  }
}

let personasHydrationPromise: Promise<void> | null = null

export const usePersonaStore = create<PersonaState>()((set, get) => ({
  personas: [],
  isPersonasHydrated: false,

  hydratePersonas: async () => {
    if (get().isPersonasHydrated) return
    if (personasHydrationPromise) return personasHydrationPromise

    personasHydrationPromise = (async () => {
      try {
        const res = await fetch('/api/personas', {
          method: 'GET',
          credentials: 'same-origin',
          cache: 'no-store'
        })

        if (res.status === 401) {
          if (typeof window !== 'undefined') {
            window.location.assign('/login')
          }
          throw new AppError('unauthorized', 'Authentication required', 'store')
        }

        if (!res.ok) {
          throw new AppError('storage_error', `Failed to load personas (${res.status})`, 'store')
        }

        const data = (await res.json()) as { personas?: ApiPersonaDto[] }
        const loaded = Array.isArray(data.personas)
          ? data.personas.map(mapApiPersona).filter((p): p is Persona => p !== undefined)
          : []

        set({
          personas: loaded.length > 0 ? loaded : [DefaultPersona],
          isPersonasHydrated: true
        })
      } catch (error) {
        AppError.warn('store', 'storage_error', 'Failed to hydrate personas from server', error)
        set({
          personas: [DefaultPersona],
          isPersonasHydrated: true
        })
      } finally {
        personasHydrationPromise = null
      }
    })()

    return personasHydrationPromise
  },

  getPersonaById: (id) => {
    const { personas, isPersonasHydrated } = get()
    const match = personas.find((p) => p.id === id)
    if (match) return match
    if (!isPersonasHydrated) {
      return findDefaultPersonaById(id)
    }
    return undefined
  },

  getDefaultPersona: () => {
    const { personas } = get()
    return personas.find((p) => p.isDefault) ?? personas[0] ?? DefaultPersona
  }
}))
