// One clock for a whole app. Every countdown, minute clock and deadline on
// screen shares a single timer and a single visibility listener, and the timer
// is set for the next moment any of them changes. Nothing ticks while the app
// is out of sight. Each app creates one with its own ClockHost.

// How a platform reports whether anyone can see the app.
export type ClockHost = {
  isVisible: () => boolean;
  // Calls back whenever the app may have been shown or hidden, and returns the
  // unsubscribe. Timers stall while a tab is in the background or a native app
  // is suspended, so each call while visible also rereads the time.
  subscribe: (onChange: () => void) => () => void;
};

export type Clock = {
  // `nextChange` gives the first instant after `at` when the subscriber would
  // show something different, or Infinity. `notify` runs just past it, and
  // whenever the time may have jumped.
  subscribe: (
    nextChange: (at: number) => number,
    notify: () => void,
  ) => () => void;
};

// Longer delays overflow setTimeout and fire at once.
const MAX_DELAY_MS = 2 ** 31 - 1;

export function createClock(host: ClockHost): Clock {
  type Subscriber = {
    due: number;
    nextChange: (at: number) => number;
    notify: () => void;
  };
  const subscribers = new Set<Subscriber>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let armedFor = Infinity;
  let stop: (() => void) | undefined;

  function arm() {
    const due = host.isVisible()
      ? Math.min(...Array.from(subscribers, (subscriber) => subscriber.due))
      : Infinity;
    if (timer !== undefined && due === armedFor) return;
    disarm();
    if (due === Infinity) return;
    armedFor = due;
    // A hair past the instant, in case the platform rounds the delay down.
    const delay = Math.min(due - Date.now() + 1, MAX_DELAY_MS);
    timer = setTimeout(refresh, delay);
  }

  function disarm() {
    clearTimeout(timer);
    timer = undefined;
  }

  // A clock correction can leave the timer early or move the time back. Only
  // a subscriber whose next change moved has anything new to show. Always
  // measure the delay again, because a suspended app's timer stood still.
  function refresh() {
    disarm();
    const at = Date.now();
    for (const subscriber of [...subscribers]) {
      const due = subscriber.nextChange(at);
      if (due === subscriber.due) continue;
      subscriber.due = due;
      subscriber.notify();
    }
    arm();
  }

  return {
    subscribe(nextChange, notify) {
      const subscriber = { due: nextChange(Date.now()), nextChange, notify };
      subscribers.add(subscriber);
      stop ??= host.subscribe(() => {
        if (host.isVisible()) refresh();
        else arm();
      });
      arm();
      return () => {
        subscribers.delete(subscriber);
        if (!subscribers.size) {
          stop?.();
          stop = undefined;
        }
        arm();
      };
    },
  };
}
