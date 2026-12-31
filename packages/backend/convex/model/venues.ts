import { normalizeCity as cityKey } from "@paper-pairings/shared/venue";
import moment from "moment-timezone";
import type { Infer } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { venueChoice } from "../validators";
import { userError } from "./errors";

export type VenueSelection = {
  venue?: Infer<typeof venueChoice>;
  timeZone?: string;
};

function validTimeZone(zone: string) {
  if (zone.length > 80 || !moment.tz.names().includes(zone))
    throw userError("Choose an IANA time zone, such as America/New_York.");
  return zone;
}

function clean(value: string) {
  return value.trim().replace(/\s+/g, " ");
}

function field(value: string, label: string, optional = false) {
  const text = clean(value);
  if ((!optional && !text) || text.length > 120)
    throw userError(`Enter a valid ${label} (up to 120 characters).`);
  return text;
}

// Called after membership and lifecycle checks. Saving a new place and the
// event is atomic. Public reads use only the snapshot, never the directory.
export async function venuePatch(
  ctx: MutationCtx,
  organizationId: Id<"organizations">,
  { venue, timeZone }: VenueSelection,
  existing?: { timeZone: string; venueId?: Id<"venues"> },
) {
  const zone = validTimeZone(timeZone ?? existing?.timeZone ?? "UTC");
  if (venue === undefined && existing) {
    if (existing.venueId && zone !== existing.timeZone) {
      throw userError(
        "Choose or clear the venue before changing its time zone.",
      );
    }
    return { timeZone: zone };
  }
  if (venue == null)
    return {
      timeZone: zone,
      venue: undefined,
      venueId: undefined,
      cityKey: undefined,
    };
  if (typeof venue === "string") {
    const saved = await ctx.db.get("venues", venue);
    if (!saved || saved.organizationId !== organizationId)
      throw userError("Venue unavailable for this organization.");
    if (timeZone !== undefined && timeZone !== saved.timeZone)
      throw userError("Use the selected venue’s time zone.");
    return {
      timeZone: saved.timeZone,
      venueId: saved._id,
      venue: saved.address,
      cityKey: cityKey(saved.address.city),
    };
  }
  const address = {
    name: field(venue.name, "venue name"),
    street: field(venue.street, "street address"),
    city: field(venue.city, "city"),
    region: field(venue.region, "state or region", true),
    postalCode: field(venue.postalCode, "postal code", true),
    country: field(venue.country, "country"),
  };
  const venueId = await ctx.db.insert("venues", {
    organizationId,
    address,
    timeZone: zone,
  });
  return {
    timeZone: zone,
    venueId,
    venue: address,
    cityKey: cityKey(address.city),
  };
}
