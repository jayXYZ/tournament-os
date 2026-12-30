import { useRef } from 'react'
import { moved, resized } from './layers'
import type { Corner, DraftLayer } from './layers'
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

// Invisible handles over the real overlay. Pointer events cover a mouse, a
// finger and a pencil alike.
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
  onChange: (index: number, layer: DraftLayer) => void
  onSelect: (index: number) => void
  scale: number
  selected: number | null
}) {
  const drag = useRef<{
    x: number
    y: number
    box: Box
    moving: boolean
  } | null>(null)

  const handlers = (
    index: number,
    place: (box: Box, dx: number, dy: number) => Box,
  ) => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return
      event.stopPropagation()
      event.currentTarget.setPointerCapture(event.pointerId)
      onSelect(index)
      const { clientX: x, clientY: y } = event
      drag.current = { x, y, box: layers[index].box, moving: false }
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const from = drag.current
      if (!from) return
      const dx = event.clientX - from.x
      const dy = event.clientY - from.y
      if (!from.moving && Math.hypot(dx, dy) < STILL) return
      from.moving = true
      const box = place(from.box, dx / scale, dy / scale)
      onChange(index, { ...layers[index], box })
    },
    onPointerUp: () => (drag.current = null),
    onPointerCancel: () => (drag.current = null),
  })

  // The smallest on top, so a full-size image never hides what is over it.
  const order = layers
    .map(({ box }, index) => ({ box, index }))
    .sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h)
  const current = selected === null ? undefined : layers.at(selected)
  return (
    <>
      {order.map(({ box, index }) => (
        <div
          key={index}
          // The layer list is the way in for a keyboard or a screen reader.
          tabIndex={-1}
          data-layer={index}
          className="absolute touch-none outline-none"
          style={{
            left: box.x,
            top: box.y,
            width: box.w,
            height: box.h,
            cursor: 'move',
            // As thick on screen however small the overlay is drawn.
            boxShadow:
              index === selected
                ? `inset 0 0 0 ${2 / scale}px var(--iris-9), 0 0 0 ${1 / scale}px #fff`
                : undefined,
          }}
          {...handlers(index, (from, dx, dy) => moved(from, kind, dx, dy))}
          onKeyDown={(event) => {
            const box2 = arrowMove(event, layers[index].box, kind)
            if (box2) onChange(index, { ...layers[index], box: box2 })
          }}
        />
      ))}
      {current &&
        selected !== null &&
        CORNERS.map((corner) => (
          <div
            key={`${corner.left}${corner.top}`}
            data-corner={`${corner.top ? 'top' : 'bottom'}-${corner.left ? 'left' : 'right'}`}
            className="absolute grid size-8 touch-none place-items-center"
            style={{
              left: current.box.x + (corner.left ? 0 : current.box.w),
              top: current.box.y + (corner.top ? 0 : current.box.h),
              transform: `translate(-50%, -50%) scale(${1 / scale})`,
              cursor:
                corner.left === corner.top ? 'nwse-resize' : 'nesw-resize',
            }}
            {...handlers(selected, (from, dx, dy) =>
              resized(from, kind, corner, dx, dy),
            )}
          >
            <span className="size-3 rounded-full bg-white ring-2 ring-iris-9" />
          </div>
        ))}
    </>
  )
}

export function arrowMove(event: KeyboardEvent, box: Box, kind: TemplateKind) {
  const arrow = ARROWS[event.key]
  if (!arrow) return null
  event.preventDefault()
  const step = event.shiftKey ? 10 : 1
  return moved(box, kind, arrow[0] * step, arrow[1] * step)
}
