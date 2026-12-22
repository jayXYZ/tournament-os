import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import {
  useConvex,
  useConvexConnectionState,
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
  const { connectionCount, isWebSocketConnected } = useConvexConnectionState()
  const [visit, setVisit] = useState(() => newVisit(connectionCount, verified))
  const current = useRef(visit)
  const mounted = useRef(false)
  const lastTick = useRef(0)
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
    const events = ['online', 'offline', 'pageshow', 'pagehide']
    for (const name of events) window.addEventListener(name, refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      mounted.current = false
      window.clearInterval(watchdog)
      for (const name of events) window.removeEventListener(name, refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [refresh])
  useLayoutEffect(() => {
    if (visit.socket !== connectionCount || visit.verified !== verified)
      refresh()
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
  function active() {
    const socket = client.connectionState()
    const gap = Date.now() - lastTick.current
    return (
      ready &&
      gap >= 0 &&
      gap <= 4_000 &&
      mounted.current &&
      current.current === visit &&
      !document.hidden &&
      navigator.onLine &&
      socket.isWebSocketConnected &&
      socket.connectionCount === connectionCount
    )
  }
  return {
    subject,
    nonce,
    ready,
    active,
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
export function useCommand(signal: Signal) {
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
  ) {
    if (pending.current || !signal.active()) return
    pending.current = true
    setBusy(true)
    setError(null)
    try {
      const active = () => attached.current && signal.active()
      const value = await write(mutation, args, active)
      if (active()) success?.(value)
    } catch (err) {
      setError(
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
  return { busy, run, error }
}
export type Command = ReturnType<typeof useCommand>
