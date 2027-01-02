import { useBlocker } from '@tanstack/react-router'
import { useLivePlayerWrite } from '@paper-pairings/core/player-writes'
import { useAppAuth } from '@/lib/use-app-auth'

type Write = ReturnType<typeof useLivePlayerWrite>

// A live write is dropped if its page closes first, and only this page can
// show why one failed. So leaving waits for every save on the page, including
// any started meanwhile, and stays if one failed.
//
// Shared by all the settings on a page: the router asks blockers in turn, so
// one that knew only its own save could miss another's.
const saves = new Set<Promise<void>>()
let failures = 0

const leaving = {
  shouldBlockFn: async () => {
    const before = failures
    while (saves.size) await Promise.all(saves)
    return failures !== before
  },
  enableBeforeUnload: () => saves.size > 0,
}

export function useSettingsWrite(): Write {
  const { userId } = useAppAuth()
  const write = useLivePlayerWrite(userId ?? null)
  useBlocker(leaving)
  return (mutation, args) => {
    const result = write(mutation, args)
    const save = result.then(
      () => void saves.delete(save),
      () => {
        failures += 1
        saves.delete(save)
      },
    )
    saves.add(save)
    return result
  }
}
