export interface ScreenLock extends EventTarget {
  readonly released: boolean;
  release(): Promise<void>;
}
export type WakeState = "idle" | "active" | "denied";
export function holdScreenAwake(
  environment: {
    visible: () => boolean;
    request: () => Promise<ScreenLock>;
    subscribe: (resume: () => void) => () => void;
  },
  status: (state: WakeState) => void,
) {
  let stopped = false,
    pending = false,
    lock: ScreenLock | null = null;
  const release = () => {
    const current = lock;
    lock = null;
    if (current && !current.released) void current.release().catch(() => {});
  };
  const resume = () => {
    if (stopped) return;
    if (!environment.visible()) {
      release();
      status("idle");
      return;
    }
    if (pending || (lock && !lock.released)) return;
    pending = true;
    void Promise.resolve()
      .then(environment.request)
      .then((next) => {
        if (stopped || !environment.visible()) {
          void next.release().catch(() => {});
          return;
        }
        lock = next;
        next.addEventListener(
          "release",
          () => {
            if (lock !== next) return;
            lock = null;
            if (!stopped) status("idle");
          },
          { once: true },
        );
        status(next.released ? "idle" : "active");
      })
      .catch(() => {
        if (!stopped) status("denied");
      })
      .finally(() => {
        pending = false;
      });
  };
  const unsubscribe = environment.subscribe(resume);
  resume();
  return () => {
    stopped = true;
    unsubscribe();
    release();
  };
}
export function readKeepAwake(storage: Pick<Storage, "getItem">, key: string) {
  try {
    return storage.getItem(key) !== "false";
  } catch {
    return true;
  }
}
