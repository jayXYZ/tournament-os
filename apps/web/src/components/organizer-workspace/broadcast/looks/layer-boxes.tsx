import { useRef } from 'react'
import { TEMPLATE_SIZES } from '@paper-pairings/shared/broadcast-look'
import { moved, resized } from './layers'
import type { ChangeLayer, Corner, DraftLayer } from './layers'
import type { Box, TemplateKind } from '@paper-pairings/shared/broadcast-look'
import type { KeyboardEvent, PointerEvent } from 'react'

const ARROWS: Partial<Record<string, [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}
const CORNERS: Array<Corner> = [
  { left: true, top: true },
  { left: false, top: true },
  { left: true, top: false },
  { left: false, top: false },
]
// A finger is never still, so a tap to select must not nudge the layer.
const STILL = 4
// Screen pixels, whatever the size the overlay is drawn at.
const HANDLE = 32

// Invisible handles over the real overlay. Pointer events cover a mouse, a
// finger and a pencil alike. The layer list is the way in for a keyboard or a
// screen reader.
export function LayerBoxes({
  kind,
  layers,
  onChange,
  onSelect,
  scale,
  selected,
}: {
  kind: TemplateKind
  layers: Array<DraftLayer>
  onChange: ChangeLayer
  onSelect: (id: number) => void
  scale: number
  selected: number | null
}) {
  const drag = useRef<{
    // A handle outlives its layer when another one is selected.
    id: number
    element: HTMLElement
    pointer: number
    x: number
    y: number
    box: Box
    moving: boolean
  } | null>(null)

  const handlers = (
    { box, id }: DraftLayer,
    place: (box: Box, dx: number, dy: number) => Box,
  ) => {
    const stop = ({ currentTarget, pointerId }: PointerEvent<HTMLElement>) => {
      const { element, pointer } = drag.current ?? {}
      if (element === currentTarget && pointer === pointerId)
        drag.current = null
    }
    return {
      // Pressing any of them takes the focus, so the arrow keys work after it.
      tabIndex: -1,
      onKeyDown: (event: KeyboardEvent) => {
        const next = arrowMove(event, box, kind)
        if (next) onChange(id, { box: next })
      },
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        if (event.button !== 0) return
        event.stopPropagation()
        // A palm or a second finger never takes over a drag.
        const active = drag.current
        if (active?.element.hasPointerCapture(active.pointer)) return
        const { clientX: x, clientY: y, currentTarget, pointerId } = event
        currentTarget.setPointerCapture(pointerId)
        onSelect(id)
        drag.current = {
          id,
          element: currentTarget,
          pointer: pointerId,
          x,
          y,
          box,
          moving: false,
        }
      },
      onPointerMove: (event: PointerEvent<HTMLElement>) => {
        const from = drag.current
        if (from?.pointer !== event.pointerId) return
        const dx = event.clientX - from.x
        const dy = event.clientY - from.y
        if (!from.moving && Math.hypot(dx, dy) < STILL) return
        from.moving = true
        onChange(from.id, { box: place(from.box, dx / scale, dy / scale) })
      },
      onPointerUp: stop,
      onPointerCancel: stop,
      onLostPointerCapture: stop,
    }
  }

  // The smallest on top, so a full-size image never hides what is over it.
  const order = [...layers].sort(
    ({ box: a }, { box: b }) => b.w * b.h - a.w * a.h,
  )
  const current = layers.find(({ id }) => id === selected)
  return (
    <>
      {order.map((layer) => {
        const { box, id } = layer
        // Room for a finger around the selected one.
        const around = (length: number) =>
          id === selected ? Math.min(0, (length - HANDLE / scale) / 2) : 0
        return (
          <div
            key={id}
            data-layer={id}
            className="absolute touch-none outline-none"
            style={{
              left: box.x,
              top: box.y,
              width: box.w,
              height: box.h,
              cursor: 'move',
              // As thick on screen however small the overlay is drawn.
              boxShadow:
                id === selected
                  ? `inset 0 0 0 ${2 / scale}px var(--iris-9), 0 0 0 ${1 / scale}px #fff`
                  : undefined,
            }}
            {...handlers(layer, (from, dx, dy) => moved(from, kind, dx, dy))}
          >
            <div
              className="absolute"
              style={{ inset: `${around(box.h)}px ${around(box.w)}px` }}
            />
          </div>
        )
      })}
      {current &&
        CORNERS.map((corner) => {
          const { hidden, style } = handlePlace(
            current.box,
            kind,
            corner,
            scale,
          )
          return (
            <div
              key={`${corner.left}${corner.top}`}
              data-corner={`${corner.top ? 'top' : 'bottom'}-${corner.left ? 'left' : 'right'}`}
              className="absolute flex touch-none outline-none"
              style={{
                ...style,
                cursor:
                  corner.left === corner.top ? 'nwse-resize' : 'nesw-resize',
                // Still there, because a drag ends if its element goes.
                ...(hidden && { opacity: 0, pointerEvents: 'none' }),
              }}
              {...handlers(current, (from, dx, dy) =>
                resized(from, kind, corner, dx, dy),
              )}
            >
              <span
                className="rounded-full bg-white"
                style={{
                  width: 12 / scale,
                  height: 12 / scale,
                  boxShadow: `inset 0 0 0 ${2 / scale}px var(--iris-9)`,
                }}
              />
            </div>
          )
        })}
    </>
  )
}

// Outside the layer, so a small one can still be dragged. Where the overlay
// ends, inside it, unless the layer has no room for both.
export function handlePlace(
  { h, w, x, y }: Box,
  kind: TemplateKind,
  { left, top }: Corner,
  scale: number,
) {
  const { height, width } = TEMPLATE_SIZES[kind]
  const size = HANDLE / scale
  const along = (from: number, length: number, end: number, first: boolean) => {
    const outside = first ? from >= size : from + length + size <= end
    const at = first
      ? from - (outside ? size : 0)
      : from + length - (outside ? 0 : size)
    // The dot touches the corner from whichever side it is on.
    return { at, dot: outside === first ? 'flex-end' : 'flex-start', outside }
  }
  const across = along(x, w, width, left)
  const down = along(y, h, height, top)
  return {
    hidden: !across.outside && !down.outside && Math.max(w, h) < size * 3,
    style: {
      left: across.at,
      top: down.at,
      width: size,
      height: size,
      justifyContent: across.dot,
      alignItems: down.dot,
    },
  }
}

export function arrowMove(event: KeyboardEvent, box: Box, kind: TemplateKind) {
  const arrow = ARROWS[event.key]
  if (!arrow) return null
  event.preventDefault()
  const step = event.shiftKey ? 10 : 1
  return moved(box, kind, arrow[0] * step, arrow[1] * step)
}
