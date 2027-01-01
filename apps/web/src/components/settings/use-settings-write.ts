import { useRef } from 'react'
import { useBlocker } from '@tanstack/react-router'
import { useLivePlayerWrite } from '@paper-pairings/core'
import { useAppAuth } from '@/lib/use-app-auth'

type Write = ReturnType<typeof useLivePlayerWrite>

// A live write is dropped if its page closes first, and only this page can
// show why one failed. So leaving waits for the save, and a failed one stays.
export function useSettingsWrite(): Write {
  const { userId } = useAppAuth()
  const write = useLivePlayerWrite(userId ?? null)
  const saving = useRef<Promise<boolean>>(undefined)
  useBlocker({
    shouldBlockFn: async () => (await saving.current) === false,
    enableBeforeUnload: () => saving.current !== undefined,
  })
  return (mutation, args) => {
    const result = write(mutation, args)
    saving.current = result
      .then(
        () => true,
        () => false,
      )
      .finally(() => {
        saving.current = undefined
      })
    return result
  }
}
