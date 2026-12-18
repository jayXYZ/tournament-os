import { createContext, useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'

type Insets = Record<'top' | 'right' | 'bottom' | 'left', number>
const SafeArea = createContext<Insets | undefined>(undefined)

// Portaled menus use numeric collision padding rather than CSS. Read the
// document insets once per resize, sharing them even across React portals.
export function SafeAreaProvider({ children }: { children: ReactNode }) {
  const [padding, setPadding] = useState<Insets>()
  useEffect(() => {
    function update() {
      const style = getComputedStyle(document.documentElement)
      const inset = (side: string) =>
        parseFloat(style.getPropertyValue('--safe-' + side)) || 0
      const top = inset('top'),
        right = inset('right'),
        bottom = inset('bottom'),
        left = inset('left')
      // Keep room for the popper's 4px translation and focus outlines.
      setPadding(
        top || right || bottom || left
          ? {
              top: top + 4,
              right: right + 4,
              bottom: bottom + 4,
              left: left + 4,
            }
          : undefined,
      )
    }
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  return <SafeArea value={padding}>{children}</SafeArea>
}

export function useSafeAreaPadding() {
  return useContext(SafeArea)
}
