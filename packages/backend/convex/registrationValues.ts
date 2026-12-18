import { v, type Infer } from "convex/values";

const fieldMode = v.union(
  v.literal("off"),
  v.literal("optional"),
  v.literal("required"),
);
export const registrationFields = v.object({
  publisher: fieldMode,
  eligibility: fieldMode,
});
// No consent or free-form eligibility explanation on any intake path.
export const registrationAnswers = v.object({
  publisherId: v.optional(v.string()),
  eligible: v.optional(v.boolean()),
});
export type RegistrationAnswers = Infer<typeof registrationAnswers>;
