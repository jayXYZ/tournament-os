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
  // show something different, or Infinity. `notify` runs just past it, and also
  // when nothing may have changed, so the subscriber compares what it shows.
  subscribe: (
    nextChange: (at: number) => number,
    notify: () => void,
  ) => () => void;
};

// The device clock can be corrected without any event to say so, and then the
// wait already under way is wrong. This bounds how long that can show.
// With no change left to wait for there is no timer, so only a wake or a render
// notices.
const MAX_DELAY_MS = 60_000;

export function createClock(host: ClockHost): Clock {
  type Subscriber = {
    due: number;
    nextChange: (at: number) => number;
    notify: () => void;
  };
  const subscribers = new Set<Subscriber>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop: (() => void) | undefined;

  function arm() {
    clearTimeout(timer);
    if (!host.isVisible()) return;
    const at = Date.now();
    let due = Infinity;
    for (const subscriber of subscribers) {
      // A next change that is not the one noted means the clock was corrected,
      // or has passed it. Refresh at once.
      const moved = subscriber.nextChange(at) !== subscriber.due;
      due = Math.min(due, moved ? at : subscriber.due);
    }
    if (due === Infinity) return;
    // A hair past the instant, in case the platform rounds the delay down.
    timer = setTimeout(refresh, Math.min(due - at + 1, MAX_DELAY_MS));
  }

  // A clock correction can leave the timer early or move the time back, and a
  // subscriber may have rendered since. So each one rereads the time.
  function refresh() {
    const at = Date.now();
    for (const subscriber of [...subscribers]) {
      subscriber.due = subscriber.nextChange(at);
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
