import { useMemo } from 'react'
import { useQuery } from 'convex/react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { isOnSale } from '@paper-pairings/shared/ticket-sales'
import { useClientClock } from './use-client-clock'
import type { FunctionArgs } from 'convex/server'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'

// A convention's ticket types with `onSale` read from the browser's clock. The
// clock never reaches the server, so its ticks repeat no read. A view that only
// needs names or prices should call the query itself and skip the clock.

export function usePublicTicketTypes(
  args: FunctionArgs<typeof api.conventions.ticketTypes.listPublicTicketTypes>,
) {
  const ticketTypes = useQuery(
    api.conventions.ticketTypes.listPublicTicketTypes,
    args,
  )
  const now = useClientClock()
  return useMemo(
    () =>
      ticketTypes?.map((type) => ({ ...type, onSale: isOnSale(type, now) })),
    [ticketTypes, now],
  )
}

// Pass null to skip it.
export function useManagedTicketTypes(conventionId: Id<'conventions'> | null) {
  const ticketTypes = useQuery(
    api.conventions.ticketTypes.listTicketTypesForOrganizer,
    conventionId ? { conventionId } : 'skip',
  )
  const now = useClientClock({ enabled: conventionId !== null })
  return useMemo(
    () =>
      ticketTypes?.map((type) => ({
        ...type,
        onSale: isOnSale(
          { ...type, saleEndDate: type.effectiveSaleEndDate },
          now,
        ),
      })),
    [ticketTypes, now],
  )
}

export type PublicTicketType = NonNullable<
  ReturnType<typeof usePublicTicketTypes>
>[number]
export type ManagedTicketType = NonNullable<
  ReturnType<typeof useManagedTicketTypes>
>[number]
