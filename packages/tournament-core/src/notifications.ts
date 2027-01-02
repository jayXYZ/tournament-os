import type { LivePlayerWrite } from "./player-writes";
import { useMutation, useQuery } from "convex/react";
import { api } from "@paper-pairings/backend/convex/_generated/api";
import type { Id } from "@paper-pairings/backend/convex/_generated/dataModel";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { mutationErrorMessage } from "./mutation-error";

export type NotificationOwner = Id<"tournaments"> | Id<"conventions">;
type Data = NonNullable<FunctionReturnType<typeof api.push.settings>>;
export const notificationCategories = [
  ["tournament", "Tournament start"],
  ["pairing", "Pairings published"],
  ["round", "Round clock starts"],
  ["reminder", "Outstanding result"],
] as const;
const all = { tournament: true, pairing: true, round: true, reminder: true };
export function useNotificationSettings(
  ownerId?: NotificationOwner,
  write?: LivePlayerWrite,
) {
  const data = useQuery(api.push.settings, { ownerId });
  const save = useMutation(api.push.save);
  const override = useMutation(api.push.override);
  const [draft, set] = useState<Data["settings"] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, show] = useState("");
  if (!data) return data;
  const account = {
    ...data.settings,
    zone: data.configured
      ? data.settings.zone
      : Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  };
  const settings =
    draft ??
    (ownerId
      ? { ...account, ...(data.limits ?? { inApp: all, push: all }) }
      : account);
  const change = (values: Partial<Data["settings"]>) => {
    set({ ...settings, ...values });
    show("");
  };
  const groups = (["inApp", "push"] as const).map((channel) => ({
    label: channel === "push" ? "Push" : "In app",
    rows: notificationCategories.map(([category, name]) => {
      // A seat to check in to follows the start switch, on the phone only.
      const label =
        channel === "push" && category === "tournament"
          ? `${name} and check-in`
          : name;
      const blocked =
        (!!ownerId && !account[channel][category]) ||
        (channel === "push" && !settings.enabled);
      const on = !blocked && settings[channel][category];
      const source = blocked
        ? "Off in account settings"
        : ownerId
          ? settings[channel][category]
            ? "Account default"
            : "Off for this event"
          : "Account default";
      return {
        label,
        on,
        blocked,
        source,
        change: (checked: boolean) =>
          change({ [channel]: { ...settings[channel], [category]: checked } }),
      };
    }),
  }));
  async function submit(reset = false) {
    setBusy(true);
    show("");
    try {
      if (ownerId) {
        const args = {
          ownerId,
          channels: reset
            ? null
            : { inApp: settings.inApp, push: settings.push },
        };
        if (write) await write(api.push.override, args);
        else await override(args);
      } else if (write) await write(api.push.save, { settings });
      else await save({ settings });
      set(null);
      show(reset ? "Using account defaults." : "Notifications saved.");
    } catch (error) {
      show(
        mutationErrorMessage(error, "Could not save notifications. Try again."),
      );
    } finally {
      setBusy(false);
    }
  }
  return {
    settings,
    change,
    groups,
    submit,
    busy,
    message,
    dirty: !!draft,
    overridden: !!data.limits,
  };
}
