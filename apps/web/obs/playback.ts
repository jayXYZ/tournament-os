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
  // Browser connectivity is advisory. A new Convex connection is stronger
  // evidence than a stale OS network flag, especially on multi-homed LANs.
  let offlineAt: number | undefined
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
    if (
      suspended ||
      offlineAt === state.connectionCount ||
      !state.isWebSocketConnected
    ) {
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
    lastTick = Date.now()
    const current = generation
    const nonce = crypto.getRandomValues(new Uint32Array(4)).join('-')
    unsubscribe = client.onUpdate(
      api.tournaments.broadcast.source,
      { sourceKey, nonce },
      (value) => {
        if (generation !== current) return
        // A queued update can beat the first watchdog tick after sleep.
        if (missedTicks(Date.now())) return wake()
        paint(validFrame(value) ? value : blank)
      },
      () => {
        if (generation === current) clear()
      },
    )
  }

  function missedTicks(now: number) {
    return (
      document.visibilityState === 'visible' &&
      (now - lastTick > 4000 || now < lastTick)
    )
  }
  function wake() {
    lastTick = Date.now()
    suspended = false
    offlineAt = undefined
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
    offlineAt = client.connectionState().connectionCount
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
    if (!suspended && missedTicks(now)) wake()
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
