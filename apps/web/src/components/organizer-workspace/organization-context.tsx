import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useQuery } from 'convex/react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { workspaceSelection } from './workspace-storage'
import type { ReactNode } from 'react'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { OrganizationRow } from './types'

type OrganizationContextValue = {
  organizations: Array<OrganizationRow> | undefined
  selectedOrganizationId: Id<'organizations'> | null
  selectedOrganization: OrganizationRow | null
  selectOrganization: (id: Id<'organizations'>) => void
  // Switching isn't a navigation, so an unsaved form registers here to be
  // asked first. Returns the cleanup.
  guardOrganizationSwitch: (mayLeave: () => boolean) => () => void
  clearSelectedOrganization: () => void
}

const OrganizationContext = createContext<OrganizationContextValue | null>(null)

export function OrganizationProvider({ children }: { children: ReactNode }) {
  const organizations = useQuery(api.organizations.listMine)
  const [explicitOrganizationId, setExplicitOrganizationId] =
    useState<Id<'organizations'> | null>(workspaceSelection.read)

  const clearSelectedOrganization = useCallback(() => {
    workspaceSelection.write(null)
    setExplicitOrganizationId(null)
  }, [])

  const selectedOrganizationId = useMemo(() => {
    if (!explicitOrganizationId) {
      return organizations?.[0]?.organization._id ?? null
    }
    if (
      organizations &&
      !organizations.some(
        (row) => row.organization._id === explicitOrganizationId,
      )
    ) {
      return organizations[0]?.organization._id ?? null
    }
    return explicitOrganizationId
  }, [explicitOrganizationId, organizations])

  const switchGuard = useRef<(() => boolean) | null>(null)
  const guardOrganizationSwitch = useCallback((mayLeave: () => boolean) => {
    switchGuard.current = mayLeave
    return () => {
      if (switchGuard.current === mayLeave) switchGuard.current = null
    }
  }, [])

  const selectOrganization = useCallback(
    (id: Id<'organizations'>) => {
      if (id !== selectedOrganizationId && switchGuard.current?.() === false)
        return
      setExplicitOrganizationId(id)
      workspaceSelection.write(id)
    },
    [selectedOrganizationId],
  )

  const selectedOrganization = useMemo(
    () =>
      organizations?.find(
        (row) => row.organization._id === selectedOrganizationId,
      ) ?? null,
    [organizations, selectedOrganizationId],
  )

  const value = useMemo<OrganizationContextValue>(
    () => ({
      organizations,
      selectedOrganizationId,
      selectedOrganization,
      selectOrganization,
      guardOrganizationSwitch,
      clearSelectedOrganization,
    }),
    [
      organizations,
      selectedOrganizationId,
      selectedOrganization,
      selectOrganization,
      guardOrganizationSwitch,
      clearSelectedOrganization,
    ],
  )

  return (
    <OrganizationContext.Provider value={value}>
      {children}
    </OrganizationContext.Provider>
  )
}

export function useOrganization() {
  const context = useContext(OrganizationContext)
  if (!context) {
    throw new Error(
      'useOrganization must be used within an OrganizationProvider',
    )
  }
  return context
}
