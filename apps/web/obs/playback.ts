import { api } from '@paper-pairings/backend/convex/_generated/api'
import { validFrame } from './validate'
import type { Graphic } from '../src/components/broadcast/graphic/broadcast-graphic'
import type { ConvexClient } from 'convex/browser'

const blank = { kind: 'blank' } as const

// Keep the socket open, but retire its query before every reconnect. A
// client cache hit or a late callback cannot authorize an old frame.
export function play(
  client: ConvexClient,
  sourceKey: string,
  paint: (graphic: Graphic) => void,
  fade: (lost: boolean) => void,
) {
  let generation = 0
  let connection: number | undefined
  let unsubscribe: (() => void) | undefined
  let hide: number | undefined
  let lastTick = Date.now()
  let offline = !navigator.onLine
  let suspended = false

  function retire() {
    generation++
    unsubscribe?.()
    unsubscribe = undefined
    connection = undefined
  }

  function clear() {
    window.clearTimeout(hide)
    hide = undefined
    fade(false)
    paint(blank)
  }

  function sync(force = false) {
    const state = client.connectionState()
    if (suspended || offline || !state.isWebSocketConnected) {
      if (connection !== undefined) {
        retire()
        fade(true)
        hide = window.setTimeout(clear, 2000)
      }
      if (force) clear()
      return
    }
    if (!force && connection === state.connectionCount) return
    retire()
    clear()
    connection = state.connectionCount
    const current = generation
    const nonce = crypto.getRandomValues(new Uint32Array(4)).join('-')
    unsubscribe = client.onUpdate(
      api.tournaments.broadcast.source,
      { sourceKey, nonce },
      (value) => {
        if (generation === current) paint(validFrame(value) ? value : blank)
      },
      () => {
        if (generation === current) clear()
      },
    )
  }

  function wake() {
    lastTick = Date.now()
    suspended = false
    offline = !navigator.onLine
    sync(true)
  }
  function visibility() {
    if (document.visibilityState === 'visible') wake()
  }
  function pageShow(event: PageTransitionEvent) {
    if (event.persisted) wake()
  }
  function pageHide() {
    suspended = true
    sync(true)
  }
  function lost() {
    offline = true
    sync()
  }

  const stop = client.subscribeToConnectionState(() => sync())
  window.addEventListener('pageshow', pageShow)
  window.addEventListener('pagehide', pageHide)
  window.addEventListener('offline', lost)
  window.addEventListener('online', wake)
  document.addEventListener('visibilitychange', visibility)
  // A computer can sleep without hiding its foreground browser source.
  const watch = window.setInterval(() => {
    const now = Date.now()
    if (!suspended && (now - lastTick > 4000 || now < lastTick)) wake()
    lastTick = now
  }, 1000)
  sync()
  return () => {
    stop()
    retire()
    clear()
    window.clearInterval(watch)
    window.removeEventListener('pageshow', pageShow)
    window.removeEventListener('pagehide', pageHide)
    window.removeEventListener('offline', lost)
    window.removeEventListener('online', wake)
    document.removeEventListener('visibilitychange', visibility)
  }
}
