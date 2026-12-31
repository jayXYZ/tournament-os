export const organizerRoles = ["owner", "admin", "staff"] as const;
export type OrganizerRole = (typeof organizerRoles)[number];

export const organizerInviteRoles = ["admin", "staff"] as const;
export type OrganizerInviteRole = (typeof organizerInviteRoles)[number];

export const membershipStatuses = ["active", "inactive", "pending"] as const;
export type MembershipStatus = (typeof membershipStatuses)[number];

export const organizationStatuses = ["active", "archived"] as const;
export type OrganizationStatus = (typeof organizationStatuses)[number];

export const invitationStatuses = [
  "pending",
  "accepted",
  "revoked",
  "expired",
] as const;
export type InvitationStatus = (typeof invitationStatuses)[number];

export function slugifyOrganizationName(name: string) {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return slug || "organizer";
}

export function canInviteMembers(role: OrganizerRole) {
  return role === "owner" || role === "admin";
}

export function canManageOrganizationProfile(role: OrganizerRole) {
  return role === "owner" || role === "admin";
}

export function canManageOrganizationPayments(role: OrganizerRole) {
  return role === "owner" || role === "admin";
}

// Every member may run the stream. Tighten it here if that changes.
export function canRunBroadcast(role: OrganizerRole) {
  return role === "owner" || role === "admin" || role === "staff";
}

export const MAX_BROADCASTS_PER_ORGANIZATION = 3;

export function canArchiveOrganization(role: OrganizerRole) {
  return role === "owner";
}

export function normalizeInviteEmail(email: string) {
  return email.trim().toLowerCase();
}
