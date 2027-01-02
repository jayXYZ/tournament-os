import { useRef, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useQuery } from 'convex/react'
import { useAuthedQueryArgs, useViewerAuthGate } from '@paper-pairings/core'
import {
  LogIn,
  LogOut,
  Plus,
  Settings,
  ShieldCheck,
  UserRound,
} from 'lucide-react'
import { api } from '@paper-pairings/backend/convex/_generated/api'

import { ModeToggle } from '@/components/mode-toggle'
import { CreateOrganizationDialog } from '@/components/organizer-workspace/create-organization-dialog'
import { workspaceSelection } from '@/components/organizer-workspace/workspace-storage'
import { useTheme } from '@/components/theme-provider'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Spinner } from '@/components/ui/spinner'
import { restoreDialogFocus } from '@/lib/restore-dialog-focus'
import { useAppAuth } from '@/lib/use-app-auth'

const themes = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
] as const

// The site header's account corner: one avatar menu when signed in. Signed
// out, sign-in stays a visible button beside the theme toggle.
export function AccountMenu() {
  const { user, loading, refreshAuth, signOut } = useAppAuth()

  if (loading) {
    return (
      <Button type="button" variant="outline" size="icon" disabled>
        <Spinner />
        <span className="sr-only">Loading authentication</span>
      </Button>
    )
  }

  if (!user) {
    return (
      <>
        <Button
          type="button"
          variant="outline"
          onClick={() => void refreshAuth({ ensureSignedIn: true })}
        >
          <LogIn data-icon="inline-start" />
          Sign in
        </Button>
        <ModeToggle />
      </>
    )
  }

  return <SignedInMenu user={user} onSignOut={() => void signOut()} />
}

function SignedInMenu({
  user,
  onSignOut,
}: {
  user: NonNullable<ReturnType<typeof useAppAuth>['user']>
  onSignOut: () => void
}) {
  const { theme, setTheme } = useTheme()
  const navigate = useNavigate()
  const trigger = useRef<HTMLButtonElement>(null)
  const [creating, setCreating] = useState(false)
  const [failedPhoto, setFailedPhoto] = useState<string>()
  // Only the menu shows these, so nothing is read until someone reaches for
  // it. Until Convex has the session they answer with empty lists, which would
  // offer a member a first organization.
  const [wanted, setWanted] = useState(false)
  const args = useAuthedQueryArgs(wanted ? {} : null)
  const viewer = useViewerAuthGate({ user, loading: false })
  // listMine leaves out suspended organizations. Their members still need the
  // workspace, which tells them why it is suspended.
  const organizations = useQuery(api.organizations.listMine, args)
  const suspended = useQuery(api.organizations.listSuspended, args)
  const memberships =
    organizations && suspended && organizations.length + suspended.length

  return (
    <>
      {/* Reaching for the avatar starts the reads early. Opening starts them
          too, since a click can arrive with no hover or focus before it. */}
      <DropdownMenu onOpenChange={(open) => open && setWanted(true)}>
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
            type="button"
            variant="outline"
            size="icon"
            className="rounded-full p-px"
            onPointerEnter={() => setWanted(true)}
            onFocus={() => setWanted(true)}
          >
            {user.imageUrl && user.imageUrl !== failedPhoto ? (
              <img
                src={user.imageUrl}
                alt=""
                className="size-full rounded-full object-cover"
                onError={() => setFailedPhoto(user.imageUrl)}
              />
            ) : (
              <UserRound />
            )}
            <span className="sr-only">Open user menu</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="w-60"
          // Leave focus in the dialog when that's what closed the menu.
          onCloseAutoFocus={(event) => creating && event.preventDefault()}
        >
          <DropdownMenuLabel className="truncate">
            {user.email ?? 'Player account'}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {memberships === undefined && viewer !== 'unverified' && (
            // Holds the place of the item below, so the rest of the menu
            // doesn't move under the pointer when the answer arrives. An
            // unverified session never gets one.
            <DropdownMenuItem disabled>
              <Spinner />
              Loading organizations
            </DropdownMenuItem>
          )}
          {!!memberships && (
            <DropdownMenuItem asChild>
              <Link to="/admin">
                <ShieldCheck />
                Organizer workspace
              </Link>
            </DropdownMenuItem>
          )}
          {memberships === 0 && (
            <DropdownMenuItem onSelect={() => setCreating(true)}>
              <Plus />
              Create an organization
            </DropdownMenuItem>
          )}
          <DropdownMenuItem asChild>
            <Link to="/settings">
              <Settings />
              Account settings
            </Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuRadioGroup value={theme} aria-label="Theme">
            <DropdownMenuLabel>Theme</DropdownMenuLabel>
            {themes.map(({ value, label }) => (
              <DropdownMenuRadioItem
                key={value}
                value={value}
                onSelect={(event) => {
                  // Stay open so the change can be seen and compared.
                  event.preventDefault()
                  setTheme(value)
                }}
              >
                {label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onSignOut}>
            <LogOut />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <CreateOrganizationDialog
        open={creating}
        onOpenChange={setCreating}
        // The menu item that opened it is gone, so return to the avatar.
        onCloseAutoFocus={(event) => restoreDialogFocus(event, trigger.current)}
        onCreated={(organizationId) => {
          workspaceSelection.write(organizationId)
          // A slow request can finish after they sign out or leave. The address
          // changes first, while the next page loads and this one still shows.
          if (trigger.current && window.location.pathname === '/')
            void navigate({ to: '/admin' })
        }}
      />
    </>
  )
}
