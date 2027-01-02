import {
  HeadContent,
  Outlet,
  Scripts,
  createRootRouteWithContext,
  useRouteContext,
} from '@tanstack/react-router'
import { ClerkProvider, useAuth } from '@clerk/tanstack-react-start'
import { shadcn } from '@clerk/ui/themes'
import { TanStackRouterDevtools } from '@tanstack/react-router-devtools'
import { ConvexClerkAuthProvider } from '@paper-pairings/core'
import type * as React from 'react'
import type { ConvexReactClient } from 'convex/react'
import { SafeAreaProvider } from '@/components/shared/safe-area'
import { AccountSetup } from '@/components/account-setup'
import { MatchSurfaceProvider } from '@/components/player-alerts/match-surface'
import { SeatSurfaceProvider } from '@/components/player-alerts/seat-surface'
import { PlayerAlerts } from '@/components/player-alerts/player-alerts'
import { ThemeProvider } from '@/components/theme-provider'
import { Toaster } from '@/components/ui/sonner'
import { EnsureUserRowProvider } from '@/hooks/use-ensure-user-row'
import appCss from '@/styles/app.css?url'

export const Route = createRootRouteWithContext<{
  convexClient: ConvexReactClient
}>()({
  head: () => ({
    meta: [
      {
        charSet: 'utf-8',
      },
      {
        name: 'viewport',
        content: 'width=device-width, initial-scale=1, viewport-fit=cover',
      },
      {
        title: 'Paper Pairings',
      },
      {
        name: 'description',
        content:
          'Organizer workspaces and event operations for Magic tournaments.',
      },
    ],
    links: [
      { rel: 'stylesheet', href: appCss },
      {
        rel: 'apple-touch-icon',
        sizes: '180x180',
        href: '/apple-touch-icon.png',
      },
      {
        rel: 'icon',
        type: 'image/png',
        sizes: '32x32',
        href: '/favicon-32x32.png',
      },
      {
        rel: 'icon',
        type: 'image/png',
        sizes: '16x16',
        href: '/favicon-16x16.png',
      },
      { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
      { rel: 'manifest', href: '/site.webmanifest' },
      { rel: 'icon', href: '/favicon.ico' },
    ],
  }),
  component: RootComponent,
})

function RootComponent() {
  const context = useRouteContext({ from: Route.id })

  return (
    // The shadcn theme reads this app's CSS tokens, so Clerk's widgets follow
    // the light/dark toggle along with everything else. @clerk/ui reads the
    // theme's own cssLayerName on mount but loses it on the provider's first
    // update. Unlayered Clerk styles would then override the Tailwind
    // utilities the theme relies on, so the layer is named here too.
    //
    // Without these URLs, Clerk sends people to its hosted accounts.<domain>
    // pages, which can't exist on a vercel.app domain.
    <ClerkProvider
      appearance={{ theme: shadcn, cssLayerName: 'components' }}
      signInUrl="/sign-in"
      signUpUrl="/sign-up"
    >
      <ConvexClerkAuthProvider client={context.convexClient} useAuth={useAuth}>
        {/* The app's sign-in runs here, once Convex verifies the viewer, so
            every signed-in page — player pages included — starts with the
            users row in place and the viewer's enrolled entries claimed. */}
        <EnsureUserRowProvider>
          <RootDocument>
            <Outlet />
          </RootDocument>
        </EnsureUserRowProvider>
      </ConvexClerkAuthProvider>
    </ClerkProvider>
  )
}

function RootDocument({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning: the ThemeProvider's pre-hydration script adds
    // the theme class before React hydrates, so the html class attribute
    // legitimately differs from the server-rendered markup.
    <html
      lang="en"
      className="h-full antialiased font-sans"
      suppressHydrationWarning
    >
      <head>
        <HeadContent />
      </head>
      <body className="min-h-full flex flex-col">
        <ThemeProvider>
          <SafeAreaProvider>
            <MatchSurfaceProvider>
              <SeatSurfaceProvider>
                {children}
                <AccountSetup />
                <PlayerAlerts />
              </SeatSurfaceProvider>
            </MatchSurfaceProvider>
            {/* The app's only Toaster. A second would show each toast twice. */}
            <Toaster />
          </SafeAreaProvider>
        </ThemeProvider>
        {import.meta.env.DEV && (
          <TanStackRouterDevtools position="bottom-right" />
        )}
        <Scripts />
      </body>
    </html>
  )
}
