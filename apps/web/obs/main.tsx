import { ConvexClient } from 'convex/browser'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { BroadcastGraphicView } from '../src/components/broadcast/graphic/broadcast-graphic'
import { play } from './playback'
import type { Graphic } from '../src/components/broadcast/graphic/broadcast-graphic'

const output = document.getElementById('output')!
const root = createRoot(output, {
  onUncaughtError: () => {
    output.style.visibility = 'hidden'
  },
})
const blank = { kind: 'blank' } as const

function paint(graphic: Graphic) {
  output.style.visibility = ''
  flushSync(() => {
    root.render(<BroadcastGraphicView graphic={graphic} />)
  })
}

// Warm local fonts while blank. A failed font must not block a score.
void document.fonts.load('700 1em "Geist Variable"', 'AÅŁ').catch(() => {})

const url = import.meta.env.VITE_CONVEX_URL
let client: ConvexClient | undefined
let stop: (() => void) | undefined
function mount() {
  stop?.()
  stop = undefined
  paint(blank)
  const sourceKey = location.hash.slice(1)
  if (!url || !/^[0-9A-HJKMNP-TV-Z]{32}$/.test(sourceKey)) return
  client ??= new ConvexClient(url, { logger: false })
  stop = play(client, sourceKey, paint, (lost) =>
    output.classList.toggle('disconnected', lost),
  )
}

window.addEventListener('hashchange', mount)
mount()
