import { useSyncExternalStore } from 'react'

// Stripe returns to the event's public URL. The invite stays in this tab, so
// the event page can still open the next event of a private on-demand run
// without the link's secret reaching Stripe.
const storageKey = 'paper-pairings:checkout-invite'

export function rememberCheckoutInvite(publicCode: string, invite?: string) {
  try {
    if (invite === undefined) window.sessionStorage.removeItem(storageKey)
    else
      window.sessionStorage.setItem(
        storageKey,
        JSON.stringify([publicCode, invite]),
      )
  } catch {
    // Without storage the shared link still opens the next event.
  }
}

function checkoutInvite(publicCode: string): string | undefined {
  try {
    const saved: unknown = JSON.parse(
      window.sessionStorage.getItem(storageKey) ?? 'null',
    )
    return Array.isArray(saved) &&
      saved[0] === publicCode &&
      typeof saved[1] === 'string'
      ? saved[1]
      : undefined
  } catch {
    return undefined
  }
}

const subscribe = () => () => {}

export function useCheckoutInvite(publicCode: string) {
  return useSyncExternalStore(
    subscribe,
    () => checkoutInvite(publicCode),
    () => undefined,
  )
}
