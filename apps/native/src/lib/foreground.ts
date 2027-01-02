import type { MyCurrentMatch } from "@paper-pairings/core";

type Categories = NonNullable<MyCurrentMatch["alerts"]>["inApp"];
const visible = new Map<string, Categories>();

// Only a connected, focused Player View can replace the OS announcement.
export function observePlayerView(view: MyCurrentMatch) {
  const id = view.myRegistrationId;
  const categories = view.alerts?.inApp ?? {
    tournament: true,
    pairing: true,
    round: false,
    reminder: false,
  };
  visible.set(id, categories);
  return () => {
    if (visible.get(id) === categories) visible.delete(id);
  };
}
export function foregroundBehavior(
  target: {
    registrationId: string;
    notice: keyof Categories | "check_in";
  } | null,
) {
  const categories = target && visible.get(target.registrationId);
  // A phone left open on the table still has to say that a seat is waiting.
  const show =
    !!target && (target.notice === "check_in" || !categories?.[target.notice]);
  return {
    shouldShowBanner: show,
    shouldShowList: show,
    shouldPlaySound: show,
    shouldSetBadge: false,
  };
}
