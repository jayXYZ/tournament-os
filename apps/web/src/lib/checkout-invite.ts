import { useSyncExternalStore } from 'react'

// Stripe returns to the event's public URL. The invite stays in this tab, so
// the event page can still open the next event of a private on-demand run
// without the link's secret reaching Stripe. It is only for the player who
// checked out, not the next person to sign in here.
const storageKey = 'paper-pairings:checkout-invite'

export function rememberCheckoutInvite(
  publicCode: string,
  userId: string | undefined,
  invite: string | undefined,
) {
  try {
    if (!userId || !invite) window.sessionStorage.removeItem(storageKey)
    else
      window.sessionStorage.setItem(
        storageKey,
        JSON.stringify([publicCode, userId, invite]),
      )
  } catch {
    // Without storage the shared link still opens the next event.
  }
}

function checkoutInvite(publicCode: string, userId: string | undefined) {
  try {
    const saved: unknown = JSON.parse(
      window.sessionStorage.getItem(storageKey) ?? 'null',
    )
    return Array.isArray(saved) &&
      saved[0] === publicCode &&
      saved[1] === userId &&
      typeof saved[2] === 'string'
      ? saved[2]
      : undefined
  } catch {
    return undefined
  }
}

const subscribe = () => () => {}

export function useCheckoutInvite(
  publicCode: string,
  userId: string | undefined,
) {
  return useSyncExternalStore(
    subscribe,
    () => checkoutInvite(publicCode, userId),
    () => undefined,
  )
}
