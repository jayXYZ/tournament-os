import { v } from "convex/values";

export const ownerId = v.union(v.id("tournaments"), v.id("conventions"));
export const categories = v.object({
  tournament: v.boolean(),
  pairing: v.boolean(),
  round: v.boolean(),
  reminder: v.boolean(),
});
export const channels = v.object({ inApp: categories, push: categories });
export const preferences = channels.extend({
  enabled: v.boolean(),
  detailed: v.boolean(),
  zone: v.string(),
  quiet: v.union(v.null(), v.object({ from: v.string(), to: v.string() })),
});
export const permission = v.union(
  v.literal("undecided"),
  v.literal("allowed"),
  v.literal("denied"),
);
export const platform = v.union(v.literal("ios"), v.literal("android"));
export const environment = v.union(
  v.literal("development"),
  v.literal("production"),
);
export const device = v.object({ platform, environment, permission });
export const deviceRegistration = device.extend({
  installation: v.string(),
  token: v.optional(v.string()),
  prefer: v.boolean(),
  subject: v.string(),
});
export const notice = v.union(
  v.literal("tournament"),
  v.literal("pairing"),
  v.literal("round"),
  v.literal("reminder"),
);
// A seat from a line to check in to. It follows the tournament start switch.
export const deliveryNotice = v.union(...notice.members, v.literal("check_in"));
export const installationId = v.union(
  v.id("captureRoutes"),
  v.id("pushDevices"),
);
export const preview = v.object({
  body: v.string(),
  reference: v.string(),
  expiresAt: v.number(),
});
