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
  if (!main) return
  if (!main.hasAttribute('tabindex')) {
    main.tabIndex = -1
    main.addEventListener('blur', () => main.removeAttribute('tabindex'), {
      once: true,
    })
  }
  main.focus({ preventScroll: true })
}
