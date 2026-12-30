import {
  useLivePlayerWrite,
  useNeedsPlayerNames,
  usePlayerNamesForm,
} from '@paper-pairings/core'
import { PlayerNamesForm } from '@/components/settings/player-names-form'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useAppAuth } from '@/lib/use-app-auth'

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
  return useNeedsPlayerNames() ? <SetupDialog /> : null
}

function SetupDialog() {
  const { user, userId, signOut } = useAppAuth()
  const form = usePlayerNamesForm({
    write: useLivePlayerWrite(userId ?? null),
    initial: {
      firstName: user?.firstName ?? '',
      lastName: user?.lastName ?? '',
    },
  })
  return (
    <Dialog open>
      <DialogContent
        showCloseButton={false}
        onEscapeKeyDown={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Choose your player name</DialogTitle>
          <DialogDescription>
            You can change these later in settings.
          </DialogDescription>
        </DialogHeader>
        <PlayerNamesForm form={form}>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={form.busy}
              onClick={() => void signOut()}
            >
              Sign out
            </Button>
            <Button type="submit" disabled={form.busy}>
              {form.busy ? 'Saving…' : 'Continue'}
            </Button>
          </DialogFooter>
        </PlayerNamesForm>
      </DialogContent>
    </Dialog>
  )
}
