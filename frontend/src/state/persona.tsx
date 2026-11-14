import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import { api } from '../api/client'
import type { User } from '../api/types'

const STORAGE_KEY = 'truecell.persona'
const DEFAULT_PERSONA = 'u-park'

interface PersonaState {
  personaId: string
  persona: User | undefined
  personas: User[]
  setPersonaId: (id: string) => void
  can: (permission: User['permissions'][number]) => boolean
}

const PersonaContext = createContext<PersonaState | null>(null)

function initialPersona(): string {
  // ?as=<persona id> lets a demo link open straight into a persona's view.
  const fromUrl = new URLSearchParams(window.location.search).get('as')
  try {
    if (fromUrl) localStorage.setItem(STORAGE_KEY, fromUrl)
    return fromUrl ?? localStorage.getItem(STORAGE_KEY) ?? DEFAULT_PERSONA
  } catch {
    return fromUrl ?? DEFAULT_PERSONA
  }
}

export function PersonaProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [personaId, setId] = useState(() => {
    const id = initialPersona()
    api.setPersona(id)
    return id
  })
  const { data: personas = [] } = useQuery({ queryKey: ['personas'], queryFn: api.personas, staleTime: Infinity })

  const setPersonaId = useCallback(
    (id: string) => {
      api.setPersona(id)
      setId(id)
      try {
        localStorage.setItem(STORAGE_KEY, id)
      } catch {
        /* storage unavailable */
      }
      // Everything cached was fetched as someone else.
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'personas' && q.queryKey[0] !== 'model' })
    },
    [queryClient],
  )

  const value = useMemo<PersonaState>(() => {
    const persona = personas.find((p) => p.id === personaId)
    return {
      personaId,
      persona,
      personas,
      setPersonaId,
      can: (permission) => !!persona?.permissions.includes(permission),
    }
  }, [personaId, personas, setPersonaId])

  return <PersonaContext.Provider value={value}>{children}</PersonaContext.Provider>
}

export function usePersona(): PersonaState {
  const ctx = useContext(PersonaContext)
  if (!ctx) throw new Error('usePersona must be used inside PersonaProvider')
  return ctx
}
