import { useRef, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useConvexAuth, useQuery } from 'convex/react'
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
  const [photoFailed, setPhotoFailed] = useState(false)
  // Until Convex has the session these answer with empty lists, which would
  // offer a member a first organization.
  const { isAuthenticated } = useConvexAuth()
  const args = isAuthenticated ? {} : 'skip'
  // listMine leaves out suspended organizations. Their members still need the
  // workspace, which tells them why it is suspended.
  const organizations = useQuery(api.organizations.listMine, args)
  const suspended = useQuery(api.organizations.listSuspended, args)
  const memberships =
    organizations && suspended && organizations.length + suspended.length
  const name = [user.firstName, user.lastName].filter(Boolean).join(' ')

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
            type="button"
            variant="outline"
            size="icon"
            className="overflow-hidden rounded-full"
          >
            {user.imageUrl && !photoFailed ? (
              <img
                src={user.imageUrl}
                alt=""
                className="size-full object-cover"
                onError={() => setPhotoFailed(true)}
              />
            ) : (
              <UserRound />
            )}
            <span className="sr-only">Open user menu</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuLabel>
            <span className="block truncate text-foreground">
              {name || 'Player account'}
            </span>
            {user.email && <span className="block truncate">{user.email}</span>}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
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
          void navigate({ to: '/admin' })
        }}
      />
    </>
  )
}
