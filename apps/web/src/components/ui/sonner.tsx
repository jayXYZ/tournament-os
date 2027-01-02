import { Toaster as Sonner } from 'sonner'
import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from 'lucide-react'
import type { ToasterProps } from 'sonner'
import { useTheme } from '@/components/theme-provider'

const Toaster = ({ ...props }: ToasterProps) => {
  // Follow the app's mode toggle, not the OS preference, so toasts match the
  // surface they appear on.
  const { theme } = useTheme()

  return (
    <Sonner
      theme={theme}
      // Timers run on every toast, so one behind another could expire unread.
      expand
      visibleToasts={6}
      offset={{
        bottom: 'calc(var(--bottom-clearance) + 24px)',
        right: 'calc(var(--safe-right) + 24px)',
      }}
      mobileOffset={{
        bottom: 'calc(var(--bottom-clearance) + 16px)',
        right: 'calc(max(var(--safe-left),var(--safe-right)) + 16px)',
        left: 'calc(max(var(--safe-left),var(--safe-right)) + 16px)',
      }}
      // An open dialog turns the pointer off for the rest of the page. Toasts
      // show above it, so they have to work there.
      className="toaster group pointer-events-auto"
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 motion-safe:animate-spin" />,
      }}
      style={
        {
          '--normal-bg': 'var(--popover)',
          '--normal-text': 'var(--popover-foreground)',
          '--normal-border': 'var(--border)',
          '--border-radius': 'var(--radius)',
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: 'cn-toast',
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
