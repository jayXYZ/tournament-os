import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  useConvex,
  useQuery_experimental as useObservation,
} from 'convex/react'
import { mutationErrorMessage, useLivePlayerWrite } from '@paper-pairings/core'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import type {
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
} from 'convex/server'

// Unique even for two reconnects in a tick. A cached subscription from
// before a gap is never proof of the viewer on this socket.
let serial = Date.now()
function newVisit(socket: number, verified: boolean) {
  return {
    observation: ++serial,
    socket,
    verified,
    visible:
      typeof document !== 'undefined' && !document.hidden && navigator.onLine,
  }
}

export function useSignal(subject: string, verified = true) {
  const client = useConvex()
  // Never start a realtime client from an SSR render. Only connection
  // transitions matter, not the counters for unrelated requests.
  const listen = useCallback(
    (notify: () => void) => client.subscribeToConnectionState(notify),
    [client],
  )
  const connectionCount = useSyncExternalStore(
    listen,
    () => client.connectionState().connectionCount,
    () => -1,
  )
  const isWebSocketConnected = useSyncExternalStore(
    listen,
    () => client.connectionState().isWebSocketConnected,
    () => false,
  )
  const [visit, setVisit] = useState(() => newVisit(connectionCount, verified))
  const current = useRef(visit)
  const mounted = useRef(false)
  const lastTick = useRef(0)
  const access = useRef(0)
  const refresh = useCallback(() => {
    if (!mounted.current) return
    lastTick.current = Date.now()
    current.current = newVisit(
      client.connectionState().connectionCount,
      verified,
    )
    setVisit(current.current)
  }, [client, verified])
  useLayoutEffect(() => {
    mounted.current = true
    // A laptop can sleep with the desk still visible. Fence requests that
    // were waiting for a token as well as any buffered life input.
    lastTick.current = Date.now()
    const watchdog = window.setInterval(() => {
      const now = Date.now()
      if (
        !document.hidden &&
        (now < lastTick.current || now - lastTick.current > 4_000)
      )
        refresh()
      lastTick.current = now
    }, 1_000)
    const interrupt = () => {
      access.current++
    }
    window.addEventListener('offline', interrupt)
    window.addEventListener('pagehide', interrupt)
    const events = ['online', 'offline', 'pageshow', 'pagehide']
    for (const name of events) window.addEventListener(name, refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      mounted.current = false
      window.clearInterval(watchdog)
      window.removeEventListener('offline', interrupt)
      window.removeEventListener('pagehide', interrupt)
      for (const name of events) window.removeEventListener(name, refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [refresh])
  useLayoutEffect(() => {
    if (visit.socket !== connectionCount || visit.verified !== verified) {
      access.current++
      refresh()
    }
  }, [connectionCount, refresh, verified, visit])
  const connected =
    verified &&
    visit.verified &&
    visit.socket === connectionCount &&
    visit.visible &&
    isWebSocketConnected
  const viewer = useObservation({
    query: api.users.viewerSubject,
    args: connected ? { observation: visit.observation } : 'skip',
  })
  const ready =
    connected && viewer.status === 'success' && viewer.data === subject
  const nonce = visit.observation + '-' + connectionCount
  const authorized = useRef<typeof visit | null>(null)
  useLayoutEffect(() => {
    if (ready) authorized.current = visit
    else if (authorized.current === visit && connected) {
      // The authenticated viewer can disappear on the same socket.
      authorized.current = null
      access.current++
      refresh()
    }
  }, [connected, ready, refresh, visit])
  const epoch = access.current
  // Clear, revoke and consent withdrawals may finish when the operator
  // switches to OBS. Keep the same account, socket and HTTP deadline.
  function sameConnection() {
    const socket = client.connectionState()
    return (
      ready &&
      mounted.current &&
      epoch === access.current &&
      navigator.onLine &&
      socket.isWebSocketConnected &&
      socket.connectionCount === connectionCount
    )
  }
  function active() {
    const gap = Date.now() - lastTick.current
    return (
      sameConnection() &&
      authorized.current === visit &&
      gap >= 0 &&
      gap <= 4_000 &&
      current.current === visit &&
      !document.hidden
    )
  }
  return {
    subject,
    nonce,
    ready,
    active,
    sameConnection,
    refresh,
    status: !connected
      ? 'Disconnected'
      : viewer.status === 'pending'
        ? 'Checking connection…'
        : 'Session changed',
  }
}
export type Signal = ReturnType<typeof useSignal>

// Emergency actions have their own instance so a slow Take never locks Clear.
export function useCommand(
  signal: Signal,
  mode: 'foreground' | 'safety' = 'foreground',
) {
  const write = useLivePlayerWrite(signal.subject, 8_000)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pending = useRef(false)
  const attached = useRef(false)
  useLayoutEffect(() => {
    attached.current = true
    return () => {
      attached.current = false
    }
  }, [])
  async function run<TMutation extends FunctionReference<'mutation'>>(
    mutation: TMutation,
    args: FunctionArgs<TMutation>,
    success?: (value: FunctionReturnType<TMutation>) => void,
    options?: {
      failure?: (message: string) => void
      retainClaim?: boolean
      guard?: () => boolean
    },
  ) {
    if (pending.current) return
    const fail = options?.failure ?? setError
    if (!signal.active()) {
      signal.refresh()
      fail('The connection changed. Check the latest state and try again.')
      return
    }
    pending.current = true
    setBusy(true)
    setError(null)
    try {
      const active = () =>
        attached.current &&
        (options?.guard?.() ?? true) &&
        (mode === 'safety' ? signal.sameConnection() : signal.active())
      const value = await write(mutation, args, active)
      // A hidden tab may receive the only copy of a committed writer
      // token. Its original visit still requires a review before use.
      if (
        active() ||
        (options?.retainClaim && attached.current && signal.sameConnection())
      )
        success?.(value)
    } catch (err) {
      fail(
        mutationErrorMessage(
          err,
          'Could not confirm. Check the latest state before trying again.',
        ),
      )
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  const dismiss = useCallback(() => setError(null), [])
  return { busy, run, error, dismiss }
}
export type Command = ReturnType<typeof useCommand>
