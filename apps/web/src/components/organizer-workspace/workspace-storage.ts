import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'

// Browsers may block even the storage getter. These are hints for selecting
// the workspace. Only an active membership authorizes a read or action.
function workspaceStorage(
  storage: 'localStorage' | 'sessionStorage',
  key: string,
) {
  return {
    read(): Id<'organizations'> | null {
      if (typeof window === 'undefined') return null
      try {
        return window[storage].getItem(key) as Id<'organizations'> | null
      } catch {
        return null
      }
    },
    write(id: Id<'organizations'> | null) {
      try {
        if (id === null) window[storage].removeItem(key)
        else window[storage].setItem(key, id)
      } catch {
        // Selection still works in memory. Stripe status can be refreshed manually.
      }
    },
  }
}

export const workspaceSelection = workspaceStorage(
  'localStorage',
  'paper-pairings:selected-organization',
)
// A separate tab can change the selected workspace while Stripe is open.
export const stripeOnboardingWorkspace = workspaceStorage(
  'sessionStorage',
  'paper-pairings:stripe-onboarding-organization',
)
