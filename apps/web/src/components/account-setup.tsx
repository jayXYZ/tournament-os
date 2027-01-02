import { Suspense, lazy, useEffect, useId, useRef } from 'react'
import { useNeedsPlayerNames } from '@paper-pairings/core'
import type { ComponentType, ReactNode } from 'react'
import { useAppAuth } from '@/lib/use-app-auth'

// Each player sees this dialog once, and the root loads on every page. Setup
// still blocks the app while the dialog downloads and if the download fails.
const SetupDialog = lazy<ComponentType>(() =>
  import('@/components/account-setup-dialog').then(
    (module) => ({ default: module.SetupDialog }),
    () => ({ default: SetupUnavailable }),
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
    <Suspense fallback={<SetupNotice title="Loading account setup…" />}>
      <SetupDialog />
    </Suspense>
  ) : null
}

// A browser's own dialog, because the shared Dialog and Button would bring
// Radix into the code every page loads.
function SetupNotice({
  title,
  children,
}: {
  title: string
  children?: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    if (!ref.current!.open) ref.current!.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      // Some browsers close it on a second Escape without asking.
      onCancel={(event) => event.preventDefault()}
      onClose={(event) => event.currentTarget.showModal()}
      className="safe-dialog fixed right-auto bottom-auto max-w-[450px] -translate-x-1/2 -translate-y-1/2 rounded-(--radius-5) bg-popover p-5 text-sm text-popover-foreground shadow-6 outline-none backdrop:bg-overlay"
    >
      <h2 id={titleId} className="text-base font-medium">
        {title}
      </h2>
      {children}
    </dialog>
  )
}

function SetupUnavailable() {
  const { signOut } = useAppAuth()
  const reload = useRef<HTMLButtonElement>(null)
  // The dialog opens with focus on its first button, which signs out.
  useEffect(() => reload.current!.focus(), [])
  const button =
    'h-8 rounded-(--radius-2) px-3 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'
  return (
    <SetupNotice title="Account setup didn’t load">
      <p className="mt-1.5 text-muted-foreground">
        Check your connection, then reload to choose your player name.
      </p>
      <div className="mt-4 flex justify-end gap-2">
        <button
          type="button"
          className={`${button} bg-gray-surface ring-1 ring-gray-a7 ring-inset hover:ring-gray-a8`}
          onClick={() => void signOut()}
        >
          Sign out
        </button>
        <button
          ref={reload}
          type="button"
          className={`${button} bg-primary text-primary-foreground`}
          onClick={() => window.location.reload()}
        >
          Reload
        </button>
      </div>
    </SetupNotice>
  )
}
