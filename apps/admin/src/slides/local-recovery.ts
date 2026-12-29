// Grants are bound to a verified peer key. Only time-limited copies may survive a restart.
// Reconnecting never alters the account's list of remembered devices.
export const recoveryWindow = 180_000;
export class SessionGrants {
  private grants = new Map<string, { key: string; expires: number }>();
  admit({ key, token }: import("./handoff").Admission) {
    this.grants.set(token, { key, expires: Date.now() + recoveryWindow });
  }
  snapshot(now: number) {
    return [...this.grants]
      .filter(([, g]) => g.expires > now)
      .map(([token, g]) => ({
        token,
        key: g.key,
        expires: Math.min(g.expires, now + recoveryWindow),
      }));
  }
  restore(entries: ReturnType<SessionGrants["snapshot"]>, now = Date.now()) {
    this.clear();
    for (const { key, token, expires } of entries) {
      if (expires > now && expires <= now + recoveryWindow)
        this.grants.set(token, { key, expires });
    }
  }
  issue(key: string) {
    const id = crypto.randomUUID();
    this.grants.set(id, { key, expires: Infinity });
    return id;
  }
  suspend(id: string) {
    const grant = this.grants.get(id);
    if (grant && grant.expires === Infinity)
      grant.expires = Date.now() + recoveryWindow;
    for (const [token, g] of this.grants)
      if (g.expires <= Date.now()) this.grants.delete(token);
  }
  resume(id: string, key: string) {
    const grant = this.grants.get(id);
    if (!grant || grant.key !== key || grant.expires <= Date.now())
      return false;
    grant.expires = Infinity;
    return true;
  }
  revoke(id: string) {
    this.grants.delete(id);
  }
  clear() {
    this.grants.clear();
  }
}

// Probe the actual peer channel, independent of the discovery server.
// Give suspended tabs a fresh round trip on wake before declaring a failure.
export function watchPeer(
  ping: () => void,
  lost: () => void,
  events: EventTarget = window,
) {
  let deadline: ReturnType<typeof setTimeout> | undefined;
  function answered() {
    clearTimeout(deadline);
    deadline = undefined;
  }
  function probe() {
    deadline ??= setTimeout(lost, 15000);
    ping();
  }
  function wake() {
    if (
      typeof document !== "undefined" &&
      document.visibilityState === "hidden"
    )
      return;
    answered();
    probe();
  }
  const interval = setInterval(probe, 5000);
  events.addEventListener("visibilitychange", wake, true);
  events.addEventListener("pageshow", wake);
  events.addEventListener("online", wake);
  return {
    answered,
    close() {
      clearInterval(interval);
      answered();
      events.removeEventListener("visibilitychange", wake, true);
      events.removeEventListener("pageshow", wake);
      events.removeEventListener("online", wake);
    },
  };
}
