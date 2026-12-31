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
    notice: keyof Categories;
  } | null,
) {
  const categories = target && visible.get(target.registrationId);
  const show = !!target && !categories?.[target.notice];
  return {
    shouldShowBanner: show,
    shouldShowList: show,
    shouldPlaySound: show,
    shouldSetBadge: false,
  };
}
