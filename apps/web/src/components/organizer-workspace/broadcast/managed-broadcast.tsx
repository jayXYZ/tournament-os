import { createContext, useContext } from 'react'

import type { FunctionReturnType } from 'convex/server'
import type { api } from '@paper-pairings/backend/convex/_generated/api'

export type ManagedBroadcast = NonNullable<
  FunctionReturnType<typeof api.broadcasts.setup.get>
>

const ManagedBroadcastContext = createContext<ManagedBroadcast | null>(null)

export const ManagedBroadcastProvider = ManagedBroadcastContext.Provider

export function useManagedBroadcast(): ManagedBroadcast {
  const value = useContext(ManagedBroadcastContext)
  if (!value) {
    throw new Error('useManagedBroadcast must be used within a broadcast route')
  }
  return value
}
