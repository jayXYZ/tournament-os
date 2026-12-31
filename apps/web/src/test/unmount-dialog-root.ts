import { act } from 'react'
import { vi } from 'vitest'
import type { Root } from 'react-dom/client'

export async function unmountDialogRoot(root: Root) {
  await act(() => root.unmount())
  // Radix queues close autofocus with setTimeout(0). Let it dispatch while
  // the portal and CustomEvent still belong to the same jsdom environment.
  const nextTick = new Promise<void>((resolve) => setTimeout(resolve, 0))
  // Some tests fake only Date, leaving setTimeout on the real clock.
  if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0)
  await nextTick
}
