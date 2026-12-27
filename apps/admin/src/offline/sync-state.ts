export type SyncState =
  | "offline"
  | "queued"
  | "syncing"
  | "attention"
  | "synced"
  | "downloading"
  | "available";
export function syncState({
  offline,
  pending,
  working,
  issue,
  downloading,
  missing,
}: {
  offline: boolean;
  pending: boolean;
  working: boolean;
  issue: boolean;
  downloading: boolean;
  missing: boolean;
}): SyncState {
  if (issue) return "attention";
  if (offline) return pending ? "queued" : "offline";
  if (working) return "syncing";
  if (pending) return "queued";
  if (downloading) return "downloading";
  return missing ? "available" : "synced";
}
export type QueueItem = { id: string; title: string; count?: number };
export const queueEvents = new EventTarget();
export function queued(
  user: string,
  kind: "plans" | "slides",
  item: QueueItem,
) {
  queueEvents.dispatchEvent(
    new CustomEvent("queued", {
      detail: {
        user,
        kind,
        item: { id: item.id, title: item.title, count: item.count },
      },
    }),
  );
}

export async function serverReachable(
  online: boolean,
  signal: AbortSignal,
  request: typeof fetch = fetch,
) {
  if (!online) return false;
  const timeout = new AbortController();
  const cancel = () => timeout.abort();
  signal.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, 5000);
  try {
    const res = await request("/api/health", {
      cache: "no-store",
      signal: timeout.signal,
    });
    return res.ok && (await res.json()).status === "ok";
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
  }
}

export function retryable(error: unknown) {
  const status = (error as { status?: number } | null)?.status;
  return (
    status === undefined || status === 408 || status === 429 || status >= 500
  );
}
export function retryDelay(attempt: number) {
  return Math.min(300000, 5000 * 2 ** attempt);
}
