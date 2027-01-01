import { useState } from 'react'
import { Check, ChevronsUpDown, Plus } from 'lucide-react'
import { toast } from 'sonner'

import { CreateOrganizationDialog } from './create-organization-dialog'
import { useOrganization } from './organization-context'
import { cn } from '@/lib/utils'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar'

/**
 * The organizer workspace switcher, pinned to the sidebar footer the way the
 * WorkOS dashboard pins its workspace: a letter tile, the name, and a
 * chevron. In the icon rail only the tile remains, and the menu opens beside
 * it.
 */
export function OrganizationSwitcher() {
  const {
    organizations,
    selectedOrganizationId,
    selectedOrganization,
    selectOrganization,
  } = useOrganization()

  const { isMobile, state } = useSidebar()
  const [open, setOpen] = useState(false)

  return (
    <>
      <DropdownMenu>
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenuTrigger asChild>
              {/* In the rail the row is a 36px tile, so the 24px avatar gets 6px
                  of padding instead of the icon rows' 10px. */}
              <SidebarMenuButton className="font-medium group-data-[collapsible=icon]:p-1.5!">
                <OrganizationAvatar
                  name={
                    selectedOrganization?.organization.name ?? 'Organization'
                  }
                  profileImageUrl={
                    selectedOrganization?.organization.profileImageUrl ?? null
                  }
                  className="size-6"
                />
                <span className="flex-1 truncate">
                  {selectedOrganization?.organization.name ??
                    'Select organization'}
                </span>
                <ChevronsUpDown className="ml-auto size-3.5" />
              </SidebarMenuButton>
            </DropdownMenuTrigger>
          </SidebarMenuItem>
        </SidebarMenu>
        <DropdownMenuContent
          align={isMobile ? 'end' : 'start'}
          side={!isMobile && state === 'collapsed' ? 'right' : 'top'}
          className="min-w-56"
        >
          <DropdownMenuLabel>Organizer workspaces</DropdownMenuLabel>
          <DropdownMenuGroup>
            {!organizations && (
              <DropdownMenuItem disabled>Loading…</DropdownMenuItem>
            )}
            {organizations?.length === 0 && (
              <DropdownMenuItem disabled>
                No organizer workspaces
              </DropdownMenuItem>
            )}
            {organizations?.map(({ organization, membership }) => (
              <DropdownMenuItem
                key={organization._id}
                onSelect={() => selectOrganization(organization._id)}
              >
                <OrganizationAvatar
                  name={organization.name}
                  profileImageUrl={organization.profileImageUrl}
                  className="size-5 text-[0.625rem]"
                />
                <span className="truncate">{organization.name}</span>
                <span className="ml-auto text-gray-a11 capitalize">
                  {membership.role}
                </span>
                {selectedOrganizationId === organization._id && <Check />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem onSelect={() => setOpen(true)}>
              <Plus />
              Create organization
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <CreateOrganizationDialog
        open={open}
        onOpenChange={setOpen}
        onCreated={(organizationId) => {
          selectOrganization(organizationId)
          toast.success('Organizer workspace created.')
        }}
      />
    </>
  )
}

function OrganizationAvatar({
  name,
  profileImageUrl,
  className,
}: {
  name: string
  profileImageUrl: string | null
  className?: string
}) {
  if (profileImageUrl) {
    return (
      <span
        role="img"
        aria-label={name}
        className={cn(
          'size-6 shrink-0 overflow-hidden rounded-(--radius-2) bg-gray-a3 bg-cover bg-center',
          className,
        )}
        style={{ backgroundImage: `url(${profileImageUrl})` }}
      />
    )
  }

  // A workspace without a logo gets its initial on a gray-a3 tile, so every
  // workspace has a mark in the rail and in the menu. The initial is the first
  // code point, not the first UTF-16 unit, so an emoji-led name keeps its glyph.
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex size-6 shrink-0 items-center justify-center rounded-(--radius-2) bg-gray-a3 text-xs font-semibold text-foreground',
        className,
      )}
    >
      {Array.from(name.trim())[0]?.toUpperCase() ?? '?'}
    </span>
  )
}
