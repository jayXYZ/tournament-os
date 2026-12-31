// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './dropdown-menu'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

// Menu items open dialogs that unmount as soon as they close. A fast save, a
// double-click or Escape can close one while the menu is still animating out.
function MenuWithDialog() {
  const [editing, setEditing] = useState(false)
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger>Manage</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={() => setEditing(true)}>
            Edit
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {editing ? (
        <Dialog open onOpenChange={setEditing}>
          <DialogContent>
            <DialogTitle>Edit</DialogTitle>
            <DialogDescription>Change it.</DialogDescription>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  )
}

test('the page takes clicks again when a dialog closes before its menu has animated out', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  // jsdom runs no animations. Name the menu's so Radix waits for its exit.
  const computed = window.getComputedStyle.bind(window)
  const styles = vi
    .spyOn(window, 'getComputedStyle')
    .mockImplementation((element, pseudo) => {
      const style = computed(element, pseudo)
      if (element.getAttribute('role') === 'menu')
        Object.defineProperty(style, 'animationName', {
          get: () =>
            element.getAttribute('data-state') === 'open' ? 'enter' : 'exit',
        })
      return style
    })
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const find = (role: string) =>
    document.querySelector<HTMLElement>(`[role=${role}]`)
  try {
    await act(() => root.render(<MenuWithDialog />))
    await act(() => {
      host
        .querySelector('button')!
        .dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
        )
    })
    expect(document.body.style.pointerEvents).toBe('none')
    await act(() => find('menuitem')!.click())
    expect(find('dialog')).not.toBeNull()

    await act(() =>
      find('dialog')!.querySelector<HTMLElement>('button')!.click(),
    )
    expect(find('dialog')).toBeNull()
    // The order that used to freeze the page: dialog gone, menu still leaving.
    const menu = find('menu')!
    expect(menu.dataset.state).toBe('closed')
    await act(() => {
      menu.dispatchEvent(
        Object.assign(new Event('animationend', { bubbles: true }), {
          animationName: 'exit',
        }),
      )
    })
    expect(find('menu')).toBeNull()
    expect(document.body.style.pointerEvents).toBe('')
  } finally {
    await unmountDialogRoot(root)
    host.remove()
    styles.mockRestore()
    document.body.style.pointerEvents = ''
    vi.unstubAllGlobals()
  }
})
