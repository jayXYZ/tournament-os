import { usePlayerNamesForm } from '@paper-pairings/core'
import { useLivePlayerWrite } from '@paper-pairings/core/player-writes'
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

export function SetupDialog() {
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
