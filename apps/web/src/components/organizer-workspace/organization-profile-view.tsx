import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { Archive, Building2 } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { validateOrganizationProfileImageDetails } from '@paper-pairings/shared/organization-profile-image'
import {
  canArchiveOrganization,
  canManageOrganizationPayments,
  canManageOrganizationProfile,
} from '@paper-pairings/shared/organizer-utils'
import { useOrganization } from './organization-context'
import { OrganizationPaymentsCard } from './organization-payments-card'
import type { OrganizationRow } from './types'
import type { FormEvent } from 'react'

import type { OrganizationProfileImageDetails } from '@paper-pairings/shared/organization-profile-image'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { SectionHeader } from '@/components/shared/section-header'
import { SectionStack } from '@/components/shared/section-stack'
import { WorkspacePageHeader } from '@/components/shared/workspace-page-header'
import { Button } from '@/components/ui/button'
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useBusyAction } from '@/hooks/use-busy-action'

export function OrganizationProfileView() {
  const { selectedOrganization, organizations } = useOrganization()
  if (!selectedOrganization) {
    return organizations === undefined ? (
      <Skeleton className="h-72" />
    ) : (
      <p>Select an organization in the sidebar to view its profile.</p>
    )
  }
  return (
    <Profile
      workspace={selectedOrganization}
      key={
        selectedOrganization.organization._id +
        ':' +
        selectedOrganization.membership.role
      }
    />
  )
}

function Profile({ workspace }: { workspace: OrganizationRow }) {
  const { clearSelectedOrganization } = useOrganization()

  const generateProfileImageUploadUrl = useMutation(
    api.organizations.generateProfileImageUploadUrl,
  )
  const updateProfileImage = useMutation(api.organizations.updateProfileImage)
  const updateProfile = useMutation(api.organizations.updateProfile)
  const archiveOrganization = useMutation(api.organizations.archiveOrganization)

  const { organization, membership } = workspace
  const mayManageProfile = canManageOrganizationProfile(membership.role)
  const mayArchive = canArchiveOrganization(membership.role)
  const organizationId = organization._id

  const archiveBlocker = useQuery(
    api.organizations.getArchiveBlocker,
    mayArchive ? { organizationId } : 'skip',
  )
  const profileAction = useBusyAction()
  const imageAction = useBusyAction()
  const archiveAction = useBusyAction()
  const savedName = organization.pendingName ?? organization.name
  const [profileName, setProfileName] = useState(savedName)
  // A review decision can change the name while this page is open. Keeping the
  // old value would let Save request the rejected name again.
  const [shownName, setShownName] = useState(savedName)
  if (shownName !== savedName) {
    setShownName(savedName)
    setProfileName(savedName)
  }
  const [archiveConfirmationName, setArchiveConfirmationName] = useState('')

  async function handleUpdateProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!mayManageProfile) {
      return
    }

    await profileAction.run(async () => {
      await updateProfile({ organizationId, name: profileName })
      toast.success('Organization name saved.')
    }, 'Could not update organization profile.')
  }

  async function handleUpdateProfileImage(file: File) {
    if (!mayManageProfile) {
      return
    }

    await imageAction.run(async () => {
      const dimensions = await readImageDimensions(file)
      const validationMessage = validateOrganizationProfileImageDetails({
        type: file.type,
        size: file.size,
        ...dimensions,
      })
      if (validationMessage) {
        throw new Error(validationMessage)
      }

      const uploadUrl = await generateProfileImageUploadUrl({ organizationId })
      const response = await fetch(uploadUrl, {
        method: 'POST',
        headers: { 'Content-Type': file.type },
        body: file,
      })
      if (!response.ok) {
        throw new Error('Could not upload profile picture.')
      }

      const { storageId } = (await response.json()) as {
        storageId: Id<'_storage'>
      }
      await updateProfileImage({
        organizationId,
        profileImageStorageId: storageId,
      })
      toast.success('Organization profile picture updated.')
    }, 'Could not update organization profile picture.')
  }

  async function handleArchiveOrganization(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!mayArchive) {
      return
    }

    await archiveAction.run(async () => {
      await archiveOrganization({
        organizationId,
        confirmationName: archiveConfirmationName,
      })
      clearSelectedOrganization()
      setArchiveConfirmationName('')
      toast.success('Organization archived.')
    }, 'Could not archive organization.')
  }

  return (
    <section className="flex flex-col gap-6">
      <WorkspacePageHeader title="Organization profile" />

      <div className="grid gap-8 xl:grid-cols-[1fr_360px]">
        <SectionStack>
          <section className="flex flex-col gap-4">
            <SectionHeader
              title="Details"
              description="Update the selected organization workspace profile."
            />
            <form onSubmit={handleUpdateProfile}>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="profile-organization-name">
                    Name
                  </FieldLabel>
                  <Input
                    id="profile-organization-name"
                    value={profileName}
                    onChange={(event) => setProfileName(event.target.value)}
                    disabled={!mayManageProfile || profileAction.busy}
                    required
                  />
                </Field>
                <Button
                  type="submit"
                  disabled={!mayManageProfile || profileAction.busy}
                >
                  {profileAction.busy ? (
                    <Spinner data-icon="inline-start" />
                  ) : null}
                  Save changes
                </Button>
                {mayManageProfile && (
                  <FieldDescription>
                    We review new names before players see them on public
                    events.
                  </FieldDescription>
                )}
                {!mayManageProfile && (
                  <FieldDescription>
                    Only owners and admins can update organization details.
                  </FieldDescription>
                )}
              </FieldGroup>
            </form>
          </section>

          {canManageOrganizationPayments(membership.role) && (
            <OrganizationPaymentsCard />
          )}
        </SectionStack>

        <SectionStack as="aside">
          <section className="flex flex-col gap-4">
            <SectionHeader
              title="Profile picture"
              description="PNG, JPEG, or WebP up to 2 MB."
            />
            <div
              className="flex size-28 items-center justify-center overflow-hidden rounded-md border border-border bg-muted bg-cover bg-center"
              style={
                organization.profileImageUrl
                  ? {
                      backgroundImage: `url(${organization.profileImageUrl})`,
                    }
                  : undefined
              }
            >
              {!organization.profileImageUrl && (
                <Building2 className="text-muted-foreground" />
              )}
            </div>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="profile-image">Upload image</FieldLabel>
                <Input
                  id="profile-image"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  disabled={!mayManageProfile || imageAction.busy}
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    if (file) {
                      void handleUpdateProfileImage(file)
                    }
                    event.target.value = ''
                  }}
                />
                <FieldDescription>
                  Use a square image at least 256 x 256 pixels.
                </FieldDescription>
              </Field>
              {imageAction.busy && (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Spinner data-icon="inline-start" />
                  Uploading profile picture
                </p>
              )}
            </FieldGroup>
          </section>

          {mayArchive && (
            <section className="flex flex-col gap-4">
              <SectionHeader
                title="Archive organization"
                description="Finish or cancel all tournaments and conventions, including drafts, and settle payments first. Archive hides the workspace and keeps its history. A late payment or dispute can reopen it."
              />
              {archiveBlocker ? (
                <p className="text-sm">
                  {archiveBlocker.message}{' '}
                  {archiveBlocker.kind === 'tournament' ? (
                    <Link
                      className="underline"
                      to="/admin/tournaments/$tournamentId/settings"
                      params={{ tournamentId: archiveBlocker.publicCode }}
                    >
                      Open {archiveBlocker.name} settings
                    </Link>
                  ) : (
                    <Link
                      className="underline"
                      to="/admin/conventions/$conventionId/settings"
                      params={{ conventionId: archiveBlocker.publicCode }}
                    >
                      Open {archiveBlocker.name} settings
                    </Link>
                  )}
                </p>
              ) : null}
              <form onSubmit={handleArchiveOrganization}>
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="archive-confirmation">
                      Type {organization.name}
                    </FieldLabel>
                    <Input
                      id="archive-confirmation"
                      value={archiveConfirmationName}
                      onChange={(event) =>
                        setArchiveConfirmationName(event.target.value)
                      }
                      disabled={archiveAction.busy}
                    />
                  </Field>
                  <Button
                    type="submit"
                    variant="destructive"
                    disabled={archiveAction.busy}
                  >
                    {archiveAction.busy ? (
                      <Spinner data-icon="inline-start" />
                    ) : (
                      <Archive data-icon="inline-start" />
                    )}
                    Archive organization
                  </Button>
                </FieldGroup>
              </form>
            </section>
          )}
        </SectionStack>
      </div>
    </section>
  )
}

function readImageDimensions(file: File) {
  return new Promise<Pick<OrganizationProfileImageDetails, 'width' | 'height'>>(
    (resolve, reject) => {
      const image = new Image()
      const objectUrl = URL.createObjectURL(file)

      image.onload = () => {
        URL.revokeObjectURL(objectUrl)
        resolve({ width: image.naturalWidth, height: image.naturalHeight })
      }
      image.onerror = () => {
        URL.revokeObjectURL(objectUrl)
        reject(new Error('Could not read profile picture dimensions.'))
      }
      image.src = objectUrl
    },
  )
}
