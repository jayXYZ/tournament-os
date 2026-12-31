import { createContext, useContext, useEffect, useRef } from 'react'
import { useNavigate } from '@tanstack/react-router'

import { useOrganization } from '../organization-context'
import type { ReactNode } from 'react'
import type { FunctionReturnType } from 'convex/server'
import type { api } from '@paper-pairings/backend/convex/_generated/api'

export type ManagedBroadcast = NonNullable<
  FunctionReturnType<typeof api.broadcasts.setup.get>
>

const ManagedBroadcastContext = createContext<ManagedBroadcast | null>(null)

// Two organizations can both have a "Main stream", so the sidebar always names
// the one on stream. Opening a broadcast selects its organization, and
// selecting another leaves for that one's broadcasts.
export function ManagedBroadcastProvider({
  children,
  value,
}: {
  children: ReactNode
  value: ManagedBroadcast
}) {
  const { organizationId } = value
  const { selectOrganization, selectedOrganizationId } = useOrganization()
  const navigate = useNavigate()
  const selected = useRef(false)
  useEffect(() => {
    if (selectedOrganizationId === organizationId) selected.current = true
    else if (selected.current) void navigate({ to: '/admin/broadcasts' })
    else selectOrganization(organizationId)
  }, [navigate, organizationId, selectOrganization, selectedOrganizationId])
  return (
    <ManagedBroadcastContext value={value}>{children}</ManagedBroadcastContext>
  )
}

export function useManagedBroadcast(): ManagedBroadcast {
  const value = useContext(ManagedBroadcastContext)
  if (!value) {
    throw new Error('useManagedBroadcast must be used within a broadcast route')
  }
  return value
}
