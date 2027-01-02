import { Suspense, lazy } from 'react'
import { useNeedsPlayerNames } from '@paper-pairings/core'
import type { ComponentType } from 'react'
import { useAppAuth } from '@/lib/use-app-auth'

// Each player sees this dialog once, and the root loads on every page. If the
// download fails the page stays usable, and the next page load asks again.
const SetupDialog = lazy<ComponentType>(() =>
  import('@/components/account-setup-dialog').then(
    (module) => ({ default: module.SetupDialog }),
    () => ({ default: () => null }),
  ),
)

/**
 * Account setup: a signed-in player who has not chosen their names does so
 * before using the app. Mounted once at the root, over whichever page they
 * arrived on, so an invite or event link is still there when they finish.
 */
export function AccountSetup() {
  const { userId } = useAppAuth()
  return userId ? <Setup key={userId} /> : null
}

function Setup() {
  return useNeedsPlayerNames() ? (
    <Suspense>
      <SetupDialog />
    </Suspense>
  ) : null
}
