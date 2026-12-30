import '@fontsource-variable/instrument-sans/index.css'
import { useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'

// A whole overlay drawn at its real size, then shrunk to the space there is.
// The checkerboard is what OBS shows through: cameras, or another source.
export function Scaled({
  children,
  height,
  width,
}: {
  children: (scale: number) => ReactNode
  height: number
  width: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState(0)
  useLayoutEffect(() => {
    const box = ref.current!
    const measure = () => setRoom(box.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => observer.disconnect()
  }, [])
  const scale = Math.min(1, room / width)
  return (
    <div ref={ref} className="w-full">
      <div
        className="relative overflow-hidden"
        style={{
          width: width * scale,
          height: height * scale,
          background:
            'repeating-conic-gradient(#8a8a8a 0 25%, #a0a0a0 0 50%) 0 0 / 24px 24px',
        }}
      >
        {scale > 0 && (
          <div
            className="absolute top-0 left-0 origin-top-left"
            style={{ width, height, transform: `scale(${scale})` }}
          >
            {children(scale)}
          </div>
        )}
      </div>
    </div>
  )
}
