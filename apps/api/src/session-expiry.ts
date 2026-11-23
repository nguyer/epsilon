// Node clamps larger timeout delays to 1 ms. Remembered sessions exceed this limit.
export const maxSessionTimerDelay = 2 ** 31 - 1;
type Clock = {
  now: () => number;
  schedule: (callback: () => void, delay: number) => () => void;
};
const clock: Clock = {
  now: Date.now,
  schedule(callback, delay) {
    const timer = setTimeout(callback, delay);
    timer.unref();
    return () => clearTimeout(timer);
  },
};
/** A cancellable deadline, including server-side extensions made by other requests. */
export function watchSessionExpiry(
  expiresAt: Date,
  checkSession: () => Promise<Date>,
  expired: () => void,
  environment: Clock = clock,
) {
  let active = true,
    cancelTimer = () => {};
  function schedule(deadline: Date) {
    if (!active) return;
    const delay = Math.min(
      maxSessionTimerDelay,
      Math.max(1, deadline.getTime() - environment.now()),
    );
    cancelTimer = environment.schedule(() => {
      void wake(deadline);
    }, delay);
  }
  async function wake(deadline: Date) {
    if (!active) return;
    // A chunk of a long deadline elapsed. No database query is needed yet.
    if (deadline.getTime() > environment.now()) {
      schedule(deadline);
      return;
    }
    let next: Date;
    try {
      next = await checkSession();
    } catch {
      if (active) {
        active = false;
        expired();
      }
      return;
    }
    if (!active) return;
    if (next.getTime() <= environment.now()) {
      active = false;
      expired();
      return;
    }
    schedule(next);
  }
  schedule(expiresAt);
  return () => {
    active = false;
    cancelTimer();
  };
}
