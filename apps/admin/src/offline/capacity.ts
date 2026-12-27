import { nativeFiles, nativeUsage } from "../platform/files";
import { preferences } from "./upcoming";
import { spaceError } from "./budget-port";
export { spaceError } from "./budget-port";

export const GB = 1_000_000_000;
export function availableBytes(used: number, limitGB: number, free: number) {
  return Math.max(
    0,
    Math.min(limitGB > 0 ? limitGB * GB - used : Infinity, free),
  );
}
export async function capacity(user: string) {
  const limit = preferences(user).limitGB;
  const estimate = await globalThis.navigator?.storage
    ?.estimate?.()
    .catch(() => undefined);
  const used = estimate?.usage ?? 0;
  let free = estimate?.quota ? estimate.quota - used : Infinity;
  let total = used;
  if (nativeFiles) {
    const physical = await nativeFiles
      .postMessage({ action: "available", store: "prefs" })
      .catch(() => undefined);
    free = typeof physical === "number" ? physical : Infinity;
    if (limit) total += await nativeUsage();
  }
  return availableBytes(total, limit, free);
}
export async function ensureSpace(
  user: string,
  bytes: number,
  service?: string,
) {
  if (!bytes) return;
  const limit = preferences(user).limitGB;
  if (limit > 0 && bytes > limit * GB) throw new Error(spaceError());
  const remaining = await capacity(user);
  if (bytes <= remaining) return;
  const { reclaim } = await import("./reclaim");
  await reclaim(user, bytes - remaining, service);
  if (bytes > (await capacity(user))) throw new Error(spaceError());
}
export function attachBudget(worker: Worker, user: string, service?: string) {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = ({ data }) =>
    void ensureSpace(user, data.bytes, service).then(
      () => port1.postMessage({ id: data.id, ok: true }),
      () => port1.postMessage({ id: data.id, ok: false }),
    );
  worker.postMessage({ budget: port2 }, [port2]);
  const stop = worker.terminate.bind(worker);
  worker.terminate = () => {
    port1.close();
    stop();
  };
}
