// Radix runs close autofocus after the portal unmounts. A new dialog or
// navigation may already have moved focus by then. Respect that choice.
export function restoreDialogFocus(
  event: Event,
  ...targets: Array<HTMLElement | null | undefined>
) {
  event.preventDefault()
  for (const target of targets) {
    if (document.activeElement !== document.body) return
    target?.focus({ preventScroll: true })
  }

  // The entire opener route may have gone away. Give keyboard users a
  // starting point on the destination without adding a permanent tab stop.
  if (document.activeElement !== document.body) return
  const main = document.querySelector('main')
  if (main) focusRegion(main)
}

// Left focusable, a region would take every click on its blank space and send
// Tab back to its top.
export function focusRegion(region: HTMLElement) {
  if (!region.hasAttribute('tabindex')) {
    region.tabIndex = -1
    region.addEventListener('blur', () => region.removeAttribute('tabindex'), {
      once: true,
    })
  }
  region.focus({ preventScroll: true })
}
