import moment from "moment-timezone";
import type { Infer } from "convex/values";
import { env, type QueryCtx, type MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { preferences, channels, deviceRegistration } from "../pushValues";
import { currentUserOrNull, requireCurrentUser } from "./access";
import { badgeForUser } from "./conventions";
import { registrationForUser } from "./registrations";
import { userError } from "./errors";

type Owner = Doc<"notificationOverrides">["ownerId"];
type User = Id<"users">;
type Choices = Infer<typeof channels>;
type Settings = Infer<typeof preferences>;
const initial = {
  tournament: true,
  pairing: true,
  round: false,
  reminder: false,
};
export const defaults: Settings = {
  enabled: false,
  detailed: false,
  zone: "UTC",
  quiet: null,
  inApp: initial,
  push: initial,
};

function account(ctx: QueryCtx, userId: User) {
  return ctx.db
    .query("notificationSettings")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .unique();
}
function override(ctx: QueryCtx, userId: User, ownerId: Owner) {
  return ctx.db
    .query("notificationOverrides")
    .withIndex("by_userId_and_ownerId", (q) =>
      q.eq("userId", userId).eq("ownerId", ownerId),
    )
    .unique();
}

async function canCustomize(ctx: QueryCtx, userId: User, ownerId: Owner) {
  const tournament = ctx.db.normalizeId("tournaments", ownerId);
  if (tournament) {
    const event = await ctx.db.get("tournaments", tournament);
    return (
      !!event &&
      !event.pendingCleanup &&
      (await registrationForUser(ctx, tournament, userId))?.entryStatus ===
        "confirmed"
    );
  }
  const convention = ctx.db.normalizeId("conventions", ownerId);
  return (
    !!convention &&
    !!(await ctx.db.get("conventions", convention)) &&
    (await badgeForUser(ctx, convention, userId))?.entryStatus === "confirmed"
  );
}

export function narrow(settings: Settings, limits?: Choices): Choices {
  function channel(key: keyof Choices) {
    const enabled = key === "inApp" || settings.enabled;
    const on = (category: keyof Choices["inApp"]) =>
      enabled && settings[key][category] && (limits?.[key][category] ?? true);
    return {
      tournament: on("tournament"),
      pairing: on("pairing"),
      round: on("round"),
      reminder: on("reminder"),
    };
  }
  return { inApp: channel("inApp"), push: channel("push") };
}
export function quietAt(settings: Settings, at: number) {
  const { quiet, zone } = settings;
  if (!quiet) return false;
  const local = moment.tz(at, zone).format("HH:mm");
  return quiet.from < quiet.to
    ? local >= quiet.from && local < quiet.to
    : local >= quiet.from || local < quiet.to;
}

export async function choices(ctx: QueryCtx, userId: User, ownerId?: Owner) {
  const row = await account(ctx, userId);
  const settings = row?.preferences ?? defaults;
  const limits = ownerId
    ? (await override(ctx, userId, ownerId))?.channels
    : undefined;
  return {
    settings,
    configured: !!row,
    limits,
    effective: narrow(settings, limits),
  };
}
export async function read(ctx: QueryCtx, ownerId?: Owner) {
  const user = await currentUserOrNull(ctx);
  if (!user || (ownerId && !(await canCustomize(ctx, user._id, ownerId))))
    return null;
  return choices(ctx, user._id, ownerId);
}

export async function save(ctx: MutationCtx, settings: Settings) {
  const userId = (await requireCurrentUser(ctx))._id;
  const { zone, quiet } = settings;
  if (zone.length > 80 || !moment.tz.names().includes(zone))
    throw userError("Choose an IANA time zone, such as America/New_York.");
  if (
    quiet &&
    (quiet.from === quiet.to ||
      ![quiet.from, quiet.to].every((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)))
  )
    throw userError("Use two different times in 24-hour HH:mm format.");
  const prior = await account(ctx, userId);
  if (prior)
    await ctx.db.patch("notificationSettings", prior._id, {
      preferences: settings,
    });
  else
    await ctx.db.insert("notificationSettings", {
      userId,
      preferences: settings,
    });
}
export async function limit(
  ctx: MutationCtx,
  ownerId: Owner,
  channels: Choices | null,
) {
  const userId = (await requireCurrentUser(ctx))._id;
  if (!(await canCustomize(ctx, userId, ownerId)))
    throw userError("This registration is unavailable.");
  const prior = await override(ctx, userId, ownerId);
  if (!channels) {
    if (prior) await ctx.db.delete("notificationOverrides", prior._id);
    return;
  }
  if (prior)
    await ctx.db.patch("notificationOverrides", prior._id, { channels });
  else
    await ctx.db.insert("notificationOverrides", { userId, ownerId, channels });
}

const every = { tournament: true, pairing: true, round: true, reminder: true };
// One in-app alert, for the website's switches. Patching the stored row means
// a tab left open cannot undo push choices made on the phone since it loaded.
export async function setAlert(
  ctx: MutationCtx,
  {
    ownerId,
    alert,
    on,
    zone,
  }: {
    ownerId?: Owner;
    alert: keyof Choices["inApp"];
    on: boolean;
    zone: string;
  },
) {
  const userId = (await requireCurrentUser(ctx))._id;
  if (ownerId) {
    const { inApp, push } = (await override(ctx, userId, ownerId))
      ?.channels ?? { inApp: every, push: every };
    const channels = { inApp: { ...inApp, [alert]: on }, push };
    // With nothing muted, the event follows the account again.
    const muted = Object.values(channels).some((channel) =>
      Object.values(channel).includes(false),
    );
    return await limit(ctx, ownerId, muted ? channels : null);
  }
  // The first save fixes the zone for quiet hours set later on the phone. A
  // browser can report one the server doesn't know, which must not block it.
  const settings = (await account(ctx, userId))?.preferences ?? {
    ...defaults,
    zone: moment.tz.names().includes(zone) ? zone : defaults.zone,
  };
  await save(ctx, {
    ...settings,
    inApp: { ...settings.inApp, [alert]: on },
  });
}

function installed(ctx: QueryCtx, installation: string) {
  return ctx.db
    .query("pushDevices")
    .withIndex("by_installation", (q) => q.eq("installation", installation))
    .unique();
}
function devices(ctx: QueryCtx, userId: User) {
  return ctx.db
    .query("pushDevices")
    .withIndex("by_userId_and_priority", (q) => q.eq("userId", userId))
    .order("desc");
}
const maxDevices = 12;
export function liveEnvironment() {
  const value = env.PUSH_ENVIRONMENT;
  return (value === "development" || value === "production") &&
    env.EXPO_ACCESS_TOKEN
    ? value
    : null;
}

function available(device: Doc<"pushDevices">) {
  const environment = liveEnvironment();
  return (
    device.permission === "allowed" &&
    !!device.token &&
    (!environment || environment === device.environment)
  );
}
export async function preferred(
  ctx: QueryCtx,
  userId: User,
  before = Infinity,
) {
  const rows = await devices(ctx, userId).take(maxDevices);
  return rows.find((d) => d._creationTime <= before && available(d));
}

export async function list(ctx: QueryCtx, installation?: string) {
  const user = await currentUserOrNull(ctx);
  if (!user) return [];
  const selected = await preferred(ctx, user._id);
  return (await devices(ctx, user._id).take(maxDevices)).map((d) => ({
    id: d._id,
    platform: d.platform,
    environment: d.environment,
    permission: d.permission,
    current: d.installation === installation,
    preferred: selected?._id === d._id,
    available: available(d),
  }));
}
export async function prefer(ctx: MutationCtx, id: Id<"pushDevices">) {
  const userId = (await requireCurrentUser(ctx))._id;
  const target = await ctx.db.get("pushDevices", id);
  if (target?.userId !== userId || !available(target))
    throw userError("This device is unavailable.");
  const first = await devices(ctx, userId).first();
  if (first && first._id !== id)
    await ctx.db.patch("pushDevices", id, { priority: first.priority + 1 });
}

// A high-entropy installation capability is private to SecureStore. Revocation
// must still work after the Clerk session has ended. It never returns a token.
export async function detach(ctx: MutationCtx, installation: string) {
  const old = await installed(ctx, installation);
  if (old) await ctx.db.delete("pushDevices", old._id);
}

export async function register(
  ctx: MutationCtx,
  args: Infer<typeof deviceRegistration>,
) {
  const userId = (await requireCurrentUser(ctx))._id;
  const {
    installation,
    subject,
    prefer,
    token,
    permission,
    platform,
    environment,
  } = args;
  if ((await ctx.auth.getUserIdentity())?.subject !== subject)
    throw userError("Account changed. Try again.");
  if (
    !/^[a-f0-9-]{36}$/i.test(installation) ||
    (permission === "allowed") !== !!token ||
    (token !== undefined &&
      !/^Expo(nent)?PushToken\[[\w-]{8,256}\]$/.test(token))
  )
    throw userError("Device registration failed.");
  const old = await installed(ctx, installation);
  const prior = old?.userId === userId ? old : null;
  if (old && !prior) await ctx.db.delete("pushDevices", old._id);
  if (token) {
    const other = await ctx.db
      .query("pushDevices")
      .withIndex("by_token", (q) => q.eq("token", token))
      .unique();
    if (other && other._id !== prior?._id)
      await ctx.db.delete("pushDevices", other._id);
  }
  const rows = await devices(ctx, userId).take(maxDevices);
  if (!prior && rows.length >= maxDevices)
    await ctx.db.delete("pushDevices", rows[rows.length - 1]._id);
  const first = rows[0];
  const priority =
    prefer && prior?._id !== first?._id
      ? (first?.priority ?? 0) + 1
      : (prior?.priority ?? 0);
  const changed =
    !prior ||
    prior.token !== token ||
    prior.permission !== permission ||
    prior.environment !== environment ||
    prior.platform !== platform;
  if (!changed && priority === prior.priority) return;
  const value = {
    userId,
    installation,
    platform,
    environment,
    permission,
    token,
    priority,
    tokenVersion: (prior?.tokenVersion ?? 0) + Number(changed),
  };
  if (prior) await ctx.db.replace("pushDevices", prior._id, value);
  else await ctx.db.insert("pushDevices", value);
}
export async function retire(ctx: MutationCtx, row: Doc<"deliveryAttempts">) {
  if (!row.installationId) return;
  const id = ctx.db.normalizeId("pushDevices", row.installationId);
  const current = id && (await ctx.db.get("pushDevices", id));
  if (current && current.tokenVersion === row.tokenVersion)
    await ctx.db.patch("pushDevices", id!, {
      token: undefined,
      tokenVersion: current.tokenVersion + 1,
    });
}
