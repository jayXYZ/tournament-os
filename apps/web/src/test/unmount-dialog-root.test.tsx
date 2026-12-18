// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { unmountDialogRoot } from './unmount-dialog-root'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'

test.each(['real', 'fake', 'Date-only fake'])(
  'close autofocus runs before cleanup returns with %s timers',
  async (timers) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    if (timers === 'fake') vi.useFakeTimers()
    if (timers === 'Date-only fake') vi.useFakeTimers({ toFake: ['Date'] })
    const root = createRoot(document.createElement('div'))
    const onCloseAutoFocus = vi.fn()
    try {
      await act(() =>
        root.render(
          <Dialog open>
            <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
              <DialogTitle>Detach event</DialogTitle>
              <DialogDescription>Review the event.</DialogDescription>
            </DialogContent>
          </Dialog>,
        ),
      )
      await unmountDialogRoot(root)
      expect(onCloseAutoFocus).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  },
)
