import { useCallback, useEffect, useRef, useState } from 'react'
import { ALERT_MS } from '@paper-pairings/core'
import { toast } from 'sonner'

export type PlayerAlert = {
  // Names this occurrence. The same id updates the toast that is up. Once the
  // player closes it, only a new id (or a null in between) shows another.
  id: string
  kind: 'tournament' | 'pairing' | 'round' | 'reminder' | 'session'
  text: string
  // A second line, such as the event's name.
  detail?: string
  action: { label: string; run: () => void }
  // Epoch milliseconds. The alert is withdrawn then, without the source.
  deadline?: number
  // Stays up until the player closes it or the source withdraws it. Without
  // this an alert leaves after about six seconds.
  persist?: boolean
  // The player is already looking at this. Screen readers hear it, and no
  // toast covers the page.
  announceOnly?: boolean
}

// setTimeout fires at once for a longer delay.
const MAX_TIMEOUT_MS = 2 ** 31 - 1
let shownToasts = 0

const sameAlert = (a: PlayerAlert | null, b: PlayerAlert | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.id === b.id &&
    a.text === b.text &&
    a.detail === b.detail &&
    a.action.label === b.action.label &&
    a.deadline === b.deadline &&
    a.persist === b.persist &&
    a.announceOnly === b.announceOnly)

/**
 * Shows one source's alert. A source renders this for as long as it is
 * listening and passes what is true now: an alert, null when there is none
 * (which withdraws the last one), or undefined while it cannot tell, which
 * leaves the last one up. Unmounting withdraws it too.
 */
export function AlertToast({
  alert: current,
  onClose,
}: {
  alert: PlayerAlert | null | undefined
  // The alert's six seconds ran out, or the player closed it or used its
  // action. Never called when the source or the deadline withdraws it.
  onClose?: () => void
}) {
  const [alert, setAlert] = useState<PlayerAlert | null>(null)
  const [clock, setClock] = useState(0)
  if (current !== undefined && !sameAlert(current, alert)) {
    setAlert(current)
    // It may have been late to arrive, and past its deadline already.
    setClock(Date.now())
  }

  const latest = useRef({ action: current?.action, onClose })
  useEffect(() => {
    latest.current = {
      action: current?.action ?? latest.current.action,
      onClose,
    }
  })

  const deadline = alert?.deadline
  useEffect(() => {
    if (deadline === undefined || clock >= deadline) return
    const timer = setTimeout(
      () => setClock(Date.now()),
      Math.min(Math.max(deadline - Date.now(), 0), MAX_TIMEOUT_MS),
    )
    return () => clearTimeout(timer)
  }, [deadline, clock])
  const live = alert && (deadline === undefined || clock < deadline)
  const shown = live && !alert.announceOnly ? alert : null
  const spoken = live && alert.announceOnly ? alert : null

  // The pointer on any toast holds every alert, because one leaving would move
  // the others out from under it. Kept from one alert to the next: a toast that
  // arrives under or beside a still pointer causes no event. Followed only
  // while a toast is up, since these fire on every move across the page.
  const showing = shown !== null
  const [hovered, setHovered] = useState(false)
  useEffect(() => {
    if (!showing) return
    // The pointer may already be resting on another alert's toast.
    setHovered(document.querySelector('[data-sonner-toast]:hover') !== null)
    const hover = (target: EventTarget | null) =>
      setHovered(
        target instanceof Element && !!target.closest('[data-sonner-toast]'),
      )
    const over = (event: PointerEvent) => hover(event.target)
    const out = (event: PointerEvent) => hover(event.relatedTarget)
    document.addEventListener('pointerover', over)
    document.addEventListener('pointerout', out)
    return () => {
      document.removeEventListener('pointerover', over)
      document.removeEventListener('pointerout', out)
      setHovered(false)
    }
  }, [showing])

  const [focusedId, setFocusedId] = useState<string | null>(null)
  const toastKey = useRef<string | null>(null)
  // Sonner also reports toasts that were withdrawn. Those have lost the key.
  const close = useCallback((key: string) => {
    if (toastKey.current !== key) return
    toastKey.current = null
    setFocusedId(null)
    latest.current.onClose?.()
  }, [])
  const id = shown?.id
  useEffect(() => {
    if (id === undefined) return
    toastKey.current = `player-alert-${++shownToasts}`
    const inToast = (target: EventTarget | null) =>
      target instanceof Element &&
      toastKey.current !== null &&
      target.closest('[data-sonner-toast]')?.getAttribute('data-testid') ===
        toastKey.current
    const track = (target: EventTarget | null) =>
      setFocusedId(inToast(target) ? id : null)
    const focusIn = (event: FocusEvent) => track(event.target)
    const focusOut = (event: FocusEvent) => track(event.relatedTarget)
    document.addEventListener('focusin', focusIn)
    document.addEventListener('focusout', focusOut)
    return () => {
      document.removeEventListener('focusin', focusIn)
      document.removeEventListener('focusout', focusOut)
      if (toastKey.current) toast.dismiss(toastKey.current)
      toastKey.current = null
      // A removed button takes focus with it, often without a focusout.
      setFocusedId(null)
    }
  }, [id])

  const text = shown?.text
  const detail = shown?.detail
  const persist = !!shown?.persist
  const label = shown?.action.label
  const held = persist || hovered || (id !== undefined && focusedId === id)
  useEffect(() => {
    const key = toastKey.current
    // No alert, or the player has closed this one.
    if (!key) return
    toast(text, {
      id: key,
      testId: key,
      description: detail,
      duration: Infinity,
      closeButton: persist,
      classNames: { actionButton: 'h-8! px-3!' },
      action: {
        label,
        onClick: () => {
          // A withdrawn toast can still be pressed while it animates out.
          if (toastKey.current !== key) return
          const { action } = latest.current
          close(key)
          action?.run()
        },
      },
      onDismiss: () => close(key),
    })
  }, [id, text, detail, label, persist, close])

  // Not Sonner's timer. That one ignores the keyboard, runs under the pointer
  // once a neighboring toast leaves, and stops for good after a press that
  // never ends. New text gets its own six seconds.
  useEffect(() => {
    if (id === undefined || held) return
    const timer = setTimeout(() => {
      const key = toastKey.current
      // The player has closed it.
      if (!key) return
      // Sonner takes a frame or two to dismiss. Closing first stops an update
      // in between from bringing the toast back.
      close(key)
      toast.dismiss(key)
    }, ALERT_MS)
    return () => clearTimeout(timer)
  }, [id, text, detail, held, close])

  const spokenId = spoken?.id
  useEffect(() => {
    if (spokenId === undefined) return
    const timer = setTimeout(() => latest.current.onClose?.(), ALERT_MS)
    return () => clearTimeout(timer)
  }, [spokenId])

  // Sonner's own live region announces the toasts. This one is for the rest,
  // and is always here because a region that arrives with its text is not
  // read out. aria-live also keeps it readable behind an open dialog.
  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className="sr-only"
    >
      {spoken?.text}
    </div>
  )
}
